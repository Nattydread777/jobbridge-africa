import assert from 'node:assert/strict';
import test from 'node:test';
import Job from '../models/Job.js';
import { getFeaturedEmployers, getJobSummary, getJobs } from '../controllers/jobController.js';
import { clearResponseCache } from '../utils/responseCache.js';

const mockAggregate = (value) => ({
  allowDiskUse(enabled) {
    assert.equal(enabled, true);
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  },
});

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('public jobs listing deduplicates compact records before pagination and counts deduplicated results', async () => {
  clearResponseCache();
  const originalAggregate = Job.aggregate;
  const pipelines = [];
  Job.aggregate = (pipeline) => {
    pipelines.push(pipeline);
    const countFacet = pipeline.find((stage) => stage.$facet)?.$facet;
    return mockAggregate(countFacet
      ? [{ all: [{ total: 1 }], local: [{ total: 1 }], remote: [] }]
      : [{
        _id: 'job-id',
        title: 'Engineer',
        companyName: 'Example',
        description: 'd'.repeat(1000),
        requirements: 'JavaScript, React, and Node.js',
        unusedPayload: 'must not be returned',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        _searchPriority: 1,
      }]);
  };

  try {
    const res = createResponse();
    await getJobs({ query: {} }, res, (error) => {
      throw error;
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.totalPages, 1);
    assert.equal(res.body.limit, 24);
    assert.equal(res.body.jobs[0].description.length, 600);
    assert.equal(res.body.jobs[0].requirements, undefined);
    assert.equal(res.body.jobs[0].unusedPayload, undefined);
    assert.equal(res.body.jobs[0]._searchPriority, undefined);
    assert.equal(pipelines.length, 2);

    const listPipeline = pipelines.find((pipeline) => pipeline.some((stage) => stage.$skip !== undefined));
    const countPipeline = pipelines.find((pipeline) => pipeline.some((stage) => stage.$facet));
    const countBranches = Object.values(countPipeline.find((stage) => stage.$facet).$facet);
    for (const pipeline of [listPipeline, ...countBranches]) {
      const deduplicationStage = pipeline.find((stage) => stage.$addFields?._deduplicationKey);
      assert.ok(deduplicationStage);
      assert.ok(deduplicationStage.$addFields._deduplicationKey.title.$toLower);
      assert.ok(deduplicationStage.$addFields._deduplicationKey.title.$toLower.$trim);
      assert.ok(deduplicationStage.$addFields._deduplicationKey.location.$toLower);
      assert.ok(deduplicationStage.$addFields._deduplicationKey.department.$toLower);
      assert.ok(deduplicationStage.$addFields._deduplicationKey.eligibilityScope.$toLower);
      assert.equal(JSON.stringify(pipeline).includes('$regexReplace'), false);
      assert.ok(pipeline.some((stage) => stage.$group?._id === '$_deduplicationKey'));
    }

    for (const countBranch of countBranches) {
      assert.equal(countBranch.some((stage) => stage.$sort), false);
    }

    const compactProjectionIndex = listPipeline.findIndex((stage) => (
      stage.$project?._listingCompleteness !== undefined
    ));
    const completenessSortIndex = listPipeline.findIndex((stage) => (
      stage.$sort?._listingCompleteness !== undefined
    ));
    const groupIndex = listPipeline.findIndex((stage) => stage.$group);
    const skipIndex = listPipeline.findIndex((stage) => stage.$skip !== undefined);
    const limitIndex = listPipeline.findIndex((stage) => stage.$limit !== undefined);
    const restoreJobIndex = listPipeline.findIndex((stage) => stage.$lookup?.from === Job.collection.name);
    const leanProjectionIndex = listPipeline.findIndex((stage) => (
      stage.$project?.companyName === 1 && stage.$project?.fullDescription === 1
    ));
    const userLookupIndex = listPipeline.findIndex((stage) => (
      stage.$lookup?.from === 'users'
    ));
    assert.equal(listPipeline[compactProjectionIndex].$project.description, undefined);
    assert.equal(listPipeline[leanProjectionIndex].$project.applicationEmail, undefined);
    assert.equal(listPipeline[leanProjectionIndex].$project.sourceUrl, undefined);
    assert.ok(compactProjectionIndex < completenessSortIndex);
    assert.ok(completenessSortIndex < groupIndex);
    assert.ok(groupIndex < skipIndex);
    assert.ok(limitIndex < restoreJobIndex);
    assert.ok(restoreJobIndex < leanProjectionIndex);
    assert.ok(leanProjectionIndex < userLookupIndex);
  } finally {
    Job.aggregate = originalAggregate;
    clearResponseCache();
  }
});

test('job scope counts are reused when users switch tabs with the same filters', async () => {
  clearResponseCache();
  const originalAggregate = Job.aggregate;
  const pipelines = [];
  Job.aggregate = (pipeline) => {
    pipelines.push(pipeline);
    return mockAggregate(pipeline.some((stage) => stage.$facet)
      ? [{ all: [{ total: 4 }], local: [{ total: 2 }], remote: [{ total: 2 }] }]
      : []);
  };

  try {
    for (const scope of ['local', 'remote']) {
      const res = createResponse();
      await getJobs({ query: { scope, search: 'scope-cache-test' } }, res, (error) => {
        throw error;
      });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.scopeCounts.all, 4);
    }

    assert.equal(pipelines.filter((pipeline) => pipeline.some((stage) => stage.$facet)).length, 1);
    assert.equal(pipelines.filter((pipeline) => pipeline.some((stage) => stage.$skip !== undefined)).length, 2);
  } finally {
    Job.aggregate = originalAggregate;
    clearResponseCache();
  }
});

