/**
 * THY ekip PDF.
 *
 * Birincil kaynak: “LOKAL SAATLI UCUS PROGRAMI” (Kalkış/LT · İniş/LT) günlük bloklar.
 * Uçuş saatleri istasyon lokalidir (kalkış=origin, iniş=destination); görevler home base lokal.
 * UTC dönüşümü import’ta (`rowToScheduleIso` / home base TZ) yapılır — burada UTC yazılmaz.
 * Yedek (lokal bölüm yoksa): “Kalkış/GMT · İniş/GMT” uçuş tablosu (saatler UTC).
 */

import type { PdfFlightRow } from '../../types.ts';
import { addCalendarDays, utcIsoToLocalYmd } from '../../timeAndSchedule.ts';
import { rosterOccupationLabelEn, rosterOccupationLabelTr } from '../../occupationLabels.ts';
import { airportIanaForCode } from '../../../airportIanaByCode.ts';

const MONTH_THY: Record<string, string> = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

const MONTH_TR_THY: Record<string, string> = {
  OCA: '01',
  SUB: '02',
  MAR: '03',
  NIS: '04',
  MAY: '05',
  HAZ: '06',
  TEM: '07',
  AGU: '08',
  EYL: '09',
  EKI: '10',
  KAS: '11',
  ARA: '12',
};

/** Lokal tablo satır etiketleri / limit anahtarları — görev kodu değil. */
const THY_LOCAL_META = new Set([
  'MB',
  'MS',
  'US',
  'DSB',
  'GMB',
  'GMS',
  'UID',
  'INT',
  'AUT',
  'UGS',
  'T',
  'SEFER',
  'GOREV',
  'UCUS',
  'KOKPIT',
  'GS',
  'MDS',
  'YI',
  'YDS',
]);

function pad2(n: string | number): string {
  const x = typeof n === 'string' ? parseInt(n, 10) : n;
  if (!Number.isFinite(x)) return '00';
  return String(x).padStart(2, '0');
}

function thyDdMmmYyyyToIso(dayStr: string, monToken: string, yearStr: string): string | null {
  const mon = (monToken || '').toUpperCase();
  const mm = MONTH_THY[mon];
  if (!mm) return null;
  const y = parseInt(yearStr, 10);
  const d = parseInt(dayStr, 10);
  if (y < 2000 || y > 2100 || d < 1 || d > 31) return null;
  return `${y}-${mm}-${pad2(d)}`;
}

function minutes(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return NaN;
  return parseInt(m[1]!, 10) * 60 + parseInt(m[2]!, 10);
}

function utcIsoFromGmtDateAndClock(dateYmd: string, hh: string, mm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) return null;
  return `${dateYmd}T${pad2(hh)}:${pad2(mm)}:00.000Z`;
}

/** Eski deneme / script uyumluluğu. */
export function tryThyLineAnchorDate(line: string): string | null {
  const t = line.trim();
  if (!t) return null;
  const m = /^(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{4})\b/i.exec(t);
  if (!m) return null;
  return thyDdMmmYyyyToIso(m[1]!, m[2]!, m[3]!);
}

