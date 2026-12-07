import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { createRequire } from "node:module";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { signIn, api, E2E_DB, API } from "./ui-helpers";

/**
 * Record payment → invoice allocation, in a real browser against the real API
 * and the isolated e2e database. Money moves through the screens (Payments →
 * Record payment, the Allocate dialog, the row actions); the API is only used
 * to read back what was stored and to probe refusals the screens cannot send.
 */
const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0 })}`;
const S: Record<string, any> = {};
let token = "";
const errors: string[] = [];

async function seed() {
  const req = createRequire(path.join(process.cwd(), "..", "backend", "package.json"));
  process.env.NODE_ENV = "test";
  const mongoose = req("mongoose");
  await mongoose.connect(E2E_DB);
  const User = req("./src/models/User");
  const make = req("./tests/helpers/factories");
  const admin = await User.findOne({ email: "e2e-admin@example.test" });
  const cust = await make.customer(admin, { name: "Flow Co", phone: "9000000011" });
  const other = await make.customer(admin, { name: "Other Co", phone: "9000000012" });
  const mk = (customer: any, n: number, extra = {}) => make.invoice(admin, customer, { lines: [{ amount: n, rate: 18 }], ...extra });
  const ids: Record<string, string> = {};
  for (const [no, amt] of [["F1", 1000], ["F2", 2000], ["F3", 500], ["F4", 500], ["F5", 500]] as const) ids[no] = String((await mk(cust, amt, { invoiceNumber: no }))._id);
  ids.PEND = String((await mk(cust, 300, { invoiceNumber: "F-PEND", approval: { status: "pending" } }))._id);
  // An older record whose stored balance was never written (the picker used to drop it).
  const legacy = await mk(cust, 400, { invoiceNumber: "F-LEGACY" });
  await mongoose.connection.collection("invoices").updateOne({ _id: legacy._id }, { $unset: { balanceAmount: "" } });
  const legacy0 = await mk(cust, 200, { invoiceNumber: "F-LEGACY0" });
  await mongoose.connection.collection("invoices").updateOne({ _id: legacy0._id }, { $set: { balanceAmount: 0 } });
  ids.OTHER = String((await mk(other, 100, { invoiceNumber: "O-1" }))._id);
  await mongoose.disconnect();
  return { customerId: String(cust._id), otherId: String(other._id), ids };
}

async function invoice(request: APIRequestContext, id: string) {
  const r = await api(request, token, "get", `/invoices/${id}`);
  return r.data.invoice;
}
async function expectInvoice(request: APIRequestContext, no: string, want: { paid: number; balance: number; paymentStatus: string }) {
  const i = await invoice(request, S.ids[no]);
  expect({ paid: i.paidAmount, balance: i.balanceAmount, paymentStatus: i.paymentStatus }, no).toEqual(want);
}

async function openRecord(page: Page) {
  await page.goto("/payments");
  await page.getByRole("button", { name: /record payment/i }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.locator("#pay-customer").click();
  await page.getByPlaceholder(/search customer/i).last().fill("Flow Co");
  await page.getByRole("option", { name: /Flow Co/ }).click();
  await expect(dlg.locator("#pay-invoice")).toBeEnabled();
  return dlg;
}

/** Record a payment through the dialog. `invoice` null = advance. Returns the dialog's allocation note. */
async function record(page: Page, opts: { invoice: string | null; amount?: number }) {
  const dlg = await openRecord(page);
  if (opts.invoice) {
    await dlg.locator("#pay-invoice").click();
    await page.getByRole("option", { name: new RegExp(`^${opts.invoice} —`) }).click();
    await expect(dlg.locator("#pay-invoice")).toContainText(opts.invoice);
  }
  if (opts.amount !== undefined) await dlg.locator("#pay-amount").fill(String(opts.amount));
  const note = (await dlg.getByTestId("allocation-note").textContent().catch(() => "")) || "";
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/payments") && r.request().method() === "POST"),
    dlg.getByRole("button", { name: /^record payment$/i }).click()
  ]);
  expect(res.status()).toBe(201);
  const payment = (await res.json()).data.payment;
  // Receipt dialog, then close it.
  await expect(page.getByRole("dialog").filter({ hasText: "Payment recorded" })).toBeVisible();
  await page.keyboard.press("Escape");
  return { payment, note };
}

test.beforeEach(async ({ page }, info) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  if (!info.title.startsWith("0 ")) token = await signIn(page);
  if (!S.cashId && token) S.cashId = (await api(page.request, token, "get", "/payment-accounts")).data.accounts[0]._id;
});
test.afterEach(() => expect(errors, "uncaught browser errors").toEqual([]));
test.describe.configure({ mode: "serial" });

test("0 setup", async ({ page }) => {
  Object.assign(S, await seed());
  void page;
});

test("1 picker lists every payable invoice with total/paid/outstanding; legacy and pending bills included", async ({ page }) => {
  const dlg = await openRecord(page);
  await dlg.locator("#pay-invoice").click();
  const options = await page.getByRole("option").allInnerTexts();
  const text = options.join("|");
  for (const n of ["F1", "F2", "F3", "F4", "F5", "F-LEGACY —", "F-LEGACY0"]) expect(text, n).toContain(n);
  expect(text).not.toContain("O-1"); // another customer's bill
  expect(text).toContain(`F-LEGACY — ${money(472)} due`); // 400 + 18%
  expect(text).toContain(`F-LEGACY0 — ${money(236)} due`);
  const pend = page.getByRole("option", { name: /F-PEND/ });
  await expect(pend).not.toHaveAttribute("aria-disabled", "true");
  await page.getByRole("option", { name: /^F2 —/ }).click();
  const summary = dlg.getByTestId("invoice-summary");
  await expect(summary).toContainText(money(2360));
  await expect(dlg.locator("#pay-amount")).toHaveValue("2360");
  await page.screenshot({ path: "e2e-results/payment-1-picker.png" });
});

test("2 the chosen invoice survives loading, other fields and a slow earlier customer search", async ({ page }) => {
  // Make the *first* customer's invoice list arrive after the second one's.
  await page.route("**/api/invoices?*", async (route) => {
    if (route.request().url().includes(S.otherId)) return route.continue();
    if (route.request().url().includes(S.customerId) && !S.fast) { S.fast = true; await new Promise((r) => setTimeout(r, 1500)); }
    return route.continue();
  });
  await page.goto("/payments");
  await page.getByRole("button", { name: /record payment/i }).first().click();
  const dlg = page.getByRole("dialog");
  const pick = async (name: string) => {
    await dlg.locator("#pay-customer").click();
    await page.getByPlaceholder(/search customer/i).last().fill(name);
    await page.getByRole("option", { name: new RegExp(name) }).click();
  };
  await pick("Flow Co");
  await pick("Other Co"); // while Flow Co's slow list is still in flight
  await expect(dlg.locator("#pay-invoice")).toBeEnabled();
  await page.waitForTimeout(2000);
  await dlg.locator("#pay-invoice").click();
  const texts = (await page.getByRole("option").allInnerTexts()).join("|");
  expect(texts).toContain("O-1");
  expect(texts).not.toContain("F1 —"); // the slow reply for the previous customer was dropped
  await page.getByRole("option", { name: /^O-1 —/ }).click();
  // Editing every other field leaves the invoice selected.
  await dlg.locator("#pay-ref").fill("REF-1");
  await dlg.locator("#pay-notes").fill("n");
  await dlg.locator("#pay-date").fill("2026-12-01");
  await expect(dlg.locator("#pay-invoice")).toContainText("O-1");
  await page.unroute("**/api/invoices?*");
});

test("3 full payment: amount fills itself, invoice paid, balance 0", async ({ page, request }) => {
  const { payment } = await record(page, { invoice: "F1" });
  expect(payment.amount).toBe(1180);
  expect(payment.allocations).toHaveLength(1);
  expect(payment.allocations[0].invoiceId).toBe(S.ids.F1);
  expect(payment.unallocatedAmount).toBe(0);
  await expectInvoice(request, "F1", { paid: 1180, balance: 0, paymentStatus: "paid" });
  const i = await invoice(request, S.ids.F1);
  expect(i.status).toBe("paid");
});

test("4 partial then multiple payments on one invoice; the picker shows the new outstanding each time", async ({ page, request }) => {
  const a = await record(page, { invoice: "F2", amount: 1000 });
  expect(a.note).toContain(`${money(1360)} will remain due`);
  await expectInvoice(request, "F2", { paid: 1000, balance: 1360, paymentStatus: "partial" });
  const dlg = await openRecord(page);
  await dlg.locator("#pay-invoice").click();
  await expect(page.getByRole("option", { name: /^F2 —/ })).toContainText(money(1360)); // reopened picker reflects it at once
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await record(page, { invoice: "F2", amount: 360 });
  await expectInvoice(request, "F2", { paid: 1360, balance: 1000, paymentStatus: "partial" });
  await record(page, { invoice: "F2" }); // amount fills with the 1,000 left
  await expectInvoice(request, "F2", { paid: 2360, balance: 0, paymentStatus: "paid" });
  const list = await api(request, token, "get", `/payments?customerId=${S.customerId}&limit=50`);
  const forF2 = list.data.payments.filter((p: any) => p.allocations.some((x: any) => x.invoiceId === S.ids.F2));
  expect(forF2.map((p: any) => p.amount).sort((x: number, y: number) => x - y)).toEqual([360, 1000, 1000]);
});

test("5 advance: stored on account, invoices untouched, shown as on account", async ({ page, request }) => {
  const { payment, note } = await record(page, { invoice: null, amount: 500 });
  expect(note).toContain("advance");
  expect(payment.allocations).toHaveLength(0);
  expect(payment.unallocatedAmount).toBe(500);
  S.advance = payment;
  await expectInvoice(request, "F3", { paid: 0, balance: 590, paymentStatus: "pending" });
  await page.goto("/payments");
  const row = page.getByRole("row").filter({ hasText: payment.receiptNumber });
  await expect(row).toContainText("On account");
  await expect(page.getByText(/not yet applied/)).toBeVisible();
  await page.screenshot({ path: "e2e-results/payment-5-advance.png" });
});

test("6 allocate the advance later from the Payments list; no duplicate or excess allocation", async ({ page, request }) => {
  await page.goto("/payments");
  const row = page.getByRole("row").filter({ hasText: S.advance.receiptNumber });
  await row.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("menuitem", { name: /Allocate to invoices/ }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("F3");
  // The invoice's own row: type the amount.
  await expect(dlg.getByLabel("Amount for F-PEND")).toBeDisabled();
  await dlg.getByLabel("Amount for F3", { exact: true }).fill("300");
  await dlg.getByRole("button", { name: /^save allocations/i }).click();
  await expect(dlg).toBeHidden();
  await expectInvoice(request, "F3", { paid: 300, balance: 290, paymentStatus: "partial" });
  const p = (await api(request, token, "get", `/payments/${S.advance._id}`)).data.payment;
  expect(p.allocatedAmount).toBe(300);
  expect(p.unallocatedAmount).toBe(200);
  // Probes the screen cannot send.
  const dup = await api(request, token, "put", `/payments/${S.advance._id}/allocations`, { allocations: [{ invoiceId: S.ids.F3, amount: 100 }, { invoiceId: S.ids.F3, amount: 100 }] });
  expect(dup.status).toBe(400);
  expect(dup.body.code).toBe("DUPLICATE_ALLOCATION");
  const over = await api(request, token, "put", `/payments/${S.advance._id}/allocations`, { allocations: [{ invoiceId: S.ids.F3, amount: 300 }, { invoiceId: S.ids.F4, amount: 300 }] });
  expect(over.status).toBe(400);
  expect(over.body.code).toBe("ALLOCATION_EXCEEDS_PAYMENT");
  const same = await api(request, token, "put", `/payments/${S.advance._id}/allocations`, { allocations: [{ invoiceId: S.ids.F3, amount: 300 }] });
  expect(same.status).toBe(200); // sending the same list again changes nothing
  await expectInvoice(request, "F3", { paid: 300, balance: 290, paymentStatus: "partial" });
  const wrong = await api(request, token, "put", `/payments/${S.advance._id}/allocations`, { allocations: [{ invoiceId: S.ids.OTHER, amount: 50 }] });
  expect(wrong.status).toBe(400);
  expect(wrong.body.code).toBe("WRONG_CUSTOMER");
  const pend = await api(request, token, "put", `/payments/${S.advance._id}/allocations`, { allocations: [{ invoiceId: S.ids.PEND, amount: 50 }] });
  expect(pend.status).toBe(200);
  await expectInvoice(request, "PEND", { paid: 50, balance: 304, paymentStatus: "partial" });
});

test("7 overpayment: the invoice is cleared and the excess stays on account", async ({ page, request }) => {
  const { payment, note } = await record(page, { invoice: "F4", amount: 700 });
  expect(note).toContain(`${money(110)} is kept on the customer's account`.replace("110", "110"));
  expect(payment.amount).toBe(700);
  expect(payment.allocatedAmount).toBe(590);
  expect(payment.unallocatedAmount).toBe(110);
  await expectInvoice(request, "F4", { paid: 590, balance: 0, paymentStatus: "paid" });
  S.over = payment;
  // The server refuses to push an invoice past its balance whatever the client sends.
  const raw = await api(request, token, "post", "/payments", { customerId: S.customerId, amount: 1000, paymentMethod: "cash", paymentAccountId: S.cashId, allocations: [{ invoiceId: S.ids.F5, amount: 1000 }] });
  expect(raw.status).toBe(400);
  expect(raw.body.code).toBe("AMOUNT_EXCEEDS_BALANCE");
  await expectInvoice(request, "F5", { paid: 0, balance: 590, paymentStatus: "pending" });
});

