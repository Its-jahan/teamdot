// jdot desktop — runs entirely on this computer: signs in to Tempo with your own account, pulls only your
// events (Telegram chats, Figma comments, Plane), triages them and rings reminders. No jdot server.
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, nativeImage, shell, dialog, session, safeStorage, powerMonitor } = require("electron");
const path = require("path");
const fs = require("fs");
const { Store } = require("./core/store");
const { Tempo } = require("./core/tempo");
const { Shots, electronCrop } = require("./core/shots");
const { Engine } = require("./core/engine");
const { createServer } = require("./core/http");
const { Updater } = require("./core/updater");
const { Claude } = require("./core/claude");

const IS_MAC = process.platform === "darwin";
const ASSETS = path.join(__dirname, "assets");
const VERSION = app.getVersion();
if (process.env.TEAMDOT_USER_DATA) app.setPath("userData", process.env.TEAMDOT_USER_DATA); // tests
const DATA = () => app.getPath("userData");

// ── renamed from "teamdot" to "jdot" ──
// 1) a Mac app updated by an old teamdot still sits in teamdot.app: move it to jdot.app once and restart from there
function moveMacBundle() {
  if (!IS_MAC || !app.isPackaged) return false;
  const m = process.execPath.match(/^(.*\/)teamdot\.app\/Contents\/MacOS\//);
  if (!m) return false;
  const oldB = `${m[1]}teamdot.app`, newB = `${m[1]}jdot.app`;
  if (fs.existsSync(newB)) return false;
  try { fs.renameSync(oldB, newB); } catch { return false; }
  app.relaunch({ execPath: `${newB}/Contents/MacOS/jdot`, args: process.argv.slice(1) });
  app.exit(0);
  return true;
}
// 2) carry the old data folder over (inbox, reminders, notes, settings). The Tempo sign-in was encrypted with
//    teamdot's keychain entry, so on a Mac people sign in to Tempo once more.
function migrateData() {
  if (process.env.TEAMDOT_USER_DATA) return;
  const neu = app.getPath("userData"), old = path.join(app.getPath("appData"), "teamdot");
  try {
    if (!fs.existsSync(old) || fs.existsSync(path.join(neu, "inbox.json")) || fs.existsSync(path.join(neu, "config.json"))) return;
    fs.cpSync(old, neu, { recursive: true, force: false, errorOnExist: false, filter: (src) => !/^Singleton|^LOCK$|\.lock$/.test(path.basename(src)) });
    const c = JSON.parse(fs.readFileSync(path.join(neu, "config.json"), "utf8"));
    if (c.launchAtLoginSet) { c.launchAtLoginSet = false; fs.writeFileSync(path.join(neu, "config.json"), JSON.stringify(c, null, 2)); } // register "open at login" again under the new name
  } catch (e) { console.error("teamdot → jdot migration:", e.message); }
}
const MOVING = moveMacBundle();
if (!MOVING) migrateData();
const CONFIG = () => path.join(DATA(), "config.json");
const START_HIDDEN = process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAsHidden;
const PREFERRED_PORT = 47615; // stable, so Tempo sees the same sign-in redirect address every time

let win = null, tray = null, quitting = false, unread = 0, local = null, engine = null, updater = null, appUrl = "";
const liveNotifications = new Set();

// ── config (plain) + secrets (encrypted with the OS keychain via safeStorage) ──
function readConfig() { try { return JSON.parse(fs.readFileSync(CONFIG(), "utf8")); } catch { return {}; } }
function writeConfig(patch) { const c = { ...readConfig(), ...patch }; fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(CONFIG(), JSON.stringify(c, null, 2)); return c; }

function secretFile(name) {
  const file = () => path.join(DATA(), name);
  let cache;
  const enc = () => safeStorage.isEncryptionAvailable();
  return {
    get() {
      if (cache !== undefined) return cache;
      try {
        const buf = fs.readFileSync(file());
        cache = JSON.parse(buf[0] === 0x7b ? buf.toString("utf8") : safeStorage.decryptString(buf));
      } catch { cache = null; }
      return cache;
    },
    set(obj) {
      cache = obj;
      fs.mkdirSync(DATA(), { recursive: true });
      const json = JSON.stringify(obj);
      fs.writeFileSync(file(), enc() ? safeStorage.encryptString(json) : json, { mode: 0o600 });
    },
    clear() { cache = null; try { fs.unlinkSync(file()); } catch {} },
  };
}

// AI is Claude only (each person's own subscription via Claude Code). Older versions could store an API key: remove it.
const settings = {
  get() {
    const c = readConfig();
    return { ai: { provider: c.ai?.provider === "claude" ? "claude" : "off" }, prefs: {
      quietMinutes: Math.min(30, Math.max(1, Number(c.prefs?.quietMinutes) || 5)),
      // other names people use for you in group chats (nickname, Persian spelling, @handle)
      names: (Array.isArray(c.prefs?.names) ? c.prefs.names : []).map((n) => String(n).trim()).filter(Boolean).slice(0, 10),
      summaryLang: c.prefs?.summaryLang === "fa" ? "fa" : "en",
      appLang: c.prefs?.appLang === "fa" ? "fa" : c.prefs?.appLang === "en" ? "en" : "",
    }, plane: {
      // Plane task ids in chats link to the task (config.json "plane" can change these)
      base: String(c.plane?.base || "https://plane.blazingbros.io").replace(/\/+$/, ""), workspace: String(c.plane?.workspace || "blazing"),
      projects: Array.isArray(c.plane?.projects) ? c.plane.projects.map(String) : ["DSG", "DES", "IRANVIDEOS"],
    } };
  },
  set({ ai, prefs, plane }) {
    if (plane) writeConfig({ plane: { ...(readConfig().plane || {}), ...plane } });
    if (ai) writeConfig({ ai: { provider: ai.provider === "claude" ? "claude" : "off" } });
    if (prefs) writeConfig({ prefs: { ...(readConfig().prefs || {}), ...prefs } });
  },
};
function dropOldApiKey() { secretFile("ai.bin").clear(); const c = readConfig(); if (c.ai && (c.ai.base || c.ai.model || c.ai.provider === "api")) writeConfig({ ai: { provider: c.ai.provider === "claude" ? "claude" : "off" } }); }

function tempoConfig() {
  const c = readConfig().tempo || {};
  if (process.env.TEAMDOT_TEMPO_BASE) c.base = process.env.TEAMDOT_TEMPO_BASE;
  if (process.env.TEAMDOT_POLL_SECONDS) c.pollSeconds = Number(process.env.TEAMDOT_POLL_SECONDS);
  if (process.env.TEAMDOT_WAIT_SECONDS) c.waitSeconds = Number(process.env.TEAMDOT_WAIT_SECONDS);
  return c;
}

// ── single instance ──
if (MOVING) { /* restarting from jdot.app */ }
else if (!app.requestSingleInstanceLock()) { app.quit(); }
else app.on("second-instance", () => showWindow());
app.setAppUserModelId("app.jdot.desktop"); // Windows: needed for notifications

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 760, minWidth: 820, minHeight: 540, show: false, title: "jdot",
    backgroundColor: "#151413", icon: path.join(ASSETS, "icon.png"), autoHideMenuBar: true,
    titleBarStyle: "hidden",
    ...(IS_MAC ? { trafficLightPosition: { x: 22, y: 33 } } : { titleBarOverlay: { color: "#151413", symbolColor: "#dad5cc", height: 48 } }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false,
      sandbox: true, backgroundThrottling: false, spellcheck: false, autoplayPolicy: "no-user-gesture-required",
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(appUrl)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!IS_MAC && !readConfig().trayHintShown) {
      writeConfig({ trayHintShown: true });
      notify({ title: "jdot is still running", body: "It stays in the system tray next to the clock and keeps notifying you. To quit completely, use “Quit jdot” from the tray icon menu.", silent: true });
    }
  });
  win.webContents.on("did-finish-load", () => win.webContents.send("visibility", !win.isVisible()));
  win.on("show", () => win.webContents.send("visibility", false));
  win.on("hide", () => win.webContents.send("visibility", true));
  win.loadURL(appUrl);
  win.once("ready-to-show", () => { if (!START_HIDDEN || !engine.tempo.signedIn) showWindow(); });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  if (IS_MAC) app.dock?.show();
}

