import { AppShell } from "@/components/layout/app-shell";
import { Stocktake } from "@/components/admin/stocktake";

export default function StocktakePage() {
  return (
    <AppShell role="admin" title="Stok Opname" description="Hitung stok fisik dan hubungkan barcode ke barang di inventaris.">
      <Stocktake />
    </AppShell>
  );
}
