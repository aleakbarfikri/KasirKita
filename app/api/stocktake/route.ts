import { requireAdmin, getAdminScope, authError } from "@/lib/server/auth-guard";
import { withDbTransaction } from "@/lib/server/data-store";
import { ok, fail, readLimitedJson } from "@/lib/server/http";
import { applyStocktake, stocktakeSchema } from "@/lib/server/stocktake";

export async function POST(request: Request) {
  try {
    const { user } = await requireAdmin();
    const { shopId } = await getAdminScope(user.id);
    const parsed = stocktakeSchema.safeParse(await readLimitedJson(request, 3_000_000));
    if (!parsed.success) return fail("Periksa kode SKU dan jumlah fisik. Gunakan bilangan bulat mulai dari 0.", 422);
    const updated = await withDbTransaction((db) => applyStocktake(db, shopId, user.id, parsed.data));
    return ok(updated);
  } catch (error) {
    const { message, status } = authError(error);
    return fail(message, status);
  }
}
