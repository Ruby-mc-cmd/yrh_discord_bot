# yrh_discord_bot

ゆるひラボのYouTube新着動画と、Minecraft Java Editionの更新をDiscordに通知するBotです。

## 起動

```
npm install
TOKEN=... CHANNEL_ID=... npm start
```

| 環境変数 | 必須 | 説明 |
| --- | --- | --- |
| `TOKEN` | ○ | Botトークン |
| `CHANNEL_ID` | ○ | YouTube新着通知を送るチャンネルID |
| `GUILD_ID` | | 指定すると、スラッシュコマンドをそのサーバーにだけ登録します（即時反映）。未指定ならグローバル登録で、反映に時間がかかることがあります |

Botの招待時は `bot` と `applications.commands` のスコープが必要です。

## スラッシュコマンド

| コマンド | 権限 | 内容 |
| --- | --- | --- |
| `/panel` | 管理者 | ロール取得パネルを設置 |
| `/video` | 管理者 | 最新動画を再送 |
| `/snapshot` | 全員 | Minecraft通知のテスト表示（メンション・公開なし） |
| `/snappost` | 管理者 | Minecraft通知を本番送信 |
