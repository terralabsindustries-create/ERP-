import { test, expect, type Page } from "@playwright/test";

/**
 * Regression: /gst-reports must not crash when the API answers with an older (or
 * cached) report that lacks the fields added with the B2B / B2CL / B2CS
 * classification work (gstr1.invoices, gstr1.sections, gstr1.gstinReview,
 * reconciliation.gstr1NetOfNotes …). The frontend and backend deploy separately,
 * and a browser revalidating with an ETag (HTTP 304) is handed its cached copy,
 * which can be the older shape. The page then crashed with
 * "TypeError: Cannot read properties of undefined (reading 'filter')".
 */
const EMAIL = "e2e-admin@example.test";
const PASSWORD = "Passw0rd!";

type Report = Record<string, any>;
const olderShape = (r: Report): Report => {
  const c = JSON.parse(JSON.stringify(r));
  for (const k of ["invoices", "sections", "gstinReview", "gstinReviewNotes"]) delete c.gstr1?.[k];
  for (const k of ["checks", "gstr1NetOfNotes", "gstr3bOutward", "hsnNet"]) delete c.reconciliation?.[k];
  return c;
};
const sparse = (r: Report): Report => {
  const c = olderShape(r);
  for (const k of ["b2b", "b2cl", "b2cs", "cdnr", "cdnur", "hsnB2B", "hsnB2C", "docs"]) delete c.gstr1[k];
  c.registers = {};
  c.warnings = undefined;
  c.reconciliation = { ...c.reconciliation, balanced: true };
  return c;
};

async function open(page: Page, transform: ((r: Report) => Report) | null) {
  const crashes: string[] = [];
  page.on("pageerror", (e) => crashes.push(e.message));
  await page.goto("/auth");
  await page.locator("#signin-email").fill(EMAIL);
  await page.locator("#signin-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/);
  if (transform) {
    await page.route("**/api/gst-reports?*", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: { ...body, data: transform(body.data) } });
    });
  }
  const loaded = page.waitForResponse((r) => r.url().includes("/api/gst-reports?") && r.ok());
  await page.goto("/gst-reports?month=2026-12");
  await loaded;
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("GST returns").first()).toBeVisible();
  await expect(page.getByText(/Filing preparation report/i)).toBeVisible();
  await expect(page.getByText(/Couldn't load this page/i)).toHaveCount(0);
  return crashes;
}

test("the current report shape renders the classification cards", async ({ page }) => {
  const crashes = await open(page, null);
  await expect(page.getByText("GSTR-1 sales classification")).toBeVisible();
  await expect(page.getByRole("button", { name: /GSTIN to correct/ })).toBeVisible();
  expect(crashes).toEqual([]);
});

test("an older report without the new fields does not crash the page", async ({ page }) => {
  const crashes = await open(page, olderShape);
  await expect(page.getByText("GSTR-1 sales classification")).toHaveCount(0); // the cards need the new fields
  expect(crashes).toEqual([]);
});

test("a sparse report (missing lists) does not crash the page", async ({ page }) => {
  const crashes = await open(page, sparse);
  expect(crashes).toEqual([]);
});
