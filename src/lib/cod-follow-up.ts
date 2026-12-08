export function followUpAdvanceForPrice(pricePaise: number) {
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) return 0;
  if (pricePaise < 600_000) return Math.min(pricePaise, 19_900);
  if (pricePaise < 1_400_000) return 29_900;
  return 49_900;
}

export function codAdvanceOverride(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function includedCodAdvanceForProduct(
  pricePaise: number,
  isPhone: boolean,
  metadata: Record<string, unknown> | null | undefined,
) {
  const saved = codAdvanceOverride(metadata?.included_cod_advance_paise);
  const advance = isPhone
    ? (codAdvanceOverride(metadata?.cod_advance_override_paise) ??
      (metadata?.included_cod_advance_auto === true ? undefined : saved) ??
      followUpAdvanceForPrice(pricePaise))
    : saved;
  return advance && pricePaise > 0 ? Math.min(pricePaise, advance) : undefined;
}

export function followUpAdvanceForOrder(
  totalPaise: number,
  overrides: ReadonlyArray<number | undefined>,
) {
  const automatic = followUpAdvanceForPrice(totalPaise);
  if (!automatic || !overrides.length) return automatic;
  const highestFee = Math.max(...overrides.map((value) => codAdvanceOverride(value) ?? automatic));
  return Math.min(totalPaise, highestFee);
}

export function isFollowUpCod(metadata: Record<string, unknown> | null | undefined) {
  return metadata?.cod_advance_collection === "after_confirmation";
}

export function codPaymentAmounts(
  totalPaise: number,
  surchargeOverrides: ReadonlyArray<number | undefined>,
  includedAdvancePaise: number,
) {
  const feePaise =
    !includedAdvancePaise && surchargeOverrides.length
      ? followUpAdvanceForOrder(totalPaise, surchargeOverrides)
      : 0;
  return { feePaise, advancePaise: Math.max(feePaise, includedAdvancePaise) };
}

export function recordedCodFee(address: unknown) {
  const fee = (address as { cod_fee_paise?: unknown } | null)?.cod_fee_paise;
  return codAdvanceOverride(fee) ?? 0;
}

export function outstandingCodAdvance(order: {
  notes?: string | null;
  cod_advance_paise: number;
  advance_paid_paise: number;
}) {
  return order.notes === "cod"
    ? Math.max(0, Number(order.cod_advance_paise) - Number(order.advance_paid_paise))
    : 0;
}

export function recordedFollowUpAdvance(
  order: {
    notes: string | null;
    status: string;
    shipping_address: Record<string, unknown> | null;
    cod_advance_paise: number;
    advance_paid_paise: number;
    total_paise: number;
    cashfree_order_id?: string | null;
    shiprocket_shipment_id?: string | null;
  },
  reference: string,
  adminId: string,
  recordedAt: string,
) {
  if (order.notes !== "cod" || !isFollowUpCod(order.shipping_address))
    throw new Error("This order does not use a follow-up COD advance.");
  if (
    !["processing", "paid"].includes(order.status) ||
    order.shiprocket_shipment_id ||
    order.cashfree_order_id
  )
    throw new Error("This order cannot accept a manual advance at this stage.");
  if (order.advance_paid_paise > 0)
    throw new Error("The advance has already been recorded. Refresh the order.");
  if (order.cod_advance_paise <= 0 || order.cod_advance_paise > order.total_paise)
    throw new Error("Invalid COD advance amount.");
  if (reference.trim().length < 3 || reference.trim().length > 100)
    throw new Error("Enter the payment reference (3–100 characters).");
  return {
    advance_paid_paise: order.cod_advance_paise,
    cod_collectable_paise: order.total_paise - order.cod_advance_paise,
    shipping_address: {
      ...order.shipping_address,
      cod_advance_receipt: {
        reference: reference.trim(),
        recorded_by: adminId,
        recorded_at: recordedAt,
        amount_paise: order.cod_advance_paise,
      },
    },
  };
}
