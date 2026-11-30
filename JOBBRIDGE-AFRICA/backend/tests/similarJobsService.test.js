import assert from 'node:assert/strict';
import test from 'node:test';
import { sendSimilarJobsAfterApplication } from '../services/similarJobsService.js';

test('similar-job email respects an explicit job-alert opt-out', async () => {
  const result = await sendSimilarJobsAfterApplication({
    applicant: {
      role: 'job_seeker',
      emailVerified: true,
      jobAlertPreferences: { enabled: false },
    },
    appliedJobId: 'applied-job',
  });

  assert.deepEqual(result, { sent: false, reason: 'alerts-disabled' });
});

test('similar-job email reports an unverified applicant as an explicit skip reason', async () => {
  const result = await sendSimilarJobsAfterApplication({
    applicant: {
      role: 'job_seeker',
      emailVerified: false,
      jobAlertPreferences: { enabled: true },
    },
    appliedJobId: 'applied-job',
  });

  assert.deepEqual(result, { sent: false, reason: 'email-unverified' });
});
