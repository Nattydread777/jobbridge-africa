import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import Job from '../models/Job.js';
import JobDigestDelivery from '../models/JobDigestDelivery.js';
import User from '../models/userModel.js';
import {
  alertJobSeekersOfNewJobs,
  createUnsubscribeToken,
  getDigestSkipReason,
  isDigestDue,
  runScheduledJobDigests,
  selectPersonalizedDigestJobs,
} from '../services/jobDigestService.js';

const createJob = (job) => ({
  ...job,
  toObject() {
    return { ...this };
  },
});

test('digest cadence honors daily and weekly sends and allows retries before the next successful send', () => {
  const now = new Date('2026-03-01T12:00:00.000Z');
  const checkedAt = new Date('2026-03-01T11:00:00.000Z');
  const yesterday = new Date('2026-02-28T12:00:00.000Z');
  const lastWeek = new Date('2026-02-22T12:00:00.000Z');

  assert.equal(isDigestDue({ frequency: 'daily', lastDigestAt: checkedAt }, now), false);
  assert.equal(isDigestDue({ frequency: 'daily', lastDigestAt: yesterday }, now), true);
  assert.equal(isDigestDue({ frequency: 'weekly', lastDigestCheckAt: yesterday }, now), false);
  assert.equal(isDigestDue({ frequency: 'weekly', lastDigestAt: lastWeek }, now), true);
  assert.equal(isDigestDue({ frequency: 'daily', lastDigestCheckAt: checkedAt }, now), false);
  assert.equal(isDigestDue({ frequency: 'instant', lastDigestAt: checkedAt }, now), false);
  assert.equal(isDigestDue({ frequency: 'daily' }, now, true), true);
});

test('personalized digests select profile-matched eligible roles and reject weak or gated roles', () => {
  const user = {
    role: 'job_seeker',
    country: 'Kenya',
    languages: ['English'],
    skills: ['Financial Analysis', 'Excel', 'SQL'],
    skillGroups: { core: ['Financial Analysis'], tools: ['Excel'], technical: ['SQL'] },
    experience: [{
      position: 'Financial Analyst',
      startDate: '2020-01-01',
      endDate: 'Present',
      description: 'Financial analysis, forecasting, Excel reporting, and SQL analysis.',
    }],
    workPreferences: {
      targetRoles: ['Financial Analyst'],
      workModes: ['Remote'],
      preferredLocations: [],
    },
  };
  const jobs = [
    createJob({
      _id: 'matching-role',
      title: 'Financial Analyst',
      location: 'Worldwide remote',
      isRemote: true,
      isWorldwideRemote: true,
      workplaceType: 'remote',
      description: 'Perform financial analysis, forecasting, and reporting.',
      requirements: 'Financial Analysis, Excel, and SQL.',
      pubDate: new Date(),
      source: 'aggregated',
    }),
    createJob({
      _id: 'weak-role',
      title: 'Operations Coordinator',
      location: 'Worldwide remote',
      isRemote: true,
      isWorldwideRemote: true,
      workplaceType: 'remote',
      description: 'Coordinate schedules and communications.',
      requirements: 'Strong organization skills.',
      pubDate: new Date(),
      source: 'aggregated',
    }),
    createJob({
      _id: 'restricted-role',
      title: 'Financial Analyst',
      location: 'Remote - Germany only',
      isRemote: true,
      workplaceType: 'remote',
      description: 'Perform financial analysis.',
      requirements: 'Financial Analysis.',
      pubDate: new Date(),
    }),
    createJob({
      _id: 'language-gated-role',
      title: 'Financial Analyst',
      location: 'Worldwide remote',
      isRemote: true,
      isWorldwideRemote: true,
      workplaceType: 'remote',
      description: 'Fluent French required.',
      requirements: 'Financial Analysis.',
      pubDate: new Date(),
    }),
  ];

  const selected = selectPersonalizedDigestJobs(user, jobs);
  assert.deepEqual(selected.map(({ job }) => job._id), ['matching-role']);
  assert.ok(selected[0].score >= 0.6);
});

