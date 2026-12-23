// Keeps one Chromium open for step-by-step exploration and capture (local demo stack only).
import { chromium, token, BASE } from './_lib.mjs';
const b = await chromium.launch({ args: ['--remote-debugging-port=9333'] });
const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata', acceptDownloads: true });
await ctx.route('**/*', (route) => {
  const u = new URL(route.request().url());
  if (['localhost', '127.0.0.1'].includes(u.hostname) || ['data:', 'blob:'].includes(u.protocol)) return route.continue();
  console.log('BLOCKED', u.href); return route.abort();
});
const t = await token();
await ctx.addInitScript((tk) => { if (!sessionStorage.getItem('__noauto')) localStorage.setItem('token', tk); }, t);
const p = await ctx.newPage();
await p.goto(BASE + '/');
console.log('ready');
setInterval(() => {}, 1 << 30);
