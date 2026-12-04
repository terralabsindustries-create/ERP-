import { test, expect, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * HSN/SAC defaults screen, driven through the UI (not run by the author):
 * inline validation, add/edit/remove a category default, the "products without HSN"
 * list, and that an order made afterwards takes the category default — but never a code
 * for a category without one.
 */
const EMAIL = "e2e-admin@example.test";
const PASSWORD = "Passw0rd!";
const API = "http://127.0.0.1:4101/api";
const SHOTS = path.join(process.cwd(), "e2e-results", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const errors: string[] = [];
let token = "";
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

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
}

test.describe.configure({ mode: "serial" });

test("the screen explains precedence and warns that nothing is applied to categories without a default", async ({ page }) => {
  await signIn(page);
  await page.goto("/hsn-defaults");
  await expect(page.getByRole("heading", { name: "HSN/SAC defaults" })).toBeVisible();
  await expect(page.getByText(/quotation, then the product's own HSN\/SAC, then the category default/)).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Do not use 4911 for everything");
  // Empty on a fresh database; other specs in the run may already have added defaults.
  await expect(page.getByText("No category defaults yet").or(page.getByRole("table").first())).toBeVisible();
  await shot(page, "ui-hsn-01-empty");
});

test("inline validation, then a goods default and a services default are saved", async ({ page }) => {
  await signIn(page);
  await page.goto("/hsn-defaults");
  await page.getByRole("button", { name: /Add default/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Save default" }).click();
  await expect(dialog.getByText("Choose or type the product category.")).toBeVisible();
  await expect(dialog.locator("#hsnd-category")).toBeFocused();
  await dialog.locator("#hsnd-category").fill("Offset Cards");
  await dialog.locator("#hsnd-code").fill("49");
  await dialog.getByRole("button", { name: "Save default" }).click();
  await expect(dialog.getByText("An HSN (goods) code is 4 to 8 digits.")).toBeVisible();
  await dialog.locator("#hsnd-code").fill("4911");
  await dialog.getByRole("button", { name: "Save default" }).click();
  await expect(page.getByText("Default saved").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "4911" }).first()).toBeVisible();

  await page.getByRole("button", { name: /Add default/ }).click();
  const d2 = page.getByRole("dialog");
  await d2.locator("#hsnd-category").fill("Design Service");
  await d2.locator("#hsnd-kind").selectOption("sac");
  await d2.locator("#hsnd-code").fill("9983");
  await d2.getByRole("button", { name: "Save default" }).click();
  await expect(d2.getByText("A SAC (services) code is 6 digits.")).toBeVisible();
  await d2.locator("#hsnd-code").fill("998391");
  await d2.getByRole("button", { name: "Save default" }).click();
  await expect(page.getByRole("cell", { name: "998391" }).first()).toBeVisible();
  await expect(page.getByText("SAC (service)")).toBeVisible();
  await shot(page, "ui-hsn-02-defaults");
});

test("products without a code are listed; a covered category is marked, an uncovered one is flagged", async ({ page, request }) => {
  await signIn(page);
  const create = (productName: string, materialType: string) => request.post(`${API}/product-rates`, { headers: { Authorization: `Bearer ${token}` }, data: { materialType, productName, unit: "pieces", gstRate: 18, rules: [{ slabs: [{ from: 1, to: null, exclusiveRate: 5 }] }] } });
  expect((await create("UI Plain Cards", "Offset Cards")).status()).toBeLessThan(300);
  expect((await create("UI Mystery Item", "Unclassified Stuff")).status()).toBeLessThan(300);
  await page.goto("/hsn-defaults");
  const list = page.getByRole("list", { name: "Products without HSN" });
  const covered = list.getByRole("listitem").filter({ hasText: "UI Plain Cards" });
  await expect(covered.getByText("Category default applies")).toBeVisible();
  const uncovered = list.getByRole("listitem").filter({ hasText: "UI Mystery Item" });
  await expect(uncovered.getByText("No code")).toBeVisible();
  await expect(uncovered.getByRole("link", { name: "Open product" })).toHaveAttribute("href", /product-rates/);
  await shot(page, "ui-hsn-03-products-without-hsn");
});

test("an order takes the category default; an uncovered category gets a warning, not a code; edit and remove work", async ({ page, request }) => {
  await signIn(page);
  const headers = { Authorization: `Bearer ${token}` };
  const rates = await (await request.get(`${API}/product-rates?search=UI`, { headers })).json();
  const products = rates.data.products as any[];
  const plain = products.find((p) => p.productName === "UI Plain Cards");
  const mystery = products.find((p) => p.productName === "UI Mystery Item");
  const customers = await (await request.get(`${API}/customers?search=Seed&status=all`, { headers })).json();
  const customerId = customers.data.customers[0]._id;
  const price = async (productId: string) => (await (await request.post(`${API}/product-rates/price`, { headers, data: { customerId, lines: [{ productId, copies: 10 }] } })).json()).data;
  expect((await price(plain._id)).hsnWarnings).toHaveLength(0);
  expect((await price(mystery._id)).hsnWarnings[0].code).toBe("HSN_MISSING"); // never a universal code
  // Edit through the UI, then the new code is used for new documents.
  await page.goto("/hsn-defaults");
  await page.getByRole("button", { name: "Actions for Offset Cards" }).first().click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await page.locator("#hsnd-code").fill("4901");
  await page.getByRole("dialog").getByRole("button", { name: "Save default" }).click();
  await expect(page.getByRole("cell", { name: "4901" }).first()).toBeVisible();
  // Remove through the UI; the product is flagged again.
  await page.getByRole("button", { name: "Actions for Offset Cards" }).first().click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await page.getByRole("button", { name: /^(Confirm|Delete|Remove)/ }).last().click();
  await expect(page.getByText("Default removed").first()).toBeVisible();
  expect((await price(plain._id)).hsnWarnings[0].code).toBe("HSN_MISSING");
  await shot(page, "ui-hsn-04-removed");
});
