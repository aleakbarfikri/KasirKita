import { AppShell } from "@/components/layout/app-shell";
import { PromoCodeManager } from "@/components/admin/promo-code-manager";

export default function PromoCodesPage() {
  return <AppShell role="admin" title="Kode Diskon" description="Buat kode untuk produk pilihan, lalu pakai di POS kasir."><PromoCodeManager /></AppShell>;
}
