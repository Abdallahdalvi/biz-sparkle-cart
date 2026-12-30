import {
  canAccessCodAdvance,
  canPrepareCodAdvance,
  existingCodAllocation,
  linkCodAdvance,
} from "@/lib/cod-advance-qr";
import { hasValidReceiptToken } from "@/lib/order-confirmation.server";
import { createPayDirectOrderInternal } from "@/lib/paydirect.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

export async function prepareCodAdvanceInternal(input: {
  orderId: string;
  authToken?: string;
  receiptToken?: string;
}) {
  const columns =
    "id, user_id, order_number, updated_at, status, notes, shipping_address, cod_advance_paise, advance_paid_paise, total_paise, cod_collectable_paise, cashfree_order_id, shiprocket_order_id, shiprocket_shipment_id" as const;
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select(columns)
    .eq("id", input.orderId)
    .maybeSingle();
  if (error || !order) throw new Error("Order is unavailable.");
  let uid: string | undefined;
  let isAdmin = false;
  if (input.authToken) {
    const { data: auth } = await supabaseAdmin.auth.getUser(input.authToken);
    uid = auth.user?.id;
    if (uid) {
      const { data: role } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", uid)
        .eq("role", "admin")
        .maybeSingle();
      isAdmin = Boolean(role);
    }
  }
  if (!(uid && uid === order.user_id) && !hasValidReceiptToken(order.id, input.receiptToken))
    throw new Error("This private order is unavailable.");
  if (!canAccessCodAdvance(process.env, isAdmin))
    throw new Error("Online COD advance is not available. Contact the store.");
  if (!canPrepareCodAdvance(order)) throw new Error("No advance is available for this order.");
  const existing = existingCodAllocation(order);
  const checkout = await createPayDirectOrderInternal({
    storeOrderId: order.id,
    storeOrderNumber: order.order_number + "-COD",
    amountPaise: existing?.baseAmount ?? order.cod_advance_paise,
  });
  if (existing) {
    if (
      checkout.paydirectOrderId !== existing.id ||
      checkout.paydirectAmountPaise !== existing.amount
    )
      throw new Error("The payment has changed. Contact the store.");
  } else {
    const update = linkCodAdvance(order, checkout.paydirectOrderId, checkout.paydirectAmountPaise);
    const { error: saveError } = await supabaseAdmin
      .from("orders")
      .update(update)
      .eq("id", order.id)
      .eq("updated_at", order.updated_at)
      .eq("status", "processing")
      .eq("advance_paid_paise", 0);
    if (saveError) throw new Error("Unable to link the advance. Contact the store.");
  }
  // Re-read before returning the payment link: a concurrent payment, cancellation,
  // or dispatch must not expose a stale QR. Never mark paid from a PayDirect response.
  const { data: current, error: readError } = await supabaseAdmin
    .from("orders")
    .select(columns)
    .eq("id", order.id)
    .maybeSingle();
  if (readError || !current || !canPrepareCodAdvance(current))
    throw new Error("Order changed. Refresh before paying.");
  const linked = existingCodAllocation(current);
  if (
    !linked ||
    linked.id !== checkout.paydirectOrderId ||
    linked.amount !== checkout.paydirectAmountPaise
  )
    throw new Error("Unable to confirm the linked advance. Contact the store.");
  return {
    checkoutUrl: checkout.paydirectCheckoutUrl,
    amountPaise: linked.amount,
    remainingPaise: current.total_paise - linked.amount,
  };
}
