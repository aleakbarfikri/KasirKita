"use client";

import { containsSku, matchesSku } from "@/lib/product-sku";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { BadgePercent, Barcode, Camera, CheckCircle2, ChevronDown, ChevronUp, Clock, CloudOff, Copy, CreditCard, Download, Loader2, Minus, MoreVertical, NotebookPen, PackagePlus, Plus, Printer, QrCode, RefreshCw, ScanLine, Search, Send, ShoppingCart, Trash2, WalletCards, X } from "lucide-react";
import type { IScannerControls } from "@zxing/browser";
import { ApiError, api, type CheckoutItem, type CheckoutPayload, type CheckoutResponse, type PaymentMethod, type ProductRecord, type PromoCodeRecord, type ReceiptRecord } from "@/lib/api-client";
import { applyConfirmedCheckoutToCache, cacheProducts, enqueueOfflineCheckout, initializeOfflinePos, isProductCacheFresh, PRODUCT_CACHE_MAX_AGE_MS, readCachedProducts, readOfflineCheckouts, replaceOfflineCheckouts, subscribeOfflineData, type OfflineCheckout } from "@/lib/offline-pos";
import { readCachedSession } from "@/lib/offline-session";
import { formatCurrency } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { manualItemDiscount, posItemTotal } from "@/lib/pos-item-pricing";
import { promoSavings } from "@/lib/promo-pricing";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAppLanguage } from "@/lib/i18n";
import { UpgradeSubscriptionCta } from "@/components/subscription/upgrade-cta";
import { isBluetoothChooserCancelled, sendToThermalPrinter } from "@/lib/thermal-bluetooth";

type CartItem = ProductRecord & { qty: number; isManual?: boolean; manualDiscountType?: DiscountType; manualDiscountValue?: number };
type ModalMethod = PaymentMethod | null;

type PaymentStatus = "idle" | "waiting" | "paid" | "failed";
type SuccessSummary = { method: PaymentMethod; total: number; totalItems: number; queued?: boolean };
type DiscountType = "none" | "percent" | "amount";
type ReceiptPaperWidth = "58mm" | "80mm";

const methodLabel: Record<PaymentMethod, string> = {
  cash: "Tunai (Cash)",
  qris_static: "QRIS Statis UMKM",
  qris_pakasir: "QRIS KasirKita Dinamis",
  debt: "Catat Hutang Pelanggan",
};

function shortInvoiceId(id?: string | null) {
  if (!id) return "-";
  const cleanId = id.replace(/^trx_/i, "");
  const shortId = cleanId.slice(0, 8).toUpperCase();
  return shortId ? `TRX-${shortId}` : "-";
}

const emptyManualItem = {
  name: "",
  sku: "",
  price: "",
  quantity: "1",
};

function sanitizeReceiptText(value: unknown) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E\n\r]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapThermalText(text: string, width: number) {
  const words = sanitizeReceiptText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word.slice(0, width);
      if (word.length > width) lines.push(current);
      if (word.length > width) current = word.slice(width);
      continue;
    }
    if (`${current} ${word}`.length <= width) current = `${current} ${word}`;
    else {
      lines.push(current);
      current = word.slice(0, width);
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function thermalColumns(left: string, right: string, width: number) {
  const cleanLeft = sanitizeReceiptText(left);
  const cleanRight = sanitizeReceiptText(right);
  if (cleanLeft.length + cleanRight.length + 1 <= width) {
    return `${cleanLeft}${" ".repeat(width - cleanLeft.length - cleanRight.length)}${cleanRight}`;
  }
  const rightWidth = Math.min(cleanRight.length, Math.max(10, Math.floor(width * 0.42)));
  const leftWidth = Math.max(8, width - rightWidth - 1);
  const leftLines = wrapThermalText(cleanLeft, leftWidth);
  if (cleanRight.length > rightWidth) {
    const rightLines = wrapThermalText(cleanRight, width);
    return [...leftLines, ...rightLines.map((line) => `${" ".repeat(Math.max(0, width - line.length))}${line}`)].join("\n");
  }
  const rightText = cleanRight;
  return leftLines.map((line, index) => {
    if (index < leftLines.length - 1) return line;
    const spaces = " ".repeat(Math.max(1, width - line.length - rightText.length));
    return `${line}${spaces}${rightText}`;
  }).join("\n");
}

function concatBytes(...parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

async function escPosRasterImage(dataUrl: string, paperWidth: ReceiptPaperWidth, kind: "logo" | "qr" = "logo") {
  const image = new Image();
  image.decoding = "async";
  image.src = dataUrl;
  await image.decode();
  const maxWidth = kind === "qr" ? (paperWidth === "80mm" ? 320 : 224) : (paperWidth === "80mm" ? 384 : 256);
  const maxHeight = kind === "qr" ? maxWidth : 180;
  const scale = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Logo struk tidak dapat diproses.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const bytesPerRow = Math.ceil(width / 8);
  const raster = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = pixels[offset + 3] / 255;
      const luminance = (pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114) * alpha + 255 * (1 - alpha);
      if (luminance < (kind === "qr" ? 210 : 170)) raster[y * bytesPerRow + Math.floor(x / 8)] |= 0x80 >> (x % 8);
    }
  }
  return concatBytes(
    new Uint8Array([0x1b, 0x61, 0x01, 0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff]),
    raster,
    new Uint8Array([0x0a, 0x1b, 0x61, 0x00]),
  );
}

function formatReceiptDate(value: string | Date) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
  return `${part("day")}/${part("month")}/${part("year")} ${part("hour")}:${part("minute")}`;
}

function receiptPaymentMethodLabel(method: PaymentMethod) {
  return method === "qris_static" ? "QRIS Statis" : methodLabel[method];
}

export async function buildEscPosReceipt(receipt: ReceiptRecord, paperWidth: ReceiptPaperWidth) {
  const trx = receipt.transaction;
  const width = paperWidth === "80mm" ? 48 : 32;
  const line = "-".repeat(width);
  const center = (text: string) => {
    const clean = sanitizeReceiptText(text);
    if (clean.length >= width) return wrapThermalText(clean, width).join("\n");
    return `${" ".repeat(Math.floor((width - clean.length) / 2))}${clean}`;
  };
  const body = [
    receipt.showWatermark ? center(receipt.watermarkText || "www.kasir-kita.com") : "",
    center(receipt.shop.name),
    receipt.shop.address ? center(receipt.shop.address) : "",
    receipt.shop.phone ? center(`Telp: ${receipt.shop.phone}`) : "",
    line,
    receipt.onlineOrder ? center("PESANAN ONLINE") : "",
    receipt.onlineOrder ? thermalColumns("Order ID", receipt.onlineOrder.orderNumber, width) : "",
    receipt.onlineOrder ? thermalColumns("Pemesan", receipt.onlineOrder.customerName, width) : "",
    receipt.onlineOrder ? thermalColumns("WhatsApp", receipt.onlineOrder.customerPhone, width) : "",
    receipt.onlineOrder ? line : "",
    thermalColumns("Invoice", trx.invoiceNumber, width),
    receipt.queueNumber ? thermalColumns("Antrean / Queue", String(receipt.queueNumber), width) : "",
    thermalColumns("Tanggal", formatReceiptDate(trx.createdAt), width),
    thermalColumns("Kasir", receipt.cashier.name, width),
    thermalColumns("Metode", receiptPaymentMethodLabel(trx.paymentMethod), width),
    line,
    ...receipt.items.flatMap((item) => [
      ...wrapThermalText(item.name, width),
      thermalColumns(`${item.quantity} x ${Number.isInteger(item.price) ? "" : "~"}${formatCurrency(item.price)}`, formatCurrency(item.subtotal ?? item.price * item.quantity), width),
      !item.promoDiscountAmount && (item.subtotal ?? item.price * item.quantity) < item.price * item.quantity ? "Harga paket diterapkan" : "",
      item.discountAmount ? `Diskon item: ${formatCurrency(item.discountAmount)} / pcs` : "",
      item.promoDiscountAmount ? `Hemat kode ${formatCurrency(item.promoDiscountAmount)} (termasuk)` : "",
    ]),
    line,
    receipt.transaction.subtotal !== undefined ? thermalColumns(receipt.transaction.promoDiscountAmount ? "Subtotal sebelum kode" : "Subtotal", formatCurrency(receipt.transaction.subtotal), width) : "",
    receipt.transaction.promoDiscountAmount ? thermalColumns(`Kode ${receipt.transaction.promoCode}`, `-${formatCurrency(receipt.transaction.promoDiscountAmount)}`, width) : "",
    (receipt.transaction.discountAmount ?? 0) > (receipt.transaction.promoDiscountAmount ?? 0) ? thermalColumns("Diskon", `-${formatCurrency((receipt.transaction.discountAmount ?? 0) - (receipt.transaction.promoDiscountAmount ?? 0))}`, width) : "",
    thermalColumns("TOTAL", formatCurrency(trx.total), width),
    trx.paidAmount !== null && trx.paidAmount !== undefined ? thermalColumns("Dibayar", formatCurrency(trx.paidAmount), width) : "",
    trx.changeAmount !== null && trx.changeAmount !== undefined ? thermalColumns("Kembalian", formatCurrency(trx.changeAmount), width) : "",
    receipt.publicUrl ? line : "",
    receipt.publicUrl ? center("Struk digital") : "",
  ].filter(Boolean).join("\n");

  const encoder = new TextEncoder();
  const init = new Uint8Array([0x1b, 0x40, 0x1b, 0x61, 0x00]);
  let logo = new Uint8Array();
  if (receipt.settings.logoDataUrl) {
    try {
      logo = await escPosRasterImage(receipt.settings.logoDataUrl, paperWidth, "logo");
    } catch {
      // A corrupt logo must not prevent the transaction receipt from printing.
    }
  }
  const content = encoder.encode(`${body}\n`);
  let qr = new Uint8Array();
  if (receipt.publicUrl) {
    try {
      const qrDataUrl = await QRCode.toDataURL(receipt.publicUrl, { margin: 1, width: paperWidth === "80mm" ? 320 : 224, errorCorrectionLevel: "M" });
      qr = await escPosRasterImage(qrDataUrl, paperWidth, "qr");
    } catch { /* A QR failure must not block the receipt text. */ }
  }
  const footer = encoder.encode(`${line}\n${center("Terima kasih")}\n`);
  const tearSpace = new Uint8Array([0x0a, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a, 0x0a]);
  const cut = new Uint8Array([0x1d, 0x56, 0x42, 0x00]);
  const payload = concatBytes(init, logo, content, qr, footer, tearSpace, cut);
  if (receipt.settings.printCopies === 1) return payload;
  const doubled = new Uint8Array(payload.length * 2); doubled.set(payload); doubled.set(payload, payload.length); return doubled;
}

