// وكالة شفق نيوز: تقرير الدولار اليومي (الصبح ووكت الإغلاق) — مصدر خبري ثاني مستقل عن القناة.
// مثال (30 تشرين الثاني 2026):
//   «أسعار الدولار في بورصتي الكفاح والحارثية ببغداد ارتفعت لتسجل 167450 ديناراً مقابل كل 100 دولار ...
//    أسعار البيع في محال الصيرفة بالأسواق المحلية في بغداد ... سعر البيع 168000 دينار ... سعر الشراء 167000 دينار.
//    وفي أربيل ... سعر البيع 167650 ديناراً لكل 100 دولار، وسعر الشراء 167550 ديناراً.»
export const SHAFAQ_RSS = "https://shafaq.com/rss/ar";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const PRICE_MIN = 100000;
const PRICE_MAX = 400000;
const NUM = "(\\d{3}[\\d,.]*|\\d{1,3}(?:[,.]\\d{3})+)";

function decode(s) {
  return s
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function toIqd(raw) {
  if (raw == null) return null;
  const n = Number(String(raw).replace(/[,.]/g, ""));
  return Number.isFinite(n) && n >= PRICE_MIN && n <= PRICE_MAX ? n : null;
}

function pair(m) {
  if (!m) return null;
  let sell = toIqd(m[1]);
  let buy = toIqd(m[2]);
  if (sell == null && buy == null) return null;
  if (buy != null && sell != null && buy > sell) [buy, sell] = [sell, buy];
  return { buy, sell };
}

/** يقرا تقرير دولار واحد. يرجّع null إذا النص مو تقرير أسعار. */
export function parseShafaqReport(title, body) {
  const text = `${title} ${body}`;
  if (!/الدولار/.test(title) || !/الكفاح/.test(text)) return null;
  const markets = [];

  // البورصة: أول رقم بعد «الكفاح والحارثية» هو السعر الحالي (الرقم الثاني «بعد أن سجلت صباح اليوم»)
  const bourse = text.match(new RegExp(`الكفاح\\s*و\\s*ال?حارثية[^\\d]{0,80}?${NUM}`));
  const bourseValue = toIqd(bourse?.[1]);
  if (bourseValue != null) {
    markets.push({ id: "kifah", name: "الكفاح", group: "baghdad_bourse", buy: null, sell: bourseValue });
    markets.push({ id: "harthiya", name: "الحارثية", group: "baghdad_bourse", buy: null, sell: bourseValue });
  }

  // محال الصيرفة ببغداد
  const shops = pair(
    text.match(
      new RegExp(`محال\\s*الصيرفة[^]{0,160}?بغداد[^]{0,120}?سعر\\s*البيع\\s*${NUM}[^]{0,80}?سعر\\s*الشراء\\s*${NUM}`),
    ),
  );
  if (shops) markets.push({ id: "baghdad_sarafeen", name: "بغداد – الصيرفات", group: "sarafeen", ...shops });

  // أربيل
  const erbil = pair(
    text.match(new RegExp(`(?:وفي|في)\\s*[أا]ربيل[^]{0,160}?سعر\\s*البيع\\s*${NUM}[^]{0,80}?سعر\\s*الشراء\\s*${NUM}`)),
  );
  if (erbil) markets.push({ id: "erbil", name: "أربيل", group: "city", ...erbil });

  if (!markets.length) return null;
  return {
    source: "shafaq",
    aux: true,
    closed: /الإغلاق|إغلاق\s*التداول/.test(title + " " + body.slice(0, 200)),
    markets,
    gold: [],
    remittances: [],
  };
}

/** تقارير الدولار من آخر 25 خبر بـ RSS شفق نيوز (الأقدم أولاً) */
export async function fetchShafaqPosts() {
  const res = await fetch(SHAFAQ_RSS, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`shafaq HTTP ${res.status}`);
  const xml = await res.text();
  const out = [];
  for (const item of xml.split("<item>").slice(1)) {
    const title = decode(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "");
    const body = decode(item.match(/<description>([\s\S]*?)<\/description>/)?.[1] || "");
    const date = Date.parse(item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "");
    if (!Number.isFinite(date)) continue;
    const parsed = parseShafaqReport(title, body);
    if (!parsed) continue;
    const link = decode(item.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "");
    out.push({ time: new Date(date).toISOString(), link, ...parsed });
  }
  return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}
