import test from "node:test";
import assert from "node:assert/strict";
import { payDirectAvailable, validatePayDirectCheckout } from "../src/lib/paydirect-provider.ts";

test("pilot must be explicitly enabled with a scoped secret", () => {
  assert.equal(payDirectAvailable({}), false);
  assert.equal(payDirectAvailable({ PAYDIRECT_PILOT_ENABLED: "true" }), false);
  assert.equal(
    payDirectAvailable({ PAYDIRECT_PILOT_ENABLED: "true", PAYDIRECT_STORE_TOKEN: "test" }),
    false,
  );
  assert.equal(
    payDirectAvailable({ PAYDIRECT_PILOT_ENABLED: "true", PAYDIRECT_STORE_TOKEN: "x".repeat(43) }),
    true,
  );
});
test("accept exact or a bounded discount; reject invalid amounts or token", () => {
  const payload = { id: "PD" + "A".repeat(20), token: "b".repeat(43), amount: 379900, baseAmount: 379900 };
  assert.equal(validatePayDirectCheckout(payload, 379900).amount, 379900);
  assert.equal(validatePayDirectCheckout({ ...payload, amount: 379899 }, 379900).amount, 379899);
  assert.equal(validatePayDirectCheckout({ ...payload, amount: 379801 }, 379900).amount, 379801);
  assert.throws(() => validatePayDirectCheckout({ ...payload, amount: 379800 }, 379900));
  assert.throws(() => validatePayDirectCheckout({ ...payload, amount: 379901 }, 379900));
  assert.throws(() => validatePayDirectCheckout({ ...payload, baseAmount: 379899 }, 379900));
  assert.throws(() => validatePayDirectCheckout({ ...payload, token: "//evil.example" }, 379900));
  assert.throws(() => validatePayDirectCheckout({ ...payload, id: "other" }, 379900));
  assert.throws(() => validatePayDirectCheckout(payload, 99));
});

import {
  canPermanentlyDeleteOrder,
  hasVerifiedOrderPayment,
  isUnpaidPaymentAttempt,
} from "../src/lib/order-admin-policy.ts";

test("PayDirect trial remains unpaid and cannot be permanently deleted", () => {
  const order = {
    status: "pending",
    shipping_address: { paydirect: { pilot: true, id: "PDTEST" } },
  };
  assert.equal(hasVerifiedOrderPayment(order), false);
  assert.equal(isUnpaidPaymentAttempt(order), true);
  assert.equal(canPermanentlyDeleteOrder(order), false);
  assert.equal(hasVerifiedOrderPayment({ ...order, cashfree_payment_id: "unrelated" }), false);
});