test("8 cancel, fail, reverse and delete put the money back on the invoice", async ({ page, request }) => {
  const act = async (label: RegExp) => {
    await page.goto("/payments");
    const row = page.getByRole("row").filter({ hasText: S.over.receiptNumber });
    await row.getByRole("button", { name: /Actions for/ }).click();
    const saved = /Delete/.test(String(label)) ? null : page.waitForResponse((r) => /\/api\/payments\/[0-9a-f]{24}$/.test(r.url()) && r.request().method() === "PUT");
    await page.getByRole("menuitem", { name: label }).click();
    if (saved) expect((await saved).status()).toBe(200);
  };
  await act(/Mark failed/);
  await expect(page.getByText("Payment marked failed")).toBeVisible();
  await expectInvoice(request, "F4", { paid: 0, balance: 590, paymentStatus: "pending" });
  await act(/Mark received/);
  await expect(page.getByText("Payment marked completed")).toBeVisible();
  await expectInvoice(request, "F4", { paid: 590, balance: 0, paymentStatus: "paid" });
  await act(/Cancel payment/);
  await expect(page.getByText("Payment marked cancelled")).toBeVisible();
  await expectInvoice(request, "F4", { paid: 0, balance: 590, paymentStatus: "pending" });
  await act(/Mark received/);
  await expectInvoice(request, "F4", { paid: 590, balance: 0, paymentStatus: "paid" });
  await act(/Mark refunded/);
  await expectInvoice(request, "F4", { paid: 0, balance: 590, paymentStatus: "pending" });
  await act(/Mark received/);
  await act(/Delete payment/);
  await page.getByRole("alertdialog").getByRole("button", { name: /delete/i }).click();
  await expect(page.getByText("Payment deleted", { exact: true })).toBeVisible();
  await expectInvoice(request, "F4", { paid: 0, balance: 590, paymentStatus: "pending" });
});

