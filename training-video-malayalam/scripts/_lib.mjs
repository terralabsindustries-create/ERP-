// Shared capture helpers. Talks ONLY to the local demo stack (API :4111, UI :5184).
import { createRequire } from 'module';
const require = createRequire('/Users/macbookpro/Terra/ERP/Terra Erp/client/package.json');
export const { chromium } = require('@playwright/test');
export const API = 'http://localhost:4111/api';
export const BASE = 'http://localhost:5184';
export const CREDS = { email: 'owner@nilaprint.test', password: 'Demo@2026!' };

export async function token(creds = CREDS) {
  const r = await fetch(API + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(creds) });
  const j = await r.json();
  if (!j.token) throw new Error('login failed ' + JSON.stringify(j));
  return j.token;
}
let _tok;
export async function api(method, path, body, t) {
  t = t || _tok || (_tok = await token());
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  let j; try { j = JSON.parse(txt); } catch { j = txt; }
  if (!r.ok) { const e = new Error(`${method} ${path} -> ${r.status} ${txt.slice(0, 300)}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
export async function session({ scale = 1, viewport = { width: 1920, height: 1080 }, creds = CREDS, loggedIn = true } = {}) {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport, deviceScaleFactor: scale, locale: 'en-IN', timezoneId: 'Asia/Kolkata' });
  // Safety: the browser may reach only the local demo stack.
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (['localhost', '127.0.0.1'].includes(u.hostname) || u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
    return route.abort();
  });
  if (loggedIn) {
    const t = await token(creds);
    await ctx.addInitScript((tk) => { localStorage.setItem('token', tk); }, t);
  }
  const p = await ctx.newPage();
  return { b, ctx, p };
}
export async function go(p, path, wait = 1500) {
  await p.goto(BASE + path, { waitUntil: 'networkidle' }).catch(() => {});
  await p.waitForTimeout(wait);
}
