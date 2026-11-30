import assert from 'node:assert/strict';
import test from 'node:test';
import axios from 'axios';
import mongoose from 'mongoose';
import { Readable, Writable } from 'node:stream';
import Application from '../models/Application.js';
import CvUsage from '../models/CvUsage.js';
import ExternalApplication from '../models/ExternalApplication.js';
import JobAlert from '../models/JobAlert.js';
import JobDigestDelivery from '../models/JobDigestDelivery.js';
import JobOutboundClick from '../models/JobOutboundClick.js';
import JobReport from '../models/JobReport.js';
import TailoredCv from '../models/TailoredCv.js';
import User from '../models/userModel.js';
import {
  deleteMyAccount,
  getResume,
  registerUser,
  resendVerificationEmail,
  updateUserProfile,
} from '../controllers/authController.js';

test('professional bio schema accepts 1,500 characters and rejects longer values', async () => {
  const accepted = new User({
    name: 'Candidate',
    email: 'candidate@example.com',
    password: 'secure-password',
    bio: 'A'.repeat(1500),
  });
  await accepted.validate();

  const rejected = new User({
    name: 'Candidate',
    email: 'candidate@example.com',
    password: 'secure-password',
    bio: 'A'.repeat(1501),
  });
  await assert.rejects(rejected.validate(), /bio/);
});