// ── tray / menu bar ──
function trayImage() {
  if (IS_MAC) {
    const img = nativeImage.createFromPath(path.join(ASSETS, unread ? "trayUnreadTemplate.png" : "trayTemplate.png"));
    img.setTemplateImage(true);
    return img;
  }
  return nativeImage.createFromPath(path.join(ASSETS, unread ? "tray-win-unread.png" : "tray-win.png")).resize({ width: 16, height: 16 });
}
function buildTrayMenu() {
  const login = app.getLoginItemSettings().openAtLogin;
  return Menu.buildFromTemplate([
    { label: "Open jdot", click: showWindow },
    { label: unread ? `${unread} unread message${unread === 1 ? "" : "s"}` : "No unread messages", enabled: false },
    { type: "separator" },
    { label: "Open at login", type: "checkbox", checked: login, click: (i) => setLaunchAtLogin(i.checked) },
    { label: "Sync with Tempo now", click: () => engine.kick() },
    { label: "Reload window", click: () => { showWindow(); win.loadURL(appUrl); } },
    { type: "separator" },
    { label: `jdot ${VERSION}`, enabled: false },
    { label: "Check for updates", click: () => { showWindow(); updater?.check(); } },
    { label: "Quit jdot", click: () => { quitting = true; app.quit(); } },
  ]);
}
function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip("jdot");
  tray.setContextMenu(buildTrayMenu());
  if (!IS_MAC) tray.on("click", () => (win.isVisible() && win.isFocused() ? win.hide() : showWindow()));
}
function setLaunchAtLogin(on) {
  app.setLoginItemSettings({ openAtLogin: on, openAsHidden: true, args: ["--hidden"] });
  writeConfig({ launchAtLoginSet: true });
  tray?.setContextMenu(buildTrayMenu());
}
function setUnread(n) {
  n = Math.max(0, Number(n) || 0);
  if (n === unread) return;
  unread = n;
  app.setBadgeCount(n);
  if (tray) {
    tray.setImage(trayImage());
    tray.setToolTip(n ? `jdot — ${n} unread` : "jdot");
    if (IS_MAC) tray.setTitle(n ? String(n) : "");
    tray.setContextMenu(buildTrayMenu());
  }
  if (!IS_MAC && win) win.setOverlayIcon(n ? nativeImage.createFromPath(path.join(ASSETS, "tray-win-unread.png")).resize({ width: 16, height: 16 }) : null, n ? `${n} unread` : "");
}

