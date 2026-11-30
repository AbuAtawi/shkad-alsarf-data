// فحص الملفات العامة قبل النشر. إذا طلع خطأ، التطبيق يبقى على آخر نسخة صحيحة.
// يدوياً: node scripts/validate.mjs
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const USD_MIN = 100000; // دينار لكل 100 دولار
const USD_MAX = 400000;

export function validateRates(r) {
  const p = [];
  if (!r || typeof r !== "object") return ["rates: مو JSON"];
  if (!Date.parse(r.updated_at)) p.push("rates.updated_at ناقص");
  const m = r.market;
  if (!m || !Array.isArray(m.markets)) return [...p, "rates.market.markets ناقص"];
  if (m.markets.length < 3) p.push(`أسواق قليلة: ${m.markets.length}`);
  for (const x of m.markets) {
    for (const k of ["buy", "sell"]) {
      const v = x[k];
      if (v != null && !(v >= USD_MIN && v <= USD_MAX)) p.push(`${x.id}.${k} = ${v} برّا المدى`);
    }
    if (x.buy == null && x.sell == null) p.push(`${x.id}: بلا سعر`);
  }
  if (m.reference && !m.markets.some((x) => x.id === m.reference)) p.push(`السوق المرجع ${m.reference} مو موجود`);
  const usd = r.cbi?.rates?.USD;
  if (usd != null && !(usd >= 1000 && usd <= 2500)) p.push(`الرسمي ${usd} برّا المدى`);
  if (r.official?.per_100 && !(r.official.per_100.IQD > 0)) p.push("official.per_100.IQD ناقص");
  for (const g of m.gold || []) {
    const v = g.price ?? g.sell ?? g.buy;
    if (v != null && !(v >= 200000 && v <= 5000000)) p.push(`ذهب ${v} برّا المدى`);
  }
  return p;
}

export function validateHistory(h) {
  const p = [];
  if (!h || !Array.isArray(h.days)) return ["history.days ناقص"];
  let prev = "";
  for (const d of h.days) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) p.push(`تاريخ غلط: ${d.date}`);
    if (d.date <= prev) p.push(`ترتيب الأيام غلط عند ${d.date}`);
    prev = d.date;
  }
  return p;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rates = JSON.parse(await readFile("docs/rates.json", "utf8"));
  const history = JSON.parse(await readFile("docs/history.json", "utf8"));
  const full = JSON.parse(await readFile("docs/history_full.json", "utf8"));
  const problems = [...validateRates(rates), ...validateHistory(history), ...validateHistory(full)];
  if (problems.length) {
    console.error("❌\n- " + problems.join("\n- "));
    process.exit(1);
  }
  console.log(`✅ الملفات سليمة (${rates.market.markets.length} سوق، ${history.days.length} يوم)`);
}
