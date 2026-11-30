import assert from 'node:assert/strict';
import test from 'node:test';
import Job from '../models/Job.js';
import { getJobs } from '../controllers/jobController.js';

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

const mockAggregate = (value) => ({
  allowDiskUse(enabled) {
    assert.equal(enabled, true);
    return this;
  },
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  },
});

const runScopedQuery = async (query) => {
  const originalAggregate = Job.aggregate;
  const pipelines = [];
  const response = createResponse();
  Job.aggregate = (pipeline) => {
    pipelines.push(pipeline);
    if (pipeline.some((stage) => stage.$facet)) {
      return mockAggregate([{
        all: [{ total: 10 }],
        local: [{ total: 4 }],
        remote: [{ total: 6 }],
      }]);
    }
    return mockAggregate([
      { _id: 'job-id', title: 'Engineer', companyName: 'Example', location: 'Lagos, Nigeria' },
    ]);
  };

  try {
    await getJobs({ query }, response, (error) => {
      throw error;
    });
    return { pipelines, response };
  } finally {
    Job.aggregate = originalAggregate;
  }
};

test('local scope includes African location rules and returns active scope counts', async () => {
  const { pipelines, response } = await runScopedQuery({
    scope: 'local',
    q: 'engineer',
    category: 'technology',
    location: 'Lagos',
  });
  const listPipeline = pipelines.find((pipeline) => pipeline.some((stage) => stage.$skip !== undefined));
  const countPipeline = pipelines.find((pipeline) => pipeline.some((stage) => stage.$facet));
  const localFacet = countPipeline.find((stage) => stage.$facet).$facet.local;
  const queryText = JSON.stringify(listPipeline[0].$match);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.total, 4);
  assert.deepEqual(response.body.scopeCounts, { all: 10, local: 4, remote: 6 });
  assert.match(queryText, /Lagos/);
  assert.match(queryText, /workplaceType/);
  assert.match(queryText, /isWorldwideRemote/);
  assert.match(JSON.stringify(localFacet[0].$match), /nigeria|lagos/i);
});

test('remote scope keeps only remote work with worldwide or Africa eligibility', async () => {
  const { pipelines, response } = await runScopedQuery({ scope: 'remote' });
  const listPipeline = pipelines.find((pipeline) => pipeline.some((stage) => stage.$skip !== undefined));
  const countPipeline = pipelines.find((pipeline) => pipeline.some((stage) => stage.$facet));
  const remoteFacet = countPipeline.find((stage) => stage.$facet).$facet.remote;
  const queryText = JSON.stringify(listPipeline[0].$match);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.total, 6);
  assert.deepEqual(response.body.scopeCounts, { all: 10, local: 4, remote: 6 });
  assert.match(queryText, /isRemote/);
  assert.match(queryText, /worldwide|africa_friendly/i);
  assert.match(JSON.stringify(remoteFacet[0].$match), /remote|worldwide/i);
});

test('unknown job scopes are rejected before querying listings', async () => {
  const originalAggregate = Job.aggregate;
  let queried = false;
  let nextError;
  const response = createResponse();
  Job.aggregate = () => {
    queried = true;
    return Promise.resolve([]);
  };

  try {
    await getJobs({ query: { scope: 'regional' } }, response, (error) => {
      nextError = error;
    });
    assert.equal(response.statusCode, 400);
    assert.match(nextError.message, /scope must be all, local, or remote/);
    assert.equal(queried, false);
  } finally {
    Job.aggregate = originalAggregate;
  }
});
