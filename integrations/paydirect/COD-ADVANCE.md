# COD advance QR and payment receipts

The thank-you page offers a PayDirect QR for a processing COD order whose follow-up advance is still unpaid. The amount is derived from the stored order, not user input. The scoped PayDirect endpoint provides the existing unique-amount allocation. The total and advance are reduced by the same bounded discount (0–99 paise), preserving the delivery balance. The allocation is idempotent by store order UUID. No advance is marked paid from an SMS or hosted checkout status.

* Admin pilot: existing PAYDIRECT_PILOT_ENABLED and scoped PAYDIRECT_STORE_TOKEN only; admin must own the order or have its private receipt token.
* Public COD remains disabled by default. PAYDIRECT_COD_ADVANCE_ENABLED=true is a separate explicit rollout switch. Only enable after confirming the merchant account is permitted for commercial collection and testing the manual bank-ledger reconciliation, duplicate/expired-payment handling, and cancellation/support process.
* After independently checking the actual bank credit, the admin uses the existing Record COD advance action. The customer's private order confirmation can then download a PNG/PDF receipt or share the file/details on WhatsApp. No proof is issued from a candidate SMS alert. Browser file sharing is optional; customers can download then attach the file to the official WhatsApp chat.
* Public COD without the switch is unchanged, including the existing manual advance instructions.

Test the pilot with a separate merchant-authorized low-value order. Do not use customer orders for synthetic verification.
