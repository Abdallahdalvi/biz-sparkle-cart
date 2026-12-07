import { CodAdvanceReceipt } from "@/components/admin/CodAdvanceReceipt";
import { outstandingCodAdvance, recordedCodFee } from "@/lib/cod-follow-up";
import { createFileRoute } from "@tanstack/react-router";
import React, { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatINR } from "@/lib/format";
import { GiftCardSummary } from "@/components/GiftCardSummary";
import { giftCardHtml } from "@/lib/gift-card";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useServerFn } from "@tanstack/react-start";
import {
  cancelShiprocketShipment,
  generateShiprocketAwb,
  generateShiprocketDocument,
  getShiprocketCourierOptions,
  getShiprocketPickupLocations,
  getShiprocketShipmentCost,
  requestShiprocketPickup,
} from "@/lib/shiprocket.functions";
import type { ShiprocketCourierOption, ShiprocketCourierQuotes } from "@/lib/shiprocket.functions";
import { getSellerNotes, saveSellerNote as saveSellerNoteServer } from "@/lib/operations.functions";
import {
  cancelAdminOrder,
  deleteAdminOrder,
  getArchivedAdminOrders,
  refundAdminOrder,
  setAdminOrderArchived,
  updateAdminOrderStatus,
} from "@/lib/order-admin.functions";
import {
  canPermanentlyDeleteOrder,
  hasVerifiedOrderPayment,
  isUnpaidPaymentAttempt,
} from "@/lib/order-admin-policy";

interface ShippingAddress {
  [key: string]: unknown;
  cod_advance_receipt?: unknown;
  first_name?: string;
  last_name?: string;
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  gstin?: string;
}

interface OrderItem {
  name: string;
  qty: number;
  unit_price_paise: number;
  variant_label?: string | null;
}

interface Order {
  id: string;
  order_number: string;
  email: string;
  phone?: string | null;
  shipping_address?: ShippingAddress | null;
  status: string;
  subtotal_paise: number;
  tax_paise: number;
  total_paise: number;
  cod_advance_paise: number;
  advance_paid_paise: number;
  cod_collectable_paise: number;
  created_at: string;
  tracking_url: string | null;
  shiprocket_order_id: string | null;
  shiprocket_shipment_id: string | null;
  shiprocket_courier_id?: number | null;
  shiprocket_courier_name?: string | null;
  notes?: string | null;
  cashfree_order_id?: string | null;
  cashfree_payment_id?: string | null;
  cashfree_refund_id?: string | null;
  cashfree_refund_status?: string | null;
  refund_amount_paise?: number | null;
  cancellation_reason?: string | null;
  razorpay_payment_id?: string | null;
  order_items?: OrderItem[];
  seller_notes?: string;
}

interface PickupLocation {
  name: string;
  city: string;
  state: string;
  pincode: string;
  active: boolean;
}

interface AwbWalletResult {
  estimatedWalletDebit: number | null;
  actualWalletDebit: number | null;
  actualChargeSource: string | null;
  actualChargeBreakdown: {
    appliedWeightAmount: number;
    freightCharge: number;
    codCharge: number;
    coverageCharge: number;
    otherCharges: number;
  };
}

function trackingCode(order: Order) {
  if (!order.tracking_url) return "";
  return decodeURIComponent(order.tracking_url.split("/").filter(Boolean).pop() ?? "");
}

function hasRealAwb(order: Order) {
  const code = trackingCode(order);
  return Boolean(order.shiprocket_shipment_id && code && !/^SRK-ES-/i.test(code));
}

function orderItemLabel(item: OrderItem) {
  return `${item.name}${item.variant_label ? ` — ${item.variant_label}` : ""} × ${item.qty}`;
}

const STATUSES = ["pending", "paid", "processing", "packed", "shipped", "delivered"] as const;

export const Route = createFileRoute("/admin/orders")({
  component: AdminOrders,
});

