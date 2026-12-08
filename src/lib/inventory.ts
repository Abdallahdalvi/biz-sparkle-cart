export type StockVariant = { id: string; label: string; stock?: number };
export const MAX_ORDER_ITEM_QUANTITY = 10;
export const INVENTORY_MODE_SETTINGS_ID = "inventory_mode";

export function stockTrackingDisabled(metadata: unknown) {
  return (
    (metadata as { stock_tracking_disabled?: unknown } | null)?.stock_tracking_disabled === true
  );
}

export function resolveVariantId(variants: StockVariant[] | undefined, selectedId?: string) {
  if (variants?.some((variant) => variant.id === selectedId)) return selectedId;
  return variants?.find((variant) => Number(variant.stock) > 0)?.id || variants?.[0]?.id;
}

export function inventoryTotal(variants: StockVariant[], stock: number) {
  const active = variants.filter((variant) => variant.label.trim());
  if (new Set(active.map((variant) => variant.label.trim().toLowerCase())).size !== active.length) {
    throw new Error("Each colour must have a different name.");
  }
  const quantities = active.length ? active.map((variant) => variant.stock) : [stock];
  if (quantities.some((quantity) => !Number.isSafeInteger(quantity) || Number(quantity) < 0)) {
    throw new Error("Enter a whole-number stock quantity of 0 or more for every colour.");
  }
  return quantities.reduce<number>((total, quantity) => total + Number(quantity), 0);
}

export function selectedStock(
  product: { stock: number; variants?: StockVariant[]; stockTrackingDisabled?: boolean },
  variantId?: string,
) {
  if (!product.variants?.length) {
    return product.stockTrackingDisabled ? MAX_ORDER_ITEM_QUANTITY : product.stock;
  }
  const variant = product.variants.find((entry) => entry.id === variantId);
  if (product.stockTrackingDisabled && variant) return MAX_ORDER_ITEM_QUANTITY;
  return Math.max(0, Math.min(product.stock, variant?.stock ?? 0));
}
