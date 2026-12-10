// Tempo connection: sign in with the person's own Tempo login (browser + loopback redirect, OAuth 2 with PKCE),
// then pull only that person's events. jdot never sees anyone else's data: Tempo decides what the token can read.
//
// The endpoint paths below are what we asked Ale for. They live in config.json ("tempo": {...}) so they can be
// changed to match Tempo without a new build.
"use strict";
const crypto = require("crypto");

const DEFAULTS = {
  base: "https://tempo.blazing.market",
  authorize: "/api/local/authorize", // GET, opened in the browser
  token: "/api/local/token",         // POST {grant_type, code, code_verifier, redirect_uri | refresh_token}
  me: "/api/local/me",               // GET -> { name, email, telegram_username?, sources? }
  events: "/api/local/events",       // GET ?after=<cursor>&since=<iso>&limit=&wait= -> { events: [...], cursor }
  clientId: "teamdot-desktop",
  waitSeconds: 25,                   // long-poll hint; if Tempo ignores it we just poll every pollSeconds
  pollSeconds: 10,
};

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const GROUP_TYPES = new Set(["group", "supergroup", "channel", "team", "shared"]);
const pick = (...v) => v.find((x) => x !== undefined && x !== null && String(x).trim() !== "");
const pickS = (...v) => { const x = pick(...v); return x == null ? "" : x; };
const str = (v) => (v == null ? "" : typeof v === "object" ? pick(v.name, v.title, v.display_name, v.username, v.email, "") : String(v));

function toEpoch(v) {
  if (v == null || v === "") return Date.now() / 1000;
  if (typeof v === "number") return v > 1e12 ? v / 1000 : v;
  if (/^\d+(\.\d+)?$/.test(String(v))) return toEpoch(Number(v));
  const t = Date.parse(v);
  return Number.isFinite(t) ? t / 1000 : Date.now() / 1000;
}

function pinOf(v) {
  if (!v || typeof v !== "object") return null;
  const x = Number(v.x), y = Number(v.y);
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 ? { x, y } : null;
}

// Tempo's exact event shape isn't fixed yet, so accept the common spellings and keep the raw text.
function normalizeEvent(e) {
  if (!e || typeof e !== "object") return null;
  const id = pick(e.id, e.event_id, e.uid);
  if (id == null) return null;
  const source = String(pickS(e.source, e.type, e.kind) || "other").toLowerCase().replace(/[^a-z]/g, "") || "other";
  const chat = e.chat || e.conversation || {};
  const chatType = String(pickS(chat.type, e.chat_type)).toLowerCase();
  const isGroup = e.is_group != null ? !!e.is_group : e.group != null && typeof e.group !== "object" ? !!e.group : GROUP_TYPES.has(chatType);
  const body = String(pickS(e.text, e.body, e.message, e.comment?.text, e.comment, e.content)).slice(0, 20000);
  const subject = str(pick(e.subject, e.title, e.task, e.issue, ""));
  return {
    tempo_id: String(id),
    // which conversation it belongs to (one AI summary per conversation)
    // Figma: one conversation per comment thread (replies point to their first comment); otherwise the chat / file / task
    conv: String(pickS(e.conversation_id, e.thread_id,
      /^figma/i.test(String(e.source || e.type || "")) ? pickS(e.parent_id, e.comment?.parent_id, e.comment_id, e.comment?.id) : "",
      chat.id, e.chat_id, e.file?.key, e.file_key, e.task?.id, e.issue?.id)),
    comment_id: String(pickS(e.comment_id, e.comment?.id)),
    resolved: !!pick(e.resolved, e.resolved_at, e.comment?.resolved_at, e.comment?.resolved, false),
    source: source.startsWith("tele") ? "telegram" : source.startsWith("figma") ? "figma" : source.startsWith("plane") ? "plane" : source,
    sender: str(pick(e.sender, e.from, e.author, e.actor, e.user)) || "Unknown",
    place: str(pick(chat.title, chat.name, e.group, e.file, e.project, e.place, "")),
    is_group: isGroup,
    subject,
    body,
    url: String(pickS(e.url, e.link, e.permalink)),
    created: toEpoch(pick(e.created_at, e.date, e.timestamp, e.ts, e.time)),
    outgoing: !!pick(e.outgoing, e.from_me, e.is_own, false),
    // group messages aimed at this person: a reply to one of their messages, or an @mention
    reply_to_me: !!pick(e.reply_to_me, e.reply_to?.outgoing, e.reply_to?.from_me, e.reply_to?.is_me, false),
    reply_to: str(pick(e.reply_to?.sender, e.reply_to?.from, "")),
    mentions_me: !!pick(e.mentions_me, e.mentioned, e.is_mention, false),
    mentions: (Array.isArray(e.mentions) ? e.mentions : []).map((m) => str(m)).filter(Boolean).slice(0, 20),
    // Figma: a render of the frame the comment is pinned on, and where the pin sits on it (pixels at scale 1)
    image_url: String(pickS(e.image_url, e.image?.url, e.figma?.image_url, e.comment?.image_url)),
    pin: pinOf(pick(e.node_offset, e.client_meta?.node_offset, e.comment?.client_meta?.node_offset, e.figma?.node_offset, e.pin, null)),
    image_scale: Number(pick(e.image_scale, e.figma?.image_scale, 1)) || 1,
    node_id: String(pickS(e.node_id, e.client_meta?.node_id, e.comment?.client_meta?.node_id, e.figma?.node_id)),
    // if Tempo already summarised / prioritised it, use that instead of calling our own AI
    summary: str(pick(e.summary, "")),
    priority: ["high", "normal", "low"].includes(String(e.priority).toLowerCase()) ? String(e.priority).toLowerCase() : "",
  };
}

