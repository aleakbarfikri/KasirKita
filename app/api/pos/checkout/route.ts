import { authError, getAdminScope, requirePosUser } from "@/lib/server/auth-guard";
import { fail, ok, readJson } from "@/lib/server/http";
import { createId } from "@/lib/server/ids";
import { applySuccessfulTransactionStock } from "@/lib/server/inventory";
import { createPakasirQris } from "@/lib/server/pakasir";
import { buildReceipt } from "@/lib/server/receipt";
import { checkoutSchema } from "@/lib/server/validators";
import { addAuditLog, now, withDbTransaction, type Debt, type PaymentConfig, type Transaction, type TransactionItem } from "@/lib/server/data-store";
import { assertFeatureAllowed, assertMonthlyTransactionLimit } from "@/lib/server/subscription";
import { paymentCredentials, protectPaymentConfig } from "@/lib/server/payment-secrets";
import { recordSuccessfulSale } from "@/lib/server/financial-ledger";
import { manualItemDiscount, posItemTotal } from "@/lib/pos-item-pricing";
import { promoSavings } from "@/lib/promo-pricing";
import { findPromo } from "@/lib/server/promo-codes";

function calculateDiscount(subtotal: number, type: "none" | "percent" | "amount" = "none", value = 0) {
  const safeSubtotal = Math.max(0, Math.round(subtotal));
  const safeValue = Math.max(0, Math.round(value || 0));
  if (type === "percent") return Math.min(safeSubtotal, Math.round(safeSubtotal * Math.min(safeValue, 100) / 100));
  if (type === "amount") return Math.min(safeSubtotal, safeValue);
  return 0;
}

