import { absoluteSiteUrl } from "@/lib/site";
import { createFileRoute } from "@tanstack/react-router";
import { LegalPage, BIZ } from "@/components/legal/LegalPage";
import { REPLACEMENT_DELIVERY_POLICY } from "@/lib/replacement-policy";
import { ACCESSORY_WARRANTY_POLICY } from "@/lib/warranty-policy";
import { CANCELLATION_POLICY_SUMMARY } from "@/lib/cancellation-policy";

export const Route = createFileRoute("/legal/terms")({
  head: () => ({
    meta: [
      { property: "og:url", content: absoluteSiteUrl("/legal/terms") },
      { title: "Terms & Conditions — Aghanims Phones and Gadgets" },
      {
        name: "description",
        content:
          "Terms & Conditions governing the use of Aghanims Phones and Gadgets and purchases made on our store.",
      },
    ],
    links: [{ rel: "canonical", href: absoluteSiteUrl("/legal/terms") }],
  }),
  component: () => (
    <LegalPage title="Terms & Conditions" updated="12 November 2026">
      <p className="text-lg font-medium text-on-surface leading-relaxed border-b border-outline-variant/30 pb-6 mb-8">
        {BIZ.legalTermsText}
      </p>
      <h2>1. Eligibility</h2>
      <p>
        You must be at least 18 years old and capable of forming a binding contract under the Indian
        Contract Act, 1872 to place an order.
      </p>
      <h2>2. Products & Pricing</h2>
      <p>
        All prices are in Indian Rupees (INR). The checkout shows the order total and any applicable
        charges before you confirm. We reserve the right to revise prices, withdraw or modify
        product listings at any time without prior notice. Products may occasionally be mispriced;
        in such cases we may cancel the order and issue a full refund.
      </p>
      <h2>3. Orders & Acceptance</h2>
      <p>
        Your order is an offer to purchase. We accept the offer when we dispatch the product and
        email an order confirmation with tracking. We reserve the right to refuse any order at our
        discretion.
      </p>
      <h2>4. Payments</h2>
      <p>
        Cash on Delivery is available where supported by the assigned courier. Confirm a COD order
        with ₹0 at checkout. The COD fee is disclosed before you order and included in the order
        total. Pay the fee after confirmation and before dispatch, then pay the remaining balance on
        delivery. Online payments are processed by the provider identified at checkout. We do not
        store card or banking credentials.
      </p>
      <h2>5. Shipping, Returns, Refunds, Cancellation</h2>
      <p>
        Please refer to our separate <a href="/legal/shipping">Shipping Policy</a>,{" "}
        <a href="/legal/returns">Return & Refund Policy</a>, and{" "}
        <a href="/legal/cancellation">Cancellation Policy</a>, each of which forms part of these
        Terms.
      </p>
      <p>
        Report defects, damage and incorrect or incomplete deliveries to support. Eligible
        replacements are dispatched within seven calendar days of reporting. Mandatory consumer
        rights and remedies apply.
      </p>
      <p>{REPLACEMENT_DELIVERY_POLICY}</p>
      <p>{ACCESSORY_WARRANTY_POLICY}</p>
      <p>{CANCELLATION_POLICY_SUMMARY}</p>
      <h2>6. Intellectual Property</h2>
      <p>
        All content on the Site — Aghanims Phones and Gadgets name, logos, product images, copy,
        code, and trade dress — is owned by {BIZ.legalName} or its licensors and is protected under
        Indian and international IP law.
      </p>
      <h2>7. User Conduct</h2>
      <p>
        You agree not to use the Site for any unlawful purpose, attempt unauthorised access, scrape
        data, or interfere with the Site's operation.
      </p>
      <h2>8. Limitation of Liability</h2>
      <p>
        To the maximum extent permitted by law, our aggregate liability for any claim shall not
        exceed the amount you paid for the specific order giving rise to the claim. We are not
        liable for indirect, incidental, or consequential damages.
      </p>
      <h2>9. Governing Law & Jurisdiction</h2>
      <p>
        Indian law governs these Terms. You may bring a complaint before any consumer commission or
        other forum with jurisdiction under applicable law. Mandatory protections and remedies
        available to you apply.
      </p>
      <h2>10. Changes</h2>
      <p>
        We may update these Terms from time to time. Continued use of the Site after changes
        constitutes acceptance.
      </p>
      <h2>11. Contact</h2>
      <p>
        Questions? Use our <a href="/legal/contact">contact page</a> or the support channel shown
        there.
      </p>
    </LegalPage>
  ),
});
