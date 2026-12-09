import {
  Client, GatewayIntentBits, EmbedBuilder, PermissionFlagsBits, Partials,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags,
  ActivityType, SlashCommandBuilder
} from "discord.js";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

const TOKEN = process.env.TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID;
const GUILD_ID = process.env.GUILD_ID; // 指定するとそのサーバーにだけ登録（即時反映）。未指定ならグローバル登録
const MC_CHANNEL_ID = "1519156682209497209";
const PANEL_CHANNEL_ID = "1522069540308123780";

const YOUTUBE_CHANNEL_ID = "UCNfndWRyWneyURFe9_I9jLg"; // ゆるひラボ
const YOUTUBE_RSS_URL =
  "https://www.youtube.com/feeds/videos.xml?channel_id=UCNfndWRyWneyURFe9_I9jLg";
const MC_VERSION_API =
  "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
const MC_ARTICLE_BASE = "https://www.minecraft.net/en-us/article/";

const YOUTUBE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Accept": "application/rss+xml, application/xml, text/xml, */*",
  "Accept-Language": "ja,en;q=0.9"
};

const ROLE_REACTIONS = {
  "❤️": "1522070132183269467",
  "🔔": "1522070352841277620"
};

let lastVideoId = null;
let latestVideo = null;
let lastVideoNotifiedAt = null;
let lastSnapshotId = null;
let latestSnapshot = null;

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);
  setStatus("idle", "⏳ 起動中…");

  await registerCommands();

  await checkYoutube();
  await checkMinecraft();

  // 起動完了をステータスに表示（日本時間の起動時刻つき）
  const startedAt = new Date().toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit"
  });
  setStatus("online", `✅ 起動完了（${startedAt}）`);
  console.log("起動完了:", startedAt);

  // 起動完了は3分だけ表示し、そのあと登録者数を1時間おきに表示
  setTimeout(() => {
    updateSubscriberStatus();
    setInterval(updateSubscriberStatus, 60 * 60 * 1000);
  }, 3 * 60 * 1000);

  setInterval(checkYoutube, 5 * 60 * 1000);
  setInterval(checkMinecraft, 60 * 1000);
});

// ボットのステータス（カスタムステータス）を変更する
function setStatus(status, text) {
  client.user.setPresence({
    status,
    activities: [{ type: ActivityType.Custom, name: "custom", state: text }]
  });
}

// ゆるひラボの登録者数を取得してステータスに表示する
// （APIは使わず、動画チェックと同じようにYouTubeのページを読み取る）
async function updateSubscriberStatus() {
  try {
    const res = await fetch(`https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}`, {
      headers: {
        "User-Agent": YOUTUBE_HEADERS["User-Agent"],
        "Accept-Language": "ja-JP,ja;q=0.9",
        "Cookie": "CONSENT=YES+1; SOCS=CAI" // 同意画面をスキップ
      }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();

    // 例: 「チャンネル登録者数 1.23万人」
    const match = html.match(/チャンネル登録者数\s*([\d.,]+\s*(?:万|億)?)\s*人/);
    if (!match) throw new Error("ページから登録者数を見つけられませんでした");

    const count = match[1].replace(/\s/g, "");
    setStatus("online", `📺 ゆるひラボ 登録者 ${count}人`);
    console.log("登録者数を更新:", count);
  } catch (err) {
    console.error("登録者数の取得エラー:", err.message);
  }
}

// ========== スラッシュコマンド ==========
const COMMANDS = [
  new SlashCommandBuilder()
    .setName("panel")
    .setDescription("ロール取得パネルをこのチャンネルに設置します（管理者のみ）")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("video")
    .setDescription("最新のYouTube動画を通知チャンネルに再送します（管理者のみ）")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("snapshot")
    .setDescription("最新のMinecraftバージョン通知をテスト表示します（メンション・公開なし）")
    .setDMPermission(false),
  new SlashCommandBuilder()
    .setName("snappost")
    .setDescription("最新のMinecraftバージョン通知を本番送信します（管理者のみ）")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
].map(c => c.toJSON());

async function registerCommands() {
  try {
    if (GUILD_ID) {
      await client.application.commands.set(COMMANDS, GUILD_ID);
      console.log(`スラッシュコマンドを登録しました（サーバー ${GUILD_ID}）`);
    } else {
      await client.application.commands.set(COMMANDS);
      console.log("スラッシュコマンドを登録しました（グローバル。反映に時間がかかることがあります）");
    }
  } catch (err) {
    console.error("スラッシュコマンド登録エラー:", err.message);
  }
}

async function handleCommand(interaction) {
  // 念のためサーバー側でも管理者チェック（コマンド定義の権限設定をサーバー管理者が変更しても守る）
  const adminOnly = ["panel", "video", "snappost"];
  if (adminOnly.includes(interaction.commandName) &&
      !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({
      content: "このコマンドは管理者のみ使用できます",
      flags: MessageFlags.Ephemeral
    });
    return;
  }

  // 外部取得などで3秒を超えることがあるので、先に応答を保留する
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  switch (interaction.commandName) {
    case "panel": {
      const guild = interaction.guild;
      const role1 = guild.roles.cache.get("1522070132183269467");
      const role2 = guild.roles.cache.get("1522070352841277620");

      const embed = new EmbedBuilder()
        .setColor(0x5865F2)
        .setTitle("🎭 ロール取得パネル")
        .setDescription(
          "下のリアクションを押すと対応したロールが付与されます。\n" +
          "もう一度押すとロールが外れます。\n\n" +
          `❤️ → **${role1?.name ?? "不明なロール"}**\n` +
          `🔔 → **${role2?.name ?? "不明なロール"}**`
        )
        .setFooter({ text: "リアクションはいつでも変更できます" });

      const panel = await interaction.channel.send({ embeds: [embed] });
      for (const emoji of Object.keys(ROLE_REACTIONS)) {
        await panel.react(emoji);
      }
      await interaction.editReply(
        panel.channelId === PANEL_CHANNEL_ID
          ? "パネルを設置しました"
          : `パネルを設置しました\n⚠️ ロール付与の対象チャンネルは <#${PANEL_CHANNEL_ID}> のみです。このチャンネルではリアクションしてもロールは付きません`
      );
      return;
    }

    case "video": {
      if (!latestVideo) {
        await interaction.editReply("動画データがまだありません");
        return;
      }
      await sendVideo(latestVideo);
      await interaction.editReply("最新動画を送信しました");
      return;
    }

    case "snappost": {
      const snap = await fetchLatestSnapshot();
      if (!snap) {
        await interaction.editReply("Minecraftのバージョン情報が見つかりませんでした");
        return;
      }
      await sendMinecraftPost(snap);
      lastSnapshotId = snap.id; // 自動通知と重複しないように記録
      await interaction.editReply(`${snap.id} の通知を <#${MC_CHANNEL_ID}> に送信しました`);
      return;
    }

    case "snapshot": {
      const snap = await fetchLatestSnapshot();
      if (!snap) {
        await interaction.editReply("Minecraftのバージョン情報が見つかりませんでした");
        return;
      }
      // テスト用：実行したチャンネルに送信（メンション・公開なし）
      await sendMinecraftPost(snap, { channel: interaction.channel, test: true });
      await interaction.editReply(`${snap.id} のテスト通知を送信しました`);
      return;
    }
  }
}

// ========== ボタン ==========
const BUTTON_TOGGLE_NOTIFY = "mc_toggle_notify";
const MC_NOTIFY_ROLE_ID = "1522070352841277620";

client.on("interactionCreate", async (interaction) => {
  if (interaction.isChatInputCommand()) {
    try {
      await handleCommand(interaction);
    } catch (err) {
      console.error(`/${interaction.commandName} エラー:`, err);
      const msg = `処理に失敗しました\nエラー: \`${err.message}\``;
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(msg).catch(() => {});
      } else {
        await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
    return;
  }

  if (!interaction.isButton()) return;

  try {
    // 通知オン/オフ：通知ロールを付け外しする
    if (interaction.customId === BUTTON_TOGGLE_NOTIFY) {
      if (!interaction.inGuild()) return;
      const member = await interaction.guild.members.fetch(interaction.user.id);
      if (member.roles.cache.has(MC_NOTIFY_ROLE_ID)) {
        await member.roles.remove(MC_NOTIFY_ROLE_ID);
        await interaction.reply({
          content: "🔕 Minecraftの更新通知をオフにしました",
          flags: MessageFlags.Ephemeral
        });
      } else {
        await member.roles.add(MC_NOTIFY_ROLE_ID);
        await interaction.reply({
          content: "🔔 Minecraftの更新通知をオンにしました",
          flags: MessageFlags.Ephemeral
        });
      }
      console.log(`通知ボタン: ${interaction.user.tag}`);
    }
  } catch (err) {
    console.error("ボタン処理エラー:", err.message);
    if (!interaction.replied) {
      await interaction.reply({
        content: "処理に失敗しました。時間をおいてもう一度お試しください",
        flags: MessageFlags.Ephemeral
      }).catch(() => {});
    }
  }
});

// ========== リアクション追加 ==========
client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;
  if (reaction.message.channelId !== PANEL_CHANNEL_ID) return;

  if (reaction.partial) {
    try { await reaction.fetch(); } catch { return; }
  }

  const emoji = reaction.emoji.name;
  const roleId = ROLE_REACTIONS[emoji];
  if (!roleId) return;

  try {
    const guild = reaction.message.guild;
    const member = await guild.members.fetch(user.id);
    await member.roles.add(roleId);
    console.log(`ロール付与: ${user.tag} → ${emoji} (${roleId})`);
  } catch (err) {
    console.error("ロール付与エラー:", err.message);
  }
});

// ========== リアクション削除 ==========
client.on("messageReactionRemove", async (reaction, user) => {
  if (user.bot) return;
  if (reaction.message.channelId !== PANEL_CHANNEL_ID) return;

  if (reaction.partial) {
    try { await reaction.fetch(); } catch { return; }
  }

  const emoji = reaction.emoji.name;
  const roleId = ROLE_REACTIONS[emoji];
  if (!roleId) return;

  try {
    const guild = reaction.message.guild;
    const member = await guild.members.fetch(user.id);
    await member.roles.remove(roleId);
    console.log(`ロール削除: ${user.tag} → ${emoji} (${roleId})`);
  } catch (err) {
    console.error("ロール削除エラー:", err.message);
  }
});

// ========== YouTube ==========
async function checkYoutube() {
  try {
    const res = await fetch(YOUTUBE_RSS_URL, { headers: YOUTUBE_HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();

    const entryMatch = text.match(/<entry>([\s\S]*?)<\/entry>/);
    if (!entryMatch) return;

    const entry = entryMatch[1];
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
    const linkMatch = entry.match(/<link rel="alternate"[^>]*href="([^"]+)"/);
    const idMatch = entry.match(/<yt:videoId>([\s\S]*?)<\/yt:videoId>/);
    if (!titleMatch || !linkMatch || !idMatch) return;

    const video = {
      title: titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim(),
      link: linkMatch[1],
      id: idMatch[1].trim()
    };

    latestVideo = video;

    if (lastVideoId === null) {
      lastVideoId = video.id;
      console.log("初回動画保存:", video.title);
      return;
    }

    if (video.id !== lastVideoId) {
      if (lastVideoNotifiedAt && Date.now() - lastVideoNotifiedAt < 60 * 60 * 1000) {
        console.log("1時間インターバル中のためスキップ:", video.title);
        return;
      }

      lastVideoId = video.id;
      lastVideoNotifiedAt = Date.now();
      await sendVideo(video);
      console.log("新動画通知:", video.title);
    }
  } catch (err) {
    console.error("YouTube RSS取得エラー:", err.message);
  }
}

// ========== Minecraft ==========
async function checkMinecraft() {
  try {
    const snap = await fetchLatestSnapshot();
    if (!snap) return;

    latestSnapshot = snap;

    if (lastSnapshotId === null) {
      lastSnapshotId = snap.id;
      console.log("初回Minecraft保存:", snap.id);
      return;
    }

    if (snap.id !== lastSnapshotId) {
      lastSnapshotId = snap.id;
      await sendMinecraftPost(snap);
      console.log("新Minecraft通知:", snap.id);
    }
  } catch (err) {
    console.error("Minecraft API取得エラー:", err.message);
  }
}

async function fetchLatestSnapshot() {
  const res = await fetch(MC_VERSION_API);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();

  // versions は新しい順。正式版とスナップショット系のうち一番新しいものを使う
  const snap = json.versions.find(v => v.type === "release" || v.type === "snapshot");
  if (!snap) return null;
  const isRelease = snap.type === "release";

  // "26.4"            → "minecraft-java-edition-26-4"（正式版）
  // "26.3-pre-3"      → "minecraft-26-3-pre-release-3"
  // "26.1-rc-1"       → "minecraft-26-1-release-candidate-1"
  // "26.3-snapshot-2" → "minecraft-26-3-snapshot-2"
  const versionSlug = snap.id
    .toLowerCase()
    .replace(/\./g, "-")
    .replace(/-rc-/, "-release-candidate-")
    .replace(/-pre-/, "-pre-release-");
  const articleSlug = isRelease
    ? `minecraft-java-edition-${versionSlug}`
    : `minecraft-${versionSlug}`;

  const url = `${MC_ARTICLE_BASE}${articleSlug}`;

  const year = new Date(snap.releaseTime).getFullYear();
  const image = `https://www.minecraft.net/content/dam/minecraftnet/article-asset/${year}/${articleSlug}/new-article-hero-image.jpg`;

  return {
    id: snap.id,
    releaseTime: snap.releaseTime,
    url,
    type: isRelease ? "Release" : detectType(snap.id),
    image
  };
}

function detectType(id) {
  const lower = id.toLowerCase();
  if (lower.includes("preview")) return "Preview";
  if (lower.includes("pre")) return "Pre-release";
  if (lower.includes("rc")) return "Release Candidate";
  return "Snapshot";
}

async function sendVideo(video) {
  const channel = await client.channels.fetch(CHANNEL_ID);
  if (!channel?.isTextBased()) return;

  await channel.send(
    `<@&1522070132183269467>\n📺 新しい動画が投稿されました！\n**${video.title}**\n${video.link}`
  );
}

// options.channel : 送信先（省略時はMinecraft通知チャンネル）
// options.test    : true ならメンション・公開をしない
async function sendMinecraftPost(snap, options = {}) {
  const channel = options.channel ?? await client.channels.fetch(MC_CHANNEL_ID);
  if (!channel?.isTextBased()) return;

  const released = new Date(snap.releaseTime).toLocaleDateString("ja-JP", {
    year: "numeric", month: "long", day: "numeric"
  });

  const embed = new EmbedBuilder()
    .setColor(0x4CAF50)
    .setTitle(snap.type === "Release"
      ? `🎉 Minecraft Java Edition ${snap.id} が正式リリースされました！`
      : `🧪 新しいMinecraft ${snap.type} が公開されました！`)
    .setDescription(`**${snap.id}** (${released})`)
    .setURL(snap.url);

  // 記事画像をダウンロードして添付（取得できなくても通知は送信する）
  const imageBuffer = snap.image ? await fetchImage(snap.image) : null;
  const files = [];
  if (imageBuffer) {
    files.push(new AttachmentBuilder(imageBuffer, { name: IMAGE_FILE_NAME }));
    embed.setImage(`attachment://${IMAGE_FILE_NAME}`);
  }

  // Twitter(現𝕏) の投稿画面を、本文入りで開くリンク
  const TYPE_JA = {
    "Release": "正式リリース",
    "Snapshot": "スナップショット",
    "Pre-release": "プレリリース",
    "Release Candidate": "RC",
    "Preview": "プレビュー"
  };
  const typeJa = TYPE_JA[snap.type] ?? snap.type;
  const tweetText = [
    `📢 Minecraft ${typeJa} が公開！✨`,
    `🏷️ version ${snap.id}`,
    "",
    snap.url
  ].join("\n");
  let tweetUrl = `https://x.com/intent/post?text=${encodeURIComponent(tweetText)}`;
  // ボタンのURLは512文字まで。超える場合は短い本文に切り替える
  if (tweetUrl.length > 512) {
    const shortText = `Minecraft ${snap.id}\n${snap.url}`;
    tweetUrl = `https://x.com/intent/post?text=${encodeURIComponent(shortText)}`;
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("Twitter(現𝕏)でTweet")
      .setURL(tweetUrl),
    new ButtonBuilder()
      .setStyle(ButtonStyle.Secondary)
      .setCustomId(BUTTON_TOGGLE_NOTIFY)
      .setEmoji("🔔")
      .setLabel("通知オン/オフ")
  );

  const msg = await channel.send({
    content: options.test ? undefined : `<@&1522070352841277620>`,
    embeds: [embed],
    components: [row],
    files
  });

  // 画像が取れなかった場合は、後から再取得してメッセージに追加
  if (!imageBuffer && snap.image) retryAddImage(msg, embed, snap.image);

  if (!options.test) {
    await msg.crosspost().catch(err => console.error("公開エラー:", err.message));
  }
}

// ========== 記事画像 ==========
const IMAGE_FILE_NAME = "minecraft-article.jpg";
const IMAGE_RETRY_INTERVAL = 5 * 60 * 1000; // 再取得の間隔（5分）
const IMAGE_RETRY_MAX = 12;                 // 再取得の最大回数（約1時間分）

async function fetchImage(url) {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": YOUTUBE_HEADERS["User-Agent"],
        "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
        "Referer": "https://www.minecraft.net/"
      }
    });
    if (!res.ok) {
      console.log(`記事画像を取得できませんでした (HTTP ${res.status}):`, url);
      return null;
    }
    if (!(res.headers.get("content-type") ?? "").startsWith("image/")) {
      console.log("記事画像のURLが画像ではありませんでした:", url);
      return null;
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.error("記事画像の取得エラー:", err.message);
    return null;
  }
}

function retryAddImage(msg, embed, imageUrl, attempt = 1) {
  setTimeout(async () => {
    const buffer = await fetchImage(imageUrl);
    if (!buffer) {
      if (attempt < IMAGE_RETRY_MAX) {
        retryAddImage(msg, embed, imageUrl, attempt + 1);
      } else {
        console.log("記事画像の追加をあきらめました:", imageUrl);
      }
      return;
    }
    try {
      embed.setImage(`attachment://${IMAGE_FILE_NAME}`);
      await msg.edit({
        embeds: [embed],
        files: [new AttachmentBuilder(buffer, { name: IMAGE_FILE_NAME })]
      });
      console.log(`記事画像を追加しました（${attempt}回目の再試行）`);
    } catch (err) {
      console.error("記事画像の追加エラー:", err.message);
    }
  }, IMAGE_RETRY_INTERVAL);
}

client.login(TOKEN);
