# Carbon ERP — end-to-end workflow remediation: final report

Date: 2026-11-29. Nothing is committed, pushed or deployed. All tests ran against local MongoDB (`terralabs_test_*`, `terralabs_e2e`). `client/.env.local` keeps the local configuration (`VITE_API_URL=http://localhost:4001/api`, `VITE_FORCE_LOCAL=false`); the hosted API was not restored. The pre-edit original is at `/Users/macbookpro/Terra/ERP/.env.local.bak-1795884552`.

## Verdict: NO-GO (close)

Two release criteria are not met:
1. **Pricing unification is not reachable from every screen.** The unified engine (`services/unifiedPricing.js` over the product master) serves Sales Orders, Counter Jobs, the Estimator comparison, `POST /product-rates/quote`, and quotation/invoice lines that carry `productRateId` or a migrated `priceItemId`. The Quotation and Invoice line editors do not yet have a product picker, so a person typing a quotation or invoice cannot choose a master product from the screen. Until they do, "one pricing source for every document" holds in the backend only.
2. **The full backend suite has not produced one clean run.** The last full run: 1,288 tests, 1,286 passed, 2 failed (`payments-ledger`, `invoice-integrity`). Both pass on isolated reruns in most attempts, but 1 rerun in 3 still fails with a 30-second timeout while other sessions' Jest runs are active (two orphaned Jest processes from earlier work are still running and I was not permitted to kill them; 220 leftover local test databases remain and I did not clean them). Each passes in ~250 ms when run alone, so this is load, but it is not demonstrated clean.

## Test and build results

| Check | Result |
|---|---|
| Playwright, complete suite | **65 / 65**, two consecutive full runs (smoke 17, sales orders 4, carbon workflow 12, ui-* specs, `full-user-workflow` 15) |
| Backend Jest, full suite, quiet-ish machine | 1,286 / 1,288 (see above); earlier full runs 1,233 / 1,248 and an invalid run aborted when the machine slept |
| Client unit tests | 51 / 51 |
| Type-check (`tsc --noEmit`) | clean |
| Production build (`vite build`, with a placeholder hosted URL; the build refuses a localhost API by design) | succeeds |
| Lint (`eslint .`) | 417 errors, 414 of them `no-explicit-any` (project-wide; `apiClient.ts` alone has 128), 3 in pre-existing UI boilerplate. No other rule is violated. Not fixed: that is a codebase-wide typing debt. |

New backend test files: `pricing-unification`, `financial-policy`, `account-integrity`, `gstin-audit`, `payment-terms`, `delivery-rules`, `reconciliation-relink`; extended: `sales-orders`, `proofs`, `dispatch`, `recurring-invoices`, `payment-receipts`, `server-pagination`. Test safeguard added: `tests/setup-env.js` and `tests/helpers/db.js` refuse any non-local MongoDB and strip `MONGODB_URI` for tests.

### Browser-driven workflow (what was done through the screens)
`e2e/full-user-workflow.spec.ts` drives, by clicks and typing: settings and billing policy, a cash account, product with slabs and a customer rule, HSN category default, customer creation (Karnataka with GSTIN, Kerala, 45-day terms), Estimate, Create quotation, Convert to sales order, approve, board with specs, proof gate, artwork PDF upload, proof creation and approval, production stages, partial dispatch with quantities, unpaid block, release with reason, payment collected during dispatch, invoice creation and issue, final delivery, receipts, ledger, dashboard, laptop widths. The API is used only to read results back. Observed: estimate = quotation = sales order = invoice = **₹4,850.19**; Karnataka order and invoice IGST; Kerala order CGST ₹45 + SGST ₹45 on ₹590; invoice Net 45 with HSN 4911; receipts sequential; partial (400) then complete delivery syncs the job; moving to Proof Approved blocked before approval.

Screenshots: `client/e2e-results/screenshots/` — `01–13` (earlier workflow), `full-01 … full-25` (this workflow), `ui-*` per feature.

## The 24 requirements

States: Backend implemented · UI implemented · Integration tested · Browser verified · Blocked.

