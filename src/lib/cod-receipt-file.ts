import type { VerifiedCodReceipt } from "@/lib/cod-advance-qr";

type ReceiptInput = VerifiedCodReceipt & { orderNumber: string; remainingPaise: number };

const money = (p: number) => "INR " + (p / 100).toFixed(2);

function receiptCanvas(receipt: ReceiptInput) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 850;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Receipt could not be generated.");
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, 1200, 850);
  c.fillStyle = "#152638";
  c.fillRect(0, 0, 1200, 175);
  c.fillStyle = "#ffffff";
  c.font = "bold 44px Arial";
  c.fillText("AGHANIMS PHONES & GADGETS", 64, 78);
  c.font = "29px Arial";
  c.fillText("COD ADVANCE PAYMENT RECEIPT", 64, 130);
  c.fillStyle = "#0c8055";
  c.font = "bold 53px Arial";
  c.fillText("Advance verified", 64, 260);
  c.fillStyle = "#152638";
  const rows = [
    ["Order", receipt.orderNumber],
    ["Advance paid", money(receipt.amountPaise)],
    ["Payment reference", receipt.reference],
    [
      "Recorded",
      new Date(receipt.recordedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST",
    ],
    ["Balance on delivery", money(receipt.remainingPaise)],
  ];
  rows.forEach(([label, value], i) => {
    const y = 335 + i * 77;
    c.font = "30px Arial";
    c.fillStyle = "#586777";
    c.fillText(label, 64, y);
    c.font = "bold 29px Arial";
    c.fillStyle = "#152638";
    c.fillText(value, 425, y, 705);
    c.strokeStyle = "#dce4e9";
    c.beginPath();
    c.moveTo(64, y + 22);
    c.lineTo(1136, y + 22);
    c.stroke();
  });
  c.font = "27px Arial";
  c.fillStyle = "#586777";
  c.fillText("Store-recorded receipt. Keep this for your records.", 64, 780);
  c.fillText("aghanimsphones.in", 64, 822);
  return canvas;
}

function pdfFromCanvas(canvas: HTMLCanvasElement) {
  const jpg = atob(canvas.toDataURL("image/jpeg", 0.95).split(",")[1]);
  const w = 600,
    h = 425;
  const content = "q " + w + " 0 0 " + h + " 0 0 cm /Im0 Do Q\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " +
      w +
      " " +
      h +
      "] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width " +
      canvas.width +
      " /Height " +
      canvas.height +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
      jpg.length +
      " >>\nstream\n" +
      jpg +
      "\nendstream",
    "<< /Length " + content.length + " >>\nstream\n" + content + "endstream",
  ];
  let binary = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(binary.length);
    binary += i + 1 + " 0 obj\n" + object + "\nendobj\n";
  });
  const xref = binary.length;
  binary +=
    "xref\n0 " +
    offsets.length +
    "\n0000000000 65535 f \n" +
    offsets
      .slice(1)
      .map((o) => o.toString().padStart(10, "0") + " 00000 n \n")
      .join("") +
    "trailer\n<< /Size " +
    offsets.length +
    " /Root 1 0 R >>\nstartxref\n" +
    xref +
    "\n%%EOF";
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "application/pdf" });
}

export async function codReceiptFile(receipt: ReceiptInput, format: "png" | "pdf") {
  const canvas = receiptCanvas(receipt);
  const blob =
    format === "pdf"
      ? pdfFromCanvas(canvas)
      : await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error("Receipt could not be generated."))),
            "image/png",
          ),
        );
  const name = "Aghanims-COD-" + receipt.orderNumber.replace(/[^A-Za-z0-9_-]/g, "_") + "." + format;
  return new File([blob], name, { type: blob.type });
}

export function downloadReceiptFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
