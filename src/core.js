// منطق الأسعار نفسه اللي جان بالسيرفر (worker/src/index.js) — بدون Cloudflare.
// التخزين: env.RATES = مخزن ملفات (state/*.json) بنفس واجهة get/put.
import { fetchCbiRates, fetchDolarIqPosts, fetchOfficialUsd, fetchOxrUsd } from "./scrape.js";
import { fetchAllSources } from "./sources.js";
import { baghdadDate, marketStateAsOf, per100Official } from "./parse.js";

const RATES_KEY = "latest_rates";
const HISTORY_KEY = "price_history";
const FX_KEY = "fx_history";
const CBI_KEY = "cbi_history";
const HISTORY_MAX_DAYS = 120;
const FX_MAX_DAYS = 120;
const FX_BACKFILL_MAX = 40;
const BAGHDAD_OFFSET_MS = 3 * 60 * 60 * 1000;
// سحب ExchangeRate-API أربع مرات يوميًا (UTC)
const OFFICIAL_HOURS_UTC = new Set([0, 6, 12, 18]);
// العملات اللي ترجع افتراضيًا ويا /history (باقي العملات عبر ?codes=)
const HISTORY_DEFAULT_CODES = [
  "USD", "IQD", "EUR", "TRY", "IRR", "AED", "SAR", "GBP", "JOD", "KWD", "EGP",
  "SYP", "LBP", "QAR", "BHD", "OMR", "CNY", "INR", "CHF", "CAD", "AUD", "JPY", "RUB",
];

/** allCodes=true: كل العملات (بدل ‎/history?codes=‎ بالسيرفر القديم) */
export function buildPublicHistory(history, fx, cbiHistory, daysLimit = HISTORY_MAX_DAYS, allCodes = false) {
  const codes = allCodes ? null : new Set(["USD", "IQD", ...HISTORY_DEFAULT_CODES]);
  const fxKeys = Object.keys(fx.days || {}).sort();
  const cbiKeys = Object.keys(cbiHistory.days || {}).sort();
  const days = (history.days || []).slice(-daysLimit).map((p) => {
    const k = latestKeyAtOrBefore(fxKeys, p.date);
    const ck = latestKeyAtOrBefore(cbiKeys, p.date);
    return {
      date: p.date,
      market_as_of: p.market_as_of ?? null,
      reference: p.reference ?? null,
      markets: p.markets || {},
      gold: p.gold ?? null,
      gold_city: p.gold_city ?? null,
      gold_as_of: p.gold_as_of ?? null,
      toman: p.toman ?? null,
      euro: p.euro ?? null,
      fx_date: k,
      fx: k ? pickCodes(fx.days[k], codes) : null,
      cbi: ck ? cbiHistory.days[ck] : null,
      cbi_date: ck,
    };
  });
  return { updated_at: history.updated_at || null, days };
}

