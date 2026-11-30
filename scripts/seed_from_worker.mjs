// مرة وحدة: ينقل السجل (120 يوم) من السيرفر القديم حتى المخططات ما تبدي فاضية.
// node scripts/seed_from_worker.mjs
import { mkdir, writeFile } from "node:fs/promises";

const BASE = "https://shkad-alsarf-worker.wild-star-9365.workers.dev";

async function get(path) {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

const rates = await get("/rates");
const codes = Object.keys(rates.official?.per_100 || {}).filter((c) => /^[A-Z]{3}$/.test(c));
const main = await get("/history?days=120");

// /history?codes= يقبل 40 عملة بالطلب
const fxDays = {};
const cbiDays = {};
for (let i = 0; i < codes.length; i += 38) {
  const batch = codes.slice(i, i + 38).join(",");
  const h = await get(`/history?days=120&codes=${batch}`);
  for (const d of h.days) {
    if (d.fx_date && d.fx) fxDays[d.fx_date] = { ...(fxDays[d.fx_date] || {}), ...d.fx };
    if (d.cbi_date && d.cbi) cbiDays[d.cbi_date] = d.cbi;
  }
}
// اليوم من /rates (كل العملات)
if (rates.official?.date && rates.official?.per_100) fxDays[rates.official.date] = rates.official.per_100;
if (rates.cbi?.rates) cbiDays[new Date(Date.parse(rates.cbi.fetched_at) + 3 * 3600e3).toISOString().slice(0, 10)] = rates.cbi.rates;

const days = main.days.map((d) => ({
  date: d.date,
  updated_at: main.updated_at,
  market_as_of: d.market_as_of ?? null,
  reference: d.reference ?? null,
  markets: d.markets || {},
  gold: d.gold ?? null,
  gold_city: d.gold_city ?? null,
  gold_as_of: d.gold_as_of ?? null,
  toman: d.toman ?? null,
}));

const latest = {
  updated_at: rates.updated_at,
  source: "seed",
  scrape_errors: [],
  market: rates.market,
  official: rates.official
    ? { base: "USD", provider: "seed", per_100: rates.official.per_100, time_last_update_utc: rates.official.time_last_update_utc }
    : null,
  official_slot: null,
  fx_date: rates.official?.date ?? null,
  cbi: rates.cbi,
  cbi_slot: null,
  toman: rates.toman,
  previous: rates.previous,
};

await mkdir("state", { recursive: true });
const w = (k, v) => writeFile(`state/${k}.json`, JSON.stringify(v) + "\n");
await w("price_history", { updated_at: main.updated_at, days });
await w("fx_history", { days: fxDays });
await w("cbi_history", { days: cbiDays });
await w("latest_rates", latest);
console.log(
  `✅ ${days.length} يوم أسعار، ${Object.keys(fxDays).length} يوم تحويل (${codes.length} عملة)، ${Object.keys(cbiDays).length} يوم بنك مركزي`,
);
