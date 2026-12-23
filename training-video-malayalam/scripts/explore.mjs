import { session, go } from './_lib.mjs';
import fs from 'fs';
const routes = process.argv.slice(2);
const out = '/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/.work/explore';
fs.mkdirSync(out, { recursive: true });
const { b, p } = await session();
for (const r of routes) {
  await go(p, r, 2000);
  const name = r.replace(/\//g, '_') || '_root';
  await p.screenshot({ path: `${out}/${name}.png` });
  const info = await p.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const t = (sel) => [...document.querySelectorAll(sel)].filter(vis).map((e) => (e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ')).filter(Boolean);
    const main = document.querySelector('main') || document.body;
    return { h: t('h1,h2,h3'), buttons: t('main button, main a[role=tab], main [role=tab]'), inputs: t('main input, main textarea'), text: main.innerText.slice(0, 1500) };
  });
  console.log('=== ' + r + '\n' + JSON.stringify(info, null, 0).slice(0, 3000));
}
await b.close();