test('getResume streams the original document with a safe download filename and MIME type', async () => {
  const originalFindById = User.findById;
  const originalAxiosGet = axios.get;
  const document = Buffer.from('%PDF-1.7 original bytes');
  const headers = {};
  const chunks = [];
  User.findById = () => ({
    select: async () => ({
      resumeUrl: 'https://res.cloudinary.com/example/raw/upload/candidate.pdf',
      resumeFileName: 'candidate.pdf',
      resumeMimeType: 'application/pdf',
    }),
  });
  axios.get = async (url, options) => {
    assert.match(url, /^https:\/\/res\.cloudinary\.com\//);
    assert.equal(options.responseType, 'stream');
    return {
      data: Readable.from([document]),
      headers: { 'content-length': String(document.length) },
    };
  };
  const response = new Writable({
    write(chunk, encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  });
  response.setHeader = (name, value) => { headers[name.toLowerCase()] = value; };

  try {
    await getResume(
      { user: { _id: new mongoose.Types.ObjectId() }, query: { download: '1' } },
      response,
      (error) => { throw error; },
    );

    assert.deepEqual(Buffer.concat(chunks), document);
    assert.equal(headers['content-type'], 'application/pdf');
    assert.match(headers['content-disposition'], /^attachment; filename="candidate\.pdf"/);
    assert.match(headers['content-disposition'], /filename\*=UTF-8''candidate\.pdf$/);
  } finally {
    User.findById = originalFindById;
    axios.get = originalAxiosGet;
  }
});

test('registerUser accepts required account fields without optional profile data', async () => {
  const originalFindOne = User.findOne;
  const originalCreate = User.create;
  const originalConsoleError = console.error;
  const environmentKeys = [
    'RESEND_API_KEY',
    'RESEND_FROM',
    'SMTP_FROM',
    'EMAIL_FROM',
    'EMAIL_USER',
    'EMAIL_PASS',
  ];
  const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  let createdUser;
  User.findOne = async () => null;
  User.create = async (document) => {
    createdUser = document;
    return { name: document.name, email: document.email };
  };
  environmentKeys.forEach((key) => { process.env[key] = ''; });
  console.error = () => {};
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

  try {
    await registerUser({
      body: {
        name: 'Candidate',
        email: 'candidate@example.com',
        password: 'secure-password',
        role: 'job_seeker',
        termsAccepted: true,
        privacyAccepted: true,
      },
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 503);
    assert.match(response.body.message, /account was created/i);
    assert.equal(createdUser.name, 'Candidate');
    assert.equal(createdUser.email, 'candidate@example.com');
    assert.deepEqual(createdUser.experience, []);
    assert.deepEqual(createdUser.education, []);
  } finally {
    User.findOne = originalFindOne;
    User.create = originalCreate;
    console.error = originalConsoleError;
    environmentKeys.forEach((key) => {
      if (originalEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnvironment[key];
    });
  }
});

test('registerUser reports account creation when verification delivery times out', async () => {
  const originalFindOne = User.findOne;
  const originalCreate = User.create;
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const environmentKeys = [
    'RESEND_API_KEY',
    'RESEND_FROM',
    'EMAIL_DELIVERY_TIMEOUT_MS',
    'FRONTEND_URL',
  ];
  const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  const loggedErrors = [];
  User.findOne = async () => null;
  User.create = async (document) => ({
    _id: 'created-user',
    name: document.name,
    email: document.email,
  });
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.RESEND_FROM = 'verified@example.com';
  process.env.EMAIL_DELIVERY_TIMEOUT_MS = '10';
  process.env.FRONTEND_URL = 'https://jobbridgeafrica.com';
  console.error = (...args) => loggedErrors.push(args);
  globalThis.fetch = async (_url, { signal }) => new Promise((_, reject) => {
    const rejectOnAbort = () => reject(signal.reason);
    if (signal.aborted) rejectOnAbort();
    else signal.addEventListener('abort', rejectOnAbort, { once: true });
  });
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

  try {
    await registerUser({
      body: {
        name: 'Candidate',
        email: 'candidate@example.com',
        password: 'secure-password',
        role: 'job_seeker',
        termsAccepted: true,
        privacyAccepted: true,
      },
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, 503);
    assert.equal(response.body.accountCreated, true);
    assert.equal(response.body.verificationEmailSent, false);
    assert.match(response.body.message, /account was created/i);
    assert.equal(
      loggedErrors.some(([message, details]) => message === 'Email delivery failed' && details.provider === 'resend'),
      true,
    );
  } finally {
    User.findOne = originalFindOne;
    User.create = originalCreate;
    globalThis.fetch = originalFetch;
    console.error = originalConsoleError;
    environmentKeys.forEach((key) => {
      if (originalEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnvironment[key];
    });
  }
});

test('resendVerificationEmail replaces an expired signup link and confirms delivery', async () => {
  const originalFindOne = User.findOne;
  const originalFetch = globalThis.fetch;
  const environmentKeys = ['RESEND_API_KEY', 'RESEND_FROM', 'FRONTEND_URL'];
  const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  const user = {
    _id: 'created-user',
    name: 'Candidate',
    email: 'candidate@example.com',
    emailVerified: false,
    emailVerificationToken: 'expired-token-hash',
    emailVerificationExpires: new Date(Date.now() - 1000),
    async save() {
      return this;
    },
  };
  let sentMessage;
  User.findOne = () => ({ select: async () => user });
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.RESEND_FROM = 'verified@example.com';
  process.env.FRONTEND_URL = 'https://jobbridgeafrica.com';
  globalThis.fetch = async (_url, options) => {
    sentMessage = JSON.parse(options.body);
    return { ok: true, json: async () => ({ id: 'verification-email' }) };
  };
  const response = {
    body: null,
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    await resendVerificationEmail({ body: { email: ' Candidate@Example.com ' } }, response, (error) => {
      throw error;
    });

    assert.equal(response.body.status, 'sent');
    assert.notEqual(user.emailVerificationToken, 'expired-token-hash');
    assert.ok(user.emailVerificationExpires > new Date());
    assert.equal(sentMessage.to, user.email);
    assert.match(sentMessage.text, /https:\/\/jobbridgeafrica\.com\/verify-email\/[a-f0-9]{64}/);
  } finally {
    User.findOne = originalFindOne;
    globalThis.fetch = originalFetch;
    environmentKeys.forEach((key) => {
      if (originalEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnvironment[key];
    });
  }
});

test('updateUserProfile stores a normalized list of professional languages', async () => {
  const originalFindById = User.findById;
  const user = {
    _id: new mongoose.Types.ObjectId(),
    role: 'job_seeker',
    jobAlertPreferences: { enabled: false },
    async save() {
      return this;
    },
  };
  User.findById = async () => user;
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

  try {
    await updateUserProfile({
      user: { _id: user._id },
      body: { languages: [' French ', 'french', '', 'English'] },
    }, response, (error) => { throw error; });

    assert.equal(response.statusCode, null);
    assert.deepEqual(user.languages, ['French', 'English']);
    assert.deepEqual(response.body.languages, ['French', 'English']);
  } finally {
    User.findById = originalFindById;
  }
});

test('deleteMyAccount anonymizes submitted applications and removes private user data', async () => {
  const originalMethods = [];
  const calls = {};
  const currentUser = {
    _id: new mongoose.Types.ObjectId(),
    role: 'job_seeker',
    email: 'person@example.com',
  };
  const anonymizedApplicant = { _id: new mongoose.Types.ObjectId() };
  let userLookups = 0;
  const session = {
    withTransaction: async (operation) => operation(),
    endSession: async () => {},
  };
  const replacements = [
    [User, 'findById', () => {
      userLookups += 1;
      return userLookups === 1
        ? Promise.resolve(currentUser)
        : { session: async () => currentUser };
    }],
    [User, 'create', async (documents, options) => {
      calls.createTombstone = { documents, options };
      return [anonymizedApplicant];
    }],
    [User, 'deleteOne', async (filter, options) => {
      calls.deleteUser = { filter, options };
      return { deletedCount: 1 };
    }],
    [Application, 'find', () => ({ select: async () => [] })],
    [Application, 'updateMany', async (...args) => { calls.applications = args; }],
    [TailoredCv, 'deleteMany', async (...args) => { calls.tailoredCvs = args; }],
    [JobDigestDelivery, 'deleteMany', async (...args) => { calls.jobDigestDeliveries = args; }],
    [ExternalApplication, 'deleteMany', async (...args) => { calls.externalApplications = args; }],
    [JobOutboundClick, 'updateMany', async (...args) => { calls.outboundClicks = args; }],
    [JobAlert, 'deleteMany', async (...args) => { calls.jobAlerts = args; }],
    [JobReport, 'updateMany', async (...args) => { calls.jobReports = args; }],
    [CvUsage, 'deleteMany', async (...args) => { calls.cvUsage = args; }],
    [mongoose, 'startSession', async () => session],
  ];

  for (const [object, method, replacement] of replacements) {
    originalMethods.push([object, method, object[method]]);
    object[method] = replacement;
  }

  try {
    const res = {
      statusCode: null,
      body: null,
      clearedCookie: null,
      status(statusCode) {
        this.statusCode = statusCode;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
      clearCookie(name, options) {
        this.clearedCookie = { name, options };
      },
    };

    await deleteMyAccount({ user: currentUser }, res, (error) => {
      throw error;
    });

    assert.equal(res.statusCode, 200);
    assert.match(res.body.message, /anonymized form/);
    assert.equal(res.clearedCookie.name, 'jwt');
    assert.equal(calls.createTombstone.documents[0].accountDeletedAt instanceof Date, true);
    assert.deepEqual(calls.applications[0], { applicant: currentUser._id });
    assert.equal(calls.applications[1].$set.applicant, anonymizedApplicant._id);
    assert.equal(calls.applications[1].$set.coverLetter, '');
    assert.deepEqual(calls.externalApplications[0], { applicant: currentUser._id });
    assert.deepEqual(calls.jobDigestDeliveries[0], { userId: currentUser._id });
    assert.deepEqual(calls.jobAlerts[0], { email: currentUser.email });
    assert.deepEqual(calls.outboundClicks[1].$set, { userId: null });
    assert.deepEqual(calls.deleteUser.filter, { _id: currentUser._id });
    assert.equal(calls.deleteUser.options.session, session);
  } finally {
    for (const [object, method, original] of originalMethods) {
      object[method] = original;
    }
  }
});
