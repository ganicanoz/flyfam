import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const prefix = 'flyfam.approved_crew_peers.v1.';
function harness(storage = new Map<string, string>()) {
  const state = { uid: 'user-a', offline: false, throws: false, calls: 0, rows: [{ link_id: 'link-a', peer_crew_id: 'crew-a', peer_full_name: 'Test Crew', company_name: 'Test', airline_icao: 'TST' }], block: null as Promise<void> | null };
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(fs.readFileSync('lib/crewPeerDemo.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2020 } }).outputText;
  const modules: Record<string, any> = {
    '@react-native-async-storage/async-storage': { getItem: async (k: string) => storage.get(k) ?? null, setItem: async (k: string, v: string) => { storage.set(k, v); }, removeItem: async (k: string) => { storage.delete(k); } },
    './supabase': { supabase: {
      auth: { getSession: async () => ({ data: { session: { user: { id: state.uid } } } }) },
      rpc: async () => { state.calls++; await state.block; if (state.throws) throw Error('offline'); return { data: state.rows, error: state.offline ? Error('offline') : null }; },
    } },
  };
  vm.runInNewContext(source, { exports, require: (id: string) => modules[id], console });
  return { api: exports, state, storage };
}
async function main() {
  const reconnect = harness(); reconnect.state.offline = true;
  await reconnect.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(reconnect.api.demoPeersForUser('user-a').length, 0);
  reconnect.state.offline = false;
  await reconnect.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(reconnect.api.demoPeersForUser('user-a').length, 1, 'Retry restores tab without restart');
  const h = harness();
  await h.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(h.api.demoPeersForUser('user-a').length, 1);
  const cold = harness(h.storage); cold.state.offline = true;
  await cold.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(cold.api.demoPeersForUser('user-a').length, 1, 'Offline cold start restores tab');
  assert.equal(cold.api.demoPeersForUser('user-b').length, 0);
  cold.state.throws = true;
  await cold.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(cold.api.demoPeersForUser('user-a').length, 1);
  cold.state.throws = false; cold.state.offline = false; cold.state.rows = [];
  await cold.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(cold.api.demoPeersForUser('user-a').length, 0, 'Server revocation removes tab');
  assert.equal(JSON.parse(cold.storage.get(prefix + 'user-a')!).length, 0);
  const hidden = harness(h.storage); hidden.state.offline = true;
  await hidden.api.dismissDemoPeer('db-peer-link-a');
  await hidden.api.hydrateCrewPeersFromServer('user-a');
  assert.equal(hidden.api.demoPeersForUser('user-a').length, 0);
  const late = harness(); let release!: () => void;
  late.state.block = new Promise<void>(resolve => { release = resolve; });
  const pending = late.api.hydrateCrewPeersFromServer('user-a');
  while (!late.state.calls) await Promise.resolve();
  const second = late.api.hydrateCrewPeersFromServer('user-a');
  const clearing = late.api.clearCrewPeerCacheForUser('user-a'); release();
  await Promise.all([pending, second, clearing]);
  assert.equal(late.state.calls, 1);
  assert.equal(late.api.demoPeersForUser('user-a').length, 0);
  assert(!late.storage.has(prefix + 'user-a'));
  console.log('PASS: offline cold start, retry, account isolation, empty/revoked links, hidden peers, dedupe and logout race');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
