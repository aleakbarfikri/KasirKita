import assert from "node:assert/strict";
import test from "node:test";
import { promoSavings } from "../lib/promo-pricing";
import { posItemTotal } from "../lib/pos-item-pricing";
import { parsePromoCsv, promoCodeSchema, promoCsv, promoCsvHeaders } from "../lib/server/promo-codes";

test("promo applies only to selected products and caps nominal discount per line", () => {
  const items = [{ productId: "milk", quantity: 2, subtotal: 10000 }, { productId: "bread", quantity: 1, subtotal: 7000 }, { productId: null, quantity: 1, subtotal: 5000 }];
  assert.equal(promoSavings({ discountType: "percent", discountValue: 10, productIds: ["milk"] }, items), 1000);
  assert.equal(promoSavings({ discountType: "amount", discountValue: 6000, productIds: ["milk"] }, items), 10000);
  assert.equal(promoSavings({ discountType: "percent", discountValue: 10, productIds: ["other"] }, items), 0);
});

test("one promo code applies different discounts to its selected products", () => {
  const promo = promoCodeSchema.parse({
    code: "HARGAAGEN", name: "Harga Agen", discountType: "amount", discountValue: 1000,
    productIds: ["milk", "bread"], isActive: true,
    productDiscounts: [
      { productId: "milk", discountType: "amount", discountValue: 1000 },
      { productId: "bread", discountType: "percent", discountValue: 20 },
    ],
  });
  assert.equal(promoSavings(promo, [
    { productId: "milk", quantity: 2, subtotal: 10000 },
    { productId: "bread", quantity: 1, subtotal: 7000 },
    { productId: "other", quantity: 1, subtotal: 5000 },
  ]), 3400);
  assert.equal(promoSavings({ ...promo, productDiscounts: [{ productId: "milk", discountType: "amount", discountValue: 6000 }, { productId: "bread", discountType: "amount", discountValue: 9000 }] }, [
    { productId: "milk", quantity: 2, subtotal: 10000 }, { productId: "bread", quantity: 1, subtotal: 7000 },
  ]), 17000);
});

test("manual item, package price, and promo all reduce the checkout total once", () => {
  const promo = { discountType: "amount" as const, discountValue: 1000, productIds: ["milk"] };
  const packageTotal = posItemTotal(13500, 2, [{ quantity: 2, total: 26000 }]);
  const afterManual = posItemTotal(13500, 2, [{ quantity: 2, total: 26000 }], "amount", 500);
  const afterPromo = afterManual - promoSavings(promo, [{ productId: "milk", quantity: 2, subtotal: afterManual }]);
  assert.equal(packageTotal, 26000);
  assert.equal(afterManual, 25000);
  assert.equal(afterPromo, 23000);
});

test("promo CSV export includes product names and can be imported with quoted names and repeated code rows", () => {
  const csv = promoCsv([promoCsvHeaders, ["HEMAT10", "Promo; Pilihan", "percent", 10, "SKU-01", "Kopi; Sachet", "ya"], ["HEMAT10", "Promo; Pilihan", "amount", 1500, "SKU-02", "Teh Manis", "ya"]]);
  const rows = parsePromoCsv(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.sku), ["SKU-01", "SKU-02"]);
  assert.equal(rows[0].name, "Promo; Pilihan");
  assert.equal(rows[0].productName, "Kopi; Sachet");
  assert.deepEqual(rows.map((row) => [row.discountType, row.discountValue]), [["percent", 10], ["amount", 1500]]);
  assert.doesNotThrow(() => promoCodeSchema.parse({ ...rows[0], productIds: ["milk", "bread"], productDiscounts: rows.map((row, index) => ({ productId: index ? "bread" : "milk", discountType: row.discountType, discountValue: row.discountValue })) }));
  assert.equal(parsePromoCsv('kode,nama,tipe_diskon,nilai_diskon,sku_produk,nama_barang,aktif\nHEMAT10,"Promo, Pilihan",percent,10,SKU-01,"Kopi, Sachet",ya')[0].productName, "Kopi, Sachet");
  assert.throws(() => parsePromoCsv(csv.replace("SKU-02", "")), /tidak valid/);
});

test("old promo CSV without nama_barang remains importable", () => {
  const rows = parsePromoCsv("kode;nama;tipe_diskon;nilai_diskon;sku_produk;aktif\nHEMAT10;Promo Lama;amount;2000;SKU-01;ya");
  assert.equal(rows[0].sku, "SKU-01");
  assert.equal(rows[0].productName, "");
});
