// Real 1920x1080 screenshots of the LOCAL demo stack (demo data only).
import { session, go } from './_lib.mjs';
const { b, p } = await session();
const shot = (n) => p.screenshot({ path: `assets/screens/${n}.png` });
const rowMenu = async (i) => { await p.locator('tbody tr').nth(i).locator('button').last().click(); await p.waitForTimeout(600); };

await go(p, '/'); await shot('01-dashboard');
await p.getByText('Production pipeline').first().scrollIntoViewIfNeeded(); await p.mouse.wheel(0, 380); await p.waitForTimeout(700); await shot('01b-dashboard-pipeline');

await go(p, '/production'); await shot('02-board');
await p.locator('button').filter({ has: p.locator('svg') }).nth(0).waitFor();
await p.mouse.click(298, 28); await p.waitForTimeout(900); await shot('02b-board-wide');

await go(p, '/estimator'); await shot('03-estimator');
await go(p, '/quotations'); await shot('03c-quotations'); await rowMenu(1); await shot('03d-quotation-menu');

await go(p, '/proofing'); await shot('04-proofing');
await p.locator('tbody tr').first().click(); await p.waitForTimeout(1800); await shot('04b-proof-detail');

await go(p, '/invoices'); await shot('05-invoices'); await rowMenu(0); await shot('05b-invoice-menu');
await p.getByText('Open invoice').click(); await p.waitForTimeout(2200); await shot('05c-invoice-detail');
await go(p, '/payment-reminders'); await shot('06-payment-reminders');

await go(p, '/costs'); await shot('07-costs'); await p.mouse.wheel(0, 700); await p.waitForTimeout(700); await shot('07b-costs-breakdown');
await go(p, '/inventory'); await shot('08-inventory');
await p.getByRole('tab', { name: /To reorder/ }).click().catch(() => p.getByText('To reorder').first().click()); await p.waitForTimeout(800); await shot('08b-inventory-reorder');

await go(p, '/walk-in-jobs'); await shot('09-counter-jobs');
await go(p, '/emergency-orders'); await shot('10-rush-orders');
await b.close();