test('digest selection includes strong saved-role matches and prioritizes coverage across target roles', () => {
  const targetRoles = [
    'Accounting',
    'Project Manager',
    'Technical PM',
    'Office Administration',
    'Data analytics',
    'Business Analytics',
    'Customer Service Support',
  ];
  const user = {
    role: 'job_seeker',
    workPreferences: { targetRoles },
  };
  const jobs = [
    ['accountant', 'Accountant'],
    ['project-management', 'Project Management Officer'],
    ['technical-pm', 'Technical Project Manager'],
    ['admin-officer', 'Admin Officer'],
    ['data-analyst', 'Data Analyst'],
    ['business-analyst', 'Business Analyst'],
    ['customer-service', 'Customer Service Officer'],
  ].map(([id, title]) => createJob({
    _id: id,
    title,
    location: 'Worldwide remote',
    isRemote: true,
    isWorldwideRemote: true,
    workplaceType: 'remote',
    pubDate: new Date(),
    source: 'aggregated',
  }));

  const selected = selectPersonalizedDigestJobs(user, jobs);
  assert.equal(selected.length, targetRoles.length);
  assert.deepEqual(
    new Set(selected.map(({ job }) => job._id)),
    new Set(jobs.map(({ _id }) => _id)),
  );
  assert.ok(selected.every(({ score, fit_context: fitContext }) => (
    score < 0.6 && fitContext.target_role.score >= 0.6
  )));
});

test('unsubscribe tokens are signed for one user and alert purpose', () => {
  const previousSecret = process.env.JOB_ALERT_UNSUBSCRIBE_SECRET;
  process.env.JOB_ALERT_UNSUBSCRIBE_SECRET = 'test-alert-secret';
  try {
    const token = createUnsubscribeToken({
      _id: 'candidate-123',
      jobAlertPreferences: { unsubscribeVersion: 'version-1' },
    });
    const payload = jwt.verify(token, 'test-alert-secret');
    assert.equal(payload.sub, 'candidate-123');
    assert.equal(payload.purpose, 'job-alert-unsubscribe');
    assert.equal(payload.version, 'version-1');
  } finally {
    if (previousSecret === undefined) delete process.env.JOB_ALERT_UNSUBSCRIBE_SECRET;
    else process.env.JOB_ALERT_UNSUBSCRIBE_SECRET = previousSecret;
  }
});

test('new-job alert dispatch selects only verified opted-in job seekers', async () => {
  const previousFind = User.find;
  let filter;
  User.find = (query) => {
    filter = query;
    return { select: async () => [] };
  };
  try {
    const result = await alertJobSeekersOfNewJobs(['new-job']);
    assert.deepEqual(result, { checked: 0, sent: 0, failed: 0 });
    assert.deepEqual(filter, {
      role: 'job_seeker',
      emailVerified: true,
      'jobAlertPreferences.enabled': true,
    });
  } finally {
    User.find = previousFind;
  }
});

test('scheduled digest diagnostics report unverified-email skips', async () => {
  const previousFind = User.find;
  const previousFindById = User.findById;
  const previousConsoleInfo = console.info;
  const messages = [];
  const unverifiedUser = {
    _id: 'unverified-candidate',
    role: 'job_seeker',
    emailVerified: false,
    jobAlertPreferences: { enabled: true },
  };
  User.find = () => ({
    select() {
      return this;
    },
    sort: async () => [{ _id: unverifiedUser._id }],
  });
  User.findById = () => ({ select: async () => unverifiedUser });
  console.info = (...args) => messages.push(args);

  try {
    assert.equal(getDigestSkipReason(unverifiedUser), 'email-unverified');
    const result = await runScheduledJobDigests();
    assert.deepEqual(result, {
      checked: 1,
      sent: 0,
      failed: 0,
      skipped: { 'email-unverified': 1 },
    });
    assert.equal(messages.some(([message, details]) => (
      message === 'Scheduled job digest run completed'
      && details.skipped['email-unverified'] === 1
    )), true);
  } finally {
    User.find = previousFind;
    User.findById = previousFindById;
    console.info = previousConsoleInfo;
  }
});

