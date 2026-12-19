/* Betegbehívó – helyi (internet nélküli) tartalék szerver.
   Ugyanazokat a fájlokat és api/ függvényeket futtatja, mint az élő (Vercel) változat,
   de az adatbázis (Redis) helyett egy helyi fájlba ment, és a rendelő saját wifijén szolgál ki.
   Indítás: node helyi-szerver.mjs   (Windows-on: INDITAS.bat) */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { exec } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// a csomagban az app/ mappa a program mellett van; fejlesztéskor a tároló gyökere
const APP = fs.existsSync(path.join(HERE, "app", "index.html")) ? path.join(HERE, "app") : path.resolve(HERE, "..");
const DATA_DIR = process.env.BH_DATA || (fs.existsSync(path.join(HERE, "app")) ? path.resolve(HERE, "..", "adatok") : path.join(HERE, ".adatok"));
const DATA_FILE = path.join(DATA_DIR, "betegbehivo-adatok.json");
const START_PORT = +process.env.PORT || 8080;
const NO_BROWSER = process.argv.includes("--no-browser");

/* ---------- helyi kulcs-érték tár (a Redis parancsok szűk köre, amit az api/ használ) ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
const kv = new Map(); // kulcs -> { v, exp }
try {
  const saved = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  for (const [k, o] of Object.entries(saved)) kv.set(k, o);
} catch {}
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const obj = {}; const now = Date.now();
    for (const [k, o] of kv) if (!o.exp || o.exp > now) obj[k] = o;
    const tmp = DATA_FILE + ".tmp";
    try { fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, DATA_FILE); } catch (e) { console.error("Mentési hiba:", e.message); }
  }, 150);
}
const live = k => { const o = kv.get(k); if (!o) return null; if (o.exp && o.exp <= Date.now()) { kv.delete(k); return null; } return o; };
function cmd(args) {
  const c = String(args[0] || "").toUpperCase(), k = String(args[1] ?? "");
  switch (c) {
    case "PING": return "PONG";
    case "GET": { const o = live(k); return o ? o.v : null; }
    case "SET": {
      let nx = false, exp = 0;
      for (let i = 3; i < args.length; i++) {
        const f = String(args[i]).toUpperCase();
        if (f === "NX") nx = true;
        else if (f === "EX") exp = Date.now() + +args[++i] * 1000;
        else if (f === "PX") exp = Date.now() + +args[++i];
      }
      if (nx && live(k)) return null;
      kv.set(k, { v: String(args[2]), exp }); persist(); return "OK";
    }
    case "DEL": { let n = 0; for (const x of args.slice(1)) if (live(String(x))) { kv.delete(String(x)); n++; } persist(); return n; }
    case "INCR": { const o = live(k); const n = (o ? +o.v : 0) + 1; kv.set(k, { v: String(n), exp: o ? o.exp : 0 }); persist(); return n; }
    case "EXPIRE": { const o = live(k); if (!o) return 0; o.exp = Date.now() + +args[2] * 1000; persist(); return 1; }
    default: throw new Error("ismeretlen parancs: " + c);
  }
}
const KV_TOKEN = crypto.randomBytes(24).toString("hex");

/* ---------- statikus fájlok ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json",
  ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const GFONTS = /<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>/g;
function serveFile(res, file) {
  const ext = path.extname(file).toLowerCase();
  let data = fs.readFileSync(file);
  if (ext === ".html") { // betűtípusok helyből, ne az internetről
    let t = data.toString("utf8").replace(GFONTS, "");
    t = t.replace(/<\/head>/i, '<link rel="stylesheet" href="/fonts/fonts.css"></head>');
    data = Buffer.from(t);
  }
  res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": ext === ".woff2" ? "max-age=31536000" : "no-cache" });
  res.end(data);
}
function safeJoin(root, p) {
  const f = path.normalize(path.join(root, decodeURIComponent(p)));
  return f.startsWith(root + path.sep) || f === root ? f : null;
}

/* ---------- api/ függvények (ugyanazok, mint a felhőben) ---------- */
const handlers = {};
async function loadApi() {
  process.env.KV_REST_API_URL = "http://127.0.0.1:" + actualPort + "/__kv";
  process.env.KV_REST_API_TOKEN = KV_TOKEN;
  for (const f of fs.readdirSync(path.join(APP, "api"))) {
    if (!f.endsWith(".js") || f.startsWith("_")) continue;
    handlers[f.slice(0, -3)] = (await import(pathToFileURL(path.join(APP, "api", f)).href)).default;
  }
}

