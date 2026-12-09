import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceWhatsAppUrl, shareMessage } from "../src/lib/shareInvoice.ts";

test("WhatsApp opens contact selection with the selected invoice's signed PDF link", () => {
  const link = { url: "https://api.example.test/api/invoice-share/abc/123/sig", invoiceNumber: "INV-7" };
  const url = new URL(invoiceWhatsAppUrl(link));
  assert.equal(url.origin, "https://wa.me");
  assert.equal(url.pathname, "/");
  assert.equal(url.searchParams.get("text"), `${shareMessage("INV-7")} ${link.url}`);
  assert.ok(!url.searchParams.has("phone"), "the sender chooses the WhatsApp contact");
});

test("each invoice produces a different WhatsApp message", () => {
  const first = invoiceWhatsAppUrl({ url: "https://api.example.test/api/invoice-share/first", invoiceNumber: "INV-1" });
  const second = invoiceWhatsAppUrl({ url: "https://api.example.test/api/invoice-share/second", invoiceNumber: "INV-2" });
  assert.notEqual(first, second);
  assert.match(new URL(second).searchParams.get("text"), /INV-2.*\/second$/);
});
