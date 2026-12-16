# Deployment guide: keeping the assistant running 24/7

The assistant is a normal Node.js program. It checks Telegram for new messages (long polling), so:

- It only works **while the program is running and the computer is awake and online**. When your PC sleeps, auto-replies, reminders, monitoring, scheduled messages and the daily briefing all pause. Telegram keeps your messages for a while, and the bot catches up after waking, but late auto-replies are not much use.
- It needs **no open ports and no domain name**. It only makes outgoing connections, so you never have to change your router or firewall.
- Your **data lives in one file** (`data/assistant.db`) and your **secrets in one file** (`.env`). Moving or backing up the assistant means copying those two.

> **Golden rule: only ONE copy may run per bot token.** If two copies run (for example `npm run dev` on your PC and the server), Telegram answers `409: Conflict: terminated by other getUpdates request` and one of them stops. Stop the old one before starting a new one.

Nothing here is a Telegram setting. Your Business connection stays as it is when you move the bot.

---

## 1. Pick where it runs

| Option | Cost | Always on? | Effort | Good for |
|---|---|---|---|---|
| **A. Your own PC, never sleeping** | free (a little electricity) | only while the PC is on and online | lowest | starting today |
| **B. Spare laptop / old PC / Raspberry Pi at home** | free if you own one | yes | low | most reliable simple setup |
| **C. Free cloud VM** (e.g. Oracle Cloud "Always Free") | free tier, but sign-up usually asks for a card | yes | medium | PC off, no hardware at home |
| **D. Container host** (e.g. Fly.io, any Docker host) | check current prices, often not free | yes | medium | if you like Docker |

I cannot check live prices or free-tier rules, and they change. **Read the provider's current terms before you sign up, and never enter a card unless you decide to.** I will not create accounts or spend money for you.

**The AI helper (Ollama) only works where Ollama runs.** On a small cloud machine, leave `AI_PROVIDER=none`: everything else works, only explain/translate/reply/rewrite and `/ask` need the AI. A home PC or Raspberry Pi 5 can run `qwen2.5:3b` slowly. Do not point a cloud bot at your home PC's Ollama over the internet.

---

## 2. Prepare the code (all options)

You need **Node.js 22.13 or newer** (24 is what it was developed on) and Git.

```powershell
git clone https://github.com/arwanasir/arwas-pa.git
cd arwas-pa
npm ci
npm run build
```

Create the private file from the template and fill it in (see the README for each value):

```powershell
Copy-Item .env.example .env      # Linux: cp .env.example .env
notepad .env                     # Linux: nano .env
```

Check it works before automating anything:

```powershell
npm start
```

You should see `Assistant running as @your_bot`. Send `/start`. Stop it with Ctrl+C.

---

## 3. Option A or B on Windows

### 3a. Stop the PC from sleeping
Settings → System → Power & sleep → "When plugged in, PC goes to sleep after" → **Never**. The screen may still turn off. Keep the laptop plugged in. If it is a laptop, also set "closing the lid" to **Do nothing** (Control Panel → Power Options → Choose what closing the lid does).

### 3b. Start it automatically (pick one)

**pm2 (recommended, also works on Linux):**
```powershell
npm install -g pm2
pm2 start deploy/ecosystem.config.cjs
pm2 save
pm2 status
pm2 logs arwas-pa
```
pm2 restarts the bot if it crashes. To also start it after a reboot on Windows, the simplest reliable way is Task Scheduler running `pm2 resurrect` at logon. If that sounds fiddly, use the next option instead.

**Windows Task Scheduler script (starts at login, restarts on crash).** *This script was not tested by the author.* Read `deploy/windows-task.ps1`, then run:
```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows-task.ps1
Start-ScheduledTask -TaskName ArwaAssistant
```
Remove it with `Unregister-ScheduledTask -TaskName ArwaAssistant -Confirm:$false`. The bot starts when you **log in**, so enable automatic login or just log in after a reboot.

Windows Update may restart the PC. After a restart the bot only comes back once you log in.

---

## 4. Option B on Linux / Raspberry Pi

Install Node 22+ (for example from nodesource.com or `nvm`), then do section 2. Use systemd so it starts at boot and restarts on crashes.

```bash
nano deploy/arwas-pa.service          # replace CHANGE_ME (twice) with your Linux user name
sudo cp deploy/arwas-pa.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now arwas-pa
systemctl status arwas-pa
journalctl -u arwas-pa -f             # live logs, Ctrl+C to leave
```

