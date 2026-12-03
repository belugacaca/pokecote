// Pokécote : serveur sans dépendance (Node 18 ou plus).
//   node server.js              lance le site sur http://127.0.0.1:3000
//   node server.js --snapshot   enregistre le prix du jour des cartes déjà suivies (pour un cron)
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ---------- Configuration (.env) ---------- */
try {
  const txt = await fs.readFile(path.join(__dirname, ".env"), "utf8");
  for (const line of txt.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] !== "" && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch { /* pas de fichier .env : on continue avec les valeurs par défaut */ }

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "127.0.0.1";
const TCGDEX = process.env.TCGDEX_BASE || "https://api.tcgdex.net/v2";
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || "";
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
const EBAY_ID = process.env.EBAY_CLIENT_ID || "";
const EBAY_SECRET = process.env.EBAY_CLIENT_SECRET || "";
const EBAY_API = process.env.EBAY_API || "https://api.ebay.com";
const EBAY_MARKETPLACE = process.env.EBAY_MARKETPLACE || "EBAY_FR";
const DATA_DIR = path.join(__dirname, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");

/* ---------- Petits outils ---------- */
async function getJson(url, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout ?? 12000);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: ctl.signal,
      headers: { Accept: "application/json", ...(opts.headers || {}) },
    });
    if (!res.ok) {
      const err = new Error("HTTP " + res.status + " pour " + url.split("?")[0]);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  const val = await fn();
  cache.set(key, { val, exp: Date.now() + ttlMs });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return val;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const sameNumber = (a, b) => {
  const n = (x) => String(x ?? "").trim().toLowerCase().replace(/^0+(?=\d)/, "");
  return n(a) === n(b);
};

/* ---------- TCGdex : cartes et prix Cardmarket ---------- */
async function searchList(lang, name) {
  try {
    const list = await getJson(`${TCGDEX}/${lang}/cards?name=${encodeURIComponent(name)}`);
    return Array.isArray(list) ? list : [];
  } catch (e) {
    if (e.status === 404) return [];
    throw e;
  }
}
const getDetail = (lang, id) =>
  cached(`d:${lang}:${id}`, 3600e3, () => getJson(`${TCGDEX}/${lang}/cards/${encodeURIComponent(id)}`));

function cardmarketOf(d) {
  const cm = d?.pricing?.cardmarket;
  if (!cm) return null;
  const holo = num(cm.avg) === null && num(cm["avg-holo"]) !== null;
  const pick = (k) => num(holo ? cm[k + "-holo"] : cm[k]);
  const out = {
    unit: cm.unit || "EUR",
    updated: cm.updated || null,
    holo,
    avg: pick("avg"),
    low: pick("low"),
    trend: pick("trend"),
    avg1: pick("avg1"),
    avg7: pick("avg7"),
    avg30: pick("avg30"),
  };
  return out.trend === null && out.avg === null && out.low === null ? null : out;
}

function toCard(d) {
  return {
    id: d.id,
    name: d.name,
    number: d.localId,
    set: d.set?.name || "",
    rarity: d.rarity || "",
    image: d.image ? d.image + "/low.webp" : null,
    cardmarket: cardmarketOf(d),
  };
}

async function findCards(name, number) {
  for (const lang of ["fr", "en"]) {
    let hits = await searchList(lang, name);
    if (number) hits = hits.filter((c) => sameNumber(c.localId, number));
    if (hits.length) return { lang, hits };
  }
  return { lang: "fr", hits: [] };
}

/* ---------- Historique : un point par jour et par carte ---------- */
let historyQueue = Promise.resolve();
async function readHistory() {
  try { return JSON.parse(await fs.readFile(HISTORY_FILE, "utf8")); } catch { return { cards: {} }; }
}
function recordSnapshot(card, lang) {
  const cm = card.cardmarket;
  if (!cm || cm.trend === null) return Promise.resolve();
  historyQueue = historyQueue.then(async () => {
    const h = await readHistory();
    const entry = (h.cards[card.id] ||= { lang, name: card.name, points: [] });
    const day = new Date().toISOString().slice(0, 10);
    const snap = { d: day, trend: cm.trend, avg: cm.avg, low: cm.low, avg1: cm.avg1, avg7: cm.avg7, avg30: cm.avg30 };
    const last = entry.points[entry.points.length - 1];
    if (last && last.d === day) Object.assign(last, snap); else entry.points.push(snap);
    if (entry.points.length > 800) entry.points.splice(0, entry.points.length - 800);
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(HISTORY_FILE, JSON.stringify(h));
  }).catch((e) => console.error("Historique non enregistré :", e.message));
  return historyQueue;
}
async function historyOf(id) {
  const h = await readHistory();
  return h.cards[id]?.points || [];
}

/* ---------- eBay (facultatif) ---------- */
let ebayTok = null;
async function ebayToken() {
  if (ebayTok && ebayTok.exp > Date.now() + 60000) return ebayTok.v;
  const r = await getJson(`${EBAY_API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(`${EBAY_ID}:${EBAY_SECRET}`).toString("base64"),
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: "https://api.ebay.com/oauth/api_scope/buy.marketplace.insights",
    }).toString(),
  });
  ebayTok = { v: r.access_token, exp: Date.now() + (r.expires_in || 7200) * 1000 };
  return ebayTok.v;
}
async function ebaySales(query) {
  if (!EBAY_ID || !EBAY_SECRET) return { available: false, reason: "not_configured" };
  try {
    return await cached("e:" + query, 3600e3, async () => {
      const tok = await ebayToken();
      const r = await getJson(
        `${EBAY_API}/buy/marketplace_insights/v1_beta/item_sales/search?q=${encodeURIComponent(query)}&limit=25`,
        { headers: { Authorization: "Bearer " + tok, "X-EBAY-C-MARKETPLACE-ID": EBAY_MARKETPLACE } }
      );
      const sales = (r.itemSales || [])
        .map((s) => ({
          date: s.lastSoldDate || null,
          price: Number(s.lastSoldPrice?.value),
          currency: s.lastSoldPrice?.currency || "EUR",
          title: String(s.title || "").slice(0, 140),
        }))
        .filter((s) => s.date && Number.isFinite(s.price))
        .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      return { available: true, sales };
    });
  } catch (e) {
    console.error("eBay :", e.message);
    return { available: false, reason: e.status === 401 || e.status === 403 ? "no_access" : "error" };
  }
}

/* ---------- Réponses de l'API ---------- */
async function okPayload(detail, lang) {
  const card = toCard(detail);
  await recordSnapshot(card, lang);
  const ebay = await ebaySales([card.name, card.number, card.set].filter(Boolean).join(" "));
  return { status: "ok", lang, card, history: await historyOf(card.id), ebay };
}

async function market(url) {
  const id = (url.searchParams.get("id") || "").slice(0, 60);
  const name = (url.searchParams.get("name") || "").trim().slice(0, 80);
  const number = (url.searchParams.get("number") || "").trim().slice(0, 12);
  const lang = url.searchParams.get("lang") === "en" ? "en" : "fr";

  if (id) return okPayload(await getDetail(lang, id), lang);
  if (!name) return { status: "bad_request" };

  const found = await findCards(name, number);
  if (!found.hits.length) return { status: "not_found" };
  if (found.hits.length > 12 && !number) return { status: "need_number", count: found.hits.length };
  if (found.hits.length === 1) return okPayload(await getDetail(found.lang, found.hits[0].id), found.lang);

  const details = await Promise.allSettled(found.hits.slice(0, 10).map((c) => getDetail(found.lang, c.id)));
  const choices = details
    .filter((r) => r.status === "fulfilled")
    .map((r) => {
      const c = toCard(r.value);
      return { id: c.id, name: c.name, number: c.number, set: c.set, image: c.image, trend: c.cardmarket?.trend ?? null };
    });
  return { status: "choices", lang: found.lang, choices };
}

/* ---------- Reconnaissance par photo (facultatif) ---------- */
const IDENTIFY_PROMPT =
  "Tu reçois la photo d'une carte du jeu de cartes à collectionner Pokémon. Identifie la carte exactement.\n" +
  "Réponds uniquement par un tableau JSON de 1 à 4 propositions, de la plus probable à la moins probable. Chaque élément a ce format :\n" +
  '{"name": "nom de la carte tel qu\'imprimé", "number": "seulement le premier nombre du numéro imprimé en bas, avant le slash (025 pour 025/165), ou chaîne vide", "confidence": 0.0 à 1.0}\n' +
  "Règles : lis le texte imprimé sur la carte (nom et numéro). Donne une confidence haute (plus de 0,85) seulement si le nom et le numéro sont lisibles et concordent. " +
  "Si tu hésites entre plusieurs cartes (nom proche, numéro illisible), propose-les comme éléments séparés avec une confidence plus basse. " +
  "N'invente aucun numéro que tu ne vois pas ou ne connais pas avec certitude. Si l'image n'est pas une carte Pokémon, réponds par [].";

async function identify(buf, mime) {
  const media = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mime) ? mime : "image/jpeg";
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": ANTHROPIC_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 600,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: media, data: buf.toString("base64") } },
          { type: "text", text: IDENTIFY_PROMPT },
        ],
      }],
    }),
  });
  if (!res.ok) {
    const err = new Error("Anthropic HTTP " + res.status);
    err.status = res.status;
    throw err;
  }
  const j = await res.json();
  const text = (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
  const a = text.indexOf("["), b = text.lastIndexOf("]");
  if (a < 0 || b < a) return [];
  try { const arr = JSON.parse(text.slice(a, b + 1)); return Array.isArray(arr) ? arr : []; } catch { return []; }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error("trop gros"), { status: 413 })); req.destroy(); return; }
      parts.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(parts)));
    req.on("error", reject);
  });
}

/* ---------- Serveur HTTP ---------- */
const json = (res, code, obj) => {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(obj));
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      const html = await fs.readFile(path.join(__dirname, "public", "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" });
      return res.end(html);
    }
    if (req.method === "GET" && url.pathname === "/api/config") {
      return json(res, 200, { ai: Boolean(ANTHROPIC_KEY), ebay: Boolean(EBAY_ID && EBAY_SECRET) });
    }
    if (req.method === "GET" && url.pathname === "/api/market") {
      return json(res, 200, await market(url));
    }
    if (req.method === "POST" && url.pathname === "/api/identify") {
      if (!ANTHROPIC_KEY) return json(res, 501, { error: "ai_off" });
      const buf = await readBody(req, 8 * 1024 * 1024);
      if (!buf.length) return json(res, 400, { error: "empty" });
      const mime = String(req.headers["content-type"] || "").split(";")[0].trim();
      return json(res, 200, { candidates: await identify(buf, mime) });
    }
    return json(res, 404, { error: "not_found" });
  } catch (e) {
    console.error(e.message);
    if (e.status === 413) return json(res, 413, { error: "too_large" });
    return json(res, 502, { error: e.status ? "upstream" : "server" });
  }
});

/* ---------- Mode --snapshot : à lancer chaque jour (cron, planificateur de tâches) ---------- */
async function snapshotAll() {
  const h = await readHistory();
  const ids = Object.keys(h.cards);
  let done = 0;
  for (const id of ids) {
    try {
      const lang = h.cards[id].lang || "fr";
      cache.delete(`d:${lang}:${id}`);
      await recordSnapshot(toCard(await getDetail(lang, id)), lang);
      done++;
    } catch (e) { console.error(id, e.message); }
  }
  await historyQueue;
  console.log(`${done}/${ids.length} carte(s) mise(s) à jour.`);
}

if (process.argv.includes("--snapshot")) {
  await snapshotAll();
} else {
  server.listen(PORT, HOST, () => {
    console.log(`Pokécote : http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
    if (HOST === "0.0.0.0") {
      for (const list of Object.values(os.networkInterfaces())) {
        for (const n of list || []) {
          if (n.family === "IPv4" && !n.internal) console.log(`Sur ton téléphone (même Wi-Fi) : http://${n.address}:${PORT}`);
        }
      }
    }
    console.log(`Reconnaissance par photo : ${ANTHROPIC_KEY ? "activée" : "désactivée (pas de clé Anthropic)"}`);
    console.log(`Ventes eBay : ${EBAY_ID && EBAY_SECRET ? "clés présentes" : "non configurées"}`);
  });
}
