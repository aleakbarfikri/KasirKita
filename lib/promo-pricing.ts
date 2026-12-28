export type ApplicablePromo = {
  discountType: "percent" | "amount";
  discountValue: number;
  productIds: string[];
  productDiscounts?: { productId: string; discountType: "percent" | "amount"; discountValue: number }[];
};

export function promoSavings(promo: ApplicablePromo | null | undefined, items: Array<{ productId?: string | null; quantity: number; subtotal: number }>) {
  if (!promo) return 0;
  const eligible = new Set(promo.productIds);
  const rules = new Map(promo.productDiscounts?.map((rule) => [rule.productId, rule]) ?? []);
  return items.reduce((sum, item) => {
    if (!item.productId || !eligible.has(item.productId)) return sum;
    const subtotal = Math.max(0, Math.round(item.subtotal));
    const rule = rules.get(item.productId) ?? promo;
    const value = Math.max(0, Math.round(rule.discountValue));
    const discount = rule.discountType === "percent"
      ? Math.round(subtotal * Math.min(value, 100) / 100)
      : value * Math.max(0, Math.floor(item.quantity));
    return sum + Math.min(subtotal, discount);
  }, 0);
}
