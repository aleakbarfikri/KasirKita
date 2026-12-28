"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { api, type ProductRecord, type PromoCodeRecord } from "@/lib/api-client";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Draft = Pick<PromoCodeRecord, "code" | "name" | "discountType" | "discountValue" | "productIds" | "productDiscounts" | "isActive">;
const emptyDraft: Draft = { code: "", name: "", discountType: "percent", discountValue: 10, productIds: [], productDiscounts: [], isActive: true };

export function PromoCodeManager() {
  const [promos, setPromos] = useState<PromoCodeRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function reload() {
    const [codes, inventory] = await Promise.all([api.promoCodes.list(), api.products.list()]);
    setPromos(codes);
    setProducts(inventory);
  }
  useEffect(() => { void reload().catch((err) => setError(err instanceof Error ? err.message : "Gagal memuat data.")); }, []);

  async function save() {
    setError(""); setMessage(""); setBusy(true);
    try {
      const body = { ...draft, code: draft.code.trim().toUpperCase(), name: draft.name.trim(), discountValue: Number(draft.discountValue) };
      if (!body.productIds.length) throw new Error("Pilih minimal satu produk.");
      if (body.productDiscounts?.length !== body.productIds.length) throw new Error("Setiap produk perlu nilai diskon.");
      if (editingId) await api.promoCodes.update(editingId, body);
      else await api.promoCodes.create(body);
      setDraft(emptyDraft); setEditingId(null);
      await reload();
      setMessage(editingId ? "Kode diskon diperbarui." : "Kode diskon dibuat.");
    } catch (err) { setError(err instanceof Error ? err.message : "Gagal menyimpan kode."); }
    finally { setBusy(false); }
  }

  async function importFile(file: File) {
    setError(""); setMessage(""); setBusy(true);
    try {
      const result = await api.promoCodes.importCsv(file);
      await reload();
      setMessage(`${result.created} kode dibuat, ${result.updated} kode diperbarui.`);
    } catch (err) { setError(err instanceof Error ? err.message : "Gagal mengimpor CSV."); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  }

  const visibleProducts = products.filter((product) => product.isActive !== false && `${product.name} ${product.sku}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => Number(draft.productIds.includes(b.id)) - Number(draft.productIds.includes(a.id)));
  function updateProductRule(productId: string, patch: Partial<NonNullable<Draft["productDiscounts"]>[number]>) {
    setDraft((current) => ({ ...current, productDiscounts: current.productDiscounts?.map((rule) => rule.productId === productId ? { ...rule, ...patch } : rule) }));
  }
  return <div className="space-y-6">
    <div className="flex flex-wrap gap-2">
      <a href="/api/promo-codes?format=template" download><Button variant="outline"><Download className="mr-2 h-4 w-4" />Template CSV</Button></a>
      <a href="/api/promo-codes?format=csv" download><Button variant="outline"><Download className="mr-2 h-4 w-4" />Export CSV</Button></a>
      <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); }} />
      <Button variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="mr-2 h-4 w-4" />Import CSV</Button>
    </div>
    <div className="space-y-1 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-950">
      <p><b>Contoh HARGAAGEN</b> · Isi satu baris per barang dengan SKU utama atau barcode tambahan. Gunakan <b>amount</b> untuk potongan rupiah per unit atau <b>percent</b> untuk persen (1–100).</p>
      <p>Isi nilai potongan, bukan harga akhir. Format kolom SKU sebagai teks agar angka nol di depan tetap ada.</p>
      <p>Impor memperbarui diskon untuk SKU di file. Barang lain tetap terdaftar. Nama dan status aktif berlaku untuk seluruh kode.</p>
    </div>
    {error ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{error}</p> : null}
    {message ? <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">{message}</p> : null}
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">{editingId ? "Edit kode diskon" : "Buat kode diskon"}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label>Kode</Label><Input value={draft.code} maxLength={40} onChange={(event) => setDraft({ ...draft, code: event.target.value.toUpperCase() })} placeholder="HEMAT10" /></div>
          <div><Label>Nama promo</Label><Input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Diskon produk pilihan" /></div>
          <div><Label>Default tipe diskon produk baru</Label><select className="h-10 w-full rounded-md border border-slate-300 bg-white px-3" value={draft.discountType} onChange={(event) => setDraft({ ...draft, discountType: event.target.value as Draft["discountType"] })}><option value="percent">Persen</option><option value="amount">Rupiah per barang</option></select></div>
          <div><Label>Default nilai produk baru</Label><Input type="number" min={1} max={draft.discountType === "percent" ? 100 : undefined} value={draft.discountValue} onChange={(event) => setDraft({ ...draft, discountValue: Number(event.target.value) })} /></div>
        </div>
        {draft.productIds.length ? <Button variant="outline" onClick={() => setDraft((current) => ({ ...current, productDiscounts: current.productIds.map((productId) => ({ productId, discountType: current.discountType, discountValue: current.discountValue })) }))}>Terapkan default ke semua produk terpilih</Button> : null}
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={draft.isActive} onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })} /> Aktif</label>
        <div className="space-y-2">
          <Label>Produk yang mendapat diskon ({draft.productIds.length} dipilih)</Label>
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari nama atau SKU produk" />
          <div className="max-h-80 space-y-1 overflow-auto rounded-xl border border-slate-200 p-2">
            {visibleProducts.map((product) => {
              const selected = draft.productIds.includes(product.id);
              const rule = draft.productDiscounts?.find((entry) => entry.productId === product.id);
              return <div key={product.id} className="rounded-lg border border-transparent px-2 py-2 hover:border-slate-200 hover:bg-slate-50">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={selected} onChange={(event) => setDraft((current) => ({ ...current, productIds: event.target.checked ? [...current.productIds, product.id] : current.productIds.filter((id) => id !== product.id), productDiscounts: event.target.checked ? [...(current.productDiscounts ?? []), { productId: product.id, discountType: current.discountType, discountValue: current.discountValue }] : current.productDiscounts?.filter((entry) => entry.productId !== product.id) }))} /><span className="min-w-0 flex-1 truncate text-sm font-semibold">{product.name} <span className="font-normal text-slate-500">({product.sku})</span></span><span className="text-xs text-slate-500">{formatCurrency(product.price)}</span></label>
                {selected && rule ? <div className="mt-2 grid gap-2 pl-6 sm:grid-cols-[1fr_1fr]"><select aria-label={`Tipe diskon ${product.name}`} className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm" value={rule.discountType} onChange={(event) => updateProductRule(product.id, { discountType: event.target.value as "percent" | "amount" })}><option value="percent">Persen</option><option value="amount">Rupiah per barang</option></select><Input aria-label={`Nilai diskon ${product.name}`} type="number" min={1} max={rule.discountType === "percent" ? 100 : undefined} value={rule.discountValue} onChange={(event) => updateProductRule(product.id, { discountValue: Number(event.target.value) })} className="h-9" /></div> : null}
              </div>;
            })}
          </div>
        </div>
        <div className="flex gap-2"><Button disabled={busy} onClick={() => void save()}><Plus className="mr-2 h-4 w-4" />{editingId ? "Simpan perubahan" : "Buat kode"}</Button>{editingId ? <Button variant="outline" onClick={() => { setEditingId(null); setDraft(emptyDraft); }}>Batal</Button> : null}</div>
      </section>
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Daftar kode ({promos.length})</h2>
        {promos.length === 0 ? <p className="text-sm text-slate-500">Belum ada kode diskon.</p> : promos.map((promo) => <div key={promo.id} className="rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-black text-emerald-800">{promo.code}</p><p className="text-sm">{promo.name}</p></div><span className={`rounded-full px-2 py-1 text-xs font-bold ${promo.isActive ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{promo.isActive ? "Aktif" : "Nonaktif"}</span></div>
          <p className="mt-2 text-sm font-semibold">{promo.productIds.length} produk · nilai diskon diatur per produk</p>
          <div className="mt-1 max-h-40 space-y-1 overflow-auto text-xs text-slate-600">{promo.productIds.map((id) => { const rule = promo.productDiscounts?.find((entry) => entry.productId === id); return <p key={id}>{products.find((product) => product.id === id)?.name ?? "Produk dihapus"}: {(rule?.discountType ?? promo.discountType) === "percent" ? `${rule?.discountValue ?? promo.discountValue}%` : `${formatCurrency(rule?.discountValue ?? promo.discountValue)} / barang`}</p>; })}</div>
          <div className="mt-3 flex gap-2"><Button variant="outline" onClick={() => { setEditingId(promo.id); setDraft({ code: promo.code, name: promo.name, discountType: promo.discountType, discountValue: promo.discountValue, productIds: promo.productIds, productDiscounts: promo.productIds.map((productId) => promo.productDiscounts?.find((entry) => entry.productId === productId) ?? { productId, discountType: promo.discountType, discountValue: promo.discountValue }), isActive: promo.isActive }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Edit</Button><Button variant="outline" disabled={busy} onClick={async () => { if (!window.confirm(`Hapus kode ${promo.code}?`)) return; setBusy(true); try { await api.promoCodes.remove(promo.id); await reload(); setMessage("Kode diskon dihapus."); } catch (err) { setError(err instanceof Error ? err.message : "Gagal menghapus kode."); } finally { setBusy(false); } }}>Hapus</Button></div>
        </div>)}
      </section>
    </div>
  </div>;
}