// ── notifications ──
function notify({ id, title, body, urgent, silent }) {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: String(title || "jdot").slice(0, 120), body: String(body || "").slice(0, 300), silent: !!silent,
    urgency: urgent ? "critical" : "normal", timeoutType: urgent ? "never" : "default",
    icon: IS_MAC ? undefined : path.join(ASSETS, "icon.png"),
  });
  liveNotifications.add(n);
  n.on("click", () => { showWindow(); if (id) win.webContents.send("open-item", id); liveNotifications.delete(n); });
  n.on("close", () => liveNotifications.delete(n));
  n.show();
  if (urgent && win && !win.isFocused()) { if (IS_MAC) app.dock?.bounce("informational"); else win.flashFrame(true); }
}

// ── ipc from the window (only from our own local page) ──
const fromTrusted = (e) => (e.senderFrame?.url || "").startsWith(appUrl);
ipcMain.on("notify", (e, msg) => { if (fromTrusted(e)) notify(msg || {}); });
ipcMain.on("badge", (e, n) => { if (fromTrusted(e)) setUnread(n); });
ipcMain.on("alarm", (e, msg) => {
  if (!fromTrusted(e)) return;
  showWindow();
  win.setAlwaysOnTop(true, "floating");
  setTimeout(() => win && win.setAlwaysOnTop(false), 15000);
  if (IS_MAC) app.dock?.bounce("critical"); else win.flashFrame(true);
  notify({ id: msg?.id, title: msg?.title, body: msg?.body, urgent: true, silent: false });
});
ipcMain.on("theme", (e, t) => {
  if (!fromTrusted(e) || IS_MAC || !win.setTitleBarOverlay) return;
  const light = t === "light";
  try { win.setTitleBarOverlay({ color: light ? "#ecebe6" : "#151413", symbolColor: light ? "#3a3631" : "#dad5cc", height: 48 }); } catch {}
  win.setBackgroundColor(light ? "#ecebe6" : "#151413");
});

