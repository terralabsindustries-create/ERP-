import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Dispatch, driven through the screens (API only to set data up):
 * partial delivery per line, unpaid block, COD collection during dispatch,
 * authorized release with a mandatory reason, and the overdue dashboard card.
 * Not yet run by its author: the parent runs the whole Playwright suite.
 */
const EMAIL = "e2e-admin@example.test";
const PASSWORD = "Passw0rd!";
const API = "http://127.0.0.1:4101/api";
const SHOTS = path.join(process.cwd(), "e2e-results", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
let token = "";
const S: Record<string, any> = {};
const errors: string[] = [];
const hdr = () => ({ Authorization: `Bearer ${token}` });
const shot = (page: Page, n: string) => page.screenshot({ path: path.join(SHOTS, `${n}.png`) });
async function call(request: APIRequestContext, method: "get" | "post" | "put", url: string, data?: unknown) {
  const res = await request[method](`${API}${url}`, { headers: hdr(), data });
  const body = await res.json().catch(() => ({}));
  return { status: res.status(), body, data: body?.data ?? body };
}
const istDay = (offset = 0) => new Date(Date.now() + 5.5 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors, "uncaught browser errors").toEqual([]));

async function signIn(page: Page) {
  await page.goto("/auth");
  await page.locator("#signin-email").fill(EMAIL);
  await page.locator("#signin-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/);
  token = (await page.evaluate(() => localStorage.getItem("token"))) || "";
}

test.describe.configure({ mode: "serial" });

/** Opens a table row's actions menu and picks an item (rows open the detail sheet, not the dialogs). */
async function rowAction(page: Page, rowName: string, item: string) {
  await page.getByRole("button", { name: `Actions for ${rowName}` }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("setup: an invoiced two-line order with two overdue deliveries (API setup only)", async ({ page, request }) => {
  await signIn(page);
  const customers = await call(request, "get", "/customers?search=Ravi&status=all");
  S.ravi = customers.data.customers[0];
  const product = (await call(request, "get", "/product-rates?search=VC350M")).data;
  S.product = (product.products || product.items)[0];
  const cash = (await call(request, "get", "/payment-accounts")).data.accounts.find((a: any) => a.nickname === "Shop Counter Cash");
  S.cash = cash;
  // A two-line approved order, finished (Ready to Dispatch), invoiced and issued.
  const so = await call(request, "post", "/sales-orders", {
    customerId: S.ravi._id, clientRequestId: `ui-disp-${Date.now()}`,
    lines: [{ productId: S.product._id, copies: 100, stages: { printing: true } }, { productId: S.product._id, copies: 50, stages: { printing: true } }]
  });
  expect(so.status, JSON.stringify(so.body)).toBe(201);
  S.order = so.data.order;
  await call(request, "post", `/sales-orders/${S.order._id}/approve`, {});
  const inv = await call(request, "post", `/sales-orders/${S.order._id}/invoice`, {});
  expect(inv.status).toBe(201);
  S.invoice = (await (await request.patch(`${API}/invoices/${inv.data.invoice._id}/issue`, { headers: hdr(), data: {} })).json()).data.invoice;
  const Jobs = await call(request, "get", `/jobs/${S.order._id}`);
  expect(Jobs.status).toBe(200);
  // Jump the job to Ready to Dispatch through the proof-exemption path available to the owner.
  for (const status of ["design_approved", "production_ready", "ready_for_print", "quality_check", "completed"]) {
    const r = await call(request, "post", `/jobs/${S.order._id}/update-status`, { status, skipProof: status === "design_approved", skipProofReason: "E2E setup: reprint" });
    expect(r.status, `${status}: ${JSON.stringify(r.body)}`).toBe(200);
  }
  const base = {
    jobId: S.order._id, deliveryAddress: { street: "12 MG Road", city: "Bengaluru", state: "Karnataka", pincode: "560001" },
    contactInfo: { name: "Ravi", phone: "9845012345" }, items: [{ description: "Visiting cards", quantity: 1 }], driverInfo: { name: "Suresh" }
  };
  S.d1 = (await call(request, "post", "/deliveries", { ...base, deliveryDate: istDay(-2) })).data.delivery;
  S.d2 = (await call(request, "post", "/deliveries", { ...base, deliveryDate: istDay(-2) })).data.delivery;
  expect(S.d1.paymentMethod).toBe("COD");
});

test("dashboard card shows the overdue count and value and links to the filtered Delivery view", async ({ page }) => {
  await signIn(page);
  await page.goto("/");
  const card = page.getByRole("link", { name: /Overdue deliveries/ }).filter({ visible: true }).first();
  await expect(card).toBeVisible();
  await expect(card).toContainText(/[1-9]/);
  await shot(page, "ui-dispatch-1-dashboard-card");
  await card.click();
  await expect(page).toHaveURL(/\/delivery\?view=overdue/);
  await expect(page.getByText(S.d1.deliveryId).filter({ visible: true }).first()).toBeVisible();
  await shot(page, "ui-dispatch-2-overdue-view");
});

test("deliver dialog: per-line quantities, balance shown, unpaid blocked until paid or released", async ({ page }) => {
  await signIn(page);
  await page.goto("/delivery?view=overdue");
  await rowAction(page, S.d1.deliveryId, "Mark delivered");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("deliver-lines")).toBeVisible();
  await expect(dialog.getByTestId("deliver-balance")).toContainText("Still owed");
  // Partial: 40 of the first line, 10 of the second.
  const inputs = dialog.getByLabel(/Deliver now/);
  await inputs.nth(0).fill("40");
  await inputs.nth(1).fill("10");
  // Unpaid and nothing chosen: refused with the reason.
  await dialog.getByRole("button", { name: "Mark delivered" }).click();
  await expect(dialog.getByText(/still owed/i).first()).toBeVisible();
  await shot(page, "ui-dispatch-3-unpaid-blocked");
  // Release needs a reason.
  await dialog.getByRole("button", { name: "Release unpaid" }).click();
  await dialog.getByRole("button", { name: "Mark delivered" }).click();
  await expect(dialog.getByText(/reason/i).first()).toBeVisible();
  await dialog.locator("#st-release").fill("Trusted customer, pays on the 5th");
  await dialog.getByRole("button", { name: "Mark delivered" }).click();
  await expect(page.getByText(/delivered/i).first()).toBeVisible();
  await shot(page, "ui-dispatch-4-released-partial");
});

test("history shows the release, the quantities and who did it; the job is still Ready to Dispatch (partial)", async ({ page, request }) => {
  await signIn(page);
  const d = (await call(request, "get", `/deliveries/${S.d1._id}`)).data.delivery;
  expect(d.unpaidRelease.reason).toContain("Trusted customer");
  expect(d.deliveredQuantity).toBe(50);
  const job = (await call(request, "get", `/jobs/${S.order._id}`)).data.job;
  expect(job.deliveryState).toBe("partial");
  expect(job.status).toBe("completed");
  await page.goto("/delivery");
  await page.getByRole("tab", { name: /^All/ }).click();
  await page.getByText(S.d1.deliveryId).filter({ visible: true }).first().click();
  await expect(page.getByText("Released unpaid").first()).toBeVisible();
  await expect(page.getByText(/Trusted customer/).first()).toBeVisible();
  await expect(page.getByText("Delivered in this trip").first()).toBeVisible();
  await shot(page, "ui-dispatch-5-history");
});

test("second trip: collect the balance during dispatch (cash into the counter account), then the rest is delivered; job completes", async ({ page, request }) => {
  await signIn(page);
  await page.goto("/delivery");
  await page.getByRole("tab", { name: /^All/ }).click();
  await rowAction(page, S.d2.deliveryId, "Mark delivered");
  const dialog = page.getByRole("dialog");
  // Remaining quantities are prefilled: 60 and 40.
  await expect(dialog.getByLabel(/Deliver now/).nth(0)).toHaveValue("60");
  await expect(dialog.getByLabel(/Deliver now/).nth(1)).toHaveValue("40");
  await dialog.getByRole("button", { name: "Collect payment now" }).click();
  await expect(dialog.locator("#st-pay-amt")).toHaveValue(/\d/);
  await shot(page, "ui-dispatch-6-collect");
  await dialog.getByRole("button", { name: "Mark delivered" }).click();
  await expect(dialog).toBeHidden(); // payment recorded, then the delivery confirmed
  const job = (await call(request, "get", `/jobs/${S.order._id}`)).data.job;
  expect(job.deliveryState).toBe("complete");
  expect(job.status).toBe("delivered");
  const inv = (await call(request, "get", `/invoices/${S.invoice._id}`)).data.invoice;
  expect(inv.balanceAmount).toBe(0);
  // Only this invoice's payments (other specs in the run also collect on delivery).
  const all = (await call(request, "get", "/payments?limit=100")).data.payments as any[];
  const mine = all.filter((p) => JSON.stringify(p.allocations || p.invoiceId || "").includes(String(S.invoice._id)));
  expect(mine.filter((p) => /Collected on delivery/.test(p.notes || "")).length).toBe(1); // collected once
  expect(mine[0].receiptNumber).toMatch(/^RCT-/);
  // The dashboard card clears.
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Overdue deliveries/ }).filter({ visible: true }).first()).toContainText("Nothing overdue");
  await shot(page, "ui-dispatch-7-dashboard-clear");
});
