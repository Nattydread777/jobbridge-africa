import assert from 'node:assert/strict';
import test from 'node:test';
import Job from '../models/Job.js';
import JobIngestionSuppression from '../models/JobIngestionSuppression.js';
import {
  buildObsoleteJobFilter,
  cleanupObsoleteJobs,
  filterSuppressedJobListings,
} from '../services/jobCleanupService.js';

test('cleanup selects deadlines at or before now and obsolete external listings', () => {
  const now = new Date('2026-11-30T12:00:00.000Z');
  const filter = buildObsoleteJobFilter(now);
  assert.equal(filter.$or[0].expiryDate.$lte, now);
  const externalConditions = filter.$or[1].$and;
  const staleConditions = externalConditions.find((clause) => (
    clause.$or?.some((condition) => condition.status || 'isActive' in condition)
  )).$or;
  assert.ok(staleConditions.some((clause) => clause.status?.$in.includes('obsolete')));
  assert.ok(staleConditions.some((clause) => clause.isActive === false));
});

test('cleanup suppresses deleted feed identities before deleting expired and obsolete jobs', async () => {
  const originalFind = Job.find;
  const originalDeleteMany = Job.deleteMany;
  const originalBulkWrite = JobIngestionSuppression.bulkWrite;
  const now = new Date('2026-11-30T12:00:00.000Z');
  const candidates = [
    {
      _id: 'expired-employer',
      source: 'employer',
      expiryDate: new Date('2026-11-30T12:00:00.000Z'),
    },
    {
      _id: 'removed-feed-job',
      source: 'aggregated',
      sourceKey: 'feed-key-1',
      sourceProvider: 'career-crawler:example.com',
      sourceUrl: 'https://example.com/jobs/1',
      isActive: false,
    },
    {
      _id: 'obsolete-feed-job',
      source: 'aggregated',
      sourceKey: 'feed-key-2',
      sourceProvider: 'himalayas',
      sourceUrl: 'https://himalayas.app/jobs/2',
      status: 'obsolete',
    },
  ];
  let observedFilter;
  let deleteFilter;
  let operations;
  let deletedAfterSuppression = false;

  Job.find = (filter) => {
    observedFilter = filter;
    return { select: () => ({ lean: async () => candidates }) };
  };
  JobIngestionSuppression.bulkWrite = async (value, options) => {
    operations = value;
    assert.equal(options.ordered, false);
    deletedAfterSuppression = true;
  };
  Job.deleteMany = async (filter) => {
    assert.equal(deletedAfterSuppression, true);
    deleteFilter = filter;
    return { deletedCount: candidates.length };
  };

  try {
    const result = await cleanupObsoleteJobs(now);
    assert.ok(observedFilter.$or[0].expiryDate.$lte === now);
    assert.deepEqual(deleteFilter._id.$in, candidates.map(({ _id }) => _id));
    assert.equal(operations.length, 2);
    assert.deepEqual(
      operations.map(({ updateOne }) => updateOne.filter.sourceKey),
      ['feed-key-1', 'feed-key-2'],
    );
    assert.equal(
      operations[0].updateOne.update.$set.expiresAt.getTime(),
      now.getTime() + 90 * 24 * 60 * 60 * 1000,
    );
    assert.equal(result.deleted, 3);
    assert.equal(result.suppressed, 2);
  } finally {
    Job.find = originalFind;
    Job.deleteMany = originalDeleteMany;
    JobIngestionSuppression.bulkWrite = originalBulkWrite;
  }
});

test('active suppression entries block repeat scraper ingestion until their suppression expires', async () => {
  const originalFind = JobIngestionSuppression.find;
  const now = new Date('2026-11-30T12:00:00.000Z');
  let query;
  JobIngestionSuppression.find = (value) => {
    query = value;
    return {
      select: () => ({
        lean: async () => [{ sourceKey: 'removed-key' }],
      }),
    };
  };

  try {
    const listings = [
      { sourceKey: 'removed-key' },
      { sourceKey: 'new-key' },
      { title: 'No source key' },
    ];
    const accepted = await filterSuppressedJobListings(listings, now);
    assert.deepEqual(accepted, [listings[1], listings[2]]);
    assert.deepEqual(query.sourceKey.$in, ['removed-key', 'new-key']);
    assert.equal(query.expiresAt.$gt, now);
  } finally {
    JobIngestionSuppression.find = originalFind;
  }
});
