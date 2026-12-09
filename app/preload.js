// Minimal, safe bridge: the inbox page can only ask for notifications, the badge, the alarm and the title-bar theme.
const { contextBridge, ipcRenderer } = require("electron");

let hidden = false;
ipcRenderer.on("visibility", (_e, h) => { hidden = h; });

contextBridge.exposeInMainWorld("teamdot", {
  isDesktop: true,
  platform: process.platform,
  notify: (msg) => ipcRenderer.send("notify", {
    id: Number(msg?.id) || 0, title: String(msg?.title || ""), body: String(msg?.body || ""),
    urgent: !!msg?.urgent, silent: !!msg?.silent,
  }),
  setBadge: (n) => ipcRenderer.send("badge", Number(n) || 0),
  setTheme: (t) => ipcRenderer.send("theme", t === "light" ? "light" : "dark"),
  alarm: (msg) => ipcRenderer.send("alarm", { id: Number(msg?.id) || 0, title: String(msg?.title || ""), body: String(msg?.body || "") }),
  isHidden: () => hidden,
  onOpenItem: (cb) => ipcRenderer.on("open-item", (_e, id) => cb(id)),
});