export function PosInterface() {
  const { language, t } = useAppLanguage();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const scanHandledRef = useRef(false);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [shopName, setShopName] = useState("UMKM Berkah");
  const [shopQrisImage, setShopQrisImage] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("Semua");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [cartSearch, setCartSearch] = useState("");
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [cartMenuOpen, setCartMenuOpen] = useState(false);
  const [promoModalOpen, setPromoModalOpen] = useState(false);
  const [showPriceDetails, setShowPriceDetails] = useState(false);
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [itemDiscountId, setItemDiscountId] = useState<string | null>(null);
  const [itemDiscountType, setItemDiscountType] = useState<DiscountType>("none");
  const [itemDiscountValue, setItemDiscountValue] = useState("");
  const [receiptMenuOpen, setReceiptMenuOpen] = useState(false);
  const [checkoutDiscountType, setCheckoutDiscountType] = useState<DiscountType>("none");
  const [checkoutDiscountValue, setCheckoutDiscountValue] = useState("");
  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<PromoCodeRecord | null>(null);
  const [promoMessage, setPromoMessage] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<ModalMethod>(null);
  const [cashReceived, setCashReceived] = useState(0);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>("idle");
  const [pakasirPayment, setPakasirPayment] = useState<CheckoutResponse["payment"] | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [debtNote, setDebtNote] = useState("");
  const [manualItemOpen, setManualItemOpen] = useState(false);
  const [manualItem, setManualItem] = useState(emptyManualItem);
  const [skuScannerOpen, setSkuScannerOpen] = useState(false);
  const [scannerRunId, setScannerRunId] = useState(0);
  const [scannerStarting, setScannerStarting] = useState(false);
  const [scannerMessage, setScannerMessage] = useState("Arahkan kamera ke barcode SKU produk.");
  const [lastScannedSku, setLastScannedSku] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [directPrinting, setDirectPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState<OfflineCheckout[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [successOpen, setSuccessOpen] = useState(false);
  const [successSummary, setSuccessSummary] = useState<SuccessSummary | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ReceiptRecord | null>(null);
  const productsLoadingRef = useRef(false);

  const categories = useMemo(() => ["Semua", "Stok Rendah", "Terbaru"], []);

  async function loadProducts(background = false) {
    const cached = readCachedProducts();
    if (cached?.products.length) {
      setProducts(cached.products.filter((product) => product.isActive !== false));
      setLoading(false);
    } else if (!background) {
      setLoading(true);
    }
    if (!background) setError(null);
    if (productsLoadingRef.current) return;
    productsLoadingRef.current = true;

    try {
      const [rows, me] = await Promise.all([api.products.list(), readCachedSession() ? Promise.resolve(null) : api.me().catch(() => null)]);
      const activeProducts = rows.filter((product) => product.isActive !== false);
      setProducts(activeProducts);
      cacheProducts(activeProducts);
      if (me?.shop?.name) setShopName(me.shop.name);
      if (me) setShopQrisImage(me.shop?.qrisStaticImageUrl ?? "");
    } catch (err) {
      if (cached?.products.length) {
        setProducts(cached.products.filter((product) => product.isActive !== false));
        if (typeof navigator !== "undefined" && navigator.onLine) {
          setError(`Sinkronisasi produk tertunda. Cache terakhir: ${new Date(cached.cachedAt).toLocaleString("id-ID")}.`);
        }
      } else {
        setError(err instanceof Error ? err.message : "Gagal memuat produk");
      }
    } finally {
      productsLoadingRef.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    setOfflineQueue(readOfflineCheckouts());
    const cachedSession = readCachedSession();
    if (cachedSession?.shop?.name) setShopName(cachedSession.shop.name);
    if (cachedSession?.shop?.qrisStaticImageUrl) setShopQrisImage(cachedSession.shop.qrisStaticImageUrl);
    const cached = readCachedProducts();
    if (cached?.products.length) {
      setProducts(cached.products.filter((product) => product.isActive !== false));
      setLoading(false);
    }
    void initializeOfflinePos().then(() => {
      const hydrated = readCachedProducts();
      if (hydrated?.products.length) {
        setProducts(hydrated.products.filter((product) => product.isActive !== false));
        setLoading(false);
      }
      setOfflineQueue(readOfflineCheckouts());
      if (!isProductCacheFresh(hydrated)) void loadProducts(Boolean(hydrated?.products.length));
    });
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && !isProductCacheFresh(readCachedProducts())) void loadProducts(true);
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, PRODUCT_CACHE_MAX_AGE_MS);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    function updateOnlineState() {
      setIsOnline(navigator.onLine);
      setOfflineQueue(readOfflineCheckouts());
    }

    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);
    return () => {
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
    };
  }, []);

  const syncOfflineQueue = useCallback(async () => {
    if (syncingOffline || typeof navigator !== "undefined" && !navigator.onLine) return;

    const queued = readOfflineCheckouts();
    if (queued.length === 0) {
      setOfflineQueue([]);
      return;
    }

    setSyncingOffline(true);
    const remaining: OfflineCheckout[] = [];
    let syncedCount = 0;

    for (const item of queued) {
      try {
        await api.checkout(item.payload);
        syncedCount += 1;
      } catch (err) {
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          lastError: err instanceof Error ? err.message : "Gagal sync transaksi offline",
        });
      }
    }

    replaceOfflineCheckouts(remaining);
    setOfflineQueue(remaining);
    if (syncedCount > 0) await loadProducts();
    setSyncingOffline(false);
  }, [syncingOffline]);

  useEffect(() => {
    if (!isOnline || offlineQueue.length === 0) return;
    syncOfflineQueue();
  }, [isOnline, offlineQueue.length, syncOfflineQueue]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (navigator.onLine && readOfflineCheckouts().length > 0) syncOfflineQueue();
    }, 15000);

    return () => window.clearInterval(timer);
  }, [syncOfflineQueue]);

  useEffect(() => {
    const refreshLocalState = () => {
      setOfflineQueue(readOfflineCheckouts());
      const cached = readCachedProducts();
      if (cached?.products.length) setProducts(cached.products.filter((product) => product.isActive !== false));
    };
    const unsubscribe = subscribeOfflineData(refreshLocalState);
    const syncNow = () => void syncOfflineQueue();
    window.addEventListener("kasirkita:sync-offline-checkouts", syncNow);
    return () => {
      unsubscribe();
      window.removeEventListener("kasirkita:sync-offline-checkouts", syncNow);
    };
  }, [syncOfflineQueue]);

  useEffect(() => {
    if (paymentMethod !== "qris_pakasir" || !pakasirPayment?.reference || paymentStatus !== "waiting") return;

    const timer = window.setInterval(async () => {
      try {
        const result = await api.pollPakasir(pakasirPayment.reference);
        if (result.status === "paid") {
          setPaymentStatus("paid");
          await loadProducts();
          showCheckoutSuccess("qris_pakasir", { receipt: result.receipt });
        } else if (result.status === "failed" || result.status === "cancelled") {
          setPaymentStatus("failed");
          setError("Pembayaran QRIS KasirKita gagal atau dibatalkan.");
        }
      } catch (err) {
        setPaymentStatus("failed");
        setError(err instanceof Error ? err.message : "Gagal mengecek status QRIS KasirKita");
      }
    }, pakasirPayment.pollEveryMs || 3000);

    return () => window.clearInterval(timer);
  }, [pakasirPayment, paymentMethod, paymentStatus]);

  const filteredProducts = useMemo(() => {
    const keyword = query.toLowerCase().trim();
    return products.filter((product) => {
      const lowStock = (product.stock ?? 0) > 0 && (product.stock ?? 0) < 8;
      const matchCategory = category === "Semua" || (category === "Stok Rendah" ? lowStock : true);
      const matchQuery = !keyword || product.name.toLowerCase().includes(keyword) || containsSku(product, keyword) || product.shopName?.toLowerCase().includes(keyword);
      return matchCategory && matchQuery;
    });
  }, [query, category, products]);

  const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
  function productDiscountAmount(product: ProductRecord) {
    const type = product.discountType ?? "none";
    const value = Math.max(0, Math.round(product.discountValue ?? 0));
    const price = Math.max(0, Math.round(product.price ?? 0));
    if (type === "percent") return Math.min(price, Math.round(price * Math.min(value, 100) / 100));
    if (type === "amount") return Math.min(price, value);
    return 0;
  }

  function productFinalPrice(product: ProductRecord) {
    return Math.max(0, Math.round((product.price ?? 0) - productDiscountAmount(product)));
  }

  function discountLabel(product: ProductRecord) {
    const type = product.discountType ?? "none";
    const value = product.discountValue ?? 0;
    if (type === "percent" && value > 0) return `${value}%`;
    if (type === "amount" && value > 0) return formatCurrency(value);
    return "";
  }

  function calculateCheckoutDiscount(base: number) {
    const value = Math.max(0, Math.round(Number(checkoutDiscountValue) || 0));
    if (checkoutDiscountType === "percent") return Math.min(base, Math.round(base * Math.min(value, 100) / 100));
    if (checkoutDiscountType === "amount") return Math.min(base, value);
    return 0;
  }

  const itemTotal = (item: CartItem) => posItemTotal(productFinalPrice(item), item.qty, item.bulkPrices, item.manualDiscountType, item.manualDiscountValue);
  const itemPromoSavings = (item: CartItem) => promoSavings(appliedPromo, [{ productId: item.isManual ? null : item.id, quantity: item.qty, subtotal: itemTotal(item) }]);
  const subtotal = cart.reduce((sum, item) => sum + itemTotal(item), 0);
  const manualItemDiscountAmount = cart.reduce((sum, item) => sum + posItemTotal(productFinalPrice(item), item.qty, item.bulkPrices) - itemTotal(item), 0);
  const subtotalBeforeManualDiscount = subtotal + manualItemDiscountAmount;
  const promoDiscountAmount = promoSavings(appliedPromo, cart.map((item) => ({ productId: item.isManual ? null : item.id, quantity: item.qty, subtotal: itemTotal(item) })));
  const checkoutDiscountAmount = calculateCheckoutDiscount(subtotal - promoDiscountAmount);
  const total = Math.max(0, subtotal - promoDiscountAmount - checkoutDiscountAmount);
  const change = Math.max(cashReceived - total, 0);
  const filteredCart = useMemo(() => {
    const keyword = cartSearch.trim().toLowerCase();
    if (!keyword) return cart;
    return cart.filter((item) => item.name.toLowerCase().includes(keyword) || containsSku(item, keyword));
  }, [cart, cartSearch]);

  async function applyPromo() {
    setPromoMessage("");
    setPromoBusy(true);
    try {
      const promo = await api.promoCodes.lookup(promoInput);
      const savings = promoSavings(promo, cart.map((item) => ({ productId: item.isManual ? null : item.id, quantity: item.qty, subtotal: itemTotal(item) })));
      if (!savings) throw new Error("Kode ini tidak berlaku untuk barang di keranjang.");
      setAppliedPromo(promo);
      setPromoInput(promo.code);
      setPromoMessage(`Kode ${promo.code} diterapkan.`);
    } catch (err) {
      setPromoMessage(err instanceof Error ? err.message : "Kode diskon tidak valid.");
    } finally { setPromoBusy(false); }
  }

  const addToCart = useCallback((product: ProductRecord, quantity = 1) => {
    const safeQuantity = Math.max(1, Math.floor(quantity));
    setCart((current) => {
      const found = current.find((item) => item.id === product.id);
      if (found) return current.map((item) => item.id === product.id ? { ...item, qty: item.qty + safeQuantity } : item);
      return [...current, { ...product, qty: safeQuantity }];
    });
  }, []);

  const stopSkuScanner = useCallback(() => {
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
  }, []);

  function openSkuScanner() {
    scanHandledRef.current = false;
    setLastScannedSku("");
    setScannerMessage("Meminta izin kamera...");
    setScannerRunId((current) => current + 1);
    setSkuScannerOpen(true);
  }

  const handleScannedSku = useCallback((rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;

    setLastScannedSku(code);
    setQuery(code);

    const exact = products.find((product) => matchesSku(product, code));
    if (exact) {
      addToCart(exact);
      setQuery("");
      setError(null);
      setScannerMessage(language === "en" ? `SKU ${code} added to cart.` : `SKU ${code} masuk ke keranjang.`);
      setSkuScannerOpen(false);
      return;
    }

    setScannerMessage(language === "en" ? `SKU ${code} was not found. Manual item is opened.` : `SKU ${code} tidak ditemukan. Item manual dibuka.`);
    setManualItem((current) => ({ ...current, name: code, sku: code.toUpperCase() }));
    setSkuScannerOpen(false);
    setManualItemOpen(true);
  }, [addToCart, products]);

  useEffect(() => {
    if (!skuScannerOpen) {
      stopSkuScanner();
      return;
    }

    let alive = true;

    async function startScanner() {
      if (!videoRef.current) return;

      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerMessage("Kamera tidak tersedia di browser ini.");
        return;
      }

      if (!window.isSecureContext) {
        setScannerMessage("Kamera perlu HTTPS. Gunakan Vercel/HTTPS atau localhost saat testing.");
        return;
      }

      setScannerStarting(true);
      setScannerMessage("Meminta izin kamera...");

      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader(undefined, {
          delayBetweenScanAttempts: 180,
          delayBetweenScanSuccess: 500,
        });

        const controls = await reader.decodeFromConstraints(
          {
            audio: false,
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          },
          videoRef.current,
          (result) => {
            if (!result || scanHandledRef.current) return;
            scanHandledRef.current = true;
            stopSkuScanner();
            handleScannedSku(result.getText());
          },
        );

        if (!alive) {
          controls.stop();
          return;
        }

        scannerControlsRef.current = controls;
        setScannerMessage("Arahkan kamera ke barcode SKU produk.");
      } catch (err) {
        const message = err instanceof Error ? err.message : "Gagal membuka kamera.";
        setScannerMessage(
          message.includes("Permission") || message.includes("NotAllowed")
            ? (language === "en" ? "Camera permission was denied. Enable camera access in the browser." : "Izin kamera ditolak. Aktifkan izin kamera di browser.")
            : (language === "en" ? `Failed to open camera: ${message}` : `Gagal membuka kamera: ${message}`),
        );
      } finally {
        if (alive) setScannerStarting(false);
      }
    }

    startScanner();

    return () => {
      alive = false;
      stopSkuScanner();
    };
  }, [handleScannedSku, scannerRunId, skuScannerOpen, stopSkuScanner]);

  function addManualItem() {
    const name = manualItem.name.trim();
    const price = Number(manualItem.price);
    const quantity = Math.max(1, Number(manualItem.quantity));

    if (!name || !Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity)) {
      setError("Isi nama item, harga, dan quantity manual dengan benar.");
      return;
    }

    const id = `manual-${Date.now()}`;
    const sku = manualItem.sku.trim() || `MANUAL-${Date.now().toString().slice(-6)}`;

    setCart((current) => [
      ...current,
      {
        id,
        sku,
        name,
        price: Math.round(price),
        costPrice: 0,
        stock: null,
        photoUrl: null,
        isActive: true,
        isManual: true,
        qty: Math.floor(quantity),
      },
    ]);
    setManualItem({ ...emptyManualItem });
    setManualItemOpen(false);
    setError(null);
  }

  function updateQty(id: string, qty: number) {
    if (!Number.isFinite(qty)) return;
    setCart((current) => current.map((item) => item.id === id ? { ...item, qty: Math.max(1, Math.floor(qty)) } : item));
    setQtyDrafts((current) => { const next = { ...current }; delete next[id]; return next; });
  }

  function commitQty(id: string) {
    const draft = qtyDrafts[id];
    if (draft === undefined) return;
    const value = Number(draft);
    if (draft.trim() && Number.isSafeInteger(value) && value > 0) updateQty(id, value);
    else setQtyDrafts((current) => { const next = { ...current }; delete next[id]; return next; });
  }

  function removeCartItem(id: string) {
    setCart((current) => current.filter((item) => item.id !== id));
    setQtyDrafts((current) => { const next = { ...current }; delete next[id]; return next; });
  }

  function openItemDiscount(item: CartItem) {
    setItemDiscountId(item.id);
    setItemDiscountType(item.manualDiscountType ?? "none");
    setItemDiscountValue(item.manualDiscountValue ? String(item.manualDiscountValue) : "");
  }

  function saveItemDiscount() {
    const value = Math.max(0, Math.round(Number(itemDiscountValue) || 0));
    const type = itemDiscountType === "none" || value === 0 ? "none" : itemDiscountType;
    setCart((current) => current.map((item) => item.id === itemDiscountId ? { ...item, manualDiscountType: type, manualDiscountValue: type === "none" ? 0 : value } : item));
    setItemDiscountId(null);
  }

  function handleSkuSubmit() {
    const exact = products.find((product) => matchesSku(product, query));
    if (exact) {
      addToCart(exact);
      setQuery("");
      return;
    }

    if (query.trim()) {
      setManualItem((current) => ({ ...current, name: query.trim(), sku: query.trim().toUpperCase() }));
      setManualItemOpen(true);
    }
  }

  function itemsPayload(): CheckoutItem[] {
    return cart.map((item) => ({
      productId: item.isManual ? undefined : item.id,
      sku: item.sku,
      name: item.name,
      originalPrice: item.price,
      price: productFinalPrice(item),
      discountAmount: productDiscountAmount(item),
      manualDiscountType: item.manualDiscountType ?? "none",
      manualDiscountValue: item.manualDiscountValue ?? 0,
      quantity: item.qty,
    }));
  }

  function resetTransaction() {
    setCart([]);
    setQtyDrafts({});
    setItemDiscountId(null);
    setPaymentMethod(null);
    setCashReceived(0);
    setCheckoutDiscountType("none");
    setCheckoutDiscountValue("");
    setPromoInput("");
    setAppliedPromo(null);
    setPromoMessage("");
    setPaymentStatus("idle");
    setPakasirPayment(null);
    setCustomerName("");
    setCustomerPhone("");
    setDueDate("");
    setDebtNote("");
    setManualItem({ ...emptyManualItem });
    setManualItemOpen(false);
    setSubmitting(false);
  }

  function showCheckoutSuccess(method: PaymentMethod, options: { queued?: boolean; receipt?: ReceiptRecord | null } = {}) {
    if (options.receipt) setLastReceipt(options.receipt);
    if (options.receipt?.settings.autoPrint) window.setTimeout(() => void directPrintThermalReceipt(options.receipt!, true), 150);
    setSuccessSummary({ method, total: options.receipt?.transaction.total ?? total, totalItems, queued: options.queued });
    setSuccessOpen(true);
    setPaymentMethod(null);
    setSubmitting(false);
    if (!options.receipt && !lastReceipt) {
      window.setTimeout(() => {
        resetTransaction();
        setSuccessOpen(false);
      }, 1900);
    }
  }

  function startNewTransaction() {
    resetTransaction();
    setLastReceipt(null);
    setSuccessOpen(false);
  }

  function receiptText(receipt: ReceiptRecord) {
    const trx = receipt.transaction;
    const lines = [
      receipt.shop.name,
      receipt.showWatermark ? receipt.watermarkText || "www.kasir-kita.com" : "",
      receipt.shop.address || "",
      receipt.shop.phone ? `Telp: ${receipt.shop.phone}` : "",
      "",
      `Invoice: ${trx.invoiceNumber}`,
      `Tanggal: ${new Date(trx.createdAt).toLocaleString("id-ID")}`,
      `Kasir: ${receipt.cashier.name}`,
      `Metode: ${methodLabel[trx.paymentMethod]}`,
      "",
      ...receipt.items.map((item) => `${item.name} x${item.quantity} @ ${Number.isInteger(item.price) ? "" : "~"}${formatCurrency(item.price)} = ${formatCurrency(item.subtotal ?? item.price * item.quantity)}${!item.promoDiscountAmount && (item.subtotal ?? item.price * item.quantity) < item.price * item.quantity ? " (harga paket)" : ""}${item.discountAmount ? ` (diskon ${formatCurrency(item.discountAmount)}/item)` : ""}${item.promoDiscountAmount ? ` (hemat kode ${formatCurrency(item.promoDiscountAmount)} sudah termasuk)` : ""}`),
      "",
      receipt.transaction.subtotal !== undefined ? `${receipt.transaction.promoDiscountAmount ? "Subtotal sebelum kode" : "Subtotal"}: ${formatCurrency(receipt.transaction.subtotal)}` : "",
      receipt.transaction.promoDiscountAmount ? `Kode ${receipt.transaction.promoCode}: -${formatCurrency(receipt.transaction.promoDiscountAmount)}` : "",
      (receipt.transaction.discountAmount ?? 0) > (receipt.transaction.promoDiscountAmount ?? 0) ? `Diskon transaksi: -${formatCurrency((receipt.transaction.discountAmount ?? 0) - (receipt.transaction.promoDiscountAmount ?? 0))}` : "",
      `Total: ${formatCurrency(trx.total)}`,
      trx.paidAmount !== null && trx.paidAmount !== undefined ? `Dibayar: ${formatCurrency(trx.paidAmount)}` : "",
      trx.changeAmount !== null && trx.changeAmount !== undefined ? `Kembalian: ${formatCurrency(trx.changeAmount)}` : "",
      receipt.publicUrl ? `Struk digital: ${receipt.publicUrl}` : "",
      receipt.pdfUrl ? `Unduh PDF: ${receipt.pdfUrl}` : "",
      "",
      "Terima kasih.",
    ];
    return lines.filter(Boolean).join("\n");
  }

  async function printThermalReceipt(receipt: ReceiptRecord) {
    const trx = receipt.transaction;
    const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char] || char));
    const paperWidth = receipt.settings.paperWidth;
    const contentPadding = paperWidth === "80mm" ? "10px" : "7px";
    const qrSize = paperWidth === "80mm" ? 160 : 132;
    const qrDataUrl = receipt.publicUrl ? await QRCode.toDataURL(receipt.publicUrl, { margin: 1, width: qrSize }) : "";
    const itemRows = receipt.items.map((item) => `
      <div class="item">
        <div class="item-name">${escapeHtml(item.name)}</div>
        <div class="row muted"><span>${item.quantity} x ${Number.isInteger(item.price) ? "" : "~"}${escapeHtml(formatCurrency(item.price))}</span><span>${escapeHtml(formatCurrency(item.subtotal ?? item.price * item.quantity))}</span></div>
        ${!item.promoDiscountAmount && (item.subtotal ?? item.price * item.quantity) < item.price * item.quantity ? '<div class="muted small">Harga paket diterapkan</div>' : ""}
        ${item.discountAmount ? `<div class="muted small">Diskon item: ${escapeHtml(formatCurrency(item.discountAmount))} / pcs</div>` : ""}
        ${item.promoDiscountAmount ? `<div class="muted small">Hemat kode ${escapeHtml(formatCurrency(item.promoDiscountAmount))} (termasuk)</div>` : ""}
      </div>
    `).join("");
    const html = `<!doctype html>
      <html><head><title>Struk ${escapeHtml(trx.invoiceNumber)}</title>
      <style>
        @page { size: ${paperWidth} auto; margin: 0; }
        * { box-sizing: border-box; }
        body { margin: 0; background: #fff; color: #000; font: 11px "Courier New", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; line-height: 1.28; }
        .receipt { width: ${paperWidth}; max-width: ${paperWidth}; padding: ${contentPadding}; box-sizing: border-box; }
        .center { text-align: center; }
        .shop { font-weight: 800; font-size: 13px; text-transform: uppercase; }
        .watermark { margin-bottom: 4px; font-size: 10px; font-weight: 800; letter-spacing: 0.04em; text-transform: lowercase; }
        .line { border-top: 1px dashed #000; margin: 8px 0; }
        .row { display: flex; justify-content: space-between; gap: 8px; }
        .row span:first-child { min-width: 0; overflow-wrap: anywhere; }
        .row span:last-child { text-align: right; }
        .item { margin: 6px 0; }
        .item-name { font-weight: 700; overflow-wrap: anywhere; }
        .right { text-align: right; font-weight: 700; }
        .muted { color: #333; }
        .total { font-size: 13px; font-weight: 900; }
        .qr { display: block; width: ${paperWidth === "80mm" ? "34mm" : "28mm"}; height: ${paperWidth === "80mm" ? "34mm" : "28mm"}; margin: 4px auto 2px; }
        .small { font-size: 9px; }
        .tear-space { height: 18mm; }
      </style></head><body>
        <div class="receipt">
          <div class="center">
            ${receipt.showWatermark ? `<div class="watermark">${escapeHtml(receipt.watermarkText || "www.kasir-kita.com")}</div>` : ""}
            ${receipt.settings.logoDataUrl ? `<img src="${escapeHtml(receipt.settings.logoDataUrl)}" alt="Logo" style="max-width:28mm;max-height:20mm;object-fit:contain" />` : ""}
            <div class="shop">${escapeHtml(receipt.shop.name)}</div>
            ${receipt.shop.address ? `<div>${escapeHtml(receipt.shop.address)}</div>` : ""}
            <div>${receipt.shop.phone ? `Telp: ${escapeHtml(receipt.shop.phone)}` : ""}</div>
          </div>
          <div class="line"></div>
          <div class="row"><span>Invoice</span><span>${escapeHtml(trx.invoiceNumber)}</span></div>
          ${receipt.queueNumber ? `<div class="row"><span>Antrean / Queue</span><span>${receipt.queueNumber}</span></div>` : ""}
          <div class="row"><span>Tanggal</span><span>${escapeHtml(formatReceiptDate(trx.createdAt))}</span></div>
          <div class="row"><span>Kasir</span><span>${escapeHtml(receipt.cashier.name)}</span></div>
          <div class="row"><span>Metode</span><span>${escapeHtml(receiptPaymentMethodLabel(trx.paymentMethod))}</span></div>
          <div class="line"></div>
          ${itemRows}
          <div class="line"></div>
          ${trx.subtotal !== undefined ? `<div class="row"><span>${trx.promoDiscountAmount ? "Subtotal sebelum kode" : "Subtotal"}</span><span>${escapeHtml(formatCurrency(trx.subtotal))}</span></div>` : ""}
          ${trx.promoDiscountAmount ? `<div class="row"><span>Kode ${escapeHtml(trx.promoCode || "")}</span><span>-${escapeHtml(formatCurrency(trx.promoDiscountAmount))}</span></div>` : ""}
          ${(trx.discountAmount ?? 0) > (trx.promoDiscountAmount ?? 0) ? `<div class="row"><span>Diskon</span><span>-${escapeHtml(formatCurrency((trx.discountAmount ?? 0) - (trx.promoDiscountAmount ?? 0)))}</span></div>` : ""}
          <div class="row total"><span>Total</span><span>${escapeHtml(formatCurrency(trx.total))}</span></div>
          ${trx.paidAmount !== null && trx.paidAmount !== undefined ? `<div class="row"><span>Dibayar</span><span>${escapeHtml(formatCurrency(trx.paidAmount))}</span></div>` : ""}
          ${trx.changeAmount !== null && trx.changeAmount !== undefined ? `<div class="row"><span>Kembalian</span><span>${escapeHtml(formatCurrency(trx.changeAmount))}</span></div>` : ""}
          ${qrDataUrl ? `<div class="line"></div><div class="center"><div>Struk digital</div><img class="qr" src="${qrDataUrl}" alt="QR struk digital" /><div class="small">Scan / simpan QR ini</div></div>` : ""}
          <div class="line"></div>
          <div class="center">Terima kasih</div>
          <div class="tear-space" aria-hidden="true"></div>
        </div>
        <script>
          ${receipt.settings.printCopies === 2 ? `const copy=document.querySelector('.receipt').cloneNode(true);copy.style.pageBreakBefore='always';const label=document.createElement('div');label.className='center';label.style.fontWeight='900';label.textContent='KITCHEN COPY';copy.prepend(label);document.body.appendChild(copy);` : ""}
          Promise.all(Array.from(document.images).map(function (image) {
            if (image.complete) return image.decode ? image.decode().catch(function () {}) : Promise.resolve();
            return new Promise(function (resolve) { image.addEventListener('load', resolve, { once: true }); image.addEventListener('error', resolve, { once: true }); });
          })).then(function () { setTimeout(function () { window.print(); }, 120); });
        </script>
      </body></html>`;
    const win = window.open("", "_blank", "width=360,height=720");
    if (!win) {
      setError("Popup print diblokir browser. Izinkan popup untuk mencetak struk.");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  }

  async function directPrintThermalReceipt(receipt: ReceiptRecord, automatic = false) {
    setDirectPrinting(true);
    setError(null);
    try {
      await sendToThermalPrinter(await buildEscPosReceipt(receipt, receipt.settings.paperWidth), automatic);
      setError("Struk berhasil dikirim ke printer thermal.");
    } catch (err) {
      const bluetoothError = err as { name?: unknown; message?: unknown } | null;
      const errorName = typeof bluetoothError?.name === "string" ? bluetoothError.name : "";
      const errorMessage = typeof bluetoothError?.message === "string" ? bluetoothError.message : String(err ?? "");
      const errorDetails = `${errorName} ${errorMessage} ${String(err ?? "")}`;
      const chooserCancelled = !automatic && isBluetoothChooserCancelled(err);
      if (chooserCancelled) {
        setError(null);
        return;
      }
      if (automatic && /Auto print belum dapat mengakses printer/i.test(errorDetails)) {
        setError("Auto-print belum mendapat izin printer. Tekan menu Print sekali, lalu transaksi berikutnya akan tercetak otomatis.");
        return;
      }
      setError(errorMessage || "Gagal direct print ke printer thermal.");
    } finally {
      setDirectPrinting(false);
    }
  }

  function shareWhatsAppReceipt(receipt: ReceiptRecord) {
    const url = `https://wa.me/?text=${encodeURIComponent(receiptText(receipt))}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function copyReceiptLink(receipt: ReceiptRecord) {
    if (!receipt.publicUrl) return;
    await navigator.clipboard.writeText(receipt.publicUrl);
    setError("Link struk digital berhasil disalin.");
  }

  async function copyReceiptPdfLink(receipt: ReceiptRecord) {
    if (!receipt.pdfUrl) return;
    await navigator.clipboard.writeText(receipt.pdfUrl);
    setError("Link unduh PDF berhasil disalin.");
  }

  function shouldQueueOffline(err: unknown) {
    if (typeof navigator !== "undefined" && !navigator.onLine) return true;
    if (err instanceof ApiError) return err.status === 408 || err.status >= 500;
    return true;
  }

  function queueOfflineTransaction(payload: CheckoutPayload) {
    const queued = enqueueOfflineCheckout(payload);
    const nextQueue = readOfflineCheckouts();
    setOfflineQueue(nextQueue);
    setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    setPaymentStatus("paid");
    setError(`Transaksi tersimpan offline (${queued.id.slice(-6)}). Akan sync otomatis saat internet stabil.`);
    showCheckoutSuccess(payload.paymentMethod, { queued: true });
  }

  async function openPayment(method: PaymentMethod) {
    if (cart.length === 0) return;
    setError(null);
    setMobileCartOpen(false);
    setCartMenuOpen(false);

    if (method === "qris_pakasir" && typeof navigator !== "undefined" && !navigator.onLine) {
      setError("QRIS KasirKita perlu internet untuk membuat QR dinamis. Gunakan Tunai, QRIS Statis, atau Hutang saat offline.");
      return;
    }

    setPaymentMethod(method);
    setPaymentStatus(method === "qris_pakasir" ? "waiting" : "idle");
    setPakasirPayment(null);

    if (method === "qris_pakasir") {
      setSubmitting(true);
      try {
      const result = await api.checkout({ paymentMethod: "qris_pakasir", discountType: checkoutDiscountType, discountValue: Number(checkoutDiscountValue || 0), promoCode: promoDiscountAmount > 0 ? appliedPromo?.code : undefined, items: itemsPayload() });
        if (result.receipt) setLastReceipt(result.receipt);
        setPakasirPayment(result.payment ?? null);
      } catch (err) {
        setPaymentStatus("failed");
        setError(err instanceof Error ? err.message : "Gagal membuat transaksi QRIS KasirKita");
      } finally {
        setSubmitting(false);
      }
    }
  }

  async function completeCheckout(method: Exclude<PaymentMethod, "qris_pakasir">) {
    setSubmitting(true);
    setError(null);
    const payload: CheckoutPayload = {
      idempotencyKey: crypto.randomUUID(),
      paymentMethod: method,
      paidAmount: method === "cash" ? cashReceived : undefined,
      discountType: checkoutDiscountType,
      discountValue: Number(checkoutDiscountValue || 0),
      promoCode: promoDiscountAmount > 0 ? appliedPromo?.code : undefined,
      customerName: method === "debt" ? customerName : undefined,
      customerPhone: method === "debt" ? customerPhone : undefined,
      debtDueDate: method === "debt" ? dueDate : undefined,
      note: method === "debt" ? debtNote : undefined,
      items: itemsPayload(),
    };

    try {
      const result = await api.checkout(payload);
      setPaymentStatus("paid");
      applyConfirmedCheckoutToCache(payload);
      showCheckoutSuccess(method, { receipt: result.receipt ?? null });
    } catch (err) {
      if (shouldQueueOffline(err)) {
        queueOfflineTransaction(payload);
        return;
      }

      setError(err instanceof Error ? err.message : "Gagal menyimpan transaksi");
      setPaymentStatus("failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-[calc(100vh-64px)] flex-col bg-[#f8fafc] lg:h-full lg:min-h-0 lg:flex-row">
      <section className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1 lg:border-r lg:border-[#d7e2dc]">
        <div className="flex items-center justify-between border-b border-[#d7e2dc] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:px-6 lg:py-4">
          <div>
            <h2 className="text-xl font-black text-[#0f172a]">{shopName}</h2>
            <p className="text-xs font-medium text-[#64748b]">{t("POS Kasir")} • {t("Produk dari database dan cache offline")}</p>
          </div>
          <div className="hidden items-center gap-3 text-sm font-semibold text-primary md:flex">
            {isOnline ? <WalletCards className="h-5 w-5" /> : <CloudOff className="h-5 w-5 text-amber-600" />}
            {isOnline ? "Online" : "Offline"}
            {offlineQueue.length > 0 ? (
              <button
                type="button"
                onClick={syncOfflineQueue}
                disabled={!isOnline || syncingOffline}
                className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 disabled:opacity-60"
              >
                <RefreshCw className={`mr-1 h-3.5 w-3.5 ${syncingOffline ? "animate-spin" : ""}`} />
                {offlineQueue.length} pending sync
              </button>
            ) : null}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-visible p-4 pb-36 custom-scrollbar lg:overflow-auto lg:p-6">
          <div className="mb-4 flex flex-col gap-2 md:hidden">
            <div className={isOnline ? "rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700" : "rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-800"}>
              {isOnline ? "Online - transaksi dikirim langsung." : "Offline - transaksi tunai, QRIS statis, dan hutang disimpan dulu di perangkat ini."}
            </div>
            {offlineQueue.length > 0 ? (
              <Button variant="outline" onClick={syncOfflineQueue} disabled={!isOnline || syncingOffline}>
                <RefreshCw className={`mr-2 h-4 w-4 ${syncingOffline ? "animate-spin" : ""}`} />
                Sync {offlineQueue.length} Transaksi Pending
              </Button>
            ) : null}
          </div>
          {offlineQueue.length > 0 ? (
            <div className="mb-4 hidden items-center justify-between rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900 md:flex">
              <span>{offlineQueue.length} transaksi tersimpan offline di perangkat ini.</span>
              <Button variant="outline" size="sm" onClick={syncOfflineQueue} disabled={!isOnline || syncingOffline}>
                <RefreshCw className={`mr-2 h-4 w-4 ${syncingOffline ? "animate-spin" : ""}`} />
                Sync Sekarang
              </Button>
            </div>
          ) : null}
          {error ? (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">
              <p>{error}</p>
              <UpgradeSubscriptionCta message={error} />
            </div>
          ) : null}
          <div className="mb-4 grid grid-cols-1 gap-3 lg:mb-6 xl:grid-cols-[minmax(220px,1fr)_auto_auto_auto] xl:items-center">
            <div className="relative min-w-0">
              <Barcode className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#64748b]" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" ? handleSkuSubmit() : undefined}
                className="h-12 min-w-0 rounded-lg border-[#cbd5e1] bg-white pl-12 pr-4 text-base shadow-sm lg:text-lg"
                placeholder={t("Scan SKU atau Cari Produk...")}
                autoFocus
              />
            </div>
            <Button variant="navy" size="lg" className="h-12 shrink-0 justify-center px-5 xl:min-w-[170px]" onClick={openSkuScanner}>
              <Camera className="mr-2 h-5 w-5" /> {t("Scan SKU")}
            </Button>
            <Button variant="outline" size="lg" className="h-12 shrink-0 justify-center px-5 text-[#0f172a] xl:min-w-[160px]" onClick={() => setManualItemOpen(true)}>
              <PackagePlus className="mr-2 h-5 w-5" /> {t("Add Item")}
            </Button>
            <Button variant="secondary" size="lg" className="h-12 shrink-0 justify-center px-5 text-[#0f172a] xl:min-w-[210px]" onClick={() => void loadProducts()}>
              <RefreshCw className="mr-2 h-5 w-5" /> {t("Refresh Produk")}
            </Button>
          </div>


          <div className="mb-6 flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
            {categories.map((item) => (
              <button key={item} onClick={() => setCategory(item)} className={category === item ? "shrink-0 rounded-full bg-primary px-5 py-2.5 text-sm font-bold text-white shadow-sm" : "shrink-0 rounded-full border border-[#d7e2dc] bg-white px-5 py-2.5 text-sm font-semibold text-[#475569] hover:border-primary hover:bg-primary/5"}>{t(item)}</button>
            ))}
          </div>

          {loading ? (
            <div className="flex h-80 items-center justify-center rounded-xl border border-dashed border-[#cbd5e1] bg-white text-sm font-medium text-[#64748b]"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("Memuat produk...")}</div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex h-80 items-center justify-center rounded-xl border border-dashed border-[#cbd5e1] bg-white text-center text-sm font-medium text-[#64748b]">{t("Belum ada produk. Tambahkan produk di halaman Inventaris, atau klik Add Item untuk item manual.")}</div>
          ) : (
            <div className="pos-grid">
              {filteredProducts.map((product) => {
                const cartQty = cart.find((item) => item.id === product.id)?.qty ?? 0;

                return (
                  <button key={product.id} onClick={() => addToCart(product)} className="group overflow-hidden rounded-xl border border-[#d7e2dc] bg-white text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary hover:shadow-[0_14px_34px_rgba(15,23,42,0.08)] active:scale-[0.98]">
                    <div className="relative h-28 overflow-hidden bg-[#f1f5f9] sm:h-32 lg:h-36">
                      <div className="flex h-full w-full items-center justify-center px-3 text-center text-xl font-black leading-tight text-primary sm:text-2xl lg:text-3xl"><span className="line-clamp-3">{product.name}</span></div>
                      <Badge variant={(product.stock ?? 0) < 8 ? "danger" : "default"} className="absolute right-3 top-3 normal-case tracking-normal">{t("Stok")}: {product.stock ?? "-"}</Badge>
                      {cartQty > 0 ? <Badge variant="success" className="absolute left-3 top-3 normal-case tracking-normal">Di cart: {cartQty}</Badge> : null}
                      {discountLabel(product) ? <Badge variant="warning" className="absolute bottom-3 left-3 normal-case tracking-normal">Diskon {discountLabel(product)}</Badge> : null}
                    </div>
                    <div className="p-3 lg:p-4">
                      <p className="line-clamp-2 min-h-[52px] text-lg font-black leading-tight text-[#0f172a] lg:min-h-[60px] lg:text-xl">{product.name}</p>
                      <div className="mt-2 flex items-center justify-between">
                        <div>
                          {productDiscountAmount(product) > 0 ? <p className="text-xs font-bold text-[#64748b] line-through">{formatCurrency(product.price)}</p> : null}
                          <p className="text-base font-extrabold text-primary lg:text-lg">{formatCurrency(productFinalPrice(product))}</p>
                        </div>
                        <span className="rounded-full border border-[#dbe6ef] bg-[#f8fafc] px-2 py-1 text-[11px] font-bold text-[#64748b]">SKU {product.sku.slice(-4)}</span>
                      </div>
                      {product.bulkPrices?.length ? <p className="mt-2 line-clamp-2 text-xs font-semibold text-emerald-700">{[...product.bulkPrices].sort((a, b) => a.quantity - b.quantity).map((offer) => `${offer.quantity} pcs ${formatCurrency(offer.total)}`).join(" · ")}</p> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <aside className={`fixed inset-x-0 bottom-0 z-50 flex max-h-[78vh] min-h-[280px] shrink-0 flex-col rounded-t-2xl border border-[#d7e2dc] bg-white shadow-[0_-18px_60px_rgba(15,23,42,0.20)] transition-transform duration-300 ease-out ${mobileCartOpen ? "translate-y-0" : "translate-y-[calc(100%-78px)]"} lg:static lg:z-auto lg:h-full lg:max-h-none lg:min-h-[360px] lg:w-[460px] lg:translate-y-0 lg:rounded-none lg:border-l lg:border-r-0 lg:border-t-0 lg:shadow-none`}>
        <div className="border-b border-[#e2e8f0] px-4 py-2.5 lg:p-6">
          <button
            type="button"
            onClick={() => setMobileCartOpen((open) => !open)}
            className="mb-1.5 flex w-full items-center justify-center text-[#64748b] lg:hidden"
            aria-label={mobileCartOpen ? "Tutup keranjang" : "Buka keranjang"}
          >
            <span className="mr-2 h-1.5 w-11 rounded-full bg-[#cbd5e1]" />
            {mobileCartOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
          <div className="relative flex items-center justify-between gap-3">
            <button type="button" onClick={() => setMobileCartOpen((open) => !open)} className="flex min-w-0 flex-1 items-center gap-3 text-left lg:pointer-events-none">
              <ShoppingCart className="h-5 w-5 shrink-0 text-primary lg:h-6 lg:w-6" />
              <div className="min-w-0">
                <h3 className="text-lg font-black leading-tight text-[#0f172a] lg:text-xl">{t("Keranjang")}</h3>
                <p className="text-xs font-semibold text-[#64748b]">{totalItems} item • {cart.length} {t("jenis barang")}</p>
              </div>
            </button>
            <div className="text-right lg:hidden">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748b]">{t("Total")}</p>
              <p className="text-base font-black text-primary">{formatCurrency(total)}</p>
            </div>
            <button
              type="button"
              onClick={() => setCartMenuOpen((open) => !open)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#d7e2dc] bg-white text-[#0f172a] transition hover:border-primary hover:text-primary"
              aria-label="Menu keranjang"
            >
              <MoreVertical className="h-5 w-5" />
            </button>
            {cartMenuOpen ? (
              <div className="absolute right-0 top-12 z-[60] w-56 overflow-hidden rounded-xl border border-[#d7e2dc] bg-white shadow-2xl">
                <button
                  type="button"
                  onClick={() => { setPromoModalOpen(true); setCartMenuOpen(false); }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc]"
                >
                  <BadgePercent className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 truncate">{appliedPromo ? `Kode ${appliedPromo.code}` : "Kode Diskon"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDiscountModalOpen(true);
                    setCartMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc]"
                >
                  <CreditCard className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  {t("Atur Diskon")}
                </button>
                <button
                  type="button"
                  onClick={() => openPayment("debt")}
                  disabled={cart.length === 0}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <NotebookPen className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  {t("Catat Hutang")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setQtyDrafts({});
                    setCartMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm font-bold text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {t("Bersihkan")}
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="min-h-0 max-h-[32vh] flex-1 overflow-auto p-3 custom-scrollbar lg:max-h-none lg:p-4">
          {cart.length > 0 ? (
            <div className="sticky top-0 z-10 mb-3 bg-white/95 pb-2 backdrop-blur">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748b]" />
                <Input
                  value={cartSearch}
                  onChange={(event) => setCartSearch(event.target.value)}
                  placeholder={t("Cari barang di keranjang...")}
                  className="h-10 rounded-xl border-[#d7e2dc] bg-white pl-10 text-sm font-semibold"
                />
              </div>
            </div>
          ) : null}
          {cart.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] text-center text-sm font-medium text-[#64748b]">{t("Keranjang masih kosong. Klik kartu produk di kiri, scan SKU lalu Enter, atau tekan Add Item untuk menambahkan barang.")}</div>
          ) : filteredCart.length === 0 ? (
            <div className="flex min-h-32 items-center justify-center rounded-xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] px-4 text-center text-sm font-semibold text-[#64748b]">{t("Barang tidak ditemukan di keranjang.")}</div>
          ) : (
            <div className="space-y-2">
              {filteredCart.map((item) => {
                const beforeCode = itemTotal(item);
                const codeDiscount = itemPromoSavings(item);
                const afterCode = Math.max(0, beforeCode - codeDiscount);
                const unitBeforeCode = beforeCode / item.qty;
                const unitAfterCode = afterCode / item.qty;
                return (
                <div key={item.id} className="rounded-xl border border-[#d7e2dc] bg-[#f8fafc] p-2.5 shadow-sm lg:p-3">
                  <div className="flex items-start gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2"><p className="truncate text-sm font-bold lg:text-base lg:font-semibold">{item.name}</p>{item.isManual ? <Badge variant="warning" className="normal-case tracking-normal">Manual</Badge> : null}</div>
                      {codeDiscount > 0 ? <>
                        <p className="text-xs text-slate-500"><span className="line-through">{formatCurrency(unitBeforeCode)}</span><span className="ml-2 font-bold text-primary">{Number.isInteger(unitAfterCode) ? "" : "≈ "}{formatCurrency(unitAfterCode)} / pcs</span></p>
                      </> : <p className="text-sm font-bold text-primary">{formatCurrency(productFinalPrice(item) - manualItemDiscount(productFinalPrice(item), item.manualDiscountType, item.manualDiscountValue))} / pcs</p>}
                      {codeDiscount > 0 ? <p className="text-xs font-semibold text-emerald-700">Kode {appliedPromo?.code}: -{formatCurrency(codeDiscount)}</p> : null}
                      {item.bulkPrices?.length && beforeCode < (productFinalPrice(item) - manualItemDiscount(productFinalPrice(item), item.manualDiscountType, item.manualDiscountValue)) * item.qty ? <p className="text-xs font-semibold text-emerald-700">Harga paket: {formatCurrency(beforeCode)}</p> : null}
                      {manualItemDiscount(productFinalPrice(item), item.manualDiscountType, item.manualDiscountValue) > 0 ? <p className="text-xs font-semibold text-amber-700">Diskon manual {formatCurrency(manualItemDiscount(productFinalPrice(item), item.manualDiscountType, item.manualDiscountValue))} / pcs</p> : null}
                    </div>
                    <button type="button" onClick={() => removeCartItem(item.id)} aria-label={`Hapus ${item.name} dari keranjang`} className="flex h-8 w-8 items-center justify-center rounded-full text-red-600 hover:bg-red-50 lg:h-9 lg:w-9"><Trash2 className="h-4 w-4" /></button>
                  </div>
                  <div className="mt-2 grid grid-cols-[minmax(0,140px)_auto] items-end gap-2 lg:grid-cols-[1fr_auto] lg:gap-3">
                    <div className="grid grid-cols-3 items-center gap-1.5 rounded-xl bg-white p-1.5 lg:gap-2 lg:p-2">
                      <button onClick={() => updateQty(item.id, item.qty - 1)} className="flex h-8 items-center justify-center rounded-lg border border-[#bccac0] lg:h-9"><Minus className="h-4 w-4" /></button>
                      <Input
                        type="number"
                        min={1}
                        value={qtyDrafts[item.id] ?? item.qty}
                        onChange={(event) => setQtyDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                        onBlur={() => commitQty(item.id)}
                        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                        className="h-8 px-1 text-center text-sm font-bold lg:h-9 lg:px-2"
                        aria-label={`Quantity ${item.name}`}
                      />
                      <button onClick={() => updateQty(item.id, item.qty + 1)} className="flex h-8 items-center justify-center rounded-lg border border-[#bccac0] lg:h-9"><Plus className="h-4 w-4" /></button>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#3d4a42] lg:text-[11px] lg:tracking-[0.16em]">{codeDiscount > 0 ? "Setelah kode" : "Subtotal"}</p>
                      {codeDiscount > 0 ? <p className="text-xs text-slate-500 line-through">{formatCurrency(beforeCode)}</p> : null}
                      <p className="text-sm font-extrabold text-[#0b1c30] lg:text-lg">{formatCurrency(afterCode)}</p>
                    </div>
                  </div>
                  <button type="button" onClick={() => openItemDiscount(item)} className="mt-1.5 text-xs font-bold text-amber-800 underline underline-offset-2 hover:text-amber-950">Atur diskon item</button>
                </div>
              );})}
            </div>
          )}
        </div>

        <div className="border-t border-[#d7e2dc] bg-[#eef6f3] p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:px-5 lg:py-3">
          <button type="button" onClick={() => setShowPriceDetails((open) => !open)} aria-expanded={showPriceDetails} className="flex w-full items-center justify-between gap-2 text-left text-sm font-bold text-[#0f172a]">
            <span>{totalItems} item · {t("Total")}</span>
            <span className="flex items-center gap-1 text-lg font-black text-primary">{formatCurrency(total)} {showPriceDetails ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}</span>
          </button>
          {appliedPromo ? <p className="mt-0.5 text-xs font-semibold text-emerald-700">Kode {appliedPromo.code} {promoDiscountAmount > 0 ? `−${formatCurrency(promoDiscountAmount)}` : "tidak berlaku untuk barang saat ini"} · ubah di menu ⋮</p> : null}
          {showPriceDetails ? (
            <div className="mt-2 space-y-1 border-t border-[#d7e2dc] pt-2 text-sm">
              <div className="flex justify-between"><span>{manualItemDiscountAmount > 0 ? "Subtotal sebelum diskon manual" : t("Subtotal barang × qty")}</span><span>{formatCurrency(subtotalBeforeManualDiscount)}</span></div>
              {manualItemDiscountAmount > 0 ? <div className="flex justify-between text-amber-700"><span>Diskon manual item</span><span>-{formatCurrency(manualItemDiscountAmount)}</span></div> : null}
              {promoDiscountAmount > 0 ? <div className="flex justify-between text-emerald-700"><span>Kode {appliedPromo?.code}</span><span>-{formatCurrency(promoDiscountAmount)}</span></div> : null}
              {checkoutDiscountAmount > 0 ? <div className="flex justify-between text-amber-700"><span>{t("Diskon Transaksi")}</span><span>-{formatCurrency(checkoutDiscountAmount)}</span></div> : null}
            </div>
          ) : null}
          <div className="mt-2 grid gap-2">
            <Button size="lg" onClick={() => openPayment("cash")} disabled={cart.length === 0} className="h-10 w-full rounded-lg text-sm lg:h-11 lg:text-base"><CreditCard className="mr-2 h-4 w-4" /> {t("Tunai (Cash)")}</Button>
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" variant="outline" onClick={() => openPayment("qris_static")} disabled={cart.length === 0} className="h-10 rounded-lg px-2 text-sm lg:h-11"><QrCode className="mr-1.5 h-4 w-4" /> QRIS Statis</Button>
              <Button size="lg" variant="outline" onClick={() => openPayment("qris_pakasir")} disabled={cart.length === 0 || !isOnline} className="h-10 rounded-lg px-2 text-sm lg:h-11"><WalletCards className="mr-1.5 h-4 w-4" /> QRIS KasirKita</Button>
            </div>
          </div>
        </div>
      </aside>

      <Modal open={promoModalOpen} title="Kode diskon produk" description="Masukkan kode untuk menerapkan harga khusus pada barang yang sesuai di keranjang." onClose={() => setPromoModalOpen(false)}>
        <div className="space-y-3">
          <Label htmlFor="pos-promo-code">Kode diskon</Label>
          <div className="flex gap-2"><Input id="pos-promo-code" value={promoInput} onChange={(event) => { setPromoInput(event.target.value.toUpperCase()); setPromoMessage(""); }} onKeyDown={(event) => { if (event.key === "Enter") void applyPromo(); }} placeholder="Contoh: HARGAAGEN" /><Button variant="outline" disabled={promoBusy || !promoInput.trim() || !cart.length} onClick={() => void applyPromo()}>{promoBusy ? "Memeriksa..." : "Pakai"}</Button></div>
          {promoMessage ? <p role="status" className={`text-sm font-semibold ${promoMessage.includes("diterapkan") ? "text-emerald-700" : "text-red-700"}`}>{promoMessage}</p> : null}
          {appliedPromo && !promoDiscountAmount ? <p className="text-sm font-semibold text-amber-700">Kode ini tidak berlaku untuk barang yang tersisa di keranjang.</p> : null}
          {appliedPromo ? <Button type="button" variant="outline" onClick={() => { setAppliedPromo(null); setPromoInput(""); setPromoMessage("Kode diskon dihapus."); }}>Hapus kode</Button> : null}
        </div>
      </Modal>

      <Modal open={skuScannerOpen} title={t("Scan SKU Kamera")} description={t("Arahkan kamera ke barcode produk. SKU yang cocok langsung masuk keranjang.")} onClose={() => setSkuScannerOpen(false)}>
        <div className="space-y-4">
          <div className="relative overflow-hidden rounded-3xl border border-[#bccac0] bg-[#0b1c30]">
            <video ref={videoRef} className="aspect-[4/3] w-full object-cover" muted playsInline autoPlay />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-28 w-[78%] rounded-2xl border-2 border-emerald-300 shadow-[0_0_0_999px_rgba(11,28,48,0.35)]" />
              <ScanLine className="absolute h-10 w-10 text-emerald-200" />
            </div>
            {scannerStarting ? (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0b1c30]/50 text-white">
                <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {t("Membuka kamera...")}
              </div>
            ) : null}
          </div>

          <div className="rounded-2xl bg-[#eff4ff] p-4 text-sm font-semibold text-[#3d4a42]">
            <p>{t(scannerMessage)}</p>
            {lastScannedSku ? <p className="mt-2 text-primary">{t("Terakhir terbaca")}: {lastScannedSku}</p> : null}
            <p className="mt-2 text-xs font-medium">
              {t("Di HP, kamera hanya aktif pada HTTPS. Gunakan domain Vercel/HTTPS untuk testing dari perangkat lain.")}
            </p>
          </div>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setSkuScannerOpen(false)}>
              {t("Tutup")}
            </Button>
            <Button onClick={openSkuScanner} disabled={scannerStarting}>
              {scannerStarting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}
              {t("Scan Ulang")}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={manualItemOpen} title={t("Add Item Manual")} description={t("Tambahkan item langsung ke keranjang tanpa harus terdaftar di inventaris.")} onClose={() => setManualItemOpen(false)}>
        {error ? (
          <div className="mb-4 rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-700">
            <p>{error}</p>
            <UpgradeSubscriptionCta message={error} />
          </div>
        ) : null}
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2 md:col-span-2">
              <Label>{t("Nama item")}</Label>
              <Input value={manualItem.name} onChange={(event) => setManualItem((current) => ({ ...current, name: event.target.value }))} placeholder={t("Contoh: Es batu tambahan")} autoFocus />
            </div>
            <div className="space-y-2">
              <Label>{t("SKU / Kode opsional")}</Label>
              <Input value={manualItem.sku} onChange={(event) => setManualItem((current) => ({ ...current, sku: event.target.value }))} placeholder={t("Auto jika kosong")} />
            </div>
            <div className="space-y-2">
              <Label>{t("Quantity")}</Label>
              <Input type="number" min={1} value={manualItem.quantity} onChange={(event) => setManualItem((current) => ({ ...current, quantity: event.target.value }))} />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>{t("Harga per item")}</Label>
              <Input type="number" min={0} value={manualItem.price} onChange={(event) => setManualItem((current) => ({ ...current, price: event.target.value }))} placeholder={t("Contoh 15000")} />
            </div>
          </div>
          <div className="rounded-2xl bg-[#eff4ff] p-4">
            <p className="text-sm font-semibold text-[#3d4a42]">{t("Subtotal manual")}</p>
            <p className="text-3xl font-extrabold text-primary">{formatCurrency((Number(manualItem.price) || 0) * (Number(manualItem.quantity) || 0))}</p>
            <p className="mt-1 text-xs text-[#3d4a42]">{t("Rumus: harga per item × quantity.")}</p>
          </div>
          <Button className="w-full" size="lg" onClick={addManualItem}>
            <PackagePlus className="mr-2 h-5 w-5" /> {t("Tambahkan ke Keranjang")}
          </Button>
        </div>
      </Modal>

      <Modal open={itemDiscountId !== null} title="Diskon item untuk transaksi ini" description="Berlaku per pcs pada item yang dipilih. Harga dan diskon inventaris tidak berubah." onClose={() => setItemDiscountId(null)}>
        <div className="space-y-4">
          <p className="font-bold">{cart.find((item) => item.id === itemDiscountId)?.name}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2"><Label>Mode Diskon</Label><select value={itemDiscountType} onChange={(event) => setItemDiscountType(event.target.value as DiscountType)} className="h-11 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm font-semibold"><option value="none">Tanpa Diskon</option><option value="percent">Persen</option><option value="amount">Nominal Rupiah per pcs</option></select></div>
            <div className="space-y-2"><Label>Nilai Diskon</Label><Input type="number" min={0} max={itemDiscountType === "percent" ? 100 : undefined} value={itemDiscountValue} onChange={(event) => setItemDiscountValue(event.target.value)} disabled={itemDiscountType === "none"} placeholder={itemDiscountType === "percent" ? "10" : "500"} /></div>
          </div>
          <p className="text-sm text-[#64748b]">Diskon diterapkan setelah harga paket jika item memiliki harga paket.</p>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setCart((current) => current.map((item) => item.id === itemDiscountId ? { ...item, manualDiscountType: "none", manualDiscountValue: 0 } : item)); setItemDiscountId(null); }}>Hapus diskon</Button><Button onClick={saveItemDiscount}>Simpan Diskon</Button></div>
        </div>
      </Modal>

      <Modal open={discountModalOpen} title={t("Diskon Transaksi")} description={t("Atur diskon untuk seluruh keranjang tanpa memenuhi area payment.")} onClose={() => setDiscountModalOpen(false)}>
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#eff4ff] p-4">
            <p className="text-sm font-semibold text-[#3d4a42]">{manualItemDiscountAmount > 0 ? "Subtotal sebelum diskon manual" : t("Subtotal barang × qty")}</p>
            <p className="text-3xl font-black text-[#0f172a]">{formatCurrency(subtotalBeforeManualDiscount)}</p>
            {manualItemDiscountAmount > 0 ? <p className="mt-1 text-sm font-bold text-amber-700">Diskon manual item: -{formatCurrency(manualItemDiscountAmount)}</p> : null}
            {promoDiscountAmount > 0 ? <p className="mt-1 text-sm font-bold text-emerald-700">Kode {appliedPromo?.code}: -{formatCurrency(promoDiscountAmount)}</p> : null}
            {checkoutDiscountAmount > 0 ? <p className="mt-1 text-sm font-bold text-amber-700">-{formatCurrency(checkoutDiscountAmount)}</p> : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>{t("Mode Diskon")}</Label>
              <select value={checkoutDiscountType} onChange={(event) => setCheckoutDiscountType(event.target.value as DiscountType)} className="h-11 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm font-semibold outline-none focus:ring-2 focus:ring-primary">
                <option value="none">{t("Tanpa Diskon")}</option>
                <option value="percent">{t("Persen")}</option>
                <option value="amount">{t("Nominal Rupiah")}</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label>{t("Nilai Diskon")}</Label>
              <Input
                type="number"
                min={0}
                max={checkoutDiscountType === "percent" ? 100 : undefined}
                value={checkoutDiscountValue}
                onChange={(event) => setCheckoutDiscountValue(event.target.value)}
                disabled={checkoutDiscountType === "none"}
                placeholder={checkoutDiscountType === "percent" ? "10" : "5000"}
                className="h-11 rounded-xl"
              />
            </div>
          </div>
          <div className="rounded-2xl border border-[#bccac0] bg-white p-4">
            <div className="flex justify-between text-sm font-semibold text-[#3d4a42]"><span>{t("Subtotal")}</span><span>{formatCurrency(subtotalBeforeManualDiscount)}</span></div>
            {manualItemDiscountAmount > 0 ? <div className="mt-2 flex justify-between text-sm font-semibold text-amber-700"><span>Diskon manual item</span><span>-{formatCurrency(manualItemDiscountAmount)}</span></div> : null}
            {promoDiscountAmount > 0 ? <div className="mt-2 flex justify-between text-sm font-semibold text-emerald-700"><span>Kode {appliedPromo?.code}</span><span>-{formatCurrency(promoDiscountAmount)}</span></div> : null}
            <div className="mt-2 flex justify-between text-sm font-semibold text-amber-700"><span>{t("Diskon")}</span><span>-{formatCurrency(checkoutDiscountAmount)}</span></div>
            <div className="mt-3 flex justify-between border-t border-[#d7e2dc] pt-3 text-lg font-black text-[#0f172a]"><span>{t("Total")}</span><span className="text-primary">{formatCurrency(total)}</span></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Button
              variant="outline"
              onClick={() => {
                setCheckoutDiscountType("none");
                setCheckoutDiscountValue("");
              }}
            >
              {t("Reset Diskon")}
            </Button>
            <Button onClick={() => setDiscountModalOpen(false)}>{t("Simpan Diskon")}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={paymentMethod !== null} title={paymentMethod ? methodLabel[paymentMethod] : "Pembayaran"} description="Transaksi dikirim ke API route backend dan disimpan ke SQLite lokal." onClose={() => !submitting ? setPaymentMethod(null) : undefined}>
        {error ? (
          <div className="mb-4 rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-700">
            <p>{error}</p>
            <UpgradeSubscriptionCta message={error} />
          </div>
        ) : null}

        {paymentMethod === "cash" ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#eff4ff] p-4">
              <p className="text-sm text-[#3d4a42]">Total</p>
              {manualItemDiscountAmount + promoDiscountAmount + checkoutDiscountAmount > 0 ? <p className="text-sm font-semibold text-[#3d4a42]">Subtotal {formatCurrency(subtotalBeforeManualDiscount)} • Diskon -{formatCurrency(manualItemDiscountAmount + promoDiscountAmount + checkoutDiscountAmount)}</p> : null}
              <p className="text-4xl font-extrabold text-primary">{formatCurrency(total)}</p>
            </div>
            <div className="space-y-2"><Label>Uang diterima</Label><Input type="number" value={cashReceived || ""} onChange={(event) => setCashReceived(Number(event.target.value))} placeholder="Contoh 100000" /></div>
            <div className="rounded-2xl border border-[#bccac0] p-4"><p className="text-sm text-[#3d4a42]">Kembalian</p><p className="text-3xl font-extrabold text-primary">{formatCurrency(change)}</p></div>
            <Button className="w-full" size="lg" disabled={cashReceived < total || submitting} onClick={() => completeCheckout("cash")}>{submitting ? "Menyimpan..." : "Selesaikan Transaksi"}</Button>
          </div>
        ) : null}

        {paymentMethod === "qris_static" ? (
          <div className="space-y-4 text-center">
            <div className="receipt-grid mx-auto flex h-72 w-72 items-center justify-center overflow-hidden rounded-3xl border bg-white">
              {shopQrisImage ? (
                <img src={shopQrisImage} alt={`QRIS Statis ${shopName}`} className="h-full w-full object-contain p-4" />
              ) : (
                <div>
                  <QrCode className="mx-auto h-28 w-28 text-primary" />
                  <p className="mt-3 font-bold">QRIS Statis belum diupload</p>
                  <p className="text-sm text-[#3d4a42]">Owner dapat upload di Admin Management → Edit Admin.</p>
                </div>
              )}
            </div>
            <div>
              <p className="font-bold">QRIS Statis {shopName}</p>
              <p className="text-sm text-[#3d4a42]">Total {formatCurrency(total)}</p>
              {manualItemDiscountAmount + promoDiscountAmount + checkoutDiscountAmount > 0 ? <p className="text-xs text-[#3d4a42]">Diskon manual dan kode -{formatCurrency(manualItemDiscountAmount + promoDiscountAmount + checkoutDiscountAmount)}</p> : null}
            </div>
            <p className="text-sm text-[#3d4a42]">Admin konfirmasi setelah pembeli menunjukkan pembayaran berhasil.</p>
            <Button className="w-full" size="lg" disabled={submitting} onClick={() => completeCheckout("qris_static")}>{submitting ? "Menyimpan..." : "Pembayaran Diterima"}</Button>
          </div>
        ) : null}

        {paymentMethod === "qris_pakasir" ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex min-h-72 w-72 items-center justify-center rounded-3xl border border-[#bccac0] bg-white p-4 shadow-sm">
              {paymentStatus === "paid" ? (
                <CheckCircle2 className="h-28 w-28 text-emerald-500" />
              ) : submitting ? (
                <Loader2 className="h-16 w-16 animate-spin text-primary" />
              ) : pakasirPayment?.qrImageDataUrl ? (
                <img src={pakasirPayment.qrImageDataUrl} alt={`QRIS KasirKita ${pakasirPayment.orderId}`} className="h-full w-full rounded-2xl object-contain" />
              ) : (
                <div className="flex h-60 w-60 flex-col items-center justify-center rounded-2xl bg-[#eff4ff] p-6 text-[#3d4a42]">
                  <QrCode className="mb-3 h-16 w-16" />
                  <p className="text-sm font-semibold">Membuat QRIS KasirKita...</p>
                </div>
              )}
            </div>
            <div className="space-y-1">
              <p className="font-bold">Order ID {pakasirPayment?.orderId ?? "Membuat order..."}</p>
              <p className="text-sm text-[#3d4a42]">Nominal barang {formatCurrency(total)}</p>
              {pakasirPayment?.fee ? <p className="text-xs text-[#3d4a42]">Fee QRIS {formatCurrency(pakasirPayment.fee)} • Total bayar {formatCurrency(pakasirPayment.totalPayment ?? total)}</p> : null}
              {pakasirPayment?.expiredAt ? <p className="text-xs text-[#3d4a42]">Expired: {new Date(pakasirPayment.expiredAt).toLocaleString("id-ID")}</p> : null}
              <Badge variant={paymentStatus === "paid" ? "success" : paymentStatus === "failed" ? "danger" : "warning"} className="mt-3 normal-case tracking-normal">
                {paymentStatus === "paid" ? "Paid / Success" : paymentStatus === "failed" ? "Gagal" : "Menunggu pembayaran QRIS KasirKita"}
              </Badge>
            </div>
            {pakasirPayment?.paymentUrl ? (
              <a href={pakasirPayment.paymentUrl} target="_blank" rel="noreferrer" className="inline-flex w-full items-center justify-center rounded-xl border border-primary px-4 py-3 text-sm font-bold text-primary hover:bg-[#eff4ff]">
                Buka halaman bayar QRIS KasirKita
              </a>
            ) : null}
            <Button variant="outline" onClick={() => setPaymentMethod(null)} disabled={submitting}>Batal</Button>
          </div>
        ) : null}

        {paymentMethod === "debt" ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#213145] p-4 text-white"><div className="flex items-center justify-between"><div><p className="text-sm text-white/70">Nominal Hutang</p>{manualItemDiscountAmount + promoDiscountAmount + checkoutDiscountAmount > 0 ? <p className="text-xs text-white/70">Diskon manual dan kode -{formatCurrency(manualItemDiscountAmount + promoDiscountAmount + checkoutDiscountAmount)}</p> : null}<p className="text-4xl font-extrabold">{formatCurrency(total)}</p></div><NotebookPen className="h-10 w-10 text-emerald-200" /></div></div>
            <div className="grid gap-3 md:grid-cols-2"><div className="space-y-2"><Label>Nama pelanggan</Label><Input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Contoh Pak Rudi" /></div><div className="space-y-2"><Label>No. HP</Label><Input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="08xxxxxxxxxx" /></div></div>
            <div className="grid gap-3 md:grid-cols-2"><div className="space-y-2"><Label>Jatuh tempo</Label><Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></div><div className="space-y-2"><Label>Status awal</Label><Select defaultValue="Belum Lunas" disabled><option>Belum Lunas</option></Select></div></div>
            <div className="space-y-2"><Label>Catatan</Label><Textarea value={debtNote} onChange={(event) => setDebtNote(event.target.value)} placeholder="Alamat, alasan, atau catatan pelanggan..." /></div>
            <div className="rounded-2xl border border-[#bccac0] bg-[#eff4ff] p-4 text-sm text-[#3d4a42]"><div className="flex items-center gap-2 font-bold text-[#0b1c30]"><Clock className="h-4 w-4" /> Masuk ke Buku Hutang</div><p className="mt-2">Transaksi akan tercatat sebagai metode <b>Hutang</b> dan muncul di halaman Catatan Hutang.</p></div>
            <Button className="w-full" size="lg" disabled={!customerName || !dueDate || submitting} onClick={() => completeCheckout("debt")}>{submitting ? "Menyimpan..." : "Simpan Catatan Hutang"}</Button>
          </div>
        ) : null}
      </Modal>

      {successOpen && successSummary ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#0b1c30]/45 px-4 backdrop-blur-sm">
          <div className="relative w-full max-w-md overflow-hidden rounded-[2rem] border border-emerald-200 bg-white p-8 text-center shadow-[0_24px_80px_rgba(11,28,48,0.28)]">
            <div className="mx-auto mb-5 flex h-24 w-24 items-center justify-center rounded-full bg-emerald-100 text-primary ring-8 ring-emerald-50">
              <CheckCircle2 className="h-14 w-14" />
            </div>

            <p className="text-xs font-bold uppercase tracking-[0.24em] text-[#3d4a42]">{successSummary.queued ? "Tersimpan offline" : "Pembayaran selesai"}</p>
            <h3 className="mt-2 text-3xl font-extrabold text-[#0b1c30]">{successSummary.queued ? "Masuk Antrean" : "Transaksi Berhasil"}</h3>
            <p className="mt-3 text-sm text-[#3d4a42]">
              {methodLabel[successSummary.method]} • {successSummary.totalItems} item
            </p>
            {successSummary.queued ? <p className="mt-2 text-sm font-semibold text-amber-700">Akan dikirim otomatis saat internet kembali.</p> : null}
            <p className="mt-4 text-4xl font-black text-primary">{formatCurrency(successSummary.total)}</p>
            {lastReceipt ? (
              <div className="mt-6 flex items-stretch gap-3">
                <Button className="h-12 min-w-0 flex-1" onClick={startNewTransaction}>Transaksi Baru</Button>
                <div className="flex shrink-0">
                  <button
                    type="button"
                    onClick={() => setReceiptMenuOpen((open) => !open)}
                    className="flex h-12 w-12 items-center justify-center rounded-xl border border-primary bg-white text-primary transition hover:bg-primary/5"
                    aria-label="Menu struk"
                  >
                    <MoreVertical className="h-5 w-5" />
                  </button>
                  {receiptMenuOpen ? (
                    <div
                      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0b1c30]/35 px-4 backdrop-blur-[2px]"
                      onMouseDown={(event) => {
                        if (event.target === event.currentTarget) setReceiptMenuOpen(false);
                      }}
                    >
                      <div className="w-full max-w-xs overflow-hidden rounded-2xl border border-[#d7e2dc] bg-white p-2 text-left shadow-2xl">
                        <div className="flex items-center justify-between px-3 py-2">
                          <p className="font-extrabold text-[#0b1c30]">{t("Bagikan & Cetak Struk")}</p>
                          <button type="button" onClick={() => setReceiptMenuOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#64748b] hover:bg-[#f1f5f9]" aria-label={t("Tutup")}>
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="max-h-[60vh] overflow-y-auto">
                          <button type="button" onClick={() => { void directPrintThermalReceipt(lastReceipt); setReceiptMenuOpen(false); }} disabled={directPrinting} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold hover:bg-[#f8fafc]"><Printer className="h-4 w-4 text-primary" />{directPrinting ? t("Mencetak...") : "Print"}</button>
                          <button
                            type="button"
                            onClick={() => {
                              shareWhatsAppReceipt(lastReceipt);
                              setReceiptMenuOpen(false);
                            }}
                            className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc]"
                          >
                            <Send className="h-4 w-4 text-primary" />
                            WhatsApp
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              copyReceiptLink(lastReceipt);
                              setReceiptMenuOpen(false);
                            }}
                            disabled={!lastReceipt.publicUrl}
                            className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Copy className="h-4 w-4 text-primary" />
                            {t("Salin Link")}
                          </button>
                          {lastReceipt.pdfUrl ? <a href={lastReceipt.pdfUrl} download onClick={() => setReceiptMenuOpen(false)} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc]"><Download className="h-4 w-4 text-primary" />{t("Unduh Struk PDF")}</a> : null}
                          <button type="button" onClick={() => { void copyReceiptPdfLink(lastReceipt); setReceiptMenuOpen(false); }} disabled={!lastReceipt.pdfUrl} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-sm font-bold text-[#0f172a] hover:bg-[#f8fafc] disabled:opacity-50"><Copy className="h-4 w-4 text-primary" />{t("Salin Link PDF")}</button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="mt-6 h-2 overflow-hidden rounded-full bg-[#eff4ff]">
                <div className="h-full w-full animate-pulse rounded-full bg-primary" />
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
