# teamdot 2

teamdot is an always-on desktop inbox for Mac and Windows, connected to Tempo. It runs only on your own computer. You sign in with your Tempo (Google) account, and teamdot shows only your own events: Telegram chats, Figma comments and Plane tasks, already sorted by Tempo.

- No teamdot server, no Telegram bot, no database. The old VPS server isn't needed any more.
- Your messages, reminders and notes are stored only on this computer. Your Tempo sign-in and AI key are encrypted with the OS keychain.
- Desktop notifications go off for urgent messages, with a sound if you turn it on.
- Optional AI, either with **your own Claude subscription** (Pro or higher, through Claude Code on your computer; one button installs it and you just sign in on Claude's page) or with a DeepSeek API key: each message gets a short summary and a priority, and when a message mentions a time (“I'll call you in an hour”, “send it by tonight”), teamdot sets a reminder. When it's due, teamdot rings and brings its window to the front.
- The app lives in the menu bar (Mac) or system tray (Windows) and opens at login.

## Install

**Mac:** unzip the file, drag `teamdot.app` to Applications, then run this once in Terminal:

```bash
xattr -cr /Applications/teamdot.app && codesign --force --deep -s - /Applications/teamdot.app
```

**Windows:** unzip the file and run `teamdot.exe`. If SmartScreen warns you, click More info, then Run anyway.

## First run

1. Click **Sign in with Tempo**. Your browser opens Tempo's sign-in page.
2. Sign in, then come back to teamdot.
3. Optional: under **Tempo & AI**, click **Connect Claude**. teamdot installs Claude Code if needed and opens Claude's sign-in; sign in with your own Claude account. teamdot never sees your Claude login. To keep your Claude usage low it writes one summary per conversation, once nobody has written for about 2 minutes. Because the messages come from other people, `claude -p` runs read-only: Haiku, every tool removed, no MCP servers, no user settings or hooks, a fresh empty folder, one turn, nothing saved. Or paste a DeepSeek API key instead.

## Settings file

Settings live in `config.json` in teamdot's data folder:

- Mac: `~/Library/Application Support/teamdot/config.json`
- Windows: `%APPDATA%\teamdot\config.json`

To change the Tempo address or the paths teamdot calls, add a `tempo` block:

```json
{ "tempo": { "base": "https://tempo.blazing.market", "events": "/api/local/events" } }
```

See TEMPO-CONTRACT.md for everything teamdot calls.

## Develop

```bash
npm i
npx electron .                    # run
node ../test/mock-tempo.js        # fake Tempo + fake AI on :47700
TEAMDOT_TEMPO_BASE=http://127.0.0.1:47700 npx electron .
```
