import { authError, getAdminScope, requirePosUser } from "@/lib/server/auth-guard";
import { fail, ok } from "@/lib/server/http";
import { readDb } from "@/lib/server/data-store";
import { findPromo } from "@/lib/server/promo-codes";

export async function GET(request: Request) {
  try {
    const session = await requirePosUser();
    const scope = await getAdminScope(session.user.id);
    const code = new URL(request.url).searchParams.get("code")?.trim() ?? "";
    if (!code) return fail("Masukkan kode diskon.", 422);
    const promo = findPromo(await readDb(), scope.shopId, code);
    if (!promo) return fail("Kode diskon tidak ditemukan atau tidak aktif.", 404);
    return ok(promo);
  } catch (error) { const { message, status } = authError(error); return fail(message, status); }
}
