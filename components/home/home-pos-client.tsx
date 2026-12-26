"use client";

import { containsSku } from "@/lib/product-sku";
import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, Minus, PackagePlus, Plus, QrCode, RefreshCw, Search, ShoppingCart, Trash2 } from "lucide-react";
import { api, ApiError, type CheckoutItem, type CheckoutPayload, type CheckoutResponse, type PaymentMethod, type ProductRecord, type SessionUser } from "@/lib/api-client";
import { applyConfirmedCheckoutToCache, cacheProducts, enqueueOfflineCheckout, initializeOfflinePos, isProductCacheFresh, PRODUCT_CACHE_MAX_AGE_MS, readCachedProducts, readOfflineCheckouts, replaceOfflineCheckouts, subscribeOfflineData, type OfflineCheckout } from "@/lib/offline-pos";
import { readCachedSession } from "@/lib/offline-session";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Modal } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useAppLanguage } from "@/lib/i18n";
import { manualItemDiscount, posItemTotal, type ItemDiscountType } from "@/lib/pos-item-pricing";

type CartItem = ProductRecord & { qty: number; isManual?: boolean; manualDiscountType?: ItemDiscountType; manualDiscountValue?: number };
type PaymentStatus = "idle" | "waiting" | "paid" | "failed";

type ManualItem = {
  name: string;
  sku: string;
  price: string;
  costPrice: string;
  quantity: string;
  stock: string;
  saveToInventory: boolean;
};

const emptyManualItem: ManualItem = {
  name: "",
  sku: "",
  price: "",
  costPrice: "0",
  quantity: "1",
  stock: "",
  saveToInventory: false,
};

const methodLabel: Record<PaymentMethod, string> = {
  cash: "Tunai",
  qris_static: "QRIS Statis",
  qris_pakasir: "QRIS KasirKita",
  debt: "Catat Hutang",
};

