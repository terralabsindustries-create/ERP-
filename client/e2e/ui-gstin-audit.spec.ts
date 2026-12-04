import { test, expect } from "@playwright/test";
import { api, signIn, withDb } from "./ui-helpers";

/** GSTIN audit screen, driven through the UI. Setup writes legacy bad data straight to the isolated e2e DB. */
test("GSTIN audit: flagged customers, filters, inline validation, correction with reason, history", async ({ page, request }) => {
  const token = await signIn(page);
  const list = await api(request, token, "get", "/customers?search=Kochi&status=all");
  const owner = list.data.customers[0];
  await withDb(async (db) => {
    const c = db.collection("customers");
    const base = { phone: "9811100000", customerType: "Business", status: "active", isActive: true, userId: owner.userId, dataScope: owner.dataScope, createdBy: owner.createdBy || owner.userId, createdAt: new Date(), updatedAt: new Date() };
    await c.deleteMany({ name: /^GA / });
    await c.insertMany([
      { ...base, name: "GA Bad Format", gstNumber: "29ABC", state: "Karnataka" },
      { ...base, name: "GA Wrong State", gstNumber: "29AABCU9603R1ZJ", state: "Kerala" },
    ]);
  });
  await page.goto("/gstin-audit");
  await expect(page.getByText("GA Bad Format")).toBeVisible();
  await expect(page.getByText("GA Wrong State")).toBeVisible();
  await expect(page.getByText(/keep the details they were issued with/i).first()).toBeVisible();

  // Filters
  await page.locator("#gst-type").selectOption("GSTIN_STATE_MISMATCH");
  await expect(page.getByText("GA Bad Format")).toHaveCount(0);
  await page.locator("#gst-type").selectOption("all");
  await page.locator("#gst-search").fill("Bad Format");
  await expect(page.getByText("GA Wrong State")).toHaveCount(0);

  // Inline validation: invalid GSTIN and a missing reason are both shown, nothing is saved.
  const row = page.getByTestId("gstin-row-GA Bad Format");
  await row.getByRole("button", { name: /Save correction for GA Bad Format/ }).click();
  await expect(row.getByRole("alert").first()).toBeVisible();
  await expect(row.getByText(/at least 5 characters/)).toBeVisible();
  await row.getByLabel("Corrected GSTIN").fill("29AABCU9603R1ZX");
  await row.getByLabel("Reason *").fill("Certificate checked");
  await row.getByRole("button", { name: /Save correction/ }).click();
  await expect(row.getByText(/check digit/i)).toBeVisible();

  // A valid correction clears the row and is audited.
  await row.getByLabel("Corrected GSTIN").fill("29AABCU9603R1ZJ");
  await row.getByRole("button", { name: /Save correction/ }).click();
  await expect(page.getByText("Customer corrected").first()).toBeVisible();
  await expect(page.getByText("GA Bad Format")).toHaveCount(0);
  const fixed = await api(request, token, "get", "/customers?search=GA%20Bad&status=all");
  const h = await api(request, token, "get", `/customers/${fixed.data.customers[0]._id}/gstin-history`);
  expect(h.data.history[0].after.gstNumber).toBe("29AABCU9603R1ZJ");
});
