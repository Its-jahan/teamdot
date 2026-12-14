// Records a short walkthrough video of jdot's motion (real app, fake Tempo + fake Claude).
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-motion", FC = "/tmp/fc-motion", BIN = "/tmp/fc-motion-bin/claude", OUT = "/tmp/td-video";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const push = (event) => fetch(MOCK + "/mock/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: "jahan", event }) });
(async () => {
  for (const d of [DATA, FC, path.dirname(BIN), OUT]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  fs.writeFileSync(path.join(DATA, "config.json"), JSON.stringify({ ai: { provider: "claude" }, launchAtLoginSet: true }));
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  const app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC } });
  const win = await app.firstWindow(); win.setDefaultTimeout(8000); const t0 = Date.now(); const log = (m) => console.log(((Date.now() - t0) / 1000).toFixed(1), m); 
  // record with Chrome's screencast: every painted frame with its timestamp
  const cdp = await win.context().newCDPSession(win);
  const frames = [];
  cdp.on("Page.screencastFrame", async (f) => { frames.push({ t: f.metadata.timestamp, data: f.data }); try { await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); } catch {} });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: 1180, maxHeight: 760, everyNthFrame: 1 });
  await sleep(1200);
  log("login"); await win.click("#l-start"); await sleep(1800);                       // app enters
  await push({ source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "can you make the CTA bigger on mobile" }); await sleep(700);
  await push({ source: "telegram", chat: { id: "bb", type: "supergroup", title: "BB Design" }, sender: { name: "Gerry" }, text: "New prices for the Midnight pages are in the sheet" }); await sleep(700);
  await push({ source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c1", sender: "Mahsa", text: "please check the logo colour" }); await sleep(700);
  await push({ source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "urgent: can you send the loops?" }); await sleep(900);
  await push({ source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "please send the hero export too" }); await sleep(3200); // reorder + summaries
  log("tabs"); for (const v of ["urgent", "comments", "open"]) { await win.click(`.tab[data-view="${v}"]`); await sleep(900); }
  await win.click("#list .row >> nth=0"); await sleep(1400);
  await win.click("#list .row >> nth=1"); await sleep(1400);
  log("settings"); await win.click("#open-accounts"); await sleep(1400); await win.keyboard.press("Escape"); await sleep(700);
  log("ask"); await win.click("#ask-side"); await sleep(900);
  await win.fill("#ask-q", "Remind me to send the loops to Ale in an hour"); await win.keyboard.press("Enter"); await sleep(2200);
  await win.click('#ask-log .bubble.bot:not(.typing):last-child .act button:has-text("Add")'); await sleep(1400);
  await win.click("#ask-close"); await sleep(700);
  log("people"); await win.click('.tab[data-view="people"]'); await sleep(1000);
  await win.click('#list .row[data-person="Amir Baqian"]'); await sleep(1100);
  for (let k = 0; k < 2; k++) { await win.click("#detail .reqs .req:not(.done) .req-check"); await sleep(900); }
  await sleep(1800);
  log("theme"); await win.click('[data-theme-set="light"]'); await sleep(1400);
  await win.click('[data-theme-set="dark"]'); await sleep(1400);
  log("done");
  await cdp.send("Page.stopScreencast").catch(() => {});
  frames.forEach((f, i) => fs.writeFileSync(path.join(OUT, `f${String(i).padStart(5, "0")}.jpg`), Buffer.from(f.data, "base64")));
  // ffmpeg concat list with each frame's real duration, so motion plays at true speed
  const lines = frames.map((f, i) => `file 'f${String(i).padStart(5, "0")}.jpg'\nduration ${Math.max(0.001, ((frames[i + 1]?.t ?? f.t + 0.04) - f.t)).toFixed(4)}`);
  fs.writeFileSync(path.join(OUT, "list.txt"), lines.join("\n") + `\nfile 'f${String(frames.length - 1).padStart(5, "0")}.jpg'\n`);
  await app.close(); mock.kill();
  console.log("frames", frames.length, "seconds", (frames.at(-1).t - frames[0].t).toFixed(1));
})().catch((e) => { console.error(e); process.exit(2); });
