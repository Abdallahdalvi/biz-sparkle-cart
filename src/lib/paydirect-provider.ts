export type PayDirectCheckout = { id: string; token: string; amount: number; baseAmount: number };

export function payDirectAvailable(env: Record<string, string | undefined>) {
  return (
    env.PAYDIRECT_PILOT_ENABLED === "true" &&
    Boolean(env.PAYDIRECT_STORE_TOKEN && env.PAYDIRECT_STORE_TOKEN.length >= 32)
  );
}

export function validatePayDirectCheckout(input: unknown, amountPaise: number): PayDirectCheckout {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) {
    throw new Error("PayDirect requires an amount of at least ₹1.");
  }
  if (!input || typeof input !== "object") throw new Error("Invalid PayDirect response");
  const value = input as Record<string, unknown>;
  if (
    typeof value.id !== "string" ||
    !/^PD[A-F0-9]{20}$/.test(value.id) ||
    typeof value.token !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.token) ||
    value.baseAmount !== amountPaise ||
    typeof value.amount !== "number" ||
    !Number.isSafeInteger(value.amount) ||
    value.amount < Math.max(100, amountPaise - 99) ||
    value.amount > amountPaise
  ) {
    throw new Error("PayDirect returned an invalid payable amount. Do not pay.");
  }
  return { id: value.id, token: value.token, amount: value.amount, baseAmount: amountPaise };
}
