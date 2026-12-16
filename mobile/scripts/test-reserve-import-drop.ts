/**
 * PDF aralığında kalmış rezerv satırlarının seçimi.
 * Çalıştır: npx tsx scripts/test-reserve-import-drop.ts
 */
import assert from 'node:assert/strict';
import { reserveRowIdsAbsentFromImport } from '../../supabase/functions/_shared/roster-import/plan';

const rows = [
  { id: 'rsv-old', flight_number: 'RSV1', flight_date: '2026-12-20', roster_entry_kind: 'duty_off' },
  { id: 'rsv-kept', flight_number: 'RSV', flight_date: '2026-12-21', roster_entry_kind: 'duty_off' },
  { id: 'off', flight_number: 'FOF', flight_date: '2026-12-20', roster_entry_kind: 'duty_off' },
  { id: 'cfr', flight_number: 'CFR', flight_date: '2026-12-22', roster_entry_kind: 'duty_off' },
  { id: 'stby', flight_number: 'STBY', flight_date: '2026-12-23', roster_entry_kind: 'duty_off' },
  { id: 'flight', flight_number: 'TK1', flight_date: '2026-12-20', roster_entry_kind: 'flight' },
];

{
  const ids = reserveRowIdsAbsentFromImport(rows, []);
  assert.deepEqual(ids, ['rsv-old', 'rsv-kept']);
}

{
  // Aynı kod ±3 gün içinde parse edilemediyse o rezerv kalır.
  const ids = reserveRowIdsAbsentFromImport(rows, [
    { flight_number: 'RSV1', flight_date: '2026-12-19' },
  ]);
  assert.deepEqual(ids, ['rsv-kept']);
}

{
  const ids = reserveRowIdsAbsentFromImport(
    [{ id: 'rzv', flight_number: ' rzvm ', flight_date: '2026-12-24', roster_entry_kind: 'duty_off' }],
    [],
  );
  assert.deepEqual(ids, ['rzv']);
}

console.log('test-reserve-import-drop: OK');
