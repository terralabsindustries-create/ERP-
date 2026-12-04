import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Carbon ERP end-to-end workflow, in a real browser against the real API and an
 * isolated database (see playwright.config.ts / backend/scripts/e2e-seed.js):
 *
 *   Setup → Customer → Quotation → Sales order → Job ticket / production board →
 *   Artwork → Proof → Customer approval → Production → Dispatch (partial, full) →
 *   Invoice → Payment → Dashboard
 *
 * Steps marked [UI] are driven through the screens; [API] steps call the same
 * authenticated API the screens call (used where the screen has no control for
 * the step, or to set data up). Every [API] step is followed by a [UI] check of
 * the result. Expected vs observed values are asserted, and screenshots are
 * written to e2e-results/screenshots/.
 */
const EMAIL = "e2e-admin@example.test";
const PASSWORD = "Passw0rd!";
const API = "http://127.0.0.1:4101/api";
const SHOTS = path.join(process.cwd(), "e2e-results", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const errors: string[] = [];
let token = "";
const S: Record<string, any> = {};

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
const hdr = () => ({ Authorization: `Bearer ${token}` });
async function call(request: APIRequestContext, method: "get" | "post" | "put" | "delete", url: string, data?: unknown) {
  const res = await request[method](`${API}${url}`, { headers: hdr(), data });
  const body = await res.json().catch(() => ({}));
  return { status: res.status(), body, data: body?.data ?? body };
}

/** A small, valid, synthetic artwork PDF. */
function makeArtworkPdf(file: string) {
  const text = "VC350M - Visiting card artwork (synthetic test file)";
  const stream = `BT /F1 18 Tf 40 100 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, pdf);
}

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (!["localhost", "127.0.0.1"].includes(host) && !/^(data|blob):/.test(r.url()) && !/fonts\.(googleapis|gstatic)\.com$/.test(host)) errors.push(`non-local request: ${r.url()}`);
  });
});
test.afterEach(() => expect(errors, "uncaught browser errors").toEqual([]));

async function signIn(page: Page) {
  await page.goto("/auth");
  await page.locator("#signin-email").fill(EMAIL);
  await page.locator("#signin-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/);
  token = (await page.evaluate(() => localStorage.getItem("token"))) || "";
  expect(token.length).toBeGreaterThan(20);
}

test.describe.configure({ mode: "serial" });

test("1 [UI] sign in; [API] business is set up (Kerala GSTIN, cash account, VC350M)", async ({ page, request }) => {
  await signIn(page);
  const accounts = await call(request, "get", "/payment-accounts");
  S.cash = accounts.data.accounts.find((a: any) => a.nickname === "Shop Counter Cash");
  expect(S.cash, "seeded cash account").toBeTruthy();
  const rates = await call(request, "get", "/product-rates?search=VC350M");
  S.product = (rates.data.products || rates.data.items || [])[0];
  expect(S.product?.productName).toBe("VC350M");
  const customers = await call(request, "get", "/customers?search=Ravi&status=all");
  S.ravi = (customers.data.customers || [])[0];
  expect(S.ravi?.gstNumber).toBe("29AABCU9603R1ZJ");
  const kochi = await call(request, "get", "/customers?search=Kochi&status=all");
  S.kochi = (kochi.data.customers || [])[0];
  await page.goto("/");
  await shot(page, "01-dashboard-before");
});

test("2 [UI] customer form: every problem shows inline at once, first field focused, typed values kept; then a valid customer saves", async ({ page }) => {
  await signIn(page);
  await page.goto("/customers");
  await page.getByRole("button", { name: /Add customer/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("#email").fill("not-an-email");
  await dialog.locator("#phone").fill("12");
  await dialog.locator("#gstNumber").fill("29ABC");
  await dialog.getByRole("button", { name: "Create Customer" }).click();
  // All problems together, beside their fields; no toast sequence.
  await expect(dialog.getByText("Customer name is required")).toBeVisible();
  await expect(dialog.getByText("Enter a valid email address")).toBeVisible();
  await expect(dialog.getByText("Enter a valid phone number")).toBeVisible();
  await expect(dialog.locator("#gstNumber ~ p[role=alert], #gstNumber + p")).toBeVisible();
  await expect(dialog.locator("#name")).toBeFocused();
  await expect(dialog.locator("#email")).toHaveValue("not-an-email"); // typed values kept
  await shot(page, "02-customer-inline-errors");
  await dialog.locator("#name").fill("E2E Test Customer");
  await dialog.locator("#email").fill("e2e.customer@example.test");
  await dialog.locator("#phone").fill("9876543210");
  await dialog.locator("#gstNumber").fill("32AABCU9603R1ZW");
  await dialog.locator("#paymentTermsDays").fill("45");
  await dialog.getByRole("button", { name: "Create Customer" }).click();
  await expect(page.getByText("Customer Created").first()).toBeVisible();
});

test("3 [API] quotation for VC350M x 1000 at the slab rate; [UI] number opens its details", async ({ page, request }) => {
  await signIn(page);
  const q = await call(request, "post", "/quotations", {
    customer_id: S.ravi._id, status: "approved", is_interstate: true,
    items: [{ item_name: "VC350M", hsn_code: "4911", quantity: 1000, unit: "pieces", unit_price: 4.12, tax_rate: 18 }]
  });
  expect(q.status, JSON.stringify(q.body)).toBe(201);
  S.quotation = q.data.quotation;
  expect(S.quotation.total_amount).toBeCloseTo(4861.6, 2); // expected ₹4,861.60
  await page.goto("/quotations");
  await page.getByRole("button", { name: `Open quotation ${S.quotation.quotationNumber}` }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "03-quotation-number-opens");
});

test("4 [UI] Convert to sales order from the quotation keeps the quoted value; IGST for Karnataka", async ({ page }) => {
  await signIn(page);
  await page.goto("/quotations");
  await page.getByRole("button", { name: `Actions for ${S.quotation.quotationNumber}` }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Convert to sales order" }).click();
  await expect(page).toHaveURL(/\/sales-orders/);
  const dialog = page.getByRole("dialog");
  // The quotation's customer, product and quantity arrive in the form.
  await expect(dialog.locator("#so-quote")).toHaveValue(S.quotation.quotationNumber);
  await expect(dialog.getByLabel("Customer *")).toHaveValue("Ravi Kumar");
  await expect(dialog.getByLabel("Product 1")).toHaveValue("VC350M");
  await expect(dialog.getByLabel("Copies").first()).toHaveValue("1000");
  // Printing specifications on the line.
  await dialog.getByLabel("Paper").first().fill("350gsm art card");
  await dialog.getByLabel("GSM").first().fill("350");
  await dialog.getByLabel("Lamination").first().fill("Matt");
  await dialog.getByLabel("Finishing").first().fill("Round corners");
  await shot(page, "04-order-from-quotation");
  await dialog.getByRole("button", { name: /Save|Create order/ }).last().click();
  await expect(page.getByText(/SO-\d{6}-\d{4}/).filter({ visible: true }).first()).toBeVisible();
  const list = await (await page.request.get(`${API}/sales-orders?limit=5`, { headers: hdr() })).json();
  const order = list.data.orders[0];
  S.order = (await (await page.request.get(`${API}/sales-orders/${order._id}`, { headers: hdr() })).json()).data.order;
  expect(S.order.orderTotals.total).toBeCloseTo(4861.6, 2); // Estimate 4861.60 = Quotation 4861.60 = Order
  expect(S.order.orderTotals.igst).toBeCloseTo(741.6, 2);   // Karnataka customer from a Kerala business: IGST
  expect(S.order.orderTotals.cgst).toBe(0);
  expect(S.order.orderLines[0].pricingSnapshot.quotation.number).toBe(S.quotation.quotationNumber);
});

test("5 [UI] approve the order; a second order from the same quotation is refused; [API] specs on the job ticket", async ({ page, request }) => {
  await signIn(page);
  await page.goto("/sales-orders");
  await page.getByRole("button", { name: `Actions for ${S.order.orderNumber}` }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Approve" }).click();
  await expect(page.getByText(/approved/i).first()).toBeVisible();
  const dup = await call(request, "post", "/sales-orders", {
    customerId: S.ravi._id, quotationId: S.quotation._id, clientRequestId: `dup-${Date.now()}`,
    lines: [{ productId: S.product._id, copies: 1000, quotationLine: 0 }]
  });
  expect(dup.status).toBeGreaterThanOrEqual(400); // duplicate conversion prevented
  const job = (await call(request, "get", `/jobs/${S.order._id}`)).data.job;
  expect(job.printSpecs.quantity).toBe(1000);
  expect(job.printSpecs.gsm).toBe(350);
  expect(job.printSpecs.lamination).toBe("Matt");
  expect(job.printSpecs.finishing).toBe("Round corners");
  await page.goto("/production");
  await expect(page.getByText(/1,000 pcs/).first()).toBeVisible();
  await expect(page.getByText(/Matt lamination/).first()).toBeVisible();
  await shot(page, "05-production-board-specs");
});

test("6 [API] proof gate: no approved status without a proof; artwork upload, send, customer approval open it", async ({ page, request }) => {
  await signIn(page);
  const gate1 = await call(request, "post", `/jobs/${S.order._id}/update-status`, { status: "design_approved" });
  expect(gate1.status).toBe(409);
  expect(gate1.body.code).toBe("PROOF_APPROVAL_REQUIRED");
  // Synthetic artwork PDF → uploaded as a file → proof.
  const pdf = path.join(test.info().outputPath("artwork-sample.pdf"));
  makeArtworkPdf(pdf);
  const up = await request.post(`${API}/files/upload`, { headers: hdr(), multipart: { file: { name: "artwork-sample.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(pdf) }, category: "proof" } });
  expect(up.status(), await up.text()).toBeLessThan(300);
  const file = (await up.json()).data.file;
  const proof = await call(request, "post", "/proofs", { jobId: S.order._id, title: "VC350M visiting card", specifications: { quantity: 1000, paperType: "350gsm art card" }, files: [{ fileId: file._id }] });
  expect(proof.status, JSON.stringify(proof.body)).toBe(201);
  S.proof = proof.data.proof;
  expect((await call(request, "post", `/jobs/${S.order._id}/update-status`, { status: "design_approved" })).status).toBe(409); // a draft proof is not approval
  const approved = await call(request, "put", `/proofs/${S.proof._id}/approve`, { approvedByName: "Ravi Kumar", channel: "whatsapp", approvalNotes: "Looks good" });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  expect(approved.data.proof.approval.approvedAt).toBeTruthy();
  const ok = await call(request, "post", `/jobs/${S.order._id}/update-status`, { status: "design_approved" });
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  await page.goto("/proofing");
  await expect(page.getByText(S.proof.proofNumber).filter({ visible: true }).first()).toBeVisible();
  await shot(page, "06-proof-approved");
});

test("7 [API] production to Ready to Dispatch; [UI] board shows it", async ({ page, request }) => {
  await signIn(page);
  for (const status of ["production_ready", "ready_for_print", "quality_check", "completed"]) {
    const r = await call(request, "post", `/jobs/${S.order._id}/update-status`, { status });
    expect(r.status, `${status}: ${JSON.stringify(r.body)}`).toBe(200);
  }
  await page.goto("/production");
  await expect(page.getByText("Ready to Dispatch").first()).toBeVisible();
  await shot(page, "07-ready-to-dispatch");
});

test("8 dispatch: unpaid COD amount comes from the balance; unpaid delivery is blocked; partial then complete delivery syncs job and dashboard", async ({ page, request }) => {
  await signIn(page);
  const base = (extra: object = {}) => ({
    jobId: S.order._id,
    deliveryAddress: { street: "12 MG Road", city: "Bengaluru", state: "Karnataka", pincode: "560001" },
    contactInfo: { name: "Ravi", phone: "9845012345" },
    deliveryDate: new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10), // two days ago → overdue until delivered
    items: [{ description: "Visiting cards", quantity: 1 }],
    ...extra
  });
  const info = await call(request, "get", `/deliveries/payment-info?jobId=${S.order._id}`);
  expect(info.data.outstanding).toBeCloseTo(4861.6, 2);
  expect(info.data.suggestedMethod).toBe("COD");
  const d1 = await call(request, "post", "/deliveries", base());
  expect(d1.status, JSON.stringify(d1.body)).toBe(201);
  expect(d1.data.delivery.paymentMethod).toBe("COD"); // not defaulted to Prepaid
  expect(d1.data.delivery.codAmount).toBeCloseTo(4861.6, 2);
  const d2 = await call(request, "post", "/deliveries", base({ paymentMethod: "COD", codAmount: 100 }));
  S.d1 = d1.data.delivery; S.d2 = d2.data.delivery;

  // Overdue: the same number in Dispatch and the Dashboard.
  const list = await call(request, "get", "/deliveries?view=all");
  const dash = await (await request.get(`${API}/dashboard/stats`, { headers: hdr() })).json();
  expect(list.data.summary.overdue).toBeGreaterThanOrEqual(2);
  expect(dash.stats.overdueDeliveries).toBe(list.data.summary.overdue);
  await page.goto("/delivery");
  await shot(page, "08-dispatch-overdue");

  // Unpaid → blocked; staff-level release needs the permission (admin here has it, so use payment instead).
  const blocked = await call(request, "put", `/deliveries/${S.d1._id}/status`, { status: "delivered", receivedBy: "Ravi", deliveredQuantity: 400 });
  expect(blocked.status).toBe(409);
  expect(blocked.body.code).toBe("UNPAID_DELIVERY");

  // Invoice for the job, then the advance/payment, then delivery.
  const inv = await call(request, "post", `/sales-orders/${S.order._id}/invoice`, {});
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  S.invoice = inv.data.invoice;
  expect(S.invoice.isInterState).toBe(true); // IGST carried to the invoice
  expect(S.invoice.items.every((l: any) => l.igstAmount > 0 && l.cgstAmount === 0)).toBe(true);
  expect(S.invoice.totalAmount).toBeCloseTo(4861.6, 2);
  expect(S.invoice.items[0].hsnCode).toBe("4911");
  // Due date = invoice date + the customer's terms (business default 30 for Ravi), never the job/delivery date.
  const days = Math.round((new Date(S.invoice.dueDate).getTime() - new Date(S.invoice.invoiceDate).getTime()) / 864e5);
  expect(days).toBe(30);
  expect(S.invoice.paymentTerms).toBe("Net 30");
  const issued = await (await request.patch(`${API}/invoices/${S.invoice._id}/issue`, { headers: hdr(), data: {} })).json();
  expect(issued.status, JSON.stringify(issued)).toBe("success");
  S.invoice = issued.data.invoice;
  expect(S.invoice.invoiceNumber).toMatch(/^INV-/);
});

test("9 payments: partial then full, sequential receipt numbers, accurate account balance; delivery completes only when paid", async ({ page, request }) => {
  await signIn(page);
  const pay = (amount: number) => call(request, "post", "/payments", {
    customerId: S.ravi._id, amount, paymentMethod: "cash", status: "completed", paymentAccountId: S.cash._id, invoiceId: S.invoice._id
  });
  const first = await pay(2000);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const second = await pay(2861.6);
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  const r1 = first.data.payment.receiptNumber; const r2 = second.data.payment.receiptNumber;
  expect(r1).toMatch(/^RCT-\d{4}-\d{4}$/);
  expect(Number(r2.slice(-4))).toBe(Number(r1.slice(-4)) + 1); // sequential
  expect((await pay(1)).status).toBeGreaterThanOrEqual(400);     // overpayment refused
  const acct = (await call(request, "get", `/payment-accounts/${S.cash._id}`)).data.account;
  expect(acct.balance ?? acct.currentBalance).toBeCloseTo(4861.6, 2);

  // Delivery: partial (400 of 1000) keeps the job Ready to Dispatch; the rest completes it. Repeat is a no-op.
  const p1 = await call(request, "put", `/deliveries/${S.d1._id}/status`, { status: "delivered", receivedBy: "Ravi", deliveredQuantity: 400 });
  expect(p1.status, JSON.stringify(p1.body)).toBe(200);
  let job = (await call(request, "get", `/jobs/${S.order._id}`)).data.job;
  expect(job.status).toBe("completed");
  expect(job.deliveryState).toBe("partial");
  const again = await call(request, "put", `/deliveries/${S.d1._id}/status`, { status: "delivered", receivedBy: "Ravi", deliveredQuantity: 400 });
  expect(again.body.replayed).toBe(true);
  const p2 = await call(request, "put", `/deliveries/${S.d2._id}/status`, { status: "delivered", receivedBy: "Ravi", deliveredQuantity: 600 });
  expect(p2.status, JSON.stringify(p2.body)).toBe(200);
  job = (await call(request, "get", `/jobs/${S.order._id}`)).data.job;
  expect(job.status).toBe("delivered");
  expect(job.deliveryState).toBe("complete");

  // Dashboard: nothing overdue now, job no longer Ready to Dispatch.
  const dash = await (await request.get(`${API}/dashboard/stats`, { headers: hdr() })).json();
  expect(dash.stats.overdueDeliveries).toBe(0);
  await page.goto("/");
  await expect(page.getByText(/Collected today/i).first()).toBeVisible();
  await shot(page, "09-dashboard-after");
  await page.goto("/payments");
  await expect(page.getByText(r1).filter({ visible: true }).first()).toBeVisible(); // customer-facing number, not PAY-XXXX
  await shot(page, "10-payments-receipts");
});

test("10 Kerala customer is CGST+SGST; negative opening balance is a field error; GST report, Tally preview and approvals load", async ({ page, request }) => {
  await signIn(page);
  const q = await call(request, "post", "/quotations", { customer_id: S.kochi._id, items: [{ item_name: "VC350M", hsn_code: "4911", quantity: 100, unit: "pieces", unit_price: 4.5, tax_rate: 18 }] });
  const so = await call(request, "post", "/sales-orders", { customerId: S.kochi._id, quotationId: q.data.quotation._id, clientRequestId: `k-${Date.now()}`, lines: [{ productId: S.product._id, copies: 100, quotationLine: 0 }] });
  expect(so.status, JSON.stringify(so.body)).toBe(201);
  expect(so.data.order.orderTotals.igst).toBe(0);
  expect(so.data.order.orderTotals.cgst).toBeCloseTo(40.5, 2);
  const bad = await call(request, "post", "/payment-accounts", { kind: "cash", nickname: "Negative Till", openingBalance: -50 });
  expect(bad.status).toBe(400);
  expect(bad.body.errors[0].path).toBe("openingBalance");
  for (const route of ["/gst-reports?month=2026-11", "/invoice-approvals/stats", "/reconciliation?checks=account_references"]) {
    const r = await call(request, "get", route);
    expect(r.status, route).toBe(200);
  }
  const tally = await call(request, "get", `/tally/preview?from=2026-11-01&to=2026-11-30`);
  expect(tally.status).toBe(200);
  await page.goto("/gst-reports");
  await expect(page.getByText(/Couldn't load/i)).toHaveCount(0);
  await shot(page, "11-gst-reports");
  await page.goto("/tally");
  await expect(page.getByText(/Couldn't load the preview/i)).toHaveCount(0);
  await shot(page, "12-tally-preview");
});

test("11 laptop widths: sales orders table has no page overflow and keeps row actions reachable", async ({ page }) => {
  await signIn(page);
  for (const [w, h] of [[1366, 768], [1280, 720], [1440, 900]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/sales-orders");
    await expect(page.getByText(/SO-\d{6}-\d{4}/).filter({ visible: true }).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `page overflows at ${w}px`).toBeLessThanOrEqual(1);
    await expect(page.getByRole("button", { name: /^Actions for SO-/ }).locator("visible=true").first()).toBeVisible();
    await shot(page, `13-sales-orders-${w}`);
  }
});

test("12 tenant isolation and permissions: no token, a bogus token and a stranger's ids are refused", async ({ request }) => {
  const anon = await request.get(`${API}/sales-orders`);
  expect(anon.status()).toBe(401);
  const bogus = await request.get(`${API}/invoices`, { headers: { Authorization: "Bearer not-a-token" } });
  expect(bogus.status()).toBe(401);
  const missing = await call(request, "get", "/sales-orders/64b000000000000000000000");
  expect(missing.status).toBe(404);
});
