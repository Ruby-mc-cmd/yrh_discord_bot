import {
  Client, GatewayIntentBits, EmbedBuilder, PermissionFlagsBits, Partials,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags
} from "discord.js";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

const TOKEN = process.env.TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID;
const MC_CHANNEL_ID = "1519156682209497209";
const PANEL_CHANNEL_ID = "1522069540308123780";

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
  await checkYoutube();
  await checkMinecraft();
  setInterval(checkYoutube, 5 * 60 * 1000);
  setInterval(checkMinecraft, 60 * 1000);
});

// ========== コマンド ==========
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  const content = message.content.trim();

  if (content === "!panel") {
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
      await message.reply("このコマンドは管理者のみ使用できます");
      return;
    }

    const guild = message.guild;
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

    const panel = await message.channel.send({ embeds: [embed] });

    for (const emoji of Object.keys(ROLE_REACTIONS)) {
      await panel.react(emoji);
    }

    await message.delete().catch(() => {});
    return;
  }

  if (content === "!video") {
    if (!latestVideo) {
      await message.reply("動画データがまだありません");
      return;
    }
    await sendVideo(latestVideo);
    await message.reply("最新動画を送信しました");
    return;
  }

  if (content === "!snap" || content === "!snapshot") {
    try {
      const snap = await fetchLatestSnapshot();
      if (!snap) {
        await message.reply("Snapshot / Pre-release / Preview が見つかりませんでした");
        return;
      }
      // !snap は実行したチャンネルに、メンションなし・公開なしで送る
      await sendMinecraftPost(snap, { channel: message.channel, test: true });
    } catch (err) {
      console.error("!snapshot エラー:", err);
      await message.reply(`Minecraft情報の取得に失敗しました\nエラー: \`${err.message}\``);
    }
    return;
  }
});

// ========== ボタン ==========
const BUTTON_COPY_LINK = "mc_copy_link";
const BUTTON_TOGGLE_NOTIFY = "mc_toggle_notify";
const MC_NOTIFY_ROLE_ID = "1522070352841277620";

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isButton()) return;

  try {
    // 🔗 リンクをコピー：押した人にだけ記事のURLを表示する
    if (interaction.customId === BUTTON_COPY_LINK) {
      const url = interaction.message.embeds[0]?.url;
      await interaction.reply({
        content: url
          ? `記事のリンクです（スマホは長押し、PCは選択してコピーしてください）\n\`\`\`\n${url}\n\`\`\``
          : "リンクが見つかりませんでした",
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    // 🔔 通知オン/オフ：スナップショット通知のロールを付けたり外したりする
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

  const snap = json.versions.find(v => v.type === "snapshot");
  if (!snap) return null;

  // "26.3-pre-3"  → "minecraft-26-3-pre-release-3"
  // "26.1-rc-1"   → "minecraft-26-1-release-candidate-1"
  // "26.3-snapshot-2" → "minecraft-26-3-snapshot-2"
  const articleSlug = snap.id
    .toLowerCase()
    .replace(/\./g, "-")
    .replace(/-rc-/, "-release-candidate-")
    .replace(/-pre-/, "-pre-release-");

  const url = `${MC_ARTICLE_BASE}minecraft-${articleSlug}`;

  const year = new Date(snap.releaseTime).getFullYear();
  const image = `https://www.minecraft.net/content/dam/minecraftnet/article-asset/${year}/minecraft-${articleSlug}/new-article-hero-image.jpg`;

  return {
    id: snap.id,
    releaseTime: snap.releaseTime,
    url,
    type: detectType(snap.id),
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

// options.channel: 送り先（省略時はMinecraft通知チャンネル）
// options.test: true ならロールのメンションとアナウンス公開をしない
async function sendMinecraftPost(snap, options = {}) {
  const channel = options.channel ?? await client.channels.fetch(MC_CHANNEL_ID);
  if (!channel?.isTextBased()) return;

  const released = new Date(snap.releaseTime).toLocaleDateString("ja-JP", {
    year: "numeric", month: "long", day: "numeric"
  });

  const embed = new EmbedBuilder()
    .setColor(0x4CAF50)
    .setTitle(`🧪 新しいMinecraft ${snap.type} が公開されました！`)
    .setDescription(`**${snap.id}** (${released})`)
    .setURL(snap.url);

  // 記事画像はボットが自分でダウンロードしてファイルとして添付する
  // （まだ公開されていない／minecraft.net に拒否される場合でも、通知自体は送る）
  const imageBuffer = snap.image ? await fetchImage(snap.image) : null;
  const files = [];
  if (imageBuffer) {
    files.push(new AttachmentBuilder(imageBuffer, { name: IMAGE_FILE_NAME }));
    embed.setImage(`attachment://${IMAGE_FILE_NAME}`);
  }

  // X（旧Twitter）の投稿画面を、文章入り状態で開くリンク
  const TYPE_JA = {
    "Snapshot": "スナップショット",
    "Pre-release": "プレリリース",
    "Release Candidate": "RC",
    "Preview": "プレビュー"
  };
  const typeJa = TYPE_JA[snap.type] ?? snap.type;
  const tweetText = [
    `📢 Minecraft ${typeJa} が公開！✨`,
    `🏷️ ${snap.id}`,
    "",
    `🔗 ${snap.url}`
  ].join("\n");
  let tweetUrl = `https://x.com/intent/post?text=${encodeURIComponent(tweetText)}`;
  // Discordのボタンに入るURLは512文字まで。超えたら装飾なしの短い文章にする
  if (tweetUrl.length > 512) {
    const shortText = `Minecraft ${snap.id}\n${snap.url}`;
    tweetUrl = `https://x.com/intent/post?text=${encodeURIComponent(shortText)}`;
  }

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("ツイートする")
      .setURL(tweetUrl),
    new ButtonBuilder()
      .setStyle(ButtonStyle.Secondary)
      .setCustomId(BUTTON_COPY_LINK)
      .setEmoji("🔗")
      .setLabel("リンクをコピー"),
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

  // 画像が取れなかったときは、あとで取りに行ってメッセージに追加する
  if (!imageBuffer && snap.image) retryAddImage(msg, embed, snap.image);

  if (!options.test) {
    await msg.crosspost().catch(err => console.error("公開エラー:", err.message));
  }
}

// ========== 記事画像 ==========
const IMAGE_FILE_NAME = "minecraft-article.jpg";
const IMAGE_RETRY_INTERVAL = 5 * 60 * 1000; // 5分おきに
const IMAGE_RETRY_MAX = 12;                 // 最大12回（約1時間）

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
