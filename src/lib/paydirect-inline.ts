export type InlineCheckout = {
  orderId: string;
  orderNumber: string;
  token: string;
  amountPaise: number;
};
export type InlineStatus = { amountPaise: number; state: string; paymentUri: string | null };
const ORIGIN = "https://paydirect.dalvi.cloud";
export function checkoutToken(url: string) {
  const u = new URL(url);
  const token = new URLSearchParams(u.hash.slice(1)).get("checkout");
  if (u.origin !== ORIGIN || u.pathname !== "/" || !token || !/^[A-Za-z0-9_-]{43}$/.test(token))
    throw new Error("Invalid payment link. Contact support.");
  return token;
}
export function validateInlineStatus(raw: unknown, id: string, amount: number): InlineStatus {
  if (!raw || typeof raw !== "object") throw new Error("Invalid payment response.");
  const o = raw as Record<string, unknown>;
  const states = [
    "pending",
    "candidate_received",
    "alert_matched",
    "bank_verified",
    "review",
    "expired",
    "cancelled",
  ];
  if (
    o.id !== id ||
    o.amount !== amount ||
    typeof o.state !== "string" ||
    !states.includes(o.state)
  )
    throw new Error("Payment details have changed. Contact support.");
  let paymentUri: string | null = null;
  if (o.state === "pending" && typeof o.payment_uri === "string") {
    const u = new URL(o.payment_uri);
    if (
      u.protocol !== "upi:" ||
      u.hostname !== "pay" ||
      u.username ||
      u.password ||
      u.searchParams.get("cu") !== "INR" ||
      u.searchParams.get("am") !== (amount / 100).toFixed(2) ||
      u.searchParams.get("tr") !== id ||
      !u.searchParams.get("pa")
    )
      throw new Error("The payment QR does not match the order. Do not pay.");
    paymentUri = o.payment_uri;
  }
  return { amountPaise: amount, state: o.state, paymentUri };
}
