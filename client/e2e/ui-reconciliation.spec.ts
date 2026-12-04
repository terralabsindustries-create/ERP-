import { test, expect } from "@playwright/test";
import { api, signIn, withDb } from "./ui-helpers";

/** Orphaned-account report, driven through the UI. The orphan is created by deleting an account behind the app's back (setup only). */
test("reconciliation: orphaned payment is listed, re-link needs an account and a reason, only the link changes", async ({ page, request }) => {
  const token = await signIn(page);
  const customers = await api(request, token, "get", "/customers?search=Ravi&status=all");
  const ravi = customers.data.customers[0];
  const acct = (await api(request, token, "post", "/payment-accounts", { kind: "cash", nickname: "Orphan Till", openingBalance: 0 })).data.account;
  const pay = (await api(request, token, "post", "/payments", { customerId: ravi._id, amount: 123, paymentMethod: "cash", status: "completed", paymentAccountId: acct._id })).data.payment;
  await withDb(async (db) => { await db.collection("paymentaccounts").deleteOne({ nickname: "Orphan Till" }); });

  await page.goto("/account-reconciliation");
  const row = page.getByTestId(`orphan-${pay.receiptNumber}`);
  await expect(row).toBeVisible();
  await expect(row.getByText("Account no longer exists")).toBeVisible();
  await expect(row.getByText("₹123")).toBeVisible();

  // Nothing chosen: both problems show inline.
  await row.getByRole("button", { name: `Re-link ${pay.receiptNumber}` }).click();
  await expect(row.getByText("Choose the account to link to")).toBeVisible();
  await expect(row.getByText(/at least 5 characters/)).toBeVisible();

  await row.getByLabel("Link to account").selectOption({ label: "Shop Counter Cash" });
  await row.getByLabel("Reason / note *").fill("Till was re-created after a restore");
  await row.getByRole("button", { name: `Re-link ${pay.receiptNumber}` }).click();
  await expect(page.getByText("Re-linked").first()).toBeVisible();
  await expect(page.getByTestId(`orphan-${pay.receiptNumber}`)).toHaveCount(0);
  await expect(page.getByText(/Till was re-created after a restore/)).toBeVisible(); // audit trail

  const after = await api(request, token, "get", `/payments/${pay._id}`);
  expect(after.data.payment.amount).toBe(123); // amount untouched
});
