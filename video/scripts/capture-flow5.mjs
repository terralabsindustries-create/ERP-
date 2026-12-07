// Flow screens, part 5: public customer portal page + masked portal admin shot. LOCAL demo only.
import { session, go, BASE } from './_lib.mjs';
const token = process.argv[2];
const { b, p } = await session();
const shot = (n, o = {}) => p.screenshot({ path: `.work/flow/${n}.png`, ...o });
const wait = (ms = 900) => p.waitForTimeout(ms);
await p.goto(`${BASE}/customer-portal/${token}`, { waitUntil: 'networkidle' }).catch(() => {}); await wait(2500);
await shot('portal-public');
await shot('portal-public-full', { fullPage: true });
await b.close();
