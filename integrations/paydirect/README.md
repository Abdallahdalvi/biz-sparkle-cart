# PayDirect private storefront pilot

This integrates the existing PayDirect pilot with Aghanims' server-priced checkout. It is **disabled by default** and restricted to a signed-in store administrator if enabled. It is not a production customer payment method. Existing Cashfree and COD behavior are unchanged; Cashfree has priority if both providers are configured.

## Safety properties

- Server computes the order total. The first available amount is exact; if reserved, it chooses a discount of 1–99 paise. The final payable amount and discount are displayed on the hosted checkout and recorded against the pending store order. No client-supplied payment amounts.
- Scoped, random `PAYDIRECT_STORE_TOKEN` authorizes creation only. Never use the PayDirect admin/relay token.
- PayDirect reserves the full payable amount globally across all personal and store orders, including paid and expired orders, for at least 24 hours after expiration. It uses a database write lock to prevent races. If the discount range is exhausted, creation fails. Old or unrelated credits can still be ambiguous, so this is not definitive payment confirmation.
- Store order ID is idempotent. Only the store order ID, order number and original price are shared with PayDirect.
- SMS alerts are provisional. No store paid state, purchase tracking, stock decrement, or Shiprocket fulfillment is triggered by the pilot.
- Pilot orders cannot be permanently deleted or moved into fulfillment. Reconcile the bank record before any real customer activation. Existing coupon checkout is disabled within this private pilot.

## Deployment

1. Confirm merchant account eligibility and review the pilot branch. Back up PayDirect code and database before deployment.
2. Run `python integrations/paydirect/patch_store_api.py /path/to/paydirect/server.py` without `--apply` to validate exact source anchors. Run with `--apply` only after a backup and test.
3. Keep the separately scoped environment secret out of Git and out of the client. The server endpoint remains unauthorized without the token. Configure the same secret server-side in the storefront and PayDirect containers, not in any browser or public file.
4. Deploy the storefront from the reviewed branch; keep `PAYDIRECT_PILOT_ENABLED=false` until ready for controlled admin-only tests. Only an approved administrator can create pilot orders; ordinary customer checkout stays COD/Cashfree.
5. Verify with isolated test data before any real payment. Never transmit synthetic bank credits to the live relay. The pilot does not change customer order status to paid, even if PayDirect reports a matching credit. A true customer payment integration requires a separately reviewed, bank-approved order-level verification and fulfillment flow.

Test: `node --experimental-strip-types --test tests/paydirect-provider.test.ts tests/order-admin-policy.test.ts`. The Python patch must target the current PayDirect V2.1 source, not V1.
