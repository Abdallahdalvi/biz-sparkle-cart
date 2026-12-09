type ProductSummaryInput = {
  name: string;
  category: string;
  tagline: string;
  description: string;
  formFactor?: string;
  specs: { label: string; value: string }[];
};

const PRODUCT_FAQS = [
  {
    question: "What’s included with my order?",
    answer:
      "Check the product details for what comes in the box. If you want to confirm a specific accessory or see photos of the available item, ask us on WhatsApp before ordering.",
  },
  {
    question: "Is Cash on Delivery available?",
    answer:
      "Available payment methods and the full order total appear at checkout. For COD, pay the required advance after confirmation and before dispatch, then pay the remaining balance on delivery.",
  },
  {
    question: "When will my order arrive, and how can I track it?",
    answer:
      "We don’t add a separate shipping fee at checkout. Check the product page for delivery estimates and use the tracking link we share after dispatch.",
  },
  {
    question: "What if my order arrives damaged, incorrect, or defective?",
    answer:
      "Contact support with your order number and details of the issue. We provide eligible replacements within 7 days of reporting. See our Return & Refund Policy for details.",
  },
  {
    question: "Can I get help before placing an order?",
    answer:
      "Yes. Message us on WhatsApp from the product page so we can help you choose the right item and answer questions about your order.",
  },
];

export function getProductFaqs(stock: number) {
  if (stock > 0) return PRODUCT_FAQS;
  return [
    ...PRODUCT_FAQS,
    {
      question: "Can I get notified when this item is back in stock?",
      answer:
        "Use the restock form on the product page or contact support to register your interest.",
    },
  ];
}

export function productSummary(product: ProductSummaryInput) {
  if (product.description.trim()) return product.description.trim().replace(/\s+/g, " ");
  const facts = product.specs
    .filter(
      ({ label, value }) =>
        /^(?:display|form factor|cellular network|network|capacity|connector|compatibility|battery|operating system)$/i.test(
          label.trim(),
        ) &&
        value?.trim().length > 0 &&
        value.length <= 60,
    )
    .slice(0, 3)
    .map(({ label, value }) => `${label.trim()} – ${value.trim().replace(/[.]+$/, "")}`);
  const tagline = product.tagline.trim().replace(/[.]+$/, "");
  if (facts.length) return `${product.name}. ${facts.join(". ")}.`;
  if (tagline && !/^(?:phones|audio|accessories|wearables|gaming)$/i.test(tagline))
    return `${product.name}. ${tagline}.`;
  const type = product.formFactor?.trim();
  if (type && product.category === "phones")
    return `${product.name} is listed as a ${type.toLowerCase()} model. See product details, delivery information, and support options.`;
  return `${product.name}. Contact Aghanims Phones and Gadgets for product and ordering questions.`;
}

export function shortenSnippet(text: string, max = 155) {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max - 1);
  return `${text.slice(0, cut > max * 0.6 ? cut : max - 1).trimEnd()}…`;
}
