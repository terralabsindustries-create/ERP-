import { test, expect } from "@playwright/test";
import { signIn } from "./ui-helpers";

test("Edit Customer: all errors inline at once, first invalid field focused, values kept, GSTIN/state warning, valid save", async ({ page }) => {
  await signIn(page);
  await page.goto("/customers");
  await page.getByPlaceholder(/Search/i).first().fill("Ravi");
  await page.getByRole("button", { name: "Actions for Ravi Kumar" }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Edit customer" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Edit Customer")).toBeVisible();

  await dialog.locator("#name").fill("");
  await dialog.locator("#email").fill("bad-email");
  await dialog.locator("#phone").fill("12");
  await dialog.locator("#gstNumber").fill("29ABC");
  await dialog.locator("#paymentTermsDays").fill("900");
  await dialog.getByRole("button", { name: /Save|Update/ }).click();
  await expect(dialog.getByText("Customer name is required")).toBeVisible();
  await expect(dialog.getByText("Enter a valid email address")).toBeVisible();
  await expect(dialog.getByText("Enter a valid phone number")).toBeVisible();
  await expect(dialog.getByText("Enter 0 to 365 days")).toBeVisible();
  await expect(dialog.locator("#name")).toBeFocused();
  await expect(dialog.locator("#email")).toHaveValue("bad-email");

  await dialog.locator("#name").fill("Ravi Kumar");
  await dialog.locator("#email").fill("ravi@example.test");
  await dialog.locator("#phone").fill("9845012345");
  await dialog.locator("#paymentTermsDays").fill("45");
  await dialog.locator("#gstNumber").fill("29AABCU9603R1ZJ");
  await dialog.locator("#state").selectOption("Kerala");
  await expect(dialog.getByText(/registered in Karnataka, but the state is Kerala/)).toBeVisible();
  await dialog.locator("#state").selectOption("Karnataka");
  await dialog.getByRole("button", { name: /Save|Update/ }).click();
  await expect(page.getByText("Customer Updated Successfully").first()).toBeVisible();
});
