# Carbon ERP — 33-requirement batch: implementation report

**Date:** 28 Nov 2026, verification round 29 Nov 2026 · **Branch:** `main`, uncommitted on top of `1c328e8` · **Nothing committed, deployed, pushed or run against production.**
There is no `AGENTS.md` in the repository; I followed the existing code conventions and the earlier audit reports.

Status key: **Done** (built and verified) · **Partial** (built with a stated limit) · **Blocked** (cannot be done reliably without information).

## Decisions made where the brief was open

| Topic | Decision |
|---|---|
| "Approval" (2, 26, 29–31) | One printing-team review per bill, stored on `Invoice.approval` (`pending` / `approved` / `rejected` plus a history). New permission **Invoicing: Approve**. Bills raised by the admin or an approver are approved at once (recorded as `auto_approved`). Bills made before this step count as approved; migration 006 records that. |
| Effects of approval | Until a bill is approved, only reviewers can print or download it. Nobody can send it, and no payment can be applied to it (money can still be taken on account). Editing a reviewed draft sends it back for review. |
| Who sees the bill counts (30) | Enforced on the account type (`admin`, `manager`, `accountant`), in both the API and the UI. Custom roles follow their account type. |
| Who is a designer (29) | Account type `designer`, or a role named like "Designer". |
| Designer bill visibility (14) | Read-only: bills the designer created, plus bills of jobs they created or handle. All writes keep the creator-only rule. |
| Editable job tickets (11) | The Designer starter role gains **Jobs: Create & Edit** (role upgrade v4). Eligible jobs: those they created or are assigned to (handler), or all jobs with "view all"; not cancelled; the existing billed/finished locks still apply. Changing the stage through an edit now needs **Jobs: Change Status**. |
| Job billing hold (12) | New permission **Jobs: Billing Hold**. A reason is required. Who set and cleared the hold, and when, is kept and logged. |

## Requirement status