| # | Requirement | State | Backend | UI | Tests | Limitations |
|---|---|---|---|---|---|---|
| 1 | Pricing consistency | **Browser verified** | whole-rupee round-off removed, exact rates kept (8 dp) end to end | estimator sends exact rate; rate field `step=any` | sales-orders, product-pricing-engine; Playwright: one total across 4 documents | Estimate screen is a cost-plus calculator; its optional product-master comparison is shown beside it |
| 2 | Preserve quotation pricing | **Browser verified** | `quotationId`+`quotationLine`, snapshot, quantity cap, one live order | Convert to sales order sends the link | sales-orders; Playwright | quotation design charge is not carried to the order |
| 3 | Printing specifications | **Browser verified** | `printSpecs` filled, lines kept apart | spec fields on the order line; board shows qty, size, paper, lamination | sales-orders; Playwright | job ticket PDF (another session) not re-checked |
| 4 | GST determination | **Browser verified** (order and invoice) | `utils/gstPlace.js` for orders, invoices, order→invoice | order form shows type | sales-orders; Playwright IGST and CGST+SGST | ship-to supported in the function; no screen sends a ship-to state; invoice form GST controls are another session's |
| 5 | Proof gate and exemption | **Browser verified** | gate on status routes, job edit and design stage; exemption needs "Jobs: Proof Exemption" + reason | proof panel, exemption control, blocked move links to Proofing | proofs, job-ticket-workflow; ui-proof-exemption; full workflow | "request exemption" approval flow not built |
| 6 | Dispatch ↔ job sync, partial delivery | **Browser verified** | per-line quantities, replay-safe, job/board/dashboard recomputed | per-line delivery dialog, history, release note | dispatch, delivery-rules; ui-dispatch; full workflow | |
| 7 | invoice-approvals/stats | **Browser verified** (200, dashboard) | peer-built route | dashboard tile | bill-approval-workflow | hosted API still lacks it until deployed |
| 8 | Overdue deliveries | **Browser verified** | one rule (`deliveryRules`, India day) for Dispatch and Dashboard; IST/UTC boundary tests | Overdue tab and dashboard card with value, link, error state | delivery-rules (fixed clocks), dispatch; ui-dispatch | |
| 9 | COD / payment controls | **Browser verified** | amount from invoice balance or order less advances; unpaid delivery blocked; release by "Delivery: Release Unpaid" + reason | schedule form defaults to COD for the amount owed; dispatch dialog collects payment (idempotent) or releases | dispatch; ui-dispatch; full workflow | |
| 10 | Invoice due date | **Browser verified** | invoice terms → customer terms → business default; override flagged | customer terms field, settings default, invoice form blank = calculated | payment-terms; full workflow (Net 45) | |
| 11 | HSN/SAC | **Browser verified** | category defaults; quoted → product → category; never universal; audit trail fixed (was silently failing) | `/hsn-defaults` screen, product HSN field with inline validation | sales-orders; ui-hsn-defaults; full workflow | |
| 12 | Refresh after changes | **Browser verified** (dashboard, dispatch, ledger in workflow) | — | global data-changed event reloads mounted lists | Playwright | not exercised screen by screen |
| 13 | Orphaned account transactions | **Browser verified** | read-only `account_references` check; guarded relink and review endpoints; never deletes or fabricates | `/account-reconciliation` | account-integrity, reconciliation-relink; ui-reconciliation | |
| 14 | Opening balance | **Integration tested** | debit/credit by account type; negative only for bank with overdraft, within limit; field-level 400 | account form with overdraft fields, inline message | financial-policy, payment-accounts | not in the full workflow spec |
| 15 | Invalid GSTIN records | **Browser verified** | audit, safe correction with history, model-level guard | `/gstin-audit` inline correction and history | gstin-audit; ui-gstin-audit | |
| 16 | Receipt numbering | **Browser verified** | `RCT-<FY>-0001`, atomic, configurable | shown on receipts and lists; settings card | account-integrity (8 concurrent); full workflow | |
| 17 | Convert quotation to order | **Browser verified** | — | row action | Playwright | |
| 18 | Product Rates vs Pricing Master | **UI implemented (partial)** | one engine over the product master; migration 007 copies items and customer rates, reports conflicts, never overwrites; precedence documented in code | `/pricing` redirects to the one Product & Pricing page, which now carries item attributes, HSN, minimum-quantity flag | pricing-unification (parity with the old engine at slab edges, precedence, area/inch, minimum, snapshot stability, conflicts) | **Quotation/Invoice line editors have no master product picker (criterion 1 above).** Legacy Pricing Master page file and `/api/price-items` kept for compatibility. Migration 007 not yet run against any real database (it ships dry-run first via `scripts/migrate.js plan`). |
| 19 | Responsive sales order table | **Browser verified** | — | secondary columns hide below 2xl | Playwright at 1280/1366/1440 | |
| 20 | Clickable quotation numbers | **Browser verified** | — | opens edit or preview | Playwright | |
| 21 | Status terminology | **Integration tested** | — | one label map (`printWorkflow.ts`), no second map found | smoke | reviewed, no change needed |
| 22 | Customer form validation | **Browser verified** (Add and Edit) | — | inline errors, first field focus, values kept | ui-customer-edit; full workflow | |
| 23 | Ledger labels | **Integration tested** | — | raw categories humanised | smoke | not specifically browser-checked |
| 24 | Business/Individual counts | **Integration tested** | counts and filters agree incl. unclassified | — | customers tests | not browser-checked |

