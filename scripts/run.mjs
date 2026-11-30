// يسحب الأسعار ويكتب الملفات العامة اللي يقراها التطبيق.
// يشتغل بـ GitHub Actions كل 15 دقيقة (أو يدوياً: node scripts/run.mjs).
//
//   state/*.json   ← ذاكرة السحب (السجل اليومي، أسعار التحويل، جدول البنك المركزي)
//   docs/rates.json, docs/history.json, docs/history_full.json ← يقراها التطبيق من GitHub Pages
//
// الملفات تنكتب بس إذا تغيّر محتواها، أو إذا مرّت ساعة (حتى التطبيق يعرف إن السحب شغال).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { buildPublicHistory, fxDateOf, publicRatesFromStored, refreshAll } from "../src/core.js";
import { validateRates, validateHistory } from "./validate.mjs";

const STATE_DIR = "state";
const DOCS_DIR = "docs";
const HEARTBEAT_MS = 60 * 60 * 1000;

/** نفس واجهة Cloudflare KV (get/put) بس على ملفات */
class FileKV {
  constructor(dir) {
    this.dir = dir;
    this.pending = new Map();
  }
  async get(key) {
    if (this.pending.has(key)) return this.pending.get(key);
    try {
      return await readFile(`${this.dir}/${key}.json`, "utf8");
    } catch {
      return null;
    }
  }
  async put(key, value) {
    this.pending.set(key, value);
  }
}

async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

/** المحتوى بدون أوقات السحب — حتى نعرف إذا تغيّر شي فعلاً */
function stable(obj) {
  return JSON.stringify(obj, (k, v) => (k === "updated_at" && v === obj?.updated_at) || k === "fetched_at" ? undefined : v);
}

function stableText(text) {
  if (!text) return null;
  try {
    return stable(JSON.parse(text));
  } catch {
    return null;
  }
}

function ageMs(text) {
  try {
    return Date.now() - Date.parse(JSON.parse(text).updated_at);
  } catch {
    return Infinity;
  }
}

async function writeIfChanged(path, obj, { heartbeat = false } = {}) {
  const old = await readText(path);
  const same = old != null && stableText(old) === stable(obj);
  if (same && !(heartbeat && ageMs(old) >= HEARTBEAT_MS)) return false;
  await writeFile(path, JSON.stringify(obj) + "\n");
  return true;
}

async function main() {
  await mkdir(STATE_DIR, { recursive: true });
  await mkdir(DOCS_DIR, { recursive: true });
  const kv = new FileKV(STATE_DIR);
  const env = {
    RATES: kv,
    OXR_APP_ID: process.env.OXR_APP_ID || "",
    EXCHANGE_RATE_API_KEY: process.env.EXCHANGE_RATE_API_KEY || "",
    OFFICIAL_EVERY_HOURS: process.env.OFFICIAL_EVERY_HOURS || "1",
  };

  const { payload, history, fx, cbiHistory } = await refreshAll(env);

  const rates = publicRatesFromStored(payload);
  if (rates?.official && rates.official.date == null) rates.official.date = payload.fx_date ?? fxDateOf(payload.official);
  const historyMain = buildPublicHistory(history, fx, cbiHistory);
  const historyFull = buildPublicHistory(history, fx, cbiHistory, undefined, true);

  // فحص قبل النشر: إذا الأرقام مو منطقية نبقى على آخر نسخة صحيحة
  const problems = [...validateRates(rates), ...validateHistory(historyMain)];
  if (problems.length) {
    console.error("❌ ما انتشر — الأرقام مو منطقية:\n- " + problems.join("\n- "));
    process.exitCode = 1;
    return;
  }

  const changed = [];
  if (await writeIfChanged(`${DOCS_DIR}/rates.json`, rates, { heartbeat: true })) changed.push("rates.json");
  if (await writeIfChanged(`${DOCS_DIR}/history.json`, historyMain)) changed.push("history.json");
  if (await writeIfChanged(`${DOCS_DIR}/history_full.json`, historyFull)) changed.push("history_full.json");

  // الذاكرة تنحفظ بس إذا تغيّر محتواها (مو كل 15 دقيقة)، أو وية تحديث الملفات العامة
  for (const [key, value] of kv.pending) {
    const path = `${STATE_DIR}/${key}.json`;
    const obj = JSON.parse(value);
    if (changed.length) {
      await writeFile(path, JSON.stringify(obj) + "\n");
    } else {
      await writeIfChanged(path, obj);
    }
  }

  const m = rates.market;
  const ref = m.markets.find((x) => x.id === m.reference) || m.markets[0];
  console.log(
    `✅ ${changed.length ? "تحدّث: " + changed.join(", ") : "ماكو تغيير"} | المصدر ${payload.source}` +
      ` | ${ref ? `${ref.name} ${ref.sell ?? "—"}` : "ماكو سوق"} | آخر منشور ${m.published_at}` +
      ` | ذهب ${m.gold?.[0]?.price ?? "—"} | رسمي ${rates.cbi?.rates?.USD ?? "—"}` +
      (payload.scrape_errors?.length ? ` | ملاحظات: ${payload.scrape_errors.join("; ")}` : ""),
  );
}

main().catch((e) => {
  console.error("❌", e?.stack || e);
  process.exitCode = 1;
});