class Tempo {
  constructor({ config, secrets, fetchImpl }) {
    this.c = { ...DEFAULTS, ...(config || {}) };
    this.c.base = String(this.c.base).replace(/\/+$/, "");
    this.secrets = secrets;           // { get(): obj|null, set(obj), clear() } — encrypted on disk by main.js
    this.fetch = fetchImpl || fetch;
    this.pending = null;              // { state, verifier, redirect }
  }
  url(p) { return /^https?:/.test(p) ? p : this.c.base + p; }
  get signedIn() { return !!this.secrets.get()?.access_token; }

  // ── sign in ──
  beginLogin(redirectUri) {
    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    this.pending = { state, verifier, redirect: redirectUri, at: Date.now() };
    const u = new URL(this.url(this.c.authorize));
    u.search = new URLSearchParams({
      response_type: "code", client_id: this.c.clientId, redirect_uri: redirectUri, state,
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString();
    return u.toString();
  }

  async finishLogin({ code, state, token }) {
    const p = this.pending;
    // a token handed straight back (simplest form Tempo might choose) is accepted too, but only for our own state
    if (!p || state !== p.state || Date.now() - p.at > 10 * 60 * 1000) throw new Error("This sign-in link is old or wasn't started from jdot. Try again.");
    this.pending = null;
    let tok;
    if (token) tok = { access_token: token };
    else {
      if (!code) throw new Error("Tempo didn't send a sign-in code.");
      tok = await this._token({ grant_type: "authorization_code", code, code_verifier: p.verifier, redirect_uri: p.redirect, client_id: this.c.clientId });
    }
    this._saveToken(tok);
    return this.me();
  }

  // for testing before Tempo's login is ready: paste a token Tempo gave you
  async useToken(token) {
    this._saveToken({ access_token: String(token).trim() });
    try { return await this.me(); } catch (e) { this.secrets.clear(); throw e; }
  }

  _saveToken(t) {
    if (!t?.access_token) throw new Error("Tempo didn't return an access token.");
    const old = this.secrets.get() || {};
    this.secrets.set({
      access_token: t.access_token,
      refresh_token: t.refresh_token || old.refresh_token || "",
      expires_at: t.expires_in ? Date.now() / 1000 + Number(t.expires_in) - 60 : 0,
      user: t.user || old.user || null,
    });
  }

  async _token(body) {
    const r = await this.fetch(this.url(this.c.token), {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error_description || j.error || `Tempo sign-in failed (HTTP ${r.status})`); e.status = r.status; throw e; }
    return j;
  }

  // Tempo rotates the refresh token on every refresh, so two refreshes at once would make the second one fail:
  // everyone waits for the same refresh.
  _refresh() {
    if (!this._refreshing) this._refreshing = this._doRefresh().finally(() => { this._refreshing = null; });
    return this._refreshing;
  }
  async _doRefresh() {
    const s = this.secrets.get();
    if (!s?.refresh_token) return false;
    try { this._saveToken(await this._token({ grant_type: "refresh_token", refresh_token: s.refresh_token, client_id: this.c.clientId })); return true; }
    catch (e) { if (e.status === 400 || e.status === 401) return false; throw e; }
  }

  async _get(path, params, timeoutMs = 20000) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const s = this.secrets.get();
      if (!s?.access_token) { const e = new Error("signed out"); e.status = 401; throw e; }
      if (s.expires_at && Date.now() / 1000 > s.expires_at && attempt === 0) await this._refresh();
      const u = new URL(this.url(path));
      for (const [k, v] of Object.entries(params || {})) if (v != null && v !== "") u.searchParams.set(k, v);
      const r = await this.fetch(u, { headers: { Authorization: `Bearer ${this.secrets.get().access_token}`, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 401 && attempt === 0 && (await this._refresh())) continue;
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) { const e = new Error((j && (j.error || j.message)) || `Tempo answered HTTP ${r.status}`); e.status = r.status; throw e; }
      return j;
    }
    const e = new Error("signed out"); e.status = 401; throw e;
  }

  async me() {
    const j = await this._get(this.c.me);
    const u = j.user || j;
    const user = {
      name: str(pick(u.name, u.display_name, u.username, u.email, "You")),
      email: str(pick(u.email, "")),
      telegram: str(pick(u.telegram_username, u.telegram?.username, "")),
      telegram_linked: u.telegram_linked != null ? !!u.telegram_linked : null,
      sources: Array.isArray(j.sources || u.sources) ? (j.sources || u.sources).map(String) : null,
    };
    const s = this.secrets.get(); this.secrets.set({ ...s, user });
    return user;
  }

  // one page of this person's events after the cursor
  async events(cursor, { since } = {}) {
    const j = await this._get(this.c.events, { after: cursor || "", since: cursor ? "" : since || "", limit: 100, wait: this.c.waitSeconds },
      (this.c.waitSeconds + 15) * 1000);
    const list = Array.isArray(j) ? j : j.events || j.items || j.data || [];
    const events = list.map(normalizeEvent).filter(Boolean);
    let next = Array.isArray(j) ? null : pick(j.cursor, j.next_cursor, j.next, null);
    if (next == null && list.length) next = String(pick(list[list.length - 1].cursor, list[list.length - 1].id));
    return { events, cursor: next != null ? String(next) : cursor || null, more: !!(j.has_more || j.more) };
  }

  signOut() { this.secrets.clear(); this.pending = null; }
}

module.exports = { Tempo, normalizeEvent, DEFAULTS };
