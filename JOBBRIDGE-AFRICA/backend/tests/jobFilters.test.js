import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildActiveJobFilter,
  buildExternalSourceProviderFilter,
  buildFreshExternalJobDateFilter,
  buildStaleExternalJobDateFilter,
  getMaxFeedJobAgeDays,
  isExternalSourceProviderEnabled,
  MAX_FEED_JOB_AGE_DAYS,
  parseExternalSourceAllowlist,
} from '../utils/jobFilters.js';

test('active job filters exclude closed records and stale external-feed listings', () => {
  const now = new Date('2026-11-27T12:00:00.000Z');
  const filter = buildActiveJobFilter(now);
  const clauses = filter.$and;
  const freshness = clauses.find((clause) => clause.$or?.[0]?.source?.$in?.includes('employer'));
  const cutoff = new Date(now.getTime() - MAX_FEED_JOB_AGE_DAYS * 24 * 60 * 60 * 1000);

  assert.equal(clauses[0].$or[0].expiryDate.$gt, now);
  assert.ok(clauses.some((clause) => clause.isActive?.$ne === false));
  assert.ok(clauses.some((clause) => clause.status?.$nin.includes('closed')));
  assert.ok(clauses.some((clause) => clause.status?.$nin.includes('obsolete')));
  assert.ok(freshness);
  assert.equal(freshness.$or[0].source.$in.includes('employer'), true);

  const externalSource = freshness.$or.find((condition) => condition.$and);
  const postedAtClause = externalSource.$and[1].$or[0];
  assert.equal(postedAtClause.postedAt.$gte.getTime(), cutoff.getTime());
  assert.equal(externalSource.$and[2].verificationStatus.$ne, 'low_trust');
});

test('external listing freshness uses the configured default and stable posting date', () => {
  const cutoff = new Date('2026-10-28T12:00:00.000Z');
  const freshFilter = buildFreshExternalJobDateFilter(cutoff);
  const staleFilter = buildStaleExternalJobDateFilter(cutoff);

  assert.equal(getMaxFeedJobAgeDays('45'), 45);
  assert.equal(getMaxFeedJobAgeDays('0'), 14);
  assert.deepEqual(freshFilter.$or[0], { postedAt: { $gte: cutoff } });
  assert.deepEqual(staleFilter.$or[0], { postedAt: { $lt: cutoff } });
  assert.deepEqual(freshFilter.$or[1].$and[0], { postedAt: null });
  assert.deepEqual(freshFilter.$or[1].$and[1], { createdAt: { $gte: cutoff } });
  assert.equal(freshFilter.$or.length, 2);
  assert.equal(staleFilter.$or.length, 2);
});

test('external source allowlists support exact providers, prefixes, and explicit disablement', () => {
  const allowlist = parseExternalSourceAllowlist('himalayas, career-crawler:*, greenhouse:*');
  const filter = buildExternalSourceProviderFilter(allowlist);

  assert.equal(isExternalSourceProviderEnabled('himalayas', allowlist), true);
  assert.equal(isExternalSourceProviderEnabled('career-crawler:example.com', allowlist), true);
  assert.equal(isExternalSourceProviderEnabled('remotive', allowlist), false);
  assert.equal(isExternalSourceProviderEnabled('remotive', parseExternalSourceAllowlist('none')), false);
  assert.deepEqual(filter.$or[0], { sourceProvider: { $in: ['himalayas'] } });
  assert.deepEqual(filter.$or[1], { sourceProvider: { $regex: '^career-crawler:' } });
});

test('broad MyJobMag and Workable ingestion require explicit opt-in', () => {
  const previousMyJobMagSetting = process.env.ENABLE_MYJOBMAG;
  const previousWorkableSetting = process.env.ENABLE_WORKABLE_ATS;
  delete process.env.ENABLE_MYJOBMAG;
  delete process.env.ENABLE_WORKABLE_ATS;
  try {
    assert.equal(isExternalSourceProviderEnabled('myjobmag', null), false);
    assert.equal(isExternalSourceProviderEnabled('workable:kuda', null), false);
    process.env.ENABLE_MYJOBMAG = 'true';
    process.env.ENABLE_WORKABLE_ATS = 'true';
    assert.equal(isExternalSourceProviderEnabled('myjobmag', null), true);
    assert.equal(isExternalSourceProviderEnabled('workable:kuda', null), true);
  } finally {
    if (previousMyJobMagSetting === undefined) delete process.env.ENABLE_MYJOBMAG;
    else process.env.ENABLE_MYJOBMAG = previousMyJobMagSetting;
    if (previousWorkableSetting === undefined) delete process.env.ENABLE_WORKABLE_ATS;
    else process.env.ENABLE_WORKABLE_ATS = previousWorkableSetting;
  }
});
