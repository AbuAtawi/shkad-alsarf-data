import marketsConfig from "../markets.json" with { type: "json" };

const CORE_GROUPS = new Set(["city", "baghdad_bourse"]);
const EXTRA_GROUPS = new Set(["sarafeen", "iskan"]);
export const MIN_CORE = 3;
// سعر المرجع (بطاقة الدولار + جسر تحويل العملات) بالترتيب
const REFERENCE_ORDER = ["kifah", "harthiya", "samawal", "karada", "baghdad"];
// دينار لكل 100 دولار؛ أي رقم خارج هذا المدى خطأ قراءة
const PRICE_MIN = 100000;
const PRICE_MAX = 400000;
// أقصى ابتعاد مقبول عن وسيط أسعار نفس المنشور
const MAX_DEVIATION = 0.08;
const GOLD_MIN = 200000;
const GOLD_MAX = 5000000;
const BAGHDAD_OFFSET_MS = 3 * 60 * 60 * 1000;

export function loadConfig() {
  return marketsConfig;
}

export function baghdadDate(value) {
  return new Date(new Date(value).getTime() + BAGHDAD_OFFSET_MS).toISOString().slice(0, 10);
}

export function normalizeIqd(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/\s/g, "").replace(/,/g, "");
  if (!s || s === "-" || s === "—" || s === "صفر") return null;
  const num = Number(s);
  if (Number.isNaN(num)) return null;
  if (num < 10000) return Math.round(num * 100);
  return Math.round(num);
}

function normalizeGold(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/\s/g, "").replace(/,/g, "");
  if (!s) return null;
  const num = Number(s);
  if (Number.isNaN(num)) return null;
  if (num < 10000) return Math.round(num * 1000);
  return Math.round(num);
}

