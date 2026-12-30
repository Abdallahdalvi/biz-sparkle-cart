import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
export const getInlinePayment = createServerFn({ method: "POST" })
  .validator((input) =>
    z
      .object({
        orderId: z.string().uuid(),
        checkoutToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        authToken: z.string().optional(),
        receiptToken: z.string().optional(),
        kind: z.enum(["cod", "prepaid"]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { readInlinePayment } = await import("./paydirect-inline.server");
    return readInlinePayment(data);
  });
