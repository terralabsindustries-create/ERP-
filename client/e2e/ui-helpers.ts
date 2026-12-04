import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import * as path from "node:path";

export const EMAIL = "e2e-admin@example.test";
export const PASSWORD = "Passw0rd!";
export const API = "http://127.0.0.1:4101/api";
export const E2E_DB = process.env.E2E_MONGODB_URI || "mongodb://127.0.0.1:27017/terralabs_e2e";

export async function signIn(page: Page) {
  await page.goto("/auth");
  await page.locator("#signin-email").fill(EMAIL);
  await page.locator("#signin-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/auth/);
  return (await page.evaluate(() => localStorage.getItem("token"))) || "";
}

export async function api(request: APIRequestContext, token: string, method: "get" | "post" | "put", url: string, data?: unknown) {
  const res = await request[method](`${API}${url}`, { headers: { Authorization: `Bearer ${token}` }, data });
  const body = await res.json().catch(() => ({}));
  return { status: res.status(), body, data: body?.data ?? body };
}

/** Setup only: runs a callback against the isolated e2e database (refuses anything non-local). */
export async function withDb<T>(fn: (db: any) => Promise<T>): Promise<T> {
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(E2E_DB)) throw new Error("Refusing a non-local e2e database");
  const req = createRequire(path.join(process.cwd(), "..", "backend", "package.json"));
  const mongoose = req("mongoose");
  const conn = await mongoose.createConnection(E2E_DB).asPromise();
  try { return await fn(conn.db); } finally { await conn.close(); }
}

/**
 * Setup only: a staff login in the admin's business with the given permissions, written straight to the
 * isolated e2e database (creating users through the API sends an invitation e-mail, which is not configured).
 */
export async function createStaffLogin(email: string, password: string, permissions: string[]) {
  const req = createRequire(path.join(process.cwd(), "..", "backend", "package.json"));
  const bcrypt = req("bcryptjs");
  const hash = await bcrypt.hash(password, 4);
  await withDb(async (db) => {
    const admin = await db.collection("users").findOne({ email: EMAIL });
    if (!admin) throw new Error("seeded admin not found");
    const { _id, ...rest } = admin;
    await db.collection("users").insertOne({ ...rest, email, password: hash, fullName: "E2E Staff", role: "staff", canViewAllData: true, permissions, createdAt: new Date(), updatedAt: new Date() });
  });
}
