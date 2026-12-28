#!/usr/bin/env node
/** Yeni EFB Flight Report: BLOCK HOURS kutusu, yoksa Off/On farkı. */
import fs from 'fs';
import vm from 'vm';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'support/logbook');
const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const parser = fs.readFileSync(path.join(dir, 'mail-parser.js'), 'utf8');

function slice(startMark, endMark) {
  const a = app.indexOf(startMark);
  const b = app.indexOf(endMark, a + startMark.length);
  if (a < 0 || b < a) throw new Error('slice ' + startMark);
  return app.slice(a, b);
}

const context = {
  console,
  crypto: globalThis.crypto,
  window: {},
};
context.window = context;
vm.createContext(context);
vm.runInContext(parser, context);
vm.runInContext([
  "function isSimulator(r){return r?.kind==='simulator'}",
  "function type(reg){reg=reg.toUpperCase().replace(/[^A-Z]/g,'');return /^TCR[A-Z]{2}$/.test(reg)?'A21N':/^TCN[A-Z]{2}$/.test(reg)?'A20N':/^TCD[A-Z]{2}$/.test(reg)?'A320':'Teyit et'}",
  "function key(r){if(isSimulator(r))return 'SIM|'+(r.sourceId||r.id);return[r.date,r.flight,String(r.reg||'').replace(/-/g,''),r.from,r.to].join('|')}",
  slice('function crewStatusFor', 'function importChoice'),
  'const minutes=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/60000);',
  app.slice(app.indexOf('function valid'), app.indexOf('\nfunction ', app.indexOf('function valid') + 10)),
  "function defaults(r){if(isSimulator(r))return r;return{function:'copilot',flown:'unknown',ifr:'yes',nightOverride:'',landingOverride:'auto',pic:'',remarks:'',takeoff:'',landing:'',...r}}",
  "function dateUS(s){const [m,d,y]=s.split('/');return`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`}",
  slice('function reportText', 'let pending=[];'),
].join('\n'), context);

const old = `Flight Report Delivery Notification:
Flight No: 2702
Aircraft: TC-RDT
From: SAW Departure Time: 12/25/2026 03:40
To: KYA Arrival Time: 12/25/2026 04:50
Off Block: 03:36 (12/25/2026)
Take Off: 03:59 (12/25/2026)
Landing: 04:48 (12/25/2026)
On Block: 04:56 (12/25/2026)
Block Hours: 1:20
----------------------Crew----------------------
15651:TEST CAPTAIN - CAPTAIN
21895:TEST FO - FIRSTOFFICER
`;

const neu = `FLIGHT REPORT DELIVERY NOTIFICATION
TBS → SAW
TC-NCT 28 Dec 2026 • 00:40 – 03:10 UTC
BLOCK HOURS
02:23
FLIGHT HOURS
02:11
Flight No 315
Aircraft TC-NCT
From TBS 12/28/2026 00:40
To SAW 12/28/2026 03:10
Off Block 00:38 (12/28/2026)
Take Off 00:46 (12/28/2026)
Landing 02:57 (12/28/2026)
On Block 03:01 (12/28/2026)
Crew
15266 TEST CAPTAIN CAPTAIN L2 · 17:45
21895 TEST FO FIRSTOFFICER L2 · 17:45
`;

const htmlish = `FLIGHT REPORT DELIVERY NOTIFICATION
BLOCK HOURS

02:23
FLIGHT HOURS

02:11
Flight No 315
Aircraft TC-NCT
From TBS 12/28/2026 00:40
To SAW 12/28/2026 03:10
Off Block 00:38 (12/28/2026)
Take Off 00:46 (12/28/2026)
Landing 02:57 (12/28/2026)
On Block 03:01 (12/28/2026)
`;

const missing = neu.replace(/BLOCK HOURS\n02:23\n/, '');
const overnight = `FLIGHT REPORT DELIVERY NOTIFICATION
Flight No 900
Aircraft TC-NCT
From SAW 12/28/2026 23:20
To AYT 12/29/2026 01:10
Off Block 23:10 (12/28/2026)
Take Off 23:22 (12/28/2026)
Landing 01:02 (12/29/2026)
On Block 01:05 (12/29/2026)
`;

function one(name, text) {
  const scan = context.MailReports.scan(text);
  if (scan.records.length !== 1) throw new Error(name + ' kayıt sayısı ' + scan.records.length + ' ' + scan.issues.join('; '));
  return scan.records[0];
}

const oldRec = one('eski', old);
if (oldRec.flight !== '2702' || oldRec.reportedBlock !== '1:20' || oldRec.off !== '2026-12-25T03:36:00Z' || oldRec.on !== '2026-12-25T04:56:00Z') {
  throw new Error('eski format blok saati bozuldu');
}

const neuRec = one('yeni', neu);
if (neuRec.flight !== '315' || neuRec.from !== 'TBS' || neuRec.to !== 'SAW' || neuRec.reg !== 'TC-NCT') throw new Error('yeni format uçuş alanları');
if (neuRec.reportedBlock !== '02:23') throw new Error('BLOCK HOURS kutusu okunmadı: ' + neuRec.reportedBlock);
if (neuRec.reportedBlock === '02:11' || neuRec.reportedBlock === '02:30') throw new Error('uçuş süresi veya tarife saati blok sanıldı');
if (neuRec.off !== '2026-12-28T00:38:00Z' || neuRec.on !== '2026-12-28T03:01:00Z') throw new Error('off/on block');

const htmlRec = one('html', htmlish);
if (htmlRec.reportedBlock !== '02:23') throw new Error('boş satırlı BLOCK HOURS okunmadı');

const missRec = one('eksik', missing);
if (missRec.reportedBlock !== '02:23') throw new Error('kutu yokken Off/On farkı hesaplanmadı: ' + missRec.reportedBlock);

const nightRec = one('gece', overnight);
if (nightRec.reportedBlock !== '01:55') throw new Error('gece yarısı blok hesabı: ' + nightRec.reportedBlock);
if (nightRec.date !== '2026-12-28') throw new Error('gece uçuş tarihi Off Block günü değil');

const sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
if (!sw.includes("const CACHE='gani-logbook-v1.5.11'") || !page.includes('id="version">v1.5.11')) throw new Error('sürüm artmadı');
if (!app.includes("?'A21N'") || !app.includes("?'A20N'") || !app.includes("?'A320'")) throw new Error('tescil tip eşlemesi yok');
if (!app.includes('Eski eşleme, geri dönüş için: TCR A321, TCN ve TCD A320.')) throw new Error('eski tip eşlemesi unutulmuş');
if (app.includes("?'A321'")) throw new Error('eski A321 etiketi duruyor');
if (!app.includes('function reportedBlockOf') || !app.includes('BLOCK\\s+HOURS')) throw new Error('blok saati okuyucu yok');
console.log('OK logbook efb');
