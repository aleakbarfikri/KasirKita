import { authError, getAdminScope, requireAuth } from "@/lib/server/auth-guard";
import { fail, ok } from "@/lib/server/http";
import { createId } from "@/lib/server/ids";
import { addAuditLog, now, withDbTransaction, type PromoCode } from "@/lib/server/data-store";
import { parsePromoCsv, promoCodeSchema } from "@/lib/server/promo-codes";
import { assertFeatureAllowed } from "@/lib/server/subscription";
import { productCodes, skuKey } from "@/lib/product-sku";

export async function POST(request: Request) {
  try {
    const session = await requireAuth();
    if (session.user.role !== "admin") return fail("Hanya admin yang dapat mengimpor kode diskon.", 403);
    const scope = await getAdminScope(session.user.id);
    assertFeatureAllowed(scope.adminProfile, "discounts");
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !/\.csv$/i.test(file.name)) return fail("Pilih file CSV kode diskon.", 422);
    if (file.size > 2_000_000) return fail("Ukuran CSV maksimal 2 MB.", 422);
    const rows = parsePromoCsv(await file.text());
    if (!rows.length) return fail("CSV belum berisi kode diskon.", 422);
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) {
      const group = grouped.get(row.code);
      if (group) group.push(row);
      else grouped.set(row.code, [row]);
    }
    const result = await withDbTransaction((db) => {
      const bySku = new Map<string, typeof db.products[number] | null>();
      for (const product of db.products) {
        if (product.shopId !== scope.shopId || product.isActive === false) continue;
        for (const value of productCodes(product)) {
          const key = skuKey(value);
          bySku.set(key, bySku.has(key) ? null : product);
        }
      }
      let created = 0; let updated = 0;
      for (const [code, group] of Array.from(grouped.entries())) {
        const first = group[0];
        if (group.some((row) => row.name !== first.name || row.isActive !== first.isActive)) throw Object.assign(new Error(`Kode ${code}: nama promo dan status aktif harus sama di setiap baris.`), { status: 422 });
        const productDiscounts = group.map((row) => {
          const product = bySku.get(skuKey(row.sku));
          if (product === null) throw Object.assign(new Error(`SKU ${row.sku} ambigu. Periksa inventaris terlebih dahulu.`), { status: 422 });
          if (!product) throw Object.assign(new Error(`SKU ${row.sku} untuk kode ${code} tidak ditemukan atau tidak aktif.`), { status: 422 });
          if (row.productName && row.productName.trim().toLocaleLowerCase("id-ID") !== product.name.trim().toLocaleLowerCase("id-ID")) throw Object.assign(new Error(`SKU ${row.sku}: nama_barang harus sama dengan nama produk di inventaris (${product.name}).`), { status: 422 });
          return { productId: product.id, discountType: row.discountType, discountValue: row.discountValue };
        });
        const productIds = productDiscounts.map((rule) => rule.productId);
        if (new Set(productIds).size !== productIds.length) throw Object.assign(new Error(`Kode ${code}: satu SKU hanya boleh muncul sekali.`), { status: 422 });
        const existing = db.promoCodes.find((promo) => promo.shopId === scope.shopId && promo.code === code);
        if (existing) {
          const included = new Set(productIds);
          const previous = new Map(existing.productDiscounts?.map((rule) => [rule.productId, rule]));
          for (const productId of existing.productIds) {
            if (included.has(productId)) continue;
            productIds.push(productId);
            productDiscounts.push(previous.get(productId) ?? {
              productId, discountType: existing.discountType, discountValue: existing.discountValue,
            });
          }
        }
        const parsed = promoCodeSchema.parse({ ...first, productIds, productDiscounts });
        if (existing) { Object.assign(existing, parsed, { updatedAt: now() }); updated++; }
        else { const t = now(); const promo: PromoCode = { ...parsed, id: createId("promo"), shopId: scope.shopId, createdAt: t, updatedAt: t }; db.promoCodes.push(promo); created++; }
      }
      addAuditLog(db, { actorId: session.user.id, actorRole: "admin", shopId: scope.shopId, action: "import_promo_codes", entityType: "promo_code", message: `Impor kode diskon: ${created} baru, ${updated} diperbarui.` });
      return { created, updated, total: grouped.size };
    });
    return ok(result);
  } catch (error) { if (error instanceof Error && error.name === "ZodError") return fail("Isi CSV kode diskon tidak valid.", 422, error); const { message, status } = authError(error); return fail(message, status); }
}
