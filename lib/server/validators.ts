import { z } from "zod";

export function normalizeUsername(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}


const bulkPricesSchema = z.array(z.object({
  quantity: z.number().int().min(2).max(1000),
  total: z.number().int().min(0).safe(),
})).max(20).refine((offers) => new Set(offers.map((offer) => offer.quantity)).size === offers.length, "Jumlah paket tidak boleh duplikat.");

export const productSchema = z.object({
  sku: z.string().trim().optional().or(z.literal("")),
  name: z.string().min(2),
  price: z.coerce.number().int().min(0),
  costPrice: z.coerce.number().int().min(0).default(0),
  discountType: z.enum(["none", "percent", "amount"]).optional().default("none"),
  discountValue: z.coerce.number().int().min(0).optional().default(0),
  bulkPrices: bulkPricesSchema.optional().default([]),
  stock: z.coerce.number().int().min(0).optional().nullable(),
  photoUrl: z.string().max(2_000_000).optional().or(z.literal("")),
  isActive: z.boolean().optional(),
});

export const updateProductSchema = productSchema.partial();

export const cartItemSchema = z.object({
  productId: z.string().optional(),
  sku: z.string().trim().optional().or(z.literal("")),
  name: z.string().min(1),
  originalPrice: z.coerce.number().int().min(0).optional(),
  price: z.coerce.number().int().min(0),
  discountAmount: z.coerce.number().int().min(0).optional(),
  manualDiscountType: z.enum(["none", "percent", "amount"]).optional().default("none"),
  manualDiscountValue: z.coerce.number().int().min(0).max(1_000_000_000).optional().default(0),
  quantity: z.coerce.number().int().min(1),
});

export const checkoutSchema = z.object({
  paymentMethod: z.enum(["cash", "qris_static", "qris_pakasir", "debt"]),
  paidAmount: z.coerce.number().int().min(0).optional(),
  discountType: z.enum(["none", "percent", "amount"]).optional().default("none"),
  discountValue: z.coerce.number().int().min(0).optional().default(0),
  promoCode: z.string().trim().max(40).optional(),
  note: z.string().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  debtDueDate: z.string().optional(),
  items: z.array(cartItemSchema).min(1),
});

export const onlineOrderCheckoutSchema = z.object({
  customerName: z.string().trim().min(2, "Nama pemesan minimal 2 karakter").max(80),
  customerEmail: z.string().trim().toLowerCase().email("Email tidak valid").max(254),
  customerPhone: z.string().trim().regex(/^\+?[0-9][0-9\s-]{7,18}$/, "Nomor WhatsApp tidak valid"),
  items: z.array(z.object({
    productId: z.string().trim().min(1),
    quantity: z.coerce.number().int().min(1).max(100),
  })).min(1).max(50),
  turnstileToken: z.string().trim().min(1, "Verifikasi keamanan wajib diselesaikan").max(2048),
});

export const onlineOrderStatusSchema = z.object({
  status: z.enum(["processing", "ready", "completed", "cancelled"]),
});

export const adminCreateSchema = z.object({
  name: z.string().trim().min(2, "Nama admin minimal 2 karakter"),
  username: z.preprocess(normalizeUsername, z.string().min(3, "Username minimal 3 karakter").regex(/^[a-z0-9_]+$/, "Username hanya boleh huruf, angka, dan underscore")),
  email: z.string().trim().toLowerCase().email("Email tidak valid"),
  password: z.string().min(12, "Password minimal 12 karakter").max(128, "Password maksimal 128 karakter"),
  shopName: z.string().trim().min(2, "Nama UMKM minimal 2 karakter"),
  shopAddress: z.string().trim().optional(),
  shopPhone: z.string().trim().optional(),
  activeUntil: z.string().trim().optional().or(z.literal("")),
});

