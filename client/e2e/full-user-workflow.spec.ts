import { test, expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Carbon ERP, start to finish, DRIVEN THROUGH THE SCREENS.
 *
 * Every step under test is a real click / keystroke in the browser. The API is
 * used only (a) to read numbers back for assertions and (b) for the one token
 * the page already holds. Nothing is created or changed through the API.
 *
 *   1 business configuration        Settings (GSTIN, billing policy) + Accounts (cash account)
 *   2 product & pricing             Product & Pricing (HSN, GST, slabs, customer rule) + HSN defaults
 *   3 customers                     Add Customer dialog (Karnataka with GSTIN, Kerala; terms 45)
 *   4 estimate                      Print Estimator
 *   5 estimate -> quotation         "Create quotation"
 *   6 quotation -> sales order      "Convert to sales order" (+ printing specs)
 *   7 approval                      Sales Orders -> Approve
 *   8 job ticket                    Production Board card with the specs
 *   9-11 artwork, proof, approval   Proofing: upload PDF, create, send, record approval (gate asserted first)
 *   12 production                   Production Board arrows up to Ready to Dispatch
 *   13 partial dispatch             Delivery screen: per-line quantity, unpaid block, release with reason
 *   14 invoice                      Sales Orders -> Create invoice, Invoices -> Issue
 *   15 payment                      Invoices -> Record payment (partial)
 *   16 final delivery               Delivery screen: collect the rest during dispatch, deliver the remainder
 *   17 receipts                     RCT- numbers, sequential
 *   18 ledger + dashboard           Accounts balance, Dashboard cards
 */
const EMAIL = "e2e-admin@example.test";
const PASSWORD = "Passw0rd!";
const API = "http://127.0.0.1:4101/api";
const SHOTS = path.join(process.cwd(), "e2e-results", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const RUN = Date.now().toString().slice(-6);
const PRODUCT = `FF Business Card ${RUN}`;
const CATEGORY = `FF Cards ${RUN}`;
const KA = `FF Bengaluru Traders ${RUN}`;
const KL = `FF Kochi Prints ${RUN}`;
const CASH = `FF Counter Cash ${RUN}`;
const PROJECT = `FF Diwali cards ${RUN}`;

const errors: string[] = [];
let token = "";
const S: Record<string, any> = {};

const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS, `full-${name}.png`) });
const hdr = () => ({ Authorization: `Bearer ${token}` });
/** Read-back only. */
async function read(request: APIRequestContext, url: string) {
  const res = await request.get(`${API}${url}`, { headers: hdr() });
  const body = await res.json().catch(() => ({}));
  return { status: res.status(), body, data: body?.data ?? body };
}
const money = (text: string) => Number(text.replace(/[^0-9.]/g, ""));

/** GSTIN with a valid check character (GSTN mod-36). */
function gstin(first14: string) {
  const cs = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const p = cs.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return first14 + cs[(36 - (sum % 36)) % 36];
}
const GSTIN_KA = gstin("29AABCF9603R1Z");
const GSTIN_KL = gstin("32AABCK1234F1Z");

