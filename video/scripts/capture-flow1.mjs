// Flow screens, part 1 (LOCAL demo stack only). Opens dialogs but never submits/sends.
import { session, go } from './_lib.mjs';
const { b, p } = await session();
const shot = (n) => p.screenshot({ path: `.work/flow/${n}.png` });
const wait = (ms = 900) => p.waitForTimeout(ms);
import fs from 'node:fs'; fs.mkdirSync('.work/flow', { recursive: true });

await go(p, '/customers', 1500); await shot('customers');
await p.getByRole('button', { name: /Add customer/ }).click(); await wait(1200); await shot('customers-add'); await p.keyboard.press('Escape'); await wait();

await go(p, '/jobs', 1500); await shot('jobs');
await p.getByRole('button', { name: /New Job Ticket/ }).first().click(); await wait(1500); await shot('jobs-new'); await p.keyboard.press('Escape'); await wait();

await go(p, '/payments', 1500);
await p.getByRole('button', { name: /Record payment/ }).click(); await wait(1500); await shot('payments-record'); await p.keyboard.press('Escape'); await wait();

await go(p, '/delivery', 1500);
await p.getByRole('button', { name: /Schedule delivery/ }).click(); await wait(1500); await shot('delivery-schedule'); await p.keyboard.press('Escape'); await wait();

await go(p, '/sales-orders', 1500);
await p.getByRole('button', { name: /New order/ }).first().click(); await wait(1500); await shot('sales-order-new'); await p.keyboard.press('Escape'); await wait();

await go(p, '/tally', 1500); await shot('tally');
await go(p, '/gst-reports', 1500); await shot('gst-reports');
await b.close();