async function readJson(env, key, fallback) {
  const raw = await env.RATES.get(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

function endOfBaghdadDay(date) {
  return new Date(Date.parse(`${date}T23:59:59.999Z`) - BAGHDAD_OFFSET_MS);
}

export function fxDateOf(official) {
  const t = Date.parse(official?.time_last_update_utc || "");
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}

function latestKeyAtOrBefore(sortedKeys, date) {
  let hit = null;
  for (const k of sortedKeys) {
    if (k <= date) hit = k;
    else break;
  }
  return hit;
}

function pickCodes(per100, codes) {
  if (!per100) return null;
  if (codes == null) return per100;
  const out = {};
  for (const c of codes) if (per100[c] != null) out[c] = per100[c];
  return out;
}

function goldValue(g) {
  return g?.price ?? g?.sell ?? g?.buy ?? null;
}

function latestPostAtOrBefore(posts, asOf) {
  const limit = new Date(asOf).getTime();
  let hit = null;
  for (const p of posts) {
    if (Date.parse(p.time) <= limit) hit = p;
    else break;
  }
  return hit;
}

function dayPoint(date, state, now) {
  const markets = {};
  for (const m of state.markets) {
    markets[m.id] = { buy: m.buy ?? null, sell: m.sell ?? null, updated_at: m.updated_at };
  }
  const g = state.gold?.[0];
  return {
    date,
    updated_at: now.toISOString(),
    market_as_of: state.published_at,
    reference: state.reference,
    markets,
    gold: goldValue(g),
    gold_city: g?.city ?? null,
    gold_as_of: g?.updated_at ?? null,
  };
}

function officialSlotFor(now, hourly, everyHours = 1) {
  const hour = now.getUTCHours();
  const slotHour = hourly
    ? hour - (hour % everyHours)
    : [...OFFICIAL_HOURS_UTC].reduce((a, b) => (Math.abs(b - hour) < Math.abs(a - hour) ? b : a));
  return `${now.toISOString().slice(0, 10)}T${String(slotHour).padStart(2, "0")}`;
}

// مع Open Exchange Rates نسحب كل ساعة (720 طلب/شهر من أصل 1000)، وبدونه 4 مرات/يوم
function shouldFetchOfficial(now, prev, force, hourly, everyHours) {
  if (force) return true;
  if (!prev?.official) return true;
  if (!hourly && !OFFICIAL_HOURS_UTC.has(now.getUTCHours())) return false;
  return prev.official_slot !== officialSlotFor(now, hourly, everyHours);
}

/** Open Exchange Rates أولاً إذا مفتاحه موجود، وإلا (أو إذا فشل) ExchangeRate-API */
async function fetchOfficial(env) {
  if (env.OXR_APP_ID) {
    try {
      const data = await fetchOxrUsd(env.OXR_APP_ID);
      return {
        base: "USD",
        provider: "oxr",
        per_100: per100Official(data.rates),
        time_last_update_utc: new Date(data.timestamp * 1000).toUTCString(),
        time_next_update_utc: null,
      };
    } catch {
      // ننزل للمزوّد الاحتياطي
    }
  }
  if (env.EXCHANGE_RATE_API_KEY) {
    try {
      const data = await fetchOfficialUsd(env.EXCHANGE_RATE_API_KEY);
      return {
        base: "USD",
        provider: "era",
        per_100: per100Official(data.conversion_rates),
        time_last_update_utc: data.time_last_update_utc || null,
        time_next_update_utc: data.time_next_update_utc || null,
      };
    } catch {
      // نبقى على آخر قيمة محفوظة
    }
  }
  return null;
}

export async function refreshAll(env, { forceOfficial = false } = {}) {
  const now = new Date();
  const today = baghdadDate(now);
  const [scrape, prev, history, fx, cbiHistory, dolarIq] = await Promise.all([
    fetchAllSources(env),
    readJson(env, RATES_KEY, null),
    readJson(env, HISTORY_KEY, { days: [] }),
    readJson(env, FX_KEY, { days: {} }),
    readJson(env, CBI_KEY, { days: {} }),
    fetchDolarIqPosts(env).catch(() => ({ toman: [], euro: [] })),
  ]);

  // أسعار البنك المركزي: مرة بالساعة تكفي (ينشرها مرة باليوم)
  const hourSlot = now.toISOString().slice(0, 13);
  let cbi = prev?.cbi || null;
  let cbiSlot = prev?.cbi_slot || null;
  if (!cbi || cbiSlot !== hourSlot || forceOfficial) {
    try {
      cbi = { ...(await fetchCbiRates()), fetched_at: now.toISOString() };
      cbiSlot = hourSlot;
      if (JSON.stringify(cbiHistory.days[today]) !== JSON.stringify(cbi.rates)) {
        cbiHistory.days[today] = cbi.rates;
        const keys = Object.keys(cbiHistory.days).sort();
        while (keys.length > FX_MAX_DAYS) delete cbiHistory.days[keys.shift()];
        await env.RATES.put(CBI_KEY, JSON.stringify(cbiHistory));
      }
    } catch {
      // نبقى على آخر جدول محفوظ
    }
  }

  const tomanPosts = dolarIq.toman;
  const euroPosts = dolarIq.euro;
  const latestEuro = euroPosts.at(-1) || null;
  const euro = latestEuro
    ? { usd_per_100_eur: latestEuro.usd_per_100_eur, updated_at: latestEuro.time }
    : prev?.euro || null;
  const latestToman = tomanPosts.at(-1) || null;
  const toman = latestToman
    ? { per_100_usd: latestToman.per_100_usd, updated_at: latestToman.time }
    : prev?.toman || null;

  let official = prev?.official || null;
  let officialSlot = prev?.official_slot || null;
  const hourly = Boolean(env.OXR_APP_ID);
  const everyHours = Math.max(1, Math.min(6, Number(env.OFFICIAL_EVERY_HOURS) || 1));
  if (shouldFetchOfficial(now, prev, forceOfficial, hourly, everyHours)) {
    const fetched = await fetchOfficial(env);
    if (fetched) {
      official = fetched;
      officialSlot = officialSlotFor(now, hourly, everyHours);
    }
  }

  // لقطة يومية لأسعار التحويل، مفتاحها تاريخ تحديث الـ API نفسه
  const fxDate = fxDateOf(official);
  if (fxDate && official?.per_100) {
    const stored = fx.days[fxDate];
    if (!stored || JSON.stringify(stored) !== JSON.stringify(official.per_100)) {
      fx.days[fxDate] = official.per_100;
      const keys = Object.keys(fx.days).sort();
      while (keys.length > FX_MAX_DAYS) delete fx.days[keys.shift()];
      await env.RATES.put(FX_KEY, JSON.stringify(fx));
    }
  }

  const parsed = scrape.parsed;
  const state = parsed.length ? marketStateAsOf(parsed, now) : null;
  const market = state ||
    prev?.market || { published_at: null, reference: null, markets: [], gold: [], remittances: [] };

  // السجل اليومي يُعاد بناؤه من المنشورات نفسها (إغلاق كل يوم بتوقيت بغداد)
  const byDate = new Map((Array.isArray(history.days) ? history.days : []).map((d) => [d.date, d]));
  if (parsed.length) {
    const first = baghdadDate(parsed[0].time);
    // يشمل يوم أول منشور — وإلا سجل فارغ إذا كل المنشورات «اليوم» فقط
    for (let d = first; d <= today; d = addDays(d, 1)) {
      const asOf = d === today ? now : endOfBaghdadDay(d);
      const s = marketStateAsOf(parsed, asOf);
      if (!s || !s.markets.length) continue;
      const point = dayPoint(d, s, now);
      const t = latestPostAtOrBefore(tomanPosts, asOf);
      point.toman = t?.per_100_usd ?? byDate.get(d)?.toman ?? null;
      const e = latestPostAtOrBefore(euroPosts, asOf);
      point.euro = e?.usd_per_100_eur ?? byDate.get(d)?.euro ?? null;
      // ما نضيّع أسعار محفوظة لهذا اليوم ما موجودة بالمنشورات الحالية
      // (مثل الكفاح المسترجع من أرشيف شفق نيوز، أو ذهب يوم ما بالأرشيف)
      const old = byDate.get(d);
      if (old) {
        point.markets = { ...(old.markets || {}), ...point.markets };
        if (point.gold == null && old.gold != null) {
          point.gold = old.gold;
          point.gold_city = old.gold_city ?? null;
          point.gold_as_of = old.gold_as_of ?? null;
        }
      }
      byDate.set(d, point);
    }
  }
  const days = [...byDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-HISTORY_MAX_DAYS);
  await env.RATES.put(HISTORY_KEY, JSON.stringify({ updated_at: now.toISOString(), days }));

  // إغلاق الجلسة اللي قبل جلسة آخر منشور؛ الأيام المنقولة بدون منشورات (الجمعة والعطل) ما تنحسب
  const sessionDate = market.published_at ? baghdadDate(market.published_at) : today;
  const isSession = (p) => !p.market_as_of || baghdadDate(p.market_as_of) === p.date;
  const yPoint = days.filter((p) => p.date < sessionDate && isSession(p)).at(-1) || null;
  // الذهب مرات ينزل بيوم غير يوم الدولار، فإغلاقه السابق يُحسب من يوم آخر سعر ذهب
  const goldAt = market.gold?.[0]?.updated_at;
  const goldDate = goldAt ? baghdadDate(goldAt) : sessionDate;
  const gPoint = days.filter((p) => p.date < goldDate && p.gold != null).at(-1) || null;
  const fxKeys = Object.keys(fx.days).sort();
  const fxPrevDate = fxDate ? fxKeys.filter((k) => k < fxDate).at(-1) || null : null;
  const cbiPrevDate = Object.keys(cbiHistory.days).sort().filter((k) => k < today).at(-1) || null;

  const payload = {
    updated_at: now.toISOString(),
    source: scrape.source,
    scrape_errors: scrape.errors,
    market,
    official,
    official_slot: officialSlot,
    fx_date: fxDate,
    cbi,
    cbi_slot: cbiSlot,
    toman,
    euro,
    previous: {
      date: yPoint?.date ?? null,
      markets: yPoint?.markets ?? {},
      gold: gPoint?.gold ?? null,
      toman: yPoint?.toman ?? null,
      euro: yPoint?.euro ?? null,
      fx_date: fxPrevDate,
      fx: fxPrevDate ? fx.days[fxPrevDate] : null,
      cbi_date: cbiPrevDate,
      cbi: cbiPrevDate ? cbiHistory.days[cbiPrevDate] : null,
    },
  };
  await env.RATES.put(RATES_KEY, JSON.stringify(payload));

  return { payload, history: { updated_at: now.toISOString(), days }, fx, cbiHistory };
}

export function publicRatesFromStored(stored) {
  if (!stored) return null;
  const market = stored.market || {};
  return {
    updated_at: stored.updated_at,
    market: {
      published_at: market.published_at ?? null,
      closed: market.closed === true,
      reference: market.reference ?? null,
      markets: market.markets || [],
      intraday: market.intraday || [],
      gold: market.gold || [],
      remittances: market.remittances || [],
    },
    official: stored.official
      ? {
          base: stored.official.base,
          per_100: stored.official.per_100,
          time_last_update_utc: stored.official.time_last_update_utc ?? null,
          date: stored.fx_date ?? null,
        }
      : null,
    cbi: stored.cbi
      ? { rates: stored.cbi.rates, gold_ounce: stored.cbi.gold_ounce ?? null, fetched_at: stored.cbi.fetched_at }
      : null,
    toman: stored.toman || null,
    euro: stored.euro || null,
    previous: stored.previous || null,
  };
}
