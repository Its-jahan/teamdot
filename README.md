# teamdot 2 — source

- `app/` — the desktop app (Electron). Start here: `app/README.md`. What Tempo needs to provide: `app/TEMPO-CONTRACT.md`.
  - `main.js` window, tray, notifications · `core/tempo.js` Tempo sign-in + events · `core/engine.js` sync, AI, reminders · `core/http.js` local API on 127.0.0.1 · `core/store.js` local data · `ui/` the inbox screen
- `test/` — `mock-tempo.js` (fake Tempo + fake AI) and `e2e.js` (end-to-end test of the real app)
- `build/` — `pack.js` builds Mac (Apple Silicon + Intel) and Windows into `dist/`; `win-icon.mjs` puts the icon on teamdot.exe

```bash
cd app && npm install          # once
npx electron .                 # run the app
node ../test/e2e.js            # full test against the fake Tempo
node ../build/pack.js          # build all three; or: node ../build/pack.js darwin
```
