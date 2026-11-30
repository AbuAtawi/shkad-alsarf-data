// node --test test/sources.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseShafaqReport } from "../src/shafaq.js";
import { crossCheck, mergeArchive } from "../src/sources.js";

const [title, body] = readFileSync(new URL("./fixtures/shafaq_2026-11-30_close.txt", import.meta.url), "utf8")
  .split("\n");
const byId = (r) => Object.fromEntries(r.markets.map((m) => [m.id, m]));

test("Shafaq close report: bourse, Baghdad shops, Erbil", () => {
  const r = parseShafaqReport(title, body);
  const m = byId(r);
  assert.equal(r.source, "shafaq");
  assert.equal(r.closed, true);
  // الرقم الحالي 167450، مو رقم الصبح 167250
  assert.equal(m.kifah.sell, 167450);
  assert.equal(m.harthiya.sell, 167450);
  assert.deepEqual({ sell: m.baghdad_sarafeen.sell, buy: m.baghdad_sarafeen.buy }, { sell: 168000, buy: 167000 });
  assert.deepEqual({ sell: m.erbil.sell, buy: m.erbil.buy }, { sell: 167650, buy: 167550 });
});

test("Shafaq: numbers with commas, morning report is not closed", () => {
  const r = parseShafaqReport(
    "استقرار أسعار الدولار في بغداد واربيل",
    "قال مراسل الوكالة إن أسعار الدولار في بورصتي الكفاح والحارثية سجلت صباح اليوم 167,250 دينارا مقابل 100 دولار. وأشار إلى أن أسعار البيع في محال الصيرفة بالأسواق المحلية في بغداد بلغ سعر البيع 167,750 دينار، بينما سعر الشراء 166,750 دينار. وفي أربيل سجل سعر البيع 167,400 ديناراً وسعر الشراء 167,300 ديناراً.",
  );
  const m = byId(r);
  assert.equal(r.closed, false);
  assert.equal(m.kifah.sell, 167250);
  assert.equal(m.baghdad_sarafeen.buy, 166750);
  assert.equal(m.erbil.sell, 167400);
});

test("Shafaq: other dollar news is ignored", () => {
  assert.equal(parseShafaqReport("صادرات أنقرة سترتفع لـ16 مليار دولار", "العراق يمثل شريكاً تجارياً"), null);
  assert.equal(parseShafaqReport("سعر الذهب", "الكفاح"), null);
});

test("cross-check drops a post far from the other source the same day", () => {
  const mk = (source, time, v) => ({ source, time, markets: [{ id: "baghdad", sell: v }] });
  const posts = [
    mk("dollariraqi", "2026-11-30T08:55:00Z", 167100),
    mk("shafaq", "2026-11-30T13:23:00Z", 167450),
    mk("dollariraqi", "2026-11-30T12:00:00Z", 16710), // غلط كتابة (صفر ناقص) — ما يعبر حد القراءة أصلاً، بس للفحص
  ];
  posts[2].markets[0].sell = 187100; // أبعد من 3%
  const { kept, dropped } = crossCheck(posts);
  assert.equal(kept.length, 2);
  assert.equal(dropped.length, 1);
  assert.ok(!kept.some((p) => p.markets[0].sell === 187100));
});

test("cross-check keeps both when only two posts disagree (can't tell which is wrong)", () => {
  const mk = (source, time, v) => ({ source, time, markets: [{ id: "baghdad", sell: v }] });
  const { kept, dropped } = crossCheck([mk("dollariraqi", "2026-11-30T08:55:00Z", 167100), mk("shafaq", "2026-11-30T13:23:00Z", 187100)]);
  assert.equal(kept.length, 2);
  assert.equal(dropped.length, 1);
});

test("archive keeps 21 days and new posts win", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const old = { source: "shafaq", time: "2026-11-01T10:00:00Z", markets: [] };
  const a = { source: "shafaq", time: "2026-11-29T10:00:00Z", markets: [{ id: "kifah", sell: 1 }] };
  const a2 = { ...a, markets: [{ id: "kifah", sell: 2 }] };
  const merged = mergeArchive([old, a], [a2], now);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].markets[0].sell, 2);
});

test("the day comes from the channel; a Shafaq morning report doesn't hide the provinces", async () => {
  const { marketStateAsOf } = await import("../src/parse.js");
  const channel = {
    source: "dollariraqi", time: "2026-11-30T08:55:00Z", closed: false, gold: [], remittances: [],
    markets: [
      { id: "baghdad", group: "city", buy: null, sell: 167100 },
      { id: "basra", group: "city", buy: null, sell: 167100 },
      { id: "erbil", group: "city", buy: null, sell: 167350 },
    ],
  };
  const shafaqSameDay = { ...parseShafaqReport(title, body), time: "2026-11-30T13:23:00Z" };
  const shafaqNextMorning = { ...parseShafaqReport(title, body), time: "2026-12-01T07:30:00Z", closed: false };
  const s = marketStateAsOf([channel, shafaqSameDay, shafaqNextMorning], new Date("2026-12-01T08:00:00Z"));
  const ids = s.markets.map((m) => m.id);
  assert.equal(s.published_at, "2026-11-30T08:55:00Z");
  assert.ok(ids.includes("basra") && ids.includes("kifah"));
  // أربيل: آخر قيمة بنفس اليوم (شفق، بيها بيع وشراء)
  assert.equal(s.markets.find((m) => m.id === "erbil").buy, 167550);
  assert.equal(s.reference, "kifah");
  // ماكو قناة أبد ← شفق وحده يشتغل
  const alone = marketStateAsOf([shafaqNextMorning], new Date("2026-12-01T08:00:00Z"));
  assert.equal(alone.reference, "kifah");
});

test("euro from dolar_iq: «اليورو 108.30 $» = 100 euro in dollars", async () => {
  const { parseEuroPosts, parseTomanPosts } = await import("../src/scrape.js");
  const text = "بغداد                    166.800 🇮🇶\nالبصرة                   166.850 🌊\n\nالتومان           30.020.000 💵\nاليورو                     108.30 $💶\nhttps://t.me/dolar_iq 🔗";
  const msgs = [{ time: "2026-11-29T13:33:47Z", text }];
  assert.deepEqual(parseEuroPosts(msgs), [{ time: "2026-11-29T13:33:47Z", usd_per_100_eur: 108.3 }]);
  assert.equal(parseTomanPosts(msgs)[0].per_100_usd, 30020000);
  // أرقام برّا المدى ما تنقبل
  assert.deepEqual(parseEuroPosts([{ time: "x", text: "اليورو 10.5 $" }]), []);
});