function makeArtworkPdf(file: string) {
  const stream = "BT /F1 18 Tf 40 100 Td (FF Business Card - artwork, synthetic test file) Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let pdf = "%PDF-1.4\n";
  const off: number[] = [];
  objs.forEach((o, i) => { off.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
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

const visible = (l: Locator) => l.filter({ visible: true }).first();
/** Opens a table row's actions menu and picks an item. `row` is text found in the row. */
async function rowAction(page: Page, row: string, item: string) {
  const r = visible(page.getByRole("row").filter({ hasText: row }));
  await r.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
}
/** Picks a customer in the CustomerSearch combobox. */
async function pickCustomer(scope: Locator | Page, id: string, name: string) {
  await scope.locator(`#${id}`).click();
  const page = "page" in (scope as any) ? (scope as Locator).page() : (scope as Page);
  await page.getByPlaceholder(/Search customer by name/).fill(name);
  // Wait for the filtered list to settle on the customer, then choose it with Enter.
  await expect(page.getByRole("option").first()).toContainText(name);
  await page.keyboard.press("Enter");
  await expect(scope.locator(`#${id}`)).toContainText(name);
}
/** The job card on the Production Board for a title. */
const boardCard = (page: Page, title: string) => page.locator("div", { hasText: title }).filter({ has: page.locator('[title^="Move to"]') }).last();

/** Schedules a delivery for the order's job on the Delivery screen (the real form). Returns its challan number. */
async function scheduleDelivery(page: Page, jobText: string) {
  await page.goto("/delivery");
  await page.getByRole("button", { name: "Schedule delivery" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#dl-job").click();
  await page.getByPlaceholder("Search jobs by title or customer").fill(jobText);
  await page.getByRole("option", { name: new RegExp(jobText) }).first().click();
  // The form fills the customer's phone/address once the job is chosen; wait for that before typing.
  await expect(d.getByText(/^For\s/)).toBeVisible();
  await expect(d.getByText("Filling in the address…")).toHaveCount(0);
  await d.locator("#dl-contact").fill("FF Receiver");
  await d.locator("#dl-phone").fill("9845000111");
  await d.locator("#dl-street").fill("12 MG Road");
  await d.locator("#dl-city").fill("Bengaluru");
  await d.locator("#dl-pin").fill("560001");
  await d.locator("#dl-state").click();
  await page.getByRole("option", { name: "Karnataka", exact: true }).click();
  await d.locator("#dl-driver").fill("Suresh");
  await d.getByLabel("Package 1 description").fill("Business cards");
  await d.getByRole("button", { name: "Schedule delivery" }).click();
  await expect(page.getByText("Delivery scheduled").first()).toBeVisible();
  await expect(d).toBeHidden();
  const list = (await (await page.request.get(`${API}/deliveries?view=all&limit=50`, { headers: hdr() })).json()).data.deliveries as any[];
  return list.filter((x) => String(x.jobId?._id || x.jobId) === String(S.order._id)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
}

test.describe.configure({ mode: "serial" });

test("1 business configuration: GSTIN and state, billing policy, a cash account", async ({ page, request }) => {
  await signIn(page);
  await test.step("company GSTIN and state in Settings", async () => {
    await page.goto("/settings");
    await page.locator("#gstNumber").fill("32AABCU9603R1ZW");
    await page.locator("#addrState").fill("Kerala");
    await page.getByRole("button", { name: "Save Company Settings" }).click();
    await expect(page.getByText(/saved|updated/i).filter({ visible: true }).first()).toBeVisible();
  });
  await test.step("billing policy: default terms 30, round-off off", async () => {
    await page.locator("#bp-terms").fill("30");
    const roundOff = page.getByLabel("Round invoice totals to the nearest rupee");
    if (await roundOff.isChecked()) await roundOff.uncheck();
    await page.getByRole("button", { name: "Save policy" }).click();
    await expect(page.getByText("Billing policy saved").first()).toBeVisible();
    await shot(page, "01-settings");
  });
  await test.step("a cash account on Accounts → Payment accounts", async () => {
    await page.goto("/accounts");
    await page.getByRole("tab", { name: "Payment accounts" }).click();
    await page.getByRole("button", { name: "Add account" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("#pa-kind").click();
    await page.getByRole("option", { name: /^Cash/ }).click();
    await dialog.locator("#pa-name").fill(CASH);
    await dialog.locator("#pa-opening").fill("0");
    await dialog.getByRole("button", { name: "Add account" }).click();
    await expect(page.getByText(`${CASH} added`).first()).toBeVisible();
    await shot(page, "02-cash-account");
  });
  await test.step("read back", async () => {
    const s = (await read(request, "/settings")).data.settings;
    expect(s.gstNumber).toBe("32AABCU9603R1ZW");
    expect(s.invoiceRoundOff?.enabled).toBeFalsy();
    const accts = (await read(request, "/payment-accounts")).data.accounts;
    S.cash = accts.find((a: any) => a.nickname === CASH);
    expect(S.cash).toBeTruthy();
  });
});

test("2 product & pricing: product with HSN, GST, slabs and a customer rule; a category HSN default", async ({ page }) => {
  await signIn(page);
  await test.step("customers first (the customer rule needs one): Karnataka with GSTIN and terms 45", async () => {
    await page.goto("/customers");
    await page.getByRole("button", { name: /Add customer/ }).first().click();
    const d = page.getByRole("dialog");
    await d.locator("#name").fill(KA);
    await d.locator("#phone").fill("9845000111");
    await d.locator("#email").fill(`ka-${RUN}@example.test`);
    await d.locator("#gstNumber").fill(GSTIN_KA);
    await expect(d.locator("#state")).toHaveValue("Karnataka"); // taken from the GSTIN
    await d.locator("#paymentTermsDays").fill("45");
    await d.getByRole("button", { name: "Create Customer" }).click();
    await expect(page.getByText("Customer Created").first()).toBeVisible();
  });
  await test.step("customers: Kerala", async () => {
    await page.getByRole("button", { name: /Add customer/ }).first().click();
    const d = page.getByRole("dialog");
    await d.locator("#name").fill(KL);
    await d.locator("#phone").fill("9847000222");
    await d.locator("#email").fill(`kl-${RUN}@example.test`);
    await d.locator("#gstNumber").fill(GSTIN_KL);
    await expect(d.locator("#state")).toHaveValue("Kerala");
    await d.getByRole("button", { name: "Create Customer" }).click();
    await expect(page.getByText("Customer Created").first()).toBeVisible();
    await shot(page, "03-customers");
  });
  await test.step("product with HSN, GST 18%, quantity slabs", async () => {
    await page.goto("/product-rates");
    await page.getByRole("button", { name: "New product" }).click();
    await page.locator("#pr-material").fill(CATEGORY);
    await page.locator("#pr-name").fill(PRODUCT);
    await page.locator("#pr-code").fill(`FF${RUN}`);
    await page.locator("#pr-hsn").fill("4911");
    await page.getByLabel("Slab 1 from").first().fill("1");
    await page.getByLabel("Slab 1 to").first().fill("999");
    await page.getByLabel("Slab 1 exclusive rate").first().fill("5");
    await page.getByRole("button", { name: "Add slab" }).first().click();
    await page.getByLabel("Slab 2 from").first().fill("1000");
    await page.getByLabel("Slab 2 exclusive rate").first().fill("4.2");
  });
  await test.step("a customer-specific rate for the Karnataka customer", async () => {
    await page.getByRole("button", { name: "Add rate rule" }).click();
    await page.locator("#pr-c-1").fill(KA.slice(0, 12));
    await page.getByRole("button", { name: new RegExp(KA) }).click();
    await page.getByLabel("Slab 1 exclusive rate").nth(1).fill("4");
    await page.getByRole("button", { name: "Save rates" }).click();
    await expect(page.getByText("Product rates saved").first()).toBeVisible();
    await shot(page, "04-product-pricing");
  });
  await test.step("category HSN default on the HSN/SAC defaults screen", async () => {
    await page.goto("/hsn-defaults");
    await page.getByRole("button", { name: /Add default/ }).click();
    const d = page.getByRole("dialog");
    await d.locator("#hsnd-category").fill(CATEGORY);
    await d.locator("#hsnd-code").fill("4911");
    await d.getByRole("button", { name: "Save default" }).click();
    await expect(page.getByText("Default saved").first()).toBeVisible();
    await shot(page, "05-hsn-default");
  });
});

test("3 pricing engine answers: customer rate, slab, and the stored HSN (read back)", async ({ page, request }) => {
  await signIn(page);
  const products = (await read(request, `/product-rates?search=${encodeURIComponent(PRODUCT)}`)).data.products;
  S.product = products[0];
  expect(S.product.hsnCode).toBe("4911");
  const customers = (await read(request, `/customers?search=FF%20&status=all&limit=50`)).data.customers;
  S.ka = customers.find((c: any) => c.name === KA);
  S.kl = customers.find((c: any) => c.name === KL);
  expect(S.ka.gstNumber).toBe(GSTIN_KA);
  expect(S.ka.paymentTermsDays).toBe(45);
  const quote = async (customerId: string, quantity: number) => (await request.post(`${API}/product-rates/quote`, { headers: hdr(), data: { productId: S.product._id, customerId, quantity } })).json();
  expect((await quote(S.ka._id, 1000)).data.source).toBe("customer_rate");
  const plain = (await quote(S.kl._id, 1000)).data;
  expect(plain.source).toBe("standard_rate");
  expect(plain.taxable).toBeCloseTo(4200, 2); // 1,000 × ₹4.20
});

test("4-5 estimate in the Print Estimator, then its quotation: same total", async ({ page, request }) => {
  await signIn(page);
  await test.step("estimate for 1,000 pieces", async () => {
    await page.goto("/estimator");
    await page.getByPlaceholder(/Visiting cards/).fill(PRODUCT);
    await page.getByLabel("Quantity").first().fill("1000");
    const total = visible(page.getByText(/^Quote for 1,000 pcs/)).locator("xpath=following-sibling::div[1]");
    await expect(total).toContainText("₹");
    S.estimateTotal = money(await total.innerText());
    expect(S.estimateTotal).toBeGreaterThan(0);
    await shot(page, "06-estimate");
  });
  await test.step("create the quotation from it for the Karnataka customer", async () => {
    await page.getByRole("button", { name: "Create quotation" }).click();
    const d = page.getByRole("dialog");
    await pickCustomer(d, "customer", KA);
    await d.getByRole("button", { name: "Create Quotation" }).click();
    await expect(page.getByText(/QUO-\d{6}-\d{4}/).filter({ visible: true }).first()).toBeVisible();
    await shot(page, "07-quotation-created");
    await page.keyboard.press("Escape");
  });
  await test.step("quotation total equals the estimate", async () => {
    const q = (await read(request, "/quotations?limit=50")).data.quotations.find((x: any) => x.customer_id?.name === KA);
    expect(q, "the quotation made for the Karnataka customer").toBeTruthy();
    S.quotation = (await read(request, `/quotations/${q._id}`)).data.quotation;
    expect(S.quotation.total_amount).toBeCloseTo(S.estimateTotal, 2);
    expect(S.quotation.items[0].item_name).toBe(PRODUCT);
  });
});

test("6-7 quotation → sales order (with specs), then approval", async ({ page, request }) => {
  await signIn(page);
  await test.step("Convert to sales order from the quotation row", async () => {
    await page.goto("/quotations");
    await rowAction(page, S.quotation.quotationNumber, "Convert to sales order");
    await expect(page).toHaveURL(/\/sales-orders/);
    const d = page.getByRole("dialog");
    await expect(d.getByLabel("Customer *")).toHaveValue(KA);
    await expect(d.getByLabel("Product 1")).toHaveValue(PRODUCT);
    await expect(d.getByLabel("Copies").first()).toHaveValue("1000");
    await d.getByLabel("Project name").fill(PROJECT);
    await d.getByLabel("Paper").first().fill("350gsm art card");
    await d.getByLabel("GSM").first().fill("350");
    await d.getByLabel("Lamination").first().fill("Matt");
    await d.getByLabel("Finishing").first().fill("Round corners");
    await shot(page, "08-order-from-quotation");
    await d.getByRole("button", { name: "Create order" }).click();
    await expect(page.getByText("Order created").first()).toBeVisible();
  });
  await test.step("approve it from the order's actions", async () => {
    const row = visible(page.getByRole("row").filter({ hasText: PROJECT }).or(page.getByRole("row").filter({ hasText: KA })));
    S.orderNumber = (await row.innerText()).match(/SO-\d{6}-\d{4}/)![0];
    await rowAction(page, S.orderNumber, "Approve");
    await expect(visible(page.getByRole("row").filter({ hasText: S.orderNumber }))).toContainText("approved");
    await shot(page, "09-order-approved");
  });
  await test.step("same commercial value, IGST for Karnataka, quotation line kept", async () => {
    const list = (await read(request, `/sales-orders?search=${S.orderNumber}`)).data.orders[0];
    S.order = (await read(request, `/sales-orders/${list._id}`)).data.order;
    expect(S.order.orderTotals.total).toBeCloseTo(S.estimateTotal, 2);
    expect(S.order.orderTotals.igst).toBeGreaterThan(0);
    expect(S.order.orderTotals.cgst).toBe(0);
    expect(S.order.orderLines[0].pricingSnapshot.quotation.number).toBe(S.quotation.quotationNumber);
    expect(S.order.orderLines[0].hsnCode).toBe("4911");
  });
});

test("6b a Kerala customer's order is CGST + SGST (customer and slab pricing from the master)", async ({ page, request }) => {
  await signIn(page);
  await page.goto("/sales-orders");
  await page.getByRole("button", { name: "New order" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Customer *").fill(KL);
  await d.getByRole("button", { name: new RegExp(KL) }).click();
  await d.getByLabel("Project name").fill(`FF Kerala ${RUN}`);
  await d.getByLabel("Product 1").fill(PRODUCT.slice(0, 14));
  await d.getByRole("button", { name: new RegExp(PRODUCT) }).click();
  await d.getByLabel("Copies").first().fill("100");
  await expect(d.getByText("₹590").first()).toBeVisible(); // 100 × ₹5.00 + 18% GST
  await shot(page, "10-kerala-order");
  await d.getByRole("button", { name: "Create order" }).click();
  await expect(page.getByText("Order created").first()).toBeVisible();
  const list = (await read(request, `/sales-orders?search=${encodeURIComponent(KL)}`)).data.orders[0];
  const o = (await read(request, `/sales-orders/${list._id}`)).data.order;
  expect(o.orderTotals.total).toBeCloseTo(590, 2);
  expect(o.orderTotals.igst).toBe(0);
  expect(o.orderTotals.cgst).toBeCloseTo(45, 2);
  expect(o.orderTotals.sgst).toBeCloseTo(45, 2);
});

test("8 the job ticket: Production Board shows the specs from the order", async ({ page }) => {
  await signIn(page);
  await page.goto("/production");
  const card = boardCard(page, PROJECT);
  await expect(card).toBeVisible();
  await expect(card).toContainText("1,000 pcs");
  await expect(card).toContainText("Matt lamination");
  await expect(card).toContainText("350");
  await shot(page, "11-board-specs");
  await page.goto("/jobs");
  await expect(page.getByText(PROJECT).filter({ visible: true }).first()).toBeVisible();
});

test("9-11 proof gate, artwork upload, proof, customer approval — all on screen", async ({ page }) => {
  await signIn(page);
  await test.step("moving to Proof Approved is blocked before any proof", async () => {
    await page.goto("/production");
    // Walk the card forward until the next step is Proof Approved.
    for (let i = 0; i < 6; i += 1) {
      const card = boardCard(page, PROJECT);
      const next = await card.locator('[title^="Move to"]').first().getAttribute("title");
      if (/Proof Approved/.test(next || "")) break;
      await card.locator('[title^="Move to"]').first().click();
      await expect(page.getByText("Job moved").first()).toBeVisible();
      await page.waitForTimeout(300);
    }
    await boardCard(page, PROJECT).getByTitle(/Move to Proof Approved/).click();
    const d = page.getByRole("dialog");
    await expect(d.getByTestId("proof-gate-blocked")).toBeVisible();
    await expect(d.getByRole("button", { name: "Move job" })).toBeDisabled();
    await shot(page, "12-proof-gate-blocked");
    await d.getByRole("button", { name: "Cancel" }).click();
  });
  const pdf = test.info().outputPath("artwork.pdf");
  makeArtworkPdf(pdf);
  await test.step("artwork upload and proof creation", async () => {
    await page.goto("/proofing");
    await page.getByRole("button", { name: /New proof/ }).first().click();
    const sheet = page.getByRole("dialog");
    await sheet.getByPlaceholder("Search job or customer").fill(PROJECT);
    await sheet.getByRole("option", { name: new RegExp(PROJECT) }).first().click();
    await sheet.locator("#proof-title").fill(`FF proof ${RUN}`);
    await sheet.locator('input[type="file"]').setInputFiles(pdf);
    await expect(sheet.getByText("artwork.pdf")).toBeVisible();
    await sheet.getByRole("button", { name: "Save and mark sent" }).click();
    await expect(page.getByRole("heading", { name: "Share with customer" })).toBeVisible();
    await shot(page, "13-proof-sent");
    await page.keyboard.press("Escape");
  });
  await test.step("the customer's approval is recorded", async () => {
    await visible(page.getByRole("row").filter({ hasText: `FF proof ${RUN}` })).getByRole("button", { name: /^Actions for PRF/ }).click();
    await page.getByRole("menuitem", { name: "Record approval" }).click();
    await page.locator("#approve-by").fill(KA);
    await page.getByRole("dialog").getByRole("button", { name: "Record approval" }).last().click();
    await expect(visible(page.getByRole("row").filter({ hasText: `FF proof ${RUN}` }))).toContainText(/approved/i);
    await shot(page, "14-proof-approved");
  });
});

test("12 production: Proof Approved is now allowed, then on to Ready to Dispatch", async ({ page, request }) => {
  await signIn(page);
  await page.goto("/production");
  await boardCard(page, PROJECT).getByTitle(/Move to Proof Approved/).click();
  const d = page.getByRole("dialog");
  await expect(d.getByTestId("proof-gate-ok")).toBeVisible();
  await d.getByRole("button", { name: "Move job" }).click();
  await expect(page.getByText("Job moved").first()).toBeVisible();
  for (let i = 0; i < 6; i += 1) {
    const card = boardCard(page, PROJECT);
    const next = await card.locator('[title^="Move to"]').first().getAttribute("title");
    if (!next || /Delivered/.test(next)) break;
    await card.locator('[title^="Move to"]').first().click();
    await expect(page.getByText("Job moved").first()).toBeVisible();
    await page.waitForTimeout(300);
    if (/Ready to Dispatch/.test(next)) break;
  }
  const job = (await read(request, `/jobs/${S.order._id}`)).data.job;
  expect(job.status).toBe("completed"); // Ready to Dispatch
  await shot(page, "15-ready-to-dispatch");
});

test("13 partial dispatch: schedule, unpaid is blocked, an admin releases it with a reason", async ({ page, request }) => {
  await signIn(page);
  await test.step("schedule the first delivery on the Delivery screen", async () => {
    S.d1 = await scheduleDelivery(page, PROJECT);
    expect(S.d1.paymentMethod).toBe("COD"); // unpaid job: not defaulted to Prepaid
    await shot(page, "16-delivery-scheduled");
  });
  await test.step("partial delivery: 400 of 1,000 is refused while unpaid, then released with a reason", async () => {
    await page.goto("/delivery");
    await page.getByRole("tab", { name: /^All/ }).click();
    await rowAction(page, S.d1.deliveryId, "Mark delivered");
    const d = page.getByRole("dialog");
    await expect(d.getByTestId("deliver-balance")).toContainText("Still owed");
    await d.getByLabel(/Deliver now/).first().fill("400");
    await d.getByRole("button", { name: "Mark delivered" }).click();
    await expect(d.getByText(/still owed/i).first()).toBeVisible(); // blocked by default
    await shot(page, "17-unpaid-blocked");
    await d.getByRole("button", { name: "Release unpaid" }).click();
    await d.getByRole("button", { name: "Mark delivered" }).click();
    await expect(d.getByText(/reason/i).first()).toBeVisible(); // reason is mandatory
    await d.locator("#st-release").fill("Regular customer, pays against invoice");
    await d.getByRole("button", { name: "Mark delivered" }).click();
    await expect(d).toBeHidden();
  });
  await test.step("job stays Ready to Dispatch (partial); history records the release", async () => {
    const job = (await read(request, `/jobs/${S.order._id}`)).data.job;
    expect(job.deliveryState).toBe("partial");
    expect(job.deliveredQuantity).toBe(400);
    expect(job.status).toBe("completed");
    const del = (await read(request, `/deliveries/${S.d1._id}`)).data.delivery;
    expect(del.unpaidRelease.reason).toContain("Regular customer");
    await page.goto("/delivery");
    await page.getByRole("tab", { name: /^All/ }).click();
    await visible(page.getByRole("row").filter({ hasText: S.d1.deliveryId })).click();
    await expect(page.getByText("Released unpaid").first()).toBeVisible();
    await shot(page, "18-delivery-history");
  });
});

test("14-15 invoice from the order, issue it, record a partial payment — receipt RCT-", async ({ page, request }) => {
  await signIn(page);
  await test.step("Create invoice from the sales order", async () => {
    await page.goto("/sales-orders");
    await rowAction(page, S.orderNumber, "Create invoice");
    await expect(page.getByText("Draft invoice created").first()).toBeVisible();
  });
  await test.step("issue it on the Invoices screen", async () => {
    await page.goto("/invoices");
    await rowAction(page, KA, "Issue invoice");
    await page.getByRole("button", { name: "Issue invoice" }).last().click();
    await expect(page.getByText(/issued/).first()).toBeVisible();
    await shot(page, "19-invoice-issued");
  });
  await test.step("totals, IGST, HSN and the due date from the customer's terms (read back)", async () => {
    const inv = (await read(request, `/invoices?search=${encodeURIComponent(KA)}&limit=5`)).data.invoices.find((i: any) => i.status !== "cancelled" && String(i.jobId?._id || i.jobId) === String(S.order._id));
    S.invoice = (await read(request, `/invoices/${inv._id}`)).data.invoice;
    expect(S.invoice.totalAmount).toBeCloseTo(S.estimateTotal, 2); // estimate = quotation = order = invoice
    expect(S.invoice.isInterState).toBe(true);
    expect(S.invoice.items.every((l: any) => l.igstAmount > 0 && l.cgstAmount === 0)).toBe(true);
    expect(S.invoice.items[0].hsnCode).toBe("4911");
    const days = Math.round((new Date(S.invoice.dueDate).getTime() - new Date(S.invoice.invoiceDate).getTime()) / 864e5);
    expect(days).toBe(45);
    expect(S.invoice.paymentTerms).toBe("Net 45");
    expect(S.invoice.roundOffAmount || 0).toBe(0);
  });
  await test.step("record a partial payment into the cash account", async () => {
    await page.goto("/invoices");
    await rowAction(page, S.invoice.invoiceNumber, "Record payment");
    const d = page.getByRole("dialog");
    await d.locator("#inv-pay-amount").fill("1000");
    await d.locator("#inv-pay-account").click();
    await page.getByRole("option", { name: new RegExp(CASH) }).click();
    await d.getByRole("button", { name: /Record|Save/ }).last().click();
    await expect(page.getByText(/RCT-\d{4}-\d{4}/).filter({ visible: true }).first()).toBeVisible();
    S.receipt1 = (await page.getByText(/RCT-\d{4}-\d{4}/).filter({ visible: true }).first().innerText()).match(/RCT-\d{4}-\d{4}/)![0];
    await shot(page, "20-receipt-1");
    await page.keyboard.press("Escape");
  });
});

test("16 final delivery: collect the balance during dispatch, deliver the remaining 600", async ({ page, request }) => {
  await signIn(page);
  S.d2 = await scheduleDelivery(page, PROJECT);
  await page.goto("/delivery");
  await page.getByRole("tab", { name: /^All/ }).click();
  await rowAction(page, S.d2.deliveryId, "Mark delivered");
  const d = page.getByRole("dialog");
  await expect(d.getByLabel(/Deliver now/).first()).toHaveValue("600"); // the remainder
  await d.getByRole("button", { name: "Collect payment now" }).click();
  await expect(d.locator("#st-pay-amt")).toHaveValue(/\d/);
  await shot(page, "21-collect-at-dispatch");
  await d.getByRole("button", { name: "Mark delivered" }).click();
  await expect(d).toBeHidden();
  const job = (await read(request, `/jobs/${S.order._id}`)).data.job;
  expect(job.deliveryState).toBe("complete");
  expect(job.status).toBe("delivered");
  const inv = (await read(request, `/invoices/${S.invoice._id}`)).data.invoice;
  expect(inv.balanceAmount).toBe(0);
});

test("17 receipts: RCT- numbers are sequential and shown on the Payments screen", async ({ page, request }) => {
  await signIn(page);
  const pays = (await read(request, "/payments?limit=10")).data.payments.filter((p: any) => String(p.invoiceId?._id || p.invoiceId || p.allocations?.[0]?.invoiceId) === String(S.invoice._id));
  const numbers = pays.map((p: any) => p.receiptNumber).sort();
  expect(numbers.length).toBeGreaterThanOrEqual(2);
  expect(numbers[0]).toBe(S.receipt1);
  expect(Number(numbers[1].slice(-4))).toBe(Number(numbers[0].slice(-4)) + 1);
  await page.goto("/payments");
  await expect(page.getByText(numbers[0]).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(numbers[1]).filter({ visible: true }).first()).toBeVisible();
  await shot(page, "22-payments-receipts");
});

test("18 ledger and dashboard: cash balance, collected today, nothing overdue", async ({ page, request }) => {
  await signIn(page);
  const acct = (await read(request, `/payment-accounts/${S.cash._id}`)).data.account;
  // Cash collected through this flow went into the cash account chosen on screen.
  expect(acct.balance).toBeGreaterThan(0);
  await page.goto("/accounts");
  await page.getByRole("tab", { name: "Payment accounts" }).click();
  await expect(page.getByText(CASH).filter({ visible: true }).first()).toBeVisible();
  await shot(page, "23-ledger");
  await page.goto("/");
  await expect(page.getByText(/Collected today/i).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Overdue deliveries/ }).filter({ visible: true }).first()).toContainText("Nothing overdue");
  await shot(page, "24-dashboard");
  const dash = await (await request.get(`${API}/dashboard/stats`, { headers: hdr() })).json();
  expect(dash.stats.overdueDeliveries).toBe(0);
});

test("19 laptop widths: key pages do not overflow and keep their actions reachable", async ({ page }) => {
  await signIn(page);
  for (const [w, h] of [[1366, 768], [1280, 720]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const url of ["/sales-orders", "/delivery", "/product-rates", "/quotations", "/invoices"]) {
      await page.goto(url);
      await expect(page.getByRole("heading").first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${url} overflows at ${w}px`).toBeLessThanOrEqual(1);
    }
    await page.goto("/sales-orders");
    await expect(visible(page.getByRole("button", { name: /^Actions for SO-/ }))).toBeVisible();
    await shot(page, `25-sales-orders-${w}`);
  }
});
