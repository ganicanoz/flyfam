/**
 * THY lokal roster yılı: basım tarihi değil, PDF içindeki uçuş yılı.
 * Çalıştır: `npx tsx scripts/test-thy-roster-year.ts`
 */
import assert from 'node:assert/strict';
import { parseLocalTimeProgramFromPdfText_THY } from '../../supabase/functions/_shared/pdfRosterImport';

const january2027PrintedInDecember = `
EKIP PLANLAMA SISTEMI - AYLIK UCUS PROGRAMIPeriod: 01OCA - 01SUB
HKT/02JAN202708:50
IST/04JAN202712:50
Printed 22DEC2026 by carmen
01OCAK2027 - 01SUBAT2027 Kozmik Radyasyon Degeri:
LOKAL SAATLI UCUS PROGRAMI
MB:
02OCA 00:30
MS:
04OCA 16:20
GMB:
02OCA 00:30
TK172
IST/2:00
HKT/16:20
GMB:
04OCA 07:55
TK167
HKT/7:55
IST/16:20
MB:
06OCA 03:00
MS:
06OCA 23:59
IBE
IST/3:00
23:59
ACIKLAMALAR
`;

const april2026 = `
EKIP PLANLAMA SISTEMI - AYLIK UCUS PROGRAMIPeriod: 01NIS - 01MAY
IST/06APR202619:35
Printed 20MAR2026 by carmen
LOKAL SAATLI UCUS PROGRAMI
MB:
01NIS 03:00
MS:
01NIS 12:15
TK1783
IST/7:15
CPH/9:30
ACIKLAMALAR
`;

const januaryWithoutStamps = `
EKIP PLANLAMA SISTEMI - AYLIK UCUS PROGRAMIPeriod: 01OCA - 01SUB
Printed 22DEC2026 by carmen
LOKAL SAATLI UCUS PROGRAMI
MB:
02OCA 00:30
MS:
04OCA 16:20
TK172
IST/2:00
HKT/16:20
ACIKLAMALAR
`;

const january2028PrintedInDecember = `
EKIP PLANLAMA SISTEMI - AYLIK UCUS PROGRAMIPeriod: 01OCA - 01SUB
HKT/02JAN202808:50
IST/04JAN202812:50
Printed 22DEC2027 by carmen
01OCAK2028 - 01SUBAT2028 Kozmik Radyasyon Degeri:
LOKAL SAATLI UCUS PROGRAMI
MB:
02OCA 00:30
MS:
04OCA 16:20
TK172
IST/2:00
HKT/16:20
ACIKLAMALAR
`;

const january2028WithoutStamps = `
EKIP PLANLAMA SISTEMI - AYLIK UCUS PROGRAMIPeriod: 01OCA - 01SUB
Printed 22DEC2027 by carmen
LOKAL SAATLI UCUS PROGRAMI
MB:
02OCA 00:30
MS:
04OCA 16:20
TK172
IST/2:00
HKT/16:20
ACIKLAMALAR
`;

const december2027WithJanuaryArrival = `
EKIP PLANLAMA SISTEMI - AYLIK UCUS PROGRAMIPeriod: 01ARA - 01OCA
IST/28DEC202712:50
IST/02JAN202808:10
Printed 20NOV2027 by carmen
LOKAL SAATLI UCUS PROGRAMI
MB:
28ARA 10:00
MS:
28ARA 18:00
TK100
IST/10:00
ESB/12:00
MB:
01OCA 08:00
MS:
01OCA 16:00
TK101
IST/8:00
ESB/10:00
ACIKLAMALAR
`;

{
  const rows = parseLocalTimeProgramFromPdfText_THY(january2027PrintedInDecember);
  assert.ok(rows.length >= 3, `expected flights+duty, got ${rows.length}`);
  for (const row of rows) {
    assert.equal(row.flight_date.slice(0, 4), '2027', `${row.flight_number} ${row.flight_date}`);
  }
  assert.equal(rows.find((r) => r.flight_number === 'TK172')?.flight_date, '2027-01-02');
  assert.equal(rows.find((r) => r.flight_number === 'IBE')?.flight_date, '2027-01-06');
}

{
  const rows = parseLocalTimeProgramFromPdfText_THY(april2026);
  assert.equal(rows.find((r) => r.flight_number === 'TK1783')?.flight_date, '2026-04-01');
}

{
  const rows = parseLocalTimeProgramFromPdfText_THY(januaryWithoutStamps);
  assert.equal(rows.find((r) => r.flight_number === 'TK172')?.flight_date, '2027-01-02');
}

{
  const rows = parseLocalTimeProgramFromPdfText_THY(january2028PrintedInDecember);
  assert.equal(rows.find((r) => r.flight_number === 'TK172')?.flight_date, '2028-01-02');
}

{
  const rows = parseLocalTimeProgramFromPdfText_THY(january2028WithoutStamps);
  assert.equal(rows.find((r) => r.flight_number === 'TK172')?.flight_date, '2028-01-02');
}

{
  const rows = parseLocalTimeProgramFromPdfText_THY(december2027WithJanuaryArrival);
  assert.equal(rows.find((r) => r.flight_number === 'TK100')?.flight_date, '2027-12-28');
  assert.equal(rows.find((r) => r.flight_number === 'TK101')?.flight_date, '2028-01-01');
}

console.log('thy roster year OK');
