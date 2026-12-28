import { authError, getAdminScope, requireAuth } from "@/lib/server/auth-guard";
import { fail, ok, readJson } from "@/lib/server/http";
import { createId } from "@/lib/server/ids";
import { addAuditLog, now, readDb, withDbTransaction, type PromoCode } from "@/lib/server/data-store";
import { assertPromoProducts, promoCodeSchema, promoCsv, promoCsvHeaders } from "@/lib/server/promo-codes";
import { assertFeatureAllowed } from "@/lib/server/subscription";

export async function GET(request: Request) {
  try {
    const session = await requireAuth();
    if (session.user.role !== "admin") return fail("Hanya admin yang dapat mengelola kode diskon.", 403);
    const scope = await getAdminScope(session.user.id);
    const db = await readDb();
    const rows = db.promoCodes.filter((row) => row.shopId === scope.shopId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const format = new URL(request.url).searchParams.get("format");
    if (format === "csv" || format === "template") {
      const shopProducts = db.products.filter((product) => product.shopId === scope.shopId);
      const products = new Map(shopProducts.map((product) => [product.id, product]));
      const examples = shopProducts.filter((product) => product.isActive !== false).slice(0, 2);
      const csv = promoCsv([promoCsvHeaders, ...(format === "template"
        ? examples.length ? examples.map((product, index) => ["HARGAAGEN", "Harga Agen", "amount", index === 0 ? 1000 : 1500, product.sku, product.name, "ya"]) : [["HARGAAGEN", "Harga Agen", "amount", 1000, "", "", "ya"]]
        : rows.flatMap((promo) => promo.productIds.map((id) => {
          const rule = promo.productDiscounts?.find((entry) => entry.productId === id);
          return [promo.code, promo.name, rule?.discountType ?? promo.discountType, rule?.discountValue ?? promo.discountValue, products.get(id)?.sku ?? "", products.get(id)?.name ?? "", promo.isActive ? "ya" : "tidak"];
        })))]);
      return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${format === "template" ? "template" : "kode-diskon"}-kasirkita.csv"`, "Cache-Control": "private, no-store" } });
    }
    return ok(rows);
  } catch (error) { const { message, status } = authError(error); return fail(message, status); }
}

export async function POST(request: Request) {
  try {
    const session = await requireAuth();
    if (session.user.role !== "admin") return fail("Hanya admin yang dapat membuat kode diskon.", 403);
    const scope = await getAdminScope(session.user.id);
    const parsed = promoCodeSchema.parse(await readJson(request));
    assertFeatureAllowed(scope.adminProfile, "discounts");
    const created = await withDbTransaction((db) => {
      assertPromoProducts(db, scope.shopId, parsed.productIds);
      if (db.promoCodes.some((row) => row.shopId === scope.shopId && row.code === parsed.code)) throw Object.assign(new Error("Kode diskon sudah digunakan."), { status: 409 });
      const t = now();
      const promo: PromoCode = { ...parsed, id: createId("promo"), shopId: scope.shopId, createdAt: t, updatedAt: t };
      db.promoCodes.push(promo);
      addAuditLog(db, { actorId: session.user.id, actorRole: "admin", shopId: scope.shopId, action: "create_promo_code", entityType: "promo_code", entityId: promo.id, message: `Kode diskon ${promo.code} dibuat.` });
      return promo;
    });
    return ok(created, { status: 201 });
  } catch (error) { if (error instanceof Error && error.name === "ZodError") return fail("Kode, nilai diskon, dan produk pilihan harus valid.", 422, error); const { message, status } = authError(error); return fail(message, status); }
}
