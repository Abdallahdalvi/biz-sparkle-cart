import { payDirectAvailable, validatePayDirectCheckout } from "./paydirect-provider";

const PAYDIRECT_ORIGIN = "https://paydirect.dalvi.cloud";

/** Scoped server-to-server credential; never use the PayDirect admin or SMS relay token. */
export async function createPayDirectOrderInternal(input: {
  storeOrderId: string;
  storeOrderNumber: string;
  amountPaise: number;
}) {
  if (!payDirectAvailable(process.env)) throw new Error("PayDirect pilot is disabled");
  if (!Number.isSafeInteger(input.amountPaise) || input.amountPaise < 100)
    throw new Error("PayDirect requires an amount of at least ₹1.");
  const response = await fetch(`${PAYDIRECT_ORIGIN}/api/store/orders`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.PAYDIRECT_STORE_TOKEN}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(input),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    throw new Error(
      response.status === 409
        ? "No unique payment amount is currently available. Choose COD or retry later."
        : "PayDirect is unavailable. Please contact the store before retrying.",
    );
  }
  const checkout = validatePayDirectCheckout(await response.json(), input.amountPaise);
  return {
    paydirectOrderId: checkout.id,
    paydirectAmountPaise: checkout.amount,
    paydirectCheckoutUrl: `${PAYDIRECT_ORIGIN}/#checkout=${checkout.token}`,
  };
}
