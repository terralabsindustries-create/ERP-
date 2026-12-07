// Flow screens, part 2: schedule a real delivery + create a portal link in the LOCAL demo DB only.
import { session, go, BASE } from './_lib.mjs';
const { b, p } = await session();
const shot = (n) => p.screenshot({ path: `.work/flow/${n}.png` });
const wait = (ms = 900) => p.waitForTimeout(ms);

await go(p, '/delivery', 1500);
await p.getByRole('button', { name: /Schedule delivery/ }).click(); await wait(1000);
await p.getByPlaceholder('Search jobs by title or customer').fill('Site brochures'); await wait(1200);
await p.getByText('Site brochures · 1,500').first().click(); await wait(900);
await p.getByPlaceholder('Who receives it').fill('Anand Menon'); 
await p.getByPlaceholder('+91 98470 00000').fill('+91 94462 34567');
await p.getByPlaceholder('Building, street, area').fill('12 MG Road');
await p.locator('input').filter({ hasNot: p.locator('[placeholder]') }).nth(0).count();
await wait(500); await shot('delivery-filled');
await p.getByPlaceholder('e.g. Visiting cards, 2 boxes').fill('Site brochures, 3 boxes'); await wait(600);
await shot('delivery-filled2');
await b.close();
