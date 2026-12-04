/**
 * Item search suggestions: every match is returned (no cap), best first.
 * Run from client/: `node --test tests/match-items.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchItems } from "../src/lib/matchItems.ts";

const names = (list) => list.map((x) => x.name);

test("returns every match, not the first 50", () => {
  const stock = Array.from({ length: 1200 }, (_, i) => ({ name: `Art paper ${i + 1}` }));
  assert.equal(matchItems(stock, "art", (x) => x.name).length, 1200);
  assert.equal(matchItems(stock, "", (x) => x.name).length, 1200);
});

test("names starting with the text first, then a word, then anywhere", () => {
  const stock = [{ name: "Matte art card" }, { name: "Cartridge" }, { name: "Art card 300 GSM" }, { name: "Smart vinyl" }];
  assert.deepEqual(names(matchItems(stock, "art", (x) => x.name)), ["Art card 300 GSM", "Matte art card", "Cartridge", "Smart vinyl"]);
});

test("case-insensitive; no match gives nothing", () => {
  const stock = [{ name: "A3 Synthetic 200 GSM SS" }];
  assert.equal(matchItems(stock, "SYNTH", (x) => x.name).length, 1);
  assert.equal(matchItems(stock, "vinyl", (x) => x.name).length, 0);
});