Change `ExecStart=/usr/bin/node` if `which node` prints a different path. Set the time zone of the machine or put `TIMEZONE=Region/City` in `.env`.

Pi tips: use a good SD card or SSD (databases wear cheap cards), give it a reliable power supply, and keep it on Ethernet if you can.

---

## 5. Option C: a free cloud VM (example: Oracle Cloud Always Free)

1. Create the account yourself (they usually verify with a card; they say Always Free resources are not charged, but check their current terms).
2. Create a small Ubuntu VM. Download the SSH key they give you and keep it private.
3. Connect: `ssh -i <your-key> ubuntu@<vm-ip>`
4. Install Node 22+ and Git, then follow **section 4** (Linux / systemd) and section 2.
5. Do not open any ports. The bot does not need them. Keep the default firewall.
6. Set `AI_PROVIDER=none` unless you also install Ollama on that VM (slow on small VMs).
7. Copy your existing data if you want to keep it (section 7).

Free tiers can be reclaimed if they sit idle, and providers can change their rules. Keep a backup (section 7) somewhere other than the VM.

## 6. Option D: Docker

A `Dockerfile` is included. *It was not tested by the author* (no Docker engine was running).

```bash
docker build -t arwas-pa .
docker run -d --name arwas-pa --restart unless-stopped \
  --env-file .env -v arwas-pa-data:/data arwas-pa
docker logs -f arwas-pa
```
On a host such as Fly.io you would set the variables from `.env.example` as secrets with the host's tool (never put the real `.env` in the image or in Git) and attach a persistent volume at `/data`. Follow that host's current documentation for the exact commands.

---

## 7. Backups and moving to another machine

The database holds your notes, journal, tasks, reminders and settings. It is private: store backups somewhere only you can open.

```powershell
npm run backup
```
This saves a consistent copy to `backups/assistant-YYYYMMDD-HHMMSS.db` (safe while the bot runs) and keeps the newest 14 (`BACKUP_KEEP=30` in `.env` changes that, `BACKUP_DIR=` changes the folder). Copy the newest file to a USB stick or private cloud drive now and then. Run it daily with Task Scheduler (Windows) or `crontab -e` (Linux): `0 3 * * * cd /home/you/arwas-pa && npm run backup`.

**Restore or move:** stop the bot, put the backup file at `data/assistant.db` (delete any `assistant.db-wal` and `assistant.db-shm` files next to it), copy your `.env`, start the bot.

---

## 8. Updating to a new version

```powershell
git pull
npm ci
npm run build
pm2 restart arwas-pa           # or: sudo systemctl restart arwas-pa
```
Database changes are applied automatically at start-up. Run `npm run backup` first if you want to be extra safe.

---

## 9. Checking that it is alive

- Send `/status` in Telegram. If it answers, it is running.
- Logs: `pm2 logs arwas-pa`, `journalctl -u arwas-pa -f`, or the terminal. Message texts are never written to the logs.
- Website monitoring (`/monitors`) watches other sites, but note the bot **cannot monitor itself**: if it is down, nobody can tell you.

## 10. Security checklist

- `.env` is in `.gitignore`. Never commit it, paste the token in chats, or store it in a cloud drive that others can see. If a token leaks, use `/revoke` in @BotFather and update `.env`.
- Only your Telegram ID (`OWNER_ID`) can control the assistant.
- Keep the machine updated, and use a strong account password and, for servers, SSH keys instead of passwords.
- Backups contain your private notes: treat them like the database.
- `AI_CLOUD_OK` stays empty unless you decided to send text to an outside AI service.

## 11. Troubleshooting

| Message / symptom | Meaning and fix |
|---|---|
| `409: Conflict: terminated by other getUpdates request` | Two copies are running. Stop the other one (pm2, service, or a terminal with `npm run dev`). |
| `BOT_TOKEN is missing` | `.env` is missing or not in the folder the bot starts from. Start it from the project folder. |
| `OWNER_ID must be your numeric Telegram user id` | `OWNER_ID` is empty or not digits only. |
| Bot does not answer after the PC woke up | Give it a minute. If still silent, restart it and check the logs. |
| `SyntaxError` / `node:sqlite` errors | Node is too old. Install Node 22.13 or newer (`node -v`). |
| Reminders at the wrong time | Set `TIMEZONE=Region/City` (for example `Africa/Addis_Ababa`) in `.env`. |
| Auto-replies silent | Check `/status` (not online?), `/autoreply`, the business connection in Telegram, and the log line `Business message: no reply (reason)`. |
| AI helper errors | Is Ollama running on the **same machine**? `ollama list` should show your model. |
