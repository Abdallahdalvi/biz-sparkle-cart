import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

export const prepareCodAdvance = createServerFn({ method: "POST" })
  .validator((input) =>
    z
      .object({
        orderId: z.string().uuid(),
        authToken: z.string().optional(),
        receiptToken: z.string().min(20).max(200).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { prepareCodAdvanceInternal } = await import("@/lib/cod-advance.server");
    return prepareCodAdvanceInternal(data);
  });
