# Paper pricing, stock vs selling price, invoice sharing, job approval — findings and changes

Written 2026-12-09 from a customer conversation. The recording itself was not transcribed (no speech tool on this machine); the
GSM values and quantities in it are examples and nothing in the code depends on them.

## 1. Which pricing path each workflow uses

| Workflow | Price comes from | Before | Now |
|---|---|---|---|
| Sales order, counter job, estimator | `ProductRate` (Product Rates) through `utils/productPricing.js` | server priced, slabs per product | unchanged |
| Quotation, invoice, job ticket lines | the rate typed (pre-filled from `Inventory.sellingPrice`, else `unitCost`) | **flat**; no slabs. A line carrying `productRateId` / `priceItemId` was priced by the server (`services/pricingService.resolveLinePrices`), but no form ever sent one | picking a stock item that has a linked product asks `POST /api/inventory/quote`; the line then carries `productRateId` and the server prices it |
| Job ticket | client only (`routes/jobs.js` never priced) | | `routes/jobs.js` now runs `resolveLinePrices` on create/edit |
| Pricing Master (`PriceItem`) | legacy, `/pricing` redirects to Product Rates; migration 007 copied items into `ProductRate` | | untouched; still read for old documents |

Root cause found on the way: `routes/productRates.js` accepted GSM, paper type, media, item type, sides, print size and the stock link
from the form but **never saved them** (`fieldsOf` listed only the base fields). They are now stored; the stock link is validated
(same business, one active product per stock item).

## 2. Stock quantity, purchase cost, selling price, slab rates

Four separate things: `Inventory.quantity`, `Inventory.unitCost` (purchase), `Inventory.sellingPrice` (flat sale rate),
`ProductRate` slabs (quantity-based sale rate, found by `inventoryItemId`). `services/stockPricing.js` picks: linked product (customer rule →
customer type → slabs) → flat selling price → purchase cost (flagged `NO_SELLING_PRICE`, the previous behaviour). A linked product with no
rate for the quantity is an error, never a silent fall-back. Quoting is read-only.

Two different workflows, left as they were:
- **Selling paper** (invoice line, or quick sale): the invoice takes stock out by item name when it is saved (`InventoryService`). 1,000 received, 10 invoiced → 990, at the 10-sheet rate.
- **Paper on a job ticket**: the ticket records paper + sheets and a priced paper line; it does **not** move stock. The job's invoice does.

## 3. Sharing an invoice

There is no Share button in the app. On a phone, Print opens the PDF in a tab (`lib/printPdf.ts`) and the browser's own Share
sends that tab's address — not a document anyone else can open (the PDF is behind a bearer token, and the app is a login-only SPA).
The WhatsApp path sent a public `/temp/Invoice_<no>_<ms>.pdf` file with a guessable name that is deleted after an hour (a restart loses the timer, leaving it public).

Now: `POST /api/invoices/:id/share-link` (needs "Invoicing: Download PDF", business-scoped, not for drafts or cancelled bills) returns
`/api/invoice-share/<invoiceId>/<expires>/<hmac>`; `GET` on it serves only that invoice's PDF, no login, no other page. 30-day expiry,
cancelled/draft invoices 404, every failure is the same bare 404, rate limited. WhatsApp sends the same link. UI: "Share" on the invoice row,
the invoice dialog and the "saved" dialog; the phone's share sheet, else the link is copied.
Not verified on a real phone.

## 4. Production approval (reported, not changed)

See the end-of-task report: behaviour of `update-status`, `update-flow-stage`, `PUT /jobs/:id` and the sales-order stage routes.
