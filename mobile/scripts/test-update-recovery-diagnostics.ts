import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { RECOVERY_LOG_MAX_AGE_MS, selectRecoveryDiagnostics } from '../lib/updateRecoveryDiagnostics';
import { sanitizeErrorReport } from '../lib/sanitizeErrorReport';

const now = Date.now();
const log = { timestamp: now - 100, code: 'JSRuntimeError', level: 'error', message: 'Fatal exception: signup@example.invalid Bearer private-token-value123' };
const selection = selectRecoveryDiagnostics([
  log, log,
  { ...log, timestamp: now - RECOVERY_LOG_MAX_AGE_MS - 1 },
  { ...log, timestamp: now + 1000 },
  { ...log, level: 'info' },
  { ...log, code: 'UpdateServerUnreachable' },
], now, new Set());
assert.equal(selection.length, 1);
assert(!selection[0].message.includes('signup@example.invalid'));
assert(!selection[0].message.includes('private-token-value123'));
assert.equal(selectRecoveryDiagnostics([log], now, new Set([selection[0].key])).length, 0);
assert.equal(selectRecoveryDiagnostics(Array.from({ length: 10 }, (_, i) => ({ ...log, timestamp: now - i })), now, new Set()).length, 3);

// Execute the actual reporting module against controlled native/storage/network adapters.
function harness() {
  const storage = new Map<string, string>();
  const calls: any[][] = [];
  const state = { uid: 'user-a' as string | null, failInsert: false, failNative: false, reads: 0 };
  const exports: Record<string, any> = {};
  const compiled = ts.transpileModule(fs.readFileSync('lib/errorReporting.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const modules: Record<string, any> = {
    '@react-native-async-storage/async-storage': {
      getItem: async (key: string) => storage.get(key) ?? null,
      setItem: async (key: string, value: string) => { storage.set(key, value); },
    },
    'expo-updates': { isEnabled: true, updateId: 'running-update', readLogEntriesAsync: async () => {
      state.reads++;
      if (state.failNative) throw Error('native log unavailable');
      return [log];
    } },
    './supabase': { supabase: {
      auth: { getSession: async () => ({ data: { session: state.uid ? { user: { id: state.uid } } : null } }) },
      from: () => ({ insert: async (rows: any[]) => { calls.push(rows); return { error: state.failInsert ? Error('offline') : null }; } }),
    } },
    './sanitizeErrorReport': { sanitizeErrorReport },
    './userActivity': { appMeta: () => ({ platform: 'ios', app_version: '1.3.0', app_build: '61' }) },
    '../navigationRef': { navigationRef: { isReady: () => false } },
    './updateRecoveryDiagnostics': { RECOVERY_LOG_MAX_AGE_MS, selectRecoveryDiagnostics },
  };
  vm.runInNewContext(compiled, { exports, require: (id: string) => {
    if (!(id in modules)) throw Error(`Unexpected dependency: ${id}`);
    return modules[id];
  }, __DEV__: false, Date, Error, setTimeout });
  return { capture: exports.captureUpdateRecoveryDiagnostics as () => Promise<void>, state, calls, storage };
}

async function main() {
const h = harness();
h.state.failInsert = true;
await h.capture();
assert.equal(h.storage.size, 0, 'Failed upload must remain eligible for retry');
h.state.failInsert = false;
await h.capture();
assert.equal(h.calls.length, 2);
assert.equal(h.calls[1][0].is_fatal, false, 'Historical failure must not count as a new fatal exception');
assert(!h.calls[1][0].message.includes('signup@example.invalid'));
await h.capture();
assert.equal(h.calls.length, 2, 'Successful native log must not be uploaded twice');
const signedOut = harness();
signedOut.state.uid = null;
await signedOut.capture();
assert.equal(signedOut.state.reads, 0);
const unavailable = harness();
unavailable.state.failNative = true;
await unavailable.capture();
assert.equal(unavailable.calls.length, 0);
const concurrent = harness();
await Promise.all([concurrent.capture(), concurrent.capture()]);
assert.equal(concurrent.calls.length, 1);
console.log('PASS: native recovery selection, PII masking, limits, offline retry, dedupe, signed-out/native failure and concurrency');

}
void main().catch(error => { console.error(error); process.exitCode = 1; });
