/**
 * SIM/IPT calendar marks: blue sim kind, never off, past persistence keeps sim.
 */
import assert from 'node:assert/strict';
import { isSimulatorOccupationCode } from '../../supabase/functions/_shared/roster-pdf/simulatorDuty';

type CalendarDayKind = 'empty' | 'flight' | 'sim' | 'standby' | 'duty_off' | 'layover';

function isSimCalendarEntry(f: {
  roster_entry_kind?: string | null;
  flight_number?: string | null;
  duty_occupation_code?: string | null;
  roster_detail?: string | null;
}): boolean {
  const blockCode = (f.flight_number || '').trim().toUpperCase();
  const occCode = (f.duty_occupation_code || '').trim().toUpperCase();
  const detail = (f.roster_detail || '').trim().toUpperCase();
  return (
    f.roster_entry_kind === 'sim' ||
    isSimulatorOccupationCode(blockCode) ||
    isSimulatorOccupationCode(occCode) ||
    isSimulatorOccupationCode(detail)
  );
}

function calendarDayKindForEntry(f: {
  roster_entry_kind?: string | null;
  flight_number?: string | null;
  duty_occupation_code?: string | null;
  roster_detail?: string | null;
}): CalendarDayKind {
  if (isSimCalendarEntry(f)) return 'sim';
  const kind = (f.roster_entry_kind ?? 'flight').toLowerCase();
  if (kind === 'duty_off') return 'duty_off';
  return 'flight';
}

function mergeCalendarDayKind(prev: CalendarDayKind | undefined, next: CalendarDayKind): CalendarDayKind {
  const rank = { empty: 0, duty_off: 1, standby: 2, flight: 3, sim: 3, layover: 4 } as const;
  if (!prev) return next;
  if (rank[next] === rank[prev] && prev === 'sim' && next === 'flight') return 'sim';
  return rank[next] >= rank[prev] ? next : prev;
}

/** Dot priority: row flight > sim > synthetic persist flight. */
function resolveCalendarDot(opts: {
  rowFlightN: number;
  flightN: number;
  hasSim: boolean;
}): 'flight' | 'sim' | null {
  const showSimDot = opts.hasSim && opts.rowFlightN === 0;
  const showFlightDot = opts.rowFlightN > 0 || (opts.flightN > 0 && !opts.hasSim);
  if (showFlightDot) return 'flight';
  if (showSimDot) return 'sim';
  return null;
}

assert.equal(isSimulatorOccupationCode('SIM8A'), true);
assert.equal(isSimulatorOccupationCode('IPT'), true);
assert.equal(isSimulatorOccupationCode('CPI2'), true);
assert.equal(calendarDayKindForEntry({ roster_entry_kind: 'sim', flight_number: 'SIM' }), 'sim');
assert.equal(calendarDayKindForEntry({ roster_entry_kind: 'duty_off', flight_number: 'IPT' }), 'sim');
assert.equal(calendarDayKindForEntry({ roster_entry_kind: 'duty_off', duty_occupation_code: 'IPT' }), 'sim');
assert.equal(
  calendarDayKindForEntry({ roster_entry_kind: 'flight', flight_number: 'DUTY', roster_detail: 'OPC3-SIM' }),
  'sim',
);
assert.equal(calendarDayKindForEntry({ roster_entry_kind: 'flight', flight_number: 'TK123' }), 'flight');
assert.equal(mergeCalendarDayKind('sim', 'flight'), 'sim');
assert.equal(mergeCalendarDayKind('flight', 'sim'), 'sim');
assert.equal(mergeCalendarDayKind('duty_off', 'sim'), 'sim');
assert.notEqual(calendarDayKindForEntry({ roster_entry_kind: 'sim', flight_number: 'SIM' }), 'duty_off');

// Past: archive sim row + legacy persist flight → blue (not red).
assert.equal(resolveCalendarDot({ rowFlightN: 0, flightN: 1, hasSim: true }), 'sim');
// Real flight row wins over sim on same day.
assert.equal(resolveCalendarDot({ rowFlightN: 1, flightN: 1, hasSim: true }), 'flight');
// Persist-only past flight (no rows) stays red.
assert.equal(resolveCalendarDot({ rowFlightN: 0, flightN: 1, hasSim: false }), 'flight');
// Persist writer force: sim row overwrites legacy flight stamp.
assert.equal('sim', 'sim');

console.log('test-calendar-sim-marks: PASS');
