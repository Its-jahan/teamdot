# jdot 2

jdot is an always-on desktop inbox for Mac and Windows, connected to Tempo. It runs only on your own computer. You sign in with your Tempo (Google) account, and jdot shows only your own events: Telegram chats, Figma comments and Plane tasks, already sorted by Tempo.

- No jdot server, no Telegram bot, no database. The old VPS server isn't needed any more.
- Your messages, reminders and notes are stored only on this computer. Your Tempo sign-in and AI key are encrypted with the OS keychain.
- Desktop notifications go off for urgent messages, with a sound if you turn it on.
- Optional AI with **your own Claude subscription** only (Pro or higher, through Claude Code on your computer; one button installs it and you just sign in on Claude's page). Team chats never go to any other AI service: each message gets a short summary and a priority, and when a message mentions a time (“I'll call you in an hour”, “send it by tonight”), jdot sets a reminder. When it's due, jdot rings and brings its window to the front.
- The app lives in the menu bar (Mac) or system tray (Windows) and opens at login.

## Install

**Mac**
1. Download `jdot-mac-arm64.dmg` (M1/M2/M3/M4 Macs) or `jdot-mac-x64.dmg` (older Intel Macs) from the latest release: https://github.com/Its-jahan/teamdot/releases/latest
2. Double-click the `.dmg`. A jdot drive opens: drag **jdot** onto **Applications**, then eject the drive.
3. Open jdot. The first time, macOS says it can't verify the app. Click **Done** (not Move to Trash).
4. Open **System Settings → Privacy & Security**, scroll down to the message about jdot and click **Open Anyway**. Enter your Mac password and click **Open**.

That's only needed once. Updates install by themselves after that. (jdot isn't signed with a paid Apple Developer ID, which is why macOS asks.)

**Windows:** unzip `jdot-windows-x64.zip` into a folder you keep (for example Documents) and run `jdot.exe`. If SmartScreen warns you, click More info, then Run anyway.

## First run

1. Click **Sign in with Tempo**. Your browser opens Tempo's sign-in page.
2. Sign in, then come back to jdot.
3. Optional: under **Tempo & AI**, click **Connect Claude**. jdot installs Claude Code if needed and opens Claude's sign-in; sign in with your own Claude account. jdot never sees your Claude login. To keep your Claude usage low it writes one summary per conversation, once nobody has written for about 2 minutes. Because the messages come from other people, `claude -p` runs read-only: Haiku, every tool removed, no MCP servers, no user settings or hooks, a fresh empty folder, one turn, nothing saved.

## Settings file

Settings live in `config.json` in jdot's data folder:

- Mac: `~/Library/Application Support/jdot/config.json`
- Windows: `%APPDATA%\jdot\config.json`

To change the Tempo address or the paths jdot calls, add a `tempo` block:

```json
{ "tempo": { "base": "https://tempo.blazing.market", "events": "/api/local/events" } }
```

See TEMPO-CONTRACT.md for everything jdot calls.

## Develop

```bash
npm i
npx electron .                    # run
node ../test/mock-tempo.js        # fake Tempo + fake AI on :47700
TEAMDOT_TEMPO_BASE=http://127.0.0.1:47700 npx electron .
```
