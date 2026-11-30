// node --test test/
// منشورات حقيقية من القناة (تشرين الثاني 2026) — الشكل الجديد: رقم واحد لكل مدينة («الأسعار عرض»)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseMarketsFromText } from "../src/parse.js";

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const byId = (r) => Object.fromEntries(r.markets.map((m) => [m.id, m]));

test("cities: one offer price each (sell), no buy", () => {
  const m = byId(parseMarketsFromText(fx("post_2026-11-30_full.txt")));
  assert.equal(m.baghdad.sell, 167100);
  assert.equal(m.baghdad.buy, null);
  assert.equal(m.erbil.sell, 167350);
  assert.equal(m.kirkuk.sell, 167450);
  assert.equal(m.duhok.sell, 167400);
  assert.equal(Object.keys(m).filter((k) => !k.startsWith("baghdad_")).length, 9);
});

test("Baghdad exchange shops: «البيع:» and «الشراء:» without «سعر»", () => {
  const m = byId(parseMarketsFromText(fx("post_2026-11-30_full.txt")));
  assert.deepEqual(
    { sell: m.baghdad_sarafeen.sell, buy: m.baghdad_sarafeen.buy },
    { sell: 167500, buy: 167000 },
  );
  // «بغداد – الصيرفات» ما يخرّب سعر «بغداد»
  assert.equal(m.baghdad.sell, 167100);
});

test("gold: number on the next line, no colon", () => {
  const r = parseMarketsFromText(fx("post_2026-11-30_full.txt"));
  assert.equal(r.gold.length, 1);
  assert.equal(r.gold[0].price, 892000);
  assert.equal(r.gold[0].city, "erbil");
});

test("post without exchange shops still reads gold", () => {
  const r = parseMarketsFromText(fx("post_2026-11-28_gold_no_sarafeen.txt"));
  assert.equal(r.gold[0].price, 890000);
  assert.equal(byId(r).baghdad_sarafeen, undefined);
  assert.equal(byId(r).baghdad.sell, 167000);
});

test("closed post with exchange shops", () => {
  const r = parseMarketsFromText(fx("post_2026-11-29_closed_sarafeen.txt"));
  assert.equal(r.closed, true);
  const m = byId(r);
  assert.equal(m.baghdad.sell, 166700);
  assert.deepEqual({ sell: m.baghdad_sarafeen.sell, buy: m.baghdad_sarafeen.buy }, { sell: 167000, buy: 166500 });
  assert.equal(r.gold.length, 0);
});

test("backup channel: city and price on one line, gold city on the next line", () => {
  const r = parseMarketsFromText(fx("borsaa_one_line.txt"));
  const m = byId(r);
  assert.equal(m.baghdad.sell, 169050);
  assert.equal(m.dohuk?.sell ?? m.duhok.sell, 169300);
  assert.deepEqual({ sell: m.baghdad_sarafeen.sell, buy: m.baghdad_sarafeen.buy }, { sell: 169250, buy: 168750 });
  assert.equal(r.gold[0].price, 987000);
  assert.equal(r.gold[0].city, "erbil");
});

test("old format still works: «سعر البيع» and «سعر الشراء»", () => {
  const text = "الكفاح\nسعر البيع: 157,450\nسعر الشراء: 157,400\nالحارثية\nسعر البيع: 157,400\nسعر الشراء: 157,350\nبغداد\nسعر البيع: 157,200\nسعر الشراء: 157,150";
  const m = byId(parseMarketsFromText(text));
  assert.deepEqual({ sell: m.kifah.sell, buy: m.kifah.buy }, { sell: 157450, buy: 157400 });
  assert.deepEqual({ sell: m.baghdad.sell, buy: m.baghdad.buy }, { sell: 157200, buy: 157150 });
});
