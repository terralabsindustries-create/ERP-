// Rasterise the app's real PDFs (invoice, quotation, job card) from the LOCAL demo stack with pdf.js.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from './_lib.mjs';
const dir = path.resolve(import.meta.dirname, '../.work/pdf');
const srv = http.createServer((q, r) => {
  const f = path.join(dir, q.url.split('?')[0]);
  if (q.url === '/') { r.setHeader('content-type', 'text/html'); return r.end('<body style="margin:0;background:#fff"><canvas id=c></canvas>'); }
  const t = f.endsWith('.mjs') ? 'text/javascript' : f.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream';
  r.setHeader('content-type', t); fs.createReadStream(f).on('error', () => { r.statusCode = 404; r.end(); }).pipe(r);
}).listen(5599);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 1980 }, deviceScaleFactor: 1 });
for (const name of ['invoice', 'quotation', 'jobcard']) {
  await p.goto('http://localhost:5599/');
  await p.evaluate(async (name) => {
    const pdfjs = await import('/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument('/' + name + '.pdf').promise; const pg = await doc.getPage(1);
    const vp = pg.getViewport({ scale: 2.2 }); const c = document.getElementById('c'); c.width = vp.width; c.height = vp.height;
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; document.title = vp.width + 'x' + vp.height;
  }, name);
  await p.locator('#c').screenshot({ path: path.join(dir, name + '.png') });
  console.log(name, await p.title());
}
await b.close(); srv.close();
