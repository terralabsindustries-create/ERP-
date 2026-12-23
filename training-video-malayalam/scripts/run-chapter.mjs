// node run-chapter.mjs <chapterId> [--dry] [--fresh-snap]
// Restores the demo DB to the snapshot taken before this chapter (or takes it the first
// time), then captures the chapter. Only the local carbon_training_ml DB is touched.
import { chromium, token, CREDS } from './_lib.mjs';
import { makeRecorder, SHOTS } from './recorder.mjs';
import { execSync } from 'child_process';
import fs from 'fs';
const id = process.argv[2];
const dry = process.argv.includes('--dry');
const mod = (await import(`./chapters/${id}.mjs`)).default;
const ROOT = '/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam';
const SNAP = `${ROOT}/.work/snaps`;
const DB = 'carbon_training_ml';
fs.mkdirSync(SNAP, { recursive: true });
function snapSave(name) {
  execSync(`mongodump --quiet --uri=mongodb://127.0.0.1:27017/${DB} --archive="${SNAP}/${name}.archive"`);
  execSync(`tar -C "${ROOT}/.demo-run" -cf "${SNAP}/${name}.uploads.tar" uploads 2>/dev/null || true`, { shell: '/bin/zsh' });
}
function snapRestore(name) {
  execSync(`mongorestore --quiet --drop --uri=mongodb://127.0.0.1:27017/${DB} --archive="${SNAP}/${name}.archive" --nsInclude='${DB}.*'`);
  execSync(`rm -rf "${ROOT}/.demo-run/uploads"; [ -f "${SNAP}/${name}.uploads.tar" ] && tar -C "${ROOT}/.demo-run" -xf "${SNAP}/${name}.uploads.tar" || true`, { shell: '/bin/zsh' });
}
let R, b;
if (dry) {
  R = makeRecorder({ p: null, chapter: id, dry: true });
} else {
  if (!mod.noSnap) {
    if (fs.existsSync(`${SNAP}/before-${id}.archive`) && !process.argv.includes('--fresh-snap')) { snapRestore(`before-${id}`); console.log('restored before-' + id); }
    else { snapSave(`before-${id}`); console.log('saved before-' + id); }
  }
  b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata', acceptDownloads: true });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (['localhost', '127.0.0.1'].includes(u.hostname) || ['data:', 'blob:'].includes(u.protocol)) return route.continue();
    return route.abort();
  });
  if (mod.loggedIn !== false) {
    const t = await token(mod.creds || CREDS);
    await ctx.addInitScript((tk) => { localStorage.setItem('token', tk); }, t);
  }
  await ctx.addInitScript(() => {
    // hide the dev-only overlays/toasts' close timers are fine; hide scrollbars for clean frames
    const s = document.createElement('style');
    s.textContent = '::-webkit-scrollbar{width:0!important;height:0!important}';
    document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s));
  });
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept(mod.promptAnswer || undefined));
  R = makeRecorder({ p, chapter: id });
  R.ctx = ctx;
}
try {
  await mod.run(R);
} catch (e) {
  console.error('FAILED in', id, e.message.split('\n').slice(0, 14).join('\n'));
  if (!dry) await R.p.screenshot({ path: `${ROOT}/.work/x/fail-${id}.png`, scale: 'css' }).catch(() => {});
  process.exitCode = 1;
}
const out = { id, title: mod.title, titleEn: mod.titleEn, steps: R.steps };
if (dry) console.log(JSON.stringify(out, null, 1));
else fs.writeFileSync(`${SHOTS}/${id}.json`, JSON.stringify(out, null, 1));
console.log(id, R.steps.length, 'steps');
if (b) await b.close();
