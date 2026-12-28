import fs from 'node:fs';
import assert from 'node:assert/strict';

const html = fs.readFileSync(new URL('../support/aile/index.html', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('../support/aile/sw.js', import.meta.url), 'utf8');
assert.equal(sw.includes("const CACHE = 'aile-shell-v45'"), true);
assert.equal(html.includes('function manualOpt'), true);
assert.equal(html.includes('Diğer günler · müsait olmasa da seç'), true);
assert.equal(html.includes('bestFit(cfg, d, grp.cand)'), true);
assert.equal(html.includes('.sum { flex: none; min-width: 0; width: 100%; height: auto; }'), true);
assert.equal(html.includes('WhatsApp ile gönder'), true);

const script = html.split('<script>')[1].split('</script>')[0];
const start = script.indexOf('function manualOpt');
const end = script.indexOf('function manualButtons');
assert.ok(start >= 0 && end > start);
const hm = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };
const roundTo = (m, step, up) => (up ? Math.ceil(m / step) * step : Math.floor(m / step) * step);
const workMeta = (_cfg, item) => ({ color: '#000', short: item.short || item.label || item.id, icon: 'K', logo: '' });
const manualOpt = new Function('hm', 'roundTo', 'workMeta', script.slice(start, end) + '; return manualOpt;')(hm, roundTo, workMeta);

const cfg = {
  slotMin: 30,
  school: { start: '09:30', end: '15:00' },
  partnerCandidates: [
    { id: 'clinic', mode: 'evening', start: '16:30', end: '18:30', dayOverrides: { 6: { start: '14:00', end: '16:00' } }, short: 'Klinik', label: 'Klinik' },
  ],
};
const sat = manualOpt(cfg, { wd: 6, vac: null, schoolDay: false }, 'clinic');
assert.equal(sat.s, 14 * 60);
assert.equal(sat.e, 16 * 60);
assert.equal(sat.v, 'manual');
const wd = manualOpt(cfg, { wd: 2, vac: null, schoolDay: true, sStart: 570, sEnd: 900 }, 'clinic');
assert.equal(wd.s, 16 * 60 + 30);
assert.equal(wd.e, 18 * 60 + 30);
assert.equal(manualOpt(cfg, { wd: 6, vac: { label: 'Tatil' } }, 'clinic'), null);
assert.equal(manualOpt(cfg, { wd: 6 }, 'missing'), null);
console.log('clinic manual pick hours ok');
