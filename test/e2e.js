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
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: FCBIN, FAKE_CLAUDE_DIR: FC },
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
  await post("/mock/push", { user: "jahan", event: { source: "figma", file: { name: "Jahan's Blazing Work" }, sender: "Amir Baqian", text: "Can the CTA be bigger?", url: "https://www.figma.com/design/x?node-id=1-2",
    comment_id: "c1", image_url: MOCK + "/files/frame.png", client_meta: { node_id: "1:2", node_offset: { x: 1100, y: 640 } } } });
  await post("/mock/push", { user: "jahan", event: { source: "plane", project: "DSG", sender: { name: "Arpon" }, title: "DSG-90 New landing", text: "Assigned to you" } });
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "private", title: "Ale" }, sender: { name: "Jahan" }, outgoing: true, text: "on it" } });
  ok(await until(async () => (await rows(win)).length === 3), "Figma and Plane arrive; my own outgoing message is skipped", JSON.stringify(await rows(win)));
  ok(!(await rows(win)).join("|").includes("BB Design"), "group talk that isn't aimed at me stays out of Open");
  const allView = await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()));
  ok(allView.items.some((i) => i.place === "BB Design" && !i.for_me), "…but it is in All");
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "supergroup", title: "BB Design" }, sender: { name: "Amir Baqian" }, text: "@itsjahan can you check the hero?" } });
  ok(await until(async () => (await rows(win)).some((t) => t.startsWith("BB Design") && t.includes("mentioned you"))), "a group message that @mentions me brings that chat into Open, with why", JSON.stringify(await rows(win)));
  const all = (await rows(win)).join("|");
  ok(all.includes("BB Design") && all.includes("Figma") && all.includes("Plane"), "rows show group name and sources");
  await win.click('.tab[data-view="direct"]');
  await sleep(400);
  const direct = (await rows(win)).join("|");
  ok(direct.includes("Ale") && !direct.includes("BB Design"), "Direct view hides group chats", direct);
  await win.click('.tab[data-view="open"]'); await sleep(300);
  await win.click('#list .row:has(.chip.src[data-s="figma"])');
  ok(await until(() => win.isVisible('.d-actions a:has-text("Open in Figma")')), "detail has Open in Figma link");
  ok(await until(() => win.isVisible(".shot-card .shot-frame img")), "Figma comment shows the design around the pin");
  const shot = await win.evaluate(() => { const i = document.querySelector(".shot-frame img"), p = document.querySelector(".shot-pin"); return { w: i.naturalWidth, h: i.naturalHeight, left: p.style.left, top: p.style.top }; });
  ok(shot.w === 1200 && shot.h === 800 && Math.abs(parseFloat(shot.left) - 58.33) < 1 && Math.abs(parseFloat(shot.top) - 55) < 1, "cropped 1200×800 around the pin, pin in place", JSON.stringify(shot));
  ok(fs.existsSync(path.join(DATA, "shots")) && fs.readdirSync(path.join(DATA, "shots")).length === 1, "the crop is kept on this computer");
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
  const prompts = fs.readFileSync(path.join(FC, "prompts.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  ok(prompts.some((p) => p.images === 1 && p.input.includes("Can the CTA be bigger?")), "Claude gets the crop of the design with the Figma comment");
  await win.click('#list .row:has(.chip.src[data-s="figma"])');
  ok(await until(async () => (await win.textContent(".shot-target").catch(() => "")).includes("orange CTA")), "the summary says what the comment points at");
  await win.click('#list .row:has-text("BB Design")');
  ok(await until(() => win.isVisible("#detail .sum-headline")), "a chat opens to its summary");
  ok(!(await win.$("#detail .thread")), "no raw messages under a summary");
  await win.screenshot({ path: `${SHOTS}/09-summary-dark.png` });
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "Jahan I'll call you in 6 seconds" } });
  ok(await until(async () => (await win.evaluate(() => fetch("/api/items?view=open").then((r) => r.json()))).items.some((i) => i.sender === "Ale" && i.total === 2 && i.ready && !i.updating)), "one card per chat per day: Ale's card now covers 2 messages");
  ok(await until(async () => (await win.textContent("#rem-count")) === "1"), "reminder created automatically");
  ok(await until(() => win.isVisible("#alarm"), 15000), "alarm rings on time");
  ok((await win.textContent("#alarm-title")).includes("Ale will call you"), "alarm title says who");
  await win.screenshot({ path: `${SHOTS}/04-alarm-dark.png` });
  await win.click("#alarm-snooze");
  ok(await until(async () => !(await win.isVisible("#alarm"))), "snooze closes the alarm");
  const snoozed = await (await win.evaluate(() => fetch("/api/reminders").then((r) => r.json()))).reminders;
  ok(snoozed.length === 1 && snoozed[0].fire_at > Date.now() / 1000 + 500, "snoozed for 10 minutes");

  console.log("Reminders tray, popups close on an outside click");
  ok(!(await win.$("#rem-side")), "Reminders is no longer in the sidebar");
  await win.click("#rem-btn");
  ok(await until(async () => (await win.$$("#rem-tray .rem")).length === 1), "the bell opens a tray with the upcoming reminder");
  await win.mouse.click(600, 400);
  ok(await until(async () => !(await win.isVisible("#rem-tray"))), "clicking outside closes the tray");
  await win.click("#open-accounts");
  ok(await until(() => win.evaluate(() => document.querySelector("#accounts").open)), "settings open");
  await win.mouse.click(8, 700);
  ok(await until(async () => !(await win.evaluate(() => document.querySelector("#accounts").open))), "clicking outside closes settings");
  await win.click("#ask-side");
  ok(await until(() => win.isVisible("#ask")), "Ask opens");
  await win.mouse.click(300, 300);
  ok(await until(async () => !(await win.isVisible("#ask"))), "clicking outside closes Ask");

  console.log("Small talk that needs nothing stays out of Open");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide()); await notes(app);
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 95, type: "private", title: "Sam" }, sender: { name: "Sam Rossi" }, text: "not yet 😂" } });
  ok(await until(async () => (await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()))).items.some((i) => i.sender === "Sam Rossi" && i.nothing)), "it is summarized and kept in All, marked 'Nothing needed'");
  ok(!(await rows(win)).some((t) => t.includes("Sam Rossi")), "but not shown in Open");
  ok(!(await notes(app)).length, "and no notification");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());

  console.log("A task given to other people in a group isn't mine");
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 96, type: "supergroup", title: "UI Team" }, sender: { name: "Amir Baghian" }, text: "@Sia7ashh @maahsa_i new task for you: DSG-86" } });
  ok(await until(async () => (await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()))).items.some((i) => i.place === "UI Team" && i.ready && i.total === 1 && !i.for_me), 15000), "it's summarized but not marked as mine, even though Claude thought so");
  ok(!(await rows(win)).some((t) => t.startsWith("UI Team")), "so it stays out of Open");
  const lastPrompt = fs.readFileSync(path.join(FC, "prompts.log"), "utf8").trim().split("\n").map(JSON.parse).filter((p) => p.input.includes("DSG-86")).pop();
  ok(lastPrompt.input.includes("(to @sia7ashh, @maahsa_i, NOT the recipient)") && /The recipient: Jahan/.test(lastPrompt.input), "Claude is told who the message is for and who the recipient is");
  ok(!(await win.evaluate(() => fetch("/api/people").then((r) => r.json()))).people.some((p) => p.name === "Amir Baghian" && p.open > 0), "and nothing becomes my request");

  console.log("Plane tasks named in a chat link to Plane");
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 91, type: "private", title: "Alessandro" }, sender: { name: "Alessandro Sball" }, text: "Jahan please start IRANVIDEOS101 asap" } });
  ok(await until(async () => (await rows(win)).some((t) => t.startsWith("Alessandro") && t.includes("IRANVIDEOS-101"))), "the card shows the task id");
  await win.click('#list .row:has-text("Alessandro")');
  ok(await until(async () => (await win.getAttribute("#detail .sum-tasks a.task-chip", "href")) === "https://plane.blazingbros.io/blazing/browse/IRANVIDEOS-101/"), "the summary links the task in Plane");
  ok(await until(async () => (await win.$$("#detail .sum-card a.task-link")).length > 0), "and the id inside the summary text is a link too");

  console.log("A busy urgent chat is one card, not one per message");
  for (let k = 1; k <= 6; k++) await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 55, type: "private", title: "Mahsa" }, sender: { name: "Mahsa" }, text: `urgent: banner problem ${k}` } });
  ok(await until(() => win.isVisible("#summarizing"), 4000), "while the chat is still going, the list says it's being summarized");
  ok(!(await rows(win)).some((t) => t.includes("Mahsa")), "…and the card isn't shown before its summary");
  await win.click('.tab[data-view="urgent"]');
  ok(await until(async () => { const r = await rows(win); return r.length === 1 && r[0].includes("Mahsa") && r[0].includes("Urgent"); }, 15000), "Urgent shows ONE card for the 6 messages", JSON.stringify(await rows(win)));
  ok(!(await win.isVisible("#summarizing")), "nothing left to summarize");
  await win.click("#list .row");
  ok(await until(async () => (await win.$$("#detail .sum-points li")).length === 3), "the card opens to the summary and its key points");
  ok((await win.textContent("#detail .sum-card")).includes("6 messages"), "the summary says how many messages it covers");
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
  ok(after.length === 5, "same 5 conversations, nothing duplicated", JSON.stringify(after));

  console.log("One conversation per day; group chats reach Open only when they're aimed at me");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await notes(app);
  const yesterday = new Date(Date.now() - 26 * 3600e3).toISOString();
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 77, type: "supergroup", title: "Ops" }, sender: { name: "Gerry" }, created_at: yesterday, text: "Jahan the WoW page is live" } });
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 77, type: "supergroup", title: "Ops" }, sender: { name: "Gerry" }, text: "lunch anyone?" } });
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 77, type: "supergroup", title: "Ops" }, sender: { name: "Arpon" }, text: "sure, 1pm" } });
  ok(await until(async () => (await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()))).items.filter((i) => i.place === "Ops").length === 2, 10000), "yesterday's and today's messages in the same group are two conversations");
  const ops = (await win.evaluate(() => fetch("/api/items?view=all").then((r) => r.json()))).items.filter((i) => i.place === "Ops");
  const today = ops.find((i) => i.total === 2), yest = ops.find((i) => i.total === 1);
  ok(today && yest && !today.for_me && yest.for_me, "today's lunch talk isn't for me; yesterday's message named me", JSON.stringify(ops.map((o) => [o.total, o.for_me])));
  ok(!(await rows(win)).some((t) => t.includes("lunch")), "the lunch talk stays out of Open");
  await sleep(800);
  ok(!(await notes(app)).length, "no notification for group talk that isn't for me (or for yesterday's backlog)");
  await post("/mock/push", { user: "jahan", event: { source: "telegram", chat: { id: 77, type: "supergroup", title: "Ops" }, sender: { name: "Gerry" }, text: "Jahan can you check the banner sizes?" } });
  ok(await until(async () => (await notes(app)).some((n) => n.title.startsWith("Ops"))), "a message with my name notifies me once the chat is summarized");
  ok(await until(async () => (await rows(win)).some((t) => t.startsWith("Ops"))), "and the chat moves into Open");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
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

  console.log("Signed out less than a day ago: the same person gets everything back");
  ok(!(await rows(win)).length || !(await win.isVisible("#app")), "while signed out nothing is shown");
  ok((await (await win.evaluate(() => fetch("/api/reminders").then((r) => r.json()))).reminders.length) === 0, "while signed out no reminder can ring");
  await get("/mock/login-as?u=jahan");
  await win.click("#l-start");
  ok(await until(() => win.isVisible("#app")), "Jahan signs in again");
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Ale"))), "his messages are back right away", JSON.stringify(await rows(win)));
  await win.click("#me-btn"); await win.click("#logout"); await win.click("#me-btn"); await win.click("#logout");
  ok(await until(() => win.isVisible("#login")), "Jahan signs out");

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
  await sleep(1500);
  ok(!(await rows(win)).some((t) => t.includes("Mahsa") && t.includes("new sizes")), "Amir's messages are never shown to Jahan", JSON.stringify(await rows(win)));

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
