// Fictional demo files: a shop logo and a brochure artwork proof (rendered locally).
import { chromium } from './_lib.mjs';
const OUT = '/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/assets/demo-files';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 600, height: 600 } });
await p.setContent(`<div style="width:600px;height:600px;display:flex;align-items:center;justify-content:center;background:#fff;font-family:Georgia,serif">
<div style="text-align:center"><div style="width:220px;height:220px;border-radius:50%;margin:0 auto;background:linear-gradient(135deg,#0a7b83,#1d4e89);display:flex;align-items:center;justify-content:center;color:#fff;font-size:120px;font-weight:bold">N</div>
<div style="margin-top:30px;font-size:54px;color:#1d4e89;font-weight:bold">Nila Print House</div><div style="font-size:26px;color:#0a7b83;letter-spacing:6px">THRISSUR</div></div></div>`);
await p.screenshot({ path: `${OUT}/nila-logo.png` });
await p.setViewportSize({ width: 1754, height: 1240 });
await p.setContent(`<div style="width:1754px;height:1240px;display:flex;font-family:Georgia,serif;background:#fbfaf5">
${[['#2f6b3a','Thanal Ayurveda Clinic','Traditional care for modern life','Panchakarma · Pizhichil · Njavarakizhi'],['#d9a441','Our Treatments','Expert doctors, 20 years of care','Back pain · Stress relief · Skin care'],['#2f6b3a','Book a consultation','Mon–Sat · 9 AM – 6 PM','Phone: 90000 22222 · Thrissur']].map(([c,h,s,t])=>`<div style="flex:1;border-right:2px dashed #bbb;padding:70px 50px;display:flex;flex-direction:column;gap:40px">
<div style="height:380px;border-radius:24px;background:linear-gradient(160deg,${c},#a9c79a)"></div>
<div style="font-size:54px;font-weight:bold;color:${c}">${h}</div><div style="font-size:34px;color:#444">${s}</div><div style="font-size:28px;color:#666">${t}</div></div>`).join('')}
</div>`);
await p.screenshot({ path: `${OUT}/thanal-brochure-proof-v1.png` });
await p.pdf?.call;
await b.close();
console.log('done');
