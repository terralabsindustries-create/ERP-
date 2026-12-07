// Scratch capture of candidate pages from the LOCAL demo stack (read-only, no clicks).
import { session, go } from './_lib.mjs';
const { b, p } = await session();
const pages = ['customers','jobs','sales-orders','delivery','payments','payment-collections','collection-verification','calendar','reports','portal','recurring-invoices','pricing','discounts','purchase-orders','vendors','purchase-bills','tally','gst-reports','team','staff','product-rates','whatsapp','accounts','bill-review','inventory'];
for (const n of pages) {
  await go(p, '/' + n, 1500);
  await p.screenshot({ path: `.work/cand/${n}.png` });
  console.log(n, p.url());
}
await b.close();
