# teamdot 2 — source

- `app/` — the desktop app (Electron). Start here: `app/README.md`. What Tempo needs to provide: `app/TEMPO-CONTRACT.md`.
  - `main.js` window, tray, notifications · `core/tempo.js` Tempo sign-in + events · `core/engine.js` sync, AI, reminders · `core/http.js` local API on 127.0.0.1 · `core/store.js` local data · `core/updater.js` required updates from GitHub Releases · `ui/` the screens
- `test/` — `mock-tempo.js` (fake Tempo, AI and GitHub releases), `e2e.js` (the app end to end), `update-e2e.js` (the updater end to end, Linux)
- `build/` — `pack.js` builds Mac (Apple Silicon + Intel) and Windows into `dist/`; `win-icon.mjs` puts the icon on teamdot.exe
- `.github/workflows/release.yml` — builds and publishes a release

```bash
cd app && npm install          # once
npx electron .                 # run the app
node ../test/e2e.js            # full test against the fake Tempo
node ../build/pack.js          # build all three; or: node ../build/pack.js darwin arm64
```

## Releasing a new version (everyone gets it)

1. Push your changes to `main`.
2. On GitHub: **Actions → Release → Run workflow**. Enter the new version (higher than the last one, e.g. `2.2.0`) and, if you like, a line about what changed.
3. In about 5–10 minutes the release is published with `teamdot-mac-arm64.zip`, `teamdot-mac-x64.zip` and `teamdot-windows-x64.zip`. The Mac apps are built and ad-hoc signed on a macOS machine with Apple's codesign; first-time Mac installs need one **Open Anyway** in System Settings (see `app/README.md`).

Every running teamdot checks GitHub when it starts, every 3 hours, and after the computer wakes up. When it finds a newer version it shows the **Update to new version** screen, and the app can't be used until the person updates. Updating downloads the new version, replaces the app and restarts it.

The app reads releases from `Its-jahan/teamdot` (`"teamdot": { "updateRepo": … }` in `app/package.json`). GitHub only shares releases of **public** repos without a sign-in, so either make this repo public, or keep it private and publish releases to a separate public repo: set the Actions variable `RELEASE_REPO` (e.g. `Its-jahan/teamdot-releases`) and a secret `RELEASE_TOKEN` that can write to it, and change `updateRepo` to that repo.
