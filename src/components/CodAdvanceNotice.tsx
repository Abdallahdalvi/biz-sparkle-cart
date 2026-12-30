import { formatINR } from "@/lib/format";

export function CodAdvanceNotice({
  advancePaise,
  balancePaise,
  isCodFee,
  onlinePaymentAvailable = false,
}: {
  advancePaise: number;
  balancePaise: number;
  isCodFee?: boolean;
  onlinePaymentAvailable?: boolean;
}) {
  return (
    <section
      aria-label="Required COD advance"
      className="rounded-lg border border-orange-300 bg-orange-50 p-4 text-start text-orange-950"
    >
      <p className="text-sm font-bold">COD advance</p>
      <p className="mt-1 text-3xl font-black leading-tight">{formatINR(advancePaise)}</p>
      <p className="mt-2 text-sm font-semibold leading-relaxed">
        {onlinePaymentAvailable
          ? "Pay the advance by UPI before dispatch. It counts toward your order total."
          : isCodFee
            ? "Pay the COD fee after order confirmation and before dispatch. The fee is included in your order total. We’ll contact you with payment instructions."
            : "Pay the advance after confirmation and before dispatch. It counts toward your order total."}
      </p>
      <p className="mt-2 text-sm">
        <strong>Balance on delivery: {formatINR(balancePaise)}</strong>
      </p>
    </section>
  );
}
