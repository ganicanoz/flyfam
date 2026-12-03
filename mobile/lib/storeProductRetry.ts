/** Retry only missing/unpriced StoreKit products once; never invent a price. */
export type PricedStoreProduct = {
  id?: string; productId?: string; displayPrice?: string; localizedPrice?: string | null;
};
export async function fetchStoreProductsWithRetry<T extends PricedStoreProduct>(
  skus: readonly string[], fetchProducts: (ids: string[]) => Promise<T[] | null | undefined>,
): Promise<T[]> {
  const requested = [...new Set(skus)];
  const accepted = new Map<string, T>();
  const merge = (products: T[] | null | undefined) => {
    for (const product of products ?? []) {
      const id = String(product.id ?? product.productId ?? '').trim();
      const price = String(product.displayPrice || product.localizedPrice || '').trim();
      if (requested.includes(id) && price) accepted.set(id, product);
    }
  };
  merge(await fetchProducts(requested));
  const missing = requested.filter(id => !accepted.has(id));
  if (missing.length) {
    try { merge(await fetchProducts(missing)); } catch { /* Keep the successful first response. */ }
  }
  return [...accepted.values()];
}
