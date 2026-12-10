// A picture of what a Figma comment points at: Tempo sends a render of the frame the comment is pinned on
// and where the pin sits (pixels). jdot crops the area around the pin, marks the pin, keeps it on this computer
// (next to the inbox) and hands it to Claude with the comment, so the summary can say what exactly the comment means.
"use strict";
const fs = require("fs");
const path = require("path");

const MAX_BYTES = 25 * 1024 * 1024;
const CROP_W = 1200, CROP_H = 800;

// Draws a ring (red with a white edge) on a BGRA bitmap, in place.
function ring(bmp, w, h, cx, cy) {
  const put = (x, y, b, g, r) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; bmp[i] = b; bmp[i + 1] = g; bmp[i + 2] = r; bmp[i + 3] = 255; };
  for (let y = Math.floor(cy - 24); y <= cy + 24; y++) for (let x = Math.floor(cx - 24); x <= cx + 24; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d >= 15 && d <= 19) put(x, y, 48, 59, 255);          // red ring
    else if ((d > 19 && d <= 21) || (d >= 13 && d < 15)) put(x, y, 255, 255, 255); // white edges, readable on any colour
    else if (d <= 3) put(x, y, 48, 59, 255);                  // centre dot
  }
}

// crop with Electron's nativeImage: around the pin, at most CROP_W × CROP_H, pin marked
function electronCrop(nativeImage) {
  return (buf, pin) => {
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return null;
    const { width: W, height: H } = img.getSize();
    const w = Math.min(W, CROP_W), h = Math.min(H, CROP_H);
    const p = pin ? { x: Math.min(Math.max(pin.x, 0), W - 1), y: Math.min(Math.max(pin.y, 0), H - 1) } : null;
    const x = p ? Math.round(Math.min(Math.max(p.x - w / 2, 0), W - w)) : 0;
    const y = p ? Math.round(Math.min(Math.max(p.y - h / 2, 0), H - h)) : 0;
    const part = w === W && h === H ? img : img.crop({ x, y, width: w, height: h });
    const local = p ? { x: Math.round(p.x - x), y: Math.round(p.y - y) } : null;
    let out = part;
    if (local) {
      const bmp = Buffer.from(part.toBitmap());
      ring(bmp, w, h, local.x, local.y);
      out = nativeImage.createFromBitmap(bmp, { width: w, height: h });
    }
    return { png: out.toPNG(), w, h, pin: local };
  };
}

class Shots {
  constructor({ dir, tempo, crop, fetchImpl }) {
    this.dir = dir; this.tempo = tempo; this.crop = crop; this.fetch = fetchImpl || fetch;
  }
  file(id) { return path.join(this.dir, `${Number(id)}.png`); }
  has(id) { try { return fs.statSync(this.file(id)).size > 0; } catch { return false; } }
  read(id) { try { return fs.readFileSync(this.file(id)); } catch { return null; } }
  clear() { try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch {} }

  // download + crop; returns { w, h, pin } or null. Never throws.
  async grab(it) {
    try {
      const u = new URL(it.image_url);
      const local = /^(127\.0\.0\.1|localhost)$/.test(u.hostname);
      if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
      // Tempo's own URLs need the person's sign-in; others (Figma's image links) are fetched as they are
      const headers = {};
      const base = this.tempo?.c?.base ? new URL(this.tempo.c.base) : null;
      if (base && u.origin === base.origin) { const t = this.tempo.secrets.get()?.access_token; if (t) headers.Authorization = `Bearer ${t}`; }
      const r = await this.fetch(u, { headers, signal: AbortSignal.timeout(30000), redirect: "follow" });
      if (!r.ok || !/^image\/(png|jpe?g|webp)/i.test(r.headers.get("content-type") || "")) return null;
      if (Number(r.headers.get("content-length") || 0) > MAX_BYTES) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_BYTES) return null;
      const scale = Number(it.image_scale) > 0 ? Number(it.image_scale) : 1;
      const pin = it.pin ? { x: it.pin.x * scale, y: it.pin.y * scale } : null;
      const c = this.crop ? this.crop(buf, pin) : null;
      if (!c) return null;
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(this.file(it.id), c.png);
      return { w: c.w, h: c.h, pin: c.pin };
    } catch { return null; }
  }
}

module.exports = { Shots, electronCrop, ring };
