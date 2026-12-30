import { test } from "node:test";
import assert from "node:assert/strict";
import { canSendNewOrderNotification } from "../src/lib/order-notification-policy.ts";
const cod = {
  notes: "cod",
  status: "processing",
  cod_advance_paise: 19900,
  advance_paid_paise: 0,
  total_paise: 379900,
};
test("COD with advance sends only after verified full advance", () => {
  assert.equal(canSendNewOrderNotification(cod), false);
  assert.equal(canSendNewOrderNotification({ ...cod, advance_paid_paise: 19900 }), false);
  assert.equal(
    canSendNewOrderNotification({
      ...cod,
      advance_paid_paise: 19900,
      shipping_address: {
        cod_advance_receipt: { amount_paise: 19900, recorded_by: "admin", reference: "verified" },
      },
    }),
    true,
  );
  assert.equal(
    canSendNewOrderNotification({
      ...cod,
      advance_paid_paise: 19900,
      cashfree_payment_id: "verified",
      status: "paid",
    }),
    true,
  );
  assert.equal(
    canSendNewOrderNotification({
      ...cod,
      advance_paid_paise: 10000,
      cashfree_payment_id: "verified",
      status: "paid",
    }),
    false,
  );
});
test("COD with no required advance remains actionable at booking", () => {
  assert.equal(canSendNewOrderNotification({ ...cod, cod_advance_paise: 0 }), true);
  assert.equal(
    canSendNewOrderNotification({ ...cod, cod_advance_paise: 0, status: "cancelled" }),
    false,
  );
});
test("prepaid pending or unverified cannot send new-order email", () => {
  const prepaid = { ...cod, notes: "prepaid", cod_advance_paise: 0, status: "pending" };
  assert.equal(canSendNewOrderNotification(prepaid), false);
  assert.equal(canSendNewOrderNotification({ ...prepaid, status: "paid" }), false);
  assert.equal(
    canSendNewOrderNotification({ ...prepaid, status: "paid", cashfree_payment_id: "verified" }),
    true,
  );
  assert.equal(
    canSendNewOrderNotification({
      ...prepaid,
      status: "cancelled",
      cashfree_payment_id: "verified",
    }),
    false,
  );
});

test("PayDirect pilot sends only after the server validates independently confirmed bank credit", () => {
  const pilot = {
    ...cod,
    notes: "prepaid",
    status: "pending",
    cod_advance_paise: 0,
    shipping_address: { paydirect: { pilot: true, amount_paise: cod.total_paise } },
  };
  assert.equal(canSendNewOrderNotification(pilot), false);
  assert.equal(canSendNewOrderNotification(pilot, true), true);
  assert.equal(canSendNewOrderNotification({ ...pilot, status: "cancelled" }, true), false);
});
