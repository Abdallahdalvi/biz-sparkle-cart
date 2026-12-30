export type CodAdvanceRecord = {
  notes?: string | null;
  status: string;
  cod_advance_paise: number;
  advance_paid_paise: number;
  total_paise: number;
  cod_collectable_paise: number;
  shipping_address: Record<string, unknown> | null;
  cashfree_order_id?: string | null;
  shiprocket_order_id?: string | null;
  shiprocket_shipment_id?: string | null;
};

export function canPrepareCodAdvance(order: CodAdvanceRecord) {
  return (
    order.notes === "cod" &&
    order.status === "processing" &&
    order.shipping_address?.cod_advance_collection === "after_confirmation" &&
    order.advance_paid_paise === 0 &&
    Number.isSafeInteger(order.cod_advance_paise) &&
    order.cod_advance_paise >= 100 &&
    order.cod_advance_paise <= order.total_paise &&
    order.cod_collectable_paise === order.total_paise &&
    !order.cashfree_order_id &&
    !order.shiprocket_order_id &&
    !order.shiprocket_shipment_id
  );
}

export function canAccessCodAdvance(env: Record<string, string | undefined>, isAdmin: boolean) {
  return (
    env.PAYDIRECT_PILOT_ENABLED === "true" &&
    Boolean(env.PAYDIRECT_STORE_TOKEN && env.PAYDIRECT_STORE_TOKEN.length >= 32) &&
    (isAdmin || env.PAYDIRECT_COD_ADVANCE_ENABLED === "true")
  );
}

export function existingCodAllocation(order: CodAdvanceRecord) {
  const meta = order.shipping_address?.cod_paydirect;
  if (!meta || typeof meta !== "object") return null;
  const x = meta as Record<string, unknown>;
  if (
    typeof x.id !== "string" ||
    !/^PD[A-F0-9]{20}$/.test(x.id) ||
    typeof x.base_amount_paise !== "number" ||
    !Number.isSafeInteger(x.base_amount_paise) ||
    typeof x.amount_paise !== "number" ||
    !Number.isSafeInteger(x.amount_paise) ||
    x.amount_paise !== order.cod_advance_paise ||
    x.base_amount_paise < x.amount_paise ||
    x.base_amount_paise - x.amount_paise > 99
  )
    throw new Error("Invalid COD payment allocation. Contact the store.");
  return { id: x.id, baseAmount: x.base_amount_paise, amount: x.amount_paise };
}

export function linkCodAdvance(order: CodAdvanceRecord, id: string, amount: number) {
  if (!canPrepareCodAdvance(order) || existingCodAllocation(order))
    throw new Error("Order is not available for a new advance QR.");
  if (
    !/^PD[A-F0-9]{20}$/.test(id) ||
    !Number.isSafeInteger(amount) ||
    amount < Math.max(100, order.cod_advance_paise - 99) ||
    amount > order.cod_advance_paise
  )
    throw new Error("Invalid COD QR amount.");
  const discount = order.cod_advance_paise - amount;
  const fee = order.shipping_address?.cod_fee_paise;
  return {
    total_paise: order.total_paise - discount,
    cod_advance_paise: amount,
    cod_collectable_paise: order.cod_collectable_paise - discount,
    shipping_address: {
      ...order.shipping_address,
      ...(typeof fee === "number" && fee === order.cod_advance_paise
        ? { cod_fee_paise: fee - discount }
        : {}),
      cod_paydirect: {
        id,
        amount_paise: amount,
        base_amount_paise: order.cod_advance_paise,
        allocation_discount_paise: discount,
        reconciliation: "manual",
      },
    },
  };
}

export type VerifiedCodReceipt = { amountPaise: number; reference: string; recordedAt: string };

export function verifiedCodReceipt(
  order: Pick<CodAdvanceRecord, "notes" | "advance_paid_paise" | "shipping_address">,
): VerifiedCodReceipt | null {
  const x = order.shipping_address?.cod_advance_receipt;
  if (order.notes !== "cod" || !x || typeof x !== "object" || order.advance_paid_paise <= 0)
    return null;
  const v = x as Record<string, unknown>;
  if (
    v.amount_paise !== order.advance_paid_paise ||
    typeof v.reference !== "string" ||
    !v.reference.trim() ||
    typeof v.recorded_by !== "string" ||
    !v.recorded_by ||
    typeof v.recorded_at !== "string" ||
    !Number.isFinite(Date.parse(v.recorded_at))
  )
    return null;
  return {
    amountPaise: order.advance_paid_paise,
    reference: v.reference,
    recordedAt: v.recorded_at,
  };
}
