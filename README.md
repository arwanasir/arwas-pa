# Arwa's Personal Telegram Assistant

A personal assistant that lives in Telegram and works on your real account through
Telegram's official **Business Chatbot** feature.

> Status: availability, away summary, reminders, tasks, notes and journal are done. Briefing and more are planned (see Roadmap).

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
| `ASSISTANT_NAME` | no | What the assistant calls itself (default `Nova`) |
| `AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL`, `AI_API_KEY`, `AI_CLOUD_OK` | no | Optional AI helper for the message assistant (default none). See "Message assistant". |
| `TIMEZONE` | no | IANA time zone, e.g. `Africa/Addis_Ababa` (defaults to this computer's) |

`.env` and `data/` are git-ignored.

## Commands (Milestone 1)

| Command | Does |
|---|---|
| `/online /offline /busy /studying /class /working /sleeping /quiet /detox /vacation` | Set status. Add a duration, e.g. `/studying 2h` (reverts to online automatically). `/class` = in class or an online session, `/quiet` = not in the mood to talk, `/detox` = off the internet. Every status except online has its own auto-reply and follow-up (`/setmsg`, `/setfollowup`). You can also say "I'm in class", "I'm not in the mood to talk", "I'm taking an internet break" |
| `/status` | Current status, switches, current auto-reply |
| `/autoreply on\|off` | Master kill switch for all auto-replies |
| `/setmsg <status> <text>` / `/resetmsg <status>` | Customise or restore a status message |
| `/chatlang` | Choose per person whether auto-replies are in English (default), Arabic + English (Arabic first) or Arabic only. Tap a name to cycle |
| `/setarabic <status> <text>`, `/setarabic followup <status> <text>`, `/resetarabic ...` | Your own Arabic auto-reply and follow-up texts (defaults are built in). The Arabic text is used for people you chose in `/chatlang`; the English text is still your `/setmsg` one |
| `npm run backup` | (terminal) Saves a safe copy of your database to `backups/` |
| `/cooldown <minutes>` | How long after the first auto-reply a person must wait before they can get the follow-up message (default 10) |
| `/followup`, `/followup on\|off`, `/setfollowup <status> <text>`, `/resetfollowup <status>` | The different second message for someone who writes again while your status is unchanged |
| `/mode all\|selected` | Reply to everyone except excluded, or only to chats you include |
| `/chats` | Buttons to exclude / include / reset recent private chats |
| `/groups` | Buttons to allow / block the groups I have seen (or send `/allowhere` / `/blockhere` inside a group) |
| `/missed` | Who wrote while you were away (or during your last time away), with links to open each chat and a "Handled" button |
| `/tag` | Tap a chat to cycle its category: personal / work / other (used in the summary) |
| `/remind <when and what>` | Create a reminder. You can also just write a sentence: `remind me tomorrow at 10 AM to submit my internship report` |
| `/reminders` | List open reminders with ✅ complete and 🗑 delete buttons (delete asks to confirm) |
| `/remedit <id> <new time and/or wording>` | Edit a reminder, e.g. `/remedit 3 friday 5pm` |
| `/task <what, by when, #category>` | Add a task, or just write `add task finish the report by friday 5pm #work` |
| `/tasks`, `/tasks work`, `/tasks done`, `/tasks categories`, `/overdue` | Pending tasks (overdue first, grouped by category), one category, completed, category list, overdue only |
| `/done <id>`, `/taskedit <id> <changes>` | Complete or edit (`/taskedit 3 by monday #school`, `/taskedit 3 nodue`) |
| `/note <text #category>` | Save a note, or write `remember that I want to learn Redis Streams` / `save this idea for my next project` |
| `/notes`, `/notes #work`, `/notes last week`, `/notes redis streams`, `/notes categories` | List, filter by category / date, or search notes. Combine them: `/notes #ideas last month backend` |
| `/pin <id>`, `/unpin <id>` | Mark a note important: pinned notes appear in your daily briefing (notes tagged `#important` are pinned automatically) |
| `/find <words> [last week]` | Smart search across notes, journal, tasks and reminders (no AI needed). Also: "find anything about redis", "where did I put the wifi password" |
| `/ask <question>` | Short answer from your saved items (needs the AI helper) |
| `/explain`, `/translate [lang:]`, `/reply [hint]`, `/rewrite <tone>`, `/lang <language>` | Message assistant: forward a message or reply to one (see below) |
| `/schedule <when> to <name>: <text>`, `/scheduled` | Schedule a message from your account (needs your approval, see below) |
| `/monitor add example.com`, `/monitors`, `/monitor remove <id>` | Website monitoring (see below) |
| `/focus 25m physics`, `/focus stop`, `/focus stats` | Focus mode (see below) |
| `/briefing`, `/briefing now`, `/briefing on`, `/briefing off`, `/briefing time 7:30` | Daily briefing settings (buttons), send one now, turn it on/off, set the delivery time |
| `/noteedit <id> <new text #category>` | Edit a note (only `#category` changes just the category) |
| `/journal <thought>`, `/journal on`, `/journal off` | Add an entry; or turn on journal mode, where everything you write is saved |
| `/entries`, `/entries yesterday`, `/entries redis` | Read or search journal entries |
| `/groupcooldown <minutes>` | Minimum gap between replies in one group (default 30) |

Auto-reply rules: private chats only (never groups/channels), never to bots, never while you're online,
never in excluded chats, at most two replies per person per away period (first the status message, then a different follow-up after the cooldown, then silence; a new status starts over), and not in a chat where you wrote in the last 30 minutes.

## Notes and journal

Notes are for facts and ideas (category with `#tag`, default "general"); the journal is for thoughts, stored with a timestamp.
Both are searchable with SQLite full-text search (FTS5) including word stems: "learning" finds "learn", "books I wanted to read" finds your reading list.
Search tries "all words" first and falls back to "any word". Date words work in /notes and /entries: today, yesterday, this week,
last week, this month, last month, past 7 days. Deleting always asks for confirmation.
In **journal mode** (`/journal on`) every plain message you send is saved as an entry, except commands and
sentences that are reminders, tasks or notes. Turn it off with `/journal off`.

**Privacy:** unlike the message-tracking features, notes and journal entries are stored as text, because you asked me to keep them.
They sit unencrypted in the SQLite file (`DB_PATH`), so keep that file private (it is git-ignored) and use disk encryption
(BitLocker) on the machine that hosts the bot.

## Talking to the assistant

The assistant is called **Nova** by default (change it with `ASSISTANT_NAME`). It is friendly and short, and always talks to you as Arwa.
`/start` introduces it and `/help` opens a **button menu** (Availability, Reminders, Tasks, Notes, Briefing, Groups).

You do not have to use commands. Plain sentences work, using simple built-in rules (no AI, no cost, works offline):

| You write | It does |
|---|---|
| `I'm studying for 2 hours`, `I'm busy`, `I'm going to sleep`, `I'm back` | changes your status |
| `what's my status?` | `/status` |
| `what's my day look like?` | `/briefing now` |
| `show my tasks`, `what's overdue`, `list my reminders` | `/tasks`, `/overdue`, `/reminders` |
| `who messaged me?` | `/missed` |
| `find notes about redis`, `search my journal for exams` | searches |
| `remind me ...`, `add task ...`, `remember that ...` | handled by the reminder, task and note modules |
| `hello`, `thanks` | a friendly reply |

Status changes only match when the whole sentence is a status request, so "I'm working on my thesis tonight" is **not** treated as a status change.
Sentences it doesn't understand are ignored (or saved, if journal mode is on). It never guesses and never sends anything to other people.

**AI:** only the message assistant and `/ask` need it (see "Message assistant"). `modules/assistant/ai.ts` defines a pluggable `AiProvider` (default `none`, or Ollama / any OpenAI-compatible service that you set up yourself).
I will ask you before adding any paid or hosted AI service.

## Smart search

`/find redis streams` looks through your **notes, journal, tasks and reminders** at once and groups the results. Add a time to narrow it: `/find exam last week`. Notes and journal use full-text search with stemming (`exam` finds `exams`); tasks and reminders use simple substring matching. It needs no AI and costs nothing.

`/ask what was my project idea?` is optional and needs the AI helper. It finds the best 4 matches per area, gives only those to the AI, and shows which items it used. With Ollama nothing leaves your computer. Saved text is wrapped in tags and the AI is told to treat it as data, not instructions. Search results are never logged.

## Message assistant (needs an AI helper)

Forward me a message and tap what you want, or reply to a message with a command:

| | |
|---|---|
| 📖 Explain, `/explain` | What it means, what the sender wants, whether it needs an answer |
| 🌍 Translate, `/translate`, `/translate French: text` | By default English → Arabic and anything else → English. `/lang Arabic` fixes one language, `/lang auto` goes back |
| 💬 Suggest reply, `/reply`, `/reply say I can't come` | Three short options: friendly, neutral, brief |
| ✏️ Rewrite tone, `/rewrite formal <text>` | Tones: friendly, formal, polite, casual, short, confident |

You can also put the text right after the command instead of replying to a message.

- **Only what you give me.** I never read your chats for this. I act only on messages you forward or reply to, and nothing is sent to the AI until you tap a button or run a command.
- **I never send anything for you.** Suggestions and rewrites are shown to you to copy. (Sending later is a separate feature, /schedule, with its own approval.)
- **Memory:** a forwarded text is kept in memory only (never saved to disk) and forgotten after an hour or when the bot restarts. The text is never written to the log.
- **Safety:** the message is wrapped so the AI treats it as text to work on and ignores instructions hidden inside it. The AI's answer is only ever shown to you, as plain text.
- **No AI configured (the default):** I explain how to set it up. Every other feature works without AI.

### Choosing the AI helper (your decision, all optional)

Set in `.env`:

1. **Ollama (free, private, recommended).** Install it from ollama.com, run `ollama pull qwen2.5:3b`, then put `AI_PROVIDER=ollama` in `.env` (the model defaults to `qwen2.5:3b`). It runs on your own computer, so nothing leaves it. Qwen 2.5 is a good fit for English and Arabic. `qwen2.5:3b` (about 2 GB) runs on most laptops; with 16 GB of RAM, `ollama pull qwen2.5:7b` plus `AI_MODEL=qwen2.5:7b` gives clearly better Arabic. Without a good graphics card, answers take several seconds. Small models make mistakes, so double-check important translations.
2. **Any OpenAI-compatible service**: `AI_PROVIDER=openai-compatible`, `AI_BASE_URL=...`, `AI_MODEL=...`, optionally `AI_API_KEY=...`. A local one (for example LM Studio at `http://localhost:1234/v1`) is fine. If the address is **not on your computer**, your messages travel to that company and I refuse to start unless you add `AI_CLOUD_OK=yes`. Check the service's price and privacy terms first; many have free tiers, some of them use your data for training. I have not chosen or signed up for any service.

## Scheduled messages

Write a message now, have it sent later **from your own account** (as you, through Telegram Business).

- `/schedule tomorrow at 9am to Sara: Good luck with your exam!` (or `/schedule to Sara on friday at 6pm: See you`). The person is found by name or username among people who have written to you.
- I show you the exact **person, time and text**. **Nothing is sent unless you approve it** with a button, and you choose:
  - **Send automatically** at that time, or
  - **Ask me first**: at that time I message you the text with Send now / Skip buttons.
- Unapproved drafts are deleted after an hour. `/scheduled` lists what is waiting, each with a Cancel button.
- If the bot was off at the planned time and it is more than 30 minutes late, an "automatic" message is **not** sent late on its own: I ask you first. Questions nobody answers expire after 24 hours.
- A failed send is tried 3 times, then I message you the text so you can send it yourself.
- **Privacy:** the text is stored only until the message is sent, cancelled, skipped or expired, then erased. Only who and when are kept.
- **Telegram limit:** a business bot can only send in private chats where the other person **wrote to you in the last 24 hours** (Telegram's own rule for `can_reply`). I warn you when scheduling if that is probably not the case. This is why you can't schedule a message to someone you haven't heard from lately.
- Private chats only. Groups are not supported (the bot would write as itself, not as you).
- Needs the Business connection with "Reply to messages" allowed. Without it, `/schedule` tells you how to connect.

## Website monitoring

Watch your sites (blog, project, server) and get a message when one goes down and when it is back.

- `/monitor add example.com` (checks every 5 minutes) or `/monitor add https://myblog.com every 10m My blog`. Interval: 1 minute to 24 hours.
- `/monitors` lists them with buttons: check now, pause/resume, remove (asks first). `/monitor check` tests all of them immediately.
- Plain sentences: `monitor example.com`, `are my websites up?`
- A site is declared **down** only after 2 failed checks in a row (the second check comes 1 minute after the first), so one hiccup does not wake you up. You get one "down" message, no repeats, then one "back up after 12m" message.
- "Up" means the site answers with a code below 400 within 10 seconds. I only look at the answer code, never at the page content.
- Only http:// and https:// addresses, no passwords inside the link (nothing secret is stored). Up to 20 sites.
- If the bot itself is off or your computer is offline, nothing is checked, and a site that went down meanwhile is noticed after restart. For 24/7 monitoring run the bot on an always-on machine (see Deployment).

## Focus mode

For study or deep work: `/focus 25m physics` (default 25 minutes, up to 12 hours; the label is optional).

- Sets your status to **busy** for the session, so your normal busy auto-reply tells people you are focusing. If you are not online already, or you add `quiet` (`/focus 1h thesis quiet`), your status is left alone.
- Reminders and task notices still reach you.
- When time is up you get a message with today's total and buttons for another session or your stats.
- `/focus` shows the time left, `/focus stop` ends it early (your status goes back to online, and only the time you really focused is counted), `/focus stats` shows today, the last 7 days, all time and your most-focused labels.
- Plain sentences work too: `focus for 45 minutes`, `stop focus`, `focus stats`.
- Only the label, start and length of each session are stored.

## Daily briefing

A short morning message with what matters today: your status (if not online), overdue tasks, today's reminders, tasks due today,
deadlines in the next 7 days, and pinned notes. Sections with nothing in them are left out.

- **Off by default.** Turn it on with `/briefing on` (or `/briefing` and the buttons). Default time is 08:00 in your `TIMEZONE`.
- Choose the time (`/briefing time 7:30`) and which sections to include with the buttons in `/briefing`.
- `/briefing now` sends one immediately, any time.
- Sent once per day. If the bot was off at the delivery time it still sends up to 3 hours late; after that it skips the day instead of sending stale news.
- If sending fails (e.g. no internet), it retries on the next 30-second heartbeat.

## Tasks

`add task finish the internship report by friday 5pm #work` creates a task with a deadline and the category "work".
Without a #category it goes to "general"; without a date there is no deadline. A date without a time means 18:00.
Lists show overdue tasks first (🔴), then each category. Buttons on the list complete (✅) or delete (🗑, with confirmation).
Deadline notices: one message when a task is due within 24 hours (not sent if you set a deadline that is already that close)
and one when the deadline arrives, each with ✅ Done and ➡️ +1 day buttons. Each notice is sent at most once.

## Reminders

Write naturally, in English. Examples that work:

- `remind me tomorrow at 10 AM to submit my internship report`
- `remind me to call mom on friday at 5pm`
- `/remind in 2 hours drink water`
- Recurring: `remind me every monday at 8am to go to the gym`, `every weekday at 9`, `every 2 hours`, `daily`, `every monday and thursday`, `monthly`

Rules: a day without a time means 09:00; a time without a day means the next time it happens; the past is rejected.
When a reminder is due you get a message with ✅ Done, 💤 10 min and 💤 1 hour buttons.
A one-off reminder stays in /reminders (marked 🔔) until you tick it off. Recurring ones keep repeating until you delete them.
If the bot was off when a reminder came due, it is delivered as soon as the bot is back (marked "was due ...").
Dates are understood by the free open-source `chrono-node` library, so there are no AI costs. Times use your `TIMEZONE` (daylight saving handled).
Reminders are checked every 30 seconds, so delivery can be up to about 30 seconds late.

## Away tracking and welcome-back summary

An "away session" starts when your status leaves *online* and ends when you go back online
(by command, or automatically when a timed status like `/studying 2h` runs out; checked every 30 seconds).
While away, every private message to you (even ones that did not get an auto-reply because of the cooldown) and every
mention of you in an allowed group is counted. When the session ends you get:

> Welcome back, Arwa! You were away for 2h 10m and received 7 messages in 5 conversations. 3 personal, 2 work-related, 2 other. ⚠️ 2 conversations may need your attention.

A button shows the conversations (name, count, last time) with a link to open the original chat. Press ✅ to mark one handled.
"Needs attention" means: not yet handled and either a group mention, a work chat, or 3+ messages.

**Privacy:** only counts, times and chat ids are stored, never message text. That also means the bot cannot show you the
messages themselves; use the link to read them in Telegram. The bot never sends anything beyond the configured auto-replies.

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
    group.ts          handles @mentions in allowed groups
  modules/notes/, journal/  storage, FTS search, commands
  core/fts.ts         turns free text into safe full-text queries
  modules/tasks/      task parsing, storage, deadline notices, commands
  modules/assistant/  name and voice, sentence-to-command rules, help menu, AI provider interface
  modules/search/     smart search (/find over notes, journal, tasks, reminders; /ask)
  modules/msgassist/  message helper: forward flow, prompts, in-memory cache, commands
  modules/scheduled/  scheduled messages: parsing, approval flow, sending, commands
  modules/monitor/    website monitors: storage, checks, down/up alerts, commands
  modules/focus/      focus sessions: parsing, storage and stats, end-of-session notice, commands
  modules/briefing/   daily briefing: settings store, message builder, scheduler, commands
  core/jobs.ts        the 30-second heartbeat (reminders + task notices + daily briefing)
  modules/reminders/  natural-language parsing, recurrence, storage, scheduler, commands
  modules/away/       away sessions, per-chat counts, summary text
tests/                vitest
```
New features become new folders under `src/modules/` with their own tables added as a migration in `core/db.ts`.

## Key decisions

- **TypeScript + grammY**: modern, well maintained Telegram library with Business API support.
- **SQLite (built into Node)**: zero cost, one file, plenty for one user. Needs a persistent disk when deployed.
- **Long polling** (not webhooks): works anywhere, no public URL needed.
- **Privacy**: auto-reply logic stores only chat ids, display names and timestamps. Message text is never stored or logged.
- The decision logic is a pure function so every rule is unit tested.

## Deployment (keeping it running 24/7)

The assistant only works while the program is running on a computer that is awake and online. The full guide is in **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**: choosing where to run it (your own PC without sleep, a spare computer or Raspberry Pi, a free cloud VM, Docker), starting it automatically with pm2, systemd or Windows Task Scheduler, backups (`npm run backup`), updating, a security checklist and troubleshooting.

Quick start on the machine that will run it:

```
npm ci
npm run build
npm start
```

Only one copy may run per bot token. Files: `deploy/ecosystem.config.cjs` (pm2), `deploy/arwas-pa.service` (systemd), `deploy/windows-task.ps1` (Task Scheduler, untested), `Dockerfile` (untested).

## Roadmap

1. ✅ Availability statuses + auto-replies (this branch)
2. ✅ Away-message tracking + welcome-back summary
3. ✅ Reminders
4. ✅ Tasks
5. ✅ Notes and journal (with search)
5b. ✅ Daily briefing
6. ✅ Assistant name, help menu, natural-language understanding (rule-based; AI provider interface ready)
7. ✅ Focus mode
8. ✅ Website monitoring
9. ✅ Scheduled messages (with approval)
10. ✅ Message assistant (explain, translate, reply, rewrite)
11. ✅ Smart search (`/find`, `/ask`)
12. ✅ Deployment guide (pm2, systemd, Task Scheduler, Docker, backups)
