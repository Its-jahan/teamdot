/* jdot inbox UI — vanilla JS, served by the app itself on 127.0.0.1. Everything here is the signed-in
   person's own Tempo events; there is no shared team inbox any more. */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const desk = window.jdot || null; // bridge exposed by the desktop app (preload)
  if (desk) document.documentElement.classList.add("is-desktop", "platform-" + (desk.platform || "unknown"));

  const SOURCE = { telegram: "Telegram", figma: "Figma", plane: "Plane" };
  const OPEN_IN = { telegram: "Open in Telegram", figma: "Open in Figma", plane: "Open in Plane" };
  const PRIO = { high: "Urgent", normal: "Normal", low: "Low", pending: "Summary soon", unknown: "Not analyzed" };
  // app language (English or Persian) comes from i18n.js, loaded first
  const T = window.jdotT || ((str, vars) => String(str).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? vars[k] : m)));
  const LANG = window.jdotLang || "en", LOC = LANG === "fa" ? "fa-IR" : "en-GB";
  const rtf = new Intl.RelativeTimeFormat(LANG === "fa" ? "fa" : "en", { numeric: "auto" });
  const fmtDate = new Intl.DateTimeFormat(LOC, { dateStyle: "medium", timeStyle: "short" });

  const S = {
    me: null, view: "open", q: "", items: [], counts: {}, selected: null, detail: null,
    drafts: new Map(), notified: new Set(), sending: false, loading: false, prefs: loadPrefs(),
  };

  function loadPrefs() {
    try { return Object.assign({ notify: "all", sound: true, ring: true }, JSON.parse(localStorage.getItem("td_prefs") || "{}")); }
    catch { return { notify: "all", sound: true, ring: true }; }
  }
  function savePrefs() { try { localStorage.setItem("td_prefs", JSON.stringify(S.prefs)); } catch {} }
  function applyTheme() {
    const t = S.prefs.theme || "dark"; // Tempo's default
    document.documentElement.dataset.theme = t;
    desk?.setTheme?.(t);
    $$("[data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeSet === t)));
  }
  $$("[data-theme-set]").forEach((b) => b.addEventListener("click", () => {
    if (S.prefs.theme === b.dataset.themeSet || (!S.prefs.theme && b.dataset.themeSet === "dark")) return;
    const change = () => { S.prefs.theme = b.dataset.themeSet; savePrefs(); applyTheme(); };
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(change).ready.then(() => document.documentElement.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
      { duration: 560, easing: "cubic-bezier(.65, 0, .35, 1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
  }));

  // ── api (the app's own local server) ──
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || "GET", credentials: "same-origin",
      headers: opts.body ? { "Content-Type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch {}
    if (!res.ok) { const e = new Error(data.error || `HTTP ${res.status}`); e.status = res.status; throw e; }
    return data;
  }

  // ── helpers ──
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(n.dataset, v);
      // inline style attributes are blocked by the page’s CSP (style-src 'self'); set them through CSSOM instead
      else if (k === "style") String(v).split(";").forEach((d) => { const i = d.indexOf(":"); if (i > 0) n.style.setProperty(d.slice(0, i).trim(), d.slice(i + 1).trim()); });
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(c));
    return n;
  };
  const icon = (id) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("class", "icon"); s.setAttribute("aria-hidden", "true"); const u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#" + id); s.append(u); return s; };
  const initial = (name) => (name || "?").trim().charAt(0).toUpperCase();
  const srcLabel = (s) => SOURCE[String(s || "").toLowerCase()] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : "—");
  function ago(ts) {
    const d = (ts * 1000 - Date.now()) / 1000;
    const a = Math.abs(d);
    if (a < 45) return T("just now");
    if (a < 3600) return rtf.format(Math.round(d / 60), "minute");
    if (a < 86400) return rtf.format(Math.round(d / 3600), "hour");
    if (a < 7 * 86400) return rtf.format(Math.round(d / 86400), "day");
    return fmtDate.format(new Date(ts * 1000));
  }
  function toast(text, action) {
    const t = el("div", { class: "toast", role: "status" }, el("span", { text }));
    const out = () => { if (t._gone) return; t._gone = true; if (calm()) return t.remove(); t.classList.add("out"); setTimeout(() => t.remove(), 220); };
    if (action) t.append(el("button", { type: "button", text: action.label, onclick: () => { action.run(); out(); } }));
    $("#toasts").append(t);
    setTimeout(out, action ? 7000 : 3500);
  }
  const isNarrow = () => matchMedia("(max-width: 760px)").matches;

  // ── motion helpers (everything is skipped when the computer asks for reduced motion) ──
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EASE = "cubic-bezier(.22, 1, .36, 1)";
  // play a CSS entrance once: add the class, give children a cascade index, clean up afterwards
  function enter(node, cls = "enter", kids = false, ms = 900) {
    if (!node || calm()) return;
    if (kids) [...node.children].forEach((c, i) => c.style.setProperty("--i", Math.min(i, 10)));
    node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls);
    clearTimeout(node._enterT); node._enterT = setTimeout(() => node.classList.remove(cls), ms);
  }
  // FLIP: rows that moved glide from where they were; new rows rise in
  function flip(container, keyAttr, before, freshKey) {
    if (calm() || !before) return;
    container.querySelectorAll(".row").forEach((r) => {
      const k = r.dataset[keyAttr], old = before.get(k);
      if (old == null) { if (k !== String(freshKey)) r.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: EASE }); return; }
      const dy = old - r.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) r.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 360, easing: EASE });
    });
  }
  const rowTops = (container, keyAttr) => new Map([...container.querySelectorAll(".row")].map((r) => [r.dataset[keyAttr], r.getBoundingClientRect().top]));
  // the sidebar highlight slides to the selected tab
  const tabs = $(".tabs"), tabInd = el("span", { class: "tab-ind", "aria-hidden": "true" });
  tabs.prepend(tabInd); tabs.classList.add("has-ind");
  function moveTabInd(instant) {
    const t = $('.tabs .tab[aria-pressed="true"]'); if (!t) return;
    if (instant || calm()) tabInd.style.transition = "none";
    tabInd.style.transform = `translateY(${t.offsetTop}px)`; tabInd.style.height = `${t.offsetHeight}px`;
    if (instant || calm()) { void tabInd.offsetWidth; tabInd.style.transition = ""; }
  }
  addEventListener("resize", () => moveTabInd(true));
  addEventListener("focus", () => moveTabInd(true)); // the window may have opened hidden (at login), so measure again
  document.addEventListener("visibilitychange", () => { if (!document.hidden) moveTabInd(true); });
  // a number that changed gets a small bump
  function setCount(node, n) {
    const txt = n ? String(n) : "";
    if (node.textContent !== txt) { node.textContent = txt; if (txt && !calm()) { node.classList.remove("bump"); void node.offsetWidth; node.classList.add("bump"); } }
  }
  // "Group name" for groups, "Direct" for private chats; Figma file / Plane project when there's no chat
  // the priority chip only means something once AI is on (or Tempo sent one)
  const prioChip = (p) => (p === "unknown" && (!S.me?.ai?.provider || S.me.ai.provider === "off")) ? null : el("span", { class: "chip prio", dataset: { p }, text: PRIO[p] || p });
  const whereText = (it) => it.is_group ? (it.place || "Group") : it.source === "telegram" ? "Direct" : it.place || "";
  // a card is a chat on one day: a group by its name, a direct chat by the person
  const convTitle = (it) => it.is_group ? (it.place || "Group chat") : it.sender || "—";
  const timeFmt2 = new Intl.DateTimeFormat(LOC, { hour: "2-digit", minute: "2-digit" });
  const dayFmt2 = new Intl.DateTimeFormat(LOC, { weekday: "short", day: "numeric", month: "short" });
  function dayLabel(ts) {
    const d = new Date(ts * 1000), t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((t - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    return diff === 0 ? T("Today") : diff === 1 ? T("Yesterday") : dayFmt2.format(d);
  }
  const spanText = (d) => { const a = timeFmt2.format(new Date((d.first || d.created) * 1000)), b = timeFmt2.format(new Date(d.created * 1000)); return `${dayLabel(d.created)} · ${a === b ? a : `${a}–${b}`}`; };
  // two letters (Amir Baqian → AB) so people with the same first letter stay apart
  const initials2 = (n) => { const w = String(n || "").trim().split(/\s+/).filter(Boolean); return ((w[0]?.[0] || "") + (w.length > 1 ? w[w.length - 1][0] : w[0]?.[1] || "")).toUpperCase() || "?"; };
  function faces(people, max = 4) {
    const list = people || [];
    return el("span", { class: "faces", "aria-hidden": "true" }, list.slice(0, max).map((n) => el("span", { class: "face", title: n, text: initials2(n) })),
      list.length > max && el("span", { class: "face more", text: `+${list.length - max}` }));
  }
  // Persian summaries read right to left even when they start with a Latin name (Amir, DSG-66…)
  const sumDir = (t) => (t == null ? (S.me?.prefs?.summaryLang === "fa" ? "rtl" : "auto") : /[\u0600-\u06FF]/.test(String(t)) ? "rtl" : "ltr");
  // Plane task ids in a summary link to the task
  const planeUrl = (id) => { const p = S.me?.plane || {}; return `${p.base || "https://plane.blazingbros.io"}/${encodeURIComponent(p.workspace || "blazing")}/browse/${encodeURIComponent(id)}/`; };
  function withTasks(text, tasks) {
    const t = String(text || "");
    if (!tasks?.length) return [t];
    const prefixes = [...new Set(tasks.map((x) => x.split("-")[0]))].map((p) => p.replace(/[^A-Z0-9]/g, ""));
    const re = new RegExp(`(?<![A-Za-z0-9])(${prefixes.join("|")})[\\s_-]?(\\d{1,6})(?![A-Za-z0-9])`, "gi");
    const out = []; let last = 0;
    for (const m of t.matchAll(re)) {
      const id = `${m[1].toUpperCase()}-${Number(m[2])}`;
      if (!tasks.includes(id)) continue;
      out.push(t.slice(last, m.index), el("a", { class: "task-link", href: planeUrl(id), target: "_blank", rel: "noopener", title: T("Open {id} in Plane", { id }) }, m[0]));
      last = m.index + m[0].length;
    }
    out.push(t.slice(last));
    return out.filter((x) => x !== "");
  }
  // shorten by meaning (whole words, the end of the sentence) instead of letting the box cut the line: in mixed
  // Persian/English text the box cuts the wrong side and leaves half a word ("…uaranteed epics")
  function clip(t, n) {
    t = String(t || "").replace(/\s+/g, " ").trim();
    if (t.length <= n) return t;
    const cut = t.slice(0, n), sp = cut.lastIndexOf(" ");
    return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,،.;:«(“"'-]+$/, "") + "…";
  }
  function whyChip(it) {
    if (!it.is_group || !it.for_me) return null;
    return el("span", { class: "chip why-chip" }, icon("i-at"), it.why_ai ? el("span", { dir: sumDir(it.why), text: it.why }) : it.why || "For you");
  }

  // ── sign in with Tempo ──
  function showLogin(msg) {
    $("#app").hidden = true; $("#login").hidden = false;
    const err = $("#l-error"); err.hidden = !msg; err.textContent = msg || "";
    $("#l-wait").hidden = true;
    const b = $("#l-start"); b.disabled = false; b.textContent = "Sign in with Tempo";
    if ($("#update").hidden) b.focus();
    S.items = []; S.selected = null; S.detail = null; S.counts = {}; desk?.setBadge?.(0);
  }
  async function startLogin() {
    const b = $("#l-start"); $("#l-error").hidden = true;
    b.disabled = true; b.textContent = "Opening your browser…";
    try { await api("/api/auth/start", { method: "POST" }); $("#l-wait").hidden = false; b.textContent = "Waiting for Tempo…"; }
    catch (e) { b.disabled = false; b.textContent = "Sign in with Tempo"; const err = $("#l-error"); err.hidden = false; err.textContent = e.message || "Couldn’t open your browser."; }
  }
  $("#l-start").addEventListener("click", startLogin);
  $("#l-reopen").addEventListener("click", startLogin);
  $("#l-token-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#l-error"), token = $("#l-token").value.trim(), btn = $("#l-token-go");
    if (!token) { err.hidden = false; err.textContent = "Paste the token first."; $("#l-token").focus(); return; }
    btn.disabled = true; btn.textContent = "Checking…"; err.hidden = true;
    try { await api("/api/auth/token", { method: "POST", body: { token } }); $("#l-token").value = ""; await boot(); }
    catch (ex) { err.hidden = false; err.textContent = ex.message; $("#l-token").focus(); }
    finally { btn.disabled = false; btn.textContent = "Connect with token"; }
  });

  // ── boot ──
  async function boot() {
    try { S.me = await api("/api/me"); }
    catch { showLogin("jdot couldn’t start its inbox. Quit and open it again."); return; }
    // the app language is kept by the app too (e.g. after an update the page's storage could be new)
    const al = S.me.prefs?.appLang;
    if ((al === "en" || al === "fa") && al !== LANG) { let once = false; try { once = sessionStorage.getItem("td_lang_sync") === al; sessionStorage.setItem("td_lang_sync", al); } catch {} if (!once) { window.jdotSetLang?.(al); location.reload(); return; } }
    startStream();
    renderUpdate(S.me.update);
    if (!S.me.signedIn) { showLogin(S.me.status?.error || ""); return; }
    const firstShow = $("#app").hidden;
    $("#login").hidden = true; $("#app").hidden = false;
    if (firstShow) { enter($("#app"), "enter", false, 1100); requestAnimationFrame(() => moveTabInd(true)); }
    const name = S.me.user?.name || "You";
    $("#me-name").textContent = name; $("#me-avatar").textContent = initial(name);
    $$('input[name="notify"]').forEach((r) => (r.checked = r.value === S.prefs.notify));
    $("#sound").checked = !!S.prefs.sound;
    $("#ring").checked = S.prefs.ring !== false;
    setStatus(S.me.status);
    await loadList();
    loadReminders();
    if (!S.me.onboarded && onbBox.hidden) { try { S.people = (await api("/api/people")).people; } catch {} openOnboarding(false); }
  }

  // ── list ──
  async function loadList({ quiet } = {}) {
    S.listMotion = quiet ? "flip" : "enter";
    if (S.view === "people") return loadPeople({ quiet });
    if (!quiet) { S.loading = true; renderList(); }
    try {
      const d = await api(`/api/items?view=${S.view}&q=${encodeURIComponent(S.q)}`);
      S.items = d.items; S.counts = d.counts;
    } catch { if (!quiet) toast("Couldn’t load messages. Try again."); }
    S.loading = false;
    renderList(); renderCounts();
    $("#list-sub").textContent = S.items.length ? T(S.items.length === 1 ? "{n} conversation" : "{n} conversations", { n: S.items.length }) : "";
    showSummarizing();
  }
  // chats that have new messages but no summary yet stay hidden; say how many are on their way
  function showSummarizing() {
    const n = S.counts.summarizing || 0, box = $("#summarizing");
    box.hidden = !n || S.view === "people";
    $("#summarizing-text").textContent = T(n === 1 ? "Summarizing {n} chat…" : "Summarizing {n} chats…", { n });
    box.title = "New chats show up here once they’ve gone quiet and are summarized.";
  }
  function renderCounts() {
    for (const k of ["open", "urgent", "direct", "comments", "people"]) setCount($(`.count[data-c="${k}"]`), S.counts[k] || 0);
    const unread = S.counts.unread || 0;
    document.title = unread ? `(${unread}) jdot` : "jdot";
    desk?.setBadge?.(unread);
  }
  const EMPTY = {
    open: ["Inbox zero", "Nothing needs you. A chat shows up here, already summarized, once it’s quiet and aimed at you (direct, a reply, a mention or your name)."],
    urgent: ["No urgent messages", "When one arrives you’ll also get a desktop notification."],
    direct: ["Nothing direct right now", "Private chats and things aimed at you show up here. Group messages stay in Open."],
    done: ["Nothing closed yet", "Messages marked “Done” collect here."],
    comments: ["No open comments", "Figma comments waiting on you show up here, one card per comment thread. They leave this list when you mark them Done or they’re resolved in Figma."],
    all: ["No chats yet", "Every chat from Tempo shows up here once it’s summarized, one card per chat per day, including group talk that isn’t aimed at you."],
  };
  function renderList(freshId) {
    const ul = $("#list");
    const focusedId = document.activeElement?.closest?.("#list .row")?.dataset.id;
    const before = S.listMotion === "flip" ? rowTops(ul, "id") : null;
    ul.replaceChildren();
    if (S.loading && !S.items.length) { for (let i = 0; i < 6; i++) ul.append(el("li", { class: "skeleton", "aria-hidden": "true" })); return; }
    if (!S.items.length) {
      const [t, d] = S.q ? ["No results", T("Nothing matches “{q}”.", { q: S.q })] : EMPTY[S.view];
      ul.append(el("li", { class: "empty" }, el("div", {}, el("strong", { text: t }), d)));
      return;
    }
    for (const it of S.items) {
      const p = it.priority, where = whereText(it);
      const btn = el("button", {
        class: "row" + (it.read ? "" : " unread") + (it.id === freshId ? " fresh" : ""),
        type: "button", dataset: { p, id: it.id }, "aria-current": it.id === S.selected ? "true" : "false",
        onclick: () => select(it.id), onkeydown: rowKeys,
      },
        el("span", { class: "bar", "aria-hidden": "true" }),
        el("span", {},
          el("span", { class: "row-top" },
            el("span", { class: "row-sender", dir: "auto", text: convTitle(it) }),
            el("time", { class: "row-time", text: ago(it.created), datetime: new Date(it.created * 1000).toISOString() })),
          el("span", { class: "row-headline", dir: it.headline || it.summary ? sumDir(it.headline || it.summary) : "auto", text: clip(it.headline || it.summary || it.subject || it.body, 90) }),
          it.headline && it.summary && el("span", { class: "row-summary", dir: sumDir(it.summary), text: clip(it.summary, 105) }),
          el("span", { class: "row-meta" },
            prioChip(p),
            el("span", { class: "chip src", dataset: { s: it.source }, text: srcLabel(it.source) }),
            whyChip(it),
            ...(it.tasks || []).slice(0, 2).map((id) => el("span", { class: "chip task-chip", text: id })),
            !it.is_group && it.source !== "telegram" && where && el("span", { class: "chip", dir: "auto", text: where }),
            it.is_group && faces(it.people, 3),
            it.updating && el("span", { class: "chip updating-chip", title: "New messages; the summary updates when the chat goes quiet" }, el("span", { class: "sum-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")), "Updating"),
            it.muted && el("span", { class: "chip", title: "Muted", text: "Muted" }),
            it.nothing && el("span", { class: "chip nothing-chip", text: T("Nothing needed") }),
            it.status === "done" && el("span", { class: "chip", text: "Done" }),
            !it.read && p !== "low" && el("span", { class: "sr-only", text: "Unread" }))));
      ul.append(el("li", {}, btn));
    }
    if (S.listMotion === "enter" && !calm()) { [...ul.querySelectorAll(".row")].forEach((r, i) => { r.style.setProperty("--i", Math.min(i, 12)); r.classList.add("enter"); }); S.listMotion = "flip"; }
    else flip(ul, "id", before, freshId);
    if (focusedId) $(`#list .row[data-id="${focusedId}"]`)?.focus();
    ul.scrollLeft = 0; // never shifted sideways
  }
  function rowKeys(e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = $$("#list .row"); const i = rows.indexOf(e.currentTarget);
    const next = rows[i + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { next.focus(); select(+next.dataset.id, { keepFocus: true }); }
  }
  const VIEW_NAMES = { open: "Open", urgent: "Urgent", direct: "Direct", comments: "Open comments", people: "People", done: "Done", all: "All messages" };
  function showViewName() { $("#crumb-view").textContent = VIEW_NAMES[S.view]; $("#list-title").textContent = VIEW_NAMES[S.view]; }
  $$(".tabs .tab").forEach((t) => t.addEventListener("click", () => {
    S.view = t.dataset.view; showViewName();
    $$(".tabs .tab").forEach((x) => x.setAttribute("aria-pressed", String(x === t)));
    moveTabInd();
    S.items = []; S.person = null;
    if (S.view === "people" || S.detailKind === "person") { S.selected = null; S.detail = null; S.detailKind = null; showDetailEmpty(); }
    loadList();
  }));
  function showDetailEmpty() {
    $("#composer").hidden = true;
    $("#detail").replaceChildren(el("div", { class: "empty" }, el("div", {}, el("strong", { text: S.view === "people" ? "Pick a person" : "Pick a conversation" }),
      S.view === "people" ? "See everything they asked you for, and what’s still pending." : "Its summary and messages show up here.")));
  }

  // ── People: what each person asked you for ──
  async function loadPeople({ quiet } = {}) {
    if (!quiet) { S.loading = true; S.people = []; renderPeople(); }
    try { const d = await api("/api/people"); S.people = d.people; S.counts = d.counts; } catch { if (!quiet) toast("Couldn’t load people. Try again."); }
    S.loading = false; renderPeople(); renderCounts();
    if (S.person) loadPerson(S.person, { keep: true });
  }
  function renderPeople() {
    const ul = $("#list");
    const before = S.listMotion === "flip" ? rowTops(ul, "person") : null;
    ul.replaceChildren();
    const q = S.q.toLowerCase();
    const list = (S.people || []).filter((p) => !q || p.name.toLowerCase().includes(q));
    $("#list-sub").textContent = list.length ? T(list.length === 1 ? "{n} person" : "{n} people", { n: list.length }) : "";
    if (S.loading && !list.length) { for (let i = 0; i < 5; i++) ul.append(el("li", { class: "skeleton", "aria-hidden": "true" })); return; }
    if (!list.length) { ul.append(el("li", { class: "empty" }, el("div", {}, el("strong", { text: q ? "No one matches" : "No people yet" }), q ? T("Nobody called “{q}”.", { q: S.q }) : "Everyone who writes to you shows up here."))); return; }
    for (const p of list) {
      const btn = el("button", { class: "row person-row", type: "button", "aria-current": String(S.person === p.name), dataset: { person: p.name },
        onclick: () => loadPerson(p.name), onkeydown: (e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return; e.preventDefault();
          const rows = $$("#list .row"), next = rows[rows.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
          if (next) { next.focus(); loadPerson(next.dataset.person); }
        } },
        el("span", { class: "p-avatar", "aria-hidden": "true", text: initial(p.name) }),
        el("span", {},
          el("span", { class: "row-top" }, el("span", { class: "row-sender", dir: "auto", text: p.name }), p.last ? el("time", { class: "row-time", text: ago(p.last) }) : null),
          el("span", { class: "row-meta" }, p.open ? el("span", { class: "chip pending-chip", text: T("{n} pending", { n: p.open }) }) : el("span", { class: "chip good-chip", text: "All clear" }),
            p.done ? el("span", { class: "chip", text: T("{n} done", { n: p.done }) }) : null)));
      ul.append(el("li", {}, btn));
    }
    if (S.listMotion === "enter" && !calm()) { [...ul.querySelectorAll(".row")].forEach((r, i) => { r.style.setProperty("--i", Math.min(i, 12)); r.classList.add("enter"); }); S.listMotion = "flip"; }
    else flip(ul, "person", before);
  }
  async function loadPerson(name, { keep } = {}) {
    S.person = name; S.detailKind = "person"; S.selected = null;
    $$("#list .row").forEach((r) => r.setAttribute("aria-current", String(r.dataset.person === name)));
    $("#app").dataset.view = "detail"; $("#composer").hidden = true;
    let d; try { d = await api(`/api/people/${encodeURIComponent(name)}`); } catch { return; }
    if (S.person !== name) return;
    renderPerson(d, keep);
  }
  function goodToGoText(d) {
    const first = d.name.split(/\s+/)[0];
    const done = d.done.filter((r) => Date.now() / 1000 - r.done_at < 7 * 86400).slice(0, 8);
    return `Hi ${first}, ${done.length ? "all done:\n" + done.map((r) => `- ${r.text}`).join("\n") + "\n" : "everything you asked for is done. "}You’re good to go 👍`;
  }
  function renderPerson(d, keep) {
    const reqRow = (r, open) => el("li", { class: "req" + (open ? "" : " done") },
      el("button", { type: "button", class: "req-check", role: "checkbox", "aria-checked": String(!open), "aria-label": open ? T("Mark done: {t}", { t: r.text }) : T("Mark not done: {t}", { t: r.text }),
        onclick: async (e) => {
          const li = e.currentTarget.closest(".req");
          if (open && !calm()) { li.classList.add("completing"); await new Promise((r2) => setTimeout(r2, 320)); }
          try { const nd = await api(`/api/requests/${r.id}`, { method: "POST", body: { status: open ? "done" : "open" } }); renderPerson(nd, true); loadPeople({ quiet: true }); }
          catch { li.classList.remove("completing"); toast("That didn’t work. Try again."); } } },
        open ? "" : icon("i-check")),
      el("div", { class: "req-body" },
        el("p", { class: "req-text", dir: "auto", text: r.text }),
        el("p", { class: "req-meta" }, `${r.where ? r.where + " · " : ""}${ago(open ? r.created : r.done_at)}`,
          r.item_id ? el("button", { type: "button", class: "link", onclick: () => select(r.item_id) }, "Open chat") : null)));
    const parts = [el("div", { class: "d-head" },
      el("div", { class: "d-title" },
        el("button", { class: "btn btn-ghost btn-s back", type: "button", onclick: goBack }, icon("i-back"), "Back to people"),
        el("div", { class: "person-head" }, el("span", { class: "p-avatar big", "aria-hidden": "true", text: initial(d.name) }),
          el("div", {}, el("h2", { tabindex: "-1", dir: "auto", title: d.name, text: d.name }),
            el("p", { class: "d-meta-text", text: d.open.length ? T(d.open.length === 1 ? "{n} thing waiting on you" : "{n} things waiting on you", { n: d.open.length }) : "Nothing pending" })))))];
    if (d.open.length && S.goodShown === d.name) S.goodShown = null;
    if (d.open.length) parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: T("What {name} asked for", { name: d.name.split(/\s+/)[0] }) }), el("ul", { class: "reqs" }, d.open.map((r) => reqRow(r, true)))));
    else {
      const aiOn = S.me?.ai?.provider === "claude";
      // celebrate only when it turns good (not on every live refresh)
      const celebrate = S.goodShown !== d.name; S.goodShown = d.name;
      parts.push(el("div", { class: "card good-card" + (celebrate ? " celebrate" : "") },
        el("div", { class: "good-mark", "aria-hidden": "true" }, icon("i-check")),
        el("div", {}, el("p", { class: "good-title", text: T("You’re good to go with {name}", { name: d.name.split(/\s+/)[0] }) }),
          el("p", { class: "good-sub", text: aiOn ? T("Nothing {name} asked for is pending.", { name: d.name.split(/\s+/)[0] }) : "Nothing found — connect Claude so jdot can pick out what people ask you for." }),
          el("button", { type: "button", class: "btn btn-s btn-primary", onclick: async () => {
            try { await navigator.clipboard.writeText(goodToGoText(d)); toast("Copied. Paste it in your chat with " + d.name.split(/\s+/)[0] + "."); } catch { toast("Couldn’t copy. Try again."); }
          } }, "Copy “you’re good to go” message"))));
    }
    if (!d.open.length && d.waiting.length && S.me?.ai?.provider !== "claude") parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: "Open messages" }),
      el("ul", { class: "reqs" }, d.waiting.map((w) => el("li", { class: "req" }, el("div", { class: "req-body" }, el("p", { class: "req-text", dir: "auto", text: w.text }),
        el("p", { class: "req-meta" }, `${w.where} · ${ago(w.created)}`, el("button", { type: "button", class: "link", onclick: () => select(w.id) }, "Open chat"))))))));
    if (d.done.length) parts.push(el("details", { class: "card done-card" }, el("summary", { class: "card-label", text: T("Done in the last 2 weeks ({n})", { n: d.done.length }) }), el("ul", { class: "reqs" }, d.done.map((r) => reqRow(r, false)))));
    $("#detail").replaceChildren(...parts);
    if (!keep) { $("#detail-scroll").scrollTop = 0; enter($("#detail"), "enter", true); if (isNarrow()) $("#detail h2")?.focus(); }
  }
  let qTimer;
  $("#q").addEventListener("input", (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = e.target.value.trim(); S.view === "people" ? renderPeople() : loadList(); }, 250); });

  // ── detail ──
  async function select(id, { keepFocus } = {}) {
    saveDraft();
    S.selected = id; S.detailKind = "conv";
    $$("#list .row").forEach((r) => r.setAttribute("aria-current", String(+r.dataset.id === id)));
    $("#app").dataset.view = "detail";
    try { S.detail = await api(`/api/items/${id}`); }
    catch {
      $("#detail").replaceChildren(el("div", { class: "empty" }, el("div", {}, el("strong", { text: "Couldn’t open this message" }), "It may have been removed. Pick another one.")));
      $("#composer").hidden = true;
      return;
    }
    const row = $(`#list .row[data-id="${id}"]`);
    if (row && row.classList.contains("unread")) { row.classList.remove("unread"); loadList({ quiet: true }); }
    const it = S.items.find((x) => x.id === id); if (it) it.read = 1;
    renderDetail(); setupComposer(); enter($("#detail"), "enter", true);
    $("#detail-scroll").scrollTop = 0;
    if (!keepFocus && isNarrow()) $("#detail h2")?.focus();
  }

  function renderDetail() {
    const d = S.detail; if (!d) return;
    const head = el("div", { class: "d-head" },
      el("div", { class: "d-title" },
        el("button", { class: "btn btn-ghost btn-s back", type: "button", onclick: goBack }, icon("i-back"), "Back to list"),
        el("h2", { tabindex: "-1", dir: "auto", title: convTitle(d), text: convTitle(d) }),
        el("div", { class: "d-meta" },
          prioChip(d.priority),
          el("span", { class: "chip src", dataset: { s: d.source }, text: srcLabel(d.source) }),
          d.is_group && el("span", { class: "chip team-chip", text: "Group" }),
          !d.is_group && d.source !== "telegram" && d.place && el("span", { class: "chip", dir: "auto", text: d.place }),
          d.category && el("span", { class: "chip", text: d.category }),
          d.muted && el("span", { class: "chip", text: "Muted" }),
          d.nothing && el("span", { class: "chip nothing-chip", title: T("Claude found nothing you need to do or answer here, so it isn’t in Open"), text: T("Nothing needed") }),
          el("time", { datetime: new Date(d.created * 1000).toISOString(), title: fmtDate.format(new Date(d.created * 1000)), text: spanText(d) }))),
      el("div", { class: "d-actions" },
        d.url && /^https?:\/\//.test(d.url) && el("a", { class: "btn btn-s", href: d.url, target: "_blank", rel: "noopener" }, icon("i-ext"), OPEN_IN[d.source] || "Open original"),
        el("button", { class: "btn btn-s", type: "button", "aria-pressed": String(!!d.muted), title: d.muted ? "Notifications from this chat are off" : "Stop notifications from this chat",
          onclick: async () => { try { S.detail = await api(`/api/items/${d.id}/mute`, { method: "POST", body: { on: !d.muted } }); renderDetail(); loadList({ quiet: true }); toast(S.detail.muted ? "Muted. You won’t get notifications from this chat." : "Unmuted."); } catch {} } },
          icon("i-mute"), d.muted ? "Unmute" : "Mute"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => setItemStatus(d.status === "open" ? "done" : "open") }, icon("i-check"), d.status === "open" ? "Done" : "Reopen")));

    const parts = [head, summaryCard(d), d.shot && shotCard(d), askedCard(d), reminderCard(d)];
    if (d.notes?.length) parts.push(el("div", { class: "card" }, el("p", { class: "card-label", text: "Your notes" }),
      el("ol", { class: "timeline" }, d.notes.map((n) => el("li", { class: "tl note" },
        el("div", {}, el("div", { class: "tl-text" }, el("time", { text: ago(n.created), title: fmtDate.format(new Date(n.created * 1000)) })),
          el("div", { class: "tl-bubble", dir: "auto", text: n.text })))))));
    // the messages themselves only when there's no summary to read instead (Claude not connected or it failed)
    if (!d.summary) parts.push(threadCard(d));
    $("#detail").replaceChildren(...parts.filter(Boolean));
  }
  // the summary is the conversation: what it's about, the outcome, the points that matter, who took part
  function summaryCard(d) {
    if (!d.summary) {
      const on = S.me?.ai?.provider && S.me.ai.provider !== "off";
      return el("section", { class: "card sum-card empty-sum" }, el("p", { class: "card-label" }, icon("i-spark"), "Summary"),
        el("p", { class: "ai-pending" }, on ? "Claude couldn’t summarize this chat, so the messages are below." : "Connect Claude and every chat is summarized here, so you don’t have to read the messages. ",
          !on && el("button", { type: "button", class: "link", onclick: openSettings }, "Connect Claude")));
    }
    const why = !d.is_group ? (d.source === "figma" ? "Comment for you" : "Direct chat") : d.for_me ? (d.why_ai ? el("span", { dir: sumDir(d.why), text: d.why }) : d.why || "For you") : "Not aimed at you";
    return el("section", { class: "card sum-card" + (d.updating ? " is-updating" : ""), "aria-label": "Summary" },
      el("div", { class: "sum-top" },
        el("p", { class: "card-label" }, icon("i-spark"), "Summary"),
        el("span", { class: "chip why-chip" + (d.is_group && !d.for_me ? " not-me" : "") }, icon(d.is_group ? "i-at" : "i-user"), why)),
      el("h3", { class: "sum-headline", dir: sumDir(d.headline || d.summary) }, withTasks(d.headline || d.summary, d.tasks)),
      d.headline && el("p", { class: "sum-text", dir: sumDir(d.summary) }, withTasks(d.summary, d.tasks)),
      d.points?.length > 0 && el("ul", { class: "sum-points" }, d.points.map((x) => el("li", { dir: sumDir(x) }, withTasks(x, d.tasks)))),
      d.tasks?.length > 0 && el("div", { class: "sum-tasks" }, d.tasks.map((id) => el("a", { class: "task-chip", href: planeUrl(id), target: "_blank", rel: "noopener", title: T("Open {id} in Plane", { id }) }, icon("i-ext"), id))),
      d.updating && el("p", { class: "sum-updating", role: "status" }, el("span", { class: "sum-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")), "New messages. The summary updates once the chat is quiet."),
      el("div", { class: "sum-foot" }, faces(d.people, 5),
        el("span", { text: `${d.people.length > 1 ? T("{n} people", { n: d.people.length }) + " · " : ""}${T(d.total === 1 ? "{n} message" : "{n} messages", { n: d.total })} · ${spanText(d)}` })));
  }
  // Figma: the design around the comment, with its pin, and what Claude reads it as
  function shotCard(d) {
    const sh = d.shot, img = el("img", { src: `/api/items/${sh.id}/shot`, alt: d.target ? T("Design around the comment: {t}", { t: d.target }) : T("Design around the comment"), width: sh.w, height: sh.h, loading: "lazy" });
    const pin = sh.pin && el("span", { class: "shot-pin", "aria-hidden": "true" });
    if (pin) { pin.style.left = `${(sh.pin.x / sh.w) * 100}%`; pin.style.top = `${(sh.pin.y / sh.h) * 100}%`; } // CSSOM: the page's CSP blocks style attributes
    const frame = el("div", { class: "shot-frame" }, img, pin);
    return el("section", { class: "card shot-card", "aria-label": "Where the comment points" },
      el("p", { class: "card-label" }, icon("i-pin"), "Where it points"),
      d.url && /^https?:\/\//.test(d.url) ? el("a", { class: "shot-link", href: d.url, target: "_blank", rel: "noopener", title: "Open in Figma" }, frame) : frame,
      d.target && el("p", { class: "shot-target", dir: sumDir(d.target) }, withTasks(d.target, d.tasks)));
  }
  // what people asked of you in this chat (also on the People page)
  function askedCard(d) {
    const reqs = d.requests || [];
    if (!reqs.length) return null;
    return el("section", { class: "card" }, el("p", { class: "card-label", text: "Asked of you" }),
      el("ul", { class: "reqs" }, reqs.map((r) => el("li", { class: "req" },
        el("button", { type: "button", class: "req-check", role: "checkbox", "aria-checked": "false", "aria-label": T("Mark done: {t}", { t: r.text }),
          onclick: async (e) => {
            const li = e.currentTarget.closest(".req");
            if (!calm()) { li.classList.add("completing"); await new Promise((r2) => setTimeout(r2, 320)); }
            try { await api(`/api/requests/${r.id}`, { method: "POST", body: { status: "done" } }); refreshDetail(); }
            catch { li.classList.remove("completing"); toast("That didn’t work. Try again."); } } }),
        el("div", { class: "req-body" }, el("p", { class: "req-text", dir: "auto", text: r.text }), el("p", { class: "req-meta", text: `${r.person} · ${ago(r.created)}` }))))));
  }
  // only used when there's no summary
  function threadCard(d) {
    const msgs = (d.messages || []).slice(-30);
    let lastSender = "";
    return el("div", { class: "card" },
      el("p", { class: "card-label", text: T("Messages ({n})", { n: d.total }) }),
      el("ol", { class: "thread" }, msgs.map((m) => {
        const same = m.sender === lastSender; lastSender = m.sender;
        return el("li", { class: "msg" + (same ? " same" : "") + (m.status === "done" ? " done" : "") },
          !same && el("div", { class: "msg-head" }, el("strong", { dir: "auto", text: m.sender }),
            el("time", { datetime: new Date(m.created * 1000).toISOString(), title: fmtDate.format(new Date(m.created * 1000)), text: ago(m.created) })),
          m.subject && el("p", { class: "msg-subject", dir: "auto", text: m.subject }),
          el("p", { class: "msg-body", dir: "auto", text: m.body }));
      })));
  }
  function goBack() { saveDraft(); $("#app").dataset.view = "list"; ($(`#list .row[data-id="${S.selected}"]`) || (S.person && $$("#list .row").find((r) => r.dataset.person === S.person)))?.focus(); }
  async function setItemStatus(status, silent, id = S.selected) {
    try {
      const d = await api(`/api/items/${id}/status`, { method: "POST", body: { status } });
      if (S.selected === id) { S.detail = d; renderDetail(); }
      loadList({ quiet: true });
      if (!silent && status === "done") toast("Conversation marked done and moved out of Open.", { label: "Undo", run: () => setItemStatus("open", true, id) });
    } catch { toast("Couldn’t change the status. Try again."); }
  }

  // ── private notes ──
  function setupComposer() { $("#composer").hidden = false; $("#c-text").value = S.drafts.get(S.detail.id) || ""; $("#c-error").hidden = true; syncComposer(); }
  // the note box stays one line until you click into it or it has text, so the message keeps the room
  const syncComposer = () => $("#composer").classList.toggle("has-text", !!$("#c-text").value.trim());
  $("#c-text").addEventListener("input", syncComposer);
  function saveDraft() { if (S.detail && !$("#composer").hidden) S.drafts.set(S.detail.id, $("#c-text").value); }
  $("#c-text").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $("#composer").requestSubmit(); } });
  $("#composer").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (S.sending) return;
    const text = $("#c-text").value.trim(), err = $("#c-error");
    if (!text) { err.hidden = false; err.textContent = "The note is empty."; $("#c-text").focus(); return; }
    const id = S.detail.id;
    S.sending = true; err.hidden = true; $("#c-send").disabled = true;
    try {
      const d = await api(`/api/items/${id}/note`, { method: "POST", body: { text } });
      S.drafts.delete(id);
      if (S.selected === id) { S.detail = d; renderDetail(); $("#c-text").value = ""; syncComposer(); }
      toast("Note added.");
    } catch { err.hidden = false; err.textContent = "Couldn’t save the note. Your text is kept — try again."; }
    finally { S.sending = false; $("#c-send").disabled = false; }
  });

  // ── live stream from the app + Tempo status ──
  let es = null;
  const STATE_TEXT = { live: "Live", connecting: "Syncing…", offline: "Tempo offline", signed_out: "Signed out" };
  function setStatus(st) {
    if (!st) return;
    if (S.me) S.me.status = st;
    const c = $("#conn"), state = st.tempo === "live" ? "live" : st.tempo === "offline" ? "off" : "connecting";
    c.dataset.state = state;
    $(".conn-text", c).textContent = STATE_TEXT[st.tempo] || "Connecting…";
    c.title = st.tempo === "offline" ? T("Can’t reach Tempo: {e}. Click to try now.", { e: st.error || T("no connection") }) : st.last_sync ? T("Last synced {t}. Click to sync now.", { t: ago(st.last_sync) }) : T("Click to sync now.");
    const b = $("#banner");
    if (st.tempo === "offline") { b.hidden = false; b.className = "banner error"; b.textContent = "Can’t reach Tempo right now. jdot keeps trying; anything that arrives meanwhile will show up once it’s back."; }
    else if (st.ai === "claude_auth") { b.hidden = false; b.className = "banner"; b.replaceChildren("Claude isn’t signed in on this computer any more, so new messages aren’t summarized. ", el("button", { type: "button", class: "link", onclick: () => { openSettings(); claudeSetup(); } }, "Sign in to Claude again")); }
    else if (st.ai === "claude_limit") { b.hidden = false; b.className = "banner"; b.textContent = "You’ve reached your Claude usage limit for now, so new messages aren’t summarized. Messages and notifications still arrive."; }
    else b.hidden = true;
    if ($("#accounts").open) renderSettings();
  }
  $("#conn").addEventListener("click", async () => { try { await api("/api/retry", { method: "POST" }); toast("Syncing with Tempo…"); } catch {} });

  function startStream() {
    if (es) return;
    es = new EventSource("/api/stream");
    es.addEventListener("hello", (e) => { const me = JSON.parse(e.data); if (S.me && S.me.signedIn && me.signedIn) { loadList({ quiet: true }); if (S.selected) refreshDetail(); } setStatus(me.status); });
    es.addEventListener("status", (e) => { setStatus(JSON.parse(e.data)); if (!askBox.hidden) loadAsk(); });
    es.addEventListener("ask", (e) => { S.ask.busy = JSON.parse(e.data).busy; if (!askBox.hidden && !S.ask.busy) loadAsk(); });
    es.addEventListener("claude", (e) => { if (S.me) S.me.claude = JSON.parse(e.data); if (dlg.open) renderClaude(); onbClaude(); });
    es.addEventListener("update", (e) => { const u = JSON.parse(e.data); if (S.me) S.me.update = u; renderUpdate(u); });
    es.addEventListener("auth", (e) => { const a = JSON.parse(e.data); if (a.signedIn !== !!S.me?.signedIn) boot(); });
    es.addEventListener("item", (e) => onItemEvent(JSON.parse(e.data)));
    es.addEventListener("triaged", (e) => { const d = JSON.parse(e.data); onItemEvent(d); if (d.notify) maybeNotify(d); });
    es.addEventListener("escalate", (e) => { const d = JSON.parse(e.data); onItemEvent(d); maybeNotify(d, true); });
    es.addEventListener("people", () => { if (S.view === "people") loadPeople({ quiet: true }); else loadList({ quiet: true }); });
    es.addEventListener("names", () => { if (dlg.open) renderNames(); if (!onbBox.hidden && onb.step === "names") api("/api/names").then((d) => { onb.names = d.names; renderOnb(); }).catch(() => {}); });
    es.addEventListener("reminders", () => { loadReminders(); if (S.selected) refreshDetail(); });
    es.addEventListener("reminder", (e) => { const r = JSON.parse(e.data); showAlarm(r); loadReminders(); });
    es.addEventListener("reminder_closed", (e) => { closeAlarm(JSON.parse(e.data).id); loadReminders(); });
  }
  let listTimer;
  function onItemEvent(d) {
    if (!S.me?.signedIn) return;
    clearTimeout(listTimer);
    listTimer = setTimeout(async () => { await loadList({ quiet: true }); if (d.new && S.view !== "people") renderList(d.id); }, 150);
    if (d.id === S.selected && S.detailKind !== "person") refreshDetail();
  }
  async function refreshDetail() { try { const d = await api(`/api/items/${S.selected}`); if (d.id === S.selected) { S.detail = d; renderDetail(); } } catch {} }

  function maybeNotify(d, escalation) {
    // an escalation is the AI finding a conversation urgent after its first notification already went out
    const tag = (escalation ? "u" : "") + d.id;
    if (S.notified.has(tag)) return; S.notified.add(tag);
    const p = d.priority, mode = S.prefs.notify;
    if (mode === "off" || p === "low" || (mode === "urgent" && p !== "high")) return;
    const urgent = p === "high";
    if (document.hasFocus() && !desk?.isHidden?.()) {
      if (urgent) toast(`${T("Urgent")}: ${d.is_group && d.place ? d.place : d.sender}${d.headline ? ` · ${d.headline}` : ""}`, { label: T("Open it"), run: () => select(d.id) });
      if (urgent && S.prefs.sound) beep();
      return;
    }
    // a group chat by its name, a direct chat by the person; the summary is the message
    const who = d.is_group && d.place ? d.place : d.sender;
    const title = `${urgent ? T("Urgent") + " — " : ""}${who}${d.headline ? `: ${d.headline}` : ""}`;
    const body = d.summary || "";
    if (desk?.notify) desk.notify({ id: d.id, title, body, urgent, silent: !(urgent && S.prefs.sound) });
    else if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body, tag: "td-" + d.id, silent: !(urgent && S.prefs.sound) });
      n.onclick = () => { window.focus(); select(d.id); n.close(); };
    }
  }
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [880, 660].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        const t = ctx.currentTime + i * 0.16; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        o.start(t); o.stop(t + 0.15);
      });
    } catch {}
  }
  desk?.onOpenItem?.((id) => select(+id));

  // ── menu ──
  const meBtn = $("#me-btn"), menu = $("#me-menu");
  function toggleMenu(open) { menu.hidden = !open; meBtn.setAttribute("aria-expanded", String(open)); if (open) $('input[name="notify"]:checked', menu)?.focus(); }
  meBtn.addEventListener("click", () => { toggleMenu(menu.hidden); if (!menu.hidden) toggleRem(false); });
  document.addEventListener("click", (e) => { if (!menu.hidden && !e.target.closest(".menu-wrap")) toggleMenu(false); });
  $$('input[name="notify"]').forEach((r) => r.addEventListener("change", () => { S.prefs.notify = r.value; savePrefs(); }));
  $("#sound").addEventListener("change", (e) => { S.prefs.sound = e.target.checked; savePrefs(); });
  $("#ring").addEventListener("change", (e) => { S.prefs.ring = e.target.checked; savePrefs(); });
  $("#test-notify").addEventListener("click", () => {
    toggleMenu(false);
    const msg = { id: 0, title: "Urgent — Test · jdot", body: "Notifications are working.", urgent: true, silent: !S.prefs.sound };
    if (desk?.notify) desk.notify(msg); else toast("Notifications only work in the desktop app.");
  });
  $("#menu-settings").addEventListener("click", () => { toggleMenu(false); openSettings(); });
  async function signOut() {
    if (!confirmSignOut()) return;
    try { await api("/api/auth/signout", { method: "POST" }); } catch {}
    $("#accounts").open && $("#accounts").close();
    S.me = { ...S.me, signedIn: false };
    showLogin();
  }
  // in-page confirmation (native confirm() would block the app); second click within 4 s signs out
  let soArmed = 0;
  function confirmSignOut() {
    if (Date.now() - soArmed < 4000) { soArmed = 0; return true; }
    soArmed = Date.now();
    toast("After you sign out, your messages and reminders stay on this computer for one day, then they’re deleted. Click Sign out again to confirm.");
    return false;
  }
  $("#logout").addEventListener("click", () => { toggleMenu(false); signOut(); });

  // ── reminders ──
  const timeFmt = new Intl.DateTimeFormat(LOC, { hour: "2-digit", minute: "2-digit" });
  const dayFmt = new Intl.DateTimeFormat(LOC, { weekday: "short", day: "numeric", month: "short" });
  function when(ts) {
    const d = new Date(ts * 1000), now = new Date();
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((day - today) / 86400000);
    const dayLabel = diff === 0 ? T("Today") : diff === 1 ? T("Tomorrow") : diff === -1 ? T("Yesterday") : dayFmt.format(d);
    return `${dayLabel} ${timeFmt.format(d)}`;
  }
  function remWhen(r) {
    if (r.status === "fired") return T("Ringing — {t}", { t: when(r.due) });
    if (r.fire_at > r.due + 30) return T("Snoozed — rings {t} (was due {d})", { t: when(r.fire_at), d: timeFmt.format(new Date(r.due * 1000)) });
    if (r.fire_at < r.due - 30) return `${when(r.due)} · ${T("rings {n} min before", { n: Math.round((r.due - r.fire_at) / 60) })}`;
    return when(r.due);
  }
  const until = (ts) => { const m = Math.round((ts * 1000 - Date.now()) / 60000); return m <= 0 ? T("now") : m < 60 ? T("in {n} min", { n: m }) : ago(ts); };
  S.reminders = [];
  async function loadReminders() {
    try { S.reminders = (await api("/api/reminders")).reminders; } catch { return; }
    const n = S.reminders.length;
    setCount($("#rem-count"), n);
    $("#rem-btn").setAttribute("aria-label", n ? T("Reminders, {n} upcoming", { n }) : T("Reminders"));
    if (!remTray.hidden) renderReminderList();
  }
  function renderReminderList() {
    const ul = $("#rem-list");
    if (!S.reminders.length) { ul.replaceChildren(el("li", { class: "rem-empty", text: S.me?.ai?.provider && S.me.ai.provider !== "off" ? "No upcoming reminders. When a message mentions a time — “I’ll call you in an hour”, “send it by tonight” — jdot sets one automatically." : "No upcoming reminders. Use “Remind me” on any message. With AI turned on, jdot also sets them automatically from times people mention." })); return; }
    ul.replaceChildren(...S.reminders.map((r) => el("li", { class: "rem", dataset: { status: r.status } },
      el("span", { class: "rem-title", dir: "auto", text: r.team ? T(r.title) : r.title }),
      el("span", { class: "rem-actions" },
        r.item_id && el("button", { class: "btn btn-ghost btn-s", type: "button", onclick: () => { toggleRem(false); select(r.item_id); } }, "Open it"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => reminderAction(r.id, "cancel") }, "Cancel")),
      el("span", { class: "rem-when", text: `${remWhen(r)}${r.sender ? " · " + r.sender : ""}` }))));
  }
  // upcoming reminders: a tray under the bell in the top bar
  const remTray = $("#rem-tray"), remBtn = $("#rem-btn");
  function toggleRem(open) {
    remTray.hidden = !open; remBtn.setAttribute("aria-expanded", String(open));
    if (open) { toggleMenu(false); renderReminderList(); loadReminders(); }
  }
  remBtn.addEventListener("click", () => toggleRem(remTray.hidden));
  document.addEventListener("click", (e) => { if (!remTray.hidden && !e.target.closest(".rem-wrap")) toggleRem(false); });
  async function reminderAction(id, action, body) {
    try { await api(`/api/reminders/${id}/${action}`, { method: "POST", body: body || {} }); }
    catch { toast("Couldn’t update the reminder. Try again."); return false; }
    await loadReminders(); if (S.selected) refreshDetail(); return true;
  }
  function reminderCard(d) {
    const rows = (d.reminders || []).map((r) => el("li", { class: "rem", dataset: { status: r.status } },
      el("span", { class: "rem-title", dir: "auto", text: r.team ? T(r.title) : r.title }),
      el("span", { class: "rem-actions" }, el("button", { class: "btn btn-s", type: "button", onclick: () => reminderAction(r.id, "cancel") }, "Cancel")),
      el("span", { class: "rem-when", text: remWhen(r) })));
    const at = (h, m, addDays = 0) => { const t = new Date(); t.setDate(t.getDate() + addDays); t.setHours(h, m, 0, 0); return t.getTime() / 1000; };
    const add = async (due) => {
      try { const r = await api(`/api/items/${d.id}/reminders`, { method: "POST", body: { due } }); if (S.selected === d.id) { S.detail = r.item; renderDetail(); } loadReminders(); toast(T("Reminder set for {t}.", { t: when(due) })); }
      catch { toast("That time doesn’t work. Pick a time in the future."); }
    };
    const tonight = at(21, 0), dtInput = el("input", { class: "input", type: "datetime-local", "aria-label": "Custom reminder time" });
    return el("div", { class: "card" },
      el("p", { class: "card-label" }, icon("i-bell"), "Reminders"),
      rows.length ? el("ul", { class: "rem-list" }, rows) : el("p", { class: "rem-empty", text: "No reminder for this conversation." }),
      el("div", { class: "remind-me", role: "group", "aria-label": "Remind me" },
        el("span", { class: "c-hint", text: "Remind me:" }),
        el("button", { class: "btn btn-s", type: "button", onclick: () => add(Date.now() / 1000 + 3600) }, "In 1 hour"),
        tonight > Date.now() / 1000 + 600 && el("button", { class: "btn btn-s", type: "button", onclick: () => add(tonight) }, "Tonight 21:00"),
        el("button", { class: "btn btn-s", type: "button", onclick: () => add(at(10, 0, 1)) }, "Tomorrow 10:00"),
        dtInput,
        el("button", { class: "btn btn-s", type: "button", onclick: () => { if (!dtInput.value) { dtInput.focus(); return; } add(new Date(dtInput.value).getTime() / 1000); } }, "Add")));
  }

  // alarm: rings until Dismiss / Snooze / Open
  const alarm = $("#alarm"); const alarmQueue = []; let ringTimer = null, ringStop = null, alarmCurrent = null;
  function ring() {
    stopRing();
    const play = () => { if (S.prefs.ring !== false) beep(); };
    play(); ringTimer = setInterval(play, 1400);
    ringStop = setTimeout(() => { clearInterval(ringTimer); ringTimer = setInterval(play, 6000); }, 60000);
  }
  function stopRing() { clearInterval(ringTimer); clearTimeout(ringStop); ringTimer = ringStop = null; }
  function showAlarm(r) {
    if (alarmCurrent?.id === r.id || alarmQueue.some((x) => x.id === r.id)) return;
    if (alarmCurrent) { alarmQueue.push(r); return; }
    alarmCurrent = r;
    $("#alarm-kicker").textContent = r.kind === "call" ? "Call" : r.kind === "deadline" ? "Deadline" : r.kind === "meeting" ? "Meeting" : "Reminder";
    $("#alarm-title").textContent = r.team ? T(r.title) : r.title;
    const late = r.due * 1000 < Date.now() - 60000;
    $("#alarm-when").textContent = late ? T("Was due {t}", { t: when(r.due) }) : `${when(r.due)} · ${until(r.due)}`;
    $("#alarm-body").textContent = r.summary ? `${r.sender ? T("{name}’s message", { name: r.sender }) : T("Message")}${r.item_created ? " " + T("at {t}", { t: timeFmt.format(new Date(r.item_created * 1000)) }) : ""}: ${r.summary}` : "";
    $("#alarm-open").hidden = !r.item_id;
    if (!alarm.open) alarm.showModal();
    $("#alarm-done").focus();
    ring();
    const body = late ? T("Was due {t}", { t: when(r.due) }) : `${when(r.due)} · ${until(r.due)}`;
    if (desk?.alarm) desk.alarm({ id: r.item_id || 0, title: T("Reminder: {t}", { t: r.team ? T(r.title) : r.title }), body });
  }
  function closeAlarm(id) {
    if (alarmCurrent && id !== undefined && alarmCurrent.id !== id) { const i = alarmQueue.findIndex((x) => x.id === id); if (i >= 0) alarmQueue.splice(i, 1); return; }
    if (!alarmCurrent) return;
    stopRing(); alarmCurrent = null;
    const next = alarmQueue.shift();
    if (next) showAlarm(next);
    else if (alarm.open) { alarm.close(); ($(`#list .row[data-id="${S.selected}"]`) || $("#list .row") || $("#q")).focus(); }
  }
  async function alarmAct(action) {
    const r = alarmCurrent; if (!r) return;
    stopRing();
    const ok = await reminderAction(r.id, action === "open" ? "dismiss" : action, action === "snooze" ? { minutes: 10 } : undefined);
    if (!ok) { ring(); return; }
    if (action === "snooze") toast("Snoozed for 10 minutes.");
    closeAlarm(r.id);
    if (action === "open" && r.item_id) select(r.item_id);
  }
  $("#alarm-done").addEventListener("click", () => alarmAct("dismiss"));
  $("#alarm-snooze").addEventListener("click", () => alarmAct("snooze"));
  $("#alarm-open").addEventListener("click", () => alarmAct("open"));
  alarm.addEventListener("cancel", (e) => { e.preventDefault(); alarmAct("snooze"); }); // Esc = snooze, never a silent dismiss

  // ── Tempo & AI settings ──
  const dlg = $("#accounts");
  const STATE_LONG = { live: "Connected", connecting: "Syncing…", offline: "Can’t reach Tempo — retrying", signed_out: "Signed out" };
  async function renderSettings({ fill } = {}) {
    try { S.me = await api("/api/me"); } catch { return; }
    const m = S.me, u = m.user || {};
    $("#acc-tempo-who").textContent = T("Signed in as {name}.", { name: `${u.name || T("you")}${u.email ? ` (${u.email})` : ""}` });
    $("#acc-tempo-state").textContent = STATE_LONG[m.status.tempo] + (m.status.tempo === "offline" && m.status.error ? ` · ${m.status.error}` : "");
    $("#acc-tempo-sync").textContent = m.status.last_sync ? `${ago(m.status.last_sync)} (${fmtDate.format(new Date(m.status.last_sync * 1000))})` : "Not yet";
    $("#acc-tempo-base").textContent = m.tempo.base.replace(/^https?:\/\//, "");
    $("#acc-version").textContent = T("Version {v}", { v: m.version });
    renderClaude();
    renderNotes(); renderLang();
  }
  // ── "Use my Claude subscription" ──
  function renderClaude() {
    const c = S.me?.claude; if (!c) { $("#ai-claude").hidden = true; return; }
    const using = S.me.ai.provider === "claude";
    const st = $("#cl-status"), go = $("#cl-go"), cancel = $("#cl-cancel"), chip = $("#cl-chip");
    const who = [c.email, c.plan && c.plan.charAt(0).toUpperCase() + c.plan.slice(1)].filter(Boolean).join(" · ");
    cancel.hidden = c.step !== "login"; go.disabled = false; st.className = "cl-status";
    if (c.step === "checking") { st.textContent = "Checking Claude Code on this computer…"; go.disabled = true; go.textContent = "Connecting…"; }
    else if (c.step === "installing") { st.textContent = "Installing Claude Code from Anthropic. This takes a minute or two…"; go.disabled = true; go.textContent = "Installing…"; }
    else if (c.step === "login") { st.textContent = "A Terminal window opened and your browser is showing Claude’s sign-in page. Sign in there, then come back. This updates by itself."; go.disabled = true; go.textContent = "Waiting for sign-in…"; }
    else if (c.step === "error") { st.className = "cl-status err"; st.textContent = c.error; go.textContent = "Try again"; }
    else if (using && c.loggedIn) { st.className = "cl-status ok"; st.textContent = T("✓ Connected to Claude{who}. New messages are summarized with your plan.", { who: who ? ` (${who})` : "" }); go.textContent = "Stop using Claude"; }
    else if (c.loggedIn) { st.textContent = T("Claude Code is signed in on this computer{who}.", { who: who ? ` (${who})` : "" }); go.textContent = "Use Claude"; }
    else if (using) { st.className = "cl-status err"; st.textContent = "Claude Code isn’t signed in, so messages aren’t summarized."; go.textContent = "Sign in to Claude"; }
    else { st.textContent = c.installed ? "Claude Code is installed but not signed in." : "Claude Code isn’t installed yet. jdot installs it for you."; go.textContent = "Connect Claude"; }
    chip.textContent = using && c.loggedIn ? "On" : "Recommended";
    go.classList.toggle("btn-primary", !(using && c.loggedIn)); // turning it off is the quiet action
  }
  async function claudeSetup() { try { await api("/api/claude/setup", { method: "POST" }); } catch { toast("Couldn’t start. Try again."); } }
  $("#cl-go").addEventListener("click", async () => {
    const c = S.me?.claude || {}, using = S.me?.ai?.provider === "claude";
    try {
      if (using && c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: "off" } }); toast("Claude is off for jdot."); renderSettings(); }
      else if (c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: "claude" } }); toast("Claude is on. New messages will be summarized."); renderSettings(); }
      else claudeSetup();
    } catch { toast("That didn’t work. Try again."); }
  });
  $("#cl-cancel").addEventListener("click", () => api("/api/claude/cancel", { method: "POST" }).catch(() => {}));

  function openSettings() { if (!dlg.open) dlg.showModal(); renderSettings({ fill: true }); api("/api/claude/status", { method: "POST" }).then((c) => { if (S.me) { S.me.claude = c; renderClaude(); } }).catch(() => {}); }
  $("#open-accounts").addEventListener("click", openSettings);
  $("#acc-sync").addEventListener("click", async () => { try { await api("/api/retry", { method: "POST" }); toast("Syncing with Tempo…"); } catch {} });
  $("#acc-signout").addEventListener("click", signOut);
  // ── Ask jdot ──
  const askBox = $("#ask"), askLog = $("#ask-log"), askQ = $("#ask-q");
  const SUGGEST = ["What do I need to do today?", "What is Amir waiting on from me?", "Remind me to send the loops to Ale at 9pm", "Ale is my lead — treat his messages as urgent"];
  S.ask = { chat: [], busy: false, ready: false };
  function toggleAsk(open) {
    askBox.hidden = !open;
    $("#ask-side").setAttribute("aria-expanded", String(open));
    $("#ask-side").setAttribute("aria-pressed", String(open));
    if (open) { loadAsk(true); askQ.focus(); }
  }
  async function loadAsk(opening) { try { const d = await api("/api/ask"); if (opening) S.ask.shown = d.chat.length; S.ask.chat = d.chat; S.ask.ready = d.ready; S.ask.busy = d.busy; renderAsk(); } catch {} }
  const PREF_TEXT = {
    notify: { all: "Notify me about every message", urgent: "Notify me only about urgent messages", off: "Turn notifications off" },
    sound: { true: "Turn the urgent sound on", false: "Turn the urgent sound off" },
    ring: { true: "Ring for reminders", false: "Don’t ring for reminders" },
    theme: { dark: "Switch to the dark theme", light: "Switch to the light theme" },
  };
  function actionText(a) {
    switch (a.type) {
      case "add_reminder": return [icon("i-bell"), T("Reminder: {t}", { t: a.title }), el("span", { class: "act-sub", text: when(a.due) })];
      case "cancel_reminder": return [icon("i-bell"), T("Cancel reminder: {t}", { t: a.title })];
      case "remember": return [icon("i-spark"), "Remember: ", el("span", { dir: "auto", text: `“${a.text}”` })];
      case "forget": return [icon("i-spark"), "Forget: ", el("span", { dir: "auto", text: `“${a.text}”` })];
      case "complete_request": return [icon("i-check"), T("Done: {t}", { t: a.text }), el("span", { class: "act-sub", text: T("asked by {name}", { name: a.person }) })];
      case "mark_done": return [icon("i-check"), T("Mark the conversation with {name} done", { name: a.label })];
      case "reopen": return [icon("i-check"), T("Reopen the conversation with {name}", { name: a.label })];
      case "mute": return [icon("i-mute"), a.on ? T("Mute {name} (no notifications)", { name: a.label }) : T("Unmute {name}", { name: a.label })];
      case "set_preference": return [icon("i-link"), a.key === "quiet_minutes" ? T(a.value === 1 ? "Summarise chats after {n} quiet minute" : "Summarise chats after {n} quiet minutes", { n: a.value }) : (PREF_TEXT[a.key] || {})[String(a.value)] || `${a.key}: ${a.value}`];
      default: return [a.type];
    }
  }
  // "[[c42]]" in an answer becomes a link to that conversation
  function richText(text, refs) {
    const out = [];
    String(text).split(/(\[\[c\d+\]\])/g).forEach((part) => {
      const m = part.match(/^\[\[c(\d+)\]\]$/);
      if (m) out.push(el("button", { type: "button", class: "conv-link", onclick: () => { select(+m[1]); if (isNarrow()) toggleAsk(false); } }, refs?.[m[1]] || "conversation"));
      else if (part) out.push(part);
    });
    return out;
  }
  // each line gets its own direction, so Persian and English lines in one answer both read right
  function lines(text, refs) {
    return String(text || "").split("\n").map((ln) => ln.trim() ? el("p", { class: "ln", dir: "auto" }, richText(ln, refs)) : el("p", { class: "ln gap", "aria-hidden": "true" }));
  }
  // text to paste somewhere else (a prompt for Claude, a message): its own block with a Copy button
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; }
    catch { const ta = el("textarea", { class: "sr-only" }, t); document.body.append(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok; }
  }
  function copyBlock(b) {
    const btn = el("button", { type: "button", class: "btn btn-s copy-btn", "aria-label": T("Copy {t}", { t: b.title || T("text") }) }, icon("i-copy"), el("span", { text: T("Copy") }));
    btn.addEventListener("click", async () => {
      const ok = await copyText(b.text);
      btn.classList.toggle("copied", ok); btn.lastChild.textContent = ok ? T("Copied") : T("Couldn’t copy. Try again.");
      clearTimeout(btn._t); btn._t = setTimeout(() => { btn.classList.remove("copied"); btn.lastChild.textContent = T("Copy"); }, 1800);
    });
    return el("figure", { class: "copy-block" },
      el("figcaption", {}, el("span", { class: "copy-title", dir: "auto", text: b.title || T("Text to copy") }), btn),
      el("pre", { class: "copy-text", dir: "auto", tabindex: "0", text: b.text }));
  }
  function renderAsk() {
    const log = askLog; log.replaceChildren();
    if (!S.ask.ready) {
      log.append(el("div", { class: "ask-empty" }, el("p", { text: "Ask jdot uses your own Claude subscription." }),
        el("button", { type: "button", class: "btn btn-primary btn-s", onclick: () => openSettings() }, "Connect Claude")));
    } else if (!S.ask.chat.length) {
      log.append(el("div", { class: "ask-empty" },
        el("p", { text: "Ask about your chats and tasks, set reminders, tell jdot what matters to you, or change how it works." }),
        el("div", { class: "ask-suggest" }, SUGGEST.map((q, i) => el("button", { type: "button", class: "chip-btn", dir: "auto", style: `--i:${i}`, onclick: () => { askQ.value = q; $("#ask-form").requestSubmit(); } }, q)))));
    }
    S.ask.chat.forEach((c, i) => {
      const isNew = i >= (S.ask.shown ?? 0) ? " new" : "";
      if (c.role === "user") return log.append(el("div", { class: "bubble me" + isNew }, lines(c.text)));
      if (c.role === "error") return log.append(el("div", { class: "bubble err" + isNew, role: "alert", text: c.text }));
      const acts = (c.actions || []).map((a, j) => el("div", { class: "act", dataset: { state: a.state }, style: `--i:${j}` },
        el("div", { class: "act-text" }, actionText(a)),
        a.state === "proposed"
          ? el("div", { class: "act-btns" },
              el("button", { type: "button", class: "btn btn-primary btn-s", onclick: () => applyAction(i, j) }, a.type === "add_reminder" ? "Add" : "Apply"),
              el("button", { type: "button", class: "btn btn-ghost btn-s", onclick: () => applyAction(i, j, true) }, "Skip"))
          : el("span", { class: "act-state" + (S.ask.just === `${i}:${j}` ? " just" : ""), text: a.state === "applied" ? "✓ Done" : "Skipped" })));
      const copies = (c.copy || []).map((b) => copyBlock(b));
      log.append(el("div", { class: "bubble bot" + isNew + (copies.length ? " has-copy" : "") }, c.text && el("div", { class: "bot-text" }, lines(c.text, c.refs)),
        copies.length > 0 && el("div", { class: "copies" }, copies), acts.length > 0 && el("div", { class: "acts" }, acts)));
    });
    S.ask.shown = S.ask.chat.length;
    if (S.ask.busy) log.append(el("div", { class: "bubble bot typing", "aria-label": "jdot is thinking" }, el("span"), el("span"), el("span")));
    $("#ask-send").disabled = S.ask.busy || !S.ask.ready; askQ.disabled = !S.ask.ready;
    log.scrollTop = log.scrollHeight;
  }
  $("#ask-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = askQ.value.trim();
    if (!q || S.ask.busy) return;
    askQ.value = ""; askQ.style.height = "";
    S.ask.chat.push({ role: "user", text: q }); S.ask.busy = true; renderAsk();
    try { const d = await api("/api/ask", { method: "POST", body: { question: q, prefs: S.prefs } }); S.ask.chat = d.chat; }
    catch (ex) { S.ask.chat.push({ role: "error", text: ex.message }); }
    S.ask.busy = false; renderAsk(); askQ.focus();
  });
  askQ.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#ask-form").requestSubmit(); } });
  askQ.addEventListener("input", () => { askQ.style.height = "auto"; askQ.style.height = Math.min(askQ.scrollHeight, 140) + "px"; });
  async function applyAction(i, j, skip) {
    try {
      const d = await api("/api/ask/apply", { method: "POST", body: { msg: i, action: j, skip: !!skip } });
      S.ask.chat = d.chat; S.ask.just = `${i}:${j}`; setTimeout(() => { S.ask.just = null; }, 600);
      if (d.client) { // a window preference: apply it here
        S.prefs[d.client.key] = d.client.value; savePrefs(); applyTheme();
        $$('input[name="notify"]').forEach((r) => (r.checked = r.value === S.prefs.notify));
        $("#sound").checked = !!S.prefs.sound; $("#ring").checked = S.prefs.ring !== false;
      }
      renderAsk(); loadReminders(); loadList({ quiet: true }); if (S.selected) refreshDetail();
    } catch (ex) { toast(ex.message); loadAsk(); }
  }
  $("#ask-side").addEventListener("click", () => toggleAsk(askBox.hidden));
  $("#ask-close").addEventListener("click", () => { toggleAsk(false); $("#ask-side").focus(); });
  $("#ask-clear").addEventListener("click", async () => { try { S.ask.chat = (await api("/api/ask/clear", { method: "POST" })).chat; renderAsk(); } catch {} });

  // ── notes the AI uses + quiet minutes (in Tempo & AI) ──
  async function renderNotes() {
    let notes = []; try { notes = (await api("/api/notes")).notes; } catch {}
    $("#notes-list").replaceChildren(...(notes.length ? notes.map((n) => el("li", {},
      el("span", { dir: "auto", text: n.text }),
      el("button", { type: "button", class: "btn btn-ghost btn-s", "aria-label": T("Remove note: {t}", { t: n.text }), onclick: async () => { await api(`/api/notes/${n.id}/delete`, { method: "POST" }).catch(() => {}); renderNotes(); } }, "Remove")))
      : [el("li", { class: "notes-empty", text: "No notes yet." })]));
    if (document.activeElement !== $("#quiet-min")) $("#quiet-min").value = S.me?.prefs?.quietMinutes || 5;
    renderNames();
  }
  $("#notes-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const t = $("#notes-text").value.trim(); if (!t) return $("#notes-text").focus();
    try { await api("/api/notes", { method: "POST", body: { text: t } }); $("#notes-text").value = ""; renderNotes(); } catch (ex) { toast(ex.message); }
  });
  // ── language: the app (menus, buttons) and the summaries are set separately ──
  function renderLang() {
    $$("[data-app-lang]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.appLang === LANG)));
    const sl = S.me?.prefs?.summaryLang || "en";
    $$("[data-sum-lang]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sumLang === sl)));
  }
  $$("[data-app-lang]").forEach((b) => b.addEventListener("click", async () => {
    const l = b.dataset.appLang; if (l === LANG) return;
    window.jdotSetLang?.(l);
    try { await api("/api/settings/prefs", { method: "POST", body: { appLang: l } }); } catch {}
    location.reload();
  }));
  $$("[data-sum-lang]").forEach((b) => b.addEventListener("click", async () => {
    try {
      S.me = await api("/api/settings/prefs", { method: "POST", body: { summaryLang: b.dataset.sumLang } }); renderLang();
      toast(T(b.dataset.sumLang === "fa" ? "Summaries are in Persian now. Today’s open chats are summarized again." : "Summaries are in English now. Today’s open chats are summarized again."));
    } catch { toast(T("Couldn’t save. Try again.")); }
  }));
  // names people call you: filled in by jdot, shown as chips you can remove; you can add more
  const NAME_SRC = { tempo: "From your Tempo account", claude: "Suggested by Claude from your name", chat: "Seen in your chats", you: "Added by you" };
  async function renderNames(list) {
    if (!list) { try { list = (await api("/api/names")).names; } catch { return; } }
    const ul = $("#name-chips");
    ul.replaceChildren(...(list.length ? list.map((n) => el("li", { class: "name-chip", title: NAME_SRC[n.source] || "" },
      el("span", { dir: "auto", text: n.name }),
      el("button", { type: "button", class: "name-x", "aria-label": T("Remove {t}", { t: n.name }), onclick: async () => {
        try { renderNames((await api("/api/names", { method: "POST", body: { remove: n.name } })).names); } catch { toast(T("Couldn’t save. Try again.")); } } }, "×")))
      : [el("li", { class: "name-empty", text: T("Filling in from your Tempo account…") })]));
  }
  $("#names-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = $("#names").value.trim(); if (!v) return;
    try { renderNames((await api("/api/names", { method: "POST", body: { add: v } })).names); $("#names").value = ""; }
    catch { toast(T("Couldn’t save. Try again.")); }
  });
  $("#quiet-min").addEventListener("change", async (e) => {
    try { S.me = await api("/api/settings/prefs", { method: "POST", body: { quietMinutes: Number(e.target.value) } }); toast(T(S.me.prefs.quietMinutes === 1 ? "Group chats are summarised after {n} quiet minute." : "Group chats are summarised after {n} quiet minutes.", { n: S.me.prefs.quietMinutes })); }
    catch (ex) { toast(ex.message); e.target.value = S.me?.prefs?.quietMinutes || 5; }
  });

  // ── required update ──
  function renderUpdate(u) {
    if (!u) return;
    const box = $("#update"), show = !!u.required;
    const was = !box.hidden;
    box.hidden = !show;
    $("#app").inert = show; $("#login").inert = show;
    if (!show) return;
    $("#up-from").textContent = u.current; $("#up-to").textContent = u.latest;
    const notes = String(u.notes || "").replace(/\r/g, "").trim();
    $("#up-notes").hidden = !notes; $("#up-notes").textContent = notes;
    const go = $("#up-go"), err = $("#up-error"), prog = $("#up-progress");
    err.hidden = u.status !== "error"; err.textContent = u.status === "error" ? T("The update didn’t finish: {e}", { e: u.error }) : "";
    prog.hidden = !["downloading", "installing"].includes(u.status);
    const pct = Math.round((u.progress || 0) * 100);
    $("#up-bar").style.width = pct + "%"; prog.setAttribute("aria-valuenow", String(pct));
    if (u.status === "downloading") { go.disabled = true; go.textContent = T("Downloading… {n}%", { n: pct }); $("#up-lead").textContent = "Downloading the new version. Keep jdot open."; }
    else if (u.status === "installing") { go.disabled = true; go.textContent = "Restarting jdot…"; $("#up-lead").textContent = "Installing. jdot will close and open again by itself in a few seconds."; }
    else {
      go.disabled = false; go.textContent = u.status === "error" ? "Try again" : "Update to new version";
      $("#up-lead").textContent = T("jdot {v} is ready. You need to update to keep using jdot. It takes about a minute, and jdot restarts by itself.", { v: u.latest });
    }
    if (!was) go.focus();
  }
  $("#up-go").addEventListener("click", async () => { $("#up-go").disabled = true; try { await api("/api/update/install", { method: "POST" }); } catch (e) { renderUpdate({ ...(S.me?.update || {}), status: "error", error: e.message, required: true }); } });
  $("#acc-update").addEventListener("click", async () => {
    const b = $("#acc-update"); b.disabled = true; b.textContent = "Checking…";
    try { const u = await api("/api/update/check", { method: "POST" }); renderUpdate(u); if (!u.required) toast(T("You have the latest version ({v}).", { v: u.current })); }
    catch { toast("Couldn’t check for updates. Try again later."); }
    finally { b.disabled = false; b.textContent = "Check for updates"; }
  });

  // ── keyboard ──
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
    if (e.key === "/" && !typing && !$("#app").hidden) { e.preventDefault(); $("#q").focus(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j" && !$("#app").hidden) { e.preventDefault(); toggleAsk(askBox.hidden); }
    if (e.key === "Escape" && !askBox.hidden && (document.activeElement === askQ || askBox.contains(document.activeElement))) { toggleAsk(false); $("#ask-side").focus(); return; }
    if (e.key === "Escape") {
      if (!menu.hidden) { toggleMenu(false); meBtn.focus(); }
      else if (!remTray.hidden) { toggleRem(false); remBtn.focus(); }
      else if (isNarrow() && $("#app").dataset.view === "detail" && !typing) goBack();
    }
  });
  setInterval(() => { if (!$("#app").hidden) $$("#list time.row-time").forEach((t) => { const it = S.items.find((x) => x.id === +t.closest(".row").dataset.id); if (it) t.textContent = ago(it.created); }); }, 60000);

  // ── first-run setup: language, Claude, names, a few questions, notifications, look — with a live preview ──
  const ONB_STEPS = ["lang", "claude", "names", "work", "notify", "look", "done"];
  const ONB_LABEL = { lang: "Language", claude: "Claude", names: "Your names", work: "Your work", notify: "Notifications", look: "Look", done: "Done" };
  const URGENT_OPTS = ["Deadlines today", "Production or payment problems", "Calls and meetings", "Anything my lead asks", "Figma comments on my files"];
  const SAMPLE = {
    en: { headline: "Banner sizes for the WoW sale", summary: "Amir needs you to check the 1080×1920 sizes before tonight.", points: ["Mahsa finished the 1:1 statics", "Deadline: tonight 21:00", "Task: IRANVIDEOS-101"] },
    fa: { headline: "سایز بنرهای فروش WoW", summary: "Amir می‌خواهد سایزهای ۱۰۸۰×۱۹۲۰ را تا امشب چک کنی.", points: ["Mahsa استاتیک‌های ۱:۱ را تمام کرد", "ددلاین: امشب ۲۱:۰۰", "تسک: IRANVIDEOS-101"] },
  };
  const onb = { step: "lang", lead: "", urgent: new Set(["Deadlines today", "Production or payment problems"]), projects: null, extra: "", wantClaude: false, names: [] };
  const onbBox = $("#onb");
  function onbSave() { try { sessionStorage.setItem("td_onb", JSON.stringify({ ...onb, urgent: [...onb.urgent] })); } catch {} }
  function onbLoad() { try { const d = JSON.parse(sessionStorage.getItem("td_onb") || "null"); if (d) Object.assign(onb, d, { urgent: new Set(d.urgent || []) }); } catch {} }
  function openOnboarding(fresh) {
    if (fresh) { try { sessionStorage.removeItem("td_onb"); } catch {} onb.step = "lang"; } else onbLoad();
    if (!onb.projects) onb.projects = [...(S.me?.plane?.projects || ["DSG", "DES", "IRANVIDEOS"])];
    onbBox.hidden = false; document.body.classList.add("onb-open");
    renderOnb(true);
    api("/api/claude/status", { method: "POST" }).then((c) => { if (S.me) { S.me.claude = c; if (onb.step === "claude") renderOnb(); } }).catch(() => {});
  }
  function onbGo(step) { onb.step = step; onbSave(); renderOnb(true); }
  const sumLang = () => S.me?.prefs?.summaryLang || "en";
  function choice(name, value, current, label, sub, onPick) {
    return el("button", { type: "button", class: "onb-choice", role: "radio", "aria-checked": String(value === current), dataset: { [name]: value }, onclick: () => onPick(value) },
      el("span", { class: "onb-radio", "aria-hidden": "true" }), el("span", {}, el("strong", { text: label }), sub && el("span", { class: "onb-sub", text: sub })));
  }
  function toggle(label, on, onFlip, attrs = {}) {
    return el("button", { type: "button", class: "onb-tag", "aria-pressed": String(on), ...attrs, onclick: onFlip }, on && icon("i-check"), label);
  }
  function renderOnb(entering) {
    const i = ONB_STEPS.indexOf(onb.step);
    $("#onb-steps").replaceChildren(...ONB_STEPS.slice(0, -1).map((s, k) => el("li", { class: k < i ? "done" : k === i ? "now" : "", "aria-current": k === i ? "step" : null, title: T(ONB_LABEL[s]) }, el("span", { class: "sr-only", text: T(ONB_LABEL[s]) }))));
    $("#onb-back").hidden = i === 0; $("#onb-skip").hidden = onb.step === "done";
    $("#onb-later").hidden = onb.step !== "claude";
    $("#onb-next").textContent = onb.step === "done" ? T("Open jdot") : T("Continue");
    const body = $("#onb-body"), b = [];
    const h = (title, lead) => { if (onb.step !== "done") b.push(el("p", { class: "onb-kicker", text: T("Step {n} of {m}", { n: i + 1, m: ONB_STEPS.length - 1 }) })); b.push(el("h2", { id: "onb-title", tabindex: "-1", text: T(title) })); if (lead) b.push(el("p", { class: "onb-lead", text: T(lead) })); };
    if (onb.step === "lang") {
      h("Welcome to jdot", "Let’s set it up for you. It takes about a minute, and you can change everything later in Tempo & AI.");
      b.push(el("p", { class: "onb-q", text: T("App language") }), el("div", { class: "onb-choices two", role: "radiogroup" },
        choice("appLang", "en", LANG, "English", T("Menus and buttons in English"), pickAppLang), choice("appLang", "fa", LANG, "فارسی", "منوها و دکمه‌ها فارسی، راست‌چین", pickAppLang)));
      b.push(el("p", { class: "onb-q", text: T("Summary language") }), el("div", { class: "onb-choices two", role: "radiogroup" },
        choice("sumLang", "en", sumLang(), "English", T("Summaries in English"), pickSumLang), choice("sumLang", "fa", sumLang(), "فارسی", "خلاصه‌ها فارسی", pickSumLang)));
    } else if (onb.step === "claude") {
      h("Connect your Claude", "jdot reads each chat with your own Claude and gives you a short summary, what’s urgent and reminders for times people mention. Your chats never go to any other AI service.");
      const c = S.me?.claude || {}, on = S.me?.ai?.provider === "claude" && c.loggedIn;
      const st = on ? ["ok", T("✓ Connected to Claude{who}. New messages are summarized with your plan.", { who: c.email ? ` (${c.email})` : "" })]
        : c.step === "installing" ? ["", T("Installing Claude Code from Anthropic. This takes a minute or two…")]
        : c.step === "login" ? ["", T("A Terminal window opened and your browser is showing Claude’s sign-in page. Sign in there, then come back. This updates by itself.")]
        : c.step === "error" ? ["err", c.error || T("That didn’t work. Try again.")]
        : c.step === "checking" ? ["", T("Checking Claude Code on this computer…")]
        : ["", c.loggedIn ? T("Claude Code is signed in on this computer{who}.", { who: c.email ? ` (${c.email})` : "" }) : c.installed ? T("Claude Code is installed but not signed in.") : T("Claude Code isn’t installed yet. jdot installs it for you.")];
      b.push(el("div", { class: "onb-claude" },
        el("ul", { class: "onb-facts" }, ["Uses your own Claude plan (Pro or higher)", "You sign in on Claude’s own page; jdot never sees your login", "Claude only reads and answers: no tools, no files, nothing else on your computer"].map((x) => el("li", {}, icon("i-check"), T(x)))),
        el("p", { class: "cl-status " + st[0], role: "status", text: st[1] }),
        !on && el("button", { type: "button", class: "btn btn-primary", id: "onb-claude-go", disabled: ["installing", "login", "checking"].includes(c.step) || null, onclick: async () => {
          onb.wantClaude = true; onbSave();
          try { if (c.loggedIn) { S.me = await api("/api/settings/ai", { method: "POST", body: { provider: "claude" } }); renderOnb(); } else await claudeSetup(); } catch { toast(T("That didn’t work. Try again.")); }
        } }, c.loggedIn ? T("Use Claude") : T("Connect Claude"))));
    } else if (onb.step === "names") {
      h("What do people call you?", "A group message reaches Open when it replies to you, @mentions you or uses one of these names. jdot filled these in from your Tempo account; remove any that aren’t you and add nicknames.");
      b.push(el("ul", { class: "name-chips onb-names" }, onb.names.map((n) => el("li", { class: "name-chip" }, el("span", { dir: "auto", text: n.name }),
        el("button", { type: "button", class: "name-x", "aria-label": T("Remove {t}", { t: n.name }), onclick: async () => { try { onb.names = (await api("/api/names", { method: "POST", body: { remove: n.name } })).names; renderOnb(); } catch {} } }, "×")))));
      const inp = el("input", { class: "input", id: "onb-name", dir: "auto", maxlength: "40", placeholder: T("Add a name…"), "aria-label": T("Add a name") });
      b.push(el("form", { class: "names-add", onsubmit: async (e) => { e.preventDefault(); const v = inp.value.trim(); if (!v) return; try { onb.names = (await api("/api/names", { method: "POST", body: { add: v } })).names; renderOnb(); $("#onb-name")?.focus(); } catch {} } },
        inp, el("button", { class: "btn btn-s", type: "submit" }, T("Add"))));
      if (!onb.names.length || entering) api("/api/names").then((d) => { if (JSON.stringify(d.names) !== JSON.stringify(onb.names)) { onb.names = d.names; if (onb.step === "names") renderOnb(); } }).catch(() => {});
    } else if (onb.step === "work") {
      h("A few questions about your work", "Claude uses your answers when it decides what’s urgent. They’re saved as notes you can edit later.");
      const lead = el("input", { class: "input", id: "onb-lead", dir: "auto", maxlength: "60", value: onb.lead, placeholder: T("e.g. Ale"), oninput: (e) => { onb.lead = e.target.value; onbSave(); renderOnbPreview(); } });
      b.push(el("label", { class: "onb-q", for: "onb-lead", text: T("Who do you report to?") }), lead);
      const ppl = (S.people || []).map((p) => p.name).filter((n) => n && n !== onb.lead).slice(0, 6);
      if (ppl.length) b.push(el("div", { class: "onb-tags" }, ppl.map((n) => toggle(n, false, () => { onb.lead = n; onbSave(); renderOnb(); }))));
      b.push(el("p", { class: "onb-q", text: T("What should count as urgent?") }), el("div", { class: "onb-tags" },
        URGENT_OPTS.map((o) => toggle(T(o), onb.urgent.has(o), () => { onb.urgent.has(o) ? onb.urgent.delete(o) : onb.urgent.add(o); onbSave(); renderOnb(); }))));
      const projIn = el("input", { class: "input onb-proj-in", maxlength: "16", placeholder: T("Add a project, e.g. DSG"), "aria-label": T("Add a Plane project") });
      b.push(el("p", { class: "onb-q", text: T("Your Plane projects") }), el("p", { class: "onb-hint", text: T("Task ids from these (e.g. DSG-66) become links to Plane.") }),
        el("div", { class: "onb-tags" }, onb.projects.map((p) => toggle(p, true, () => { onb.projects = onb.projects.filter((x) => x !== p); onbSave(); renderOnb(); }, { title: T("Remove {t}", { t: p }) })),
          el("form", { class: "onb-proj", onsubmit: (e) => { e.preventDefault(); const v = projIn.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); if (v.length >= 2 && !onb.projects.includes(v)) { onb.projects.push(v); onbSave(); renderOnb(); $(".onb-proj-in")?.focus(); } } }, projIn)));
      b.push(el("label", { class: "onb-q", for: "onb-extra", text: T("Anything else Claude should know? (optional)") }),
        el("textarea", { class: "input", id: "onb-extra", dir: "auto", rows: "2", maxlength: "300", placeholder: T("e.g. DSG tasks come first; I’m off on Fridays"), oninput: (e) => { onb.extra = e.target.value; onbSave(); renderOnbPreview(); } }, onb.extra));
    } else if (onb.step === "notify") {
      h("Notifications", "jdot tells you when a chat that needs you has been summarized, not on every message.");
      const pick = (v) => { S.prefs.notify = v; savePrefs(); $$('input[name="notify"]').forEach((r) => (r.checked = r.value === v)); renderOnb(); };
      b.push(el("div", { class: "onb-choices", role: "radiogroup" },
        choice("notify", "all", S.prefs.notify, T("Everything that needs me"), T("Direct chats, mentions and comments (not low priority)"), pick),
        choice("notify", "urgent", S.prefs.notify, T("Only urgent"), T("Deadlines, calls, blockers"), pick),
        choice("notify", "off", S.prefs.notify, T("Off"), T("I’ll check jdot myself"), pick)));
      b.push(el("div", { class: "onb-tags" },
        toggle(T("Sound for urgent messages"), !!S.prefs.sound, () => { S.prefs.sound = !S.prefs.sound; savePrefs(); $("#sound").checked = S.prefs.sound; renderOnb(); }),
        toggle(T("Ring for reminders"), S.prefs.ring !== false, () => { S.prefs.ring = S.prefs.ring === false; savePrefs(); $("#ring").checked = S.prefs.ring; renderOnb(); })));
      const q = S.me?.prefs?.quietMinutes || 5;
      const out = el("output", { class: "onb-range-val", text: T("{n} min", { n: q }) });
      b.push(el("label", { class: "onb-q", for: "onb-quiet", text: T("Summarise a group chat once it’s been quiet for") }),
        el("div", { class: "onb-range" }, el("input", { type: "range", id: "onb-quiet", min: "1", max: "30", step: "1", value: String(q),
          oninput: (e) => { out.textContent = T("{n} min", { n: +e.target.value }); S.me.prefs.quietMinutes = +e.target.value; renderOnbPreview(); },
          onchange: async (e) => { try { S.me = await api("/api/settings/prefs", { method: "POST", body: { quietMinutes: +e.target.value } }); } catch {} } }), out));
    } else if (onb.step === "look") {
      h("Pick a look", "Dark is Tempo’s own theme. You can switch any time from the top bar.");
      const pick = (v) => { S.prefs.theme = v; savePrefs(); applyTheme(); renderOnb(); };
      b.push(el("div", { class: "onb-choices two", role: "radiogroup" },
        choice("theme", "dark", S.prefs.theme || "dark", T("Dark"), T("Warm near-black, like Tempo"), pick),
        choice("theme", "light", S.prefs.theme || "dark", T("Light"), T("Soft paper white"), pick)));
    } else {
      h("You’re all set", "Here’s how jdot will work for you. Everything can be changed later in Tempo & AI.");
      const on = S.me?.ai?.provider === "claude";
      b.push(el("ul", { class: "onb-recap" },
        el("li", {}, icon("i-check"), T(LANG === "fa" ? "App in Persian" : "App in English"), " · ", T(sumLang() === "fa" ? "summaries in Persian" : "summaries in English")),
        el("li", { class: on ? "" : "warn" }, icon(on ? "i-check" : "i-spark"), T(on ? "Claude connected: chats are summarized with your plan" : "Claude not connected yet: you’ll see the messages instead of summaries")),
        el("li", {}, icon("i-check"), T("Group chats reach Open when they mention you as: {names}", { names: onb.names.map((n) => n.name).slice(0, 5).join(", ") || "—" })),
        el("li", {}, icon("i-check"), T({ all: "Notifications for everything that needs you", urgent: "Notifications only for urgent chats", off: "Notifications off" }[S.prefs.notify] || "Notifications for everything that needs you")),
        onbNotes().length > 0 && el("li", {}, icon("i-check"), T("Claude knows {n} things about your work", { n: onbNotes().length }))));
    }
    body.replaceChildren(...b.filter(Boolean));
    if (entering) { enter(body, "enter", true, 900); body.scrollTop = 0; $("#onb-title")?.focus({ preventScroll: true }); }
    renderOnbPreview(entering);
  }
  async function pickAppLang(v) {
    if (v === LANG) return;
    onbSave(); window.jdotSetLang?.(v);
    try { await api("/api/settings/prefs", { method: "POST", body: { appLang: v } }); } catch {}
    location.reload();
  }
  async function pickSumLang(v) {
    try { S.me = await api("/api/settings/prefs", { method: "POST", body: { summaryLang: v } }); renderOnb(); } catch { toast(T("Couldn’t save. Try again.")); }
  }
  function onbNotes() {
    const n = [];
    if (onb.lead.trim()) n.push(`${onb.lead.trim()} is my lead; what they ask me for is urgent.`);
    if (onb.urgent.size) n.push(`Urgent for me: ${[...onb.urgent].join(", ").toLowerCase()}.`);
    if (onb.projects.length) n.push(`My Plane projects: ${onb.projects.join(", ")}.`);
    if (onb.extra.trim()) n.push(onb.extra.trim());
    return n;
  }
  // the preview: a sample chat card / notification that changes with each choice
  function sampleCard(withSummary) {
    const s = SAMPLE[sumLang()] || SAMPLE.en, me = onb.names[0]?.name || S.me?.user?.name || "you";
    return el("div", { class: "onb-card" },
      el("div", { class: "row-top" }, el("span", { class: "row-sender", text: "UI Team" }), el("time", { class: "row-time", text: T("just now") })),
      withSummary ? [el("p", { class: "onb-card-h", dir: sumDir(s.headline), text: s.headline }), el("p", { class: "onb-card-s", dir: sumDir(s.summary), text: s.summary }),
        el("ul", { class: "sum-points" }, s.points.map((x) => el("li", { dir: sumDir(x), text: x })))]
        : el("ol", { class: "onb-raw" }, [["Amir Baqian", `${me} can you check the banner sizes?`], ["Mahsa", "1:1 statics are done"], ["Amir Baqian", "need it before tonight 🙏"]].map(([w, t]) => el("li", {}, el("strong", { text: w }), el("span", { dir: "auto", text: t })))),
      el("div", { class: "row-meta" }, el("span", { class: "chip prio", dataset: { p: "high" }, text: T("Urgent") }), el("span", { class: "chip src", dataset: { s: "telegram" }, text: "Telegram" }),
        el("span", { class: "chip why-chip" }, icon("i-at"), T("{name} mentioned you", { name: "Amir Baqian" }))));
  }
  function renderOnbPreview(entering) {
    const pv = $("#onb-preview"), p = [];
    const cap = (t) => el("p", { class: "onb-pv-cap", text: T(t) });
    if (onb.step === "lang" || onb.step === "look") { p.push(cap("Preview")); p.push(sampleCard(true)); }
    else if (onb.step === "claude") {
      const on = S.me?.ai?.provider === "claude" && S.me?.claude?.loggedIn;
      p.push(cap(on ? "With Claude" : "Without Claude"), sampleCard(on));
      if (!on) p.push(cap("With Claude"), el("div", { class: "onb-ghost" }, sampleCard(true)));
    } else if (onb.step === "names") {
      const n = onb.names[0]?.name || S.me?.user?.name || "Jahan";
      p.push(cap("In a group chat"), el("div", { class: "onb-bubble" }, el("strong", { text: "Amir Baqian" }), el("span", { dir: "auto" }, el("mark", { text: n }), " can you check the hero?")),
        el("div", { class: "onb-arrow", "aria-hidden": "true" }, "↓"), el("div", { class: "onb-chips" }, el("span", { class: "chip why-chip" }, icon("i-at"), T("{name} mentioned you", { name: "Amir Baqian" })), el("span", { class: "chip", text: T("→ Open") })));
    } else if (onb.step === "work") {
      const notes = onbNotes();
      p.push(cap("What Claude will know"), el("ul", { class: "onb-notes" }, notes.length ? notes.map((x) => el("li", { dir: "auto", text: x })) : el("li", { class: "muted", text: T("Nothing yet") })));
      if (onb.projects.length) p.push(cap("Plane links"), el("div", { class: "onb-chips" }, onb.projects.slice(0, 4).map((x) => el("span", { class: "chip task-chip", text: `${x}-66` }))));
    } else if (onb.step === "notify") {
      const s = SAMPLE[sumLang()] || SAMPLE.en, mode = S.prefs.notify;
      p.push(cap("A notification"), mode === "off" ? el("div", { class: "onb-note off", text: T("No notifications. Chats still collect in Open.") })
        : el("div", { class: "onb-note" }, el("span", { class: "brand-mark", "aria-hidden": "true" }, el("span")), el("div", {}, el("strong", { dir: "auto", text: `${mode === "urgent" ? T("Urgent") + " — " : ""}UI Team: ${s.headline}` }), el("span", { dir: sumDir(s.summary), text: s.summary }))));
      const q = S.me?.prefs?.quietMinutes || 5;
      p.push(cap("When it’s summarised"), el("div", { class: "onb-timeline" }, el("span", { class: "dots", "aria-hidden": "true" }, el("i"), el("i"), el("i"), el("i")),
        el("span", { class: "gap", text: T("{n} min quiet", { n: q }) }), el("span", { class: "sum" }, icon("i-spark"), T("Summary"))));
    } else {
      p.push(cap("Your inbox"), sampleCard(S.me?.ai?.provider === "claude"));
    }
    pv.replaceChildren(...p);
    if (entering) enter(pv, "enter", true, 900);
  }
  $("#onb-next").addEventListener("click", async () => {
    const i = ONB_STEPS.indexOf(onb.step);
    if (onb.step === "work") {
      try { await api("/api/setup-notes", { method: "POST", body: { notes: onbNotes() } }); S.me = await api("/api/settings/plane", { method: "POST", body: { projects: onb.projects } }); } catch { toast(T("Couldn’t save. Try again.")); return; }
    }
    if (onb.step === "done") return finishOnboarding();
    onbGo(ONB_STEPS[i + 1]);
  });
  $("#onb-back").addEventListener("click", () => { const i = ONB_STEPS.indexOf(onb.step); if (i > 0) onbGo(ONB_STEPS[i - 1]); });
  $("#onb-later").addEventListener("click", () => onbGo("names"));
  $("#onb-skip").addEventListener("click", finishOnboarding);
  async function finishOnboarding() {
    try { S.me = await api("/api/onboarded", { method: "POST", body: { done: true } }); } catch {}
    try { sessionStorage.removeItem("td_onb"); } catch {}
    onbBox.hidden = true; document.body.classList.remove("onb-open");
    loadList(); renderCounts();
    toast(T("You’re all set. Chats show up here once they’re summarized."));
  }
  $("#acc-setup").addEventListener("click", () => { dlg.close(); openOnboarding(true); });
  // Claude connected from the setup: switch it on straight away
  function onbClaude() {
    if (onbBox.hidden || onb.step !== "claude") return;
    const c = S.me?.claude || {};
    if (onb.wantClaude && c.loggedIn && S.me.ai.provider !== "claude") api("/api/settings/ai", { method: "POST", body: { provider: "claude" } }).then((m) => { S.me = m; renderOnb(); }).catch(() => {});
    renderOnb();
  }

  // ── a click outside a popup closes it (settings, Ask jdot). A ringing alarm and the required update stay until answered. ──
  for (const d of [$("#accounts")]) {
    let downOutside = false;
    const outside = (e) => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    d.addEventListener("pointerdown", (e) => { downOutside = outside(e); });
    d.addEventListener("click", (e) => { if (downOutside && outside(e)) d.close(); downOutside = false; });
  }
  document.addEventListener("pointerdown", (e) => {
    if (askBox.hidden || askBox.contains(e.target) || e.target.closest("#ask-side, .toast, dialog, .update-screen")) return;
    toggleAsk(false);
  });

  applyTheme();
  boot();
})();
