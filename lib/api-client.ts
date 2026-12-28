export type UserRole = "owner" | "admin" | "cashier";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  username?: string | null;
  displayUsername?: string | null;
  role?: UserRole;
  shopName?: string | null;
};

export type MeResponse = {
  user: SessionUser;
  session: unknown;
  shop?: ShopRecord | null;
  adminProfile?: AdminProfile | null;
};

export type ProfileUpdateResponse = {
  user: SessionUser;
  shop?: ShopRecord | null;
  changed: boolean;
};

export type ProductRecord = {
  id: string;
  shopId?: string;
  sku: string;
  extraSkus?: string[];
  name: string;
  price: number;
  costPrice: number;
  discountType?: "none" | "percent" | "amount";
  discountValue?: number;
  bulkPrices?: { quantity: number; total: number }[];
  stock?: number | null;
  photoUrl?: string | null;
  isActive?: boolean;
  shopName?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type PromoCodeRecord = {
  id: string;
  shopId: string;
  code: string;
  name: string;
  discountType: "percent" | "amount";
  discountValue: number;
  productIds: string[];
  productDiscounts?: { productId: string; discountType: "percent" | "amount"; discountValue: number }[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TransactionStatus = "pending" | "success" | "failed" | "cancelled";
export type PaymentMethod = "cash" | "qris_static" | "qris_pakasir" | "debt";

export type TransactionRecord = {
  id: string;
  onlineOrderNumber?: string;
  shopId?: string;
  cashierId?: string;
  paymentMethod: PaymentMethod;
  subtotal?: number;
  discountType?: "none" | "percent" | "amount";
  discountValue?: number;
  discountAmount?: number;
  promoCode?: string | null;
  promoDiscountAmount?: number;
  total: number;
  paidAmount?: number | null;
  changeAmount?: number | null;
  status: TransactionStatus;
  externalRef?: string | null;
  receiptToken?: string | null;
  note?: string | null;
  shopName?: string;
  cashierName?: string;
  costTotal?: number;
  grossProfit?: number;
  items?: Array<{
    id: string;
    productId?: string | null;
    sku: string;
    name: string;
    originalPrice?: number;
    price: number;
    costPrice?: number | null;
    discountAmount?: number;
    promoDiscountAmount?: number;
    quantity: number;
    subtotal: number;
  }>;
  createdAt: string;
  updatedAt?: string;
};

export type AuditLogRecord = {
  id: string;
  actorId: string;
  actorRole: UserRole;
  shopId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  message: string;
  metadata?: Record<string, unknown> | null;
  actorName: string;
  actorUsername?: string | null;
  adminId?: string | null;
  adminName?: string | null;
  shopName?: string | null;
  createdAt: string;
};

export type CashShiftRecord = {
  id: string;
  shopId: string;
  cashierId: string;
  cashierName?: string;
  openedAt: string;
  closedAt: string;
  transactionCount: number;
  cashSales: number;
  qrisStaticSales: number;
  qrisPakasirSales: number;
  debtSales: number;
  cancelledSales: number;
  grossSales: number;
  grossProfit: number;
  cashCounted?: number | null;
  cashDifference?: number | null;
  note?: string | null;
  createdAt: string;
};

export type DebtStatus = "open" | "partial" | "paid";

export type DebtRecord = {
  id: string;
  shopId?: string;
  adminId?: string;
  transactionId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  amount: number;
  paidAmount: number;
  status: DebtStatus;
  dueDate?: string | null;
  note?: string | null;
  createdAt: string;
  updatedAt?: string;
};

export type OwnerDebtRow = {
  debt: DebtRecord;
  shop: { id: string; name: string; address?: string | null };
  admin: SessionUser;
};

export type WithdrawalStatus = "pending" | "processed" | "completed" | "rejected";

export type WithdrawalRecord = {
  id: string;
  adminId: string;
  ownerId: string;
  amount: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  status: WithdrawalStatus;
  createdAt: string;
  processedAt?: string | null;
  completedAt?: string | null;
};

export type OwnerWithdrawalRow = {
  withdrawal: WithdrawalRecord;
  admin: SessionUser;
};

export type AdminProfile = {
  userId: string;
  ownerId: string;
  shopId: string;
  isActive: boolean;
  activeUntil?: string | null;
  planType?: "trial" | "basic" | "starter" | "pro" | "business";
  planStatus?: "trialing" | "active" | "expired" | "manual";
  trialStartedAt?: string | null;
  subscriptionStartedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type CashierProfile = {
  userId: string;
  adminId: string;
  ownerId: string;
  shopId: string;
  isActive: boolean;
  approvalStatus: "approved" | "pending" | "rejected";
  createdAt?: string;
  updatedAt?: string;
};

export type CashierRow = {
  cashier: SessionUser;
  profile: CashierProfile;
  shop: ShopRecord;
};

export type ShopRecord = {
  id: string;
  ownerId: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  onlineStoreSlug?: string | null;
  onlineStoreOpen?: boolean;
  qrisStaticImageUrl?: string | null;
};

export type BalanceRecord = {
  adminId: string;
  totalEarnedQrisApi: number;
  totalWithdrawn: number;
  updatedAt?: string;
};

export type OwnerAdminRow = {
  admin: SessionUser;
  profile: AdminProfile;
  shop: ShopRecord;
  balance?: BalanceRecord | null;
};

export type PaymentConfig = {
  id?: string;
  ownerId?: string;
  pakasirSlug?: string | null;
  pakasirApiKeyMasked?: string | null;
  pakasirApiKeyConfigured?: boolean;
  whatsappProvider?: string | null;
  whatsappApiKeyMasked?: string | null;
  whatsappApiKeyConfigured?: boolean;
  whatsappSender?: string | null;
  createdAt?: string;
  updatedAt?: string;
} | null;

export type BackupInfo = {
  id: string;
  reason: string;
  sizeBytes: number;
  createdAt: string;
};

export type RestoreBackupResponse = {
  backupBeforeRestore: BackupInfo;
  restoredAt: string;
  counts: {
    users: number;
    shops: number;
    products: number;
    transactions: number;
    debts: number;
  };
};

export type CheckoutItem = {
  productId?: string;
  sku?: string;
  name: string;
  originalPrice?: number;
  price: number;
  discountAmount?: number;
  manualDiscountType?: "none" | "percent" | "amount";
  manualDiscountValue?: number;
  quantity: number;
};

export type CheckoutPayload = {
  /** Preserved by the offline queue so a retry cannot create a second sale. */
  idempotencyKey?: string;
  paymentMethod: PaymentMethod;
  paidAmount?: number;
  discountType?: "none" | "percent" | "amount";
  discountValue?: number;
  promoCode?: string;
  note?: string;
  customerName?: string;
  customerPhone?: string;
  debtDueDate?: string;
  items: CheckoutItem[];
};

export type CheckoutResponse = {
  transaction: TransactionRecord;
  items: unknown[];
  debt?: DebtRecord | null;
  receipt?: ReceiptRecord;
  payment?: {
    provider: "pakasir";
    status: "pending";
    orderId: string;
    reference: string;
    amount: number;
    totalPayment?: number;
    fee?: number;
    qrString: string;
    qrImageDataUrl?: string;
    paymentUrl: string;
    expiredAt?: string | null;
    pollEveryMs: number;
  };
};

export type SubscriptionInvoiceRecord = {
  id: string;
  ownerId: string;
  adminId: string;
  planType: "basic" | "starter" | "pro" | "business";
  billingPeriod: "monthly" | "yearly";
  amount: number;
  provider: "pakasir";
  providerOrderId: string;
  status: "pending" | "paid" | "expired" | "failed";
  paymentUrl?: string | null;
  qrString?: string | null;
  qrImageDataUrl?: string | null;
  totalPayment?: number | null;
  fee?: number | null;
  expiredAt?: string | null;
  paidAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReceiptRecord = {
  transaction: {
    invoiceNumber: string;
    createdAt: string;
    paymentMethod: PaymentMethod;
    subtotal?: number;
    discountAmount?: number;
    promoCode?: string | null;
    promoDiscountAmount?: number;
    total: number;
    paidAmount?: number | null;
    changeAmount?: number | null;
    status: TransactionRecord["status"];
  };
  items: Array<Pick<CheckoutItem, "name" | "originalPrice" | "price" | "discountAmount" | "quantity"> & { subtotal?: number; promoDiscountAmount?: number }>;
  shop: {
    name: string;
    address?: string | null;
    phone?: string | null;
  };
  cashier: {
    name: string;
  };
  publicUrl?: string;
  pdfUrl?: string;
  showWatermark?: boolean;
  watermarkText?: string;
  settings: { paperWidth: "58mm" | "80mm"; logoDataUrl?: string | null; printCopies: 1 | 2; showQueueNumber: boolean; autoPrint: boolean };
  queueNumber?: number | null;
  onlineOrder?: { id: string; orderNumber: string; label: string; customerName: string; customerPhone: string; status: OnlineOrderStatus } | null;
};

export type OnlineOrderStatus = "pending_payment" | "paid" | "processing" | "ready" | "completed" | "cancelled" | "payment_failed";
export type OnlineOrderRecord = {
  id: string;
  orderNumber: string;
  publicToken: string;
  shopId: string;
  adminId: string;
  transactionId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  status: OnlineOrderStatus;
  paidAt?: string | null;
  invoiceEmailSentAt?: string | null;
  printedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  transaction: { id: string; total: number; status: TransactionStatus; createdAt: string };
  items: Array<{ id: string; name: string; quantity: number; price: number; subtotal: number }>;
  receipt?: ReceiptRecord | null;
};

type ApiEnvelope<T> = { ok: true; data: T } | { ok: false; error?: { message?: string; details?: unknown } };

export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  const controller = new AbortController();
  const timeoutMs = Number((init as RequestInit & { timeoutMs?: number }).timeoutMs ?? 12000);
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: "include",
      cache: "no-store",
      signal: init.signal ?? controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("Request timeout. Coba refresh halaman.", 408);
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }

  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T>;
  } catch {
    // Some auth endpoints can return an empty body. Keep a useful error below.
  }

  if (!response.ok || payload?.ok === false) {
    const message = payload && "error" in payload ? payload.error?.message : undefined;
    const details = payload && "error" in payload ? payload.error?.details : undefined;
    throw new ApiError(message || `Request failed with status ${response.status}`, response.status, details);
  }

  if (!payload || payload.ok !== true) {
    throw new ApiError("Invalid API response", response.status || 500);
  }

  return payload.data;
}

export const api = {
  me: () => apiFetch<MeResponse>("/api/me"),
  profile: {
    update: (body: { name?: string; email?: string; shopName?: string; shopAddress?: string; shopPhone?: string; onlineStoreSlug?: string; onlineStoreOpen?: boolean; currentPassword?: string; newPassword?: string; confirmPassword?: string }) =>
      apiFetch<ProfileUpdateResponse>("/api/profile", { method: "PATCH", body: JSON.stringify(body) }),
    requestEmailCode: (body: { email: string; currentPassword: string }) =>
      apiFetch<{ sent: boolean }>("/api/profile/email/request-code", { method: "POST", body: JSON.stringify(body) }),
    confirmEmail: (body: { email: string; code: string; currentPassword: string }) =>
      apiFetch<{ user: SessionUser }>("/api/profile/email/confirm", { method: "POST", body: JSON.stringify(body) }),
  },
  receiptSettings: {
    get: () => apiFetch<{ paperWidth: "58mm" | "80mm"; logoDataUrl?: string | null; printCopies: 1 | 2; showQueueNumber: boolean; autoPrint: boolean }>("/api/settings/receipt"),
    update: (body: { paperWidth: "58mm" | "80mm"; logoDataUrl?: string | null; printCopies: 1 | 2; showQueueNumber: boolean; autoPrint: boolean }) => apiFetch("/api/settings/receipt", { method: "PUT", body: JSON.stringify(body) }),
  },

  products: {
    list: (options?: { lowStock?: boolean }) => apiFetch<ProductRecord[]>(options?.lowStock ? "/api/products?lowStock=1" : "/api/products"),
    create: (body: Partial<ProductRecord>) => apiFetch<ProductRecord>("/api/products", { method: "POST", body: JSON.stringify(body) }),
    update: (id: string, body: Partial<ProductRecord>) => apiFetch<ProductRecord>(`/api/products/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    uploadPhoto: (id: string, file: File) => {
      const body = new FormData();
      body.append("photo", file, "product.webp");
      return apiFetch<{ product: ProductRecord; storedBytes: number }>(`/api/products/${id}/photo`, { method: "POST", body, timeoutMs: 30000 } as RequestInit & { timeoutMs: number });
    },
    removePhoto: (id: string) => apiFetch<ProductRecord>(`/api/products/${id}/photo`, { method: "DELETE" }),
    remove: (id: string) => apiFetch<ProductRecord>(`/api/products/${id}`, { method: "DELETE" }),
    importCsv: (file: File, replaceExistingStock = false) => {
      const body = new FormData();
      body.append("file", file);
      body.append("replaceExistingStock", String(replaceExistingStock));
      return apiFetch<{ created: number; updated: number; repairedTransactionItems: number; total: number }>("/api/products/import", { method: "POST", body, timeoutMs: 30000 } as RequestInit & { timeoutMs: number });
    },
    repairCosts: (file: File, apply: boolean) => {
      const body = new FormData();
      body.append("file", file);
      body.append("mode", apply ? "repair-apply" : "repair-preview");
      return apiFetch<{ matchedProducts: number; correctedProducts: number; repairedTransactionItems: number; skippedProducts: number; unmatchedRows: number }>("/api/products/import", { method: "POST", body, timeoutMs: 30000 } as RequestInit & { timeoutMs: number });
    },
  },

  promoCodes: {
    list: () => apiFetch<PromoCodeRecord[]>("/api/promo-codes"),
    lookup: (code: string) => apiFetch<PromoCodeRecord>(`/api/promo-codes/lookup?code=${encodeURIComponent(code)}`),
    create: (body: Omit<PromoCodeRecord, "id" | "shopId" | "createdAt" | "updatedAt">) => apiFetch<PromoCodeRecord>("/api/promo-codes", { method: "POST", body: JSON.stringify(body) }),
    update: (id: string, body: Partial<PromoCodeRecord>) => apiFetch<PromoCodeRecord>(`/api/promo-codes/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    remove: (id: string) => apiFetch<PromoCodeRecord>(`/api/promo-codes/${id}`, { method: "DELETE" }),
    importCsv: (file: File) => {
      const body = new FormData();
      body.append("file", file);
      return apiFetch<{ created: number; updated: number; total: number }>("/api/promo-codes/import", { method: "POST", body, timeoutMs: 30000 } as RequestInit & { timeoutMs: number });
    },
  },

  checkout: (body: CheckoutPayload) => {
    const idempotencyKey = body.idempotencyKey || crypto.randomUUID();
    return apiFetch<CheckoutResponse>("/api/pos/checkout", { method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ ...body, idempotencyKey }) });
  },
  subscription: {
    checkout: (body: { planType: "basic" | "starter" | "pro" | "business"; billingPeriod: "monthly" | "yearly" }) =>
      apiFetch<{ invoice: SubscriptionInvoiceRecord; payment: { qrImageDataUrl?: string; paymentUrl: string; totalPayment: number } }>("/api/subscription/checkout", { method: "POST", body: JSON.stringify(body) }),
    listInvoices: () => apiFetch<SubscriptionInvoiceRecord[]>("/api/subscription/invoices"),
    poll: (id: string) => apiFetch<{ invoice: SubscriptionInvoiceRecord; status: "pending" | "paid"; profile?: AdminProfile; providerStatus?: string }>(`/api/subscription/invoices/${id}`),
  },
  pollPakasir: (reference: string) => apiFetch<{ status: "pending" | "paid" | "failed" | "cancelled"; providerStatus?: string; warning?: string; transaction: TransactionRecord; receipt?: ReceiptRecord }>(`/api/pakasir/status/${reference}`),

  transactions: {
    list: (options?: { limit?: number }) => apiFetch<TransactionRecord[]>(options?.limit ? `/api/transactions?limit=${Math.max(1, Math.floor(options.limit))}` : "/api/transactions"),
    void: (id: string, body: { reason: string }) =>
      apiFetch<{ transaction: TransactionRecord; items: unknown[]; debt?: DebtRecord | null }>(`/api/transactions/${id}/void`, { method: "POST", body: JSON.stringify(body) }),
  },
  receipts: {
    get: (token: string) => apiFetch<ReceiptRecord>(`/api/receipts/${token}`),
  },
  onlineOrders: {
    list: () => apiFetch<OnlineOrderRecord[]>("/api/online-orders"),
    updateStatus: (id: string, status: "processing" | "ready" | "completed" | "cancelled") => apiFetch<OnlineOrderRecord>(`/api/online-orders/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
    markPrinted: (id: string) => apiFetch<OnlineOrderRecord>(`/api/online-orders/${id}/printed`, { method: "POST" }),
  },

  auditLogs: {
    list: () => apiFetch<AuditLogRecord[]>("/api/audit-logs"),
  },

  shifts: {
    list: () => apiFetch<CashShiftRecord[]>("/api/shifts"),
    close: (body: { cashCounted?: number | null; note?: string }) =>
      apiFetch<CashShiftRecord>("/api/shifts", { method: "POST", body: JSON.stringify(body) }),
  },

  debts: {
    list: () => apiFetch<DebtRecord[]>("/api/debts"),
    create: (body: { customerName: string; customerPhone?: string; amount: number; dueDate?: string; note?: string }) =>
      apiFetch<DebtRecord>("/api/debts", { method: "POST", body: JSON.stringify(body) }),
    pay: (id: string, body: { amount: number; note?: string }) =>
      apiFetch<{ debt: DebtRecord; payment: unknown }>(`/api/debts/${id}/pay`, { method: "POST", body: JSON.stringify(body) }),
  },

  withdrawals: {
    list: () => apiFetch<WithdrawalRecord[]>("/api/withdrawals"),
    create: (body: { amount: number; bankName: string; accountNumber: string; accountName: string; adminPassword: string }) =>
      apiFetch<WithdrawalRecord>("/api/withdrawals", { method: "POST", body: JSON.stringify(body) }),
  },
  cashiers: {
    list: () => apiFetch<CashierRow[]>("/api/admin/cashiers"),
    create: (body: { name: string; username: string; email: string; password: string }) =>
      apiFetch<CashierRow>("/api/admin/cashiers", { method: "POST", body: JSON.stringify(body) }),
    updatePassword: (id: string, body: { password: string }) =>
      apiFetch<CashierRow>(`/api/admin/cashiers/${id}/password`, { method: "PATCH", body: JSON.stringify(body) }),
  },

  owner: {
    admins: {
      list: () => apiFetch<OwnerAdminRow[]>("/api/owner/admins"),
      create: (body: { name: string; username: string; email: string; password: string; shopName: string; shopAddress?: string; shopPhone?: string; activeUntil?: string }) =>
        apiFetch<OwnerAdminRow>("/api/owner/admins", { method: "POST", body: JSON.stringify(body) }),
      update: (id: string, body: { name?: string; username?: string; email?: string; shopName?: string; shopAddress?: string; shopPhone?: string; qrisStaticImageUrl?: string; isActive?: boolean; activeUntil?: string | null; planType?: AdminProfile["planType"]; planStatus?: AdminProfile["planStatus"] }) =>
        apiFetch<OwnerAdminRow>(`/api/owner/admins/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
      deactivate: (id: string) => apiFetch<AdminProfile>(`/api/owner/admins/${id}`, { method: "DELETE" }),
      remove: (id: string, body: { ownerPassword: string }) =>
        apiFetch<{ deleted: boolean; adminId: string }>(`/api/owner/admins/${id}`, { method: "DELETE", body: JSON.stringify(body) }),
    },
    cashiers: {
      list: () => apiFetch<CashierRow[]>("/api/owner/cashiers"),
      approve: (id: string) => apiFetch<CashierRow>(`/api/owner/cashiers/${id}/approve`, { method: "POST" }),
    },
    paymentConfig: {
      get: () => apiFetch<PaymentConfig>("/api/owner/payment-config"),
      save: (body: { pakasirSlug?: string; pakasirApiKey?: string; whatsappProvider?: string; whatsappApiKey?: string; whatsappSender?: string }) => apiFetch<Exclude<PaymentConfig, null>>("/api/owner/payment-config", { method: "PUT", body: JSON.stringify(body) }),
    },
    withdrawals: {
      list: () => apiFetch<OwnerWithdrawalRow[]>("/api/owner/withdrawals"),
      complete: (id: string) => apiFetch<WithdrawalRecord>(`/api/owner/withdrawals/${id}/complete`, { method: "POST" }),
    },
    debts: {
      list: () => apiFetch<OwnerDebtRow[]>("/api/owner/debts"),
    },
    backups: {
      list: () => apiFetch<BackupInfo[]>("/api/owner/backups"),
      create: () => apiFetch<BackupInfo>("/api/owner/backups", { method: "POST" }),
      restore: (file: File) => {
        const body = new FormData();
        body.append("backup", file);
        return apiFetch<RestoreBackupResponse>("/api/owner/backups/restore", { method: "POST", body });
      },
    },
  },
};

export function paymentMethodLabel(method: PaymentMethod) {
  const map: Record<PaymentMethod, string> = {
    cash: "Tunai",
    qris_static: "QRIS Statis",
    qris_pakasir: "QRIS KasirKita",
    debt: "Hutang",
  };
  return map[method];
}

export function transactionStatusLabel(status: TransactionStatus) {
  const map: Record<TransactionStatus, string> = {
    pending: "Menunggu",
    success: "Sukses",
    failed: "Gagal",
    cancelled: "Dibatalkan",
  };
  return map[status];
}

export function withdrawalStatusLabel(status: WithdrawalStatus) {
  const map: Record<WithdrawalStatus, string> = {
    pending: "Menunggu",
    processed: "Diproses",
    completed: "Selesai",
    rejected: "Ditolak",
  };
  return map[status];
}

export function debtStatusLabel(status: DebtStatus) {
  const map: Record<DebtStatus, string> = {
    open: "Belum Lunas",
    partial: "Sebagian",
    paid: "Lunas",
  };
  return map[status];
}
