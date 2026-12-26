import { z } from "zod";
import { matchesSku, skuKey } from "../product-sku";
import { countTotals, isOutdated } from "../stocktake";
import { addAuditLog, now, type AppDb } from "./data-store";

export const countSchema = z.object({
  id: z.string().min(1), name: z.string(), version: z.string().min(1),
  expectedStock: z.number().int().nullable(), quantity: z.number().int().min(0).max(999999999),
  price: z.number().int().nonnegative(), costPrice: z.number().int().nonnegative(),
});

export const stocktakeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("count"), lines: z.array(countSchema).min(1).max(10000) }),
  z.object({ action: z.enum(["link", "unlink"]), id: z.string().min(1), version: z.string().min(1),
    code: z.string().trim().min(1).max(128).refine((s) => Array.from(s).every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127)) }),
]);

function conflict(message: string): never {
  throw Object.assign(new Error(message), { status: 409 });
}

export function applyStocktake(db: AppDb, shopId: string, actorId: string, input: z.infer<typeof stocktakeSchema>) {
  const products = db.products.filter((p) => p.shopId === shopId);
  const byId = new Map(products.map((p) => [p.id, p]));
  const actor = { shopId, actorId, actorRole: "admin" as const };
  if (input.action !== "count") {
    const product = byId.get(input.id);
    if (!product?.isActive || product.updatedAt !== input.version) conflict("Produk berubah. Muat ulang sebelum mengatur SKU.");
    const codes = product.extraSkus ?? [];
    if (input.action === "link") {
      if (products.some((p) => matchesSku(p, input.code))) conflict("Kode ini sudah digunakan. Muat ulang daftar produk.");
      product.extraSkus = [...codes, input.code];
    } else {
      const remaining = codes.filter((code) => skuKey(code) !== skuKey(input.code));
      if (remaining.length === codes.length) conflict("Hanya SKU tambahan yang bisa dilepas.");
      product.extraSkus = remaining;
    }
    product.updatedAt = now();
    addAuditLog(db, { ...actor, action: input.action + "_sku", entityType: "product", entityId: product.id,
      message: `SKU ${input.code} ${input.action === "link" ? "ditambahkan ke" : "dilepas dari"} ${product.name}.` });
    return [product];
  }

  if (new Set(input.lines.map((line) => line.id)).size !== input.lines.length) conflict("Produk duplikat di draf.");
  // Validate the complete batch before changing any stock, including in the local JSON store.
  const checked = input.lines.map((line) => {
    const product = byId.get(line.id);
    if (!product || isOutdated(line, product)) conflict(`${product?.name ?? "Produk"} berubah. Muat ulang dan hitung kembali baris yang ditandai.`);
    return { line, product };
  });
  const totals = countTotals(input.lines);
  if (!Object.values(totals).every(Number.isSafeInteger)) conflict("Nilai opname terlalu besar.");
  const timestamp = now();
  const changes = checked.map(({ line, product }) => {
    const before = product.stock ?? null;
    product.stock = line.quantity;
    product.updatedAt = timestamp;
    return { id: product.id, sku: product.sku, name: product.name, before, after: line.quantity };
  });
  addAuditLog(db, { ...actor, action: "stocktake", entityType: "product",
    message: `Stok opname selesai untuk ${changes.length} produk, ${totals.units} unit.`,
    metadata: { ...totals, changes } });
  return checked.map(({ product }) => product);
}