function AdminOrders() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [filter, setFilter] = useState<string>("actionable");
  const [orderSearch, setOrderSearch] = useState("");
  const [quickAction, setQuickAction] = useState<{ kind: "cancel" | "edit"; order: Order } | null>(
    null,
  );
  const [savingQuickAction, setSavingQuickAction] = useState(false);
  const [archivedOrderIds, setArchivedOrderIds] = useState<string[]>([]);
  const [simulatingId, setSimulatingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sellerNotes, setSellerNotes] = useState<Record<string, string>>({});
  const [pkgWeight, setPkgWeight] = useState("0.5");
  const [pkgDims, setPkgDims] = useState("20x15x10");
  const [pickupLocations, setPickupLocations] = useState<PickupLocation[]>([]);
  const [pickupLocation, setPickupLocation] = useState("Primary");
  const [courierOptions, setCourierOptions] = useState<ShiprocketCourierOption[]>([]);
  const [courierQuote, setCourierQuote] = useState<Omit<ShiprocketCourierQuotes, "options"> | null>(
    null,
  );
  const [selectedCourierId, setSelectedCourierId] = useState<number | null>(null);
  const [loadingCouriers, setLoadingCouriers] = useState(false);
  const [courierSort, setCourierSort] = useState<"recommended" | "cheapest" | "fastest" | "rating">(
    "recommended",
  );
  const [courierMode, setCourierMode] = useState<"all" | "Air" | "Surface">("all");
  const [shiprocketAction, setShiprocketAction] = useState<string | null>(null);
  const [awbWalletResults, setAwbWalletResults] = useState<Record<string, AwbWalletResult>>({});
  const [orderAction, setOrderAction] = useState<string | null>(null);
  const generateAwbFn = useServerFn(generateShiprocketAwb);
  const pickupLocationsFn = useServerFn(getShiprocketPickupLocations);
  const courierOptionsFn = useServerFn(getShiprocketCourierOptions);
  const documentFn = useServerFn(generateShiprocketDocument);
  const shipmentCostFn = useServerFn(getShiprocketShipmentCost);
  const pickupFn = useServerFn(requestShiprocketPickup);
  const cancelShipmentFn = useServerFn(cancelShiprocketShipment);
  const cancelOrderFn = useServerFn(cancelAdminOrder);
  const refundOrderFn = useServerFn(refundAdminOrder);
  const updateOrderStatusFn = useServerFn(updateAdminOrderStatus);
  const getArchivedOrdersFn = useServerFn(getArchivedAdminOrders);
  const setOrderArchivedFn = useServerFn(setAdminOrderArchived);
  const deleteOrderFn = useServerFn(deleteAdminOrder);
  const getSellerNotesFn = useServerFn(getSellerNotes);
  const saveSellerNoteFn = useServerFn(saveSellerNoteServer);

  async function load() {
    const { data, error } = await supabase
      .from("orders")
      .select(
        "id, order_number, email, phone, shipping_address, status, subtotal_paise, tax_paise, total_paise, cod_advance_paise, advance_paid_paise, cod_collectable_paise, created_at, tracking_url, shiprocket_order_id, shiprocket_shipment_id, shiprocket_courier_id, shiprocket_courier_name, notes, cashfree_order_id, cashfree_payment_id, cashfree_refund_id, cashfree_refund_status, refund_amount_paise, cancellation_reason, razorpay_payment_id, order_items(name, qty, unit_price_paise, variant_label)",
      )
      .order("created_at", { ascending: false });
    if (error) toast.error(error.message);
    const loaded = (data as Order[]) ?? [];
    setOrders(loaded);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (token) {
        const [notes, archivedIds] = await Promise.all([
          getSellerNotesFn({ data: { token } }),
          getArchivedOrdersFn({ data: { token } }),
        ]);
        setSellerNotes(notes);
        setArchivedOrderIds(archivedIds);
      }
    } catch (notesError) {
      toast.error(notesError instanceof Error ? notesError.message : "Unable to load seller notes");
    }
  }

  useEffect(() => {
    load();
    void loadPickupLocations();
    // The admin route mounts only after auth has resolved; reloads are triggered explicitly after mutations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadPickupLocations() {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) return;
      const locations = await pickupLocationsFn({ data: { token } });
      const active = locations.filter((location) => location.active && location.name);
      setPickupLocations(active);
      if (active.length && !active.some((location) => location.name === pickupLocation)) {
        setPickupLocation(active[0].name);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to load Shiprocket pickup locations",
      );
    }
  }

  async function updateStatus(id: string, status: string) {
    try {
      const token = await getAdminToken();
      await updateOrderStatusFn({
        data: { token, orderId: id, status: status as (typeof STATUSES)[number] },
      });
      toast.success(`Order status updated to ${status}`);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Order status update failed");
    }
  }

  function readPackageDetails() {
    const weight = Number(pkgWeight);
    const dimensions = pkgDims
      .toLowerCase()
      .split("x")
      .map((part) => Number(part.trim()));
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new Error("Enter a valid package weight in kilograms");
    }
    if (
      dimensions.length !== 3 ||
      dimensions.some((dimension) => !Number.isFinite(dimension) || dimension <= 0)
    ) {
      throw new Error("Enter dimensions as length × breadth × height, for example 20x15x10");
    }
    return {
      weightKg: weight,
      lengthCm: dimensions[0],
      breadthCm: dimensions[1],
      heightCm: dimensions[2],
      pickupLocation,
    };
  }

  async function loadCourierOptions(id: string) {
    const order = orders?.find((candidate) => candidate.id === id);
    if (order && (isUnpaidPaymentAttempt(order) || archivedOrderIds.includes(id))) {
      toast.error("This order is not available for fulfilment");
      return;
    }
    setLoadingCouriers(true);
    setCourierOptions([]);
    setCourierQuote(null);
    setSelectedCourierId(null);
    try {
      const packageDetails = readPackageDetails();
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Your admin session has expired. Sign in again.");
      const quote = await courierOptionsFn({
        data: { token, orderId: id, package: packageDetails },
      });
      setCourierQuote({
        paymentMode: quote.paymentMode,
        pickupPincode: quote.pickupPincode,
        deliveryPincode: quote.deliveryPincode,
        shipmentValue: quote.shipmentValue,
        accountCourierCount: quote.accountCourierCount,
        serviceablePincodeCount: quote.serviceablePincodeCount,
        pickupPincodeCount: quote.pickupPincodeCount,
      });
      setCourierOptions(quote.options);
      setSelectedCourierId(quote.options[0]?.id ?? null);
      if (!quote.options.length) {
        toast.warning("No Shiprocket courier currently services this package and route");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load live courier rates");
    } finally {
      setLoadingCouriers(false);
    }
  }

  function toggleOrderPanel(order: Order) {
    if (expandedId === order.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(order.id);
    if (isUnpaidPaymentAttempt(order) || archivedOrderIds.includes(order.id)) return;
    if (!hasRealAwb(order)) void loadCourierOptions(order.id);
    else void loadActualWalletDebit(order.id);
  }

  async function loadActualWalletDebit(orderId: string) {
    try {
      const token = await getAdminToken();
      const result = await shipmentCostFn({ data: { token, orderId } });
      setAwbWalletResults((current) => ({
        ...current,
        [orderId]: {
          estimatedWalletDebit: null,
          actualWalletDebit: result.actualWalletDebit,
          actualChargeSource: result.source,
          actualChargeBreakdown: result,
        },
      }));
    } catch (error) {
      toast.warning(
        error instanceof Error
          ? `Shiprocket wallet debit unavailable: ${error.message}`
          : "Shiprocket wallet debit is not available yet",
      );
    }
  }

  async function generateAWB(id: string) {
    const order = orders?.find((candidate) => candidate.id === id);
    if (order && (isUnpaidPaymentAttempt(order) || archivedOrderIds.includes(id))) {
      toast.error("This order is not available for fulfilment");
      return;
    }
    if (!selectedCourierId) {
      toast.error("Choose a live Shiprocket courier before generating the AWB");
      return;
    }

    const selectedCourier = courierOptions.find((courier) => courier.id === selectedCourierId);
    if (!selectedCourier) {
      toast.error("The selected quote is no longer loaded. Refresh courier rates.");
      return;
    }

    const confirmed = window.confirm(
      [
        `Purchase an AWB with ${selectedCourier.name}?`,
        "",
        `Estimated wallet debit: ₹${selectedCourier.estimatedWalletDebit.toFixed(2)}`,
        `Base rate: ₹${selectedCourier.rate.toFixed(2)}`,
        `Freight breakdown (included in base rate): ₹${selectedCourier.freightCharge.toFixed(2)}`,
        `COD fee breakdown (included in base rate): ₹${selectedCourier.codCharge.toFixed(2)}`,
        `Coverage: ₹${selectedCourier.coverageCharge.toFixed(2)}`,
        `Other charges: ₹${selectedCourier.otherCharges.toFixed(2)}`,
        `Chargeable weight: ${selectedCourier.chargeWeightKg} kg`,
        `Possible RTO fee: ₹${selectedCourier.rtoCharge.toFixed(2)}`,
        "",
        "Shiprocket will revalidate this quote now. Its final wallet debit can change when account pricing or final chargeable weight is applied.",
      ].join("\n"),
    );
    if (!confirmed) return;

    setSimulatingId(id);
    try {
      const packageDetails = readPackageDetails();
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Your admin session has expired. Sign in again.");
      const result = await generateAwbFn({
        data: {
          token,
          orderId: id,
          package: {
            ...packageDetails,
            courierId: selectedCourierId,
            expectedWalletDebitPaise: selectedCourier.estimatedWalletDebitPaise,
          },
        },
      });
      setAwbWalletResults((current) => ({
        ...current,
        [id]: {
          estimatedWalletDebit: result.estimatedWalletDebit,
          actualWalletDebit: result.actualWalletDebit,
          actualChargeSource: result.actualChargeSource,
          actualChargeBreakdown: result.actualChargeBreakdown,
        },
      }));
      if (result.pickupScheduled) {
        toast.success(
          `Real AWB ${result.awb} assigned via ${result.courier}; ${
            result.actualWalletDebit === null
              ? "final wallet debit is still pending from Shiprocket"
              : `actual wallet debit ₹${result.actualWalletDebit.toFixed(2)}`
          }.`,
        );
      } else {
        toast.warning(
          `AWB ${result.awb} assigned, but pickup needs attention: ${result.pickupMessage}`,
        );
      }
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Shiprocket AWB generation failed");
    } finally {
      setSimulatingId(null);
    }
  }

  async function getAdminToken() {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("Your admin session has expired. Sign in again.");
    return token;
  }

  async function openShiprocketDocument(
    orderId: string,
    type: "label" | "invoice" | "manifest" | "label-invoice",
  ) {
    const popup = window.open("about:blank", "_blank");
    setShiprocketAction(`${orderId}:${type}`);
    try {
      const token = await getAdminToken();
      const result = await documentFn({ data: { token, orderId, type } });
      if (popup) popup.location.href = result.url;
      else window.open(result.url, "_blank", "noopener,noreferrer");
      toast.success(`${type.replace("-", " + ")} generated by Shiprocket`);
    } catch (error) {
      popup?.close();
      toast.error(error instanceof Error ? error.message : "Document generation failed");
    } finally {
      setShiprocketAction(null);
    }
  }

  async function retryPickup(orderId: string) {
    setShiprocketAction(`${orderId}:pickup`);
    try {
      const token = await getAdminToken();
      const result = await pickupFn({ data: { token, orderId } });
      if (result.scheduled) toast.success(result.message);
      else toast.warning(result.message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Pickup request failed");
    } finally {
      setShiprocketAction(null);
    }
  }

  async function cancelShipment(orderId: string) {
    if (!window.confirm("Cancel this real Shiprocket shipment before pickup?")) return;
    setShiprocketAction(`${orderId}:cancel`);
    try {
      const token = await getAdminToken();
      const result = await cancelShipmentFn({ data: { token, orderId } });
      toast.success(result.message);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Shipment cancellation failed");
    } finally {
      setShiprocketAction(null);
    }
  }

  async function cancelOrder(order: Order, reason: string) {
    setOrderAction(`${order.id}:cancel-order`);
    try {
      const token = await getAdminToken();
      const result = await cancelOrderFn({ data: { token, orderId: order.id, reason } });
      toast.success(
        result.stockRestored ? "Order cancelled and reserved stock restored" : "Order cancelled",
      );
      setQuickAction(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Order cancellation failed");
    } finally {
      setOrderAction(null);
    }
  }

  async function refundOrder(order: Order) {
    if (
      !window.confirm(
        `Refund ${formatINR(order.notes === "cod" ? order.advance_paid_paise : order.total_paise)} through Cashfree for ${order.order_number}? This refunds the full verified payment: it does not deduct the customer cancellation fee or send the separate ₹50 store-cancellation compensation. This also cancels unshipped fulfilment and cannot be undone.`,
      )
    ) {
      return;
    }
    const reason = window.prompt("Refund reason", "Order cancelled by admin")?.trim();
    if (!reason) return;
    setOrderAction(`${order.id}:refund`);
    try {
      const token = await getAdminToken();
      const result = await refundOrderFn({ data: { token, orderId: order.id, reason } });
      if (result.alreadyRefunded) toast.message(result.message);
      else if (result.status === "SUCCESS") {
        toast.success(`Refunded ${formatINR(result.amountPaise)} through Cashfree`);
      } else {
        toast.success(`Cashfree refund submitted: ${result.status}`);
      }
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Cashfree refund failed");
    } finally {
      setOrderAction(null);
    }
  }

  async function setOrderArchived(order: Order, archived: boolean) {
    if (
      archived &&
      !window.confirm(`Archive ${order.order_number}? It will leave the active queue.`)
    ) {
      return;
    }
    setOrderAction(`${order.id}:${archived ? "archive" : "unarchive"}`);
    try {
      const token = await getAdminToken();
      await setOrderArchivedFn({ data: { token, orderId: order.id, archived } });
      setArchivedOrderIds((current) =>
        archived ? [...new Set([...current, order.id])] : current.filter((id) => id !== order.id),
      );
      setSelectedIds((current) => current.filter((id) => id !== order.id));
      if (expandedId === order.id) setExpandedId(null);
      toast.success(archived ? "Order archived" : "Order restored to the active queue");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update archive");
    } finally {
      setOrderAction(null);
    }
  }

  async function permanentlyDeleteOrder(order: Order) {
    if (!canPermanentlyDeleteOrder(order)) {
      toast.error("Paid or fulfilled orders must be archived, not deleted");
      return;
    }
    const entered = window.prompt(
      `Permanently delete this unpaid checkout attempt? Type ${order.order_number} to confirm.`,
    );
    if (entered !== order.order_number) return;
    setOrderAction(`${order.id}:delete`);
    try {
      const token = await getAdminToken();
      await deleteOrderFn({ data: { token, orderId: order.id } });
      toast.success("Unpaid checkout attempt permanently deleted");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to delete order");
    } finally {
      setOrderAction(null);
    }
  }

  async function handleBulkStatus(newStatus: string) {
    if (selectedIds.length === 0) return toast.error("Select at least one order");
    try {
      const token = await getAdminToken();
      for (const id of selectedIds) {
        await updateOrderStatusFn({
          data: { token, orderId: id, status: newStatus as (typeof STATUSES)[number] },
        });
      }
      toast.success(`Bulk updated ${selectedIds.length} orders to ${newStatus}`);
      setSelectedIds([]);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Bulk status update failed");
    }
  }

  async function saveSellerNote(id: string) {
    try {
      const token = await getAdminToken();
      await saveSellerNoteFn({ data: { token, orderId: id, note: sellerNotes[id] || "" } });
      toast.success("Seller internal note saved for the whole admin team");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save seller note");
    }
  }

  function printPackingSlip(o: Order) {
    const addr = o.shipping_address || {};
    const merchandiseSubtotal =
      Number(o.subtotal_paise) ||
      (o.order_items ?? []).reduce((sum, item) => sum + item.unit_price_paise * item.qty, 0);
    const chargesBeforeAdjustment = merchandiseSubtotal + Number(o.tax_paise || 0);
    const pricingAdjustment = Number(o.total_paise) - chargesBeforeAdjustment;
    const codFee = recordedCodFee(addr);
    const itemRows = (o.order_items ?? [])
      .map(
        (item) => `
          <tr>
            <td>${item.name}${item.variant_label ? ` — ${item.variant_label}` : ""}</td>
            <td>${item.qty}</td>
            <td>${formatINR(item.unit_price_paise)}</td>
            <td>${formatINR(item.unit_price_paise * item.qty)}</td>
          </tr>`,
      )
      .join("");
    const content = `
      <html>
        <head>
          <title>Bill &amp; Packing Slip - ${o.order_number}</title>
          <style>
            body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; padding: 40px; color: #111; line-height: 1.6; }
            .header { border-bottom: 2px solid #000; padding-bottom: 20px; margin-bottom: 30px; display: flex; justify-content: space-between; }
            .store-name { font-size: 28px; font-weight: bold; letter-spacing: 2px; }
            .title { font-size: 20px; font-weight: bold; color: #555; }
            .details-grid { display: flex; justify-content: space-between; margin-bottom: 40px; font-size: 14px; }
            .box { border: 1px solid #ccc; padding: 20px; width: 45%; background: #fafafa; }
            .table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            .table th, .table td { border: 1px solid #ddd; padding: 12px; text-align: left; font-size: 14px; }
            .table th { background-color: #f5f5f5; font-weight: bold; }
            .totals { width: 360px; margin: 24px 0 0 auto; font-size: 14px; }
            .totals-row { display: flex; justify-content: space-between; padding: 7px 0; }
            .discount { color: #08783e; }
            .final-total { border-top: 2px solid #111; margin-top: 6px; padding-top: 12px; font-size: 18px; font-weight: 800; }
            .footer { margin-top: 50px; font-size: 12px; color: #666; text-align: center; border-top: 1px solid #eee; padding-top: 20px; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="store-name">Aghanims Phones and Gadgets</div>
             <div class="title">BILL &amp; PACKING SLIP</div>
          </div>
          <div class="details-grid">
            <div class="box">
              <h3><strong>Ship To:</strong></h3>
              <p><strong>${addr.first_name || "Customer"} ${addr.last_name || ""}</strong></p>
              <p>${addr.line1 || "No address provided"}</p>
              ${addr.line2 ? `<p>${addr.line2}</p>` : ""}
              <p>${addr.city || ""}, ${addr.state || ""} - ${addr.pincode || ""}</p>
              <p><strong>Phone:</strong> ${o.phone || "N/A"}</p>
              ${addr.gstin ? `<p><strong>Buyer GSTIN:</strong> ${addr.gstin}</p>` : ""}
            </div>
            <div class="box">
              <h3><strong>Order Details:</strong></h3>
              <p><strong>Order ID:</strong> ${o.order_number}</p>
              <p><strong>Order Date:</strong> ${new Date(o.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
               <p><strong>Payment Mode:</strong> ${o.notes === "cod" ? "Cash on Delivery" : "Prepaid"}</p>
               <p><strong>Order Status:</strong> ${o.status.toUpperCase()}</p>
              <p><strong>Product Total:</strong> ${formatINR(o.total_paise)}</p>
              ${o.notes === "cod" && Number(o.advance_paid_paise) > 0 ? `<p><strong>Advance Paid:</strong> ${formatINR(o.advance_paid_paise)}</p>` : ""}
              ${o.notes === "cod" ? `<p><strong>COD To Collect:</strong> ${formatINR(o.cod_collectable_paise)}</p>` : ""}
            </div>
          </div>
          <table class="table">
            <thead>
              <tr>
                <th>Item Description</th>
                <th>Quantity</th>
                 <th>Unit Price (INR)</th>
                 <th>Line Amount (INR)</th>
              </tr>
            </thead>
            <tbody>
               ${itemRows || '<tr><td colspan="4">No line items found for this legacy order.</td></tr>'}
            </tbody>
          </table>
          <div class="totals">
            ${giftCardHtml(addr)}
            <div class="totals-row"><span>Merchandise subtotal</span><strong>${formatINR(merchandiseSubtotal)}</strong></div>
            ${Number(o.tax_paise || 0) > 0 ? `<div class="totals-row"><span>Tax</span><strong>${formatINR(o.tax_paise)}</strong></div>` : ""}
            ${codFee > 0 ? `<div class="totals-row"><span>COD fee</span><strong>${formatINR(codFee)}</strong></div>` : ""}
            ${pricingAdjustment < 0 ? `<div class="totals-row discount"><span>Prepaid discount</span><strong>-${formatINR(Math.abs(pricingAdjustment))}</strong></div>` : ""}
            ${o.notes === "cod" && Number(o.advance_paid_paise) > 0 ? `<div class="totals-row discount"><span>COD advance paid</span><strong>-${formatINR(o.advance_paid_paise)}</strong></div>` : ""}
            <div class="totals-row final-total"><span>${o.notes === "cod" ? "REMAINING COD TO COURIER" : "FINAL PAYABLE TOTAL"}</span><span>${formatINR(o.notes === "cod" ? o.cod_collectable_paise : o.total_paise)}</span></div>
          </div>
          <div class="footer">
            <p>Thank you for shopping with Aghanims Phones and Gadgets! If you have any questions about your order, please contact support.</p>
             <p>Fulfilment managed through the Aghanims order system.</p>
          </div>
        </body>
      </html>
    `;
    const win = window.open("", "_blank");
    if (win) {
      win.document.write(content);
      win.document.close();
      win.focus();
      setTimeout(() => {
        win.print();
      }, 500);
    }
  }

  if (!orders)
    return (
      <p className="text-on-surface-variant animate-pulse">Loading orders and fulfilment logs…</p>
    );

  const archivedSet = new Set(archivedOrderIds);
  const activeOrders = orders.filter((order) => !archivedSet.has(order.id));
  const unpaidAttempts = activeOrders.filter(isUnpaidPaymentAttempt);
  const actionableOrders = activeOrders.filter((order) => !isUnpaidPaymentAttempt(order));
  const statusOrders =
    filter === "archived"
      ? orders.filter((order) => archivedSet.has(order.id))
      : filter === "unpaid"
        ? unpaidAttempts
        : filter === "actionable"
          ? actionableOrders
          : filter === "all"
            ? activeOrders
            : activeOrders.filter((order) => order.status === filter);
  const search = orderSearch.trim().toLowerCase();
  const filteredOrders = search
    ? statusOrders.filter((order) =>
        [
          order.order_number,
          order.email,
          order.phone,
          order.shipping_address?.first_name,
          order.shipping_address?.last_name,
          `${order.shipping_address?.first_name ?? ""} ${order.shipping_address?.last_name ?? ""}`,
        ].some((value) => value?.toLowerCase().includes(search)),
      )
    : statusOrders;
  const selectableOrders = filteredOrders.filter(
    (order) => !isUnpaidPaymentAttempt(order) && !archivedSet.has(order.id),
  );
  const visibleCourierOptions = [...courierOptions]
    .filter((courier) => courierMode === "all" || courier.mode === courierMode)
    .sort((a, b) => {
      if (courierSort === "cheapest") {
        return a.estimatedWalletDebitPaise - b.estimatedWalletDebitPaise;
      }
      if (courierSort === "fastest")
        return (a.etdHours ?? Number.MAX_SAFE_INTEGER) - (b.etdHours ?? Number.MAX_SAFE_INTEGER);
      if (courierSort === "rating") return (b.rating ?? 0) - (a.rating ?? 0);
      return (
        Number(b.recommended) - Number(a.recommended) ||
        a.estimatedWalletDebitPaise - b.estimatedWalletDebitPaise
      );
    });

  return (
    <div className="space-y-6">
      <input
        type="search"
        value={orderSearch}
        onChange={(event) => setOrderSearch(event.target.value)}
        aria-label="Find an order"
        placeholder="Find by order number, name, email or phone"
        className="w-full max-w-lg rounded border border-outline-variant/60 bg-white px-3 py-2 text-sm"
      />
      <Dialog
        open={Boolean(quickAction)}
        onOpenChange={(open) => {
          if (!open && !savingQuickAction && !orderAction) setQuickAction(null);
        }}
      >
        {quickAction && (
          <DialogContent>
            <DialogTitle>
              {quickAction.kind === "cancel" ? "Cancel order" : "Edit order"} #
              {quickAction.order.order_number}
            </DialogTitle>
            <DialogDescription>
              {quickAction.kind === "edit"
                ? "Update the fulfilment status or the internal seller note."
                : hasVerifiedOrderPayment(quickAction.order)
                  ? "Cancelling stops fulfilment. Arrange any refund separately using the applicable payment method."
                  : "Cancelling stops fulfilment and restores any reserved stock."}
            </DialogDescription>
            <form
              className="space-y-3"
              onSubmit={async (event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                if (quickAction.kind === "cancel") {
                  await cancelOrder(quickAction.order, String(fields.get("reason") ?? "").trim());
                  return;
                }
                const order = quickAction.order;
                const note = String(fields.get("note") ?? "").trim();
                const status = String(fields.get("status") ?? order.status);
                setSavingQuickAction(true);
                try {
                  const token = await getAdminToken();
                  if (note !== (sellerNotes[order.id] ?? "")) {
                    await saveSellerNoteFn({ data: { token, orderId: order.id, note } });
                    setSellerNotes((notes) => ({ ...notes, [order.id]: note }));
                  }
                  if (status !== order.status) {
                    await updateOrderStatusFn({
                      data: {
                        token,
                        orderId: order.id,
                        status: status as (typeof STATUSES)[number],
                      },
                    });
                  }
                  setQuickAction(null);
                  toast.success("Order updated");
                  await load();
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Unable to update order");
                } finally {
                  setSavingQuickAction(false);
                }
              }}
            >
              {quickAction.kind === "cancel" ? (
                <label className="block text-xs font-bold">
                  Cancellation reason
                  <input
                    name="reason"
                    required
                    minLength={3}
                    maxLength={100}
                    defaultValue="Cancelled by admin"
                    className="mt-1 w-full rounded border border-outline-variant/60 px-3 py-2 text-sm font-normal"
                  />
                </label>
              ) : (
                <>
                  {!isUnpaidPaymentAttempt(quickAction.order) &&
                    STATUSES.some((status) => status === quickAction.order.status) && (
                      <label className="block text-xs font-bold">
                        Status
                        <select
                          name="status"
                          defaultValue={quickAction.order.status}
                          className="mt-1 block w-full rounded border border-outline-variant/60 px-3 py-2 text-sm font-normal"
                        >
                          {STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  <label className="block text-xs font-bold">
                    Seller note (internal)
                    <textarea
                      name="note"
                      rows={3}
                      maxLength={3000}
                      defaultValue={sellerNotes[quickAction.order.id] ?? ""}
                      className="mt-1 block w-full rounded border border-outline-variant/60 px-3 py-2 text-sm font-normal"
                    />
                  </label>
                </>
              )}
              <button
                type="submit"
                disabled={savingQuickAction || Boolean(orderAction)}
                className={`min-h-10 rounded px-4 text-sm font-bold text-white disabled:opacity-50 ${quickAction.kind === "cancel" ? "bg-rose-700" : "bg-primary"}`}
              >
                {quickAction.kind === "cancel" ? "Confirm cancellation" : "Save changes"}
              </button>
            </form>
          </DialogContent>
        )}
      </Dialog>
      {/* Bulk Actions Header */}
      {selectedIds.length > 0 && (
        <div className="bg-primary text-on-primary p-4 rounded shadow-sm flex flex-wrap items-center justify-between gap-4 animate-fadeIn">
          <span className="text-xs font-bold uppercase tracking-widest flex items-center gap-2">
            <span className="material-symbols-outlined text-base">check_box</span>
            {selectedIds.length} Orders Selected
          </span>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Bulk Change Status:</span>
            <div className="flex flex-wrap gap-1">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  onClick={() => handleBulkStatus(s)}
                  className="bg-white text-primary hover:bg-surface-container-low px-3 py-1 text-[11px] font-bold uppercase tracking-widest rounded transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-surface-container-low shopify-border p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-primary">
          <span>View:</span>
          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => setFilter("actionable")}
              className={
                "px-3 py-1 " +
                (filter === "actionable"
                  ? "bg-primary text-on-primary"
                  : "bg-white border border-outline-variant/40 hover:bg-surface-container")
              }
            >
              Orders ({actionableOrders.length})
            </button>
            <button
              onClick={() => setFilter("unpaid")}
              className={
                "px-3 py-1 " +
                (filter === "unpaid"
                  ? "bg-amber-700 text-white"
                  : "bg-white border border-outline-variant/40 hover:bg-surface-container")
              }
            >
              Unpaid attempts ({unpaidAttempts.length})
            </button>
            <button
              onClick={() => setFilter("all")}
              className={
                "px-3 py-1 " +
                (filter === "all"
                  ? "bg-primary text-on-primary"
                  : "bg-white border border-outline-variant/40 hover:bg-surface-container")
              }
            >
              All active
            </button>
            {STATUSES.map((s) => (
              <button
                key={s}
                onClick={() => setFilter(s)}
                className={
                  "px-3 py-1 " +
                  (filter === s
                    ? "bg-primary text-on-primary"
                    : "bg-white border border-outline-variant/40 hover:bg-surface-container")
                }
              >
                {s}
              </button>
            ))}
            <button
              onClick={() => setFilter("archived")}
              className={
                "px-3 py-1 " +
                (filter === "archived"
                  ? "bg-primary text-on-primary"
                  : "bg-white border border-outline-variant/40 hover:bg-surface-container")
              }
            >
              Archived ({archivedOrderIds.length})
            </button>
          </div>
        </div>
        <div className="text-xs text-on-surface-variant font-medium">
          Showing {filteredOrders.length} of {orders.length} records
        </div>
      </div>

      {filteredOrders.length === 0 ? (
        <div className="bg-white shopify-border p-12 text-center text-on-surface-variant">
          {orders.length === 0 ? "No orders yet." : "No records in this view."}
        </div>
      ) : (
        <>
          <div className="space-y-4 md:hidden">
            {filteredOrders.map((o) => {
              const isExpanded = expandedId === o.id;
              const isSelected = selectedIds.includes(o.id);
              const addr = o.shipping_address || {};
              const subtotal = Number(o.subtotal_paise) || 0;
              const adjustment = Number(o.total_paise) - (subtotal + Number(o.tax_paise || 0));
              const terminal = ["cancelled", "refunded"].includes(o.status);
              const afterDispatch = ["shipped", "delivered"].includes(o.status);
              const unpaid = isUnpaidPaymentAttempt(o);
              const archived = archivedSet.has(o.id);
              const canCancel = !archived && !terminal && !afterDispatch;
              const refundPending = o.cashfree_refund_status === "PENDING";
              const canRefund = Boolean(
                !archived &&
                o.cashfree_order_id &&
                o.cashfree_payment_id &&
                o.cashfree_refund_status !== "SUCCESS" &&
                o.status !== "refunded" &&
                !afterDispatch,
              );

              return (
                <div
                  key={o.id}
                  className={`bg-white shopify-border p-4 shadow-sm space-y-4 ${isSelected ? "ring-1 ring-primary" : ""}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <label className="flex items-start gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={unpaid || archived}
                        onChange={(e) =>
                          setSelectedIds(
                            e.target.checked
                              ? [...selectedIds, o.id]
                              : selectedIds.filter((id) => id !== o.id),
                          )
                        }
                        className="mt-1 disabled:cursor-not-allowed disabled:opacity-30"
                      />
                      <span className="min-w-0">
                        <span className="block break-words font-bold text-primary">
                          {o.order_number}
                        </span>
                        <span className="block text-[11px] text-on-surface-variant">
                          {new Date(o.created_at).toLocaleString()}
                        </span>
                      </span>
                    </label>
                    <span
                      className={`shrink-0 px-2 py-1 text-[10px] font-bold uppercase tracking-widest ${terminal ? "bg-rose-50 text-rose-800" : "bg-primary/10 text-primary"}`}
                    >
                      {unpaid ? "Payment not completed" : archived ? "Archived" : o.status}
                    </span>
                  </div>

                  <div className="rounded border border-outline-variant/40 bg-white p-3 text-xs">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                      Models ordered
                    </p>
                    {(o.order_items ?? []).length ? (
                      <div className="mt-1 space-y-1 font-bold text-primary">
                        {(o.order_items ?? []).map((item, index) => (
                          <p key={`${item.name}-${index}`}>{orderItemLabel(item)}</p>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-on-surface-variant">
                        Legacy order — item unavailable
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded bg-surface-container-low p-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                        Customer
                      </p>
                      <p className="break-all font-bold text-primary">{o.email}</p>
                      <p className="text-on-surface-variant">{o.phone || "No phone"}</p>
                    </div>
                    <div className="rounded bg-surface-container-low p-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                        Total
                      </p>
                      <p className="font-bold text-primary">{formatINR(o.total_paise)}</p>
                      <p className="text-on-surface-variant">
                        {unpaid
                          ? o.notes === "cod"
                            ? "COD advance unpaid"
                            : "Online payment incomplete"
                          : o.notes === "cod"
                            ? "COD order"
                            : "Prepaid order"}
                      </p>
                    </div>
                    <div className="rounded bg-blue-50 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-blue-900">
                        Shipment
                      </p>
                      <p className="font-bold text-blue-800">
                        {unpaid
                          ? "Not ready — unpaid"
                          : archived
                            ? "Archived"
                            : hasRealAwb(o)
                              ? trackingCode(o)
                              : o.tracking_url
                                ? "Test AWB"
                                : "Pending AWB"}
                      </p>
                    </div>
                    <div className="rounded bg-amber-50 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-amber-900">
                        COD Collect
                      </p>
                      <p className="font-bold text-amber-800">
                        {o.notes === "cod" ? formatINR(o.cod_collectable_paise) : "None"}
                      </p>
                    </div>
                  </div>

                  {!terminal && !unpaid && !archived && (
                    <select
                      value={o.status}
                      onChange={(e) => updateStatus(o.id, e.target.value)}
                      className="w-full border border-outline-variant/40 bg-white px-3 py-2 text-[11px] font-bold uppercase tracking-widest shadow-sm focus:border-primary"
                    >
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleOrderPanel(o)}
                      className="w-full border border-outline-variant/40 bg-white px-3 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-primary shadow-sm"
                    >
                      {isExpanded ? "Close order" : "View order"}
                    </button>
                    {!archived && (
                      <button
                        type="button"
                        onClick={() => setQuickAction({ kind: "edit", order: o })}
                        className="w-full rounded border border-primary/30 px-3 py-2 text-xs font-bold text-primary"
                      >
                        Edit order
                      </button>
                    )}
                    {canCancel && (
                      <button
                        type="button"
                        disabled={Boolean(orderAction)}
                        onClick={() => setQuickAction({ kind: "cancel", order: o })}
                        className="w-full border border-rose-300 bg-rose-50 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-rose-800 disabled:opacity-50"
                      >
                        {orderAction === `${o.id}:cancel-order` ? "Cancelling..." : "Cancel Order"}
                      </button>
                    )}
                    {canRefund && (
                      <button
                        type="button"
                        disabled={Boolean(orderAction) || refundPending}
                        onClick={() => refundOrder(o)}
                        className="w-full bg-emerald-700 px-3 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-white disabled:opacity-50"
                      >
                        {refundPending
                          ? "Refund Pending"
                          : orderAction === `${o.id}:refund`
                            ? "Refunding..."
                            : o.notes === "cod"
                              ? "Refund COD Advance"
                              : "Refund via Cashfree"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={Boolean(orderAction)}
                      onClick={() => setOrderArchived(o, !archived)}
                      className="w-full border border-outline-variant/50 bg-white px-3 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-primary disabled:opacity-50"
                    >
                      {orderAction === `${o.id}:${archived ? "unarchive" : "archive"}`
                        ? "Saving..."
                        : archived
                          ? "Restore Order"
                          : "Archive Order"}
                    </button>
                    {canPermanentlyDeleteOrder(o) && (
                      <button
                        type="button"
                        disabled={Boolean(orderAction)}
                        onClick={() => permanentlyDeleteOrder(o)}
                        className="w-full border border-rose-400 bg-white px-3 py-2 text-center text-[10px] font-bold uppercase tracking-widest text-rose-800 disabled:opacity-50"
                      >
                        {orderAction === `${o.id}:delete` ? "Deleting..." : "Delete Permanently"}
                      </button>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="space-y-4 border-t border-outline-variant/30 pt-4">
                      {unpaid && (
                        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900">
                          Payment was not completed. Courier booking and fulfilment controls are
                          locked.
                        </div>
                      )}
                      <GiftCardSummary address={o.shipping_address} />
                      <div className="rounded border border-outline-variant/40 bg-surface-container-lowest p-4 text-xs space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-bold text-primary">
                              {addr.first_name || "Customer"} {addr.last_name || ""}
                            </p>
                            <p className="text-on-surface-variant">{addr.line1}</p>
                            {addr.line2 && <p className="text-on-surface-variant">{addr.line2}</p>}
                            <p className="text-on-surface-variant">
                              {addr.city}, {addr.state} - {addr.pincode}
                            </p>
                          </div>
                          <button
                            onClick={() => printPackingSlip(o)}
                            className="shrink-0 bg-primary px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-on-primary"
                          >
                            Print
                          </button>
                        </div>
                        {addr.gstin && (
                          <p className="font-bold text-purple-700">GSTIN: {addr.gstin}</p>
                        )}
                      </div>

                      <div className="rounded border border-outline-variant/40 bg-white p-4 text-xs space-y-2">
                        <div className="flex justify-between text-on-surface-variant">
                          <span>Merchandise subtotal</span>
                          <span>{formatINR(subtotal)}</span>
                        </div>
                        {Number(o.tax_paise || 0) > 0 && (
                          <div className="flex justify-between text-on-surface-variant">
                            <span>Tax</span>
                            <span>{formatINR(o.tax_paise)}</span>
                          </div>
                        )}
                        {adjustment < 0 && (
                          <div className="flex justify-between font-medium text-emerald-700">
                            <span>Prepaid discount</span>
                            <span>-{formatINR(Math.abs(adjustment))}</span>
                          </div>
                        )}
                        {o.notes === "cod" && Number(o.advance_paid_paise) > 0 && (
                          <div className="flex justify-between font-medium text-emerald-700">
                            <span>COD advance paid</span>
                            <span>-{formatINR(o.advance_paid_paise)}</span>
                          </div>
                        )}
                        <div className="flex justify-between border-t-2 border-primary pt-2 text-sm font-black text-primary">
                          <span>{o.notes === "cod" ? "COD TO COLLECT" : "FINAL TOTAL"}</span>
                          <span>
                            {formatINR(o.notes === "cod" ? o.cod_collectable_paise : o.total_paise)}
                          </span>
                        </div>
                      </div>

                      <CodAdvanceReceipt order={o} onSaved={load} />
                      {awbWalletResults[o.id] && (
                        <WalletDebitSummary
                          result={awbWalletResults[o.id]}
                          courierName={o.shiprocket_courier_name}
                        />
                      )}

                      {!hasRealAwb(o) &&
                        !archived &&
                        !["pending", "cancelled", "refunded"].includes(o.status) && (
                          <div className="rounded border border-outline-variant/40 bg-white p-4 text-xs space-y-3">
                            <p className="font-bold uppercase tracking-widest text-primary">
                              Shiprocket Package Prep
                            </p>
                            <input
                              value={pkgWeight}
                              onChange={(event) => setPkgWeight(event.target.value)}
                              className="w-full border border-outline-variant/40 bg-surface-container-low p-2 font-medium"
                              placeholder="Weight kg"
                            />
                            <input
                              value={pkgDims}
                              onChange={(event) => setPkgDims(event.target.value)}
                              className="w-full border border-outline-variant/40 bg-surface-container-low p-2 font-medium"
                              placeholder="20x15x10"
                            />
                            <select
                              value={pickupLocation}
                              onChange={(event) => setPickupLocation(event.target.value)}
                              className="w-full border border-outline-variant/40 bg-surface-container-low p-2 font-medium"
                            >
                              {pickupLocations.map((location) => (
                                <option key={location.name} value={location.name}>
                                  {location.name} - {location.city} {location.pincode}
                                </option>
                              ))}
                              {!pickupLocations.length && (
                                <option value={pickupLocation}>{pickupLocation}</option>
                              )}
                            </select>
                            <button
                              disabled={loadingCouriers}
                              onClick={() => loadCourierOptions(o.id)}
                              className="w-full border border-blue-200 bg-blue-50 py-2 text-[10px] font-bold uppercase tracking-widest text-blue-800 disabled:opacity-50"
                            >
                              {loadingCouriers ? "Loading Couriers..." : "Refresh Courier Rates"}
                            </button>

                            {courierQuote && (
                              <div className="grid grid-cols-2 gap-2 rounded bg-surface-container-low p-2 text-[10px]">
                                <span>
                                  <strong>Payment:</strong> {courierQuote.paymentMode}
                                </span>
                                <span>
                                  <strong>Value:</strong> ₹{courierQuote.shipmentValue.toFixed(2)}
                                </span>
                                <span className="col-span-2">
                                  <strong>Route:</strong> {courierQuote.pickupPincode} to{" "}
                                  {courierQuote.deliveryPincode}
                                </span>
                              </div>
                            )}

                            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                              {visibleCourierOptions.map((courier) => (
                                <button
                                  type="button"
                                  key={courier.id}
                                  onClick={() => setSelectedCourierId(courier.id)}
                                  className={`w-full rounded border p-3 text-left ${selectedCourierId === courier.id ? "border-blue-600 bg-blue-50" : "border-outline-variant/40 bg-white"}`}
                                >
                                  <div className="flex justify-between gap-3">
                                    <span className="font-bold text-primary">{courier.name}</span>
                                    <span className="text-right font-bold text-blue-700">
                                      ₹{courier.estimatedWalletDebit.toFixed(2)}
                                      <small className="block text-[8px] font-medium text-on-surface-variant">
                                        Estimated wallet debit
                                      </small>
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[10px] text-on-surface-variant">
                                    {courier.mode} ·{" "}
                                    {courier.codAvailable ? "COD available" : "Prepaid only"} · ETA{" "}
                                    {courier.etd || `${courier.estimatedDays || "?"} days`}
                                  </p>
                                  <div className="mt-2 grid grid-cols-2 gap-1 border-t border-outline-variant/30 pt-2 text-[9px] text-on-surface-variant">
                                    <span>Base rate ₹{courier.rate.toFixed(2)}</span>
                                    <span>Freight* ₹{courier.freightCharge.toFixed(2)}</span>
                                    <span>COD fee* ₹{courier.codCharge.toFixed(2)}</span>
                                    <span>Coverage ₹{courier.coverageCharge.toFixed(2)}</span>
                                    <span>Other ₹{courier.otherCharges.toFixed(2)}</span>
                                    <span>Weight {courier.chargeWeightKg} kg</span>
                                    <span>RTO ₹{courier.rtoCharge.toFixed(2)}</span>
                                    <span className="col-span-2">*Included in the base rate</span>
                                  </div>
                                </button>
                              ))}
                            </div>

                            <button
                              disabled={simulatingId === o.id || !selectedCourierId}
                              onClick={() => generateAWB(o.id)}
                              className="w-full bg-blue-600 py-2.5 text-[11px] font-bold uppercase tracking-widest text-white disabled:opacity-50"
                            >
                              {o.tracking_url
                                ? "Replace Test AWB With Selected Courier"
                                : "Generate AWB With Selected Courier"}
                            </button>
                          </div>
                        )}

                      <div className="rounded border border-outline-variant/40 bg-white p-4 text-xs space-y-3">
                        <p className="font-bold uppercase tracking-widest text-primary">
                          Seller Operational Notes
                        </p>
                        <textarea
                          value={sellerNotes[o.id] || ""}
                          onChange={(e) =>
                            setSellerNotes({ ...sellerNotes, [o.id]: e.target.value })
                          }
                          rows={4}
                          className="w-full resize-none border border-outline-variant/40 bg-surface-container-low p-3 font-medium"
                          placeholder="Internal notes for this order..."
                        />
                        <button
                          onClick={() => saveSellerNote(o.id)}
                          className="w-full bg-surface-container-high py-2.5 text-[11px] font-bold uppercase tracking-widest text-primary"
                        >
                          Save Internal Notes
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="hidden bg-white shopify-border overflow-x-auto shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="bg-surface-container-low border-b border-outline-variant/40">
                <tr className="text-left text-[10px] uppercase tracking-widest text-on-surface-variant">
                  <th className="p-4 w-12 text-center">
                    <input
                      type="checkbox"
                      checked={
                        selectableOrders.length > 0 &&
                        selectedIds.length === selectableOrders.length
                      }
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? selectableOrders.map((o) => o.id) : [])
                      }
                      className="cursor-pointer"
                    />
                  </th>
                  <th className="p-4">Models Ordered</th>
                  <th className="p-4">Order Info</th>
                  <th className="p-4">Customer & Phone</th>
                  <th className="p-4">Payment Tracking</th>
                  <th className="p-4">Shipment Tracking</th>
                  <th className="p-4">Status</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {filteredOrders.map((o) => {
                  const isExpanded = expandedId === o.id;
                  const isSelected = selectedIds.includes(o.id);
                  const addr = o.shipping_address || {};
                  const subtotal = Number(o.subtotal_paise) || 0;
                  const adjustment = Number(o.total_paise) - (subtotal + Number(o.tax_paise || 0));
                  const terminal = ["cancelled", "refunded"].includes(o.status);
                  const afterDispatch = ["shipped", "delivered"].includes(o.status);
                  const unpaid = isUnpaidPaymentAttempt(o);
                  const archived = archivedSet.has(o.id);
                  const canCancel = !archived && !terminal && !afterDispatch;
                  const refundPending = o.cashfree_refund_status === "PENDING";
                  const canRefund = Boolean(
                    !archived &&
                    o.cashfree_order_id &&
                    o.cashfree_payment_id &&
                    o.cashfree_refund_status !== "SUCCESS" &&
                    o.status !== "refunded" &&
                    !afterDispatch,
                  );

                  return (
                    <React.Fragment key={o.id}>
                      <tr
                        className={`hover:bg-surface-container-lowest transition-colors ${isSelected ? "bg-primary/5" : ""}`}
                      >
                        <td className="p-4 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={unpaid || archived}
                            onChange={(e) =>
                              setSelectedIds(
                                e.target.checked
                                  ? [...selectedIds, o.id]
                                  : selectedIds.filter((id) => id !== o.id),
                              )
                            }
                            className="cursor-pointer disabled:cursor-not-allowed disabled:opacity-30"
                          />
                        </td>
                        <td className="max-w-[240px] p-4 align-top">
                          {(o.order_items ?? []).length ? (
                            <div className="space-y-1">
                              {(o.order_items ?? []).slice(0, 2).map((item, index) => (
                                <p
                                  key={`${item.name}-${index}`}
                                  className="font-bold leading-snug text-primary"
                                >
                                  {orderItemLabel(item)}
                                </p>
                              ))}
                              {(o.order_items?.length ?? 0) > 2 && (
                                <p className="text-[10px] font-bold text-on-surface-variant">
                                  +{(o.order_items?.length ?? 0) - 2} more item(s)
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-on-surface-variant">
                              Item unavailable
                            </span>
                          )}
                        </td>
                        <td className="p-4 cursor-pointer" onClick={() => toggleOrderPanel(o)}>
                          <div className="flex items-center gap-2">
                            <span className="material-symbols-outlined text-base text-on-surface-variant">
                              {isExpanded ? "expand_less" : "expand_more"}
                            </span>
                            <div>
                              <p className="font-bold text-primary hover:underline">
                                {o.order_number}
                              </p>
                              <p className="text-[11px] text-on-surface-variant">
                                {new Date(o.created_at).toLocaleString()}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="p-4 cursor-pointer" onClick={() => toggleOrderPanel(o)}>
                          <p className="font-medium text-primary">{o.email}</p>
                          <p className="text-xs text-on-surface-variant">
                            {o.phone || "No phone provided"}
                          </p>
                          {addr.gstin && (
                            <span className="bg-purple-100 text-purple-800 text-[10px] font-bold px-1.5 py-0.5 rounded">
                              GSTIN: {addr.gstin}
                            </span>
                          )}
                        </td>
                        <td className="p-4">
                          <p className="font-bold text-primary">{formatINR(o.total_paise)}</p>
                          {hasVerifiedOrderPayment(o) ? (
                            <p className="text-[10px] font-mono text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded inline-block mt-0.5">
                              {o.cashfree_payment_id ||
                                o.razorpay_payment_id ||
                                "Manual advance recorded"}
                            </p>
                          ) : outstandingCodAdvance(o) > 0 ? (
                            <p className="text-[10px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded inline-block mt-0.5">
                              Advance to arrange: {formatINR(outstandingCodAdvance(o))}
                            </p>
                          ) : o.notes === "cod" ? (
                            <p className="text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded inline-block mt-0.5">
                              Pay on delivery
                            </p>
                          ) : (
                            <p className="text-[10px] font-bold text-on-surface-variant bg-surface-container px-1.5 py-0.5 rounded inline-block mt-0.5">
                              Awaiting Online Payment
                            </p>
                          )}
                          {o.notes === "cod" && Number(o.advance_paid_paise) > 0 && (
                            <div className="mt-1 space-y-0.5 text-[10px] font-bold">
                              <p className="text-emerald-700">
                                Advance paid: {formatINR(o.advance_paid_paise)}
                              </p>
                              <p className="text-blue-800">
                                Shiprocket COD: {formatINR(o.cod_collectable_paise)}
                              </p>
                            </div>
                          )}
                          {o.cashfree_refund_status && (
                            <p
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded inline-block mt-1 ml-1 ${o.cashfree_refund_status === "SUCCESS" ? "bg-emerald-100 text-emerald-800" : o.cashfree_refund_status === "PENDING" ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800"}`}
                            >
                              Refund {o.cashfree_refund_status}
                            </p>
                          )}
                        </td>
                        <td className="p-4">
                          {unpaid ? (
                            <span className="inline-block rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                              Not ready — payment incomplete
                            </span>
                          ) : archived ? (
                            <span className="inline-block rounded bg-surface-container px-2 py-0.5 text-xs font-medium text-on-surface-variant">
                              Archived
                            </span>
                          ) : hasRealAwb(o) ? (
                            <div className="space-y-1">
                              <span className="text-xs font-mono font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded block w-max">
                                {trackingCode(o)}
                              </span>
                              <a
                                href={o.tracking_url ?? undefined}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] text-primary underline hover:text-primary/80 block"
                              >
                                Open Live Tracking ↗
                              </a>
                            </div>
                          ) : o.tracking_url ? (
                            <span className="text-xs text-rose-700 bg-rose-50 px-2 py-0.5 rounded inline-block font-medium">
                              Legacy test AWB — replace it
                            </span>
                          ) : (
                            <span className="text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded inline-block font-medium">
                              Pending AWB Assignment
                            </span>
                          )}
                        </td>
                        <td className="p-4">
                          {unpaid ? (
                            <span className="inline-block bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-widest text-amber-800">
                              Payment not completed
                            </span>
                          ) : archived ? (
                            <span className="inline-block bg-surface-container px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-widest text-on-surface-variant">
                              Archived
                            </span>
                          ) : terminal ? (
                            <span
                              className={`inline-block px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-widest ${o.status === "refunded" ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}
                            >
                              {o.status}
                            </span>
                          ) : (
                            <select
                              value={o.status}
                              onChange={(e) => updateStatus(o.id, e.target.value)}
                              className="border border-outline-variant/40 bg-white px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-widest shadow-sm focus:border-primary"
                            >
                              {STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>
                        <td className="p-4 text-right space-y-1.5">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleOrderPanel(o)}
                            className="border border-outline-variant/40 bg-white text-primary px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest block w-full text-center hover:bg-surface-container-lowest transition-colors shadow-sm"
                          >
                            {isExpanded ? "Close order" : "View order"}
                          </button>
                          {!archived && (
                            <button
                              type="button"
                              onClick={() => setQuickAction({ kind: "edit", order: o })}
                              className="block w-full rounded border border-primary/30 px-3 py-1.5 text-xs font-bold text-primary"
                            >
                              Edit order
                            </button>
                          )}
                          {canCancel && (
                            <button
                              type="button"
                              disabled={Boolean(orderAction)}
                              onClick={() => setQuickAction({ kind: "cancel", order: o })}
                              className="border border-rose-300 bg-rose-50 text-rose-800 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest block w-full text-center hover:bg-rose-100 disabled:opacity-50"
                            >
                              {orderAction === `${o.id}:cancel-order`
                                ? "Cancelling…"
                                : "Cancel Order"}
                            </button>
                          )}
                          {canRefund && (
                            <button
                              type="button"
                              disabled={Boolean(orderAction) || refundPending}
                              onClick={() => refundOrder(o)}
                              className="bg-emerald-700 text-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest block w-full text-center hover:bg-emerald-800 disabled:opacity-50"
                            >
                              {refundPending
                                ? "Refund Pending"
                                : orderAction === `${o.id}:refund`
                                  ? "Refunding…"
                                  : o.notes === "cod"
                                    ? "Refund COD Advance"
                                    : "Refund via Cashfree"}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(orderAction)}
                            onClick={() => setOrderArchived(o, !archived)}
                            className="block w-full border border-outline-variant/50 bg-white px-3 py-1.5 text-center text-[10px] font-bold uppercase tracking-widest text-primary hover:bg-surface-container-low disabled:opacity-50"
                          >
                            {orderAction === `${o.id}:${archived ? "unarchive" : "archive"}`
                              ? "Saving…"
                              : archived
                                ? "Restore Order"
                                : "Archive Order"}
                          </button>
                          {canPermanentlyDeleteOrder(o) && (
                            <button
                              type="button"
                              disabled={Boolean(orderAction)}
                              onClick={() => permanentlyDeleteOrder(o)}
                              className="block w-full border border-rose-400 bg-white px-3 py-1.5 text-center text-[10px] font-bold uppercase tracking-widest text-rose-800 hover:bg-rose-50 disabled:opacity-50"
                            >
                              {orderAction === `${o.id}:delete`
                                ? "Deleting…"
                                : "Delete Permanently"}
                            </button>
                          )}
                          {!hasRealAwb(o) &&
                            !archived &&
                            !["pending", "cancelled", "refunded"].includes(o.status) && (
                              <button
                                disabled={loadingCouriers}
                                onClick={() => {
                                  setExpandedId(o.id);
                                  void loadCourierOptions(o.id);
                                }}
                                className="bg-blue-600 text-white px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest block w-full text-center hover:bg-blue-700 transition-colors shadow-sm disabled:opacity-50"
                              >
                                {loadingCouriers && expandedId === o.id
                                  ? "Loading couriers…"
                                  : "+ Choose Courier & AWB"}
                              </button>
                            )}
                        </td>
                      </tr>

                      {/* Expanded OMS Details Panel */}
                      {isExpanded && (
                        <tr className="bg-surface-container-lowest border-b border-outline-variant/40">
                          <td colSpan={8} className="p-6 md:p-8">
                            {unpaid && (
                              <div className="mb-6 rounded border border-amber-300 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                                Payment was not completed. This record is a checkout attempt, so
                                status changes and Shiprocket fulfilment are locked.
                              </div>
                            )}
                            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                              <div className="lg:col-span-3">
                                <GiftCardSummary address={o.shipping_address} />
                              </div>
                              {/* Shipping Address & Details */}
                              <div className="bg-white p-6 border border-outline-variant/40 rounded shadow-sm space-y-4">
                                <div className="flex items-center justify-between border-b border-outline-variant/30 pb-2">
                                  <h4 className="font-bold text-sm text-primary uppercase tracking-tight flex items-center gap-2">
                                    <span className="material-symbols-outlined text-base text-primary">
                                      local_shipping
                                    </span>
                                    Customer Shipping Address
                                  </h4>
                                  <button
                                    onClick={() => printPackingSlip(o)}
                                    className="bg-primary text-on-primary px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest rounded shadow-sm hover:opacity-90 flex items-center gap-1"
                                  >
                                    <span className="material-symbols-outlined text-xs">print</span>
                                    Print Bill
                                  </button>
                                </div>
                                <div className="text-xs text-on-surface-variant space-y-1.5 leading-relaxed font-medium">
                                  <p className="font-bold text-primary text-sm">
                                    {addr.first_name || "Customer"} {addr.last_name || ""}
                                  </p>
                                  <p>{addr.line1 || "No address line 1 provided"}</p>
                                  {addr.line2 && <p>{addr.line2}</p>}
                                  <p>
                                    {addr.city || "City"}, {addr.state || "State"} -{" "}
                                    <span className="font-bold text-primary">
                                      {addr.pincode || "PIN"}
                                    </span>
                                  </p>
                                  <p className="pt-2 border-t border-outline-variant/20">
                                    <strong>Phone:</strong> {o.phone || "N/A"}
                                  </p>
                                  <p>
                                    <strong>Email:</strong> {o.email}
                                  </p>
                                  {addr.gstin && (
                                    <p className="text-purple-700 font-bold">
                                      <strong>Business GSTIN:</strong> {addr.gstin}
                                    </p>
                                  )}
                                </div>
                                <div className="border-t border-outline-variant/30 pt-4 space-y-2 text-xs">
                                  <div className="flex justify-between text-on-surface-variant">
                                    <span>Merchandise subtotal</span>
                                    <span>{formatINR(subtotal)}</span>
                                  </div>
                                  {Number(o.tax_paise || 0) > 0 && (
                                    <div className="flex justify-between text-on-surface-variant">
                                      <span>Tax</span>
                                      <span>{formatINR(o.tax_paise)}</span>
                                    </div>
                                  )}
                                  {adjustment < 0 && (
                                    <div className="flex justify-between font-medium text-emerald-700">
                                      <span>Prepaid discount</span>
                                      <span>-{formatINR(Math.abs(adjustment))}</span>
                                    </div>
                                  )}
                                  {o.notes === "cod" && Number(o.advance_paid_paise) > 0 && (
                                    <div className="flex justify-between font-medium text-emerald-700">
                                      <span>COD advance paid</span>
                                      <span>-{formatINR(o.advance_paid_paise)}</span>
                                    </div>
                                  )}
                                  <div className="flex justify-between border-t-2 border-primary pt-2 text-sm font-black text-primary">
                                    <span>
                                      {o.notes === "cod"
                                        ? "SHIPROCKET COD TO COLLECT"
                                        : "FINAL PAYABLE TOTAL"}
                                    </span>
                                    <span>
                                      {formatINR(
                                        o.notes === "cod" ? o.cod_collectable_paise : o.total_paise,
                                      )}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* Shiprocket AWB Preparation */}
                              <div
                                className={`bg-white p-6 border border-outline-variant/40 rounded shadow-sm space-y-4 ${unpaid || archived ? "pointer-events-none opacity-40" : ""}`}
                                aria-disabled={unpaid || archived}
                              >
                                <h4 className="font-bold text-sm text-primary uppercase tracking-tight border-b border-outline-variant/30 pb-2 flex items-center gap-2">
                                  <span className="material-symbols-outlined text-base text-blue-600">
                                    inventory_2
                                  </span>
                                  Shiprocket Package Prep
                                </h4>
                                <CodAdvanceReceipt order={o} onSaved={load} />
                                {awbWalletResults[o.id] && (
                                  <WalletDebitSummary
                                    result={awbWalletResults[o.id]}
                                    courierName={o.shiprocket_courier_name}
                                  />
                                )}
                                <div className="space-y-3 text-xs">
                                  <div>
                                    <label className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant block mb-1">
                                      Package Weight (KG)
                                    </label>
                                    <input
                                      type="text"
                                      value={pkgWeight}
                                      onChange={(e) => {
                                        setPkgWeight(e.target.value);
                                        setCourierOptions([]);
                                        setCourierQuote(null);
                                        setSelectedCourierId(null);
                                      }}
                                      className="w-full bg-surface-container-low border border-outline-variant/40 p-2 font-medium focus:outline-none focus:border-primary"
                                      placeholder="e.g. 0.5"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant block mb-1">
                                      Dimensions L×W×H (CM)
                                    </label>
                                    <input
                                      type="text"
                                      value={pkgDims}
                                      onChange={(e) => {
                                        setPkgDims(e.target.value);
                                        setCourierOptions([]);
                                        setCourierQuote(null);
                                        setSelectedCourierId(null);
                                      }}
                                      className="w-full bg-surface-container-low border border-outline-variant/40 p-2 font-medium focus:outline-none focus:border-primary"
                                      placeholder="e.g. 20x15x10"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant block mb-1">
                                      Pickup Location
                                    </label>
                                    <select
                                      value={pickupLocation}
                                      onChange={(event) => {
                                        setPickupLocation(event.target.value);
                                        setCourierOptions([]);
                                        setCourierQuote(null);
                                        setSelectedCourierId(null);
                                      }}
                                      className="w-full bg-surface-container-low border border-outline-variant/40 p-2 font-medium focus:outline-none focus:border-primary"
                                    >
                                      {pickupLocations.length ? (
                                        pickupLocations.map((location) => (
                                          <option key={location.name} value={location.name}>
                                            {location.name} — {location.city}, {location.state}{" "}
                                            {location.pincode}
                                          </option>
                                        ))
                                      ) : (
                                        <option value="Primary">Primary</option>
                                      )}
                                    </select>
                                  </div>
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between gap-3">
                                      <label className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                                        Live Shiprocket Courier Quotes
                                      </label>
                                      <button
                                        type="button"
                                        disabled={loadingCouriers}
                                        onClick={() => loadCourierOptions(o.id)}
                                        className="text-[10px] font-bold text-blue-700 hover:underline disabled:opacity-50"
                                      >
                                        {loadingCouriers ? "Checking…" : "Refresh rates"}
                                      </button>
                                    </div>

                                    {courierQuote && (
                                      <div className="rounded border border-outline-variant/40 bg-surface-container-lowest p-2 text-[10px] grid grid-cols-2 gap-2">
                                        <span>
                                          <strong>Payment:</strong>{" "}
                                          <b
                                            className={
                                              courierQuote.paymentMode === "COD"
                                                ? "text-amber-700"
                                                : "text-emerald-700"
                                            }
                                          >
                                            {courierQuote.paymentMode}
                                          </b>
                                        </span>
                                        <span>
                                          <strong>
                                            {courierQuote.paymentMode === "COD"
                                              ? "COD collection"
                                              : "Shipment value"}
                                            :
                                          </strong>{" "}
                                          ₹{courierQuote.shipmentValue.toFixed(2)}
                                        </span>
                                        <span>
                                          <strong>Route:</strong> {courierQuote.pickupPincode} →{" "}
                                          {courierQuote.deliveryPincode}
                                        </span>
                                        <span>
                                          <strong>Available:</strong> {courierOptions.length}{" "}
                                          courier
                                          {courierOptions.length === 1 ? "" : "s"}
                                        </span>
                                        <span className="col-span-2 text-on-surface-variant">
                                          Shiprocket account network:{" "}
                                          {courierQuote.accountCourierCount} couriers ·{" "}
                                          {courierQuote.serviceablePincodeCount.toLocaleString(
                                            "en-IN",
                                          )}{" "}
                                          delivery PIN codes. Only couriers eligible for this exact
                                          route, payment mode, weight and dimensions can be
                                          selected.
                                        </span>
                                      </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-2">
                                      <select
                                        value={courierSort}
                                        onChange={(event) =>
                                          setCourierSort(event.target.value as typeof courierSort)
                                        }
                                        className="bg-surface-container-low border border-outline-variant/40 p-2 font-medium"
                                      >
                                        <option value="recommended">Recommended first</option>
                                        <option value="cheapest">Cheapest first</option>
                                        <option value="fastest">Fastest first</option>
                                        <option value="rating">Highest rating</option>
                                      </select>
                                      <select
                                        value={courierMode}
                                        onChange={(event) =>
                                          setCourierMode(event.target.value as typeof courierMode)
                                        }
                                        className="bg-surface-container-low border border-outline-variant/40 p-2 font-medium"
                                      >
                                        <option value="all">Air + Surface</option>
                                        <option value="Air">Air only</option>
                                        <option value="Surface">Surface only</option>
                                      </select>
                                    </div>

                                    <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
                                      {loadingCouriers ? (
                                        <div className="p-4 text-center bg-blue-50 text-blue-800">
                                          Checking live rates, COD and pickup availability…
                                        </div>
                                      ) : visibleCourierOptions.length ? (
                                        visibleCourierOptions.map((courier) => (
                                          <button
                                            type="button"
                                            key={courier.id}
                                            onClick={() => setSelectedCourierId(courier.id)}
                                            className={`w-full text-left rounded border p-3 transition-colors ${selectedCourierId === courier.id ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-outline-variant/40 bg-white hover:border-blue-300"}`}
                                          >
                                            <div className="flex items-start justify-between gap-3">
                                              <div>
                                                <div className="font-bold text-primary flex flex-wrap items-center gap-1">
                                                  <span
                                                    className={`inline-block w-3 h-3 rounded-full border ${selectedCourierId === courier.id ? "bg-blue-600 border-blue-600" : "border-outline"}`}
                                                  ></span>
                                                  {courier.name}
                                                  {courier.recommended && (
                                                    <span className="bg-violet-100 text-violet-800 px-1.5 py-0.5 rounded text-[9px]">
                                                      Recommended
                                                    </span>
                                                  )}
                                                </div>
                                                <div className="mt-1 flex flex-wrap gap-1 text-[9px]">
                                                  <span className="bg-surface-container px-1.5 py-0.5 rounded">
                                                    {courier.mode}
                                                  </span>
                                                  <span
                                                    className={
                                                      courier.codAvailable
                                                        ? "bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded"
                                                        : "bg-surface-container px-1.5 py-0.5 rounded"
                                                    }
                                                  >
                                                    {courier.codAvailable
                                                      ? "COD available"
                                                      : "Prepaid only"}
                                                  </span>
                                                  {courier.realtimeTracking && (
                                                    <span className="bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded">
                                                      {courier.realtimeTracking} tracking
                                                    </span>
                                                  )}
                                                </div>
                                              </div>
                                              <div className="text-right shrink-0">
                                                <div className="text-base font-bold text-blue-700">
                                                  ₹{courier.estimatedWalletDebit.toFixed(2)}
                                                </div>
                                                <div className="text-[9px] text-on-surface-variant">
                                                  Estimated wallet debit
                                                </div>
                                              </div>
                                            </div>
                                            <div className="mt-3 grid grid-cols-4 gap-2 border-t border-outline-variant/30 pt-2 text-[9px]">
                                              <span>
                                                <strong>Base rate</strong>
                                                <br />₹{courier.rate.toFixed(2)}
                                              </span>
                                              <span>
                                                <strong>Freight</strong>
                                                <br />₹{courier.freightCharge.toFixed(2)}*
                                              </span>
                                              <span>
                                                <strong>COD fee</strong>
                                                <br />₹{courier.codCharge.toFixed(2)}*
                                              </span>
                                              <span>
                                                <strong>Coverage</strong>
                                                <br />₹{courier.coverageCharge.toFixed(2)}
                                              </span>
                                              <span>
                                                <strong>Other</strong>
                                                <br />₹{courier.otherCharges.toFixed(2)}
                                              </span>
                                              <span>
                                                <strong>RTO</strong>
                                                <br />₹{courier.rtoCharge.toFixed(2)}
                                              </span>
                                              <span>
                                                <strong>Weight</strong>
                                                <br />
                                                {courier.chargeWeightKg} kg
                                              </span>
                                              <span>
                                                <strong>ETA</strong>
                                                <br />
                                                {courier.etd ||
                                                  `${courier.estimatedDays || "?"} days`}
                                              </span>
                                              <span>
                                                <strong>Rating</strong>
                                                <br />
                                                {courier.rating?.toFixed(1) ?? "N/A"}
                                              </span>
                                              <span>
                                                <strong>POD</strong>
                                                <br />
                                                {courier.podAvailable || "N/A"}
                                              </span>
                                              <span>
                                                <strong>Pickup</strong>
                                                <br />
                                                {courier.pickupAvailableToday
                                                  ? "Today"
                                                  : courier.nextPickupDate || "Next slot"}
                                              </span>
                                            </div>
                                            <p className="mt-2 text-[9px] text-on-surface-variant">
                                              *Freight and COD are breakdown fields already included
                                              in the base rate. Final debit can change when
                                              Shiprocket applies account pricing or final weight.
                                            </p>
                                            <div className="mt-2 text-[9px] text-on-surface-variant">
                                              Delivery{" "}
                                              {courier.deliveryPerformance?.toFixed(1) ?? "N/A"}/5 ·
                                              Tracking{" "}
                                              {courier.trackingPerformance?.toFixed(1) ?? "N/A"}/5 ·
                                              Pickup{" "}
                                              {courier.pickupPerformance?.toFixed(1) ?? "N/A"}
                                              /5
                                              {courier.callBeforeDelivery
                                                ? ` · Call before delivery: ${courier.callBeforeDelivery}`
                                                : ""}
                                            </div>
                                          </button>
                                        ))
                                      ) : (
                                        <div className="p-3 text-center bg-amber-50 text-amber-800">
                                          {courierOptions.length
                                            ? `No ${courierMode} couriers in this live quote. Change the filter.`
                                            : "No courier quote loaded. Refresh rates after checking package details."}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  {hasRealAwb(o) ? (
                                    <div className="space-y-2 border-t border-outline-variant/30 pt-3">
                                      <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-700">
                                        Live AWB Operations
                                      </p>
                                      <div className="grid grid-cols-2 gap-2">
                                        {(
                                          ["label", "invoice", "manifest", "label-invoice"] as const
                                        ).map((type) => (
                                          <button
                                            type="button"
                                            key={type}
                                            disabled={Boolean(shiprocketAction)}
                                            onClick={() => openShiprocketDocument(o.id, type)}
                                            className="border border-outline-variant/40 bg-white hover:bg-blue-50 py-2 text-[9px] font-bold uppercase tracking-wider disabled:opacity-50"
                                          >
                                            {shiprocketAction === `${o.id}:${type}`
                                              ? "Generating…"
                                              : type.replace("-", " + ")}
                                          </button>
                                        ))}
                                        <button
                                          type="button"
                                          disabled={Boolean(shiprocketAction)}
                                          onClick={() => retryPickup(o.id)}
                                          className="border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 py-2 text-[9px] font-bold uppercase tracking-wider disabled:opacity-50"
                                        >
                                          {shiprocketAction === `${o.id}:pickup`
                                            ? "Requesting…"
                                            : "Schedule / Retry Pickup"}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={Boolean(shiprocketAction)}
                                          onClick={() => cancelShipment(o.id)}
                                          className="border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 py-2 text-[9px] font-bold uppercase tracking-wider disabled:opacity-50"
                                        >
                                          {shiprocketAction === `${o.id}:cancel`
                                            ? "Cancelling…"
                                            : "Cancel Before Pickup"}
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <button
                                      disabled={simulatingId === o.id || !selectedCourierId}
                                      onClick={() => generateAWB(o.id)}
                                      className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2.5 font-bold text-[11px] uppercase tracking-widest rounded shadow-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                                    >
                                      <span className="material-symbols-outlined text-sm">
                                        send
                                      </span>
                                      {o.tracking_url
                                        ? "Replace Test AWB with Selected Courier"
                                        : "Generate AWB with Selected Courier"}
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Internal Seller Notes */}
                              <div className="bg-white p-6 border border-outline-variant/40 rounded shadow-sm space-y-4">
                                <h4 className="font-bold text-sm text-primary uppercase tracking-tight border-b border-outline-variant/30 pb-2 flex items-center gap-2">
                                  <span className="material-symbols-outlined text-base text-amber-600">
                                    note_alt
                                  </span>
                                  Seller Operational Notes
                                </h4>
                                <div className="space-y-3 text-xs">
                                  <p className="text-[11px] text-on-surface-variant">
                                    Add internal reminders about customer requests, packaging
                                    preferences, or verification calls.
                                  </p>
                                  <textarea
                                    value={sellerNotes[o.id] || ""}
                                    onChange={(e) =>
                                      setSellerNotes({ ...sellerNotes, [o.id]: e.target.value })
                                    }
                                    rows={4}
                                    className="w-full bg-surface-container-low border border-outline-variant/40 p-3 font-medium focus:outline-none focus:border-primary resize-none"
                                    placeholder="e.g. Customer called to confirm express delivery before Friday..."
                                  />
                                  <button
                                    onClick={() => saveSellerNote(o.id)}
                                    className="w-full bg-surface-container-high hover:bg-primary hover:text-on-primary text-primary border border-outline-variant/40 py-2.5 font-bold text-[11px] uppercase tracking-widest rounded shadow-sm transition-all flex items-center justify-center gap-1.5"
                                  >
                                    <span className="material-symbols-outlined text-sm">save</span>
                                    Save Internal Notes
                                  </button>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function WalletDebitSummary({
  result,
  courierName,
}: {
  result: AwbWalletResult;
  courierName?: string | null;
}) {
  const breakdown = result.actualChargeBreakdown;
  return (
    <div className="rounded border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Actual wallet debit</strong>
          {courierName ? ` · ${courierName}` : ""}
        </span>
        <strong className="text-sm">
          {result.actualWalletDebit === null
            ? "Pending from Shiprocket"
            : `₹${result.actualWalletDebit.toFixed(2)}`}
        </strong>
      </div>
      <p className="mt-1 text-[10px]">
        Booking estimate:{" "}
        {result.estimatedWalletDebit === null
          ? "Unavailable"
          : `₹${result.estimatedWalletDebit.toFixed(2)}`}
        {result.actualChargeSource ? ` · Source: ${result.actualChargeSource}` : ""}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-1 border-t border-blue-200 pt-2 text-[9px] sm:grid-cols-5">
        <span>Applied weight ₹{breakdown.appliedWeightAmount.toFixed(2)}</span>
        <span>Freight ₹{breakdown.freightCharge.toFixed(2)}</span>
        <span>COD ₹{breakdown.codCharge.toFixed(2)}</span>
        <span>Coverage ₹{breakdown.coverageCharge.toFixed(2)}</span>
        <span>Other ₹{breakdown.otherCharges.toFixed(2)}</span>
      </div>
      <p className="mt-2 text-[9px] text-blue-800">
        Internal fulfilment expense only. Customer shipping remains free and this amount is not
        added to the order total or COD collection.
      </p>
    </div>
  );
}
