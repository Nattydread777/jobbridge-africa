import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearResponseCache,
  createResponseCacheKey,
  getCachedResponse,
  getOrLoadCachedResponse,
} from '../utils/responseCache.js';

test('response cache keys are stable regardless of object property order', () => {
  assert.equal(
    createResponseCacheKey('jobs', { scope: 'all', filters: { city: 'Lagos', page: 1 } }),
    createResponseCacheKey('jobs', { filters: { page: 1, city: 'Lagos' }, scope: 'all' }),
  );
});

test('concurrent response loads share work and cache the successful result', async () => {
  clearResponseCache();
  const key = createResponseCacheKey('jobs', { scope: 'all' });
  let loadCount = 0;
  let finishLoad;
  const load = () => {
    loadCount += 1;
    return new Promise((resolve) => {
      finishLoad = resolve;
    });
  };

  const first = getOrLoadCachedResponse(key, load, 5_000);
  const second = getOrLoadCachedResponse(key, load, 5_000);
  assert.equal(loadCount, 0);
  await Promise.resolve();
  assert.equal(loadCount, 1);
  finishLoad({ jobs: ['listing'] });

  assert.deepEqual(await first, { jobs: ['listing'] });
  assert.deepEqual(await second, { jobs: ['listing'] });
  assert.deepEqual(getCachedResponse(key), { jobs: ['listing'] });
});

test('failed response loads are not cached', async () => {
  clearResponseCache();
  const key = createResponseCacheKey('jobs', { scope: 'remote' });
  await assert.rejects(
    getOrLoadCachedResponse(key, () => Promise.reject(new Error('database unavailable')), 5_000),
    /database unavailable/,
  );

  assert.equal(getCachedResponse(key), undefined);
});
