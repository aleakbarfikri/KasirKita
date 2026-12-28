import { authError, getAdminScope, requireAuth } from "@/lib/server/auth-guard";
import { fail, ok, readJson } from "@/lib/server/http";
import { addAuditLog, now, withDbTransaction } from "@/lib/server/data-store";
import { assertPromoProducts, promoCodeSchema } from "@/lib/server/promo-codes";
import { assertFeatureAllowed } from "@/lib/server/subscription";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth();
    if (session.user.role !== "admin") return fail("Hanya admin yang dapat mengubah kode diskon.", 403);
    const scope = await getAdminScope(session.user.id);
    const { id } = await params;
    const parsed = promoCodeSchema.parse(await readJson(request));
    assertFeatureAllowed(scope.adminProfile, "discounts");
    const updated = await withDbTransaction((db) => {
      const row = db.promoCodes.find((promo) => promo.id === id && promo.shopId === scope.shopId);
      if (!row) throw Object.assign(new Error("Kode diskon tidak ditemukan."), { status: 404 });
      assertPromoProducts(db, scope.shopId, parsed.productIds);
      if (db.promoCodes.some((promo) => promo.shopId === scope.shopId && promo.code === parsed.code && promo.id !== id)) throw Object.assign(new Error("Kode diskon sudah digunakan."), { status: 409 });
      Object.assign(row, parsed, { updatedAt: now() });
      addAuditLog(db, { actorId: session.user.id, actorRole: "admin", shopId: scope.shopId, action: "update_promo_code", entityType: "promo_code", entityId: id, message: `Kode diskon ${row.code} diperbarui.` });
      return row;
    });
    return ok(updated);
  } catch (error) { if (error instanceof Error && error.name === "ZodError") return fail("Kode, nilai diskon, dan produk pilihan harus valid.", 422, error); const { message, status } = authError(error); return fail(message, status); }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireAuth();
    if (session.user.role !== "admin") return fail("Hanya admin yang dapat menghapus kode diskon.", 403);
    const scope = await getAdminScope(session.user.id);
    const { id } = await params;
    const removed = await withDbTransaction((db) => {
      const index = db.promoCodes.findIndex((promo) => promo.id === id && promo.shopId === scope.shopId);
      if (index < 0) throw Object.assign(new Error("Kode diskon tidak ditemukan."), { status: 404 });
      const [row] = db.promoCodes.splice(index, 1);
      addAuditLog(db, { actorId: session.user.id, actorRole: "admin", shopId: scope.shopId, action: "delete_promo_code", entityType: "promo_code", entityId: id, message: `Kode diskon ${row.code} dihapus.` });
      return row;
    });
    return ok(removed);
  } catch (error) { const { message, status } = authError(error); return fail(message, status); }
}
