/** Rules of automatic stock pricing on a form line (billing/stockSlabLogic.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { armedLine, disarmedLine, quotePatch, quoteSignature } from "../src/components/billing/stockSlabLogic.ts";

const productQuote = { productRateId: "p1", unitPriceExclTax: 6, gstRate: 12 };

test("the signature changes with the item, the quantity and the customer, and only then", () => {
  assert.equal(quoteSignature("s1", 10, "c1"), quoteSignature("s1", 10, "c1"));
  for (const other of [quoteSignature("s2", 10, "c1"), quoteSignature("s1", 11, "c1"), quoteSignature("s1", 10, "c2")]) assert.notEqual(other, quoteSignature("s1", 10, "c1"));
});

test("a product's quote sets rate, GST and the product link; text lines get text numbers", () => {
  assert.deepEqual(quotePatch(productQuote, "sig"), { unitPrice: 6, gstRate: 12, productRateId: "p1", quoteSig: "sig" });
  assert.deepEqual(quotePatch(productQuote, "sig", true), { unitPrice: "6", gstRate: "12", productRateId: "p1", quoteSig: "sig" });
});

test("a flat stock price changes nothing on the line except remembering the answer", () => {
  assert.deepEqual(quotePatch({ productRateId: null, unitPriceExclTax: 9, gstRate: 12 }, "sig"), { quoteSig: "sig" });
});

test("picking a stock item arms the line; typing a rate or a name disarms it and drops the product link", () => {
  assert.equal(armedLine.autoPrice, true);
  assert.deepEqual(disarmedLine, { autoPrice: false, productRateId: undefined, quoteSig: undefined });
});
