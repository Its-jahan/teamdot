// Screenshots of 2.8 for review (not a test)
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-shots-data", FC = "/tmp/fake-claude-shots", BIN = "/tmp/fc-bin-shots/claude", OUT = path.join(__dirname, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const push = (event) => fetch(MOCK + "/mock/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: "jahan", event }) });
(async () => {
  for (const d of [DATA, FC, path.dirname(BIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  const env = { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC };
  let app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"], env });
  let win = await app.firstWindow(); await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await until(() => win.isVisible("#login")); await win.click("#l-start"); await until(() => win.isVisible("#app"));
  await win.click("#open-accounts"); await until(async () => (await win.textContent("#cl-go")) === "Use Claude"); await win.click("#cl-go");
  await until(async () => (await win.textContent("#cl-status")).includes("Connected")); await win.keyboard.press("Escape");
  for (const [who, text] of [["Amir Baqian", "Me and mahsa and Della will join in 2-3 mins"], ["Alessandro Sball", "You can leave meeting, it's technical now"], ["Amir Baqian", "https://meet.google.com/nvh-hvsj-oon"], ["Alessandro Sball", "Jahan please start IRANVIDEOS101 asap"]])
    await push({ source: "telegram", chat: { id: 5, type: "supergroup", title: "UI Team" }, sender: { name: who }, text });
  await push({ source: "figma", file: { name: "Jahan's Blazing Work" }, sender: "Gerardo", text: "Can the CTA be bigger on DSG-46?", comment_id: "c9", image_url: MOCK + "/files/frame.png", client_meta: { node_offset: { x: 1100, y: 640 } } });
  await push({ source: "telegram", chat: { id: 6, type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "Jahan I'll call you in 3000 seconds" });
  await until(async () => (await win.$$("#list .row")).length === 3);
  await win.click('#list .row:has-text("UI Team")'); await sleep(1500);
  await win.screenshot({ path: `${OUT}/20-group-summary.png` });
  await win.click('#list .row:has-text("Gerardo")'); await sleep(1500);
  await win.screenshot({ path: `${OUT}/21-figma-crop.png` });
  await until(async () => (await win.textContent("#rem-count")) === "1");
  await win.click("#rem-btn"); await sleep(600);
  await win.screenshot({ path: `${OUT}/22-rem-tray.png` });
  await win.mouse.click(600, 500);
  await win.click("#open-accounts"); await win.click('[data-app-lang="fa"]').catch(() => {});
  await sleep(2500); await win.click('#list .row:has-text("UI Team")'); await sleep(1500);
  await win.screenshot({ path: `${OUT}/23-fa-group.png` });
  await app.close(); mock.kill();
})().catch((e) => { console.error(e); process.exit(2); });
