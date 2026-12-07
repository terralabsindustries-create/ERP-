// Short real screen recordings (1920x1080, no cursor; cursor is drawn in Remotion).
import { session, go } from './_lib.mjs';
import fs from 'fs';
async function clip(name, fn) {
  fs.rmSync('assets/screens/_rec', { recursive: true, force: true });
  const { b, ctx, p } = await session({ video: true });
  await fn(p);
  const v = p.video(); await ctx.close(); await b.close();
  fs.copyFileSync(await v.path(), `assets/screens/${name}.webm`);
}
if (!process.argv[2]) await clip('clip-board-drag', async (p) => {
await go(p, '/production', 1500);
await p.mouse.click(298, 28); await p.waitForTimeout(1200);
const card = p.getByText('Packaging boxes · 3,000').first();
const from = await card.boundingBox();
const target = await p.getByText('Plates & Make-ready').first().boundingBox();
await p.mouse.move(from.x + 40, from.y + 10); await p.waitForTimeout(500);
await p.mouse.down(); await p.mouse.move(from.x + 140, from.y + 40, { steps: 10 });
await p.mouse.move(target.x + 60, target.y + 150, { steps: 30 }); await p.waitForTimeout(500);
await p.mouse.up(); await p.waitForTimeout(2000);
});
await clip('clip-estimator-edit', async (p) => {
await go(p, '/estimator', 1500);
const qty = p.locator('input[value="1000"]').first();
await qty.click({ clickCount: 3 }); await p.keyboard.type('2500', { delay: 180 }); await p.waitForTimeout(2200);
});
if (!process.argv[2]) await clip('clip-invoice-menu', async (p) => {
await go(p, '/invoices', 1200);
await p.locator('tbody tr').first().locator('button').last().click(); await p.waitForTimeout(1500);
await p.getByText('Print', { exact: true }).hover(); await p.waitForTimeout(700);
await p.getByText('Send on WhatsApp').hover(); await p.waitForTimeout(1500);
});
