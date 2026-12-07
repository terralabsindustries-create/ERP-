// Flow screens, part 3: submit the delivery (LOCAL demo DB) and capture dispatch + challan state.
import { session, go } from './_lib.mjs';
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
await p.getByPlaceholder('e.g. Visiting cards, 2 boxes').fill('Site brochures, 3 boxes');
await p.getByPlaceholder('682011').fill('673001');
await p.getByPlaceholder('KL 07 AB 1234').fill('KL 07 AB 1234');
await p.getByRole('button', { name: /^Schedule delivery$/ }).click(); await wait(2000);
await shot('dispatch-after');
await p.locator('tbody tr, [role=row]').first().click().catch(()=>{}); await wait(1500); await shot('dispatch-detail');
await b.close();
