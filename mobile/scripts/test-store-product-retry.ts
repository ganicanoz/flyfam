import assert from 'node:assert/strict';
import { fetchStoreProductsWithRetry } from '../lib/storeProductRetry';
async function main() {
  const calls: string[][] = [];
  const result = await fetchStoreProductsWithRetry(['duo', 'trio'], async ids => {
    calls.push(ids);
    return calls.length === 1 ? [{ id: 'trio', displayPrice: '₺129,99' }] : [{ id: 'duo', displayPrice: '₺99,99' }];
  });
  assert.deepEqual(calls, [['duo','trio'],['duo']]);
  assert.equal(result.length, 2);
  let count = 0;
  const partial = await fetchStoreProductsWithRetry(['duo','trio'], async () => {
    if (++count === 2) throw Error('offline');
    return [{ id:'trio', displayPrice:'₺129,99' }];
  });
  assert.deepEqual(partial.map(p => p.id), ['trio']);
  count = 0;
  const empty = await fetchStoreProductsWithRetry(['duo'], async () => { count++; return [{ id:'duo', displayPrice:'' }]; });
  assert.equal(count, 2); assert.deepEqual(empty, []);
  count = 0;
  await fetchStoreProductsWithRetry(['duo'], async () => { count++; return [{ id:'duo', displayPrice:'₺99,99' }]; });
  assert.equal(count, 1);
  console.log('PASS missing product recovery, partial failure, unavailable product, complete response');
}
void main();