## Financial policy (brief section 8)
- Cash and wallet accounts cannot go negative; a bank account only with `allowOverdraft`, within `overdraftLimit` (blank = unlimited). Enforced on posting expenses and transfers; switching overdraft off while overdrawn is refused. Not applied to payment refunds or payroll postings (those routes do not use the guard yet).
- Opening balances: negative (debit) allowed only for bank + overdraft + inside the limit; stored as a debit opening entry.
- Invoice round-off: **off by default** (Settings → Billing policy). When on, `roundOffAmount` (≤ ±₹0.50) is an explicit line on the invoice screen and PDF; taxable value and GST are unchanged. Not applied to quotations or sales orders (they total to the paisa). Tally export already books ≤ ₹1 rounding to a round-off ledger.
- Money stays at two decimals; unit rates keep 8 decimals.

## Pricing precedence (documented)
Manual override (permission + reason) → customer-specific rule → customer-category rule → sales-type rule → product default rule. A more specific rule with no rate for the quantity falls through to the next. Inside a rule: quantity/area slab, minimum quantity, minimum amount, discount, then GST inclusive/exclusive. Approved quotation lines and issued invoices keep their stored snapshot and rate; changing a master never alters them (tested).

## Investigations requested
- **Dispatch timezone:** fixed in the test and the server rule; IST/UTC boundary regression tests with fixed clocks added.
- **Karnataka IGST failure:** not reproduced in 10+ runs. It happened while pricing files were being edited mid-run, so it most likely saw half-written code. The test now passes consistently.
- **bill-approval failure:** reproduced and fixed. The approve/reject audit entry was written without waiting, so the test sometimes counted before it landed. The route now awaits it.
- **Silent audit failure found:** HSN default changes were not being audited (invalid `entityType`); fixed and tested.
- **Product bugs found by the browser run:** estimator rate rejected by `step=0.01`; order→invoice lost paise (4 dp rounding); delivery form always sent Prepaid. All fixed.

## Remaining risks and blockers
1. Quotation/Invoice line product picker (blocks GO).
2. One clean full backend run on an idle machine (blocks GO). Cleanup of ~220 leftover local test databases and two orphaned Jest processes is pending your say-so.
3. Migration 007 should be planned (`plan`) and reviewed on a copy of production data before running; conflicts are reported, not merged.
4. Refund and payroll postings are not covered by the overdraft guard.
5. `no-explicit-any` lint debt (414).
6. New explicit-only permissions ("Jobs: Proof Exemption", "Delivery: Release Unpaid") must be granted deliberately.
7. Peer sessions' work shares this tree (bill approvals, PDFs, remarks, collection verification) and was not reviewed here. `backend/.env` still points at the hosted database; tests refuse it, but running the server without an override would use it.

## Changed files (this work, summary)
Backend: `services/{unifiedPricing,pricingMigration,proofGate,deliverySync,deliveryPayment,pricingService,salesOrderPricing,reconciliation}.js`, `utils/{productPricing,gstPlace,paymentTerms,receiptNumber,deliveryRules,overdraft,roundOff}.js`, `models/{ProductRate,PaymentAccount,AccountTransaction,Invoice,Job,Delivery,Customer,Settings,DocumentNumbering,HsnDefault}.js`, `routes/{productRates,salesOrders,invoices,jobs,deliveries,dashboard,customers,paymentAccounts,accounts,payments,settings,documentNumbering,hsnDefaults,reconciliation,invoiceApprovals}.js`, `migrations/versions/007-unify-pricing-masters.js`, `scripts/e2e-seed.js`, `app.js`, test helpers and the test files listed above.
Client: `components/pricing/ProductQuotePicker.tsx`, `components/{delivery,salesOrders,customers,payments,settings,walkIn,invoices}/…`, `pages/{ProductRates,SalesOrders,Quotations,PrintEstimator,HsnDefaults,GstinAudit,AccountReconciliation,Delivery,Dashboard,ProductionBoard,Settings,…}.tsx`, `lib/{dataEvents,salesOrders,apiClient}.ts`, `hooks/useLoader.ts`, `App.tsx`, `navigation.ts`, `playwright.config.ts`, and the `e2e/` specs.