function makeManualId() {
  return `manual-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function HomePosClient() {
  const { t } = useAppLanguage();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [shopName, setShopName] = useState("KasirKita");
  const [shopQrisImage, setShopQrisImage] = useState("");
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [itemDiscountId, setItemDiscountId] = useState<string | null>(null);
  const [itemDiscountType, setItemDiscountType] = useState<ItemDiscountType>("none");
  const [itemDiscountValue, setItemDiscountValue] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualItem, setManualItem] = useState<ManualItem>(emptyManualItem);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(null);
  const [cashReceived, setCashReceived] = useState(0);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>("idle");
  const [pakasirPayment, setPakasirPayment] = useState<CheckoutResponse["payment"] | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [debtNote, setDebtNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState<OfflineCheckout[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);

  const isAdmin = user?.role === "admin";

  async function loadData(background = false) {
    const cachedProducts = readCachedProducts();
    const cachedSession = readCachedSession();
    if (cachedSession?.user) {
      setUser(cachedSession.user);
      if (cachedSession.shop?.name || cachedSession.user.shopName) setShopName(cachedSession.shop?.name || cachedSession.user.shopName || "KasirKita");
      setShopQrisImage(cachedSession.shop?.qrisStaticImageUrl ?? "");
    }
    if (cachedProducts?.products.length) {
      setProducts(cachedProducts.products.filter((product) => product.isActive !== false));
      setLoading(false);
    } else if (!background) {
      setLoading(true);
    }
    if (!background) setError(null);

    try {
      const me = await api.me();
      setUser(me.user);
      if (me.shop?.name) setShopName(me.shop.name);
      setShopQrisImage(me.shop?.qrisStaticImageUrl ?? "");
      if (me.user.role !== "admin") {
        setProducts([]);
        setError("Checkout di halaman utama hanya untuk akun admin kasir. Login sebagai admin untuk transaksi.");
        return;
      }
      const rows = await api.products.list();
      const activeProducts = rows.filter((product) => product.isActive !== false);
      setProducts(activeProducts);
      cacheProducts(activeProducts);
    } catch (err) {
      if (cachedSession?.user && typeof navigator !== "undefined" && !navigator.onLine) {
        setUser(cachedSession.user);
        if (cachedSession.shop?.name || cachedSession.user.shopName) setShopName(cachedSession.shop?.name || cachedSession.user.shopName || "KasirKita");
        setShopQrisImage(cachedSession.shop?.qrisStaticImageUrl ?? "");
        setProducts(cachedProducts?.products.filter((product) => product.isActive !== false) ?? []);
        setError(cachedProducts?.products.length ? null : "Produk offline belum tersedia. Buka POS sekali saat online untuk membuat cache.");
      } else if (err instanceof ApiError && err.status === 401) {
        setError("Login sebagai admin untuk memakai quick POS di halaman utama.");
      } else if (cachedProducts?.products.length) {
        setProducts(cachedProducts.products.filter((product) => product.isActive !== false));
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : "Gagal memuat data kasir");
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setIsOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    setOfflineQueue(readOfflineCheckouts());
    const cached = readCachedProducts();
    const cachedSession = readCachedSession();
    if (cachedSession?.user) {
      setUser(cachedSession.user);
      setShopName(cachedSession.shop?.name || cachedSession.user.shopName || "KasirKita");
      setShopQrisImage(cachedSession.shop?.qrisStaticImageUrl ?? "");
    }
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
      if (!isProductCacheFresh(hydrated)) void loadData(Boolean(hydrated?.products.length));
    });
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && !isProductCacheFresh(readCachedProducts())) void loadData(true);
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

  async function syncOfflineQueue() {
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
    if (syncedCount > 0) await loadData();
    setSyncingOffline(false);
  }

  useEffect(() => {
    if (!isOnline || offlineQueue.length === 0) return;
    syncOfflineQueue();
  }, [isOnline, offlineQueue.length]);

  useEffect(() => subscribeOfflineData(() => {
    setOfflineQueue(readOfflineCheckouts());
    const cached = readCachedProducts();
    if (cached?.products.length) setProducts(cached.products.filter((product) => product.isActive !== false));
  }), []);

  useEffect(() => {
    if (paymentMethod !== "qris_pakasir" || !pakasirPayment?.reference || paymentStatus !== "waiting") return;

    const timer = window.setInterval(async () => {
      try {
        const result = await api.pollPakasir(pakasirPayment.reference);
        if (result.status === "paid") {
          setPaymentStatus("paid");
          window.setTimeout(resetTransaction, 1200);
        } else if (result.status === "failed" || result.status === "cancelled") {
          setPaymentStatus("failed");
          setError("Pembayaran QRIS KasirKita gagal atau dibatalkan.");
        }
      } catch (err) {
        setPaymentStatus("failed");
        setError(err instanceof Error ? err.message : "Gagal cek status QRIS KasirKita");
      }
    }, pakasirPayment.pollEveryMs || 3000);

    return () => window.clearInterval(timer);
  }, [paymentMethod, pakasirPayment, paymentStatus]);

  const filteredProducts = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return products.slice(0, 4);
    return products.filter((product) => product.name.toLowerCase().includes(keyword) || containsSku(product, keyword)).slice(0, 6);
  }, [products, query]);

  const totalQty = cart.reduce((sum, item) => sum + item.qty, 0);
  const basePrice = (item: CartItem) => {
    const discount = item.discountType === "percent" ? Math.round(item.price * Math.min(item.discountValue ?? 0, 100) / 100) : item.discountType === "amount" ? Math.min(item.price, item.discountValue ?? 0) : 0;
    return Math.max(0, item.price - discount);
  };
  const itemTotal = (item: CartItem) => posItemTotal(basePrice(item), item.qty, item.bulkPrices, item.manualDiscountType, item.manualDiscountValue);
  const total = cart.reduce((sum, item) => sum + itemTotal(item), 0);
  const change = Math.max(cashReceived - total, 0);

  function addToCart(product: ProductRecord, quantity = 1) {
    const safeQty = Math.max(1, Math.floor(quantity));
    setCart((current) => {
      const found = current.find((item) => item.id === product.id);
      if (found) {
        return current.map((item) => item.id === product.id ? { ...item, qty: item.qty + safeQty } : item);
      }
      return [...current, { ...product, qty: safeQty }];
    });
  }

  function updateQty(id: string, qty: number) {
    setCart((current) => current.flatMap((item) => {
      if (item.id !== id) return [item];
      if (!Number.isFinite(qty) || qty <= 0) return [];
      return [{ ...item, qty: Math.floor(qty) }];
    }));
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

  function itemsPayload(): CheckoutItem[] {
    return cart.map((item) => ({
      productId: item.isManual ? undefined : item.id,
      sku: item.sku,
      name: item.name,
      originalPrice: item.price,
      price: basePrice(item),
      manualDiscountType: item.manualDiscountType ?? "none",
      manualDiscountValue: item.manualDiscountValue ?? 0,
      quantity: item.qty,
    }));
  }

  function resetTransaction() {
    setCart([]);
    setItemDiscountId(null);
    setPaymentMethod(null);
    setCashReceived(0);
    setPaymentStatus("idle");
    setPakasirPayment(null);
    setCustomerName("");
    setCustomerPhone("");
    setDebtNote("");
    setSubmitting(false);
  }

  async function addManualItem() {
    if (!isAdmin) {
      setError("Login sebagai admin untuk menambahkan item.");
      return;
    }

    const name = manualItem.name.trim();
    const price = Number(manualItem.price);
    const quantity = Math.max(1, Number(manualItem.quantity));
    const costPrice = Math.max(0, Number(manualItem.costPrice) || 0);
    const sku = manualItem.sku.trim() || `ITEM-${Date.now().toString().slice(-6)}`;

    if (!name || !Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity)) {
      setError("Isi nama barang, harga, dan quantity dengan benar.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      if (manualItem.saveToInventory) {
        const product = await api.products.create({
          name,
          sku,
          price: Math.round(price),
          costPrice: Math.round(costPrice),
          stock: manualItem.stock ? Number(manualItem.stock) : null,
        });
        setProducts((current) => [product, ...current]);
        addToCart(product, quantity);
      } else {
        setCart((current) => [
          ...current,
          {
            id: makeManualId(),
            sku,
            name,
            price: Math.round(price),
            costPrice: Math.round(costPrice),
            stock: null,
            photoUrl: null,
            isActive: true,
            isManual: true,
            qty: Math.floor(quantity),
          },
        ]);
      }
      setManualItem(emptyManualItem);
      setManualOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambahkan barang");
    } finally {
      setSubmitting(false);
    }
  }

  async function openPayment(method: PaymentMethod) {
    if (!isAdmin) {
      setError("Login sebagai admin untuk memproses pembayaran.");
      return;
    }
    if (cart.length === 0) {
      setError("Tambahkan barang ke keranjang dulu.");
      return;
    }

    setError(null);
    setPaymentMethod(method);
    setPaymentStatus(method === "qris_pakasir" ? "waiting" : "idle");
    setPakasirPayment(null);

    if (method === "qris_pakasir") {
      setSubmitting(true);
      try {
        const result = await api.checkout({ paymentMethod: "qris_pakasir", items: itemsPayload() });
        setPakasirPayment(result.payment ?? null);
      } catch (err) {
        setPaymentStatus("failed");
        setError(err instanceof Error ? err.message : "Gagal membuat pembayaran QRIS KasirKita");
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
      customerName: method === "debt" ? customerName : undefined,
      customerPhone: method === "debt" ? customerPhone : undefined,
      note: method === "debt" ? debtNote : undefined,
      items: itemsPayload(),
    };

    try {
      await api.checkout(payload);
      applyConfirmedCheckoutToCache(payload);
      setPaymentStatus("paid");
      window.setTimeout(resetTransaction, 900);
    } catch (err) {
      const shouldQueue = typeof navigator !== "undefined" && !navigator.onLine || !(err instanceof ApiError) || err.status === 408 || err.status >= 500;
      if (shouldQueue) {
        enqueueOfflineCheckout(payload);
        setOfflineQueue(readOfflineCheckouts());
        setPaymentStatus("paid");
        setError(t("Transaksi tersimpan offline. Akan sync otomatis saat internet kembali."));
        window.setTimeout(resetTransaction, 1200);
      } else {
        setPaymentStatus("failed");
        setError(err instanceof Error ? err.message : "Gagal menyimpan transaksi");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative overflow-hidden rounded-[1.75rem] border border-[#bccac0] bg-white shadow-[0_20px_60px_rgba(33,49,69,0.10)]">
      <div className="absolute inset-x-0 top-0 h-2 bg-primary" />
      <div className="p-5 sm:p-6">
        <div className="rounded-3xl bg-[#213145] p-5 text-white">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm text-white/60">{t("Total Belanja")}</p>
              <p className="mt-2 text-4xl font-extrabold">{formatCurrency(total)}</p>
              <p className="mt-1 text-xs text-white/60">{totalQty} {t("item dalam keranjang")}</p>
            </div>
            <QrCode className="h-12 w-12 shrink-0 text-emerald-200" />
          </div>
        </div>

        <div className="mt-5 flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#3d4a42]" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} className="pl-9" placeholder={t("Cari nama barang atau SKU...")} />
          </div>
          <Button variant="outline" onClick={() => setManualOpen(true)} disabled={!isAdmin} className="shrink-0">
            <PackagePlus className="mr-2 h-4 w-4" /> {t("Add")}
          </Button>
        </div>

        {error ? <p className="mt-3 rounded-2xl bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</p> : null}
        {offlineQueue.length > 0 ? (
          <button
            type="button"
            onClick={syncOfflineQueue}
            disabled={!isOnline || syncingOffline}
            className="mt-3 flex w-full items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-800 disabled:opacity-60"
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${syncingOffline ? "animate-spin" : ""}`} />
            {offlineQueue.length} pending sync
          </button>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <Button onClick={() => openPayment("cash")} disabled={!isAdmin || cart.length === 0}>{t("Tunai")}</Button>
          <Button variant="outline" onClick={() => openPayment("qris_pakasir")} disabled={!isAdmin || cart.length === 0}>QRIS KasirKita</Button>
          <Button variant="outline" onClick={() => openPayment("qris_static")} disabled={!isAdmin || cart.length === 0}>QRIS Statis</Button>
          <Button variant="navy" onClick={() => openPayment("debt")} disabled={!isAdmin || cart.length === 0}>{t("Catat Hutang")}</Button>
        </div>

        <div className="mt-5 space-y-3">
          {cart.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#bccac0] bg-[#f8f9ff] p-4 text-center text-sm text-[#3d4a42]">
              {loading ? t("Memuat produk...") : t("Cari produk, klik barang, atau Add Item untuk mulai transaksi.")}
            </div>
          ) : (
            cart.map((item) => (
              <div key={item.id} className="rounded-2xl border border-[#bccac0] bg-[#f8f9ff] p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{item.name}</p>
                    <p className="mt-1 text-xs text-[#3d4a42]">{formatCurrency(basePrice(item) - manualItemDiscount(basePrice(item), item.manualDiscountType, item.manualDiscountValue))} × {item.qty}</p>
                    {manualItemDiscount(basePrice(item), item.manualDiscountType, item.manualDiscountValue) > 0 ? <p className="text-xs font-semibold text-amber-700">Diskon transaksi {formatCurrency(manualItemDiscount(basePrice(item), item.manualDiscountType, item.manualDiscountValue))} / pcs</p> : null}
                  </div>
                  <button onClick={() => updateQty(item.id, 0)} className="text-[#3d4a42] hover:text-red-600" aria-label={`Hapus ${item.name}`}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <button type="button" onClick={() => openItemDiscount(item)} className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100">Atur diskon item</button>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <div className="grid w-32 grid-cols-3 overflow-hidden rounded-xl border border-[#bccac0] bg-white">
                    <button onClick={() => updateQty(item.id, item.qty - 1)} className="flex h-9 items-center justify-center"><Minus className="h-4 w-4" /></button>
                    <input value={item.qty} onChange={(event) => updateQty(item.id, Number(event.target.value))} className="h-9 w-full border-x border-[#bccac0] bg-white text-center text-sm font-bold outline-none" aria-label={`Quantity ${item.name}`} />
                    <button onClick={() => updateQty(item.id, item.qty + 1)} className="flex h-9 items-center justify-center"><Plus className="h-4 w-4" /></button>
                  </div>
                  <p className="text-right text-base font-extrabold text-primary">{formatCurrency(itemTotal(item))}</p>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="mt-4 rounded-2xl border border-[#bccac0] bg-white p-3">
          <div className="mb-2 flex items-center justify-between text-sm font-bold">
            <span className="flex items-center gap-2"><ShoppingCart className="h-4 w-4 text-primary" /> {t("Produk Database")}</span>
            <button onClick={() => void loadData()} className="text-xs text-primary">{t("Refresh")}</button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {filteredProducts.map((product) => {
              const qty = cart.find((item) => item.id === product.id)?.qty ?? 0;
              return (
                <button key={product.id} onClick={() => addToCart(product)} disabled={!isAdmin} className="rounded-xl border border-[#bccac0] bg-[#f8f9ff] p-3 text-left transition hover:border-primary disabled:cursor-not-allowed disabled:opacity-60">
                  <div className="flex items-center justify-between gap-2">
                    <p className="line-clamp-1 text-sm font-bold">{product.name}</p>
                    {qty > 0 ? <Badge variant="success" className="normal-case tracking-normal">×{qty}</Badge> : null}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-[#3d4a42]">
                    <span>SKU {product.sku}</span>
                    <b className="text-primary">{formatCurrency(product.price)}</b>
                  </div>
                  {product.bulkPrices?.length ? <p className="mt-1 text-xs font-semibold text-emerald-700">{[...product.bulkPrices].sort((a, b) => a.quantity - b.quantity).map((offer) => `${offer.quantity} pcs ${formatCurrency(offer.total)}`).join(" · ")}</p> : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <Modal open={itemDiscountId !== null} title="Diskon item untuk transaksi ini" description="Berlaku per pcs pada item yang dipilih. Inventaris tidak berubah." onClose={() => setItemDiscountId(null)}>
        <div className="space-y-4">
          <p className="font-bold">{cart.find((item) => item.id === itemDiscountId)?.name}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2"><Label>Mode Diskon</Label><select value={itemDiscountType} onChange={(event) => setItemDiscountType(event.target.value as ItemDiscountType)} className="h-11 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm font-semibold"><option value="none">Tanpa Diskon</option><option value="percent">Persen</option><option value="amount">Nominal Rupiah per pcs</option></select></div>
            <div className="space-y-2"><Label>Nilai Diskon</Label><Input type="number" min={0} max={itemDiscountType === "percent" ? 100 : undefined} value={itemDiscountValue} onChange={(event) => setItemDiscountValue(event.target.value)} disabled={itemDiscountType === "none"} placeholder={itemDiscountType === "percent" ? "10" : "500"} /></div>
          </div>
          <p className="text-sm text-[#64748b]">Diskon diterapkan setelah harga paket jika item memiliki harga paket.</p>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => { setCart((current) => current.map((item) => item.id === itemDiscountId ? { ...item, manualDiscountType: "none", manualDiscountValue: 0 } : item)); setItemDiscountId(null); }}>Hapus diskon</Button><Button onClick={saveItemDiscount}>Simpan Diskon</Button></div>
        </div>
      </Modal>

      <Modal open={manualOpen} title={t("Add Item / Tambah Barang")} description={t("Bisa langsung masuk keranjang, atau disimpan juga ke inventaris backend.")} onClose={() => !submitting ? setManualOpen(false) : undefined}>
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2 md:col-span-2">
              <Label>{t("Nama barang")}</Label>
              <Input value={manualItem.name} onChange={(event) => setManualItem((current) => ({ ...current, name: event.target.value }))} placeholder={t("Contoh: Kopi Sachet")} autoFocus />
            </div>
            <div className="space-y-2">
              <Label>{t("SKU opsional")}</Label>
              <Input value={manualItem.sku} onChange={(event) => setManualItem((current) => ({ ...current, sku: event.target.value }))} placeholder={t("Auto jika kosong")} />
            </div>
            <div className="space-y-2">
              <Label>{t("Quantity")}</Label>
              <Input type="number" min={1} value={manualItem.quantity} onChange={(event) => setManualItem((current) => ({ ...current, quantity: event.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>{t("Harga jual")}</Label>
              <Input type="number" min={0} value={manualItem.price} onChange={(event) => setManualItem((current) => ({ ...current, price: event.target.value }))} placeholder={t("Contoh 12000")} />
            </div>
            <div className="space-y-2">
              <Label>{t("Harga modal")}</Label>
              <Input type="number" min={0} value={manualItem.costPrice} onChange={(event) => setManualItem((current) => ({ ...current, costPrice: event.target.value }))} />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>{t("Stok awal jika disimpan ke inventaris")}</Label>
              <Input type="number" min={0} value={manualItem.stock} onChange={(event) => setManualItem((current) => ({ ...current, stock: event.target.value }))} placeholder={t("Opsional")} />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-[#bccac0] bg-[#eff4ff] p-3 text-sm font-semibold">
            <input type="checkbox" checked={manualItem.saveToInventory} onChange={(event) => setManualItem((current) => ({ ...current, saveToInventory: event.target.checked }))} className="h-4 w-4 accent-primary" />
            {t("Simpan juga ke inventaris database")}
          </label>
          <div className="rounded-2xl bg-[#213145] p-4 text-white">
            <p className="text-sm text-white/70">{t("Subtotal")}</p>
            <p className="text-3xl font-extrabold">{formatCurrency((Number(manualItem.price) || 0) * (Number(manualItem.quantity) || 0))}</p>
          </div>
          <Button className="w-full" size="lg" onClick={addManualItem} disabled={submitting || !isAdmin}>
            {submitting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <PackagePlus className="mr-2 h-5 w-5" />}
            {t("Tambahkan Barang")}
          </Button>
        </div>
      </Modal>

      <Modal open={paymentMethod !== null} title={paymentMethod ? `${t("Pembayaran")} ${t(methodLabel[paymentMethod])}` : t("Pembayaran")} description={t("Pembayaran dari halaman utama dikirim ke API checkout backend.")} onClose={() => !submitting ? setPaymentMethod(null) : undefined}>
        {error ? <p className="mb-4 rounded-2xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p> : null}

        {paymentMethod === "cash" ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#eff4ff] p-4"><p className="text-sm text-[#3d4a42]">{t("Total transaksi")}</p><p className="text-4xl font-extrabold text-primary">{formatCurrency(total)}</p></div>
            <div className="space-y-2"><Label>{t("Uang diterima")}</Label><Input type="number" value={cashReceived || ""} onChange={(event) => setCashReceived(Number(event.target.value))} placeholder={t("Contoh 100000")} /></div>
            <div className="rounded-2xl border border-[#bccac0] p-4"><p className="text-sm text-[#3d4a42]">{t("Kembalian")}</p><p className="text-3xl font-extrabold text-primary">{formatCurrency(change)}</p></div>
            <Button className="w-full" size="lg" disabled={cashReceived < total || submitting} onClick={() => completeCheckout("cash")}>{submitting ? t("Menyimpan...") : t("Selesaikan Transaksi")}</Button>
          </div>
        ) : null}

        {paymentMethod === "qris_static" ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-64 w-64 items-center justify-center overflow-hidden rounded-3xl border bg-white">
              {shopQrisImage ? (
                <img src={shopQrisImage} alt={`QRIS Statis ${shopName}`} className="h-full w-full object-contain p-4" />
              ) : (
                <div>
                  <QrCode className="mx-auto h-24 w-24 text-primary" />
                  <p className="mt-3 font-bold">{t("QRIS Statis belum diupload")}</p>
                  <p className="text-sm text-[#3d4a42]">{t("Upload dari Owner → Admin Management → Edit Admin.")}</p>
                </div>
              )}
            </div>
            <p className="font-bold">QRIS Statis {shopName}</p>
            <p className="text-sm text-[#3d4a42]">Total {formatCurrency(total)}</p>
            <Button className="w-full" size="lg" disabled={submitting} onClick={() => completeCheckout("qris_static")}>{submitting ? t("Menyimpan...") : t("Pembayaran Diterima")}</Button>
          </div>
        ) : null}

        {paymentMethod === "qris_pakasir" ? (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex min-h-64 w-64 items-center justify-center rounded-3xl border border-[#bccac0] bg-white p-4 shadow-sm">
              {paymentStatus === "paid" ? (
                <CheckCircle2 className="h-24 w-24 text-emerald-500" />
              ) : submitting ? (
                <Loader2 className="h-16 w-16 animate-spin text-primary" />
              ) : pakasirPayment?.qrImageDataUrl ? (
                <img src={pakasirPayment.qrImageDataUrl} alt={`QRIS KasirKita ${pakasirPayment.orderId}`} className="h-full w-full rounded-2xl object-contain" />
              ) : (
                <div className="flex h-52 w-52 flex-col items-center justify-center rounded-2xl bg-[#eff4ff] p-6 text-[#3d4a42]">
                  <QrCode className="mb-3 h-14 w-14" />
                  <p className="text-sm font-semibold">{t("Membuat QRIS...")}</p>
                </div>
              )}
            </div>
            <div className="space-y-1">
              <p className="font-bold">Order ID {pakasirPayment?.orderId ?? t("Membuat order...")}</p>
              <p className="text-sm text-[#3d4a42]">{t("Nominal barang")} {formatCurrency(total)}</p>
              {pakasirPayment?.fee ? <p className="text-xs text-[#3d4a42]">Fee {formatCurrency(pakasirPayment.fee)} • {t("Total bayar")} {formatCurrency(pakasirPayment.totalPayment ?? total)}</p> : null}
              <Badge variant={paymentStatus === "paid" ? "success" : paymentStatus === "failed" ? "danger" : "warning"} className="mt-3 normal-case tracking-normal">
                {paymentStatus === "paid" ? "Paid / Success" : paymentStatus === "failed" ? t("Gagal") : t("Menunggu pembayaran Pakasir")}
              </Badge>
            </div>
            {pakasirPayment?.paymentUrl ? (
              <a href={pakasirPayment.paymentUrl} target="_blank" rel="noreferrer" className="inline-flex w-full items-center justify-center rounded-xl border border-primary px-4 py-3 text-sm font-bold text-primary hover:bg-[#eff4ff]">
                {t("Buka halaman bayar QRIS KasirKita")}
              </a>
            ) : null}
          </div>
        ) : null}

        {paymentMethod === "debt" ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#213145] p-4 text-white"><p className="text-sm text-white/70">{t("Nominal Hutang")}</p><p className="text-4xl font-extrabold">{formatCurrency(total)}</p></div>
            <div className="grid gap-3 md:grid-cols-2"><div className="space-y-2"><Label>{t("Nama pelanggan")}</Label><Input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder={t("Contoh Pak Rudi")} /></div><div className="space-y-2"><Label>{t("No. HP")}</Label><Input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} placeholder="08xxxxxxxxxx" /></div></div>
            <div className="space-y-2"><Label>{t("Catatan hutang")}</Label><Textarea value={debtNote} onChange={(event) => setDebtNote(event.target.value)} placeholder={t("Alamat, catatan pelanggan, dll")} /></div>
            <Button className="w-full" size="lg" disabled={!customerName || submitting} onClick={() => completeCheckout("debt")}>{submitting ? t("Menyimpan...") : t("Simpan Hutang")}</Button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