export async function POST(request: Request) {
  try {
    const session = await requirePosUser();
    const scope = await getAdminScope(session.user.id);
    const body = checkoutSchema.parse(await readJson(request));
    if ((body.discountType === "percent" || body.discountType === "amount") && (body.discountValue ?? 0) > 0) assertFeatureAllowed(scope.adminProfile, "discounts");
    if (body.promoCode) assertFeatureAllowed(scope.adminProfile, "discounts");
    if (body.items.some((item) => item.manualDiscountType !== "none" && item.manualDiscountValue > 0)) assertFeatureAllowed(scope.adminProfile, "discounts");
    if (body.paymentMethod === "qris_pakasir") assertFeatureAllowed(scope.adminProfile, "qrisPakasir");
    if (body.paymentMethod === "debt") assertFeatureAllowed(scope.adminProfile, "debts");

    const paidAmount = body.paidAmount ?? 0;
    const transactionId = createId("trx");
    const receiptToken = createId("rcpt");
    const origin = new URL(request.url).origin;
    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null;

    if (body.paymentMethod === "debt" && !body.customerName) return fail("Customer name is required for debt transaction", 422);
    if (idempotencyKey && !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) return fail("Idempotency-Key tidak valid.", 422);

    const atomic = await withDbTransaction((db) => {
      const existing = idempotencyKey ? db.transactions.find((row) => row.shopId === scope.shopId && row.idempotencyKey === idempotencyKey) : null;
      if (existing) {
        const existingItems = db.transactionItems.filter((item) => item.transactionId === existing.id);
        return {
          replayed: true as const,
          result: { transaction: existing, items: existingItems, receipt: buildReceipt(db, existing, origin), replayed: true },
          pakasirConfig: null,
        };
      }

      const currentProfile = db.adminProfiles.find((row) => row.userId === scope.adminId);
      if (!currentProfile) throw Object.assign(new Error("Profil admin tidak ditemukan."), { status: 404 });
      assertMonthlyTransactionLimit(db, currentProfile);

      const items: TransactionItem[] = body.items.map((item) => {
        const product = item.productId ? db.products.find((row) => row.id === item.productId && row.shopId === scope.shopId) : null;
        const basePrice = product ? Math.max(0, Math.round(product.price) - calculateDiscount(product.price, product.discountType, product.discountValue)) : item.price;
        const manualDiscount = manualItemDiscount(basePrice, item.manualDiscountType, item.manualDiscountValue);
        return {
          id: createId("trxi"), transactionId, productId: item.productId ?? null,
          sku: item.sku?.trim() || `ITEM-${Date.now().toString().slice(-8)}`,
          name: item.name, originalPrice: item.originalPrice ?? item.price,
          price: Math.max(0, basePrice - manualDiscount), costPrice: product?.costPrice ?? 0,
          discountAmount: Math.max(0, (item.originalPrice ?? item.price) - basePrice) + manualDiscount,
          quantity: item.quantity,
          subtotal: posItemTotal(basePrice, item.quantity, product?.bulkPrices, item.manualDiscountType, item.manualDiscountValue),
        };
      });
      const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0);
      const promo = body.promoCode ? findPromo(db, scope.shopId, body.promoCode) : null;
      if (body.promoCode && !promo) throw Object.assign(new Error("Kode diskon tidak ditemukan atau tidak aktif."), { status: 422 });
      const promoLineDiscounts = items.map((item) => promoSavings(promo, [{ productId: item.productId, quantity: item.quantity, subtotal: item.subtotal }]));
      const promoDiscountAmount = promoLineDiscounts.reduce((sum, amount) => sum + amount, 0);
      items.forEach((item, index) => { if (promoLineDiscounts[index] > 0) item.promoDiscountAmount = promoLineDiscounts[index]; });
      if (promo && promoDiscountAmount === 0) throw Object.assign(new Error("Kode diskon tidak berlaku untuk barang dalam keranjang."), { status: 422 });
      const discountAmount = promoDiscountAmount + calculateDiscount(subtotal - promoDiscountAmount, body.discountType, body.discountValue);
      const total = Math.max(0, subtotal - discountAmount);
      if (body.paymentMethod === "cash" && paidAmount < total) throw Object.assign(new Error("Cash paid amount cannot be lower than total"), { status: 422 });

      const pakasirConfig: PaymentConfig | null = body.paymentMethod === "qris_pakasir"
        ? db.paymentConfigs.find((row) => row.ownerId === scope.ownerId) ?? null
        : null;
      if (pakasirConfig) protectPaymentConfig(pakasirConfig);
      const credentials = paymentCredentials(pakasirConfig);
      if (body.paymentMethod === "qris_pakasir" && (!credentials.pakasirSlug || !credentials.pakasirApiKey)) {
        throw Object.assign(new Error("Slug dan API Key Pakasir belum diisi. Buka Owner > API Config terlebih dahulu."), { status: 422 });
      }

      const t = now();
      const externalRef = body.paymentMethod === "qris_pakasir" ? transactionId : null;
      const status = body.paymentMethod === "qris_pakasir" ? "pending" : "success";
      const transaction: Transaction = {
        id: transactionId,
        shopId: scope.shopId,
        cashierId: session.user.id,
        paymentMethod: body.paymentMethod,
        subtotal,
        discountType: body.discountType ?? "none",
        discountValue: body.discountValue ?? 0,
        discountAmount,
        promoCode: promo?.code ?? null,
        promoDiscountAmount,
        total,
        paidAmount: body.paymentMethod === "cash" ? paidAmount : null,
        changeAmount: body.paymentMethod === "cash" ? paidAmount - total : null,
        status,
        externalRef,
        receiptToken,
        idempotencyKey,
        note: body.note ?? null,
        createdAt: t,
        updatedAt: t,
      };

      if (body.paymentMethod === "qris_pakasir") applySuccessfulTransactionStock(db, scope.shopId, items, { validateOnly: true });
      else applySuccessfulTransactionStock(db, scope.shopId, items);

      let debt: Debt | null = null;
      if (body.paymentMethod === "debt") {
        debt = {
          id: createId("debt"),
          shopId: scope.shopId,
          adminId: scope.adminId,
          transactionId,
          customerName: body.customerName!,
          customerPhone: body.customerPhone ?? null,
          amount: total,
          paidAmount: 0,
          status: "open",
          dueDate: body.debtDueDate ? new Date(body.debtDueDate).toISOString() : null,
          note: body.note ?? null,
          createdAt: t,
          updatedAt: t,
        };
        db.debts.push(debt);
      }

      db.transactions.push(transaction);
      db.transactionItems.push(...items);
      if (transaction.status === "success") {
        recordSuccessfulSale(db, transaction, { ownerId: scope.ownerId, adminId: scope.adminId });
      }
      addAuditLog(db, {
        actorId: session.user.id,
        actorRole: session.user.role === "cashier" ? "cashier" : "admin",
        shopId: scope.shopId,
        action: "create_transaction",
        entityType: "transaction",
        entityId: transactionId,
        message: `${session.user.name || session.user.username || "Kasir"} membuat transaksi ${body.paymentMethod} senilai ${total}.`,
        metadata: { paymentMethod: body.paymentMethod, subtotal, discountAmount, promoCode: promo?.code, promoDiscountAmount, total, itemCount: items.length, status },
      });
      if (debt) {
        addAuditLog(db, {
          actorId: session.user.id,
          actorRole: session.user.role === "cashier" ? "cashier" : "admin",
          shopId: scope.shopId,
          action: "create_debt",
          entityType: "debt",
          entityId: debt.id,
          message: `Hutang baru dicatat untuk ${debt.customerName} senilai ${debt.amount}.`,
          metadata: { transactionId, customerPhone: debt.customerPhone },
        });
      }

      return {
        replayed: false as const,
        result: { transaction, items, debt, receipt: buildReceipt(db, transaction, origin) },
        pakasirConfig: credentials,
      };
    });

    if (atomic.replayed) return ok(atomic.result);

    if (body.paymentMethod === "qris_pakasir") {
      try {
        const pakasir = await createPakasirQris({
          slug: atomic.pakasirConfig!.pakasirSlug!,
          apiKey: atomic.pakasirConfig!.pakasirApiKey!,
          orderId: transactionId,
          amount: atomic.result.transaction.total,
        });
        return ok({
          ...atomic.result,
          payment: {
            provider: "pakasir",
            status: "pending",
            orderId: transactionId,
            reference: transactionId,
            amount: atomic.result.transaction.total,
            totalPayment: pakasir.totalPayment,
            fee: pakasir.fee,
            qrString: pakasir.qrString,
            qrImageDataUrl: pakasir.qrImageDataUrl,
            paymentUrl: pakasir.paymentUrl,
            expiredAt: pakasir.expiredAt,
            pollEveryMs: 3000,
          },
        }, { status: 201 });
      } catch (error) {
        await withDbTransaction((db) => {
          const row = db.transactions.find((trx) => trx.id === transactionId && trx.status === "pending");
          if (row) {
            row.status = "failed";
            row.note = error instanceof Error ? error.message : "Gagal membuat transaksi Pakasir";
            row.updatedAt = now();
          }
        });
        return fail(error instanceof Error ? error.message : "Gagal membuat transaksi Pakasir", 502);
      }
    }

    return ok(atomic.result, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.name === "ZodError") return fail("Invalid checkout payload. SKU item boleh kosong, tetapi nama, harga, dan quantity wajib valid.", 422, error);
    const { message, status } = authError(error);
    return fail(message, status);
  }
}
