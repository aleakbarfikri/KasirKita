type CodedProduct = { sku: string; extraSkus?: string[] };

export function skuKey(value: string) {
  return value.trim().toLowerCase();
}

export function productCodes(product: CodedProduct) {
  return [product.sku, ...(product.extraSkus ?? [])];
}

export function matchesSku(product: CodedProduct, value: string) {
  return productCodes(product).some((code) => skuKey(code) === skuKey(value));
}

export function containsSku(product: CodedProduct, value: string) {
  return productCodes(product).some((code) => skuKey(code).includes(skuKey(value)));
}
