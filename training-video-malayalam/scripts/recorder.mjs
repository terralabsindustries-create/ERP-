// Step recorder: every action is captured as a still of the REAL UI (3200x1800, 2x DPR)
// plus the on-screen rectangle of the field/button involved, so the renderer can draw
// the cursor, the highlight and a zoom. In dry mode no browser is touched: only the
// narration is collected.
import fs from 'fs';
export const SHOTS = '/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/assets/screens';

export function makeRecorder({ p, chapter, dry = false }) {
  const steps = [];
  let n = 0;
  const dir = `${SHOTS}/${chapter}`;
  if (!dry) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); }
  const L = (t) => (typeof t === 'string' ? p.locator(t).first() : t(p));
  const wait = (ms) => p.waitForTimeout(ms);
  async function settle(ms = 500) {
    await p.waitForLoadState('networkidle').catch(() => {});
    // let skeletons, toasts and animations finish
    await wait(ms);
  }
  async function snap() {
    const f = `${chapter}/${String(++n).padStart(3, '0')}.jpg`;
    await p.mouse.move(1, 1).catch(() => {}); // keep the real cursor/hover out of the shot
    await wait(250);
    await p.screenshot({ path: `${SHOTS}/${f}`, type: 'jpeg', quality: 92 });
    return f;
  }
  async function rectOf(loc, scroll = true) {
    if (scroll) await loc.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => {});
    await wait(150);
    const bb = await loc.boundingBox({ timeout: 8000 });
    return bb ? { x: Math.round(bb.x), y: Math.round(bb.y), w: Math.round(bb.width), h: Math.round(bb.height) } : null;
  }
  const push = (s) => { steps.push(s); return s; };
  const R = {
    p, steps, wait, settle,
    /** Navigate (no narration of its own). */
    async go(path, ms = 1500) { if (dry) return; await p.goto('http://localhost:5184' + path, { waitUntil: 'networkidle' }).catch(() => {}); await wait(ms); },
    /** Run raw browser code that is not itself shown. */
    async act(fn) { if (!dry) return fn(p); },
    /** Narrate over the current screen; optionally highlight a target. */
    async show(say, target, o = {}) {
      if (dry) return push({ say, kind: 'show' });
      await settle(o.settle ?? 400);
      const rect = target ? await rectOf(L(target), o.scroll !== false) : null;
      return push({ kind: 'show', say, img: await snap(), rect, zoom: o.zoom, cap: o.cap });
    },
    /** Highlight a target, click it, then show the result. */
    async click(say, target, o = {}) {
      if (dry) return push({ say, kind: 'click' });
      await settle(o.settle ?? 300);
      const loc = L(target);
      const rect = await rectOf(loc);
      const img = await snap();
      await loc.click(o.clickOpts || {});
      await settle(o.wait ?? 1000);
      const after = o.noAfter ? null : await snap();
      return push({ kind: 'click', say, img, rect, after, zoom: o.zoom, cap: o.cap });
    },
    /** Highlight a field, type into it, show it filled. */
    async fill(say, target, value, o = {}) {
      if (dry) return push({ say, kind: 'fill' });
      await settle(200);
      const loc = L(target);
      const rect = await rectOf(loc);
      const img = o.noBefore ? null : await snap();
      if (o.type) { await loc.click(); await loc.press('ControlOrMeta+a'); await loc.pressSequentially(String(value), { delay: 20 }); }
      else await loc.fill(String(value));
      if (o.enter) await loc.press('Enter');
      await settle(o.wait ?? 300);
      const after = await snap();
      return push({ kind: 'fill', say, img: img || after, rect, after: img ? after : null, zoom: o.zoom, cap: o.cap });
    },
    /** Pick a value in a native <select>. */
    async selectNative(say, target, label, o = {}) {
      if (dry) return push({ say, kind: 'fill' });
      const loc = L(target);
      const rect = await rectOf(loc);
      const img = await snap();
      await loc.selectOption({ label });
      await settle(o.wait ?? 300);
      return push({ kind: 'fill', say, img, rect, after: await snap(), zoom: o.zoom, cap: o.cap });
    },
    /** Open a dropdown/combobox, show the open list, pick an option. */
    async pick(say, trigger, option, o = {}) {
      if (dry) return push({ say, kind: 'pick' });
      await settle(200);
      const t = L(trigger);
      const rect = await rectOf(t);
      const img = await snap();
      await t.click();
      await wait(700);
      if (o.search) { await p.keyboard.type(o.search, { delay: 30 }); await wait(900); }
      const opt = typeof option === 'string' ? p.getByRole('option', { name: option, exact: !!o.exact }).first() : option(p);
      const orect = await rectOf(opt, false).catch(() => null);
      const open = await snap();
      await opt.click();
      await settle(o.wait ?? 400);
      return push({ kind: 'pick', say, img, rect, open, orect, after: await snap(), zoom: o.zoom, cap: o.cap });
    },
    /** Scroll the page (or a container) and show it. */
    async scroll(say, target, o = {}) {
      if (dry) return push({ say, kind: 'show' });
      const loc = L(target);
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      if (o.block) await loc.evaluate((e, b) => e.scrollIntoView({ block: b }), o.block);
      await settle(400);
      const rect = o.noRect ? null : await rectOf(loc, false);
      return push({ kind: 'show', say, img: await snap(), rect, zoom: o.zoom, cap: o.cap });
    },
    /** A narrated explanation card with no screen (rendered as a slide). */
    async card(say, card) { return push({ kind: 'card', say, card }); },
  };
  return R;
}