test("9 duplicate submission: a double click and a replayed key record one payment", async ({ page, request }) => {
  const before = (await api(request, token, "get", `/payments?customerId=${S.customerId}&limit=100`)).data.pagination.totalPayments;
  const dlg = await openRecord(page);
  await dlg.locator("#pay-invoice").click();
  await page.getByRole("option", { name: /^F5 —/ }).click();
  await dlg.locator("#pay-amount").fill("100");
  const posts: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/api/payments") && r.method() === "POST") posts.push(r.postData() || ""); });
  const btn = dlg.getByRole("button", { name: /^record payment$/i });
  await btn.dblclick();
  await page.waitForTimeout(1500);
  const after = (await api(request, token, "get", `/payments?customerId=${S.customerId}&limit=100`)).data.pagination.totalPayments;
  expect(after - before).toBe(1);
  await expectInvoice(request, "F5", { paid: 100, balance: 490, paymentStatus: "partial" });
  // Same key, same body → the original; different body → refused.
  const body = { customerId: S.customerId, amount: 50, paymentMethod: "cash", paymentAccountId: S.cashId, allocations: [{ invoiceId: S.ids.F5, amount: 50 }], idempotencyKey: "dup-key-12345" };
  const first = await api(request, token, "post", "/payments", body);
  const again = await api(request, token, "post", "/payments", body);
  expect(first.status).toBe(201);
  expect(again.body.replayed).toBe(true);
  expect(again.data.payment._id).toBe(first.data.payment._id);
  const other = await api(request, token, "post", "/payments", { ...body, amount: 60, allocations: [{ invoiceId: S.ids.F5, amount: 60 }] });
  expect(other.status).toBe(409);
  await expectInvoice(request, "F5", { paid: 150, balance: 440, paymentStatus: "partial" });
});

