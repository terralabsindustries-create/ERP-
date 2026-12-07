import { createRequire } from 'module';
const require = createRequire('/Users/macbookpro/Terra/ERP/Terra Erp/client/package.json');
const { chromium } = require('@playwright/test');
const art = [
  ['gym-leaflet', '#17110a', '#f5a000', 'ZENITH FITNESS', 'Your best year starts here', 'Join before 31 Dec · Free trial week'],
  ['product-label', '#e8f1e4', '#2f6b3a', 'GREENLEAF ORGANICS', 'Cold-pressed coconut oil', 'Net 500 ml · 100% organic'],
  ['menu-card', '#fbf1e0', '#b3401f', 'COASTAL FOODS', 'Today\'s Specials', 'Karimeen fry · Prawn roast · Appam'],
];
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 900, height: 1200 } });
for (const [n, bg, fg, brand, h, sub] of art) {
  await p.setContent(`<body style="margin:0;width:900px;height:1200px;background:${bg};font-family:Georgia,serif;display:flex;flex-direction:column;justify-content:space-between;padding:80px;box-sizing:border-box;color:${fg}">
  <div style="letter-spacing:.3em;font:600 28px sans-serif">${brand}</div>
  <div><div style="font-size:110px;line-height:1.05;font-weight:700">${h}</div><div style="margin-top:36px;font:400 36px sans-serif;opacity:.85">${sub}</div></div>
  <div style="height:14px;background:${fg};width:240px"></div></body>`);
  await p.screenshot({ path: `assets/sample-artwork/${n}.png` });
}
await b.close();
