// Full visual QA: every view, dialog and state, in dark + light, English + Persian, at three window sizes.
// Saves screenshots to test/qa-shots and runs layout checks on every one (overlaps inside cards, sideways
// scroll, text clipped by its box, controls outside the window). Prints a summary; exit 1 on any finding.
"use strict";
const path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const APP = path.join(__dirname, "../app");
const { _electron } = require(path.join(APP, "node_modules/playwright-core"));
const MOCK = "http://127.0.0.1:47700", DATA = "/tmp/td-qa-data", FC = "/tmp/fake-claude-qa", BIN = "/tmp/fc-bin-qa/claude";
const OUT = process.env.QA_OUT || path.join(__dirname, "qa-shots");
const SIZES = (process.env.QA_SIZES || "1440x900,1180x760,820x540").split(",").map((s) => s.split("x").map(Number));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(200); } return null; }
const post = (p, b) => fetch(MOCK + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
const push = (event) => post("/mock/push", { user: "jahan", event });
const findings = [];
let shots = 0;

// layout checks run inside the page
const CHECK = () => {
  const out = [];
  const vis = (e) => { const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest("[hidden]"); };
  const name = (e) => (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).join(".") : e.tagName.toLowerCase());
  const inter = (a, b) => { const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); return w > 1 && h > 1 ? w * h : 0; };
  // 1. siblings inside a card must not overlap (the People bug)
  for (const row of document.querySelectorAll(".row, .req, .person-head, .d-actions, .acc-row, .lang-row, .onb-card")) {
    if (!vis(row)) continue;
    const kids = [...row.children].filter(vis).filter((k) => getComputedStyle(k).position !== "absolute");
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
      const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
      if (inter(a, b) > 4) out.push(`overlap in ${name(row)}: ${name(kids[i])} × ${name(kids[j])}`);
    }
    const r = row.getBoundingClientRect();
    for (const k of row.querySelectorAll("*")) { if (!vis(k) || k.closest(".bar")) continue; const ks = getComputedStyle(k); if (parseFloat(ks.marginLeft) < 0 || parseFloat(ks.marginRight) < 0) continue; /* room for an ellipsis, not content */ const b = k.getBoundingClientRect(); if (b.right > r.right + 2 || b.left < r.left - 2) { out.push(`spills out of ${name(row)}: ${name(k)}`); break; } }
  }
  // 2. no sideways scroll on the page or the main panes
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${innerWidth})`);
  for (const p of document.querySelectorAll(".list, .detail-scroll, #detail, .side, dialog[open] .dlg-body, dialog[open]")) if (vis(p) && p.scrollWidth > p.clientWidth + 2 && (getComputedStyle(p).overflowX !== "hidden" || p.matches(".list, .detail-scroll"))) {
    const pr = p.getBoundingClientRect(); let worst = null;
    for (const k of p.querySelectorAll("*")) { const b = k.getBoundingClientRect(); if (b.width && b.right > pr.right + 2 && (!worst || b.width > worst.w)) worst = { n: name(k), w: Math.round(b.width), r: Math.round(b.right) }; }
    const deep = [...p.querySelectorAll("*")].filter((k) => k.scrollWidth > k.clientWidth + 1 && k.clientWidth > 0 && ![...k.children].some((c) => c.scrollWidth > c.clientWidth + 1 && c.clientWidth > 0)).slice(0, 3).map((k) => `${name(k)}(${k.scrollWidth}/${k.clientWidth})`);
    let txt = ""; const tw = document.createTreeWalker(p, NodeFilter.SHOW_TEXT); for (let n; (n = tw.nextNode());) { const rg = document.createRange(); rg.selectNodeContents(n); const rr = rg.getBoundingClientRect(); if (rr.width && rr.right > pr.right + 2) { txt = `${name(n.parentElement)} "${n.nodeValue.trim().slice(0, 30)}" ${Math.round(rr.right - pr.right)}px`; break; } }
    out.push(`${name(p)} scrolls sideways (${p.scrollWidth}/${p.clientWidth})` + (worst ? ` — widest: ${worst.n} ${worst.w}px` : "") + (deep.length ? ` — deepest: ${deep.join(", ")}` : "") + (txt ? ` — text: ${txt}` : ""));
  }
  // 3. a visible control must sit inside the window
  for (const b of document.querySelectorAll("button, a, input, [role=tab]")) {
    if (!vis(b)) continue;
    let sc = false; for (let a = b.parentElement; a; a = a.parentElement) { const o = getComputedStyle(a).overflowY; if ((o === "auto" || o === "scroll") && a.scrollHeight > a.clientHeight + 1) { sc = true; break; } }
    if (sc) continue;
    const r = b.getBoundingClientRect(); if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1) out.push(`outside the window: ${name(b)} "${(b.textContent || b.getAttribute("aria-label") || "").trim().slice(0, 24)}"`);
  }
  // 4. single-line text clipped without an ellipsis
  for (const t of document.querySelectorAll("button, .chip, .tab, h1, h2, h3, .crumb b, .seg-btn")) {
    if (!vis(t)) continue; const s = getComputedStyle(t);
    if (t.scrollWidth > t.clientWidth + 2 && s.textOverflow !== "ellipsis" && s.overflow !== "visible" && s.whiteSpace === "nowrap") out.push(`clipped text: ${name(t)} "${t.textContent.trim().slice(0, 24)}"`);
  }
  // 5. Persian UI: interface text left in English (people's words, names and summaries excluded)
  if (document.documentElement.lang === "fa") {
    const KEEP = /^(Telegram|Figma|Plane|Claude|Tempo|jdot|Jahan|Google|English|DSG|DES|IRANVIDEOS|[A-Z]{2,}-\d+|AL?|[A-Z]|Ctrl.*|⌘.*|\/|×|✕)$/;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const t = n.nodeValue.trim(); const e = n.parentElement;
      if (!t || !/[A-Za-z]{3,}/.test(t) || /[\u0600-\u06FF]/.test(t) || KEEP.test(t)) continue;
      if (!e || !vis(e) || e.closest('[dir="auto"], [dir="ltr"], .row-sender, .p-avatar, .avatar, code, pre, .copy-text, script, style, .msg-body, .ai-summary, .chip, kbd, .onb-preview, #me-name, .name-chip, input, textarea, option, .tl, .req-text, .ask-log')) continue;
      out.push(`English in Persian UI: ${name(e)} "${t.slice(0, 40)}"`);
    }
  }
  return [...new Set(out)];
};

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  for (const d of [DATA, FC, path.dirname(BIN)]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.copyFileSync(path.join(__dirname, "fake-claude.js"), BIN); fs.chmodSync(BIN, 0o755); fs.writeFileSync(path.join(FC, "logged-in"), "1");
  const mock = spawn("node", [path.join(__dirname, "mock-tempo.js")], { stdio: "ignore" }); await sleep(600);
  const app = await _electron.launch({ executablePath: require(path.join(APP, "node_modules/electron")), args: [APP, "--no-sandbox"],
    env: { ...process.env, TEAMDOT_SKIP_ONBOARDING: "1", TEAMDOT_NO_TEAM_MEETING: "1", TEAMDOT_USER_DATA: DATA, TEAMDOT_TEMPO_BASE: MOCK, TEAMDOT_UPDATE_API: MOCK, TEAMDOT_TEST_BROWSER: "1", TEAMDOT_POLL_SECONDS: "1", TEAMDOT_WAIT_SECONDS: "1", TEAMDOT_QUIET_SECONDS: "2", TEAMDOT_CLAUDE_BIN: BIN, FAKE_CLAUDE_DIR: FC } });
  let win = await app.firstWindow();
  // a reminder can ring at any moment (e.g. a deadline near midnight): snooze it so it doesn't block the walk-through
  const click = async (sel) => { if (await win.isVisible("#alarm").catch(() => false)) { await win.click("#alarm-snooze").catch(() => {}); await sleep(300); } return win.click(sel); };
  const size = async (w, h) => { await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(400, 300); b.setContentSize(w, h); }, [w, h]); await sleep(350); };
  const snap = async (label) => {
    await sleep(250);
    const f = `${String(++shots).padStart(3, "0")}-${label}.png`;
    await win.screenshot({ path: path.join(OUT, f) });
    const issues = await win.evaluate(CHECK);
    for (const i of issues) findings.push(`${label}: ${i}`);
    return issues;
  };

  // login screen (before sign in)
  await size(1180, 760);
  await until(() => win.isVisible("#login"));
  await snap("login-en-dark-1180");
  await click("#l-start"); await until(() => win.isVisible("#app"));

  // empty state, before any messages
  await snap("empty-open-en-dark-1180");

  await click("#open-accounts"); await until(async () => (await win.textContent("#cl-go")) === "Use Claude"); await click("#cl-go");
  await until(async () => (await win.textContent("#cl-status")).includes("Connected")); await win.keyboard.press("Escape");

  // a realistic inbox: direct, group, Figma threads, urgent, Persian, Plane, long mixed lines, a done chat
  const ev = [
    { source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "Hey Jahan, can you send me the DSG-66 loops by tonight?" },
    { source: "telegram", chat: { id: "bb-design", type: "supergroup", title: "BB Design" }, sender: { name: "Gerry" }, text: "New prices for the Midnight pages are in the sheet" },
    { source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c1", sender: "Amir Baqian", text: "can you check the spacing here?" },
    { source: "figma", file: { key: "jbw", name: "Jahan's Blazing Work" }, comment_id: "c1b", parent_id: "c1", sender: "Mahsa", text: "agree, it's tight" },
    { source: "telegram", chat: { id: "mahsa", type: "private", title: "Mahsa" }, sender: { name: "Mahsa" }, text: "urgent: the 300x250 banner is broken in Google Ads, can you check it now?" },
    { source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "جهان فردا ساعت ۱۰ صبح جلسه داریم برای بنرهای WoW Forever، لطفا فایل‌های Figma رو هم آماده کن" },
    { source: "telegram", chat: { id: "amir", type: "private", title: "Amir Baqian" }, sender: { name: "Amir Baqian" }, text: "please send the hero export too" },
    { source: "plane", project: "DSG", sender: { name: "Ale" }, title: "DSG-91 jdot onboarding screens", text: "Assigned to you. Due Friday.", url: "https://plane.blazingbros.io/" },
    { source: "telegram", chat: { id: "longname", type: "private", title: "Seyed Mohammad Hossein Rezaei-Tabatabaei (Blazing Boost Marketing)" }, sender: { name: "Seyed Mohammad Hossein Rezaei-Tabatabaei (Blazing Boost Marketing)" }, text: "please check https://blazingboost.com/wow/forever/powerleveling-1-80-with-a-very-long-url-that-never-breaks-anywhere and بنر جدید رو برای Black Friday با سایز 1080x1920 آماده کن" },
    { source: "telegram", chat: { id: "gerry", type: "private", title: "Gerry" }, sender: { name: "Gerry" }, text: "thanks, got it 👍" },
  ];
  for (const e of ev) { await push(e); await sleep(120); }
  await until(async () => (await win.evaluate(() => fetch("/api/people").then((r) => r.json()))).people.length >= 4, 25000);
  await sleep(6000); // let triage + summaries land
  // close one chat so the Done view has something
  await click('.tab[data-view="all"]'); await sleep(500);
  const gerry = await win.$('#list .row:has-text("Gerry")');
  if (gerry) { await gerry.click(); await sleep(400); const d = await win.$('.d-actions button:has-text("Done")'); if (d) await d.click(); await sleep(500); }
  // Ale: mark his request done so People has an "All clear" person
  await push({ source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "thanks, got it" }); await sleep(5000);

  const VIEWS = ["open", "urgent", "direct", "comments", "people", "done", "all"];
  const setTheme = async (t) => { await click(`[data-theme-set="${t}"]`); await sleep(300); };
  const setLang = async (l) => {
    await click("#open-accounts"); await until(() => win.isVisible("#accounts"));
    await click(`[data-app-lang="${l}"]`);
    await until(async () => (await win.evaluate(() => document.documentElement.lang)) === l, 8000);
    await until(() => win.isVisible("#app"), 8000); await sleep(800);
    if (await win.isVisible("#accounts")) await win.keyboard.press("Escape");
  };

  for (const lang of (process.env.QA_LANGS || "en,fa").split(",")) {
    if (lang === "fa") await setLang("fa");
    for (const theme of (process.env.QA_THEMES || "dark,light").split(",")) {
      await setTheme(theme);
      for (const [w, h] of SIZES) {
        await size(w, h);
        const tag = `${lang}-${theme}-${w}`;
        for (const v of VIEWS) {
          await click(`.tab[data-view="${v}"]`); await sleep(350);
          await snap(`${v}-${tag}`);
          if (v === "open" || v === "all") { const r = await win.$("#list .row"); if (r) { await r.click(); await sleep(400); await snap(`${v}-detail-${tag}`); } }
          if (v === "comments") { const r = await win.$("#list .row"); if (r) { await r.click(); await sleep(400); await snap(`comments-detail-${tag}`); } }
          if (v === "people") {
            const p1 = await win.$('#list .row.person-row:has(.pending-chip)'); if (p1) { await p1.click(); await sleep(400); await snap(`person-pending-${tag}`); }
            const p2 = await win.$('#list .row.person-row:has(.good-chip)'); if (p2) { await p2.click(); await sleep(400); await snap(`person-clear-${tag}`); }
          }
        }
        // overlays at every size
        await click('.tab[data-view="open"]'); await sleep(200);
        await click("#open-accounts"); await until(() => win.isVisible("#accounts")); await snap(`accounts-${tag}`);
        await win.keyboard.press("Escape"); await sleep(250);
        await click("#rem-btn"); await sleep(300); await snap(`reminders-${tag}`); await win.keyboard.press("Escape"); await sleep(200);
        if (await win.isVisible("#rem-tray")) await click("#rem-btn");
        await win.keyboard.press(process.platform === "darwin" ? "Meta+j" : "Control+j"); await sleep(400);
        if (await win.isVisible("#ask")) {
          await snap(`ask-empty-${tag}`);
          const inp = await win.$("#ask textarea, #ask input[type=text]");
          if (inp) { await inp.fill(lang === "fa" ? "یه پرامپت بده برای کارای امروز" : "give me a prompt for today"); await win.keyboard.press("Enter"); await sleep(2500); await snap(`ask-answer-${tag}`); }
          await win.keyboard.press(process.platform === "darwin" ? "Meta+j" : "Control+j"); await sleep(300);
          if (await win.isVisible("#ask")) await win.keyboard.press("Escape");
        } else findings.push(`${tag}: Ask jdot did not open with Ctrl/⌘+J`);
      }
    }
  }

  // alarm (fa + en, dark), onboarding, update screen
  await setTheme("dark"); await size(1180, 760);
  await push({ source: "telegram", chat: { id: "ale", type: "private", title: "Ale" }, sender: { name: "Ale" }, text: "I'll call you in 4 seconds" });
  if (await until(() => win.isVisible("#alarm"), 25000)) { await snap("alarm-fa-dark-1180"); await win.click("#alarm-snooze").catch(() => {}); await sleep(400); }
  else findings.push("alarm did not ring (fa)");
  await win.click("#open-accounts"); await until(() => win.isVisible("#accounts"));
  await win.click("#acc-setup"); await sleep(800);
  if (await win.isVisible("#onb")) {
    for (let k = 0; k < 7; k++) {
      await snap(`onboarding-step${k + 1}-fa-dark-1180`);
      const next = await win.$("#onb-next:not([disabled])");
      if (!next) break; await next.click().catch(() => {}); await sleep(600);
      if (!(await win.isVisible("#onb"))) break;
    }
    await size(820, 540); if (await win.isVisible("#onb")) await snap("onboarding-fa-dark-820");
    if (await win.isVisible("#onb")) await win.keyboard.press("Escape");
  } else findings.push("onboarding did not open from Run setup again");

  await setLang("en"); await setTheme("light"); await size(1180, 760);
  if (await win.isVisible("#onb")) { await snap("onboarding-en-light-1180"); }
  await post("/mock/release", { tag_name: "v9.9.9", body: "Faster sync\nNew People list", assets: [{ name: "jdot-linux-test.zip", size: 10, browser_download_url: `${MOCK}/dl/x.zip` }] });
  await win.reload(); await sleep(4000);
  if (await win.isVisible("#update")) { await snap("update-en-light-1180"); await size(820, 540); await snap("update-en-light-820"); }
  else findings.push("note: update screen not shown in the dev build (only packaged builds update) — covered by update-e2e");

  await app.close(); mock.kill();
  fs.writeFileSync(path.join(OUT, "findings.txt"), findings.join("\n"));
  console.log(`${shots} screenshots in ${OUT}`);
  console.log(findings.length ? `${findings.length} findings:\n` + findings.map((f) => "  - " + f).join("\n") : "no layout findings");
  process.exit(findings.filter((f) => !f.startsWith("note:")).length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