/* ---------- címek ---------- */
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|Hyper-V|WSL|docker|Loopback|Bluetooth|vbox|tailscale|zerotier/i.test(name)) continue;
    for (const a of list || []) if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) out.push({ name, address: a.address });
  }
  const rank = a => /^192\.168\./.test(a.address) ? 0 : /^10\./.test(a.address) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 2 : 3;
  return out.sort((a, b) => rank(a) - rank(b));
}
let actualPort = START_PORT;
const baseUrls = () => lanAddresses().map(a => "http://" + a.address + (actualPort === 80 ? "" : ":" + actualPort));

/* ---------- kiszolgáló ---------- */
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  try {
    if (u.pathname === "/__kv") { // csak a saját gépről, titkos kulccsal
      const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
      if (!local || req.headers.authorization !== "Bearer " + KV_TOKEN) { res.writeHead(403); return res.end(); }
      let d = ""; for await (const ch of req) d += ch;
      let result, error;
      try { result = cmd(JSON.parse(d)); } catch (e) { error = e.message; }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(error ? { error } : { result }));
    }
    if (u.pathname === "/__cimek") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ urls: baseUrls(), port: actualPort, host: os.hostname() }));
    }
    if (u.pathname.startsWith("/api/")) {
      const h = handlers[u.pathname.slice(5).replace(/\/$/, "")];
      if (!h) { res.writeHead(404); return res.end(); }
      req.query = Object.fromEntries(u.searchParams);
      req.headers["x-forwarded-for"] = String(req.socket.remoteAddress || "").replace(/^::ffff:/, "");
      res.setHeader("Cache-Control", "no-store");
      return await h(req, res);
    }
    if (u.pathname === "/" || u.pathname === "/tartalek" || u.pathname === "/inditas") return serveFile(res, path.join(HERE, "inditas.html"));
    if (u.pathname.startsWith("/fonts/")) { const f = safeJoin(path.join(HERE, "fonts"), u.pathname.slice(7)); if (f && fs.existsSync(f)) return serveFile(res, f); }
    if (!u.pathname.startsWith("/api") && !u.pathname.startsWith("/offline") && !u.pathname.startsWith("/.")) {
      const f = safeJoin(APP, u.pathname.slice(1));
      if (f && fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith(".mjs")) return serveFile(res, f);
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Nincs ilyen oldal");
  } catch (e) {
    console.error(e);
    if (!res.headersSent) { res.writeHead(500, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: "server" })); }
  }
});

function listen(port, tries = 0) {
  server.once("error", e => {
    if (e.code === "EADDRINUSE" && tries < 10) return listen(port + 1, tries + 1);
    console.error("\n  Nem sikerült elindítani a szervert: " + e.message); process.exit(1);
  });
  server.listen(port, "0.0.0.0", async () => {
    actualPort = port;
    await loadApi();
    const urls = baseUrls();
    const main = urls[0] || "http://localhost:" + port;
    console.log("\n  ==============================================");
    console.log("   BETEGBEHÍVÓ – HELYI (INTERNET NÉLKÜLI) MÓD");
    console.log("  ==============================================\n");
    console.log("   Orvosi képernyő (ezen a gépen):  " + main + "/index.html#orvos-1");
    console.log("   Váró tablet (kijelző):            " + main + "/index.html?kijelzo=1#kijelzo");
    console.log("   Bejelentkező tablet (ajtónál):     " + main + "/index.html?tablet=1#bejelentkezes");
    if (urls.length > 1) console.log("   (Más hálózati címek: " + urls.slice(1).join(", ") + ")");
    console.log("\n   Az adatok helye: " + DATA_FILE);
    console.log("\n   EZT AZ ABLAKOT NE ZÁRD BE, amíg rendelés van!");
    console.log("   Leállítás: zárd be az ablakot.\n");
    if (!NO_BROWSER) {
      const start = main + "/";
      const opener = process.platform === "win32" ? `start "" "${start}"` : process.platform === "darwin" ? `open "${start}"` : `xdg-open "${start}"`;
      exec(opener, () => {});
    }
  });
}
listen(START_PORT);
