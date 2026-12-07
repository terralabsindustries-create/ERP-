// Real screen recordings of the working flow, with a visible cursor. LOCAL demo stack only.
// Dialogs are filled but never submitted (cancelled), so no demo data changes.
import { session, go } from './_lib.mjs';
import fs from 'fs';
import { execFileSync } from 'child_process';

const CURSOR = `(() => {
  const mk = () => {
    if (document.getElementById('__cur')) return;
    const d = document.createElement('div'); d.id = '__cur';
    d.style.cssText = 'position:fixed;left:-50px;top:-50px;width:36px;height:36px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 3px 5px rgba(0,0,0,.35))';
    d.innerHTML = '<svg viewBox="0 0 24 24" width="36" height="36"><path d="M4 2l15 9-6.5 1.6L9.4 19z" fill="#fff" stroke="#1f1609" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(d);
    const r = document.createElement('div'); r.id = '__rip';
    r.style.cssText = 'position:fixed;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:99px;border:3px solid #f5a000;z-index:2147483646;pointer-events:none;opacity:0';
    document.documentElement.appendChild(r);
    addEventListener('mousemove', (e) => { d.style.left = e.clientX - 4 + 'px'; d.style.top = e.clientY - 3 + 'px'; }, true);
    addEventListener('mousedown', (e) => { r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; r.animate([{ opacity: 1, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(1.2)' }], { duration: 450 }); }, true);
  };
  if (document.readyState !== 'loading') mk(); else addEventListener('DOMContentLoaded', mk);
})();`;

async function clip(name, fn) {
  fs.rmSync('assets/screens/_rec', { recursive: true, force: true });
  const { b, ctx, p } = await session({ video: true });
  await ctx.addInitScript(CURSOR);
  await fn(p);
  const v = p.video(); await ctx.close(); await b.close();
  const webm = await v.path();
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', webm, '-r', '30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', `assets/screens/${name}.mp4`]);
  console.log('wrote', name);
}
const wait = (p, ms = 600) => p.waitForTimeout(ms);
const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const move = async (p, loc, steps = 28) => { const c = await center(loc); await p.mouse.move(c.x, c.y, { steps }); await wait(p, 250); return c; };
const click = async (p, loc) => { const c = await move(p, loc); await p.mouse.click(c.x, c.y); await wait(p, 500); };
const type = async (p, loc, text) => { await click(p, loc); await p.keyboard.type(text, { delay: 70 }); await wait(p, 400); };

const only = process.argv[2];
const run = (n) => !only || only === n;

if (run('job')) await clip('clip-new-job', async (p) => {
  await go(p, '/jobs', 1500);
  await p.mouse.move(900, 400, { steps: 5 });
  await click(p, p.getByRole('button', { name: /New Job Ticket/ }).first()); await wait(p, 900);
  await type(p, p.getByPlaceholder('Enter job title'), 'Product catalogues · 500');
  await click(p, p.getByText('Search customer by name, company or phone').first()); await p.keyboard.type('Malabar', { delay: 90 }); await wait(p, 900);
  await click(p, p.getByText('Malabar Realty').last()); await wait(p, 500);
  await type(p, p.getByPlaceholder('e.g. 1000'), '500');
  await type(p, p.getByPlaceholder('e.g. A4, 3.5×2 in'), 'A4, 12 pages');
  await type(p, p.getByPlaceholder('e.g. Art Card 300 GSM'), 'Art paper 170 GSM');
  await wait(p, 1200);
  await click(p, p.getByRole('button', { name: /Cancel/ }).first().or(p.getByRole('button', { name: /Close/ }).first())).catch(() => {});
});

if (run('delivery')) await clip('clip-schedule-delivery', async (p) => {
  await go(p, '/delivery', 6000);
  await p.mouse.move(1200, 450, { steps: 5 });
  await click(p, p.getByRole('button', { name: /Schedule delivery/ }).first()); await wait(p, 900);
  await click(p, p.getByPlaceholder('Search jobs by title or customer')); await p.keyboard.type('Site', { delay: 90 }); await wait(p, 1100);
  await click(p, p.getByText('Site brochures · 1,500').last()); await wait(p, 900);
  await type(p, p.getByPlaceholder('Who receives it'), 'Anand Menon');
  await type(p, p.getByPlaceholder('e.g. Visiting cards, 2 boxes'), 'Site brochures, 3 boxes');
  await type(p, p.getByPlaceholder('KL 07 AB 1234'), 'KL 07 AB 1234');
  await wait(p, 1200);
  await click(p, p.getByRole('button', { name: /Cancel/ }).first());
});

if (run('payment')) await clip('clip-record-payment', async (p) => {
  await go(p, '/payments', 1500);
  await p.mouse.move(1000, 500, { steps: 5 });
  await click(p, p.getByRole('button', { name: /Record payment/ }).first()); await wait(p, 900);
  await click(p, p.getByText('Search customer by name, company or phone').first()); await p.keyboard.type('Malabar', { delay: 90 }); await wait(p, 900);
  await click(p, p.getByText('Malabar Realty').last()); await wait(p, 900);
  await type(p, p.getByPlaceholder('0.00'), '20000');
  const sels = p.locator('dialog select, [role=dialog] select');
  console.log('selects', await sels.count());
  await wait(p, 1200);
  await click(p, p.getByRole('button', { name: /Cancel/ }).first());
});

if (run('quote')) await clip('clip-estimate-to-quote', async (p) => {
  await go(p, '/estimator', 1500);
  await p.mouse.move(1000, 500, { steps: 5 }); await wait(p, 800);
  await click(p, p.getByRole('button', { name: /Create quotation/ }).first()); await wait(p, 2200);
  await p.mouse.move(900, 300, { steps: 20 }); await wait(p, 1500);
});

if (run('qmenu')) await clip('clip-quotation-menu', async (p) => {
  await go(p, '/quotations', 1500);
  await p.mouse.move(1000, 600, { steps: 5 }); await wait(p, 600);
  await click(p, p.locator('tbody tr').first().locator('button').last()); await wait(p, 800);
  for (const t of ['Print', 'Download PDF', 'Send on WhatsApp', 'Convert to sales order', 'Convert to invoice']) {
    await move(p, p.getByText(t, { exact: true }).first(), 18); await wait(p, 650);
  }
  await wait(p, 600);
});
