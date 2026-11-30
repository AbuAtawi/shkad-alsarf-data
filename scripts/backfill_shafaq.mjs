// مرة وحدة (من GitHub): يرجّع سعر بورصتي الكفاح والحارثية (وصيرفات بغداد إذا ناقصة) للأيام الفايتة
// من أرشيف قسم الاقتصاد بوكالة شفق نيوز. ما يغيّر أي سعر موجود — يملي الناقص بس.
//   node scripts/backfill_shafaq.mjs [2026-09-15] [60]
import { readFile, writeFile } from "node:fs/promises";
import { baghdadDate } from "../src/parse.js";
import { parseShafaqReport } from "../src/shafaq.js";

const since = process.argv[2] || "2026-09-15";
const maxPages = Number(process.argv[3] || 90);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const CATEGORY = "https://shafaq.com/ar/" + encodeURIComponent("اقتصـاد");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// بهدوء: الموقع يرجّع 429 إذا الطلبات سريعة — ننتظر ونعيد (نحترم Retry-After)
async function get(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.ok) return res.text();
    if (res.status !== 429 && res.status < 500) throw new Error(`${url}: HTTP ${res.status}`);
    const wait = Number(res.headers.get("retry-after")) || 20 * 2 ** attempt;
    console.error(`HTTP ${res.status}, ننتظر ${wait} ثانية`);
    await sleep(wait * 1000);
  }
  throw new Error(`${url}: كثرة طلبات`);
}

function entities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function text(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// 1) روابط تقارير الدولار من صفحات القسم
const links = new Set();
for (let page = 1; page <= maxPages; page++) {
  const html = await get(page === 1 ? CATEGORY : `${CATEGORY}?page=${page}`);
  for (const m of html.matchAll(/href="(\/ar\/[^"]+)"/g)) {
    const path = decodeURIComponent(m[1]);
    if (/الدولار|دولار/.test(path) && /بغداد|الكفاح|اربيل|ربيل/.test(path)) links.add(m[1]);
  }
  const dates = [...html.matchAll(/(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}/g)].map((m) => m[1]).sort();
  if (dates.length && dates[0] < since) break;
  await sleep(3000);
}
console.log(`لكينا ${links.size} رابط تقرير دولار`);

// 2) كل تقرير: العنوان والنص والوقت
const reports = [];
for (const path of links) {
  try {
    const html = await get("https://shafaq.com" + path);
    // العنوان بالصفحة ترميزه خربان؛ نستعمل اسم الرابط (فلترناه أصلاً على «الدولار»)
    const title = decodeURIComponent(path).split("/").pop().replace(/-/g, " ");
    const time =
      html.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1] ||
      html.match(/<meta property="article:published_time" content="([^"]+)"/)?.[1] ||
      html.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:[+-]\d{2}:?\d{2}|Z)?)/)?.[1];
    const t = Date.parse(time || "");
    if (!Number.isFinite(t)) continue;
    // نص الخبر داخل id="newsDetails" ومرمّز مرتين (&amp;#1588;)
    const details = html.match(/id="newsDetails"[^>]*>([\s\S]*?)<\/div>/)?.[1] || "";
    const body = text(entities(entities(details)));
    const parsed = parseShafaqReport(title, body);
    if (parsed && baghdadDate(new Date(t)) >= since) reports.push({ time: new Date(t).toISOString(), ...parsed });
  } catch (e) {
    console.error("skip", decodeURIComponent(path).slice(0, 60), e.message);
  }
  await sleep(2500);
}
reports.sort((a, b) => (a.time < b.time ? -1 : 1));
console.log(`قرينا ${reports.length} تقرير، من ${reports[0]?.time} لحد ${reports.at(-1)?.time}`);

// 3) نملي الناقص بسجل الأيام (آخر تقرير باليوم يغلب)
const path = "state/price_history.json";
const history = JSON.parse(await readFile(path, "utf8"));
const byDay = new Map();
for (const r of reports) byDay.set(baghdadDate(r.time), r);
let filled = 0;
for (const day of history.days) {
  const r = byDay.get(day.date);
  if (!r) continue;
  for (const m of r.markets) {
    if (day.markets[m.id]) continue;
    day.markets[m.id] = { buy: m.buy ?? null, sell: m.sell ?? null, updated_at: r.time };
    filled++;
  }
}
await writeFile(path, JSON.stringify(history) + "\n");
console.log(`✅ ملينا ${filled} سعر ناقص بـ ${byDay.size} يوم`);
