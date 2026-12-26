import type { ProductRecord } from "./api-client";

export type CountLine = {
  id: string;
  name: string;
  expectedStock: number | null;
  version: string;
  quantity: number;
  price: number;
  costPrice: number;
};

export function countOne(lines: CountLine[], product: ProductRecord) {
  const row = lines.find((line) => line.id === product.id);
  const next = row ? { ...row, quantity: row.quantity + 1 } : {
    id: product.id, name: product.name, expectedStock: product.stock ?? null,
    version: product.updatedAt ?? "", quantity: 1, price: product.price, costPrice: product.costPrice,
  };
  return [next, ...lines.filter((line) => line.id !== product.id)];
}

export function countTotals(lines: CountLine[]) {
  return lines.reduce((total, line) => ({
    units: total.units + line.quantity,
    cost: total.cost + line.quantity * line.costPrice,
    retail: total.retail + line.quantity * line.price,
  }), { units: 0, cost: 0, retail: 0 });
}

export function isOutdated(line: CountLine, product?: ProductRecord) {
  return !product || product.isActive === false || product.updatedAt !== line.version ||
    (product.stock ?? null) !== line.expectedStock || product.price !== line.price || product.costPrice !== line.costPrice;
}
