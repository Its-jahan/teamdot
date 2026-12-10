// End-to-end test: the real Electron app against the mock Tempo + mock AI.
"use strict";
const { _electron } = require(require("path").join(__dirname, "../app/node_modules/playwright-core"));
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const APP = path.join(__dirname, "../app");
const DATA = "/tmp/td-e2e-data";
const SHOTS = path.join(__dirname, "shots");
const MOCK = "http://127.0.0.1:47700";
let pass = 0, fail = 0;
const ok = (c, name, extra = "") => { if (c) { pass++; console.log("  ✓", name); } else { fail++; console.log("  ✗", name, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (p, b) => fetch(MOCK + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const get = (p) => fetch(MOCK + p).then((r) => r.json());
async function until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(150); } return null; }

let mock;
function startMock() { mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); return sleep(500); }

const FC = "/tmp/fake-claude-e2e", FCBIN = "/tmp/fc-bin-e2e/claude";
function installFakeClaude() {
  for (const d of [FC, path.dirname(FCBIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), FCBIN); fs.chmodSync(FCBIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
}
async function launch() {
  const app = await _electron.launch({
    executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: FCBIN, FAKE_CLAUDE_DIR: FC },
  });
  // record desktop notifications from the main process
  await app.evaluate(({ Notification }) => { global.__notes = []; Notification.isSupported = () => true; const show = Notification.prototype.show; Notification.prototype.show = function () { global.__notes.push({ title: this.title, body: this.body, silent: this.silent }); return show.call(this); }; });
  const win = await app.firstWindow();
  await win.setViewportSize({ width: 1180, height: 760 }).catch(() => {});
  await win.waitForLoadState("domcontentloaded");
  return { app, win };
}
const notes = (app) => app.evaluate(() => global.__notes.splice(0));
const rows = (win) => win.$$eval("#list .row", (rs) => rs.map((r) => r.textContent));

(async () => {
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true }); installFakeClaude();
  await startMock();
  let { app, win } = await launch();

  console.log("Sign in");
  ok(await until(() => win.isVisible("#login")), "fresh install shows Connect to Tempo");
  await win.screenshot({ path: `${SHOTS}/01-login-dark.png` });
  await win.click("#l-start");
  ok(await until(() => win.isVisible("#app")), "Sign in with Tempo (PKCE loopback) opens the inbox");
  ok((await win.textContent("#me-name")) === "Jahan", "shows the Tempo user's name");
  ok(await until(async () => (await win.textContent("#conn")).includes("Live")), "status pill says Live");
  const enc = fs.readFileSync(path.join(DATA, "tempo.bin"));
  ok(!enc.toString("utf8").includes("tok_") || enc[0] === 0x7b, "token stored (encrypted when the OS keychain is available)", `starts ${enc.slice(0, 4).toString("hex")}`);

  console.log("Only my events");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "urgent: the build is broken, can you check the popup?", url: "https://t.me/c/1/2" } });
  await post("/mock/push", { user: "amir", event: { source: "telegram", chat: { type: "private" }, sender: { name: "Mahsa" }, text: "Amir private: banner sizes" } });
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Ale"))), "my Telegram message arrives live");
  await sleep(500);
  await sleep(2500);
  ok(!(await rows(win)).some((t) => t.includes("Mahsa") || t.includes("Amir private")), "Amir's private message never reaches me");
  await sleep(500);
  const n1 = await notes(app);
  ok(n1.some((n) => n.title.includes("Ale")), "desktop notification for my new message", JSON.stringify(n1));

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  console.log("Group + Figma + Plane + outgoing");
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "supergroup", title: "BB Design" }, sender: { name: "Gerry" }, text: "New prices are in the sheet" } });
  await post("/mock/push", { user: "jahan", event: { source: "figma", file: { name: "Jahan's Blazing Work" }, sender: "Amir Baqian", text: "Can the CTA be bigger?", url: "https://www.figma.com/design/x?node-id=1-2" } });
  await post("/mock/push", { user: "jahan", event: { source: "plane", project: "DSG", sender: { name: "Arpon" }, title: "DSG-90 New landing", text: "Assigned to you" } });
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "private", title: "Ale" }, sender: { name: "Jahan" }, outgoing: true, text: "on it" } });
  ok(await until(async () => (await rows(win)).length === 4), "group, Figma and Plane arrive; my own outgoing message is skipped", JSON.stringify(await rows(win)));
  const all = (await rows(win)).join("|");
  ok(all.includes("BB Design") && all.includes("Figma") && all.includes("Plane"), "rows show group name and sources");
  await win.click('.tab[data-view="direct"]');
  await sleep(400);
  const direct = (await rows(win)).join("|");
  ok(direct.includes("Ale") && !direct.includes("Gerry"), "Direct view hides group messages", direct);
  await win.click('.tab[data-view="open"]'); await sleep(300);
  await win.click('#list .row:has-text("Amir Baqian")');
  ok(await until(() => win.isVisible('.d-actions a:has-text("Open in Figma")')), "detail has Open in Figma link");
  await win.screenshot({ path: `${SHOTS}/02-inbox-dark.png` });

  console.log("Connect Claude after the first messages arrived (Ale's first-login bug)");
  ok((await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()))).items.every((i) => i.priority === "unknown"), "before Claude: messages have no summary");
  await win.click("#open-accounts");
  ok(await until(async () => (await win.textContent("#cl-go")) === "Use Claude"), "Claude Code found, signed in → offers Use Claude");
  ok(!(await win.$("#ai-key")) && !(await win.$("#ai-key-box")), "no API key / DeepSeek option any more");
  await win.screenshot({ path: `${SHOTS}/03-settings-dark.png` });
  await win.click("#cl-go");
  ok(await until(async () => (await win.textContent("#cl-status")).includes("Connected to Claude")), "Claude on");
  await win.keyboard.press("Escape");
  ok(await until(async () => (await rows(win)).filter((t) => t.includes("Claude: ")).length === 4, 15000), "the earlier messages get summarized once Claude is connected", JSON.stringify(await rows(win)));
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "Jahan I'll call you in 6 seconds" } });
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Ale") && t.includes("2 messages"))), "one card per conversation: Ale's card now says 2 messages", JSON.stringify(await rows(win)));
  ok(await until(async () => (await win.textContent("#rem-count")) === "1"), "reminder created automatically");
  ok(await until(() => win.isVisible("#alarm"), 15000), "alarm rings on time");
  ok((await win.textContent("#alarm-title")).includes("Ale will call you"), "alarm title says who");
  await win.screenshot({ path: `${SHOTS}/04-alarm-dark.png` });
  await win.click("#alarm-snooze");
  ok(await until(async () => !(await win.isVisible("#alarm"))), "snooze closes the alarm");
  const snoozed = await (await win.evaluate(() => fetch("/api/reminders").then((r) => r.json()))).reminders;
  ok(snoozed.length === 1 && snoozed[0].fire_at > Date.now() / 1000 + 500, "snoozed for 10 minutes");

  console.log("A busy urgent chat is one card, not one per message");
  for (let k = 1; k <= 6; k++) await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 55, type: "private", title: "Mahsa" }, sender: { name: "Mahsa" }, text: `urgent: banner problem ${k}` } });
  await win.click('.tab[data-view="urgent"]');
  ok(await until(async () => { const r = await rows(win); return r.length === 1 && r[0].includes("6 messages") && r[0].includes("Urgent"); }, 15000), "Urgent shows ONE card with 6 messages", JSON.stringify(await rows(win)));
  await win.click("#list .row");
  ok(await until(async () => (await win.$$("#detail .thread .msg")).length === 6), "the card opens the whole conversation");
  ok((await win.$$eval("#detail .thread .msg-body", (b) => b.map((x) => x.textContent))).join("|").includes("banner problem 6"), "newest message is in the thread");
  await win.screenshot({ path: `${SHOTS}/08-conversation-dark.png` });
  await win.click('.d-actions button:has-text("Done")');
  ok(await until(async () => (await rows(win)).length === 0), "Done closes the whole conversation");
  ok((await win.evaluate(() => fetch("/api/items?view=done").then((r) => r.json()))).items.some((i) => i.sender === "Mahsa" && i.count === 6), "all 6 messages are in Done");
  await win.click('.tab[data-view="open"]'); await sleep(300);

  console.log("Restart keeps everything, no duplicates");
  await app.close();
  ({ app, win } = await launch());
  ok(await until(() => win.isVisible("#app")), "still signed in after restart");
  await sleep(2500);
  const after = await rows(win);
  ok(after.length === 4, "same 4 conversations, nothing duplicated", JSON.stringify(after));
  ok((await notes(app)).length === 0, "no repeat notifications after restart");

  console.log("Expired token refreshes silently");
  await get("/mock/expire");
  await post("/mock/push", { user: "jahan", event: { source: "plane", project: "DSG", sender: { name: "Ale" }, title: "DSG-91", text: "comment: looks good" } });
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Claude: Ale (1 msg) wants comment"))), "after token expiry, refresh token keeps it live");

  console.log("Tempo offline and back");
  mock.kill(); await sleep(300);
  ok(await until(() => win.isVisible("#banner"), 15000), "offline banner when Tempo is unreachable");
  await win.screenshot({ path: `${SHOTS}/05-offline-dark.png` });
  await startMock();
  // the restarted mock has no tokens; expected: sign-in expired -> login screen
  ok(await until(() => win.isVisible("#login"), 20000), "when Tempo no longer accepts the sign-in, the app asks to sign in again");

  console.log("Another person on the same computer");
  await get("/mock/login-as?u=amir");
  await post("/mock/push", { user: "amir", event: { source: "telegram", chat: { type: "private" }, sender: { name: "Mahsa" }, text: "Amir: new sizes ready" } });
  await win.click("#l-start");
  ok(await until(() => win.isVisible("#app")), "Amir signs in");
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Mahsa"))), "Amir sees his message");
  ok(!(await rows(win)).some((t) => t.includes("Ale") || t.includes("Gerry")), "none of Jahan's messages are left on screen", JSON.stringify(await rows(win)));
  ok((await (await win.evaluate(() => fetch("/api/reminders").then((r) => r.json()))).reminders.length) === 0, "Jahan's reminders were wiped");

  console.log("Sign out (two clicks) and token sign-in");
  await win.click("#me-btn"); await win.click("#logout");
  ok(await win.isVisible("#app"), "first click only asks to confirm");
  await win.click("#me-btn"); await win.click("#logout");
  ok(await until(() => win.isVisible("#login")), "second click signs out");
  const tok = (await get("/mock/token-for?u=jahan")).token;
  await win.click("#l-token-box summary");
  await win.fill("#l-token", "wrong");
  await win.click("#l-token-go");
  ok(await until(async () => (await win.textContent("#l-error")).includes("didn't accept")), "bad token is rejected with a clear message");
  await win.fill("#l-token", tok);
  await win.click("#l-token-go");
  ok(await until(() => win.isVisible("#app")), "token sign-in works");

  console.log("Local API is locked to the app");
  const port = new URL(win.url()).port;
  const r1 = await fetch(`http://127.0.0.1:${port}/api/items`);
  ok(r1.status === 401, "another program can't read the inbox without the app's key");
  const r2 = await fetch(`http://127.0.0.1:${port}/auth/callback?code=x&state=forged`).then((r) => r.text());
  ok(r2.includes("didn’t finish"), "a forged sign-in callback is refused");

  // light theme shots
  await win.click('[data-theme-set="light"]');
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "send the popup by tonight please" } });
  await until(async () => (await rows(win)).length > 0);
  await sleep(1500);
  await win.click("#list .row");
  await sleep(500);
  await win.screenshot({ path: `${SHOTS}/06-inbox-light.png` });
  await win.setViewportSize({ width: 900, height: 640 }).catch(() => {});
  await sleep(300);
  await win.screenshot({ path: `${SHOTS}/07-narrow-light.png` });

  await app.close();
  mock.kill();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(async (e) => { console.error(e); try { mock.kill(); } catch {} process.exit(2); });