test("10 reconciliation script: read-only report finds the stale balances; the approved repair makes every figure agree", async ({ page, request }) => {
  const backend = path.join(process.cwd(), "..", "backend");
  const run = (...args: string[]) => execFileSync("node", ["scripts/reconcileInvoicePayments.js", "--out", path.join(process.cwd(), "e2e-results", "reconcile"), ...args], { cwd: backend, env: { ...process.env, MONGODB_URI: E2E_DB }, encoding: "utf8" });
  const stat = async () => (await api(request, token, "get", "/invoices/stats/views")).data.stats.outstanding as number;
  const list = async () => ((await api(request, token, "get", "/invoices?limit=100&view=unpaid")).data.invoices as any[]).reduce((s, i) => s + i.balanceAmount, 0);
  const before = await stat();
  const listed = await list();
  expect(listed - before).toBeCloseTo(708, 2); // F-LEGACY 472 + F-LEGACY0 236 are missing from the stored-balance total
  const report = run();
  expect(report).toContain("READ ONLY");
  expect(report).toContain("BALANCE_FIELD_STALE");
  expect(await stat()).toBe(before); // the report changed nothing
  run("--apply");
  expect(await stat()).toBeCloseTo(listed, 2);
});

test("11 invoices page, dashboard and customer figures agree", async ({ page, request }) => {
  const list = (await api(request, token, "get", `/invoices?customerId=${S.customerId}&limit=100`)).data.invoices as any[];
  const owed = list.filter((i) => !["draft", "cancelled", "refunded"].includes(i.status));
  // Invoice rows: balance is always total − paid.
  for (const i of owed) expect(i.balanceAmount, i.invoiceNumber).toBeCloseTo(i.totalAmount - i.paidAmount, 2);
  const outstanding = owed.reduce((s, i) => s + i.balanceAmount, 0);
  const cust = (await api(request, token, "get", `/customers/${S.customerId}`)).data.customer.financials;
  // Customer outstanding = invoices' balances less unapplied money on account (legacy rows are repaired by the list only).
  expect(cust.paymentsReceived).toBeGreaterThan(0);
  const payments = (await api(request, token, "get", `/payments?customerId=${S.customerId}&limit=100`)).data;
  const advance = payments.summary.onAccount.amount;
  // Invoices page shows the same statuses.
  await page.goto("/invoices");
  await page.getByPlaceholder(/search invoice no/i).fill("F5");
  const f5 = page.getByRole("row").filter({ hasText: "F5" }).first();
  await expect(f5).toContainText(/Part paid/i);
  await page.getByPlaceholder(/search invoice no/i).fill("F1");
  await expect(page.getByRole("row").filter({ hasText: "F1" }).first()).toContainText(/Paid/);
  await page.screenshot({ path: "e2e-results/payment-10-invoices.png" });
  // Dashboard dues widget total equals the invoice stats' outstanding.
  const stats = (await api(request, token, "get", "/invoices/stats/views")).data.stats;
  await page.goto("/");
  const widget = page.locator("section,div").filter({ hasText: /Payment dues/ }).filter({ hasText: /outstanding/ }).last();
  await expect(widget).toContainText(`₹${Math.round(stats.outstanding).toLocaleString("en-IN")}`);
  await page.screenshot({ path: "e2e-results/payment-11-dashboard.png" });
  console.log("customer outstanding (financials):", cust.outstanding, "list outstanding:", outstanding, "advance:", advance, "dashboard stats outstanding:", stats.outstanding);
  expect(Math.round(cust.outstanding * 100)).toBe(Math.round((outstanding - advance) * 100));
});
void API;