function displayName(labels) {
  for (const label of labels || []) {
    if (/[\u0600-\u06FF]/.test(label)) return label;
  }
  return (labels && labels[0]) || "";
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const patternCache = new Map();

function marketPatterns(label) {
  const cached = patternCache.get(label);
  if (cached) return cached;
  const esc = escapeRe(label);
  const patterns = {
    pipe: new RegExp(`${esc}\\s*[:\\-–]?\\s*([\\d.,]+)\\s*\\|\\s*([\\d.,]+)`, "i"),
    sellBuy: new RegExp(`${esc}\\s*[:\\-–]?\\s*([\\d.,]+)\\s*بيع\\s*[\\-–]?\\s*([\\d.,]+)\\s*شراء`, "i"),
    single: new RegExp(`${esc}\\s*[:\\-–]?\\s*([\\d.,]{3,})`, "i"),
  };
  patternCache.set(label, patterns);
  return patterns;
}

const SELL_LINE = /(?:سعر\s*)?البيع\s*[:：]?\s*([\d.,]+)/;
const BUY_LINE = /(?:سعر\s*)?الشراء\s*[:：]?\s*([\d.,]+)/;

function cleanLine(line) {
  return line
    .replace(/[^\p{L}\p{N}\s\-–.,:：]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * صيغة «السوق» بسطر، وتحته «سعر البيع: …» و«سعر الشراء: …».
 * لازم اسم السوق يبدي بيه السطر، حتى ما نلزم اسم مدينة مذكور بعنوان المنشور.
 */
function readLabeledLines(lines, labels) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const label = labels.find((l) => {
      if (line === l || line === `${l}:`) return true;
      if (!line.startsWith(`${l} `) && !line.startsWith(`${l}:`)) return false;
      // «بغداد – الصيرفات» سوق ثاني، مو «بغداد»
      return /^[\s:：]*[\d(]/.test(line.slice(l.length)) || /سعر|البيع|الشراء/.test(line.slice(l.length));
    });
    if (!label) continue;
    const rest = line.slice(label.length);
    let sell = null;
    let buy = null;
    const scan = [rest, ...lines.slice(i + 1, i + 4)];
    for (let j = 0; j < scan.length; j++) {
      const s = scan[j];
      if (j > 0 && !/سعر|البيع|الشراء/.test(s)) break;
      const sm = s.match(SELL_LINE);
      const bm = s.match(BUY_LINE);
      if (sm && sell == null) sell = normalizeIqd(sm[1]);
      if (bm && buy == null) buy = normalizeIqd(bm[1]);
    }
    if (sell != null || buy != null) return { buy, sell };
  }
  return null;
}

const sortedLabelsCache = new Map();

function sortedLabels(market) {
  let labels = sortedLabelsCache.get(market.id);
  if (!labels) {
    labels = [...market.labels].sort((a, b) => b.length - a.length);
    sortedLabelsCache.set(market.id, labels);
  }
  return labels;
}

function inBand(v) {
  return v != null && v >= PRICE_MIN && v <= PRICE_MAX;
}

function readMarket(cleaned, lines, market) {
  let buy = null;
  let sell = null;
  const labels = sortedLabels(market);
  let found = false;
  for (const label of labels) {
    const p = marketPatterns(label);
    let m = cleaned.match(p.pipe);
    if (m) {
      buy = normalizeIqd(m[1]);
      sell = normalizeIqd(m[2]);
      found = true;
      break;
    }
    m = cleaned.match(p.sellBuy);
    if (m) {
      sell = normalizeIqd(m[1]);
      buy = normalizeIqd(m[2]);
      found = true;
      break;
    }
  }
  if (!found) {
    const labeled = readLabeledLines(lines, labels);
    if (labeled) {
      ({ buy, sell } = labeled);
      found = true;
    }
  }
  if (!found) {
    for (const label of labels) {
      const m = cleaned.match(marketPatterns(label).single);
      if (m && !cleaned.slice(Math.max(0, m.index - 5), m.index + m[0].length + 15).includes("|")) {
        sell = normalizeIqd(m[1]);
        break;
      }
    }
  }
  if (!inBand(buy)) buy = null;
  if (!inBand(sell)) sell = null;
  if (buy != null && sell != null && buy > sell) [buy, sell] = [sell, buy];
  return { buy, sell };
}

function dropOutliers(markets) {
  const values = markets
    .map((m) => m.sell ?? m.buy)
    .filter((v) => v != null)
    .sort((a, b) => a - b);
  if (values.length < 3) return markets;
  const median = values[Math.floor(values.length / 2)];
  return markets.filter((m) => Math.abs((m.sell ?? m.buy) - median) / median <= MAX_DEVIATION);
}

function readGold(cleaned) {
  let m = cleaned.match(/مثقال\s*(?:ال)?ذهب[\s\S]*?شراء\s*([\d.,]+)\s*بيع\s*([\d.,]+)/i);
  if (m) {
    return { buy: normalizeGold(m[1]), sell: normalizeGold(m[2]), price: null, city: null };
  }
  m = cleaned.match(
    /مثقال\s*(?:ال)?ذهب\s*(?:ال)?عيار\s*21\s*(?:[-–]\s*([\u0600-\u06FF]+))?\s*(?:[=:]\s*)?([\d][\d.,]*)/i
  );
  if (m) {
    const cityRaw = m[1] || "";
    const city = /[اأ]رب[يی]ل/.test(cityRaw) ? "erbil" : /بغداد/.test(cityRaw) ? "baghdad" : null;
    return { buy: null, sell: null, price: normalizeGold(m[2]), city };
  }
  return null;
}

function goldInBand(v) {
  return v != null && v >= GOLD_MIN && v <= GOLD_MAX;
}

export function parseMarketsFromText(text, config = marketsConfig) {
  const cleaned = text.replace(/\u00a0/g, " ");
  const lines = cleaned.split("\n").map(cleanLine).filter(Boolean);
  const result = {
    source: "",
    closed: cleaned.includes("🔒"),
    markets: [],
    gold: [],
    remittances: [],
    raw_excerpt: cleaned.slice(0, 400),
  };

  const found = [];
  for (const market of config.markets || []) {
    const { buy, sell } = readMarket(cleaned, lines, market);
    if (buy == null && sell == null) continue;
    found.push({
      id: market.id,
      name: displayName(market.labels),
      group: market.group || "",
      buy,
      sell,
    });
  }
  result.markets = dropOutliers(found);

  for (const gold of config.gold || []) {
    if (gold.enabled === false) continue;
    const g = readGold(cleaned);
    if (!g) continue;
    const buy = goldInBand(g.buy) ? g.buy : null;
    const sell = goldInBand(g.sell) ? g.sell : null;
    const price = goldInBand(g.price) ? g.price : null;
    if (buy == null && sell == null && price == null) continue;
    result.gold.push({
      id: gold.id,
      name: displayName(gold.labels) || "مثقال 21",
      city: g.city,
      buy,
      sell,
      price,
    });
  }

  const remMap = [
    ["erbil_dubai_check", /دب[يىیـ]*\s*ص[كک]\s*[:=]?\s*([+\-]?\d+|صفر)?\s*ع[\s\S]*?([+\-]?\d+|صفر)?\s*ط/i],
    ["erbil_dubai_cash", /دب[يىیـ]*\s*[كک]اش\s*[:=]?\s*([+\-]?\d+|صفر)?\s*ع[\s\S]*?([+\-]?\d+|صفر)?\s*ط/i],
    ["erbil_turkey_istanbul", /(?:تركيا|ترکیا)\s*اسطنبول\s*[:=]?\s*([+\-]?\d+|صفر)?\s*ع[\s\S]*?([+\-]?\d+|صفر)?\s*ط/i],
  ];
  const idToName = Object.fromEntries(
    (config.remittances || []).map((r) => [r.id, displayName(r.labels)])
  );

  for (const [rid, pattern] of remMap) {
    const m = cleaned.match(pattern);
    if (!m) continue;
    let sellS = (m[1] || "").trim() || null;
    let buyS = (m[2] || "").trim() || null;
    if (sellS === "صفر") sellS = "0";
    if (buyS === "صفر") buyS = "0";
    result.remittances.push({
      id: rid,
      name: idToName[rid] || rid,
      sell_spread: sellS,
      buy_spread: buyS,
    });
  }

  return result;
}

export function scoreParsed(parsed) {
  return (parsed.markets?.length || 0) * 3 + (parsed.gold?.length || 0) + (parsed.remittances?.length || 0);
}

export function coreScore(parsed) {
  return (parsed.markets || []).filter((m) => CORE_GROUPS.has(m.group)).length;
}

/**
 * حالة السوق كما كانت عند لحظة asOf، من منشورات مرتبة زمنيًا (الأقدم أولًا).
 * الأسعار من يوم آخر منشور فيه أسعار فقط؛ لكل سوق نأخذ أحدث قيمة له بذلك اليوم.
 */
export function marketStateAsOf(parsed, asOf, config = marketsConfig) {
  const limit = new Date(asOf).getTime();
  const upto = parsed.filter((p) => Date.parse(p.time) <= limit);

  // اليوم يتحدد من القناة الأساسية؛ المصادر المساعدة (شفق نيوز: aux) تضيف لنفس اليوم بس،
  // حتى تقرير الصبح ما يبدّل اليوم ويخفي المحافظات. إذا ماكو منشور قناة أصلاً، ناخذ المساعد.
  let latest = null;
  for (let i = upto.length - 1; i >= 0; i--) {
    if (coreScore(upto[i]) > 0 && !upto[i].aux) {
      latest = upto[i];
      break;
    }
  }
  if (!latest) {
    for (let i = upto.length - 1; i >= 0; i--) {
      if (coreScore(upto[i]) > 0) {
        latest = upto[i];
        break;
      }
    }
  }

  const markets = new Map();
  const intraday = [];
  if (latest) {
    const day = baghdadDate(latest.time);
    for (let i = upto.length - 1; i >= 0; i--) {
      const msg = upto[i];
      if (baghdadDate(msg.time) !== day) {
        if (msg.time < latest.time) break;
        continue;
      }
      for (const m of msg.markets) {
        if (!markets.has(m.id)) markets.set(m.id, { ...m, updated_at: msg.time });
      }
      if (coreScore(msg) > 0) {
        const point = {};
        for (const m of msg.markets) point[m.id] = { buy: m.buy ?? null, sell: m.sell ?? null };
        intraday.unshift({ time: msg.time, markets: point });
      }
    }
  }

  let gold = [];
  for (let i = upto.length - 1; i >= 0; i--) {
    if (upto[i].gold?.length) {
      gold = upto[i].gold.map((g) => ({ ...g, updated_at: upto[i].time }));
      break;
    }
  }

  const remittances = new Map();
  for (let i = upto.length - 1; i >= 0; i--) {
    for (const r of upto[i].remittances || []) {
      if (!remittances.has(r.id)) remittances.set(r.id, { ...r, updated_at: upto[i].time });
    }
  }

  if (!markets.size && !gold.length && !remittances.size) return null;

  const order = (config.markets || []).map((m) => m.id);
  const list = [...markets.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const inLatest = new Set((latest?.markets || []).map((m) => m.id));
  // المرجع بترتيبه الثابت (الكفاح أول) من أسواق نفس اليوم، من أي مصدر
  const reference =
    REFERENCE_ORDER.find((id) => markets.has(id)) ||
    REFERENCE_ORDER.find((id) => inLatest.has(id)) ||
    list.find((m) => CORE_GROUPS.has(m.group))?.id ||
    null;

  return {
    published_at: latest?.time || null,
    closed: latest?.closed === true,
    reference,
    markets: list,
    intraday,
    gold,
    remittances: [...remittances.values()],
  };
}

export function per100Official(rates) {
  const out = {};
  for (const [code, value] of Object.entries(rates || {})) {
    if (typeof value === "number") out[code] = Math.round(value * 100 * 100) / 100;
  }
  return out;
}
