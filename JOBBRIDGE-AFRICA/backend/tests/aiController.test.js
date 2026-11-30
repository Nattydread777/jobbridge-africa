import assert from 'node:assert/strict';
import test from 'node:test';
import Job from '../models/Job.js';
import { getAiMatches, parseProfileCv } from '../controllers/aiController.js';

test('profile CV endpoint returns deterministic structured extraction without external AI', async () => {
  const response = {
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
  };

  await parseProfileCv({
    body: {
      cvText: [
        'Experience',
        'Operations Manager | Example Organization',
        'August 2022 – Present',
        '- Coordinated regional operations.',
      ].join('\n'),
    },
  }, response, (error) => { throw error; });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.cv.experience[0], {
    title: 'Operations Manager',
    company: 'Example Organization',
    dates: 'August 2022 – Present',
    location: '',
    bullets: ['Coordinated regional operations.'],
  });
});

test('AI matching reads a bounded, lean job set and preserves expiry status', async () => {
  const originalFind = Job.find;
  const job = {
    _id: 'matching-job',
    title: 'Financial Analyst',
    companyName: 'Example Finance',
    location: 'Worldwide remote',
    workplaceType: 'remote',
    isRemote: true,
    isWorldwideRemote: true,
    eligibilityScope: 'worldwide',
    source: 'aggregated',
    description: 'Perform financial analysis and reporting.',
    requirements: 'Financial analysis, Excel, and SQL.',
    createdAt: new Date(),
  };
  let filter;
  let sort;
  let limit;
  let usedLean = false;
  Job.find = (query) => {
    filter = query;
    return {
      sort(value) {
        sort = value;
        return this;
      },
      limit(value) {
        limit = value;
        return this;
      },
      async lean() {
        usedLean = true;
        return [job];
      },
    };
  };

  try {
    const response = {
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
    };
    await getAiMatches({
      user: {
        role: 'job_seeker',
        country: 'Kenya',
        skills: ['Financial analysis', 'Excel', 'SQL'],
        workPreferences: { targetRoles: ['Financial Analyst'], preferredLocations: [] },
        experience: [],
      },
      query: {},
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 200);
    assert.ok(filter.$and);
    assert.deepEqual(sort, { createdAt: -1, _id: -1 });
    assert.equal(limit, 200);
    assert.equal(usedLean, true);
    assert.equal(response.body[0].job._id, 'matching-job');
    assert.equal(response.body[0].job.isExpired, false);
  } finally {
    Job.find = originalFind;
  }
});
