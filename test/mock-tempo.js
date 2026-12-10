// A stand-in for Tempo (and for the AI API) so jdot can be tested end to end before Tempo's local-app
// endpoints exist. Implements exactly the contract jdot asks Tempo for.
"use strict";
const http = require("http");
const crypto = require("crypto");

const PORT = Number(process.env.MOCK_PORT || 47700);
const USERS = {
  jahan: { name: "Jahan", email: "jahan@blazing.market", telegram_username: "itsjahan" },
  amir: { name: "Amir Baqian", email: "amir@blazing.market", telegram_username: "amirb" },
};
const events = { jahan: [], amir: [] };  // per-person streams, exactly what Tempo would give each token
const codes = new Map(); const tokens = new Map(); const refresh = new Map();
let loginAs = "jahan", nextId = 1000, expireNext = false, release = null, releaseHits = 0, releaseNotModified = 0;
const log = [];

const b64url = (b) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const json = (res, s, o) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(JSON.parse(s || "{}")); } catch { r({}); } }); });
const who = (req) => { const t = (req.headers.authorization || "").replace(/^Bearer /, ""); const u = tokens.get(t); return u && (!u.exp || u.exp > Date.now()) ? u.user : null; };
const waiters = new Set();

function push(user, e) {
  const ev = { id: `ev_${nextId++}`, created_at: new Date().toISOString(), ...e };
  events[user].push(ev);
  for (const w of [...waiters]) if (w.user === user) w.wake();
  return ev;
}

function aiReply(text) {
  const t = text.toLowerCase();
  const offset = "+04:00";
  const iso = (ms) => { const d = new Date(ms + 4 * 3600e3); return d.toISOString().slice(0, 19) + offset; };
  const r = { summary: "", priority: "normal", category: "message", reminders: [] };
  const lines = ((text.split("<messages>\n")[1] || "").split("\n</messages>")[0] || "").split("\n").filter(Boolean);
  const from = ((lines[lines.length - 1] || "").match(/^\[[^\]]+\] ([^:—]+?)(?: —.*)?: /) || [])[1] || "Someone";
  const msg = lines.map((l) => l.replace(/^\[[^\]]+\] [^:]+: /, "")).join(" / ");
  r.summary = `${from} says: ${msg.slice(0, 80)}`;
  if (/urgent|asap|فوری/.test(t)) r.priority = "high";
  if (/lol|👍|ok thanks/.test(t)) r.priority = "low";
  const m = t.match(/call you in (\d+) seconds/);
  if (m) r.reminders.push({ title: `${from} will call you`, kind: "call", due: iso(Date.now() + Number(m[1]) * 1000), before_minutes: 0 });
  if (/by tonight/.test(t)) { const d = new Date(Date.now() + 4 * 3600e3); d.setUTCHours(21, 0, 0, 0); r.reminders.push({ title: `Send it to ${from}`, kind: "deadline", due: d.toISOString().slice(0, 19) + offset, before_minutes: 60 }); }
  return r;
}

