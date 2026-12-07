import { createRequire } from 'module';
const require = createRequire('/Users/macbookpro/Terra/ERP/Terra Erp/client/package.json');
export const { chromium } = require('@playwright/test');
export const BASE = 'http://localhost:5174';
export async function session({ video = false } = {}) {
  const login = await (await fetch('http://localhost:4101/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'demo@carbon.test', password: 'Passw0rd!' }) })).json();
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, ...(video ? { recordVideo: { dir: 'assets/screens/_rec', size: { width: 1920, height: 1080 } } } : {}) });
  await ctx.addInitScript((t) => { localStorage.setItem('token', t); }, login.token);
  const p = await ctx.newPage();
  return { b, ctx, p };
}
export async function go(p, path, wait = 1200) {
  await p.goto(BASE + path, { waitUntil: 'networkidle' }).catch(() => {});
  await p.waitForTimeout(wait);
}