test('job summary reuses cached deduplicated counts without running the listing pipeline', async () => {
  clearResponseCache();
  const originalAggregate = Job.aggregate;
  const originalFindOne = Job.findOne;
  let pipeline;
  Job.aggregate = (value) => {
    pipeline = value;
    return mockAggregate([{ total: 14 }]);
  };
  Job.findOne = () => ({
    select() { return this; },
    sort() { return this; },
    lean: async () => ({ _id: 'sample-job', title: 'Engineer' }),
  });

  try {
    const res = createResponse();
    await getJobSummary({ user: { languages: [] } }, res, (error) => {
      throw error;
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, 14);
    assert.ok(pipeline.some((stage) => stage.$count === 'total'));
    assert.equal(pipeline.some((stage) => stage.$facet), false);
    assert.equal(pipeline.some((stage) => stage.$skip !== undefined), false);
  } finally {
    Job.aggregate = originalAggregate;
    Job.findOne = originalFindOne;
    clearResponseCache();
  }
});

test('featured employer aggregation enables disk use and keeps listing deduplication before employer grouping', async () => {
  clearResponseCache();
  const originalAggregate = Job.aggregate;
  let pipeline;
  Job.aggregate = (value) => {
    pipeline = value;
    return mockAggregate([
      { _id: 'coalition', name: ' Coalition ', listingCount: 2, mostRecent: '2026-11-25', globalRemoteListings: 0 },
      { _id: 'acme-inc', name: 'Acme Inc', listingCount: 3, mostRecent: '2026-11-20', globalRemoteListings: 0 },
      { _id: 'acme--inc', name: 'Acme  Inc', listingCount: 2, mostRecent: '2026-11-26', globalRemoteListings: 1 },
      { _id: 'unknown', name: 'Unknown', listingCount: 4, mostRecent: '2026-11-26', globalRemoteListings: 0 },
    ]);
  };

  try {
    const res = createResponse();
    await getFeaturedEmployers({ query: { all: 'true', limit: '1' } }, res, (error) => {
      throw error;
    });

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, 2);
    assert.deepEqual(res.body.employers.map(({ name }) => name), ['Acme Inc', 'Coalition']);
    assert.equal(res.body.employers[0].listingCount, 5);
    assert.equal(pipeline[0].$match.$and[0].$and[0].$or[0].expiryDate.$gt instanceof Date, true);
    assert.equal(pipeline[0].$match.$and[1].sourceProvider.$ne, 'jobbridge-fallback');
    const listingDeduplicationIndex = pipeline.findIndex((stage) => stage.$group?._id === '$_deduplicationKey');
    const employerAggregationIndex = pipeline.findIndex((stage) => stage.$group?._id === '$_employerKey');
    const featuredProjectionIndex = pipeline.findIndex((stage) => (
      stage.$project?.companyName === '$featuredJob.companyName'
    ));
    assert.ok(listingDeduplicationIndex >= 0);
    assert.ok(employerAggregationIndex > listingDeduplicationIndex);
    assert.ok(featuredProjectionIndex > listingDeduplicationIndex);
    assert.equal(pipeline.some((stage) => stage.$sort?._employerActivity !== undefined), false);
  } finally {
    Job.aggregate = originalAggregate;
    clearResponseCache();
  }
});

test('job listing supports an exact, case-insensitive company filter', async () => {
  const originalAggregate = Job.aggregate;
  const pipelines = [];
  Job.aggregate = (pipeline) => {
    pipelines.push(pipeline);
    return mockAggregate(pipeline.some((stage) => stage.$facet)
      ? [{ all: [], local: [], remote: [] }]
      : []);
  };

  try {
    const res = createResponse();
    await getJobs({ query: { company: 'Coalition' } }, res, (error) => {
      throw error;
    });
    const queryFilters = pipelines[0][0].$match.$and;
    const companyFilter = queryFilters.find((filter) => filter.companyName);
    assert.deepEqual(companyFilter.companyName, {
      $regex: '^Coalition$',
      $options: 'i',
    });
  } finally {
    Job.aggregate = originalAggregate;
  }
});