// ── app lifecycle ──
app.whenReady().then(async () => {
  if (MOVING) return;
  dropOldApiKey();
  const store = new Store(path.join(DATA(), "inbox.json"));
  const tempo = new Tempo({ config: tempoConfig(), secrets: secretFile("tempo.bin") });
  const claude = new Claude({
    workDir: path.join(DATA(), "claude"),
    bin: process.env.TEAMDOT_CLAUDE_BIN,                                                   // tests
    installCmd: process.env.TEAMDOT_CLAUDE_INSTALL ? JSON.parse(process.env.TEAMDOT_CLAUDE_INSTALL) : undefined,
    openTerminal: process.env.TEAMDOT_TEST_TERMINAL ? (bin, args) => { require("child_process").spawn(bin, args, { detached: true, stdio: "ignore" }).unref(); return Promise.resolve(); } : undefined,
  });
  claude.status().catch(() => {});
  const shots = new Shots({ dir: path.join(DATA(), "shots"), tempo, crop: electronCrop(nativeImage) });
  store.onWipe = () => shots.clear();
  engine = new Engine({ store, tempo, settings, claude, shots });
  if (process.env.TEAMDOT_QUIET_SECONDS) engine.quietSeconds = Number(process.env.TEAMDOT_QUIET_SECONDS);
  const pkg = require("./package.json");
  updater = new Updater({
    repo: process.env.TEAMDOT_UPDATE_REPO || pkg.jdot?.updateRepo, api: process.env.TEAMDOT_UPDATE_API,
    version: VERSION, workDir: path.join(DATA(), "updates"), assetName: process.env.TEAMDOT_UPDATE_ASSET,
    quit: () => { quitting = true; try { engine.store.flush(); } catch {} app.quit(); },
  });
  let announced = "";
  updater.on("update", (st) => {
    // a new version is required: bring the window up once so nobody misses it
    if (st.status === "available" && announced !== st.latest) { announced = st.latest; showWindow(); notify({ title: "jdot update required", body: `Version ${st.latest} is ready. Open jdot and click “Update to new version”.`, urgent: true }); }
  });
  local = createServer({
    uiDir: path.join(__dirname, "ui"), store, tempo, engine, settings, shots, version: VERSION,
    // tests: a headless "browser" that just follows Tempo's redirect back to us
    openExternal: (u) => (process.env.TEAMDOT_TEST_BROWSER ? fetch(u).then(() => {}) : shell.openExternal(u)),
    onAuth: () => showWindow(), updater, claude,
  });
  let port;
  try { port = await local.listen(readConfig().port || PREFERRED_PORT); }
  catch (e) { dialog.showErrorBox("jdot", `jdot couldn't start: ${e.message}`); app.exit(1); return; }
  appUrl = `http://127.0.0.1:${port}/`;
  await session.defaultSession.cookies.set({ url: appUrl, name: "td_k", value: local.key, httpOnly: true, sameSite: "strict" });
  engine.start();
  if (!readConfig().launchAtLoginSet) setLaunchAtLogin(true);
  createWindow();
  createTray();
  powerMonitor.on("resume", () => { engine.kick(); engine.checkReminders(); updater.check(); });
  setTimeout(() => updater.check(), 3000);
  // new versions show up within a few minutes, without reopening the app
  setInterval(() => updater.check(), Number(process.env.TEAMDOT_UPDATE_EVERY_MS) || 5 * 60e3);
  let lastFocusCheck = 0;
  app.on("browser-window-focus", () => { if (Date.now() - lastFocusCheck > 60e3) { lastFocusCheck = Date.now(); updater.check(); } });
  if (IS_MAC) app.on("activate", showWindow);
});
app.on("before-quit", () => { quitting = true; try { engine?.store.flush(); } catch {} });
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { quitting = true; app.quit(); });
app.on("window-all-closed", (e) => e.preventDefault());
process.on("uncaughtException", (err) => {
  console.error(err);
  if (app.isReady()) dialog.showErrorBox("jdot", String(err?.message || err));
});
