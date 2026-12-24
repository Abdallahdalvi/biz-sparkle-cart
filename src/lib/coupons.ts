export function normalizeCouponCode(code: string) {
  return code.trim().toUpperCase();
}

export interface Coupon {
  code: string;
  amountPaise: number;
  email: string;
  reason: string;
  expiresAt: string | null;
  createdAt: string;
  disabled: boolean;
  reusable?: boolean;
  allowCod?: boolean;
  orderId: string | null;
  checkoutSignature: string | null;
  checkoutReady: boolean;
}

export function validateCoupon(
  coupon: Coupon,
  email: string,
  payMode: "prepaid" | "cod",
  now = Date.now(),
) {
  if (payMode === "cod" && !(coupon.reusable && coupon.allowCod))
    throw new Error("This coupon can only be used for prepaid orders.");
  if (coupon.disabled) throw new Error("This coupon is no longer available.");
  if (
    coupon.expiresAt &&
    Date.parse(coupon.expiresAt) <= now &&
    (coupon.reusable || !coupon.orderId)
  )
    throw new Error("This coupon has expired.");
  if (coupon.email && coupon.email !== email.trim().toLowerCase())
    throw new Error("This coupon is not available for this email address.");
  if (!Number.isSafeInteger(coupon.amountPaise) || coupon.amountPaise < 100)
    throw new Error("Invalid coupon amount.");
}

// An applied coupon replaces the prepaid promotion even when the coupon is smaller.
export function checkoutDiscount(
  payMode: "prepaid" | "cod",
  prepaidPaise: number,
  couponPaise?: number,
) {
  return couponPaise ?? (payMode === "prepaid" ? prepaidPaise : 0);
}

export function couponDiscountForMerchandise(couponPaise: number, merchandisePaise: number) {
  // Keep at least ₹1 of merchandise payable; gift wrapping is never discounted.
  return Math.min(couponPaise, Math.max(0, merchandisePaise - 100));
}
