import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildEmployerJobFilter,
  buildPreTodayScrapedJobFilter,
  buildTodayScrapedJobFilter,
  getAfricaLagosDayBounds,
  SCRAPED_JOB_SOURCES,
} from '../scripts/prunePreTodayScrapedJobs.js';

test('pre-today prune scope includes external sources without targeting employer jobs', () => {
  const now = new Date('2026-12-15T23:30:00.000Z');
  const preTodayFilter = buildPreTodayScrapedJobFilter(now);
  const todayFilter = buildTodayScrapedJobFilter(now);
  const employerFilter = buildEmployerJobFilter();

  assert.deepEqual(
    preTodayFilter.$and[0].source.$in,
    SCRAPED_JOB_SOURCES,
  );
  assert.deepEqual(preTodayFilter.$and[0].isDirectPosting, { $ne: true });
  assert.deepEqual(todayFilter.$and[0].isDirectPosting, { $ne: true });
  assert.equal(employerFilter.$or[0].source, 'employer');
  assert.ok(SCRAPED_JOB_SOURCES.includes('aggregated'));
  assert.ok(SCRAPED_JOB_SOURCES.includes('scraped'));
  assert.ok(SCRAPED_JOB_SOURCES.includes('external'));
  assert.ok(SCRAPED_JOB_SOURCES.includes('remote_api'));
  assert.ok(SCRAPED_JOB_SOURCES.includes('himalayas'));
  assert.ok(SCRAPED_JOB_SOURCES.includes('remotive'));
});

test('Africa/Lagos day bounds preserve today and exclude pre-today effective dates', () => {
  const now = new Date('2026-12-15T23:30:00.000Z');
  const { dayKey, start, end } = getAfricaLagosDayBounds(now);
  const preTodayFilter = buildPreTodayScrapedJobFilter(now);
  const todayFilter = buildTodayScrapedJobFilter(now);

  assert.equal(dayKey, '2026-12-16');
  assert.equal(start.toISOString(), '2026-12-15T23:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-16T23:00:00.000Z');
  assert.equal(preTodayFilter.$and[1].$or[0].postedAt.$lt.getTime(), start.getTime());
  assert.equal(todayFilter.$and[1].$or[0].postedAt.$gte.getTime(), start.getTime());
  assert.equal(todayFilter.$and[1].$or[0].postedAt.$lt.getTime(), end.getTime());
});
