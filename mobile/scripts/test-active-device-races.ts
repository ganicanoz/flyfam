import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

class FunctionsHttpError extends Error {
  context: Response;
  constructor(status: number, code: string) {
    super('Function error');
    this.context = new Response(JSON.stringify({ code }), { status });
  }
}
function harness() {
  const state = { uid: 'user-a' as string | null, registerError: false, conflict: false, networkError: false, pending: [] as Array<() => void>, block: false };
  const calls: Array<{ user: string | null; action: string }> = [];
  const exports: Record<string, any> = {};
  const modules: Record<string, any> = {
    'react-native': { Alert: { alert: () => {} } },
    '@supabase/supabase-js': { FunctionsHttpError },
    './i18n': { t: (key: string) => key },
    './installId': { getOrCreateInstallId: async () => 'same-install' },
    './supabase': { supabase: {
      auth: { getSession: async () => ({ data: { session: state.uid ? { user: { id: state.uid } } : null } }) },
      functions: { invoke: async (_: string, { body }: any) => {
        calls.push({ user: state.uid, action: body.action });
        if (body.action === 'register') {
          if (state.block) await new Promise<void>(resolve => state.pending.push(resolve));
          return { data: { ok: !state.registerError }, error: state.registerError ? Error('offline') : null };
        }
        if (state.networkError) return { data: null, error: Error('offline') };
        if (state.conflict) return { data: null, error: new FunctionsHttpError(409, 'other_device_active') };
        return { data: { ok: true, active: true }, error: null };
      } },
    } },
  };
  const source = ts.transpileModule(fs.readFileSync('lib/activeDevice.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText;
  vm.runInNewContext(source, { exports, require: (id: string) => modules[id], Response, console: { warn: () => {} } });
  return { state, calls, api: exports };
}
async function until(check: () => boolean) {
  for (let i = 0; i < 100; i++) { if (check()) return; await Promise.resolve(); }
  throw Error('Expected async step not reached');
}
async function main() {
  const cached = harness();
  assert(await cached.api.registerActiveDevice('user-a'));
  assert(await cached.api.registerActiveDevice('user-a'));
  assert.equal(cached.calls.length, 1);
  cached.state.uid = 'user-b';
  assert(await cached.api.registerActiveDevice('user-b'));
  assert.equal(cached.calls.length, 2, 'Same install must register the new account');
  assert.equal(await cached.api.registerActiveDevice('user-a'), false, 'Old account request rejected');

  const concurrent = harness(); concurrent.state.block = true;
  const r1 = concurrent.api.registerActiveDevice('user-a');
  const r2 = concurrent.api.registerActiveDevice('user-a');
  await until(() => concurrent.state.pending.length === 1);
  const a = concurrent.api.assertActiveDevice('user-a');
  await Promise.resolve(); await Promise.resolve();
  assert.equal(concurrent.calls.length, 1, 'Foreground assert waits for registration');
  concurrent.state.pending.shift()!();
  assert(await r1); assert(await r2); assert((await a).ok);
  assert.equal(concurrent.calls.filter(c => c.action === 'register').length, 1);

  const reset = harness(); reset.state.block = true;
  const old = reset.api.registerActiveDevice('user-a');
  await until(() => reset.state.pending.length === 1);
  reset.api.resetActiveDeviceCache(); reset.state.pending.shift()!();
  assert.equal(await old, false, 'Reset invalidates late registration');
  reset.state.block = false; assert(await reset.api.registerActiveDevice('user-a'));
  assert.equal(reset.calls.length, 2, 'Late completion must not restore old cache');

  const change = harness(); change.state.block = true;
  const oldAccount = change.api.registerActiveDevice('user-a');
  await until(() => change.state.pending.length === 1);
  change.state.uid = 'user-b';
  const newAccount = change.api.registerActiveDevice('user-b');
  await until(() => change.state.pending.length === 2);
  change.state.pending.shift()!(); assert.equal(await oldAccount, false);
  change.state.pending.shift()!(); assert(await newAccount);

  const conflict = harness(); await conflict.api.registerActiveDevice('user-a');
  conflict.state.conflict = true;
  assert.equal((await conflict.api.assertActiveDevice('user-a')).code, 'other_device_active', 'Real second-device conflict preserved');
  conflict.state.conflict = false; conflict.state.networkError = true;
  assert.equal((await conflict.api.assertActiveDevice('user-a')).ok, true, 'Offline does not kick');
  conflict.state.uid = null;
  assert.equal((await conflict.api.assertActiveDevice('user-a')).code, 'error');
  console.log('PASS: account-scoped cache, registration dedupe, foreground wait, reset/late response, account switch, real 409 and offline behavior');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
