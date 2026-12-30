import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutToken, validateInlineStatus } from "../src/lib/paydirect-inline.ts";
const id = "PD" + "A".repeat(20);
const token = "x".repeat(43);
const state = {
  id,
  amount: 199899,
  state: "pending",
  payment_uri: `upi://pay?pa=merchant%40example&pn=Store&tr=${id}&am=1998.99&cu=INR`,
};
test("only trusted checkout token is accepted", () => {
  assert.equal(checkoutToken("https://paydirect.dalvi.cloud/#checkout=" + token), token);
  assert.throws(() => checkoutToken("https://fake.example/#checkout=" + token));
});
test("exact linked amount and reference are required", () => {
  assert.equal(validateInlineStatus(state, id, 199899).paymentUri, state.payment_uri);
  assert.throws(() => validateInlineStatus(state, id, 199900));
  assert.throws(() =>
    validateInlineStatus(
      { ...state, payment_uri: state.payment_uri.replace("1998.99", "1.00") },
      id,
      199899,
    ),
  );
  assert.throws(() =>
    validateInlineStatus({ ...state, payment_uri: "https://fake.example" }, id, 199899),
  );
  assert.throws(() =>
    validateInlineStatus(
      { ...state, payment_uri: state.payment_uri.replace(id, "OTHER") },
      id,
      199899,
    ),
  );
});
test("received, review and expired orders never present a payable QR", () => {
  for (const phase of [
    "candidate_received",
    "alert_matched",
    "bank_verified",
    "review",
    "expired",
    "cancelled",
  ])
    assert.equal(validateInlineStatus({ ...state, state: phase }, id, 199899).paymentUri, null);
});
