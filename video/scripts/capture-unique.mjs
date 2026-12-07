// Extra real screens for the "unique features" scenes (local demo stack only). Never clicks a Send button.
import { session, go } from './_lib.mjs';
const { b, p } = await session();
const shot = (n) => p.screenshot({ path: `assets/screens/${n}.png` });
const wait = (ms = 800) => p.waitForTimeout(ms);

await go(p, '/estimator', 1500);
await p.getByText('Design & pre-press').first().evaluate((el) => el.scrollIntoView({ block: 'center' })); await wait(); await shot('11-estimator-design-charge');

await go(p, '/payment-reminders', 1500);
await p.getByRole('tab', { name: /Settings/ }).click().catch(() => p.getByText('Settings').first().click()); await wait(1200); await shot('12-reminders-settings');
await go(p, '/payment-reminders', 1500);
await p.locator('tbody tr').first().getByRole('button', { name: /Send/ }).click(); await wait(1200); await shot('12b-reminder-send-dialog');
await p.keyboard.press('Escape');

await go(p, '/whatsapp', 2000); await shot('13-whatsapp');
await go(p, '/designer-timer', 1500); await shot('14-design-time');
await go(p, '/portal', 1500); await shot('15-customer-portal');
await go(p, '/delivery', 1500); await shot('16-dispatch');
await go(p, '/product-rates', 1500); await shot('17-product-rates');
await go(p, '/tally', 1500); await shot('18-tally');
await go(p, '/quotations', 1500);
await p.getByRole('button', { name: /New quotation/ }).click(); await wait(1500); await shot('19-new-quotation-dialog');
await b.close();