export const registerAdminSchema = z.object({
  ownerId: z.string().trim().optional().or(z.literal("")),
  name: z.string().trim().min(2, "Nama pemilik minimal 2 karakter"),
  username: z.preprocess(normalizeUsername, z.string().min(3, "Username minimal 3 karakter").regex(/^[a-z0-9_]+$/, "Username hanya boleh huruf, angka, dan underscore")),
  email: z.string().trim().toLowerCase().email("Email tidak valid"),
  password: z.string().min(12, "Password minimal 12 karakter").max(128, "Password maksimal 128 karakter"),
  shopName: z.string().trim().min(2, "Nama UMKM minimal 2 karakter"),
  shopAddress: z.string().trim().optional(),
  shopPhone: z.string().trim().optional(),
  verificationCode: z.string().trim().regex(/^\d{6}$/, "Kode verifikasi harus 6 angka"),
  acceptTerms: z.literal(true, { error: "Syarat Layanan dan Kebijakan Privasi wajib disetujui" }),
});

export const registerVerificationRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email tidak valid"),
  shopName: z.string().trim().min(2, "Nama UMKM minimal 2 karakter").optional().or(z.literal("")),
});

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email tidak valid"),
});

export const passwordResetConfirmSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email tidak valid"),
  verificationCode: z.string().trim().regex(/^\d{6}$/, "Kode verifikasi harus 6 angka"),
  password: z.string().min(12, "Password baru minimal 12 karakter").max(128, "Password maksimal 128 karakter"),
});

export const cashierCreateSchema = z.object({
  name: z.string().trim().min(2, "Nama kasir minimal 2 karakter"),
  username: z.preprocess(normalizeUsername, z.string().min(3, "Username minimal 3 karakter").regex(/^[a-z0-9_]+$/, "Username hanya boleh huruf, angka, dan underscore")),
  email: z.string().trim().toLowerCase().email("Email tidak valid"),
  password: z.string().min(12, "Password minimal 12 karakter").max(128, "Password maksimal 128 karakter"),
});

export const cashierPasswordSchema = z.object({
  password: z.string().min(12, "Password kasir minimal 12 karakter").max(128, "Password maksimal 128 karakter"),
});

export const adminUpdateSchema = z.object({
  name: z.string().trim().min(2).optional(),
  username: z.preprocess(normalizeUsername, z.string().min(3).regex(/^[a-z0-9_]+$/)).optional(),
  email: z.string().trim().toLowerCase().email("Email tidak valid").optional(),
  shopName: z.string().trim().min(2).optional(),
  shopAddress: z.string().trim().optional(),
  shopPhone: z.string().trim().optional(),
  qrisStaticImageUrl: z.string().max(2_000_000).optional().or(z.literal("")),
  isActive: z.boolean().optional(),
  activeUntil: z.string().trim().optional().nullable().or(z.literal("")),
  planType: z.enum(["trial", "basic", "starter", "pro", "business"]).optional(),
  planStatus: z.enum(["trialing", "active", "expired", "manual"]).optional(),
});

export const paymentConfigSchema = z.object({
  pakasirSlug: z.string().trim().min(1, "Slug Pakasir wajib diisi").optional().or(z.literal("")),
  pakasirApiKey: z.string().trim().min(1, "API Key Pakasir wajib diisi").optional().or(z.literal("")),
  whatsappProvider: z.string().trim().optional().or(z.literal("")),
  whatsappApiKey: z.string().trim().optional().or(z.literal("")),
  whatsappSender: z.string().trim().optional().or(z.literal("")),
});

export const withdrawalRequestSchema = z.object({
  amount: z.coerce.number().int().positive(),
  bankName: z.string().min(2),
  accountNumber: z.string().min(3),
  accountName: z.string().min(2),
  adminPassword: z.string().min(1, "Password admin wajib diisi"),
});

export const debtCreateSchema = z.object({
  customerName: z.string().min(2),
  customerPhone: z.string().optional(),
  amount: z.coerce.number().int().positive(),
  dueDate: z.string().optional(),
  note: z.string().optional(),
});

export const debtPaymentSchema = z.object({
  amount: z.coerce.number().int().positive(),
  note: z.string().optional(),
});

export const voidTransactionSchema = z.object({
  reason: z.string().trim().min(3, "Alasan void minimal 3 karakter"),
});

export const closeShiftSchema = z.object({
  cashCounted: z.coerce.number().int().min(0).optional().nullable(),
  note: z.string().trim().optional(),
});
