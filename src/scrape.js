import { coreScore, loadConfig, MIN_CORE, parseMarketsFromText, scoreParsed } from "./parse.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&");
}

/** منشورات القناة مع وقت نشر كل منشور (ISO) */
export function extractMessages(html) {
  const out = [];
  const blocks = html.split('class="tgme_widget_message_wrap').slice(1);
  for (const block of blocks) {
    const textMatch = block.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    if (!textMatch) continue;
    let plain = textMatch[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ");
    plain = decodeEntities(plain).replace(/[ \t]+/g, " ").replace(/\n+/g, "\n").trim();
    if (!plain) continue;
    const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"/);
    const time = timeMatch ? new Date(timeMatch[1]) : null;
    if (!time || Number.isNaN(time.getTime())) continue;
    out.push({ text: plain, time: time.toISOString() });
  }
  return out;
}

/** اسم مستخدم تيليجرام فقط — يمنع حقن مسار / SSRF عبر PRIMARY_CHANNEL */
function assertTelegramUsername(username) {
  // تيليجرام: 5–32 حرف، يبدأ بحرف
  if (typeof username !== "string" || !/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username)) {
    throw new Error(`invalid channel username: ${String(username).slice(0, 40)}`);
  }
  return username;
}

export async function fetchChannelMessages(username) {
  const safe = assertTelegramUsername(username);
  const res = await fetch(`https://t.me/s/${safe}`, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`channel ${safe} HTTP ${res.status}`);
  return extractMessages(await res.text());
}

export function parseMessages(messages, config = loadConfig()) {
  return messages
    .map((m) => ({ time: m.time, ...parseMarketsFromText(m.text, config) }))
    .filter((p) => scoreParsed(p) > 0)
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

/** منشورات مقروءة من القناة الأساسية، وإذا ما بيها أسعار صالحة فمن الاحتياطية */
export async function fetchParsedMessages(env) {
  const config = loadConfig();
  const channels = [
    env.PRIMARY_CHANNEL || config.primary_channel,
    env.FALLBACK_CHANNEL || config.fallback_channel,
  ];
  const errors = [];
  for (const channel of channels) {
    try {
      const parsed = parseMessages(await fetchChannelMessages(channel), config);
      if (parsed.some((p) => coreScore(p) >= MIN_CORE)) return { source: channel, parsed, errors };
      errors.push(`${channel}: weak`);
    } catch (e) {
      errors.push(`${channel}: ${e.message || e}`);
    }
  }
  return { source: "none", parsed: [], errors };
}

/** أسعار البنك المركزي العراقي الرسمية من جدول صفحته الرئيسية: دينار لكل وحدة */
export async function fetchCbiRates() {
  const res = await fetch("https://cbi.iq/", { headers: { "User-Agent": UA, "Accept-Language": "ar,en" } });
  if (!res.ok) throw new Error(`cbi HTTP ${res.status}`);
  const html = await res.text();
  const rates = {};
  let goldOunce = null;
  const re = /<td>\s*[^<]+?\s*<\/td>\s*<td>\s*([A-Z]{3,4})\s*<\/td>\s*<td>\s*([\d.,]+)\s*<\/td>/g;
  let m;
  while ((m = re.exec(html))) {
    const value = Number(m[2].replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 0) continue;
    if (m[1] === "GOLD") goldOunce = value;
    else if (m[1] !== "SDR") rates[m[1]] = value;
  }
  if (!(rates.USD >= 1000 && rates.USD <= 2500)) throw new Error("cbi: USD row missing");
  return { rates, gold_ounce: goldOunce };
}

// التومان لكل 100 دولار، كما تنشره القناة: «التومان 23.370.000»
const TOMAN_MIN = 5_000_000;
const TOMAN_MAX = 200_000_000;

export function parseTomanPosts(messages) {
  const out = [];
  for (const msg of messages) {
    const m = msg.text.match(/التومان\s*[:：=]?\s*([\d.,٬]{7,})/);
    if (!m) continue;
    const value = Number(m[1].replace(/[.,٬]/g, ""));
    if (!Number.isFinite(value) || value < TOMAN_MIN || value > TOMAN_MAX) continue;
    out.push({ time: msg.time, per_100_usd: value });
  }
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

export async function fetchTomanPosts(env) {
  return parseTomanPosts(await fetchChannelMessages(env.TOMAN_CHANNEL || "dolar_iq"));
}

// اليورو بالسوق المحلي، كما تنشره نفس القناة: «اليورو 108.30 $» = 100 يورو بالدولار
const EURO_MIN = 80;
const EURO_MAX = 140;

export function parseEuroPosts(messages) {
  const out = [];
  for (const msg of messages) {
    const m = msg.text.match(/اليورو\s*[:：=]?\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*\$/);
    if (!m) continue;
    const value = Number(m[1].replace(",", "."));
    if (!Number.isFinite(value) || value < EURO_MIN || value > EURO_MAX) continue;
    out.push({ time: msg.time, usd_per_100_eur: value });
  }
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

/** قناة dolar_iq مرة وحدة: التومان واليورو */
export async function fetchDolarIqPosts(env) {
  const messages = await fetchChannelMessages(env.TOMAN_CHANNEL || "dolar_iq");
  return { toman: parseTomanPosts(messages), euro: parseEuroPosts(messages) };
}

/** Open Exchange Rates (الخطة المجانية: أساس الدولار، تحديث كل ساعة، 1000 طلب/شهر) */
export async function fetchOxrUsd(appId, date = null) {
  const endpoint = date ? `historical/${date}.json` : "latest.json";
  const res = await fetch(`https://openexchangerates.org/api/${endpoint}?app_id=${encodeURIComponent(appId)}`);
  const data = await res.json();
  if (!res.ok || data.error || !data.rates) {
    throw new Error(data.message || `oxr HTTP ${res.status}`);
  }
  return data;
}

export async function fetchOfficialUsd(apiKey) {
  if (!apiKey) return null;
  const url = `https://v6.exchangerate-api.com/v6/${apiKey}/latest/USD`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.result !== "success") {
    throw new Error(data["error-type"] || "api_failed");
  }
  return data;
}
