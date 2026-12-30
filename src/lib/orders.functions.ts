import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  codAdvanceOverride,
  codPaymentAmounts,
  includedCodAdvanceForProduct,
} from "@/lib/cod-follow-up";
import {
  INVENTORY_MODE_SETTINGS_ID,
  MAX_ORDER_ITEM_QUANTITY,
  stockTrackingDisabled,
} from "@/lib/inventory";
import { checkoutDiscount, couponDiscountForMerchandise, validateCoupon } from "@/lib/coupons";
import {
  calculateGiftOrderAmounts,
  giftCardInputSchema,
  GIFT_CARD_ITEM_NAME,
  GIFT_CARD_PRICE_PAISE,
} from "@/lib/gift-card";

import { payDirectAvailable } from "@/lib/paydirect-provider";

function cashfreeConfigured() {
  return (
    process.env.CASHFREE_CHECKOUT_ENABLED === "true" &&
    process.env.CASHFREE_ENVIRONMENT?.toLowerCase() === "production" &&
    Boolean(process.env.CASHFREE_APP_ID && process.env.CASHFREE_SECRET_KEY)
  );
}

function onlinePaymentProvider() {
  if (cashfreeConfigured()) return "cashfree" as const;
  if (payDirectAvailable(process.env)) return "paydirect" as const;
  return null;
}

export const getCheckoutCapabilities = createServerFn({ method: "GET" }).handler(async () => ({
  onlinePaymentsConfigured: Boolean(onlinePaymentProvider()),
  onlinePaymentProvider: onlinePaymentProvider(),
  onlinePaymentEnvironment:
    (process.env.CASHFREE_ENVIRONMENT || "sandbox").toLowerCase() === "production"
      ? "production"
      : "sandbox",
  codAvailable: true,
}));

