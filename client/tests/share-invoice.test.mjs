/** Sharing an invoice hands over the invoice link (never the app's own address). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { shareInvoiceLink, shareMessage } from "../src/lib/shareInvoice.ts";

const link = { url: "https://api.example.test/api/invoice-share/abc/123/sig", invoiceNumber: "INV-7" };

test("a phone's share sheet gets the invoice link with its title and message", async () => {
  let got;
  const out = await shareInvoiceLink(link, { customerName: "Asha", nav: { share: async (p) => { got = p; } } });
  assert.equal(out, "shared");
  assert.equal(got.url, link.url);
  assert.equal(got.title, "Invoice INV-7");
  assert.equal(got.text, shareMessage("INV-7", "Asha"));
  assert.ok(!got.url.includes("localhost") && !got.url.endsWith("/"), "the link is the invoice's, not an app page");
});

test("closing the share sheet is not an error and copies nothing", async () => {
  let copied = false;
  const out = await shareInvoiceLink(link, { nav: { share: async () => { throw new DOMException("closed", "AbortError"); }, clipboard: { writeText: async () => { copied = true; } } } });
  assert.equal(out, "cancelled");
  assert.equal(copied, false);
});

test("without a share sheet, or if it refuses, the link is copied with its message", async () => {
  let text = "";
  const clipboard = { writeText: async (t) => { text = t; } };
  assert.equal(await shareInvoiceLink(link, { nav: { clipboard } }), "copied");
  assert.ok(text.includes(link.url) && text.includes("INV-7"));
  text = "";
  assert.equal(await shareInvoiceLink(link, { nav: { share: async () => { throw new DOMException("no", "NotAllowedError"); }, clipboard } }), "copied");
  assert.ok(text.includes(link.url));
});

test("a browser that can neither share nor copy says what to do", async () => {
  await assert.rejects(shareInvoiceLink(link, { nav: {} }), /Download the PDF/);
});
