"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, Minus, Plus, ScanLine, Search, Trash2, X } from "lucide-react";
import { api, apiFetch, type ProductRecord } from "@/lib/api-client";
import { cacheProducts, readOfflineCheckouts } from "@/lib/offline-pos";
import { containsSku, productCodes, skuKey } from "@/lib/product-sku";
import { countOne, countTotals, isOutdated, type CountLine } from "@/lib/stocktake";
import { cn, formatCurrency as money } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { StocktakeCamera } from "./stocktake-camera";

type Dialog = "search" | "link" | "confirm" | "clear" | "manage" | null;
const panel = "rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5";
const number = (value: number) => value.toLocaleString("id-ID");

export function Stocktake() {
  const input = useRef<HTMLInputElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const [emptyQuantity, setEmptyQuantity] = useState<string | null>(null);

  useEffect(() => () => {
    void audio.current?.close().catch(() => undefined);
    audio.current = null;
  }, []);

  // Unlock audio from the camera button or scanner Enter gesture, before decoding.
  function prepareAudio() {
    try {
      const context = audio.current ??= new AudioContext();
      if (context.state !== "running") void context.resume().catch(() => undefined);
    } catch { /* Scanning still works when audio is unavailable. */ }
  }

  function beep() {
    const context = audio.current;
    if (!context) return;
    if (context.state === "running") playTone(context);
    else void context.resume().then(() => playTone(context)).catch(() => undefined);
  }

  function playTone(context: AudioContext) {
    if (context.state !== "running") return;
    const tone = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime;
    tone.frequency.value = 1250;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.15, start + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.105);
    tone.connect(gain).connect(context.destination);
    tone.start(start);
    tone.stop(start + 0.11);
  }
  const [key, setKey] = useState("");
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [lines, setLines] = useState<CountLine[]>([]);
  const [skuOnly, setSkuOnly] = useState(false);
  const [camera, setCamera] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const me = await api.me();
      if (me.user.role !== "admin" || !me.shop) throw new Error("Masuk sebagai admin toko untuk melakukan opname.");
      const rows = await api.products.list();
      if (!active) return;
      const draftKey = "kasirkita:stocktake:v1:" + me.shop.id + ":" + me.user.id;
      try {
        const draft: CountLine[] = JSON.parse(localStorage.getItem(draftKey) || "[]");
        if (!Array.isArray(draft) || draft.some((line) => !line?.id || !Number.isSafeInteger(line.quantity) || line.quantity < 0)) throw new Error();
        if (draft.length) {
          setLines(draft);
          setNotice("Draf sebelumnya dibuka. Lanjutkan hitungan atau kosongkan untuk mulai lagi.");
        }
      } catch { setStorageError(true); }
      setProducts(rows);
      setKey(draftKey);
    }
    load().catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (key && !dialog && !busy) input.current?.focus({ preventScroll: true });
  }, [key, dialog, busy, skuOnly]);

  function saveDraft(next: CountLine[]) {
    setLines(next);
    try {
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      setStorageError(false);
    } catch { setStorageError(true); }
  }

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const byCode = useMemo(() => {
    const index = new Map<string, ProductRecord | null>();
    for (const p of products) for (const value of productCodes(p)) {
      const k = skuKey(value);
      index.set(k, index.has(k) ? null : p);
    }
    return index;
  }, [products]);
  const totals = countTotals(lines);
  const stale = lines.some((line) => isOutdated(line, byId.get(line.id)));
  const matches = products.filter((p) => p.isActive !== false &&
    (p.name.toLowerCase().includes(skuKey(search)) || containsSku(p, search)));
  const changes = lines.filter((line) => line.expectedStock !== line.quantity);
  const managed = byCode.get(skuKey(code));

  function open(next: Dialog) {
    setSearch("");
    setError("");
    setDialog(next);
  }

  function add(product: ProductRecord, source = lines, scanned = false) {
    const previous = source.find((line) => line.id === product.id);
    if (previous && isOutdated(previous, product)) {
      setError("Hapus baris yang berubah lalu hitung ulang " + product.name + ".");
      return;
    }
    const next = countOne(source, product);
    saveDraft(next);
    if (scanned) {
      setEmptyQuantity(null);
      beep();
    }
    setNotice(product.name + "  ·  +1  ·  Total " + number(next[0].quantity) + " unit");
    setDialog(null);
    setError("");
  }

  function scan(raw: string) {
    const value = raw.trim();
    if (!value || busy || dialog || !key) return;
    prepareAudio();
    setError("");
    setNotice("");
    const found = byCode.get(skuKey(value));
    if (found === null) return setError("Kode ganda di inventaris. Periksa SKU sebelum melanjutkan.");
    if (found?.isActive === false) return setError("SKU milik produk nonaktif " + found.name + ".");
    if (!found || skuOnly) {
      if (found) beep();
      setCode(value);
      open(found ? "manage" : "link");
    } else add(found, lines, true);
  }

  function adjust(id: string, quantity: number | null) {
    if (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 999999999)) return;
    saveDraft(quantity === null ? lines.filter((l) => l.id !== id) : lines.map((l) => l.id === id ? { ...l, quantity } : l));
    setNotice("");
    setError("");
  }

  async function commit(product?: ProductRecord, unlink = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!product && readOfflineCheckouts().length) throw new Error("Sinkronkan transaksi offline di POS dahulu agar stok tidak berkurang dua kali.");
      const body = product ? { action: unlink ? "unlink" : "link", code, id: product.id, version: product.updatedAt } : { action: "count", lines };
      const updated = await apiFetch<ProductRecord[]>("/api/stocktake", { method: "POST", body: JSON.stringify(body) });
      const changed = new Map(updated.map((p) => [p.id, p]));
      const next = products.map((p) => changed.get(p.id) ?? p);
      setProducts(next);
      if (!product) {
        saveDraft([]);
        setCamera(false);
        setNotice("Opname tersimpan · " + lines.length + " produk · " + number(totals.units) + " unit · Modal " + money(totals.cost) + " · Jual " + money(totals.retail));
      } else {
        const rebased = lines.map((l) => l.id === product.id && !isOutdated(l, product) ? { ...l, version: updated[0].updatedAt! } : l);
        if (!skuOnly && !unlink) add(updated[0], rebased, true);
        else {
          saveDraft(rebased);
          if (!unlink) beep();
          setNotice(code + (unlink ? " dilepas dari " : " ditambahkan ke ") + product.name + ". Stok tetap.");
        }
      }
      setDialog(null);
      if (!readOfflineCheckouts().length) cacheProducts(next, new Date(0).toISOString());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan. Draf tetap tersedia.");
    } finally { setBusy(false); }
  }

  const warning = error && <div role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error} <button className="font-bold underline" onClick={() => window.location.reload()}>Muat ulang</button></div>;

  return <div className="space-y-4 text-slate-900">
    {!dialog && warning}
    {storageError && <p role="alert" className="rounded-xl bg-amber-100 p-3">Draf tidak bisa disimpan di browser. Jangan tutup halaman sebelum selesai.</p>}
    {key && <>
      <section className={panel}>
        <div className="mb-4 flex w-fit gap-1 rounded-xl bg-slate-100 p-1">
          {["Hitung stok", "Tambah SKU saja"].map((label, i) => <button key={label} aria-pressed={skuOnly === !!i}
            onClick={() => { setSkuOnly(!!i); setNotice(""); setError(""); input.current?.focus(); }}
            className={cn("rounded-lg px-3 py-2 text-sm font-bold text-slate-600", skuOnly === !!i && "bg-white text-primary shadow-sm")}>{label}</button>)}
        </div>
        <p className="mb-3 text-sm text-slate-600">{skuOnly ? "Scan barcode baru, lalu pilih produk. SKU utama dan jumlah stok tetap." : "Setiap scan menambah 1 unit ke draf. Stok inventaris berubah setelah konfirmasi."}</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (input.current) { scan(input.current.value); input.current.value = ""; input.current.focus(); } }}>
          <div className="relative min-w-0 flex-1"><ScanLine className="absolute left-3 top-3 h-5 w-5 text-primary" />
            <Input ref={input} aria-label="Scan SKU" autoComplete="off" maxLength={128} placeholder="Scan atau ketik SKU + Enter" className="pl-10" /></div>
          <Button className="h-11" type="submit">{skuOnly ? "Cek" : "Hitung"}</Button>
        </form>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => { if (!camera) prepareAudio(); setCamera(!camera); }}><Camera className="mr-2 h-4 w-4" />{camera ? "Matikan kamera" : "Scan kamera"}</Button>
          {!skuOnly && <Button variant="secondary" size="sm" onClick={() => open("search")}><Search className="mr-2 h-4 w-4" />Cari barang</Button>}
        </div>
        {camera && <div className="mt-3"><StocktakeCamera onScan={scan} close={() => setCamera(false)} /></div>}
        {notice && <p role="status" className="mt-3 flex items-center gap-2 rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-800"><Check className="h-4 w-4 shrink-0" />{notice}</p>}
      </section>
      {!skuOnly && <>
        <div className="grid gap-3 sm:grid-cols-3">
          {[["Jumlah fisik", number(totals.units) + " unit"], ["Total modal", money(totals.cost)], ["Total jual normal", money(totals.retail)]].map(([label, value]) =>
            <div className={panel} key={label}><div className="text-xs font-semibold text-slate-500">{label}</div><div className="mt-1 break-words text-xl font-black text-primary">{value}</div></div>)}
        </div>
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="font-black">Draf opname · {lines.length} produk</h2>
              <p className="text-xs text-slate-500">Tersimpan di browser ini. Nilai jual sebelum diskon, harga agen, dan paket.</p></div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={!lines.length} onClick={() => open("clear")}>Kosongkan</Button>
              <Button size="sm" disabled={!lines.length || stale} onClick={() => open("confirm")}>Tinjau stok</Button>
            </div>
          </div>
          {stale && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Inventaris berubah. Hapus baris yang ditandai dan hitung ulang barang tersebut.</p>}
          {!lines.length && <p className="mt-5 rounded-xl border border-dashed p-6 text-center text-sm text-slate-500">Belum ada barang dihitung. Scan barcode pertama atau pilih Cari barang.</p>}
          {lines.map((l) => {
            const diff = l.expectedStock === null ? null : l.quantity - l.expectedStock;
            const outdated = isOutdated(l, byId.get(l.id));
            return <div key={l.id} className={cn("mt-3 grid items-center gap-3 border-t pt-3 text-sm lg:grid-cols-[1fr_auto_1fr_auto]", outdated && "bg-amber-50")}>
              <div><strong>{l.name}</strong><p className="break-all text-xs text-slate-500">{byId.get(l.id)?.sku}</p>
                <p className="mt-1">Sistem {l.expectedStock ?? "tanpa batas"} · {diff === null ? "Mulai lacak stok" : "Selisih " + (diff > 0 ? "+" : "") + diff}</p>
                {outdated && <strong className="text-amber-800">Perlu hitung ulang</strong>}</div>
              <div className="flex items-center gap-1">
                <Button variant="secondary" size="icon" aria-label={"Kurangi " + l.name} disabled={!l.quantity} onClick={() => adjust(l.id, l.quantity - 1)}><Minus className="h-4 w-4" /></Button>
                <Input inputMode="numeric" maxLength={9} aria-label={"Fisik " + l.name} className="w-24 text-center font-bold"
                  value={emptyQuantity === l.id ? "" : String(l.quantity)}
                  onFocus={(e) => { if (l.quantity === 0) setEmptyQuantity(l.id); else e.target.select(); }}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (!value) return setEmptyQuantity(l.id);
                    if (!/^\d{1,9}$/.test(value)) return;
                    setEmptyQuantity(null);
                    adjust(l.id, Number(value));
                  }}
                  onBlur={() => setEmptyQuantity(null)}
                  onKeyDown={(e) => { if (e.key === "Enter") input.current?.focus(); }} />
                <Button variant="secondary" size="icon" aria-label={"Tambah " + l.name} onClick={() => adjust(l.id, l.quantity + 1)}><Plus className="h-4 w-4" /></Button>
              </div>
              <div className="text-sm lg:text-right"><div>Modal {money(l.costPrice * l.quantity)}</div><strong>Jual {money(l.price * l.quantity)}</strong></div>
              <Button variant="ghost" size="icon" aria-label={"Hapus " + l.name} onClick={() => adjust(l.id, null)}><Trash2 className="h-4 w-4 text-red-600" /></Button>
            </div>;
          })}
        </section>
      </>}
    </>}
    <Modal open={!!dialog} onClose={() => { if (!busy) open(null); }}
      title={dialog === "link" ? "Hubungkan SKU baru" : dialog === "manage" ? "SKU sudah terdaftar" : dialog === "search" ? "Pilih barang" : dialog === "clear" ? "Kosongkan draf?" : "Tinjau stok fisik"}>
      {warning}
      {(dialog === "link" || dialog === "search") && <div className="space-y-3">
        {dialog === "link" && <p className="break-words rounded-lg bg-emerald-50 p-3 text-sm">Pilih produk untuk menyimpan <b>{code}</b> sebagai SKU tambahan{skuOnly ? "." : " dan menambah 1 unit ke draf."} SKU lama tetap aktif.</p>}
        <Input autoFocus placeholder="Cari nama barang atau SKU" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="max-h-[45vh] divide-y overflow-y-auto">
          {matches.map((p) => <button key={p.id} disabled={busy} className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm hover:bg-emerald-50"
            onClick={() => dialog === "link" ? void commit(p) : add(p)}>
            <span><strong>{p.name}</strong><span className="block text-xs text-slate-500">{p.sku} · {money(p.price)}</span></span>
            <span className="shrink-0 font-bold text-primary">{dialog === "link" ? "Hubungkan" : "+1 unit"}</span>
          </button>)}
          {!matches.length && <p className="p-4 text-sm">Produk aktif tidak ditemukan.</p>}
        </div>
      </div>}
      {dialog === "manage" && managed && <div className="space-y-4">
        <p><strong>{managed.name}</strong> · SKU utama {managed.sku}</p>
        <p className="break-words text-sm">Barcode {code} sudah terhubung. Stok tidak berubah.</p>
        {skuKey(managed.sku) !== skuKey(code) && <Button variant="outline" disabled={busy} onClick={() => void commit(managed, true)}><X className="mr-1 h-4 w-4" />Lepas SKU tambahan ini</Button>}
        <Button disabled={busy} onClick={() => open(null)}>Lanjut scan</Button>
      </div>}
      {dialog === "clear" && <div className="space-y-4"><p>Semua hitungan di draf akan dihapus. Stok inventaris dan SKU yang sudah terhubung tetap tersimpan.</p>
        <Button variant="destructive" onClick={() => { saveDraft([]); setNotice(""); open(null); }}>Hapus draf</Button></div>}
      {dialog === "confirm" && <div className="space-y-4 text-sm">
        <p>{lines.length} produk · {number(totals.units)} unit · Modal {money(totals.cost)} · Jual {money(totals.retail)}</p>
        <p className="rounded-lg bg-amber-50 p-3 text-amber-950">Stok {changes.length} produk akan disesuaikan dengan jumlah fisik, termasuk angka 0. Barang di luar draf tetap seperti semula.</p>
        <div className="max-h-[40vh] divide-y overflow-y-auto">
          {changes.map((l) => <div key={l.id} className="flex justify-between gap-3 py-2"><span>{l.name}</span><b className="whitespace-nowrap">{l.expectedStock ?? "Tanpa batas"} → {l.quantity}</b></div>)}
        </div>
        <div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => open(null)}>Kembali</Button>
          <Button disabled={busy} onClick={() => void commit()}>{busy ? "Menyimpan…" : "Simpan stok fisik"}</Button></div>
      </div>}
    </Modal>
  </div>;
}