export const getPayDirectPilotAccess = createServerFn({ method: "POST" })
  .validator((input) => z.object({ token: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    if (onlinePaymentProvider() !== "paydirect") return false;
    try {
      const { requireSupabaseAuth } = await import("@/lib/auth.server");
      await requireSupabaseAuth(data.token, "admin");
      return true;
    } catch {
      return false;
    }
  });

/**
 * Secure server function to create an order.
 * Completely eliminates client-side trust for pricing, discounts, and COD calculations.
 */
export const createSecureOrder = createServerFn({ method: "POST" })
  .validator((input) =>
    z
      .object({
        token: z.string().optional(),
        items: z
          .array(
            z.object({
              slug: z.string().trim().min(1).max(160),
              variantId: z.string().uuid().optional(),
              qty: z.number().int().min(1).max(MAX_ORDER_ITEM_QUANTITY),
            }),
          )
          .min(1)
          .max(20),
        shippingAddress: z.object({
          first_name: z.string().trim().min(1).max(80),
          last_name: z.string().trim().min(1).max(80),
          line1: z.string().trim().min(5).max(240),
          line2: z.string().trim().max(240).optional(),
          city: z.string().trim().min(2).max(100),
          state: z.string().trim().min(2).max(100),
          pincode: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit PIN code"),
          country: z.literal("IN").default("IN"),
          gstin: z
            .string()
            .trim()
            .refine(
              (value) => !value || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value),
              "Enter a valid GSTIN",
            )
            .optional(),
        }),
        payMode: z.enum(["prepaid", "cod"]),
        couponCode: z
          .string()
          .trim()
          .min(4)
          .max(40)
          .regex(/^[a-zA-Z0-9-]+$/)
          .optional(),
        giftCard: giftCardInputSchema.optional(),
        email: z.string().trim().email().max(254),
        phone: z
          .string()
          .trim()
          .regex(/^[0-9+\-\s]{10,18}$/, "Enter a valid phone number")
          .refine((value) => {
            const digits = value.replace(/\D/g, "");
            return digits.length === 10 || (digits.length === 12 && digits.startsWith("91"));
          }, "Enter a valid 10-digit Indian phone number"),
        returnOrigin: z.string().url().max(200).optional(),
        marketingConsent: z.boolean().optional().default(false),
        metaFbp: z.string().trim().max(250).optional(),
        metaFbc: z.string().trim().max(250).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    let clientIpAddress: string | undefined;
    let clientUserAgent: string | undefined;
    if (data.marketingConsent) {
      try {
        const { getRequestHeader, getRequestIP } = await import("@tanstack/react-start/server");
        clientIpAddress = getRequestIP({ xForwardedFor: true }) || undefined;
        clientUserAgent = getRequestHeader("user-agent")?.slice(0, 300);
      } catch {
        // Attribution headers are helpful but must never block checkout.
      }
    }
    const metaAttribution = data.marketingConsent
      ? {
          fbp: data.metaFbp,
          fbc: data.metaFbc,
          clientIpAddress,
          clientUserAgent,
        }
      : {};

    let userId: string | null = null;
    if (data.token) {
      const { data: userData } = await supabaseAdmin.auth.getUser(data.token);
      if (userData?.user) {
        userId = userData.user.id;
      }
    }

    const normalizedItems = new Map<string, (typeof data.items)[number]>();
    for (const item of data.items) {
      const key = `${item.slug}:${item.variantId ?? ""}`;
      const existing = normalizedItems.get(key);
      const qty = (existing?.qty ?? 0) + item.qty;
      if (qty > MAX_ORDER_ITEM_QUANTITY) {
        throw new Error(
          `A maximum of ${MAX_ORDER_ITEM_QUANTITY} units of one item can be ordered at once.`,
        );
      }
      normalizedItems.set(key, { ...item, qty });
    }

    const provider = onlinePaymentProvider();
    // This mode is for controlled merchant testing only. A normal customer must
    // never create a real PayDirect payment until the bank-approved flow is enabled.
    if (data.payMode === "prepaid" && provider === "paydirect") {
      const { requireSupabaseAuth } = await import("@/lib/auth.server");
      await requireSupabaseAuth(data.token ?? "", "admin");
      if (data.couponCode)
        throw new Error("Coupon checkout is not supported in the PayDirect pilot.");
    }
    const couponService = data.couponCode ? await import("@/lib/coupons.server") : null;
    const couponRecord =
      couponService && data.couponCode ? await couponService.readCoupon(data.couponCode) : null;
    const singleUseCoupon = couponRecord?.coupon.reusable ? null : couponRecord;
    const couponSignature =
      couponService && singleUseCoupon
        ? couponService.checkoutSignature({
            items: [...normalizedItems.values()].sort((a, b) =>
              `${a.slug}:${a.variantId || ""}`.localeCompare(`${b.slug}:${b.variantId || ""}`),
            ),
            shippingAddress: data.shippingAddress,
            giftCard: data.giftCard || null,
            email: data.email.toLowerCase(),
            phone: data.phone.replace(/\D/g, "").slice(-10),
          })
        : null;
    if (couponRecord) {
      validateCoupon(couponRecord.coupon, data.email, data.payMode);
      if (singleUseCoupon?.coupon.orderId) {
        if (!couponRecord.coupon.checkoutReady)
          throw new Error(
            "Your coupon checkout is still being prepared. Please retry shortly or contact support.",
          );
        // Retry the original payment instead of creating a second discounted order.
        if (couponRecord.coupon.checkoutSignature !== couponSignature)
          throw new Error(
            "This coupon is linked to an existing checkout. Keep the same cart and delivery details to retry, or contact support.",
          );
        const { data: existing, error } = await supabaseAdmin
          .from("orders")
          .select("id, order_number, status, total_paise, notes")
          .eq("id", couponRecord.coupon.orderId)
          .single();
        if (error || existing.status !== "pending" || existing.notes !== "prepaid")
          throw new Error(
            "This single-use coupon has already been used. Check your order history or contact support.",
          );
        const { createCashfreeOrderInternal, resumeCouponCashfreeOrder } =
          await import("@/lib/cashfree.server");
        const cashfree =
          (await resumeCouponCashfreeOrder(existing.id, Number(existing.total_paise))) ||
          (await createCashfreeOrderInternal({
            storeOrderId: existing.id,
            storeOrderNumber: existing.order_number,
            amountPaise: Number(existing.total_paise),
            customerName:
              `${data.shippingAddress.first_name} ${data.shippingAddress.last_name}`.trim(),
            customerEmail: data.email,
            customerPhone: data.phone,
            returnOrigin: data.returnOrigin,
            note: `Online payment for ${existing.order_number}`,
            marketingConsent: data.marketingConsent,
            metaAttribution,
          }));
        const { error: linkError } = await supabaseAdmin
          .from("orders")
          .update({ cashfree_order_id: cashfree.cashfreeOrderId })
          .eq("id", existing.id);
        if (linkError) throw new Error("Unable to link payment. Please retry.");
        const { createOrderReceiptToken } = await import("@/lib/order-confirmation.server");
        return {
          ok: true,
          orderId: existing.id,
          orderNumber: existing.order_number,
          receiptToken: createOrderReceiptToken(existing.id),
          cashfreeRequired: true,
          cashfreeOrderId: cashfree.cashfreeOrderId,
          paymentSessionId: cashfree.paymentSessionId,
          cashfreeMode: cashfree.environment,
          totalPaise: Number(existing.total_paise),
          paymentAmountPaise: Number(existing.total_paise),
        };
      }
    }

    const { data: settings, error: settingsError } = await supabaseAdmin
      .from("store_settings")
      .select("id, metadata")
      .in("id", ["hero_banners", INVENTORY_MODE_SETTINGS_ID]);
    if (settingsError) throw new Error("Unable to check store settings. Please try again.");
    const cmsMeta = settings.find((row) => row.id === "hero_banners")?.metadata || {};
    const untracked = stockTrackingDisabled(
      settings.find((row) => row.id === INVENTORY_MODE_SETTINGS_ID)?.metadata,
    );

    // Securely fetch prices and details for each item
    let subtotalPaise = 0;
    let prepaidDiscountEligiblePaise = 0;
    let includedAdvancePaise = 0;
    const codAdvancePaise = 0;
    const advanceOverrides: Array<number | undefined> = [];
    const orderItemsToInsert: Array<{
      name: string;
      variant_label: string | null;
      unit_price_paise: number;
      cod_advance_paise: number;
      qty: number;
      image_url: string;
      product_id: string | null;
      variant_id: string | null;
    }> = [];

    for (const item of normalizedItems.values()) {
      const { data: prod, error: prodErr } = await supabaseAdmin
        .from("products")
        .select("id, name, price_paise, metadata, stock, is_active, categories(slug)")
        .eq("slug", item.slug)
        .single();
      if (prodErr || !prod) throw new Error(`Product not found: ${item.slug}`);
      if (!prod.is_active) throw new Error(`${prod.name} is no longer available.`);
      const requestedProductQty = [...normalizedItems.values()]
        .filter((entry) => entry.slug === item.slug)
        .reduce((sum, entry) => sum + entry.qty, 0);
      if (!untracked && Number(prod.stock) < requestedProductQty)
        throw new Error(`Only ${prod.stock} unit(s) of ${prod.name} are available.`);

      let unitPricePaise = prod.price_paise;
      let variantLabel: string | null = null;
      let variantIdUuid: string | null = null;

      if (!item.variantId) {
        const { count, error } = await supabaseAdmin
          .from("product_variants")
          .select("id", { count: "exact", head: true })
          .eq("product_id", prod.id);
        if (error) throw new Error("Unable to verify colour availability. Please try again.");
        if (count) throw new Error(`Choose a colour for ${prod.name} before checkout.`);
      }

      if (item.variantId) {
        const { data: vData, error: vErr } = await supabaseAdmin
          .from("product_variants")
          .select("id, product_id, label, price_delta_paise, stock")
          .eq("id", item.variantId)
          .single();
        if (vErr || !vData || vData.product_id !== prod.id)
          throw new Error(`Invalid variant for ${prod.name}.`);
        if (!untracked && Number(vData.stock) < item.qty)
          throw new Error(
            `Only ${vData.stock} unit(s) of ${prod.name} (${vData.label}) are available.`,
          );
        unitPricePaise += vData.price_delta_paise;
        variantLabel = vData.label;
        variantIdUuid = vData.id;
      }

      subtotalPaise += unitPricePaise * item.qty;
      const category = prod.categories as { slug: string } | { slug: string }[] | null;
      const categorySlug = Array.isArray(category) ? category[0]?.slug : category?.slug;
      const included = includedCodAdvanceForProduct(
        prod.price_paise,
        categorySlug === "phones",
        prod.metadata,
      );
      if (included) {
        includedAdvancePaise = Math.max(includedAdvancePaise, Math.min(unitPricePaise, included));
      } else if (prod.metadata?.fixed_prepaid_price !== true) {
        prepaidDiscountEligiblePaise += unitPricePaise * item.qty;
      }
      if (!included)
        advanceOverrides.push(codAdvanceOverride(prod.metadata?.cod_advance_override_paise));
      // Determine image url
      let imageUrl = "";
      if (prod.metadata?.images?.length > 0) {
        imageUrl = prod.metadata.images[0];
      }

      orderItemsToInsert.push({
        name: prod.name,
        variant_label: variantLabel,
        unit_price_paise: unitPricePaise,
        cod_advance_paise: 0,
        qty: item.qty,
        image_url: imageUrl,
        product_id: prod.id,
        variant_id: variantIdUuid,
      });
    }

    // Securely calculate prepaid discounts. COD advances are arranged after confirmation.
    const prepaidDiscountType = cmsMeta.prepaid_discount_type || "none";
    const prepaidDiscountAmount = cmsMeta.prepaid_discount_amount || 0;

    let prepaidDiscountPaise = 0;
    if (prepaidDiscountType === "flat") {
      prepaidDiscountPaise = Math.min(prepaidDiscountEligiblePaise, prepaidDiscountAmount * 100);
    } else if (prepaidDiscountType === "percent") {
      prepaidDiscountPaise = Math.round(
        (prepaidDiscountEligiblePaise * prepaidDiscountAmount) / 100,
      );
    }
    const priceSavingPaise = data.payMode === "prepaid" ? includedAdvancePaise : 0;
    const discountPaise = checkoutDiscount(
      data.payMode,
      prepaidDiscountPaise,
      couponRecord
        ? couponDiscountForMerchandise(
            couponRecord.coupon.amountPaise,
            subtotalPaise - priceSavingPaise,
          )
        : undefined,
    );

    const paymentReady = Boolean(provider);
    if (data.payMode === "prepaid" && !paymentReady) {
      throw new Error(
        "Online payments are temporarily unavailable. Please choose Cash on Delivery.",
      );
    }

    const cod =
      data.payMode === "cod"
        ? codPaymentAmounts(
            subtotalPaise + (data.giftCard ? GIFT_CARD_PRICE_PAISE : 0),
            advanceOverrides,
            includedAdvancePaise,
          )
        : { advancePaise: 0, feePaise: 0 };
    const amounts = calculateGiftOrderAmounts({
      merchandisePaise: subtotalPaise,
      prepaidDiscountPaise: discountPaise + priceSavingPaise,
      codDiscountPaise: discountPaise,
      codAdvancePaise,
      codFeePaise: cod.feePaise,
      payMode: data.payMode,
      hasGiftCard: Boolean(data.giftCard),
    });
    subtotalPaise = amounts.subtotalPaise;
    const effectiveTotal = amounts.totalPaise;
    const followUpAdvancePaise = Math.min(cod.advancePaise, amounts.codCollectablePaise);
    const paymentAmountPaise = amounts.paymentAmountPaise;
    if (provider === "paydirect" && data.payMode === "prepaid" && paymentAmountPaise < 100)
      throw new Error("PayDirect pilot payments must be at least ₹1.");
    if (data.giftCard)
      orderItemsToInsert.push({
        name: GIFT_CARD_ITEM_NAME,
        qty: 1,
        unit_price_paise: GIFT_CARD_PRICE_PAISE,
        cod_advance_paise: 0,
        image_url: "",
        product_id: null,
        variant_id: null,
        variant_label: null,
      });

    // Insert order securely
    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .insert({
        user_id: userId,
        email: data.email,
        phone: data.phone,
        shipping_address: {
          ...data.shippingAddress,
          ...(provider === "paydirect" && data.payMode === "prepaid"
            ? { paydirect: { pilot: true, amount_paise: paymentAmountPaise } }
            : {}),
          ...(untracked ? { stock_tracking_disabled: true } : {}),
          ...(data.payMode === "cod" && followUpAdvancePaise > 0
            ? {
                cod_advance_collection: "after_confirmation",
                cod_fee_paise: amounts.codFeePaise,
                new_order_notification_deferred: true,
              }
            : {}),
          ...(couponRecord
            ? {
                coupon: {
                  code: couponRecord.coupon.code,
                  discount_paise: Math.max(0, amounts.discountPaise - priceSavingPaise),
                },
              }
            : {}),
          ...(data.giftCard
            ? {
                gift_card: { ...data.giftCard, gift_wrap: true, fee_paise: GIFT_CARD_PRICE_PAISE },
              }
            : {}),
        },
        subtotal_paise: subtotalPaise,
        shipping_paise: 0,
        total_paise: effectiveTotal,
        cod_advance_paise: data.payMode === "cod" ? codAdvancePaise + followUpAdvancePaise : 0,
        advance_paid_paise: 0,
        cod_collectable_paise:
          data.payMode === "cod" ? Math.max(0, effectiveTotal - codAdvancePaise) : 0,
        status: paymentAmountPaise === 0 ? "processing" : "pending",
        notes: data.payMode,
      })
      .select("id, order_number")
      .single();
    if (orderErr || !order) throw new Error(`Order creation failed: ${orderErr?.message}`);

    if (couponService && singleUseCoupon && couponSignature) {
      try {
        await couponService.claimCoupon(singleUseCoupon, order.id, couponSignature, data.email);
      } catch (error) {
        await supabaseAdmin.from("orders").update({ status: "cancelled" }).eq("id", order.id);
        throw error;
      }
    }

    const { createOrderReceiptToken } = await import("@/lib/order-confirmation.server");
    const receiptToken = createOrderReceiptToken(order.id);

    // Insert order items
    const itemsWithOrderId = orderItemsToInsert.map((i) => ({
      order_id: order.id,
      product_id: i.product_id,
      variant_id: i.variant_id,
      name: i.name,
      variant_label: i.variant_label,
      unit_price_paise: i.unit_price_paise,
      cod_advance_paise: i.cod_advance_paise,
      qty: i.qty,
      image_url: i.image_url,
    }));
    const { error: itemsErr } = await supabaseAdmin.from("order_items").insert(itemsWithOrderId);
    if (itemsErr) {
      await supabaseAdmin.from("orders").update({ status: "cancelled" }).eq("id", order.id);
      // No payment session exists yet, so this claim can safely be released.
      if (couponService && singleUseCoupon) {
        const claimed = await couponService.readCoupon(singleUseCoupon.coupon.code);
        if (claimed.coupon.orderId === order.id)
          await couponService.changeCoupon(claimed, {
            ...claimed.coupon,
            orderId: null,
            checkoutSignature: null,
          });
      }
      throw new Error(`Order items creation failed: ${itemsErr.message}`);
    }
    if (couponService && singleUseCoupon) {
      const claimed = await couponService.readCoupon(singleUseCoupon.coupon.code);
      if (claimed.coupon.orderId !== order.id)
        throw new Error("Coupon reservation could not be verified.");
      await couponService.changeCoupon(claimed, { ...claimed.coupon, checkoutReady: true });
    }

    if (paymentAmountPaise === 0) {
      if (!untracked) {
        // No online amount is due. Reserve stock now; Shiprocket creation waits for courier choice.
        for (const item of orderItemsToInsert) {
          if (!item.product_id) continue; // Gift cards are not phone inventory.
          const { error: stockError } = await supabaseAdmin.rpc("decrement_stock", {
            p_product_id: item.product_id,
            p_variant_id: item.variant_id,
            p_qty: item.qty,
          });
          if (stockError) throw new Error(`Stock update failed: ${stockError.message}`);
        }
        const { error: reservationError } = await supabaseAdmin
          .from("orders")
          .update({ stock_decremented_at: new Date().toISOString() })
          .eq("id", order.id);
        if (reservationError) {
          throw new Error(`Stock reservation audit failed: ${reservationError.message}`);
        }
      }

      if (data.payMode !== "cod" || codAdvancePaise + followUpAdvancePaise === 0) {
        void import("@/lib/order-notifications.server").then(
          ({ notifyAdminAboutActionableOrder }) => notifyAdminAboutActionableOrder(order.id),
        );
      }
      const { sendMetaPurchaseEvent } = await import("@/lib/meta-conversions.server");
      await sendMetaPurchaseEvent(order.id, data.marketingConsent, metaAttribution);

      return {
        ok: true,
        orderId: order.id,
        orderNumber: order.order_number,
        receiptToken,
        cashfreeRequired: false,
        totalPaise: effectiveTotal,
      };
    }

    if (provider === "paydirect" && data.payMode === "prepaid") {
      // The customer never supplies the amount. The existing server-side order
      // computation is authoritative. No purchase event, inventory update,
      // shipping action or paid status is allowed on a credit-alert match.
      const { createPayDirectOrderInternal } = await import("@/lib/paydirect.server");
      const checkout = await createPayDirectOrderInternal({
        storeOrderId: order.id,
        storeOrderNumber: order.order_number,
        amountPaise: paymentAmountPaise,
      });
      const { data: linked, error: linkError } = await supabaseAdmin
        .from("orders")
        .update({
          total_paise: checkout.paydirectAmountPaise,
          shipping_address: {
            ...data.shippingAddress,
            ...(untracked ? { stock_tracking_disabled: true } : {}),
            ...(data.giftCard
              ? {
                  gift_card: {
                    ...data.giftCard,
                    gift_wrap: true,
                    fee_paise: GIFT_CARD_PRICE_PAISE,
                  },
                }
              : {}),
            paydirect: {
              id: checkout.paydirectOrderId,
              amount_paise: checkout.paydirectAmountPaise,
              base_amount_paise: paymentAmountPaise,
              allocation_discount_paise: paymentAmountPaise - checkout.paydirectAmountPaise,
              pilot: true,
            },
          },
        })
        .eq("id", order.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (linkError || !linked)
        throw new Error("Unable to link this pending payment. Contact the store.");
      return {
        ok: true,
        orderId: order.id,
        orderNumber: order.order_number,
        receiptToken,
        cashfreeRequired: false,
        totalPaise: checkout.paydirectAmountPaise,
        ...checkout,
      };
    }
    let cashfree;
    try {
      const { createCashfreeOrderInternal } = await import("@/lib/cashfree.server");
      cashfree = await createCashfreeOrderInternal({
        storeOrderId: order.id,
        storeOrderNumber: order.order_number,
        amountPaise: paymentAmountPaise,
        customerName: `${data.shippingAddress.first_name} ${data.shippingAddress.last_name}`.trim(),
        customerEmail: data.email,
        customerPhone: data.phone,
        returnOrigin: data.returnOrigin,
        note:
          data.payMode === "cod"
            ? `COD advance for ${order.order_number}`
            : `Online payment for ${order.order_number}`,
        marketingConsent: data.marketingConsent,
        metaAttribution,
      });
      const { error: linkError } = await supabaseAdmin
        .from("orders")
        .update({ cashfree_order_id: cashfree.cashfreeOrderId })
        .eq("id", order.id);
      if (linkError) throw linkError;
    } catch (error) {
      // Single-use coupons retain their order so retries can resume the original payment.
      if (!singleUseCoupon)
        await supabaseAdmin.from("orders").update({ status: "cancelled" }).eq("id", order.id);
      throw error;
    }

    return {
      ok: true,
      orderId: order.id,
      orderNumber: order.order_number,
      receiptToken,
      cashfreeRequired: true,
      cashfreeOrderId: cashfree.cashfreeOrderId,
      paymentSessionId: cashfree.paymentSessionId,
      cashfreeMode: cashfree.environment,
      amountPaise: paymentAmountPaise,
      currency: "INR",
      email: data.email,
      totalPaise: effectiveTotal,
    };
  });
