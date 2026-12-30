type NotificationOrder = {
  notes?: string | null;
  status: string;
  cod_advance_paise: number;
  advance_paid_paise: number;
  total_paise: number;
  cashfree_payment_id?: string | null;
  razorpay_payment_id?: string | null;
  shipping_address?: Record<string, unknown> | null;
};
export function canSendNewOrderNotification(
  order: NotificationOrder,
  bankVerifiedPayDirect = false,
) {
  if (["cancelled", "refunded"].includes(order.status)) return false;
  const recorded = order.shipping_address?.cod_advance_receipt;
  if (order.notes === "cod") {
    if (!["processing", "paid"].includes(order.status)) return false;
    if (order.cod_advance_paise === 0) return true; // No upfront payment required.
    if (order.advance_paid_paise < order.cod_advance_paise) return false;
    return Boolean(
      order.cashfree_payment_id ||
      order.razorpay_payment_id ||
      (recorded &&
        typeof recorded === "object" &&
        "amount_paise" in recorded &&
        recorded.amount_paise === order.advance_paid_paise &&
        "recorded_by" in recorded &&
        recorded.recorded_by &&
        "reference" in recorded &&
        recorded.reference),
    );
  }
  // Only an independently merchant-verified PayDirect bank credit can send
  // the pilot notification. A customer-supplied receipt or SMS match cannot.
  if (bankVerifiedPayDirect && order.status === "pending") {
    const p = order.shipping_address?.paydirect;
    return Boolean(
      p &&
      typeof p === "object" &&
      "pilot" in p &&
      p.pilot === true &&
      "amount_paise" in p &&
      p.amount_paise === order.total_paise,
    );
  }
  // The prepaid checkout stays unpaid until the store has authoritative payment evidence.
  return order.status === "paid" && Boolean(order.cashfree_payment_id || order.razorpay_payment_id);
}
