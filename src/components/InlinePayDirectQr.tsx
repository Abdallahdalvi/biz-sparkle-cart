import { useEffect, useState, useMemo } from "react";
import qrcode from "qrcode-generator";
import { useServerFn } from "@tanstack/react-start";
import { getInlinePayment } from "@/lib/paydirect-inline.functions";
import type { InlineCheckout, InlineStatus } from "@/lib/paydirect-inline";
import { supabase } from "@/integrations/supabase/client";
import { orderReceiptStorageKey } from "@/lib/order-receipt-client";
import { formatINR } from "@/lib/format";
import { whatsappChatUrl } from "@/lib/social-links";

function PaymentQr({ uri }: { uri: string }) {
  const src = useMemo(() => {
    const code = qrcode(0, "M");
    code.addData(uri);
    code.make();
    return code.createDataURL(6, 24);
  }, [uri]);
  return (
    <img
      src={src}
      alt="Scan to pay with UPI"
      className="mx-auto h-auto w-64 max-w-full rounded border border-slate-200 bg-white p-2"
    />
  );
}

export function InlinePayDirectQr({
  checkout,
  kind,
}: {
  checkout: InlineCheckout;
  kind: "cod" | "prepaid";
}) {
  const read = useServerFn(getInlinePayment);
  const [status, setStatus] = useState<InlineStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const { data } = await supabase.auth.getSession();
        const next = await read({
          data: {
            orderId: checkout.orderId,
            checkoutToken: checkout.token,
            kind,
            authToken: data.session?.access_token,
            receiptToken:
              sessionStorage.getItem(orderReceiptStorageKey(checkout.orderId)) || undefined,
          },
        });
        if (active) {
          setStatus(next);
          setError("");
        }
      } catch {
        if (active)
          setError(
            "Unable to check payment status. Please wait; do not pay again if you already paid.",
          );
      } finally {
        if (active) timer = setTimeout(poll, 3000);
      }
    }
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [checkout.orderId, checkout.token, kind, read]);
  const received =
    status &&
    ["candidate_received", "alert_matched", "bank_verified", "store_recorded"].includes(
      status.state,
    );
  return (
    <div className="space-y-3 text-center" aria-live="polite">
      <p className="text-sm font-bold">{kind === "cod" ? "COD advance" : "Order total"}</p>
      <p className="text-3xl font-black text-primary">
        {formatINR(status?.amountPaise ?? checkout.amountPaise)}
      </p>
      <p className="text-xs text-on-surface-variant">Order {checkout.orderNumber}</p>
      {!status && !error && <p>Preparing secure UPI QR…</p>}
      {status?.paymentUri && !error && (
        <>
          <PaymentQr uri={status.paymentUri} />
          <p className="text-sm font-medium">
            Scan using any UPI app. This screen updates automatically.
          </p>
          <a
            href={status.paymentUri}
            className="block rounded bg-primary px-4 py-3 font-bold text-on-primary"
          >
            Open UPI app
          </a>
          <p className="text-xs text-on-surface-variant">
            After paying, return to this screen. Never pay twice.
          </p>
        </>
      )}
      {received && (
        <div className="rounded-lg bg-emerald-50 p-4 text-emerald-900">
          <span className="text-3xl" aria-hidden="true">
            ✓
          </span>
          <p className="font-bold">
            {status.state === "store_recorded"
              ? "Advance payment verified"
              : "Payment alert received"}
          </p>
          <p className="text-sm">
            {status.state === "store_recorded"
              ? "Refresh your order to download or share your receipt."
              : "Do not pay again. Your store order is being checked."}
          </p>
        </div>
      )}
      {status && !received && !status.paymentUri && (
        <p className="rounded bg-amber-50 p-3 text-sm">
          This QR is no longer payable. Contact support if you have already paid.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <a
        href={whatsappChatUrl(
          `Hi Aghanims, please help with payment for order ${checkout.orderNumber}.`,
        )}
        target="_blank"
        rel="noreferrer"
        className="block text-xs underline"
      >
        Need help? Contact us on WhatsApp
      </a>
    </div>
  );
}