| # | Requirement | Status | Where | Verification |
|---|---|---|---|---|
| 1 | Dashboard collection: India today only, history separate | Done | `PaymentCollectionPanel.tsx`: no day picker on the dashboard; rolls over at IST midnight. History is on `/payment-collections` and Accounts → Daily closing | Browser |
| 2 | Direct payment after approval, with permission checks | Done | "Record payment" in the bill view and the list only when the bill is approved; server refusal in `services/paymentLedger.js` (`INVOICE_NOT_APPROVED`) for payments, allocations and (29 Nov) balance corrections | `bill-approval-workflow.test.js`, `printing-workflow-e2e.test.js`, browser |
| 3 | Receipt: invoice total, paid so far, this payment, balance, method/reference | Done | `routes/payments.js` `receiptSnapshots` (figures as of that payment); `PDFService.paymentReceiptDocument` columns; receipt offered after recording in `CreatePaymentDialog`, the bill view and the list | `receipts-verification-exports.test.js`, `payment-receipts.test.js` |
| 4 | Enter/Tab consistent; no accidental submit or duplicates | Done | `lib/formKeys.ts` on the job, invoice create/edit, job-invoice, quick-job, payment and invoice-payment forms. Removed Enter-on-dialog submit. Idempotency key on invoice create | Browser (Enter in a job field) |
| 5 | Full item names and notes on bill views and PDFs | Done | `ViewInvoiceDialog.tsx` (wrapping, line breaks kept); PDF already wraps | Browser, `invoice-pdf-layout.test.js` |
| 6 | Remove the 50-result cap on item search | Done | `lib/matchItems.ts` (ranked, uncapped); `suggestion-popover.tsx` draws 100 at a time and loads more on scroll or arrow keys | `match-items.test.mjs`, browser (150 of 150) |
| 7 | Design-only bills: GST and PDF | Done | Design charge as the table line on design-only bills, with SAC; `Invoice.designChargeSacCode`; SAC field in the forms | `invoices-quotations.test.js`, rendered PDF |
| 8 | Monthly design-charge reports and exports | Done | `GET /api/reports/design-charges/export` (xlsx/csv/pdf, month or year, bill by bill); Reports → Design charges → Export | `receipts-verification-exports.test.js` |
| 9 | Designers' design charges before GST | Done | `routes/jobs.js /staff/stats` (earlier) | `staff-earnings.test.js` |
| 10 | Printable compact job ticket | Partial — layout built; match to the old software **not verifiable** (see re-audit, 2 Dec) | `services/jobTicketPdf.js`, `GET /api/jobs/:id/pdf` (prices can be hidden for the shop floor); job menu Print/Download | `job-ticket-workflow.test.js`, rendered PDF. *The old-software reference is not in the repo, so the layout is my own compact ruled table. |
| 11 | Designers/authorised users edit eligible jobs (frontend + backend) | Done | Role preset upgrade; `utils/jobAccess.js jobWorkScope` (own and assigned jobs in list, open, edit, print, status); `PUT /api/jobs/:id` stage-change check | `job-ticket-workflow.test.js` |
| 12 | "Not billed / do not invoice" | Done | `Job.billingHold`, `POST /api/jobs/:id/billing-hold`; blocked in invoice create, re-link, quotation conversion and sales-order invoicing; held jobs hidden from "To invoice"; UI pill and menu | Tests, browser |
| 13 | GSTIN, HSN/SAC, GST rate, place of supply with validation | Done | Place of supply selector and reverse charge (`GstSupplyFields.tsx`); fallback to the customer's state; GST slab validation; SAC (6 digits); place of supply on PDF and view. GSTIN checksum already existed | `bill-approval-workflow.test.js` |
| 14 | Designers: read-only bill visibility, ownership and tenant scope | Done | `utils/invoiceScope.js`; Designer preset gains Invoicing: View | Tests |
| 15 | Tabular PDFs for job tickets and invoices | Done | Job ticket grid; invoice PDF now fully ruled (columns kept as the existing layout tests require) | Tests, rendered PDFs |
| 16 | Ordinary users see only their own bills | Done | Existing creator scope kept. Fixed leaks: PDF, print and send now respect No-GST visibility; customer statements need "view all" | Tests |
| 17 | Bulk invoice print/download; quotation bulk kept | Done | Existing merge (`lib/bulkPdf.ts`) now skips bills the login may not download; row checkboxes labelled "Select invoice INV-…". Quotations unchanged | Browser (labels) |
| 18–19 | Customer statement PDF and Excel | Done (existing) | `routes/statements.js`, `StatementDialog.tsx` | `statements.test.js`, new test |
| 20 | (crossed out) | Ignored | — | — |
| 21 | GST statement PDF | Done | `services/gstStatementPdf.js`; `format=pdf` on `/api/gst-reports/export`; button on GST returns | Test |
| 22 | Palette / size entry | **Blocked until the client clarifies** (size entry part done; see re-audit, 2 Dec, for the source wording) | Size entry improved: common print-size presets on "Finished size", and inches are now kept on every line (see 24). "Palette measurement" itself: no field, data or reference for it exists in the code, and the old-software reference was not supplied. It could mean shipping pallets (count/dimensions) or colour palettes (Pantone/spot colours), so no rule was invented. | — |
| 23 | Edit job from the row dropdown only | Done (already) | `Jobs.tsx` | Browser |
| 24 | Inches shown consistently | Done | `dimensionUnit` on job items and invoice lines, `dimension_unit` on quotation lines (carried to the converted invoice). The form, job ticket PDF, invoice and quotation forms, bill view, and invoice and quotation PDFs show inches and sq in. The rate stays per sq ft. | Tests (job → bill, quotation → PDF → invoice) |
| 25 | Edit line amounts consistently | Done | `LinePricingFields.tsx`: the amount before GST is editable and the rate is solved from it (`lib/lineTotal.ts`); the job dialog total incl. GST (earlier) | `line-total.test.mjs` |
| 26 | Printing-team review with audit trail | Done | `routes/invoiceApprovals.js`, `InvoiceApprovalPanel.tsx`, `/bill-review` page, Printing team starter role, activity log | Tests, browser |
| 27 | Mark complete and notify through WhatsApp/email; no false "sent" | Done in code (2 Dec: free text no longer reported as "sent"; approved-template support added). Reliable delivery still needs a Meta-approved template, see below | `POST /api/jobs/:id/notify-ready` gives a real per-channel result; option in Update Status and in the job menu | Test (`not_configured`, no false send) |
| 28 | Place for edits, doubts and remarks | Done | `models/Remark.js`, `routes/remarks.js`, `RemarksPanel.tsx` (bill view and job menu) | Tests, browser |
| 29 | Designer: own bill count and pending count, designers only | Done | `GET /api/invoice-approvals/mine`; Staff dashboard tiles | Tests, browser |
| 30 | Generated / approved / pending for Accounts, Managers, Admin only (API + UI) | Done | `GET /api/invoice-approvals/stats`; dashboard "Bills this month" | Tests, screenshot |
| 31 | Download approved bills only with the download permission, on the PDF endpoint | Done | `utils/invoiceApproval.js pdfAccessProblem` on `/pdf` and `/print-data` | Tests |
| 32 | End-of-day verification | Done | `models/CollectionVerification.js`, `POST /api/payment-accounts/:id/verify-day` (reuses the balance-adjustment logic), `/collection-verification` page | Tests, browser |
| 33 | Receivables opens all unpaid bills; delivery separate from payment | Done | Dashboard link `/invoices?view=unpaid`; the unpaid view's delivery column (existing) | Browser |
| UI | Card/Table toggle, Add Item below the list, receipt after payment, checkboxes kept and labelled | Done | Unchanged or extended as above | Browser |

