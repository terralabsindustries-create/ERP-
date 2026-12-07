// Flow screens, part 4: dispatch (clean), customer portal link + public portal page. LOCAL demo DB only.
import { session, go, BASE } from './_lib.mjs';
const { b, p } = await session();
const shot = (n) => p.screenshot({ path: `.work/flow/${n}.png` });
const wait = (ms = 900) => p.waitForTimeout(ms);

await go(p, '/delivery', 6500); await shot('dispatch-list');
await p.locator('tbody tr').first().click(); await wait(1500); await shot('dispatch-drawer');

await go(p, '/portal', 1500);
await p.getByText('Search customer by name, company or phone').click(); await wait(500);
await p.keyboard.type('Malabar'); await wait(1000);
await shot('portal-search');
await p.getByText('Malabar Realty').first().click(); await wait(600);
await p.getByRole('button', { name: /Create link/ }).click(); await wait(2500);
await shot('portal-created');
console.log(await p.locator('body').innerText().then(t => (t.match(/customer-portal\/[A-Za-z0-9_-]+/g) || []).join('\n')));
await b.close();
