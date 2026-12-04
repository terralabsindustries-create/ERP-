import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { createStaffLogin } from "./ui-helpers";

/**
 * Proof workflow driven through the screens (not run by the author — the
 * coordinator runs the whole suite):
 *   job on the Production Board → "Move to Proof Approved" is blocked and says why →
 *   Proofing: new proof with an uploaded artwork PDF → record the customer's approval →
 *   the same move now succeeds (green notice).
 *   A second job: an exemption needs a reason (inline error), is recorded with who and when,
 *   and a login without the permission is never offered the control.
 * Setup (a customer's job, an extra login) uses the API; the steps under test are real clicks.
 */
const EMAIL = "e2e-admin@example.test";
const PASSWORD = "Passw0rd!";
const API = "http://127.0.0.1:4101/api";
const SHOTS = path.join(process.cwd(), "e2e-results", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
let token = "";
const errors: string[] = [];
const hdr = () => ({ Authorization: `Bearer ${token}` });
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
async function api(request: APIRequestContext, method: "get" | "post" | "put", url: string, data?: unknown) {
  const res = await request[method](`${API}${url}`, { headers: hdr(), data });
  return { status: res.status(), body: await res.json().catch(() => ({})) };
}
function artworkPdf(file: string) {
  const stream = "BT /F1 18 Tf 40 100 Td (Proof artwork - synthetic test file) Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let pdf = "%PDF-1.4\n"; const off: number[] = [];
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

async function signIn(page: Page, email = EMAIL, password = PASSWORD) {
  await page.goto("/auth");
  await page.locator("#signin-email").fill(email);
  await page.locator("#signin-password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/);
  token = (await page.evaluate(() => localStorage.getItem("token"))) || "";
}

async function newJob(request: APIRequestContext, title: string) {
  const customers = await api(request, "get", "/customers?search=Seed&status=all");
  const customer = (customers.body.data?.customers || [])[0];
  const job = await api(request, "post", "/jobs", {
    title, customerId: customer._id, priority: "medium",
    items: [{ itemName: "Visiting cards", quantity: 100, unitPrice: 2, gstRate: 18, itemType: "Numbers", unit: "pieces" }],
    printSpecs: { quantity: 100, paperType: "300gsm art card" }
  });
  expect(job.status, JSON.stringify(job.body)).toBe(201);
  const id = job.body.data.job._id;
  expect((await api(request, "post", `/jobs/${id}/update-status`, { status: "design_in_progress" })).status).toBe(200);
  return { id, title };
}

test.describe.configure({ mode: "serial" });
const S: Record<string, any> = {};

test("a job cannot be moved to Proof Approved from the board until its proof is approved", async ({ page, request }) => {
  await signIn(page);
  S.job = await newJob(request, "UI proof job");
  await page.goto("/production");
  const card = page.locator("div", { hasText: S.job.title }).filter({ has: page.getByTitle(/Move to Proof Approved/) }).last();
  await card.getByTitle(/Move to Proof Approved/).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("proof-gate-blocked")).toBeVisible();
  await expect(dialog.getByText(/no proof for this job yet/i)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open Proofing" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Move job" })).toBeDisabled();
  await shot(page, "ui-proof-01-blocked");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("artwork upload → proof → customer approval through Proofing", async ({ page }) => {
  await signIn(page);
  const pdf = test.info().outputPath("proof-artwork.pdf");
  artworkPdf(pdf);
  await page.goto("/proofing");
  await page.getByRole("button", { name: /New proof/ }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByPlaceholder("Search job or customer").fill(S.job.title);
  await sheet.getByRole("option", { name: new RegExp(S.job.title) }).first().click();
  await sheet.locator("#proof-title").fill("UI visiting card proof");
  await sheet.locator('input[type="file"]').setInputFiles(pdf);
  await expect(sheet.getByText("proof-artwork.pdf")).toBeVisible();
  await sheet.getByRole("button", { name: "Save and mark sent" }).click();
  // Saving and sending opens "Share with customer"; close it and carry on from the list.
  await expect(page.getByRole("heading", { name: "Share with customer" })).toBeVisible();
  await shot(page, "ui-proof-02-proof-sent");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Share with customer" })).toHaveCount(0);
  // Record the customer's approval from the row's actions.
  await page.getByRole("button", { name: /^Actions for PRF/ }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Record approval" }).click();
  await page.locator("#approve-by").fill("Seed Customer");
  await page.getByRole("dialog").getByRole("button", { name: "Record approval" }).last().click();
  await expect(page.getByText(/approved/i).filter({ visible: true }).first()).toBeVisible();
  await shot(page, "ui-proof-03-proof-approved");
});

test("with the approved proof the same move succeeds", async ({ page }) => {
  await signIn(page);
  await page.goto("/production");
  const card = page.locator("div", { hasText: S.job.title }).filter({ has: page.getByTitle(/Move to Proof Approved/) }).last();
  await card.getByTitle(/Move to Proof Approved/).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("proof-gate-ok")).toBeVisible();
  await dialog.getByRole("button", { name: "Move job" }).click();
  await expect(page.getByText("Job moved").first()).toBeVisible();
  await shot(page, "ui-proof-04-moved");
});

test("exemption: reason is mandatory (inline), the record shows who/when/why", async ({ page, request }) => {
  await signIn(page);
  const job = await newJob(request, "UI exempt job");
  await page.goto("/production");
  const card = page.locator("div", { hasText: job.title }).filter({ has: page.getByTitle(/Move to Proof Approved/) }).last();
  await card.getByTitle(/Move to Proof Approved/).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Apply proof exemption").click();
  await dialog.locator("#proof-exempt-reason").fill("abc");
  await expect(dialog.getByText("Give a reason of at least 5 characters.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Move job" })).toBeDisabled();
  await dialog.locator("#proof-exempt-reason").fill("Reprint of artwork the customer already approved");
  await expect(dialog.getByRole("button", { name: "Move job" })).toBeEnabled();
  await shot(page, "ui-proof-05-exemption-form");
  await dialog.getByRole("button", { name: "Move job" }).click();
  await expect(page.getByText("Job moved").first()).toBeVisible();
  // Recorded on the job with the user and time.
  const status = await api(request, "get", `/jobs/${job.id}/proof-status`);
  expect(status.body.data.exemption).toMatchObject({ reason: "Reprint of artwork the customer already approved" });
  expect(status.body.data.exemption.byName).toBeTruthy();
  expect(status.body.data.exemption.at).toBeTruthy();
  // The audit log has the entry.
  const log = await api(request, "get", "/activity-log?search=Proof%20Approval%20Skipped&limit=5");
  expect(JSON.stringify(log.body)).toContain("Proof Approval Skipped");
});

test("a login without the exemption permission sees no bypass and the API refuses one", async ({ page, request }) => {
  await signIn(page);
  const job = await newJob(request, "UI no-bypass job");
  // A staff login with job rights but not "Jobs: Proof Exemption".
  const email = `proof-staff-${Date.now()}@example.test`;
  await createStaffLogin(email, "Passw0rd!", ["Jobs", "Jobs: View", "Jobs: Change Status", "Job Proofing"]);
  await page.evaluate(() => localStorage.clear());
  await signIn(page, email, "Passw0rd!");
  await page.goto("/production");
  const card = page.locator("div", { hasText: job.title }).filter({ has: page.getByTitle(/Move to Proof Approved/) }).last();
  await card.getByTitle(/Move to Proof Approved/).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("proof-gate-blocked")).toBeVisible();
  await expect(dialog.getByLabel("Apply proof exemption")).toHaveCount(0);
  await expect(dialog.getByText(/Only logins allowed to skip proof approval/)).toBeVisible();
  const bypass = await api(request, "post", `/jobs/${job.id}/update-status`, { status: "design_approved", skipProof: true, skipProofReason: "Trying to bypass" });
  expect(bypass.status).toBeGreaterThanOrEqual(403);
  await shot(page, "ui-proof-06-no-bypass");
});
