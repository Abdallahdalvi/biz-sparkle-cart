import assert from "node:assert/strict";
import test from "node:test";
import {
  canPrepareCodAdvance,
  canAccessCodAdvance,
  linkCodAdvance,
  existingCodAllocation,
  verifiedCodReceipt,
} from "../src/lib/cod-advance-qr.ts";
const order = {
  notes: "cod",
  status: "processing",
  cod_advance_paise: 19900,
  advance_paid_paise: 0,
  total_paise: 379900,
  cod_collectable_paise: 379900,
  shipping_address: { cod_advance_collection: "after_confirmation", first_name: "Sample" },
};
const id = "PD" + "A".repeat(20);
test("private QR is admin-only without explicit public switch", () => {
  const env = { PAYDIRECT_PILOT_ENABLED: "true", PAYDIRECT_STORE_TOKEN: "x".repeat(43) };
  assert.equal(canAccessCodAdvance(env, false), false);
  assert.equal(canAccessCodAdvance(env, true), true);
  assert.equal(canAccessCodAdvance({ ...env, PAYDIRECT_COD_ADVANCE_ENABLED: "true" }, false), true);
  assert.equal(canAccessCodAdvance({ ...env, PAYDIRECT_PILOT_ENABLED: "false" }, true), false);
});
test("allocation preserves courier balance and is bounded", () => {
  const p = linkCodAdvance(order, id, 19899);
  assert.equal(p.total_paise, 379899);
  assert.equal(p.cod_advance_paise, 19899);
  assert.equal(p.cod_collectable_paise, 379899);
  assert.equal(p.total_paise - p.cod_advance_paise, order.total_paise - order.cod_advance_paise);
  assert.deepEqual(existingCodAllocation({ ...order, ...p }), {
    id,
    baseAmount: 19900,
    amount: 19899,
  });
  assert.throws(() => linkCodAdvance(order, id, 19800));
  assert.throws(() => linkCodAdvance(order, id, 19901));
  assert.throws(() => linkCodAdvance({ ...order, ...p }, id, 19899));
});
test("no QR for paid, cancelled, prepaid or shipped", () => {
  for (const o of [
    { ...order, status: "cancelled" },
    { ...order, notes: "prepaid" },
    { ...order, advance_paid_paise: 19900 },
    { ...order, shiprocket_order_id: "x" },
  ]) {
    assert.equal(canPrepareCodAdvance(o), false);
    assert.throws(() => linkCodAdvance(o, id, 19900));
  }
});
test("only store-recorded advance can produce proof", () => {
  assert.equal(verifiedCodReceipt(order), null);
  assert.equal(verifiedCodReceipt({ ...order, advance_paid_paise: 19900 }), null);
  const receipt = {
    reference: "bank-reference",
    recorded_at: "2026-12-30T01:00:00Z",
    recorded_by: "admin",
    amount_paise: 19900,
  };
  assert.deepEqual(
    verifiedCodReceipt({
      ...order,
      advance_paid_paise: 19900,
      shipping_address: { ...order.shipping_address, cod_advance_receipt: receipt },
    }),
    { reference: "bank-reference", recordedAt: receipt.recorded_at, amountPaise: 19900 },
  );
});

test("receipt exports a PNG and a structurally valid PDF", async () => {
  const { codReceiptFile } = await import("../src/lib/cod-receipt-file.ts");
  const blank = () => {};
  const ctx = {
    fillRect: blank,
    fillText: blank,
    beginPath: blank,
    moveTo: blank,
    lineTo: blank,
    stroke: blank,
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toDataURL: () => "data:image/jpeg;base64,/9j/2Q==",
    toBlob: (callback: (b: Blob) => void) =>
      callback(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })),
  };
  Object.defineProperty(globalThis, "document", {
    value: { createElement: () => canvas },
    configurable: true,
  });
  try {
    const receipt = {
      orderNumber: "AGH-123",
      remainingPaise: 360000,
      amountPaise: 19899,
      reference: "RRN123",
      recordedAt: "2026-12-30T01:00:00Z",
    };
    const png = await codReceiptFile(receipt, "png");
    assert.equal(png.name, "Aghanims-COD-AGH-123.png");
    assert.equal(png.type, "image/png");
    const pdf = await codReceiptFile(receipt, "pdf");
    assert.equal(pdf.name, "Aghanims-COD-AGH-123.pdf");
    assert.equal(pdf.type, "application/pdf");
    const buffer = Buffer.from(await pdf.arrayBuffer());
    const body = buffer.toString("latin1");
    assert.ok(body.startsWith("%PDF-1.4"));
    const start = Number(body.match(/startxref\n(\d+)/)?.[1]);
    assert.equal(body.slice(start, start + 4), "xref");
    assert.ok(body.endsWith("%%EOF"));
  } finally {
    Reflect.deleteProperty(globalThis, "document");
  }
});