// a fake Figma frame render (1600×1000): light page, an orange button around (1100, 640) where the test pins its comment
function framePng() {
  const W = 1600, H = 1000, zlib = require("zlib");
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      let c = [246, 243, 236];
      if (y < 80) c = [30, 28, 26];
      else if (x > 980 && x < 1220 && y > 610 && y < 670) c = [240, 120, 40];
      else if (x > 120 && x < 860 && y > 160 && y < 700) c = [210, 220, 228];
      const i = y * (W * 3 + 1) + 1 + x * 3; raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2];
    }
  }
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
let FRAME = null;

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  log.push(`${req.method} ${u.pathname}`);
  // ── test controls ──
  if (u.pathname === "/mock/login-as") { loginAs = u.searchParams.get("u"); return json(res, 200, { ok: true }); }
  if (u.pathname === "/mock/push" && req.method === "POST") { const b = await body(req); return json(res, 200, push(b.user, b.event)); }
  if (u.pathname === "/mock/expire") { expireNext = true; return json(res, 200, { ok: true }); }
  if (u.pathname === "/mock/log") return json(res, 200, log.splice(0));
  if (u.pathname === "/mock/token-for") { const t = "tok_" + crypto.randomBytes(8).toString("hex"); tokens.set(t, { user: u.searchParams.get("u") }); return json(res, 200, { token: t }); }

  // Figma frame render, behind the person's Tempo sign-in like any Tempo URL
  if (u.pathname === "/files/frame.png") {
    if (!who(req)) return json(res, 401, { error: "unauthorized" });
    FRAME = FRAME || framePng(); res.writeHead(200, { "Content-Type": "image/png", "Content-Length": FRAME.length }); return res.end(FRAME);
  }
  // ── Tempo local-app contract ──
  if (u.pathname === "/api/local/authorize") {
    const q = Object.fromEntries(u.searchParams);
    if (q.response_type !== "code" || q.code_challenge_method !== "S256" || !/^http:\/\/127\.0\.0\.1:\d+\//.test(q.redirect_uri)) { res.writeHead(400); return res.end("bad request"); }
    const code = "c_" + crypto.randomBytes(8).toString("hex");
    codes.set(code, { user: loginAs, challenge: q.code_challenge, redirect: q.redirect_uri });
    res.writeHead(302, { Location: `${q.redirect_uri}?code=${code}&state=${encodeURIComponent(q.state)}` });
    return res.end();
  }
  if (u.pathname === "/api/local/token" && req.method === "POST") {
    const b = await body(req);
    if (b.grant_type === "refresh_token") {
      const user = refresh.get(b.refresh_token); if (!user) return json(res, 400, { error: "invalid_grant" });
      const t = "tok_" + crypto.randomBytes(8).toString("hex"); tokens.set(t, { user, exp: Date.now() + 3600e3 });
      return json(res, 200, { access_token: t, expires_in: 3600 });
    }
    const c = codes.get(b.code); codes.delete(b.code);
    if (!c || c.redirect !== b.redirect_uri || b64url(crypto.createHash("sha256").update(String(b.code_verifier)).digest()) !== c.challenge) return json(res, 400, { error: "invalid_grant" });
    const t = "tok_" + crypto.randomBytes(8).toString("hex"), r = "ref_" + crypto.randomBytes(8).toString("hex");
    tokens.set(t, { user: c.user, exp: Date.now() + 3600e3 }); refresh.set(r, c.user);
    return json(res, 200, { access_token: t, refresh_token: r, expires_in: 3600, user: USERS[c.user] });
  }
  const user = who(req);
  if (u.pathname.startsWith("/api/local/") && !user) return json(res, 401, { error: "unauthorized" });
  if (expireNext && u.pathname === "/api/local/events") { expireNext = false; for (const [t, v] of tokens) if (v.user === user) tokens.delete(t); return json(res, 401, { error: "expired" }); }
  if (u.pathname === "/api/local/me") return json(res, 200, { ...USERS[user], sources: ["telegram", "figma", "plane"] });
  if (u.pathname === "/api/local/events") {
    const after = u.searchParams.get("after"), since = u.searchParams.get("since");
    const wait = Math.min(Number(u.searchParams.get("wait") || 0), 2);
    const page = () => {
      let list = events[user];
      if (after) { const i = list.findIndex((e) => e.id === after); list = i >= 0 ? list.slice(i + 1) : list; }
      else if (since) list = list.filter((e) => Date.parse(e.created_at) >= Date.parse(since));
      return list.slice(0, Number(u.searchParams.get("limit") || 100));
    };
    let list = page();
    if (!list.length && wait) {
      await new Promise((r) => { const w = { user, wake: () => { waiters.delete(w); clearTimeout(w.t); r(); } }; w.t = setTimeout(w.wake, wait * 1000); waiters.add(w); });
      list = page();
    }
    return json(res, 200, { events: list, cursor: list.length ? list[list.length - 1].id : after || null, has_more: false });
  }
  // ── GitHub releases (for the updater) ──
  if (u.pathname === "/mock/release" && req.method === "POST") { release = await body(req); return json(res, 200, { ok: true }); }
  if (u.pathname.match(/^\/repos\/[^/]+\/[^/]+\/releases\/latest$/)) {
    releaseHits++;
    if (!release) return json(res, 404, { message: "Not Found" });
    const etag = '"' + crypto.createHash("md5").update(JSON.stringify(release)).digest("hex") + '"';
    if (req.headers["if-none-match"] === etag) { releaseNotModified++; res.writeHead(304, { ETag: etag }); return res.end(); }
    res.writeHead(200, { "Content-Type": "application/json", ETag: etag }); return res.end(JSON.stringify(release));
  }
  if (u.pathname === "/mock/release-stats") return json(res, 200, { hits: releaseHits, notModified: releaseNotModified });
  if (u.pathname.startsWith("/dl/")) {
    const f = require("path").join(process.env.MOCK_DL_DIR || "/tmp", decodeURIComponent(u.pathname.slice(4)).replace(/[\\/]/g, ""));
    try { const st = require("fs").statSync(f); res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": st.size }); return require("fs").createReadStream(f).pipe(res); }
    catch { return json(res, 404, { error: "no file" }); }
  }
  // ── AI (OpenAI-compatible) ──
  if (u.pathname === "/v1/chat/completions" && req.method === "POST") {
    if (req.headers.authorization !== "Bearer sk-test") return json(res, 401, { error: "bad key" });
    const b = await body(req);
    return json(res, 200, { choices: [{ message: { content: JSON.stringify(aiReply(b.messages[1].content)) } }] });
  }
  json(res, 404, { error: "not found" });
}).listen(PORT, "127.0.0.1", () => console.log("mock tempo on", PORT));

module.exports = { push, USERS };