## Data and migration

`backend/migrations/versions/006-bill-approval-remarks-day-verification.js`:
- Gives every invoice without an approval decision one saying "approved (legacy)", with one System history entry. It also creates the new indexes. Nothing else on the invoice changes.
- "Without a decision" now also covers an invoice the new code re-saved before the migration ran. Mongoose stores those as `approval: { history: [] }`, with no status (found on 29 Nov; see below).
- Reversible: `down()` removes only the records it added. A legacy bill that was reviewed after the migration keeps its trail.
- Not run against staging or production.

The starter role upgrade (`PRESET_VERSION` 4) runs on server start and changes existing businesses' permissions:
- Designer gains Jobs: Create & Edit and Invoicing: View.
- Shop manager gains Invoicing: Approve and Jobs: Billing Hold.
- Accountant gains Invoicing: Approve.

Existing businesses do not get the new "Printing team" starter role automatically. Their admin can create it from Roles.

## Verification round, 29 Nov 2026

Everything ran on a separate MongoDB started for this round (port 27117, data in a scratch folder). That kept it away from the shared local database other sessions use, and away from any hosted database. Browser checks blocked every request that was not to this machine.

### Problems found and fixed

| # | Problem | Severity | Fix | Proof |
|---|---|---|---|---|
| F1 | **Release blocker (existing code):** migration 003 failed when run the way a release runs it (`node scripts/migrate.js up`): "Schema hasn't been registered for model Payment". The run stopped at 003, so 004–006 never ran. Jest did not show it because the app loads every model first. | High | `services/customerFinancials.js` loads its four models with `require` inside the function. 003 itself is unchanged, so its checksum is the same. | New `tests/migrate-cli.test.js` runs the CLI in a fresh process. It fails without the fix and passes with it. |
| F2 | Migration 006 skipped legacy invoices the new code had re-saved before the migration (`approval: { history: [] }`). Those would have had no approval decision or trail. | Medium | 006 now matches `approval.status` missing | Representative-data check below |
| F3 | A pending or rejected bill could still be marked as paid with "Correct balance" (`PATCH /invoices/:id/payment-status`). | Medium | `paymentLedger.correctManualPaid` refuses an increase (409 `INVOICE_NOT_APPROVED`). A decrease is still allowed. | `printing-workflow-e2e.test.js` |
| F4 | The customer portal listed and totalled bills the printing team had not approved. Payment reminders (list, single and bulk) could also be sent for them. Both amount to sending the bill before approval. | Medium | `RELEASED` filter (`utils/invoiceApproval.js`) on the portal invoices and stats and on the reminder lists. A single reminder for an unapproved bill gets 409. | `bill-approval-workflow.test.js` (portal + reminders) |
| F5 | Recurring templates made bills with no approval record, which count as approved. Staff could use them to bypass review. | Medium | Recurring bills get the same `initialApproval(owner)` as a hand-made bill | `bill-approval-workflow.test.js` (recurring) |
| F6 | On the receipt PDF, long summary labels ("Total Paid So Far on These Invoices") printed over the next row. | Low (print) | A summary row grows to fit a wrapped label. One-line rows are unchanged, so other documents keep their layout. | Rendered receipt; `invoice-pdf-layout`, `payment-receipts` pass |
| F7 | Own-records logins saw only jobs they created on the production board, not jobs assigned to them (listed as a follow-up before). | Low | `GET /api/jobs/board` uses `jobWorkScope` | `job-ticket-workflow.test.js` |
| F8 | Client type-check: `receiptNumber` was used without being in two types (12 errors, from another session's receipt-number work). | Low | Optional field added to both types. That session has since returned it from the collections API. | `tsc` |
| F9 | Browser check 23 of 23 needed its script fixed. It had a case mismatch, and new job tickets can no longer start at "completed" (the proof gate). | Script | The script uses case-insensitive matches and moves the job through an authorised proof skip. | 23/23 |

Another session also made the approval activity-log write `await`ed. That fixed an intermittent count in `bill-approval-workflow`; the change is kept.

### Compatibility with the other session's invoice-creation work
- Every Batch 3 hook in `routes/invoices.js` is still present:
  - initial approval
  - billing-hold checks
  - designer read scope
  - PDF access check
  - GST slab, SAC and place-of-supply validation
  - re-review after edit
- The other session's `utils/gstPlace.js` now works out inter-state supply from the customer's state. A Karnataka customer billed by a Kerala business gets IGST only, with nothing set by hand (end-to-end test). The earlier follow-up for #13 is closed.
- All invoice creators set an approval:
  - `POST /invoices`
  - quotation conversion
  - sales-order invoicing
  - recurring (new)

  Walk-in jobs only link an existing bill, and bulk issue only issues.

### Whole printing workflow (`tests/printing-workflow-e2e.test.js`, 14 tests)
The test is run by a front-desk login without approval rights and a "Printing team" login:
1. A job is opened, then a quotation is raised: a 36 × 24 in banner (2 pcs = 12 sq ft × ₹25), 1,000 cards × ₹1.50 at 5%, and a ₹500 design charge at 18%.
2. Production stages: the proof gate blocks the move, staff cannot skip it, and the admin skips it with a reason. The job ticket PDF prints with and without prices.
3. The quotation converts to a draft bill. Exact figures: lines 300 + 1,500, GST 54 + 75, design 500 + 90, CGST 109.50, SGST 109.50, total ₹2,519. A second conversion is refused. The draft is issued and stays "pending".
4. Before approval: no PDF, no payment, no balance correction, and staff cannot approve.
5. The printing team sees it in the queue, raises a doubt and approves it, and the history is recorded. Another business can neither approve nor read it.
6. Quality check, then completed.
7. ₹1,000 by UPI (part paid, balance 1,519). ₹2,000 is refused (`AMOUNT_EXCEEDS_BALANCE`). ₹1,519 in cash (paid, balance 0).
8. Each receipt shows the bill as it was at that payment: 0 → 1,000 → 1,519, then 1,000 → 1,519 → 0. Both receipt PDFs download. Another business gets 404.
9. The approved bill downloads. An own-records login that did not raise it gets 404.
10. Managers see the approval counts; the front desk gets 403.

Also covered:
- An inter-state bill is IGST only: 2,500 + 1,000 design = 3,500, IGST 630, total 4,130.
- A GST rate of 13% and a 4-digit SAC are refused.

The same chain was clicked through in the browser (`run7`, 16/16): Bill Review → approve → Record payment from the list (Enter does not submit; an overpayment is blocked in the form) → "Payment recorded" with receipt no. RCT-2627-0001 and Print/Download → invoice part paid → receipt PDF.

### Migration 006 on representative data
The data covered:
- Two businesses with 80 invoices in every state: draft, sent, part paid, paid, overdue, cancelled, credit-noted, No-GST, inter-state and with a design charge.
- Payments with allocations and jobs.
- One legacy invoice re-saved by the new code.
- Three bills decided by the new code before the migration: pending, rejected and approved.

Migrations 001–005 ran first, through the real runner, then 17/17 checks passed:

| Step | Result |
|---|---|
| plan | Counted 77 undecided invoices, wrote nothing |
| up | Updated exactly 77, including the re-saved one. Validation passed. Index `dataScope_1_approval.status_1_createdAt_-1` and the unique one-per-account-per-day index exist. |
| Data | The 3 decided bills were untouched. Every other field on every invoice was byte-identical, including amounts, status and payments (sum check 237,716.56). |
| re-up | Nothing to run |
| down | Removed 76 legacy records. The one legacy bill reviewed after the migration kept its trail. All other fields were identical to before. |
| re-apply | Applied again (77), and every invoice has a decision again |

The test database was dropped afterwards.

### Test results
- **Backend, full suite on the separate database:**
  - First run: 87 files, 1,245 of 1,248 passed. The 3 failures:
    - `dispatch`: the test used the UTC date and failed every night before 05:30 India time. The other session fixed the test; the server rule was right.
    - `sales-orders` and `bill-approval-workflow`: one-off failures while other sessions were editing pricing and invoice code. They passed on rerun, and the approval one was later traced to the un-awaited log write (now fixed).
  - Second run: 93 files, 1,242 of 1,286 passed. The machine went to sleep during this run (about 20 hours of wall clock), so 42 failures were timeouts in `job-ticket-billing` and `counter-jobs`, and one was a dropped connection in `quotation-editing`. All three pass on their own (11/11, 31/31, 18/18). The remaining failure, in `job-edit-restrictions`, came from another session's proof-gate rule; that session fixed the test (4/4).
  - Final rerun of the 20 most relevant files (Batch 3, workflow, migrations, portal, recurring, receipts and PDFs, invoices, org and tenant isolation, access control, user management, sales orders, dispatch, transaction reliability, collections, customer financials): **471/471 passed**.
- **The 74 failures reported earlier:** they were org-isolation 38, sales-orders 28, vendor-report 2, counter-jobs 2, and one each in bill-approval, product-pricing, server-pagination and transaction-reliability. All came from running while a browser test and other sessions loaded the shared database. On the separate database, none of them repeat.
- **Client:**
  - 51/51 unit tests pass.
  - The production build succeeds with a hosted `VITE_API_URL`. The default build is refused because `.env.local` points at `localhost:4001`; that guard is intended, and the hosting provider must set the variable.
  - Type-check: no errors in Batch 3 files. **3 errors remain in another session's new, untracked pages** `pages/AccountReconciliation.tsx` and `pages/GstinAudit.tsx`, where `<Panel>` is missing `title`. Not mine, and still open.
  - ESLint: 415 errors across the client, all but 3 of them `no-explicit-any`, mostly in existing files. In this round I replaced the `any`s I had added in `Jobs.tsx` and `UpdateStatusDialog.tsx`.
- **Backend lint:** `npm run lint` cannot run because the backend has no ESLint config (this was already so). Instead, all 70 changed or new backend files pass `node --check`, and the app loads.
- **Browser:** `run6` 23/23 (batch screens) and `run7` 16/16 (workflow). No request left the machine and there were no page errors.

### Regression review (UI, API, performance, security, accounting)
- **Security:**
  - Approval rules are enforced on the server for:
    - payments
    - allocations
    - balance corrections
    - PDF and print data
    - email and WhatsApp
    - portal
    - reminders
    - recurring bills
  - Tenant isolation passed every check: org-isolation 38/38, tenant-isolation 141/141, access-control 40/40, plus cross-business 404s in the workflow test.
- **Accounting:**
  - Approval changes no amounts.
  - Migration 006 touches no amounts (checked by sum).
  - Receipts keep the figures of their own payment.
  - Overpayment is refused on the server and in the form.
  - One known rounding effect: GST is rounded per line after a discount is shared out, so a bill can show CGST and SGST a paisa apart (e.g. 67.51 / 67.50 on 750 at 18%). This existed before Batch 3. The pricing owner is keeping it, because changing it would alter totals stored on issued bills.
- **Performance:**
  - New list filters use the new `{dataScope, approval.status, createdAt}` index.
  - The designer read scope adds one indexed job lookup, and only for designers.
  - The production bundle is about the same size as the previous build, and its largest chunk is 558 KB.
- **UI:** checked on screenshots and rendered PDFs. Fixed the receipt label overlap (F6). The invoice PDF shows inches, SAC, place of supply and the full ruled grid.

## WhatsApp dependency (separate from the requirement status)

> **Corrected 2 Dec 2026.** The paragraph below said Meta refuses free text outside the window and Carbon reports the refusal. In fact Meta *accepts* the send (it returns a message ID) and reports the failure later on the status webhook (error 131047, "Re-engagement message"). Carbon was therefore showing "sent" for messages that might never arrive. Fixed on 2 Dec; see the re-audit section.

"Tell the customer it's ready" (#27) sends a free-text WhatsApp message. Meta accepts free text only within 24 hours of the customer's last message. Outside that window Meta refuses it; Carbon reports the refusal and never shows "sent".

For reliable delivery, the business needs an approved WhatsApp **template** for "job ready" in its Meta account, and that template must then be wired into `POST /api/jobs/:id/notify-ready`. Email works as soon as mail is configured.

This is an external dependency (Meta template approval), not a code defect.

## Pending
- **#22 (blocked):** needs the client's reference for "palette measurement" (shipping pallets or colour palettes?) and the old-software reference.
- **#20:** excluded (crossed out in the brief).
- **Approval rules:** kept as built until the client confirms, in particular blocking payment, sending and customer visibility until approval.
- ~~**Another session's work:** the 3 client type errors in the new `AccountReconciliation` / `GstinAudit` pages.~~ Fixed 2 Dec (Panel titles added).
- **Release steps** (not done; need authorisation):
  - commit
  - back up the database
  - set the hosted `VITE_API_URL`
  - run `node scripts/migrate.js plan`, then `up`, against staging, then production (`--allow-remote` only for that approved run)
  - create the "Printing team" role in existing businesses

## Verdict

**Batch 3 code: GO for staging.** All actionable Batch 3 items are done and verified, including the whole quotation → receipt workflow, accounting figures, permissions, tenant isolation and migration 006 (apply, roll back, re-apply).

**Production: NO-GO until:**
1. the client confirms the approval rules;
2. ~~the other session's 3 client type errors are fixed;~~ done 2 Dec;
3. migrations 001–006 have been run on a staging copy through the CLI, with the F1 fix included;
4. the release is committed and backed up, with authorisation.

#22 stays blocked and does not hold up release.

## Re-audit, 2 Dec 2026

The 33 requirements were checked against the code as it stands today, not against the status column above. Nothing was committed, deployed, migrated or run against a hosted database. Tests ran on a separate MongoDB (port 27117, data in a scratch folder), not the shared local one.

### Code presence (all 33)
For every requirement, the file, route or function the table names exists and does what the row says: 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18–19, 21, 23, 24, 25, 26, 28, 29, 30, 31, 32 and 33. #20 is excluded, as before. The behaviour of 2, 3, 11–14, 16, 24, 26 and 29–31 is also exercised by the suites listed under tests, which all pass. 1, 4, 5, 6, 17, 23 and 33 are UI behaviours; this round checked their code but did not open them in a browser again.

### TypeScript errors (fixed)
`pages/AccountReconciliation.tsx` (2) and `pages/GstinAudit.tsx` (1) passed `<Panel>` without its required `title`:
- AccountReconciliation: the first panel is now "Findings", with a count once the report has loaded. The loose `<h2>Audit trail</h2>` above the second panel became that panel's title, so the page no longer shows two headings for one panel.
- GstinAudit: the panel is now "Customers to check", with the filtered count.

`tsc --noEmit -p tsconfig.app.json` now reports no errors.

### #10 Job ticket: what was checked and what cannot be
The source brief says "Provide a job-ticket view in the style of the old software". No copy of the old software's ticket exists in the repository, the docs, or the earlier sessions' material. That means the following **cannot be verified and no match is claimed**:
- paper size (A4 now; the old ticket may have been A5 or half-sheet);
- field order and grouping;
- which fields the old ticket had that Carbon lacks, or the reverse;
- logo or letterhead placement, fonts and line weights;
- whether it had copies or tear-offs (office / shop floor / customer);
- what "#22 palette measurement" referred to on it.

What was checked (rendered and inspected):
- the A4 ruled layout with prices and without;
- long notes wrap;
- inch sizes show as total inches with sq in (sq ft);
- the design charge line with its SAC;
- "Not billed" shows in the details;
- sign-off boxes.

**Defect found and fixed:** the ticket left out production details the job already stores. Sales orders save GSM, printing method, finishing, imposition, artwork ref, production notes and additional processes. For an order with several lines, the specs of each line (`printSpecs.lines`) were never printed, and the ticket said only "Paper / stock: 2 items".

`services/jobTicketPdf.js` now prints:
- a production row (GSM, printing method, finishing, imposition, artwork ref), only when at least one is set;
- a "Line specifications" table for multi-line orders (product and notes, qty, size, paper/GSM, printing/colours, lamination/finishing, imposition/sheets);
- production notes under Instructions.

A job without these fields prints exactly as before. Covered by `tests/job-ticket-pdf-content.test.js`.

To close #10, the client needs to send a photo or scan of an old ticket. The layout can then be matched field by field.

### #22 "Palette measurement": evidence and the question to ask
- **Source wording** (the consolidated brief made from the handwritten notes): "22. Job-ticket palette measurement: Increase the palette measurement/size in the job ticket. (Exact intended measurement is unclear in the handwriting.)" Its "Clarifications to Confirm" section repeats that the exact meaning must be confirmed.
- **In the code**, "palette" or "pallet" appears nowhere except this report. No field, data or reference exists for it.
- **Correction to the earlier guesses** (shipping pallets or colour palettes): the item says *in the job ticket* and *increase … size*. So it may also be a layout request: make a box on the printed ticket bigger, for example the "Size" column (13% of the width) or "Finished size" in the print specification. It may also be a mis-read word ("plate", "panel", "paper").

No field or measurement was invented. The client needs to answer: *"On the job ticket, what should be bigger: (a) a box on the printed ticket (which one), (b) a measurement you want to record (what is it, and in which unit), or (c) something else? A photo of the handwritten note, or of the old ticket, would settle it."*

### #27 Job-ready WhatsApp: what was wrong, what was built, what is still needed
**Finding:** `POST /api/jobs/:id/notify-ready` sent free text and reported "sent" whenever Meta returned a message ID. Outside the 24-hour customer-service window, Meta still returns an ID and then fails the message on the status webhook with 131047. Nothing listened for that on jobs. This was a false "sent", which #27 forbids.

**Built (no credentials or approval needed):**
- **Template choice.** New `Settings.jobReadyNotification` (template name, language, variable mapping).
  - `GET` and `POST /api/whatsapp/settings/job-ready-template`. The POST needs "Settings: Edit".
  - Saving checks the template on the connected Meta account: it must exist in that language, be APPROVED, and have every body variable mapped to a job value (customer name, job title, job number, business name).
  - An empty name goes back to free text.
- **Starter template `job_ready`** (UTILITY): "Hi {{1}}, your order {{2}} (job {{3}}) is complete and ready. …". It can be submitted from the WhatsApp page ("Templates the ERP sends") or with `scripts/createWhatsAppTemplates.js`.
- **notify-ready**:
  - With a template chosen, it sends that template with the job's values and reports `sent` (via template). A typed message then goes by email only, and the result says so.
  - Without one, it sends free text and reports `accepted` with the 24-hour caveat, never `sent`.
  - If Meta refuses the send outright, the result is `failed` (502), as before.
- **Delivery tracking.**
  - Every WhatsApp notice is kept on the job (`Job.readyNotices`, the last 10).
  - The webhook moves a notice to delivered or read, or to failed. A 131047 failure is shown as "customer has not messaged you in the last 24 hours; choose a job-ready template".
  - A failure is never overwritten by a later status.
  - Payment-reminder status updates work as before.
- **UI.**
  - The WhatsApp page has a "Job-ready notices" picker that lists approved templates and maps variables for a custom one.
  - "Tell the customer it's ready" shows whether WhatsApp will use a template or free text, and the last notice with its delivery status.
  - "Accepted" is shown as "delivery not confirmed", including in the Update Status toast.
- Tests: `tests/job-ready-whatsapp.test.js` (12, Meta mocked).

**Still needed (external):**
1. WhatsApp Business connected for the business.
2. Submit `job_ready` (or the business's own template) and wait for Meta to approve it.
3. Choose it under WhatsApp → Job-ready notices.
4. In Meta's app settings, subscribe the webhook to `messages` and set `FACEBOOK_APP_SECRET` on the server. Without the webhook, notices stay "accepted" or "sent" and are never confirmed.

**Data and release notes:**
- `Job.readyNotices` and `Settings.jobReadyNotification` are new optional fields. No migration is needed and existing records are unchanged.
- A sparse index on `readyNotices.messageId` is built when the server starts (autoIndex).

### Tests run (2 Dec)
- Client:
  - `tsc --noEmit -p tsconfig.app.json`: 0 errors.
  - Unit tests: 51/51.
  - ESLint on the changed files: no new findings. The remaining `no-explicit-any` errors are on lines that were already there.
- Backend (separate DB): 23 suites, **461/461 passed**:
  - new: job-ready-whatsapp, job-ticket-pdf-content;
  - job-ticket-workflow, job-ticket-billing, job-ticket-gst, job-edit-restrictions, job-visibility, job-delivery-status, job-pieces, job-paper-sheets;
  - sales-orders, printing-workflow-e2e, production-fixes, access-control, tenant-isolation, gstin-audit, reconciliation, reconciliation-relink;
  - bill-approval-workflow, proofs, invoice-pdf-layout, migrate-cli, subscription-payments.
- Not done this round: a browser click-through of the new WhatsApp picker and notify dialog, and a full backend suite run.

