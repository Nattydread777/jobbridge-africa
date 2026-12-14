import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateExternalJobQuality } from '../utils/externalJobQuality.js';

const safeListing = {
  title: 'Customer Support Specialist',
  description: 'Support customers, resolve questions, and document common product feedback for the team.',
  applicationLink: 'https://careers.example.com/jobs/123',
};

test('external listing quality flags thin descriptions without treating them as proof of fraud', () => {
  const result = evaluateExternalJobQuality({
    ...safeListing,
    description: 'Apply online.',
  });

  assert.equal(result.verificationStatus, 'unverified');
  assert.deepEqual(result.qualityFlags, ['thin_description']);
});

test('external listings requiring applicant fees or using URL shorteners are low trust', () => {
  const feeListing = evaluateExternalJobQuality({
    ...safeListing,
    description: 'Applicants must pay an application fee before they can submit the form.',
  });
  const shortenedUrl = evaluateExternalJobQuality({
    ...safeListing,
    applicationLink: 'https://bit.ly/apply-now',
  });
  const credentialedUrl = evaluateExternalJobQuality({
    ...safeListing,
    applicationLink: 'https://recruiter:secret@careers.example.com/jobs/123',
  });

  assert.equal(feeListing.verificationStatus, 'low_trust');
  assert.ok(feeListing.qualityFlags.includes('applicant_fee_required'));
  assert.equal(shortenedUrl.verificationStatus, 'low_trust');
  assert.ok(shortenedUrl.qualityFlags.includes('shortened_application_url'));
  assert.equal(credentialedUrl.verificationStatus, 'low_trust');
  assert.ok(credentialedUrl.qualityFlags.includes('embedded_url_credentials'));
});

test('a disclosed absence of application fees does not flag a listing as low trust', () => {
  const result = evaluateExternalJobQuality({
    ...safeListing,
    description: 'There is no application fee. Submit a CV and cover letter through our official careers page.',
  });

  assert.equal(result.verificationStatus, 'unverified');
  assert.equal(result.qualityFlags.includes('applicant_fee_required'), false);
});
