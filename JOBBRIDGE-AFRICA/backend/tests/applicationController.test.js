import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Application from '../models/Application.js';
import Job from '../models/Job.js';
import User from '../models/userModel.js';
import {
  submitApplication,
  updateMyApplicationTracker,
} from '../controllers/applicationController.js';

test('job seekers can save their own application stage and private notes', async () => {
  const originalFindOne = Application.findOne;
  const applicant = new mongoose.Types.ObjectId();
  const id = new mongoose.Types.ObjectId();
  const application = {
    _id: id,
    applicant,
    candidateStage: 'applied',
    candidateNotes: '',
    save: async function save() { this.saved = true; },
  };
  let filter;
  let selection;
  Application.findOne = (query) => {
    filter = query;
    return {
      select: async (fields) => {
        selection = fields;
        return application;
      },
    };
  };

  try {
    const res = {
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

    await updateMyApplicationTracker({
      params: { id: id.toString() },
      user: { _id: applicant },
      body: { candidateStage: 'interviewing', candidateNotes: 'Follow up Friday.' },
    }, res, (error) => {
      throw error;
    });

    assert.deepEqual(filter, { _id: id.toString(), applicant });
    assert.equal(selection, '+candidateStage +candidateNotes');
    assert.equal(application.saved, true);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.application.candidateStage, 'interviewing');
    assert.equal(res.body.application.candidateNotes, 'Follow up Friday.');
  } finally {
    Application.findOne = originalFindOne;
  }
});

test('successful applications email opted-in seekers similar eligible jobs with unsubscribe controls', async () => {
  const originals = {
    applicationFindOne: Application.findOne,
    applicationCreate: Application.create,
    applicationFind: Application.find,
    jobFindById: Job.findById,
    jobFind: Job.find,
    userFindById: User.findById,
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
  const applicantId = new mongoose.Types.ObjectId();
  const appliedJobId = new mongoose.Types.ObjectId();
  const recommendedJobId = new mongoose.Types.ObjectId();
  const employerId = new mongoose.Types.ObjectId();
  const applicant = {
    _id: applicantId,
    name: 'Candidate',
    email: 'candidate@example.com',
    role: 'job_seeker',
    emailVerified: true,
    resumeUrl: 'https://files.example/resume.pdf',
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
    },
  };
  const appliedJob = {
    _id: appliedJobId,
    title: 'Financial Analyst',
    companyName: 'Example Company',
    location: 'Nairobi, Kenya',
    source: 'employer',
    postedBy: employerId,
    expiryDate: null,
  };
  const recommendedJob = {
    _id: recommendedJobId,
    title: 'Financial Analyst',
    companyName: 'Another Company',
    location: 'Worldwide remote',
    isRemote: true,
    isWorldwideRemote: true,
    workplaceType: 'remote',
    description: 'Perform financial analysis, forecasting, and reporting.',
    requirements: 'Financial Analysis, Excel, and SQL.',
    pubDate: new Date(),
    source: 'aggregated',
    toObject() { return { ...this }; },
  };
  const application = {
    _id: new mongoose.Types.ObjectId(),
    job: appliedJobId,
    applicant: applicantId,
    populate: async function populate() { return this; },
  };
  const emails = [];
  process.env.JOB_ALERT_UNSUBSCRIBE_SECRET = 'test-alert-secret';
  process.env.FRONTEND_URL = 'https://jobbridgeafrica.com';
  process.env.BACKEND_URL = 'https://api.jobbridgeafrica.com';
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.RESEND_FROM = 'verified@example.com';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    emails.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ id: 'similar-jobs-email' }) };
  };

  Application.findOne = async () => null;
  Application.create = async () => application;
  Application.find = () => ({ select: async () => [{ job: appliedJobId }] });
  Job.findById = async () => appliedJob;
  Job.find = () => ({
    sort() { return this; },
    limit: async () => [recommendedJob],
  });
  User.findById = (id) => ({
    select: async () => (
      String(id) === String(applicantId) ? applicant : { name: 'Employer', email: '' }
    ),
  });

  try {
    const res = {
      statusCode: null,
      body: null,
      status(statusCode) { this.statusCode = statusCode; return this; },
      json(body) { this.body = body; return this; },
    };
    await submitApplication({
      body: { jobId: appliedJobId.toString() },
      user: { _id: applicantId },
    }, res, (error) => { throw error; });

    assert.equal(res.statusCode, 201);
    assert.equal(emails.length, 1);
    assert.equal(emails[0].to, applicant.email);
    assert.equal(emails[0].subject, 'Similar job matches for you');
    assert.match(emails[0].html, /Roles that fit your profile/);
    assert.match(emails[0].html, /View role &amp; apply/);
    assert.match(emails[0].html, /Unsubscribe from email alerts/);
    assert.match(emails[0].text, /Unsubscribe from these alerts:/);
    assert.match(emails[0].headers['List-Unsubscribe'], /api\/job-alerts\/unsubscribe/);
    assert.equal(emails[0].headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  } finally {
    Application.findOne = originals.applicationFindOne;
    Application.create = originals.applicationCreate;
    Application.find = originals.applicationFind;
    Job.findById = originals.jobFindById;
    Job.find = originals.jobFind;
    User.findById = originals.userFindById;
    environmentKeys.forEach((key) => {
      if (previousEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnvironment[key];
    });
    globalThis.fetch = previousFetch;
  }
});
