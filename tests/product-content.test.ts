import assert from "node:assert/strict";
import test from "node:test";
import { getProductFaqs, productSummary, shortenSnippet } from "../src/lib/product-content.ts";
import { productImageUrls } from "../src/lib/site.ts";

const phone = {
  slug: "legacy-phone",
  name: "Legacy phone",
  category: "phones",
  tagline: "",
  description: "",
  specs: [{ label: "Network", value: "GSM / UMTS" }],
  stock: 1,
};
test("product FAQs use shared buying and support questions without compatibility claims", () => {
  const faqs = getProductFaqs(1);
  assert.match(faqs.map(({ question }) => question).join(" "), /Cash on Delivery.*track/);
  assert.match(faqs.map(({ answer }) => answer).join(" "), /eligible replacements within 7 days/);
  assert.doesNotMatch(
    JSON.stringify(faqs),
    /\b(?:Jio|Airtel|BSNL|SIM|VoLTE|carrier compatibility)\b/i,
  );
});

test("sold-out products get the same general FAQs plus a restock question", () => {
  const faqs = getProductFaqs(0);
  assert.deepEqual(faqs.slice(0, -1), getProductFaqs(1));
  assert.match(faqs.at(-1)!.answer, /restock form/);
});

test("search descriptions use recorded facts and search images exclude placeholders", () => {
  assert.equal(productSummary(phone), "Legacy phone. Network – GSM / UMTS.");
  assert.equal(
    shortenSnippet("A complete sentence with another phrase.", 25),
    "A complete sentence with…",
  );
  assert.deepEqual(
    productImageUrls([
      "/logo.png",
      "data:image/png;base64,AAAA",
      "/photos/model.jpg",
      "/photos/model.jpg",
    ]),
    ["https://aghanimsphones.in/photos/model.jpg"],
  );
});
