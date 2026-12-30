import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { hasValidReceiptToken } from "./order-confirmation.server";
import { validateInlineStatus, type InlineStatus } from "./paydirect-inline";
import { verifiedCodReceipt, canPrepareCodAdvance } from "./cod-advance-qr";

export async function readInlinePayment(input: {
  orderId: string;
  checkoutToken: string;
  authToken?: string;
  receiptToken?: string;
  kind: "cod" | "prepaid";
}): Promise<InlineStatus> {
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select(
      "id,user_id,status,notes,total_paise,cod_advance_paise,advance_paid_paise,cod_collectable_paise,shipping_address,cashfree_order_id,shiprocket_order_id,shiprocket_shipment_id",
    )
    .eq("id", input.orderId)
    .maybeSingle();
  if (error || !order) throw new Error("Order unavailable.");
  const auth = input.authToken
    ? (await supabaseAdmin.auth.getUser(input.authToken)).data.user
    : null;
  if (
    (!order.user_id || auth?.id !== order.user_id) &&
    !hasValidReceiptToken(order.id, input.receiptToken)
  )
    throw new Error("This private order is unavailable.");
  const cod = input.kind === "cod";
  if ((order.notes === "cod") !== cod) throw new Error("Invalid payment mode.");
  const amount = cod ? order.cod_advance_paise : order.total_paise;
  if (cod && verifiedCodReceipt(order))
    return { amountPaise: amount, state: "store_recorded", paymentUri: null };
  if (["cancelled", "refunded"].includes(order.status))
    return { amountPaise: amount, state: "cancelled", paymentUri: null };
  if (cod ? !canPrepareCodAdvance(order) : order.status !== "pending")
    return { amountPaise: amount, state: "review", paymentUri: null };
  const meta = order.shipping_address?.[cod ? "cod_paydirect" : "paydirect"];
  if (!meta || typeof meta !== "object") throw new Error("Payment is not linked to this order.");
  const linked = meta as Record<string, unknown>;
  if (
    typeof linked.id !== "string" ||
    !/^PD[A-F0-9]{20}$/.test(linked.id) ||
    linked.amount_paise !== amount
  )
    throw new Error("Payment details have changed. Contact support.");
  const r = await fetch("https://paydirect.dalvi.cloud/api/order", {
    headers: { authorization: `Bearer ${input.checkoutToken}`, accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error("Unable to check payment. Do not pay again if already paid.");
  return validateInlineStatus(await r.json(), linked.id, amount);
}
