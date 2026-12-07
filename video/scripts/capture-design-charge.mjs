import { session, go } from './_lib.mjs';
const { b, p } = await session();
const shot = (n) => p.screenshot({ path: `assets/screens/${n}.png` });
const wait = (ms = 800) => p.waitForTimeout(ms);
// Estimator: design & pre-press charge flows into the total
await go(p, '/estimator', 1500);
await p.locator('input[value="1000"]').first().click({ clickCount: 3 }); await p.keyboard.type('2000');
await p.getByText('Design & pre-press').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
const f = p.getByText('Design & pre-press').first().locator('xpath=ancestor::div[1]').locator('input').first();
await f.click({ clickCount: 3 }); await p.keyboard.type('1500'); await wait(900);
await shot('11b-estimator-design-charge-filled');
// Quotation with design charge
await go(p, '/quotations', 1500);
await p.getByRole('button', { name: /New quotation/ }).click(); await wait(1200);
await p.getByText('Search customer by name').click(); await wait(500); await p.keyboard.type('Aster'); await wait(700);
await p.getByText('Aster Dental Clinic').first().click(); await wait(500);
await p.getByPlaceholder('Type or pick an inventory item').fill('Prescription pads, 100 sheets'); 
await p.locator('input[value="1"]').first().fill('100');
await p.getByPlaceholder('0.00').first().fill('85'); await wait(500);
await p.getByText('Design charge (₹)').locator('xpath=ancestor::div[1]').locator('input').first().fill('1500'); await wait(900);
await shot('19b-quotation-design-charge');
await b.close();
