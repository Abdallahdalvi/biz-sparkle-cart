import { useState } from "react";
import { InlinePayDirectQr } from "./InlinePayDirectQr";
import { checkoutToken, type InlineCheckout } from "@/lib/paydirect-inline";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { prepareCodAdvance } from "@/lib/cod-advance.functions";
import { orderReceiptStorageKey } from "@/lib/order-receipt-client";
import { formatINR } from "@/lib/format";
import { whatsappChatUrl } from "@/lib/social-links";
import type { VerifiedCodReceipt } from "@/lib/cod-advance-qr";
import { codReceiptFile, downloadReceiptFile } from "@/lib/cod-receipt-file";

export function CodAdvancePayment({
  orderId,
  orderNumber,
  amount,
  remaining,
  qrAvailable,
  receipt,
}: {
  orderId: string;
  orderNumber: string;
  amount: number;
  remaining: number;
  qrAvailable: boolean;
  receipt: VerifiedCodReceipt | null;
}) {
  const prepare = useServerFn(prepareCodAdvance);
  const [busy, setBusy] = useState(false);
  const [inlineCheckout, setInlineCheckout] = useState<InlineCheckout | null>(null);
  const [error, setError] = useState("");
  async function qr() {
    setBusy(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const r = await prepare({
        data: {
          orderId,
          authToken: data.session?.access_token,
          receiptToken: sessionStorage.getItem(orderReceiptStorageKey(orderId)) || undefined,
        },
      });
      setInlineCheckout({
        orderId,
        orderNumber,
        token: checkoutToken(r.checkoutUrl),
        amountPaise: r.amountPaise,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open QR. Contact support.");
    } finally {
      setBusy(false);
    }
  }
  async function save(format: "png" | "pdf", share = false) {
    if (!receipt) return;
    setError("");
    try {
      const file = await codReceiptFile(
        { ...receipt, orderNumber, remainingPaise: remaining },
        format,
      );
      if (share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "Aghanims COD advance receipt" });
      } else downloadReceiptFile(file);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setError("Unable to generate the receipt. Try again.");
    }
  }
  const btn =
    "inline-flex items-center justify-center rounded border border-primary px-3 py-3 text-xs font-bold";
  if (!receipt && (!qrAvailable || amount <= 0)) return null;
  return (
    <section className="mt-4 space-y-3 rounded-lg border border-outline-variant/50 p-4">
      {receipt ? (
        <>
          <h3 className="text-base font-bold text-emerald-800">Advance payment receipt</h3>
          <p className="text-sm">
            Verified advance: <strong>{formatINR(receipt.amountPaise)}</strong>
          </p>
          <p className="text-xs break-all">Reference: {receipt.reference}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btn} onClick={() => void save("png")}>
              Download PNG
            </button>
            <button type="button" className={btn} onClick={() => void save("pdf")}>
              Download PDF
            </button>
          </div>
          <button type="button" className={btn + " w-full"} onClick={() => void save("pdf", true)}>
            Share receipt file
          </button>
          <a
            className="block rounded bg-emerald-600 px-4 py-3 text-center text-sm font-bold text-white"
            href={whatsappChatUrl(
              "Hi Aghanims Support, my COD advance is verified. Order: " +
                orderNumber +
                ". Advance: " +
                formatINR(receipt.amountPaise) +
                ". Reference: " +
                receipt.reference +
                ". Balance on delivery: " +
                formatINR(remaining) +
                ".",
            )}
            target="_blank"
            rel="noreferrer"
          >
            Share details on WhatsApp
          </a>
          <p className="text-xs text-on-surface-variant">
            You can also attach the downloaded receipt to your WhatsApp chat.
          </p>
        </>
      ) : (
        <>
          <h3 className="text-base font-bold text-primary">Pay COD advance</h3>
          <p className="text-sm">
            Advance due: <strong>{formatINR(amount)}</strong>
          </p>
          {inlineCheckout ? (
            <InlinePayDirectQr checkout={inlineCheckout} kind="cod" />
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void qr()}
              className="w-full rounded bg-primary px-4 py-3 text-sm font-bold text-on-primary disabled:opacity-60"
            >
              {busy ? "Preparing payment QR…" : "Show UPI payment QR"}
            </button>
          )}
          <p className="text-xs text-on-surface-variant">
            Scan the QR here and do not pay twice. The store records the advance after checking the
            bank credit.
          </p>
          <button
            type="button"
            className={btn + " w-full"}
            onClick={() => window.location.reload()}
          >
            Refresh payment status
          </button>
          <a
            target="_blank"
            rel="noreferrer"
            className="block text-center text-xs font-bold underline"
            href={whatsappChatUrl(
              "Hi Aghanims Support, please check my COD advance for order " + orderNumber + ".",
            )}
          >
            Contact store on WhatsApp
          </a>
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
