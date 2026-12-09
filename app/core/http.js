// Local-only HTTP server (127.0.0.1) that the teamdot window talks to, plus Tempo's sign-in redirect.
// Every /api call needs the per-launch key cookie, so other programs on the computer can't read the inbox.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8" };

function page(title, text, ok) {
  const c = ok ? "#9ccbd8" : "#e8867e";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>teamdot</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#151413;color:#f3efe8;font:15px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif}main{max-width:420px;padding:32px;border:1px solid #ffffff17;border-radius:24px;background:#ffffff0a}h1{font-weight:400;font-size:24px;margin:0 0 8px;color:${c}}p{margin:0;color:#dad5cc}</style><main><h1>${title}</h1><p>${text}</p></main>`;
}

function createServer({ uiDir, store, tempo, engine, settings, version, openExternal, onAuth, updater, claude }) {
  const key = crypto.randomBytes(24).toString("hex");
  const clients = new Set();
  let port = 0;

  const send = (res, status, obj, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }); res.end(JSON.stringify(obj)); };
  const err = (res, status, msg) => send(res, status, { error: msg });
  const authed = (req) => (req.headers.cookie || "").split(/;\s*/).some((c) => c === `td_k=${key}`);
  const sameOrigin = (req) => { const o = req.headers.origin; return !o || o === `http://127.0.0.1:${port}`; };
  const body = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > 64 * 1024) { reject(Object.assign(new Error("too big"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
  });

  // ── live stream ──
  const broadcast = (event, data) => { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); };
  for (const ev of ["item", "triaged", "escalate", "reminder", "status", "auth", "reminders"]) engine.on(ev, (d) => broadcast(ev, d));
  claude?.on("state", (d) => broadcast("claude", d));
  updater?.on("update", (d) => broadcast("update", { ...d, required: updater.required }));
  setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 20000).unref();

  const itemOut = (id) => { const it = store.item(id); return it ? { ...it, reminders: store.remindersFor(id) } : null; };
  const meOut = () => {
    const s = tempo.secrets.get();
    const a = settings.get().ai || {};
    return { signedIn: tempo.signedIn, user: s?.user || null, version, status: { ...engine.state },
      ai: { provider: engine.provider(), hasKey: !!a.key, base: a.base || "https://api.deepseek.com", model: a.model || "deepseek-flash", keyHint: a.key ? "…" + String(a.key).slice(-4) : "" },
      claude: claude ? { ...claude.state } : null,
      tempo: { base: tempo.c.base }, update: updater ? { ...updater.state, required: updater.required } : null };
  };

  async function api(req, res, url) {
    const p = url.pathname, m = req.method;
    if (m !== "GET" && !sameOrigin(req)) return err(res, 403, "forbidden");
    let r;
    if (p === "/api/me" && m === "GET") return send(res, 200, meOut());

    if (p === "/api/auth/start" && m === "POST") {
      const login = tempo.beginLogin(`http://127.0.0.1:${port}/auth/callback`);
      try { await openExternal(login); } catch { return err(res, 500, "Couldn't open your browser."); }
      return send(res, 200, { ok: true, url: login });
    }
    if (p === "/api/auth/token" && m === "POST") {
      const { token } = await body(req);
      if (!String(token || "").trim()) return err(res, 400, "Paste the token first.");
      try { const user = await tempo.useToken(token); afterLogin(user); return send(res, 200, meOut()); }
      catch (e) { return err(res, e.status === 401 || e.status === 403 ? 401 : 502, e.status === 401 || e.status === 403 ? "Tempo didn't accept that token." : `Couldn't reach Tempo: ${e.message}`); }
    }
    if (p === "/api/auth/signout" && m === "POST") {
      tempo.signOut(); store.wipe(); engine.kick(); engine.setState({ tempo: "signed_out", error: "" });
      broadcast("auth", { signedIn: false });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/retry" && m === "POST") { engine.kick(); return send(res, 200, { ok: true }); }
    // ── the person's own Claude (Claude Code on this computer) ──
    if (p === "/api/claude/status" && m === "POST") { if (!claude) return err(res, 404, "no claude"); return send(res, 200, await claude.status()); }
    if (p === "/api/claude/setup" && m === "POST") {
      if (!claude) return err(res, 404, "no claude");
      claude.setup().then((st) => {
        if (st.step === "ready") { const a = settings.get().ai || {}; settings.set({ ai: { ...a, provider: "claude" } }); engine.settingsChanged(); }
      });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/claude/cancel" && m === "POST") { claude?.cancel(); return send(res, 200, { ok: true }); }
    if (p === "/api/update/check" && m === "POST") { if (!updater) return err(res, 404, "no updater"); await updater.check(); return send(res, 200, { ...updater.state, required: updater.required }); }
    if (p === "/api/update/install" && m === "POST") { if (!updater?.required) return err(res, 409, "No update to install."); updater.install(); return send(res, 200, { ok: true }); }

    if (p === "/api/settings/ai" && m === "POST") {
      const b = await body(req);
      const cur = settings.get().ai || {};
      const next = { ...cur };
      if ("key" in b) next.key = String(b.key || "").trim();
      if (b.base) { try { const u = new URL(String(b.base)); if (!/^https?:$/.test(u.protocol)) throw 0; next.base = u.toString().replace(/\/+$/, ""); } catch { return err(res, 400, "That API address isn’t valid."); } }
      if (b.model) next.model = String(b.model).trim().slice(0, 80);
      if ("key" in b && next.key && next.provider !== "claude") next.provider = "api"; // saving a key means: use it
      if (b.provider) { if (!["claude", "api", "off"].includes(b.provider)) return err(res, 400, "bad provider"); next.provider = b.provider; }
      settings.set({ ai: next });
      engine.settingsChanged();
      return send(res, 200, meOut());
    }

    if (p === "/api/items" && m === "GET") {
      const view = url.searchParams.get("view") || "open";
      return send(res, 200, { items: store.list(view, (url.searchParams.get("q") || "").slice(0, 100)), counts: store.counts() });
    }
    if ((r = p.match(/^\/api\/items\/(\d+)$/)) && m === "GET") {
      const it = store.item(r[1]); if (!it) return err(res, 404, "not found");
      if (!it.read) store.update(it.id, { read: 1 });
      return send(res, 200, itemOut(it.id));
    }
    if ((r = p.match(/^\/api\/items\/(\d+)\/status$/)) && m === "POST") {
      const { status } = await body(req);
      if (!["open", "done"].includes(status) || !store.item(r[1])) return err(res, 400, "bad request");
      store.update(r[1], { status }); broadcast("item", { id: +r[1] });
      return send(res, 200, itemOut(r[1]));
    }
    if ((r = p.match(/^\/api\/items\/(\d+)\/note$/)) && m === "POST") {
      const text = String((await body(req)).text || "").trim().slice(0, 4000);
      const it = store.item(r[1]); if (!it || !text) return err(res, 400, "empty");
      store.update(it.id, { notes: [...(it.notes || []), { text, created: Date.now() / 1000 }] });
      return send(res, 200, itemOut(it.id));
    }
    if (p === "/api/reminders" && m === "GET") return send(res, 200, { reminders: store.upcoming() });
    if ((r = p.match(/^\/api\/items\/(\d+)\/reminders$/)) && m === "POST") {
      const it = store.item(r[1]); const b = await body(req); const due = Number(b.due); const now = Date.now() / 1000;
      if (!it || !Number.isFinite(due) || due < now - 60 || due > now + 365 * 86400) return err(res, 400, "bad time");
      const title = String(b.title || "").trim().slice(0, 140) || `Follow up: ${it.sender}`;
      const rem = store.addReminder({ item_id: it.id, title, kind: "followup", due, fire_at: due, auto: 0 });
      return send(res, 200, { id: rem.id, item: itemOut(it.id) });
    }
    if ((r = p.match(/^\/api\/reminders\/(\d+)\/(dismiss|snooze|cancel)$/)) && m === "POST") {
      const rem = store.reminder(r[1]); if (!rem) return err(res, 404, "not found");
      if (r[2] === "snooze") {
        const mins = Math.max(1, Math.min(Number((await body(req)).minutes) || 10, 1440));
        store.setReminder(rem.id, { status: "scheduled", fire_at: Date.now() / 1000 + mins * 60 });
      } else store.setReminder(rem.id, { status: r[2] === "dismiss" ? "done" : "cancelled" });
      broadcast("reminder_closed", { id: rem.id });
      if (rem.item_id) broadcast("item", { id: rem.item_id });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/stream" && m === "GET") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify(meOut())}\n\n`);
      for (const ev of engine.firedReminders()) res.write(`event: reminder\ndata: ${JSON.stringify(ev)}\n\n`); // rang while the window was closed
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    return err(res, 404, "not found");
  }

  function afterLogin(user) {
    // a different Tempo account on this computer starts from an empty inbox
    const who = (user.email || user.name || "").toLowerCase();
    if (store.get("account") && store.get("account") !== who) store.wipe();
    store.set("account", who);
    engine.setState({ tempo: "connecting", error: "" });
    engine.kick();
    broadcast("auth", { signedIn: true });
    onAuth?.(user);
  }

  async function callback(req, res, url) {
    const q = Object.fromEntries(url.searchParams);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    if (q.error) return res.end(page("Sign-in cancelled", "Tempo didn't sign you in. Go back to teamdot and try again.", false));
    try {
      const user = await tempo.finishLogin({ code: q.code, state: q.state, token: q.access_token || q.token });
      afterLogin(user);
      res.end(page("You’re signed in", `teamdot is connected to Tempo as ${String(user.name).replace(/[<>&"]/g, "")}. You can close this tab.`, true));
    } catch (e) {
      res.end(page("Sign-in didn’t finish", String(e.message || e).replace(/[<>&"]/g, ""), false));
    }
  }

  function staticFile(res, rel) {
    const file = path.normalize(path.join(uiDir, rel));
    if (!file.startsWith(uiDir + path.sep)) return err(res, 404, "not found");
    fs.readFile(file, (e, buf) => {
      if (e) return err(res, 404, "not found");
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff" });
      res.end(buf);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    try {
      if (url.pathname === "/auth/callback") return await callback(req, res, url);
      if (url.pathname.startsWith("/api/")) { if (!authed(req)) return err(res, 401, "unauthorized"); return await api(req, res, url); }
      if (!authed(req)) { res.writeHead(403, { "Content-Type": "text/plain" }); return res.end("teamdot"); }
      if (url.pathname === "/") return staticFile(res, "index.html");
      if (url.pathname.startsWith("/static/")) return staticFile(res, url.pathname.slice(8));
      return err(res, 404, "not found");
    } catch (e) {
      if (!res.headersSent) err(res, e.status || 500, e.status ? e.message : "Something went wrong.");
    }
  });

  return {
    key,
    get port() { return port; },
    listen: (wanted = 0) => new Promise((resolve, reject) => {
      server.once("error", (e) => (wanted && e.code === "EADDRINUSE" ? server.listen(0, "127.0.0.1") : reject(e)));
      server.listen(wanted, "127.0.0.1", () => { port = server.address().port; resolve(port); });
    }),
    close: () => new Promise((r) => { for (const c of clients) c.end(); server.close(() => r()); }),
    broadcast,
  };
}

module.exports = { createServer };
