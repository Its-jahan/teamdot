// Open comments + People (what each person asked for) end to end with a fake Claude Code.
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-people-data", FC = "/tmp/fake-claude-people", BIN = "/tmp/fc-bin-people/claude", SHOTS = path.join(__dirname, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { if (c) { pass++; console.log("  ✓", n); } else { fail++; console.log("  ✗", n, x); } };
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const post = (p, b) => fetch(MOCK + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const push = (event) => post("/mock/push", { user: "jahan", event });
const rows = (win) => win.$$eval("#list .row", (rs) => rs.map((r) => r.textContent));

(async () => {
  for (const d of [DATA, FC, path.dirname(BIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  fs.mkdirSync(SHOTS, { recursive: true });
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  const app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC } });
  const win = await app.firstWindow(); await win.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await until(() => win.isVisible("#login")); await win.click("#l-start"); await until(() => win.isVisible("#app"));
  await win.click("#open-accounts"); await until(async () => (await win.textContent("#cl-go")) === "Use Claude"); await win.click("#cl-go");
  await until(async () => (await win.textContent("#cl-status")).includes("Connected")); await win.keyboard.press("Escape");

  console.log("Messages and Figma comments come in");
  await push({ source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "can you make the CTA bigger on mobile" });
  await push({ source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "please send the hero export too" });
  await push({ source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c1", sender: "Amir Baqian", text: "can you check the spacing here?" });
  await push({ source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c1b", parent_id: "c1", sender: "Mahsa", text: "agree, it's tight" });
  await push({ source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c2", sender: "Mahsa", text: "please check the logo colour" });
  await push({ source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "can you send the loops" });
  await until(async () => (await win.evaluate(() => fetch("/api/people").then((r) => r.json()))).people.some((p) => p.name === "Ale" && p.open === 1), 20000);

  console.log("Open comments");
  await win.click('.tab[data-view="comments"]');
  ok(await until(async () => (await rows(win)).length === 2), "two comment threads, one card each", JSON.stringify(await rows(win)));
  ok((await win.evaluate(() => fetch("/api/items?view=comments").then((r) => r.json()))).items.some((i) => i.total === 2), "a reply stays in its thread");
  ok((await win.textContent('.count[data-c="comments"]')) === "2", "sidebar count shows 2 open comments");
  await push({ source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c2", sender: "Mahsa", text: "please check the logo colour", resolved: true, id: "figma:c2-resolved" });
  ok(await until(async () => (await rows(win)).length === 1), "resolving a comment in Figma removes it from Open comments");
  await win.screenshot({ path: `${SHOTS}/40-open-comments.png` });

  console.log("People");
  await win.click('.tab[data-view="people"]');
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Amir Baqian") && t.includes("3 pending"))), "Amir: 3 things pending (2 in Telegram, 1 in Figma)", JSON.stringify(await rows(win)));
  await win.click('#list .row[data-person="Amir Baqian"]');
  ok(await until(async () => (await win.$$("#detail .reqs .req")).length === 3), "his requests are listed");
  const reqText = (await win.textContent("#detail .reqs")); ok(reqText.includes("CTA bigger") && reqText.includes("hero export") && reqText.includes("spacing"), "each one says what he asked for");
  await win.screenshot({ path: `${SHOTS}/41-person-pending.png` });
  for (let k = 0; k < 3; k++) { await win.click("#detail .reqs .req:not(.done) .req-check"); await sleep(400); }
  ok(await until(async () => (await win.textContent("#detail")).includes("You’re good to go with Amir")), "all done → “You’re good to go with Amir”");
  await win.click('#detail button:has-text("Copy")');
  const clip = await until(() => app.evaluate(({ clipboard }) => clipboard.readText()));
  ok(clip && clip.includes("Hi Amir") && clip.includes("good to go") && clip.includes("CTA bigger"), "copies a ready message listing what was done", clip);
  await win.screenshot({ path: `${SHOTS}/42-person-good-to-go.png` });
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Amir Baqian") && t.includes("All clear"))), "Amir shows All clear in the list");

  console.log("A thank-you closes the request by itself");
  await push({ source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "thanks, got it" });
  ok(await until(async () => (await rows(win)).some((t) => t.includes("Ale") && t.includes("All clear")), 15000), "Ale's request closes when he says thanks", JSON.stringify(await rows(win)));

  console.log("Done on a conversation closes its requests");
  await push({ source: "telegram", chat: { id: "gerry", type: "private", title: "Gerry" }, sender: { name: "Gerry" }, text: "please check the prices sheet" });
  await until(async () => (await rows(win)).some((t) => t.includes("Gerry") && t.includes("1 pending")), 15000);
  await win.click('#list .row[data-person="Gerry"]'); await until(async () => (await win.$$("#detail .reqs .req")).length === 1);
  await win.click('#detail .req .link:has-text("Open chat")');
  await until(() => win.isVisible('.d-actions button:has-text("Done")')); await win.click('.d-actions button:has-text("Done")');
  ok(await until(async () => (await win.evaluate(() => fetch("/api/people").then((r) => r.json()))).people.find((p) => p.name === "Gerry")?.open === 0), "marking the chat Done closes Gerry's request");

  await app.close(); mock.kill();
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
