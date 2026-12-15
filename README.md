# Arwa's Personal Telegram Assistant

A personal assistant that lives in Telegram and works on your real account through
Telegram's official **Business Chatbot** feature.

> Status: Milestone 1 (availability + auto-replies). Reminders, tasks, notes, etc. are planned (see Roadmap).

## How it connects to your personal account

A normal bot cannot read your private chats. Telegram Business lets you attach **one** bot to your account
(Settings → Business → Chatbots). The bot then receives `business_message` updates for the chats you allow and can
reply *as you* via `business_connection_id`. This is official and does not risk your account (no user-bot/session hacks).
It does not require Premium for the bot, but the Business menu needs your Premium (you have it).
Limits: only one business bot per account; the bot only sees chats you allow; it needs the "reply to messages" right to answer.

## One-time setup (what you need to do)

1. In Telegram open **@BotFather** → `/newbot` → copy the token.
2. @BotFather → `/mybots` → your bot → **Bot Settings → Business Mode → Turn on**.
3. Get your numeric user id from **@userinfobot**.
4. Copy `.env.example` to `.env` and fill in `BOT_TOKEN` and `OWNER_ID`.
5. Run the bot (below), then send `/start` to your bot.
6. Telegram → **Settings → Business → Chatbots** → pick your bot → allow "Reply to messages".
   Choose which chats it may access (you can exclude contacts there too). The bot will message you "Connected".

## Run locally

```powershell
npm install
npm run dev       # development (auto-restart)
npm test          # automated tests
npm run typecheck
npm run build; npm start   # production
```
Requires Node 22.13+ (uses the built-in SQLite, so no database server to install).

## Environment variables

| Name | Required | Meaning |
|---|---|---|
| `BOT_TOKEN` | yes | Token from @BotFather. Secret. |
| `OWNER_ID` | yes | Your Telegram user id. Only you can control the bot; business connections from others are ignored. |
| `DB_PATH` | no | SQLite file path (default `./data/assistant.db`) |
| `LOG_LEVEL` | no | debug / info / warn / error |

`.env` and `data/` are git-ignored.

## Commands (Milestone 1)

| Command | Does |
|---|---|
| `/online /offline /busy /studying /working /sleeping /vacation` | Set status. Add a duration, e.g. `/studying 2h` (reverts to online automatically) |
| `/status` | Current status, switches, current auto-reply |
| `/autoreply on\|off` | Master kill switch for all auto-replies |
| `/setmsg <status> <text>` / `/resetmsg <status>` | Customise or restore a status message |
| `/cooldown <minutes>` | Minimum gap between auto-replies to the same chat (default 360) |
| `/mode all\|selected` | Reply to everyone except excluded, or only to chats you include |
| `/chats` | Buttons to exclude / include / reset recent private chats |
| `/groups` | Buttons to allow / block the groups I have seen (or send `/allowhere` / `/blockhere` inside a group) |
| `/groupcooldown <minutes>` | Minimum gap between replies in one group (default 30) |

Auto-reply rules: private chats only (never groups/channels), never to bots, never while you're online,
never in excluded chats, at most once per cooldown per chat, and not in a chat where you wrote in the last 30 minutes.

## Groups

Telegram Business bots can only see **private** chats, never groups. So for groups the bot works as a normal bot that sits in the group:

- Replies come from the **bot account**, not from you, as a reply to the message that mentioned you.
- It replies only in groups you allowed, only when someone **@mentions you or replies to one of your messages**, and only when your status is not online. Everything else in the group is ignored.
- Setup per group: (1) @BotFather → /mybots → your bot → Bot Settings → **Group Privacy → Turn off** (otherwise the bot cannot see @mentions of you). (2) Add the bot to the group (a group admin may need to do this). (3) Send /allowhere in the group, or use /groups in the bot chat.
- Message text is only checked for your @username and never stored.

## Architecture

```
src/
  index.ts            start-up, long polling, allowed_updates
  bot.ts              wires Telegram events to modules (owner-only commands)
  core/               config, logger, SQLite + migrations, duration parser
  modules/availability/
    statuses.ts       status list + default messages
    decide.ts         pure "should I reply?" function (heavily tested)
    store.ts          database access
    business.ts       handles one incoming business message
tests/                vitest
```
New features become new folders under `src/modules/` with their own tables added as a migration in `core/db.ts`.

## Key decisions

- **TypeScript + grammY**: modern, well maintained Telegram library with Business API support.
- **SQLite (built into Node)**: zero cost, one file, plenty for one user. Needs a persistent disk when deployed.
- **Long polling** (not webhooks): works anywhere, no public URL needed.
- **Privacy**: auto-reply logic stores only chat ids, display names and timestamps. Message text is never stored or logged.
- The decision logic is a pure function so every rule is unit tested.

## Deployment (free options)

The bot must run continuously with a persistent disk for the SQLite file. Options: your own PC/Raspberry Pi
(free, simplest to start), Oracle Cloud Always Free VM, or Fly.io (check current free allowance first).
Use `npm run build` then run `node dist/index.js` under a process manager (pm2 or systemd) with the env variables set.
Deployment guide will be extended once more features land.

## Roadmap

1. ✅ Availability statuses + auto-replies (this branch)
2. Away-message tracking + welcome-back summary
3. Reminders, tasks, notes, journal, daily briefing
4. Natural-language understanding (rule-based first, optional pluggable AI provider)
5. Focus mode, birthdays, website monitoring, scheduled messages, message assistant, smart search