test('due failed delivery retries cadence and sends matched jobs to the registered email', async () => {
  const previousMethods = {
    userFindById: User.findById,
    userFind: User.find,
    userFindOneAndUpdate: User.findOneAndUpdate,
    userUpdateOne: User.updateOne,
    userExists: User.exists,
    jobFind: Job.find,
    deliveryFind: JobDigestDelivery.find,
    deliveryExists: JobDigestDelivery.exists,
    deliveryBulkWrite: JobDigestDelivery.bulkWrite,
    deliveryUpdateMany: JobDigestDelivery.updateMany,
  };
  const environmentKeys = [
    'JOB_ALERT_UNSUBSCRIBE_SECRET',
    'FRONTEND_URL',
    'BACKEND_URL',
    'RESEND_API_KEY',
    'RESEND_FROM',
  ];
  const previousEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  const previousFetch = globalThis.fetch;
  const now = new Date();
  const user = {
    _id: 'candidate-123',
    email: 'registered@example.com',
    name: 'Candidate',
    role: 'job_seeker',
    emailVerified: true,
    country: 'Kenya',
    languages: ['English'],
    skills: ['Financial Analysis', 'Excel', 'SQL'],
    skillGroups: { core: ['Financial Analysis'], tools: ['Excel'], technical: ['SQL'] },
    experience: [{
      position: 'Financial Analyst',
      startDate: '2020-01-01',
      endDate: 'Present',
      description: 'Financial analysis, forecasting, Excel reporting, and SQL analysis.',
    }],
    workPreferences: {
      targetRoles: ['Financial Analyst'],
      workModes: ['Remote'],
      preferredLocations: [],
    },
    jobAlertPreferences: {
      enabled: true,
      frequency: 'daily',
      unsubscribeVersion: 'active-version',
      lastDigestCheckAt: now,
    },
  };
  const matchingJob = createJob({
    _id: 'matching-role',
    title: 'Financial Analyst',
    location: 'Worldwide remote',
    isRemote: true,
    isWorldwideRemote: true,
    workplaceType: 'remote',
    description: 'Perform financial analysis, forecasting, and reporting.',
    requirements: 'Financial Analysis, Excel, and SQL.',
    pubDate: now,
    source: 'aggregated',
  });
  const sentMessages = [];
  let queriedJobIds;
  let existingDeliveries = [];

  process.env.JOB_ALERT_UNSUBSCRIBE_SECRET = 'test-alert-secret';
  process.env.FRONTEND_URL = 'https://jobbridgeafrica.com';
  process.env.BACKEND_URL = 'https://api.jobbridgeafrica.com';
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.RESEND_FROM = 'verified@example.com';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    sentMessages.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ id: 'digest-email' }) };
  };
  const userQuery = { select: async () => user };
  User.find = () => ({ select: async () => [{ _id: user._id }] });
  User.findById = () => userQuery;
  User.findOneAndUpdate = () => ({ select: async () => user });
  User.updateOne = async () => ({ modifiedCount: 1 });
  User.exists = async () => true;
  Job.find = (query) => {
    queriedJobIds = query.$and.find((filter) => filter._id)?._id?.$in;
    return {
      sort() { return this; },
      limit: async () => [matchingJob],
    };
  };
  JobDigestDelivery.find = () => ({ select: async () => existingDeliveries });
  JobDigestDelivery.exists = async () => true;
  JobDigestDelivery.bulkWrite = async () => ({});
  JobDigestDelivery.updateMany = async () => ({ modifiedCount: 1 });

  try {
    const result = await alertJobSeekersOfNewJobs(['matching-role']);
    assert.deepEqual(result, { checked: 1, sent: 1, failed: 0 });
    assert.deepEqual(queriedJobIds, ['matching-role']);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].to, user.email);
    assert.equal(sentMessages[0].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');

    existingDeliveries = [{
      jobId: 'matching-role',
      status: 'sent',
      updatedAt: new Date(),
      nextAttemptAt: null,
    }];
    const duplicateResult = await alertJobSeekersOfNewJobs(['matching-role']);
    assert.deepEqual(duplicateResult, { checked: 1, sent: 0, failed: 0 });
    assert.equal(sentMessages.length, 1);
  } finally {
    User.findById = previousMethods.userFindById;
    User.find = previousMethods.userFind;
    User.findOneAndUpdate = previousMethods.userFindOneAndUpdate;
    User.updateOne = previousMethods.userUpdateOne;
    User.exists = previousMethods.userExists;
    Job.find = previousMethods.jobFind;
    JobDigestDelivery.find = previousMethods.deliveryFind;
    JobDigestDelivery.exists = previousMethods.deliveryExists;
    JobDigestDelivery.bulkWrite = previousMethods.deliveryBulkWrite;
    JobDigestDelivery.updateMany = previousMethods.deliveryUpdateMany;
    environmentKeys.forEach((key) => {
      if (previousEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnvironment[key];
    });
    globalThis.fetch = previousFetch;
  }
});
