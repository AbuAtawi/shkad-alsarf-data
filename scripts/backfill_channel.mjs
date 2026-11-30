// مرة وحدة (من GitHub، لأن التليگرام مسدود بالعراق):
// يقرا أرشيف القناة لورا ويرجّع الذهب وصيرفات بغداد للأيام اللي فاتت على السيرفر القديم
// (القناة غيّرت شكل منشوراتها بتشرين الثاني 2026 والقراءة القديمة ما فهمتها).
//   node scripts/backfill_channel.mjs [dollariraqi] [2026-09-15]
import { readFile, writeFile } from "node:fs/promises";
import { baghdadDate, marketStateAsOf } from "../src/parse.js";
import { extractMessages, parseMessages } from "../src/scrape.js";

const channel = process.argv[2] || "dollariraqi";
const since = process.argv[3] || "2026-09-15";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const BAGHDAD_OFFSET_MS = 3 * 3600 * 1000;

const messages = [];
let before = null;
for (let page = 0; page < 80; page++) {
  const url = `https://t.me/s/${channel}${before ? `?before=${before}` : ""}`;
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const html = await res.text();
  const ids = [...html.matchAll(/data-post="[^"/]+\/(\d+)"/g)].map((m) => Number(m[1]));
  if (!ids.length) break;
  messages.push(...extractMessages(html));
  before = Math.min(...ids);
  const oldest = messages.reduce((a, m) => (m.time < a ? m.time : a), messages[0]?.time ?? "");
  if (oldest && baghdadDate(oldest) < since) break;
  await new Promise((r) => setTimeout(r, 1200));
}
const unique = [...new Map(messages.map((m) => [m.time + m.text.slice(0, 40), m])).values()];
const parsed = parseMessages(unique);
console.log(`قرينا ${unique.length} منشور (${parsed.length} بيها أسعار) من ${parsed[0]?.time} لحد ${parsed.at(-1)?.time}`);

const path = "state/price_history.json";
const history = JSON.parse(await readFile(path, "utf8"));
let gold = 0;
let markets = 0;
for (const day of history.days) {
  const end = new Date(Date.parse(`${day.date}T23:59:59.999Z`) - BAGHDAD_OFFSET_MS);
  const s = marketStateAsOf(parsed, end);
  if (!s) continue;
  const g = s.gold?.[0];
  if (day.gold == null && g) {
    day.gold = g.price ?? g.sell ?? g.buy ?? null;
    day.gold_city = g.city ?? null;
    day.gold_as_of = g.updated_at ?? null;
    if (day.gold != null) gold++;
  }
  // أسواق ناقصة من نفس يوم الجلسة (مثل صيرفات بغداد)
  if (s.published_at && baghdadDate(s.published_at) === day.date) {
    for (const m of s.markets) {
      if (day.markets[m.id]) continue;
      day.markets[m.id] = { buy: m.buy ?? null, sell: m.sell ?? null, updated_at: m.updated_at };
      markets++;
    }
  }
}
await writeFile(path, JSON.stringify(history) + "\n");
console.log(`✅ رجّعنا الذهب لـ ${gold} يوم، و${markets} سعر سوق ناقص`);
