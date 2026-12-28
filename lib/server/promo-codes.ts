import { z } from "zod";
import type { AppDb, PromoCode } from "@/lib/server/data-store";

export const promoCodeSchema = z.object({
  code: z.string().trim().toUpperCase().min(3).max(40).regex(/^[A-Z0-9_-]+$/, "Kode hanya boleh huruf, angka, - dan _."),
  name: z.string().trim().min(2).max(100),
  discountType: z.enum(["percent", "amount"]),
  discountValue: z.coerce.number().int().positive().max(1_000_000_000),
  productIds: z.array(z.string()).min(1),
  productDiscounts: z.array(z.object({
    productId: z.string().min(1),
    discountType: z.enum(["percent", "amount"]),
    discountValue: z.coerce.number().int().positive().max(1_000_000_000),
  })).optional(),
  isActive: z.boolean().default(true),
}).superRefine((value, context) => {
  if (value.discountType === "percent" && value.discountValue > 100) context.addIssue({ code: "custom", message: "Diskon persen maksimal 100%." });
  const ids = value.productDiscounts?.map((rule) => rule.productId) ?? [];
  if (value.productDiscounts && (ids.length !== value.productIds.length || new Set(ids).size !== ids.length || ids.some((id) => !value.productIds.includes(id)))) context.addIssue({ code: "custom", message: "Setiap produk harus memiliki satu aturan diskon." });
  if (value.productDiscounts?.some((rule) => rule.discountType === "percent" && rule.discountValue > 100)) context.addIssue({ code: "custom", message: "Diskon persen per produk maksimal 100%." });
});

export function assertPromoProducts(db: AppDb, shopId: string, productIds: string[]) {
  if (new Set(productIds).size !== productIds.length) throw Object.assign(new Error("Produk pada kode diskon tidak boleh duplikat."), { status: 422 });
  const valid = new Set(db.products.filter((product) => product.shopId === shopId && product.isActive !== false).map((product) => product.id));
  if (productIds.some((id) => !valid.has(id))) throw Object.assign(new Error("Ada produk yang tidak ditemukan atau tidak aktif di toko ini."), { status: 422 });
}

export function findPromo(db: AppDb, shopId: string, code: string): PromoCode | undefined {
  return db.promoCodes.find((promo) => promo.shopId === shopId && promo.code === code.trim().toUpperCase() && promo.isActive);
}

export const promoCsvHeaders = ["kode", "nama", "tipe_diskon", "nilai_diskon", "sku_produk", "nama_barang", "aktif"];
const legacyPromoCsvHeaders = ["kode", "nama", "tipe_diskon", "nilai_diskon", "sku_produk", "aktif"];

export function promoCsv(rows: unknown[][]) {
  const escape = (value: unknown) => {
    const text = String(value ?? "");
    return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFFsep=;\r\n${rows.map((row) => row.map(escape).join(";")).join("\r\n")}`;
}

export function parsePromoCsv(text: string) {
  const withoutBom = text.replace(/^\uFEFF/, "");
  const separatorHint = withoutBom.match(/^sep=([;,])\r?\n/i);
  const clean = separatorHint ? withoutBom.slice(separatorHint[0].length) : withoutBom;
  const headerLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = separatorHint?.[1] ?? (headerLine.split(";").length >= headerLine.split(",").length ? ";" : ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    if (char === '"') {
      if (quoted && clean[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) { row.push(cell.trim()); cell = ""; }
    else if ((char === "\r" || char === "\n") && !quoted) {
      if (char === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = []; cell = "";
    } else cell += char;
  }
  if (quoted) throw Object.assign(new Error("Tanda kutip CSV tidak lengkap."), { status: 422 });
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  const headers = rows.shift()?.map((value) => value.toLowerCase()) ?? [];
  const hasProductName = headers.join("|") === promoCsvHeaders.join("|");
  if (!hasProductName && headers.join("|") !== legacyPromoCsvHeaders.join("|")) throw Object.assign(new Error(`Header CSV wajib: ${promoCsvHeaders.join("; ")}.`), { status: 422 });
  return rows.map((cells, index) => {
    if (cells.length !== (hasProductName ? promoCsvHeaders.length : legacyPromoCsvHeaders.length)) throw Object.assign(new Error(`Baris ${index + 2}: jumlah kolom tidak sesuai.`), { status: 422 });
    const [code, name, discountType, rawValue, sku, productNameOrActive, activeValue] = cells;
    const productName = hasProductName ? productNameOrActive : "";
    const rawActive = hasProductName ? activeValue : productNameOrActive;
    const discountValue = Number(rawValue);
    const isActive = ["ya", "true", "1", "aktif"].includes(rawActive.toLowerCase());
    if (!["ya", "true", "1", "aktif", "tidak", "false", "0", "nonaktif"].includes(rawActive.toLowerCase())) throw Object.assign(new Error(`Baris ${index + 2}: aktif harus ya atau tidak.`), { status: 422 });
    const parsed = promoCodeSchema.safeParse({ code, name, discountType, discountValue, productIds: [sku], isActive });
    if (!parsed.success || !sku) throw Object.assign(new Error(`Baris ${index + 2}: kode, nama, tipe/nilai diskon, atau SKU tidak valid.`), { status: 422 });
    return { ...parsed.data, sku, productName };
  });
}
