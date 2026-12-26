import assert from "node:assert/strict";
import test from "node:test";
import { defaultDb } from "../lib/server/data-store";
import { applyStocktake, stocktakeSchema } from "../lib/server/stocktake";
import { countOne, countTotals } from "../lib/stocktake";
import { matchesSku } from "../lib/product-sku";

function fixture() {
  const db = defaultDb();
  db.products = ["Kopi", "Gula", "Teh"].map((name, i) => ({
    id: String(i), name, sku: "SKU-" + i, price: 5000 + i * 2000, costPrice: 3000 + i * 1000,
    shopId: i === 2 ? "other" : "shop", isActive: true, createdAt: "old", updatedAt: "old", stock: 12,
  }));
  return db;
}

test("scan repeats add one unit, zero is explicit, omitted items and prices are preserved", () => {
  const db = fixture();
  const [a, b, c] = db.products;
  const original = structuredClone(db.products);
  const lines = countOne(countOne(countOne([], a), a), b);
  assert.deepEqual(countTotals(lines), { units: 3, cost: 10000, retail: 17000 });
  assert.deepEqual(db.products, original);
  lines[0].quantity = 0;
  applyStocktake(db, "shop", "admin", { action: "count", lines });
  assert.deepEqual([a.stock, b.stock, c.stock], [2, 0, 12]);
  assert.equal(a.price, 5000);
  assert.equal(b.costPrice, 4000);
  assert.equal(db.auditLogs.length, 1);
  assert.throws(() => applyStocktake(db, "shop", "admin", { action: "count", lines }));
});

test("a concurrent sale, another shop, duplicate rows or invalid counts cannot partially apply a count", () => {
  const db = fixture();
  const [a,b,c] = db.products;
  const lines = countOne(countOne([], b), a);
  b.stock = 9;
  for (const batch of [lines, countOne([lines[0]], c), [lines[0], lines[0]]]) {
    assert.throws(() => applyStocktake(db, "shop", "admin", { action: "count", lines: batch }));
    assert.equal(a.stock, 12);
  }
  for (const quantity of [-1, 0.5, "3", null]) {
    assert.equal(stocktakeSchema.safeParse({ action: "count", lines: [{ ...lines[0], quantity }] }).success, false);
  }
  assert.equal(db.auditLogs.length, 0);
});

test("linking keeps the old SKU and prices, blocks collisions, and allows removing only extra codes", () => {
  const db = fixture();
  const [a,b,c] = db.products;
  const original = structuredClone(a);
  const change = (action: "link" | "unlink", code: string, p = a) => applyStocktake(db, "shop", "admin",
    stocktakeSchema.parse({ action, code, id: p.id, version: p.updatedAt }));
  change("link", " 001a ");
  assert.ok(matchesSku(a, "001A"));
  assert.ok(matchesSku(a, "sku-0"));
  assert.throws(() => change("link", "001A", b));
  assert.throws(() => change("link", "SKU-1"));
  assert.throws(() => change("link", "123", c));
  assert.throws(() => change("unlink", "SKU-0"));
  change("unlink", "001a");
  assert.deepEqual(a, { ...original, updatedAt: a.updatedAt, extraSkus: [] });
});