/** Tek satır: TK661 / VF3282 (+ opsiyonel P) IST/6:00 TUN/10MAR2026 09:00 */
const THY_GMT_ONE_LINE =
  /^(TK|VF)(\d{2,4})\s+(?:P\s+)?([A-Z]{3})\/(\d{1,2}):(\d{2})\s+([A-Z]{3})\/(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/i;

/** Varış: TUN/10MAR202609:00 veya TUN/10MAR2026 09:00 */
const THY_ARR_GLUED =
  /^([A-Z]{3})\/(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{4})(\d{1,2}):(\d{2})$/i;
const THY_ARR_SPACE =
  /^([A-Z]{3})\/(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{4})\s+(\d{1,2}):(\d{2})/i;

function skipEmpty(from: number, lines: string[]): number {
  let j = from;
  while (j < lines.length && !lines[j]!.trim()) j += 1;
  return j;
}

/**
 * Uçuş no ile rota satırı arasındaki Carmen gürültüsü: P, BUS, Mobile Lifus LT etiketi.
 * Örnek: `TK118` / `Lifus_LT` / `IST/15:20` / `MED/18:40`
 */
function skipThyLegNoise(from: number, lines: string[]): number {
  let j = skipEmpty(from, lines);
  while (j < lines.length) {
    const t = (lines[j] ?? '').trim();
    if (!t) {
      j += 1;
      continue;
    }
    if (t.toUpperCase() === 'P') {
      j = skipEmpty(j + 1, lines);
      continue;
    }
    if (/^BUS(?:-?\d*)?$/i.test(t)) {
      j = skipEmpty(j + 1, lines);
      continue;
    }
    if (/^Lifus_LT:?$/i.test(t)) {
      j = skipEmpty(j + 1, lines);
      continue;
    }
    break;
  }
  return j;
}

function pushGmtRow(
  out: PdfFlightRow[],
  fn: string,
  depAp: string,
  depH: string,
  depMin: string,
  arrAp: string,
  arrDay: string,
  arrMon: string,
  arrYear: string,
  arrH: string,
  arrMin: string,
): void {
  const arrDateIso = thyDdMmmYyyyToIso(arrDay, arrMon, arrYear);
  if (!arrDateIso) return;

  const depHm = `${pad2(depH)}:${pad2(depMin)}`;
  const arrHm = `${pad2(arrH)}:${pad2(arrMin)}`;
  const dm = minutes(depHm);
  const am = minutes(arrHm);
  if (!Number.isFinite(dm) || !Number.isFinite(am)) return;

  const depDateIso = dm > am ? addCalendarDays(arrDateIso, -1) : arrDateIso;

  const depUtc = utcIsoFromGmtDateAndClock(depDateIso, depH, depMin);
  const arrUtc = utcIsoFromGmtDateAndClock(arrDateIso, arrH, arrMin);
  if (!depUtc || !arrUtc) return;

  const originTz = airportIanaForCode(depAp.toUpperCase());
  const flightDate =
    originTz != null ? utcIsoToLocalYmd(depUtc, originTz) ?? depDateIso : depDateIso;

  out.push({
    roster_entry_kind: 'flight',
    flight_number: fn,
    flight_date: flightDate,
    origin_iata: depAp.toUpperCase(),
    destination_iata: arrAp.toUpperCase(),
    dep_time_local: depHm,
    arr_time_local: arrHm,
    dep_schedule_utc_iso: depUtc,
    arr_schedule_utc_iso: arrUtc,
  });
}

function parseArrLine(arrLine: string): {
  arrAp: string;
  arrDay: string;
  arrMon: string;
  arrYear: string;
  arrH: string;
  arrMin: string;
} | null {
  const g = THY_ARR_GLUED.exec(arrLine.trim());
  if (g) {
    return {
      arrAp: g[1]!,
      arrDay: g[2]!,
      arrMon: g[3]!,
      arrYear: g[4]!,
      arrH: g[5]!,
      arrMin: g[6]!,
    };
  }
  const s = THY_ARR_SPACE.exec(arrLine.trim());
  if (s) {
    return {
      arrAp: s[1]!,
      arrDay: s[2]!,
      arrMon: s[3]!,
      arrYear: s[4]!,
      arrH: s[5]!,
      arrMin: s[6]!,
    };
  }
  return null;
}

function parseGmtFlightsFromPdfText_THY(text: string): PdfFlightRow[] {
  const lines = (text || '').split(/\r?\n/).map((l) => l.trim());
  const out: PdfFlightRow[] = [];
  const seen = new Set<string>();

  const addDedup = (r: PdfFlightRow) => {
    const k = `${r.flight_date}|${r.flight_number}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(r);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    const one = THY_GMT_ONE_LINE.exec(line);
    if (one) {
      const fn = `${one[1]!.toUpperCase()}${one[2]}`;
      const depAp = one[3]!;
      const depH = one[4]!;
      const depMin = one[5]!;
      const arrAp = one[6]!;
      const arrDay = one[7]!;
      const arrMon = one[8]!;
      const arrYear = one[9]!;
      let arrH: string;
      let arrMin: string;
      if (one[10] != null && one[11] != null) {
        arrH = one[10]!;
        arrMin = one[11]!;
      } else {
        const j = skipEmpty(i + 1, lines);
        const tm = /^(\d{1,2}):(\d{2})\b/.exec(lines[j] ?? '');
        if (!tm) continue;
        arrH = tm[1]!;
        arrMin = tm[2]!;
      }
      const row: PdfFlightRow[] = [];
      pushGmtRow(row, fn, depAp, depH, depMin, arrAp, arrDay, arrMon, arrYear, arrH, arrMin);
      row.forEach(addDedup);
      continue;
    }

    // BUS / BUS-01 transfer satırları import edilmez.
    if (/^BUS(?:-?\d*)?$/i.test(line)) continue;

    const flOnly = /^(TK|VF)(\d{2,4})$/i.exec(line);
    if (!flOnly) continue;

    const fn = `${flOnly[1]!.toUpperCase()}${flOnly[2]}`;
    let j = skipThyLegNoise(i + 1, lines);

    const depM = /^([A-Z]{3})\/(\d{1,2}):(\d{2})$/i.exec(lines[j] ?? '');
    if (!depM) continue;
    const depAp = depM[1]!;
    const depH = depM[2]!;
    const depMin = depM[3]!;
    j = skipThyLegNoise(j + 1, lines);

    const parsedArr = parseArrLine(lines[j] ?? '');
    if (!parsedArr) continue;
    const row: PdfFlightRow[] = [];
    pushGmtRow(
      row,
      fn,
      depAp,
      depH,
      depMin,
      parsedArr.arrAp,
      parsedArr.arrDay,
      parsedArr.arrMon,
      parsedArr.arrYear,
      parsedArr.arrH,
      parsedArr.arrMin,
    );
    row.forEach(addDedup);
  }

  return out;
}

/** Gerçek lokal bölüm (dipnottaki “LOKAL SAATLI …” cümlesini değil). */
function extractThyLocalTimeSection(text: string): string | null {
  const m = /^LOKAL\s+SAATLI\s+UCUS\s+PROGRAMI\s*$/im.exec(text || '');
  if (!m || m.index == null) return null;
  const rest = (text || '').slice(m.index);
  const end = /\nACIKLAMALAR\b/.exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}

const THY_STAMP =
  /[A-Z]{3}\/(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(20\d{2})/gi;
const THY_TR_LONG_PERIOD =
  /(\d{1,2})(OCAK|SUBAT|ŞUBAT|MART|NISAN|NİSAN|MAYIS|HAZIRAN|HAZİRAN|TEMMUZ|AGUSTOS|AĞUSTOS|EYLUL|EYLÜL|EKIM|EKİM|KASIM|ARALIK)(20\d{2})/gi;
const THY_TR_LONG_MONTH: Record<string, string> = {
  OCAK: '01',
  SUBAT: '02',
  ŞUBAT: '02',
  MART: '03',
  NISAN: '04',
  NİSAN: '04',
  MAYIS: '05',
  HAZIRAN: '06',
  HAZİRAN: '06',
  TEMMUZ: '07',
  AGUSTOS: '08',
  AĞUSTOS: '08',
  EYLUL: '09',
  EYLÜL: '09',
  EKIM: '10',
  EKİM: '10',
  KASIM: '11',
  ARALIK: '12',
};

function majorityYear(years: number[]): number | null {
  if (years.length === 0) return null;
  const counts = new Map<number, number>();
  for (const y of years) counts.set(y, (counts.get(y) ?? 0) + 1);
  let bestYear = years[0]!;
  let bestCount = 0;
  for (const [year, count] of counts) {
    if (count > bestCount || (count === bestCount && year > bestYear)) {
      bestYear = year;
      bestCount = count;
    }
  }
  return bestYear;
}

function thyPeriodStartMonth(text: string): number | null {
  const period = /Period:\s*\d{1,2}(OCA|SUB|MAR|NIS|MAY|HAZ|TEM|AGU|EYL|EKI|KAS|ARA)\b/i.exec(text);
  if (period?.[1]) {
    const mm = MONTH_TR_THY[period[1].toUpperCase()];
    if (mm) return parseInt(mm, 10);
  }
  const local = /\bMB:\s*\n?\s*\d{1,2}(OCA|SUB|MAR|NIS|MAY|HAZ|TEM|AGU|EYL|EKI|KAS|ARA)\b/i.exec(text);
  if (local?.[1]) {
    const mm = MONTH_TR_THY[local[1].toUpperCase()];
    if (mm) return parseInt(mm, 10);
  }
  return null;
}

function stampYearsForMonth(text: string, month: number | null): number[] {
  const out: number[] = [];
  THY_STAMP.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = THY_STAMP.exec(text))) {
    const mon = MONTH_THY[(m[2] || '').toUpperCase()];
    const year = parseInt(m[3] ?? '', 10);
    if (!mon || year < 2000 || year > 2100) continue;
    if (month != null && parseInt(mon, 10) !== month) continue;
    out.push(year);
  }
  return out;
}

function turkishPeriodYear(text: string, month: number | null): number | null {
  const years: number[] = [];
  THY_TR_LONG_PERIOD.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = THY_TR_LONG_PERIOD.exec(text))) {
    const mon = THY_TR_LONG_MONTH[(m[2] || '').toUpperCase()];
    const year = parseInt(m[3] ?? '', 10);
    if (!mon || year < 2000 || year > 2100) continue;
    if (month != null && parseInt(mon, 10) !== month) continue;
    years.push(year);
  }
  return majorityYear(years);
}

/** Basım gününe en yakın dönem başlangıcı. 22 Ara 2027 + Ocak dönemi → 2028. */
function yearNearestPrint(periodMonth: number, printedYear: number, printedMonth: number, printedDay: number): number {
  const printUtc = Date.UTC(printedYear, printedMonth - 1, printedDay);
  let bestYear = printedYear;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const year of [printedYear - 1, printedYear, printedYear + 1]) {
    const dist = Math.abs(Date.UTC(year, periodMonth - 1, 1) - printUtc);
    if (dist < bestDist) {
      bestYear = year;
      bestDist = dist;
    }
  }
  return bestYear;
}

/**
 * Lokal satırlar yılı yazmaz (`02OCA 00:30`). Yıl, basım tarihinden değil roster döneminden gelir.
 * Önce dönem ayının uçuş damgası (`IST/04JAN2028`), sonra `01OCAK2028`.
 * Damga yoksa basım gününe en yakın dönem yılı seçilir; 2028 ve sonrası aynı kuraldır.
 */
function thyRosterYear(text: string): number {
  const src = text || '';
  const periodMonth = thyPeriodStartMonth(src);

  const periodStampYear = majorityYear(stampYearsForMonth(src, periodMonth));
  if (periodStampYear) return periodStampYear;

  const trYear = turkishPeriodYear(src, periodMonth);
  if (trYear) return trYear;

  const printed = /Printed\s+(\d{1,2})([A-Z]{3})(20\d{2})/i.exec(src);
  if (printed?.[3] && periodMonth) {
    const printedMonth = MONTH_THY[(printed[2] || '').toUpperCase()];
    if (printedMonth) {
      return yearNearestPrint(
        periodMonth,
        parseInt(printed[3], 10),
        parseInt(printedMonth, 10),
        parseInt(printed[1] ?? '1', 10),
      );
    }
  }

  const anyStampYear = majorityYear(stampYearsForMonth(src, null));
  if (anyStampYear) return anyStampYear;
  if (printed?.[3]) return parseInt(printed[3], 10);
  return new Date().getFullYear();
}

type ThyDateCursor = { year: number; lastMm: number };

function parseThyTrDateTime(
  line: string,
  cursor: ThyDateCursor,
): { ymd: string; hm: string; mm: number } | null {
  const m = /^(\d{1,2})([A-ZÇĞİÖŞÜ]{3})\s+(\d{1,2}):(\d{2})$/i.exec((line || '').trim());
  if (!m) return null;
  const mon = (m[2] || '').toUpperCase();
  const mmStr = MONTH_TR_THY[mon];
  if (!mmStr) return null;
  const mm = parseInt(mmStr, 10);
  // Aylık Carmen: Ara→Oca yıl +1; aynı blokta MS Oca olduktan sonra GMB tekrar Ara ise yıl −1.
  if (cursor.lastMm >= 11 && mm <= 2) cursor.year += 1;
  else if (cursor.lastMm >= 1 && cursor.lastMm <= 2 && mm >= 11) cursor.year -= 1;
  cursor.lastMm = mm;
  return {
    ymd: `${cursor.year}-${mmStr}-${pad2(m[1]!)}`,
    hm: `${pad2(m[3]!)}:${pad2(m[4]!)}`,
    mm,
  };
}

function parseThyLocalTimeLine(line: string): { hm: string; airport?: string } | null {
  const t = (line || '').trim();
  const ap = /^([A-Z]{3})\/(\d{1,2}):(\d{2})$/i.exec(t);
  if (ap) return { airport: ap[1]!.toUpperCase(), hm: `${pad2(ap[2]!)}:${pad2(ap[3]!)}` };
  const bare = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (bare) return { hm: `${pad2(bare[1]!)}:${pad2(bare[2]!)}` };
  return null;
}

function isThyLocalDutyCodeToken(code: string): boolean {
  const u = (code || '').trim().toUpperCase();
  if (!u) return false;
  if (THY_LOCAL_META.has(u)) return false;
  if (/^D\d+$/.test(u) || /^B\d+$/.test(u)) return false;
  // RC1, EMM, HSBY, CFR, III, …
  if (!/^[A-Z]{2,6}\d{0,2}$/.test(u)) return false;
  return true;
}

function pushThyDutyRow(
  out: PdfFlightRow[],
  code: string,
  flightDate: string,
  startHm: string,
  endHm: string,
  endDate: string,
): void {
  out.push({
    roster_entry_kind: 'duty_off',
    flight_number: code,
    flight_date: flightDate,
    duty_occupation_code: code,
    duty_occupation_label_tr: rosterOccupationLabelTr(code),
    duty_occupation_label_en: rosterOccupationLabelEn(code),
    duty_start_time_local: startHm,
    duty_end_date_iso: endDate,
    duty_end_time_local: endHm,
    duty_clock_basis: 'local',
  });
}

/**
 * Lokal saatli günlük program → tanınan her uçuş ve görev satırı
 * (TK… / VF… AJet, RC1/EMM/HSBY/CFR, IBB/IBI boş günler, vb.). BUS transfer yok sayılır.
 */
export function parseLocalTimeProgramFromPdfText_THY(text: string): PdfFlightRow[] {
  const section = extractThyLocalTimeSection(text);
  if (!section) return [];

  const lines = section.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const cursor: ThyDateCursor = { year: thyRosterYear(text), lastMm: 0 };
  const out: PdfFlightRow[] = [];
  const seen = new Set<string>();

  const addDedup = (r: PdfFlightRow) => {
    const k = `${r.roster_entry_kind ?? 'flight'}|${r.flight_date}|${r.flight_number}|${r.dep_time_local ?? r.duty_start_time_local ?? ''}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(r);
  };

  const mbIdx: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if ((lines[i] ?? '') === 'MB:') mbIdx.push(i);
  }

  // GMT tablosunda her ayağın varış tarihi yazılı; lokal blokta çok günlü rotalarda (yerde konaklama,
  // hatalı basılmış GMB) ayak günü saat sırasından çıkarılamıyor. Aynı uçuş + rota eşleşirse günü oradan al.
  const gmtLegs = parseGmtFlightsFromPdfText_THY(text);
  const gmtUsed = new Set<number>();
  const dayDiff = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
  // Lokal gün = UTC kalkış + (lokal saat − UTC saat); fark −12…+14 sa aralığına oturtulur (TZ tablosu gerekmez).
  const localDepDate = (utcIso: string | null | undefined, localHm: string): string | null => {
    const t = Date.parse(utcIso || '');
    const lm = minutes(localHm);
    if (!Number.isFinite(t) || !Number.isFinite(lm)) return null;
    const u = new Date(t);
    let off = lm - (u.getUTCHours() * 60 + u.getUTCMinutes());
    if (off > 14 * 60) off -= 1440;
    else if (off < -12 * 60) off += 1440;
    return new Date(t + off * 60000).toISOString().slice(0, 10);
  };
  const gmtLocalDate = (fn: string, from: string, to: string, depHm: string, guess: string): string | null => {
    let best = -1;
    let bestDate = '';
    for (let k = 0; k < gmtLegs.length; k += 1) {
      const g = gmtLegs[k]!;
      if (gmtUsed.has(k) || g.flight_number !== fn || g.origin_iata !== from || g.destination_iata !== to) continue;
      const ymd = localDepDate(g.dep_schedule_utc_iso, depHm);
      if (!ymd || Math.abs(dayDiff(ymd, guess)) > 3) continue;
      if (best < 0 || Math.abs(dayDiff(ymd, guess)) < Math.abs(dayDiff(bestDate, guess))) {
        best = k;
        bestDate = ymd;
      }
    }
    if (best < 0) return null;
    gmtUsed.add(best);
    return bestDate;
  };

  for (let b = 0; b < mbIdx.length; b += 1) {
    const from = mbIdx[b]!;
    const to = b + 1 < mbIdx.length ? mbIdx[b + 1]! : lines.length;
    const chunk = lines.slice(from, to);
    const mb = parseThyTrDateTime(chunk[1] ?? '', cursor);
    if (!mb) continue;

    let ms: { ymd: string; hm: string } | null = null;
    for (let i = 0; i < chunk.length; i += 1) {
      if (chunk[i] === 'MS:') {
        ms = parseThyTrDateTime(chunk[i + 1] ?? '', cursor);
        break;
      }
    }

    const gmbs: { ymd: string; hm: string }[] = [];
    for (let i = 0; i < chunk.length; i += 1) {
      if (chunk[i] === 'GMB:') {
        const g = parseThyTrDateTime(chunk[i + 1] ?? '', cursor);
        if (g) gmbs.push(g);
      }
    }

    type FlLeg = { fn: string; from: string; to: string; dep: string; arr: string };
    const legs: FlLeg[] = [];
    for (let i = 0; i < chunk.length; i += 1) {
      const raw = (chunk[i] ?? '').trim();
      // IST↔SAW transfer otobüsü — roster uçuşu değil.
      if (/^BUS(?:-?\d*)?$/i.test(raw)) continue;
      const fl = /^(TK|VF)(\d{2,4})$/i.exec(raw);
      if (!fl) continue;
      let j = skipThyLegNoise(i + 1, chunk);
      const dep = parseThyLocalTimeLine(chunk[j] ?? '');
      if (!dep?.airport) continue;
      j = skipThyLegNoise(j + 1, chunk);
      const arr = parseThyLocalTimeLine(chunk[j] ?? '');
      if (!arr?.airport) continue;
      legs.push({
        fn: `${fl[1]!.toUpperCase()}${fl[2]}`,
        from: dep.airport,
        to: arr.airport,
        dep: dep.hm,
        arr: arr.hm,
      });
    }

    if (legs.length > 0) {
      let gmbPtr = 0;
      let prevDepMins: number | null = null;
      let dateYmd = (gmbs[0] ?? mb).ymd;
      for (const leg of legs) {
        const dm = minutes(leg.dep);
        if (prevDepMins != null && dm < prevDepMins) {
          dateYmd = addCalendarDays(dateYmd, 1);
        }
        // Erken sabah ayağı + ilk GMB öğleden sonra → sonraki GMB gününe kaydır (BUS atlandıktan sonra).
        while (gmbPtr + 1 < gmbs.length) {
          const cur = gmbs[gmbPtr]!;
          const next = gmbs[gmbPtr + 1]!;
          if (
            prevDepMins == null &&
            dm < 12 * 60 &&
            minutes(cur.hm) > 12 * 60 &&
            next.ymd > cur.ymd &&
            next.ymd <= addCalendarDays(cur.ymd, 1)
          ) {
            gmbPtr += 1;
            dateYmd = next.ymd;
            continue;
          }
          // Aynı gün içinde sonraki GMB başlangıcı bu kalkıştan önce/eşitse ilerle.
          if (next.ymd === dateYmd && minutes(next.hm) <= dm + 15) {
            gmbPtr += 1;
            continue;
          }
          break;
        }
        if (gmbs[gmbPtr] && gmbs[gmbPtr]!.ymd > dateYmd) {
          // İleri GMB’ye yalnızca bir gün içinde kaldıysak ve sabah ayağındaysak yapış.
          if (
            prevDepMins == null &&
            dm < 12 * 60 &&
            gmbs[gmbPtr]!.ymd <= addCalendarDays((gmbs[0] ?? mb).ymd, 1)
          ) {
            dateYmd = gmbs[gmbPtr]!.ymd;
          }
        } else if (gmbs[gmbPtr] && gmbs[gmbPtr]!.ymd === dateYmd) {
          /* keep */
        } else if (gmbs[gmbPtr] && gmbs[gmbPtr]!.ymd < dateYmd) {
          /* overnight roll already advanced dateYmd */
        }
        const gmtDate = gmtLocalDate(leg.fn, leg.from, leg.to, leg.dep, dateYmd);
        if (gmtDate) dateYmd = gmtDate;
        addDedup({
          roster_entry_kind: 'flight',
          flight_number: leg.fn,
          flight_date: dateYmd,
          origin_iata: leg.from,
          destination_iata: leg.to,
          dep_time_local: leg.dep,
          arr_time_local: leg.arr,
          duty_clock_basis: 'local',
        });
        prevDepMins = dm;
      }
      continue;
    }

    // Görev: blok sonundaki kod + saat çifti (IST/8:30 veya 3:00). BUS görev değil.
    let duty: { code: string; start: string; end: string } | null = null;
    for (let i = chunk.length - 1; i >= 1; i -= 1) {
      const t2 = parseThyLocalTimeLine(chunk[i] ?? '');
      if (!t2) continue;
      let j = i - 1;
      while (j >= 0 && !(chunk[j] ?? '').trim()) j -= 1;
      const t1 = j >= 0 ? parseThyLocalTimeLine(chunk[j] ?? '') : null;
      if (!t1) continue;
      let k = j - 1;
      while (k >= 0 && !(chunk[k] ?? '').trim()) k -= 1;
      const code = ((chunk[k] ?? '') as string).trim().toUpperCase();
      if (/^BUS(?:-?\d*)?$/.test(code)) continue;
      if (!isThyLocalDutyCodeToken(code)) continue;
      duty = { code, start: t1.hm, end: t2.hm };
      break;
    }

    if (!duty) continue;

    const endDate =
      ms && minutes(duty.end) < minutes(duty.start) ? ms.ymd : mb.ymd;
    const rows: PdfFlightRow[] = [];
    pushThyDutyRow(rows, duty.code, mb.ymd, duty.start, duty.end, endDate);
    rows.forEach(addDedup);
  }

  return out;
}

export function parseFlightsFromPdfText_THY(text: string): PdfFlightRow[] {
  const local = parseLocalTimeProgramFromPdfText_THY(text);
  if (local.length > 0) {
    return local.filter((r) => r.roster_entry_kind === 'flight' || r.roster_entry_kind == null);
  }
  return parseGmtFlightsFromPdfText_THY(text);
}

export function parseDutyFromPdfText_THY(text: string): PdfFlightRow[] {
  const local = parseLocalTimeProgramFromPdfText_THY(text);
  if (local.length > 0) {
    return local.filter((r) => r.roster_entry_kind === 'duty_off');
  }
  // Lokal bölüm yoksa eski aylık grid’e düşme — tarih kayması riski yüksek.
  return [];
}
