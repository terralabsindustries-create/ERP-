// Usage: node do.mjs '<js body using p>' [shot-name]
import { chromium } from './_lib.mjs';
import fs from 'fs';
const b = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = b.contexts()[0];
const p = ctx.pages()[ctx.pages().length - 1];
const BASE = 'http://localhost:5184';
const go = async (path, w = 1500) => { await p.goto(BASE + path, { waitUntil: 'networkidle' }).catch(() => {}); await p.waitForTimeout(w); };
const dump = async (sel = '[role=dialog]') => p.evaluate((s) => { const d = [...document.querySelectorAll(s)].pop(); if (!d) return 'NO ' + s; return d.innerText.replace(/\n+/g, ' | ').slice(0, 4000); }, sel);
const fields = async (sel = '[role=dialog]') => p.evaluate((s) => { const d = [...document.querySelectorAll(s)].pop() || document; return [...d.querySelectorAll('input,textarea,select,button,[role=combobox]')].filter(e => e.getBoundingClientRect().width > 0).map(e => `${e.tagName.toLowerCase()}${e.type ? ':' + e.type : ''} id=${e.id} name=${e.name || ''} ph=${e.getAttribute('placeholder') || ''} aria=${e.getAttribute('aria-label') || ''} txt=${(e.innerText || e.value || '').trim().slice(0, 40)}`).join('\n'); }, sel);
const fn = new Function('p', 'go', 'dump', 'fields', 'return (async () => {' + process.argv[2] + '})()');
try { const r = await fn(p, go, dump, fields); if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1)); } catch (e) { console.log('ERR', e.message.split('\n').slice(0, 6).join('\n')); }
if (process.argv[3]) { fs.mkdirSync('../.work/x', { recursive: true }); await p.screenshot({ path: `../.work/x/${process.argv[3]}.png`, scale: 'css' }); console.log('shot ../.work/x/' + process.argv[3] + '.png'); }
process.exit(0);
