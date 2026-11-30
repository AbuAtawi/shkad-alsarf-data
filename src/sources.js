// كل مصادر أسعار السوق بمكان واحد، ويّا أرشيف وفحص متبادل:
//   1) قناة dollariraqi (والاحتياط al_borsaa): المدن، صيرفات بغداد، ذهب أربيل — عدة مرات باليوم.
//   2) وكالة شفق نيوز: بورصتا الكفاح والحارثية، صيرفات بغداد، أربيل (بيع وشراء) — الصبح والإغلاق.
// الأرشيف (state/posts_archive.json) يحفظ المنشورات 21 يوم، لأن RSS شفق يبدّل الأخبار خلال ساعات.
// الفحص المتبادل: منشور يبتعد أكثر من 3% عن باقي مصادر نفس اليوم ما ينحسب (غلط كتابة أو قراءة).
import { baghdadDate } from "./parse.js";
import { fetchParsedMessages } from "./scrape.js";
import { fetchShafaqPosts } from "./shafaq.js";

const ARCHIVE_KEY = "posts_archive";
const ARCHIVE_DAYS = 21;
const MAX_CROSS_DEVIATION = 0.03;

function medianSell(post) {
  const v = (post.markets || [])
    .map((m) => m.sell ?? m.buy)
    .filter((x) => x != null)
    .sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}

/**
 * يشيل المنشورات اللي تختلف كثير عن باقي منشورات نفس يوم بغداد (من كل المصادر).
 * لازم 3 منشورات أو أكثر باليوم حتى نعرف منو الغلطان؛ إذا أقل، نخليها ونسجل تنبيه بس.
 */
export function crossCheck(posts) {
  const dropped = [];
  const byDay = new Map();
  for (const p of posts) {
    const v = medianSell(p);
    if (v == null) continue;
    const d = baghdadDate(p.time);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(v);
  }
  const kept = posts.filter((p) => {
    const mine = medianSell(p);
    if (mine == null) return true;
    const values = [...byDay.get(baghdadDate(p.time))].sort((a, b) => a - b);
    const ref = values[Math.floor(values.length / 2)];
    const far = Math.abs(mine - ref) / ref > MAX_CROSS_DEVIATION;
    if (!far) return true;
    if (values.length < 3) {
      dropped.push(`(kept, only ${values.length} posts) ${p.source} ${p.time}: ${mine} vs ${ref}`);
      return true;
    }
    dropped.push(`${p.source} ${p.time}: ${mine} vs ${ref}`);
    return false;
  });
  return { kept, dropped };
}

function keyOf(p) {
  return `${p.source}|${p.time}`;
}

/** يدمج الجديد ويّا الأرشيف (الجديد يغلب بنفس المفتاح) ويحذف الأقدم من 21 يوم */
export function mergeArchive(archive, fresh, now = new Date()) {
  const map = new Map((archive || []).map((p) => [keyOf(p), p]));
  for (const p of fresh) map.set(keyOf(p), p);
  const cutoff = now.getTime() - ARCHIVE_DAYS * 86400000;
  return [...map.values()]
    .filter((p) => Date.parse(p.time) >= cutoff)
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

async function readArchive(env) {
  try {
    const raw = await env.RATES.get(ARCHIVE_KEY);
    const j = raw ? JSON.parse(raw) : null;
    return Array.isArray(j?.posts) ? j.posts : [];
  } catch {
    return [];
  }
}

/** بديل fetchParsedMessages: نفس الشكل {source, parsed, errors} */
export async function fetchAllSources(env) {
  const errors = [];
  const sources = [];
  const fresh = [];

  const channel = await fetchParsedMessages(env);
  errors.push(...channel.errors);
  if (channel.parsed.length) {
    sources.push(channel.source);
    for (const p of channel.parsed) fresh.push({ ...p, source: channel.source });
  }

  try {
    const shafaq = await fetchShafaqPosts();
    if (shafaq.length) sources.push("shafaq");
    fresh.push(...shafaq);
  } catch (e) {
    errors.push(`shafaq: ${e.message || e}`);
  }

  const archive = mergeArchive(await readArchive(env), fresh);
  await env.RATES.put(ARCHIVE_KEY, JSON.stringify({ posts: archive }));

  const { kept, dropped } = crossCheck(archive);
  for (const d of dropped) errors.push(`cross-check: ${d}`);
  return { source: sources.join("+") || "archive", parsed: kept, errors };
}
