import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeWebhookJobPayload } from '../controllers/employerWebhookController.js';
import Job from '../models/Job.js';
import JobIngestionSuppression from '../models/JobIngestionSuppression.js';
import JobIngestionCounter from '../models/JobIngestionCounter.js';
import {
  extractSchemaJobPostings,
  getCareerPageFallbackUrls,
  ingestNigerianAtsBoards,
  NIGERIAN_ATS_BOARDS,
  isAllowedCrawlerHost,
  isCareerJobUrl,
  normalizePublicAtsJob,
  normalizeSchemaJobPosting,
  parseCrawlerTargets,
  runCareerCrawls,
} from '../services/careerScraperService.js';
import {
  isWorldwideOnly,
  normalizeRemoteJob,
} from '../services/remoteApiIngestor.js';
import { normalizeJob } from '../services/jobIngestor.js';
import { isEligibleJobForUser, isNigerianLocation } from '../utils/jobSignals.js';
import {
  deduplicateLocalListings,
  getMyJobMagNextPage,
  MYJOBMAG_TARGETS,
  NIGERIAN_JOB_FEEDS,
  normalizeNigerianFeedListing,
  normalizeMyJobMagListing,
  parseNigerianJobFeed,
  parseMyJobMagListings,
  upsertLocalJobListings,
} from '../services/localAggregatorScraper.js';
import {
  buildHubstaffSearchPageUrl,
  extractHubstaffResultsHtml,
  normalizeHubstaffTalentListing,
  parseHubstaffTalentListings,
} from '../services/hubstaffTalentScraper.js';
import { cleanHtmlDescription, cleanHtmlSnippet } from '../utils/sanitizer.js';
import { getUpsertedJobId } from '../utils/getUpsertedJobId.js';
import { isSamePostingDay } from '../utils/jobLifecycle.js';

const employer = {
  _id: '64c000000000000000000001',
  companyName: 'Example Company',
  email: 'jobs@example.com',
};

test('new-job alert dispatch receives only IDs created by upserts', () => {
  const insertedId = 'new-job-id';
  assert.equal(getUpsertedJobId({ upsertedId: insertedId }), insertedId);
  assert.equal(getUpsertedJobId({ upsertedCount: 0, modifiedCount: 1 }), null);
});

test('normalizes Greenhouse-style webhook payloads and links them to the employer', () => {
  const job = normalizeWebhookJobPayload({
    id: 456,
    title: 'Senior Engineer',
    content: '<p>Build reliable systems.</p><script>ignore this</script>',
    location: { name: 'Remote - Africa' },
    departments: [{ name: 'Engineering' }],
    employment_type: 'Full-time',
    salary: { currency: 'USD', value: { minValue: 90000, maxValue: 110000 } },
    absolute_url: 'https://jobs.example.com/jobs/456',
    datePosted: 1781200000,
    integration: 'greenhouse',
  }, employer);

  assert.equal(job.title, 'Senior Engineer');
  assert.equal(job.description, 'Build reliable systems.');
  assert.equal(job.workplaceType, 'remote');
  assert.equal(job.isWorldwideRemote, false);
  assert.equal(job.eligibilityScope, 'africa_friendly');
  assert.equal(job.salaryCurrency, 'USD');
  assert.equal(job.department, 'Engineering');
  assert.equal(job.sourceProvider, 'greenhouse');
  assert.equal(job.source, 'employer');
  assert.equal(job.isDirectPosting, true);
  assert.equal(job.postedBy, employer._id);
  assert.equal(job.company, employer._id);
  assert.equal(job.applicationLink, 'https://jobs.example.com/jobs/456');
  assert.equal(job.pubDate.toISOString(), new Date(1781200000000).toISOString());
  assert.equal(job.expiryDate, null);
});

test('allows jobs without an application deadline', () => {
  const job = new Job({
    title: 'No-deadline role',
    companyName: 'Example Company',
    location: 'Remote',
    description: 'Apply while the role is available.',
  });

  assert.equal(job.expiryDate, null);
  assert.equal(job.validateSync(), undefined);
});

test('normalizes Lever categories and rejects unsafe application URLs', () => {
  const job = normalizeWebhookJobPayload({
    id: 'lever-1',
    text: 'Product Engineer',
    descriptionPlain: 'Build product features',
    categories: { team: 'Product', location: 'London', commitment: 'Part-time' },
    hostedUrl: 'https://jobs.lever.co/example/lever-1',
  }, employer);

  assert.equal(job.department, 'Product');
  assert.equal(job.location, 'London');
  assert.equal(job.jobType, 'Part-Time');
  assert.throws(() => normalizeWebhookJobPayload({
    title: 'Unsafe',
    description: 'Job description',
    location: 'Remote',
    applicationLink: 'javascript:alert(1)',
  }, employer), /HTTP or HTTPS/);
});

test('normalizes nested Workday job-posting payloads', () => {
  const job = normalizeWebhookJobPayload({
    jobRequisitionId: 'WD-42',
    jobPostingInfo: {
      title: 'Operations Associate',
      jobDescription: '<p>Support operations.</p>',
      workplaceType: 'Hybrid',
      timeType: 'Part-time',
      startDate: '2026-05-01',
      endDate: '2026-12-31',
    },
    locations: [{ descriptor: 'Lagos, Nigeria' }],
    jobFamily: 'Operations',
    externalUrl: 'https://careers.example.com/jobs/WD-42',
    integration: 'workday',
  }, employer);

  assert.equal(job.title, 'Operations Associate');
  assert.equal(job.description, 'Support operations.');
  assert.equal(job.location, 'Lagos, Nigeria');
  assert.equal(job.workplaceType, 'hybrid');
  assert.equal(job.jobType, 'Part-Time');
  assert.equal(job.department, 'Operations');
  assert.equal(job.sourceProvider, 'workday');
  assert.equal(job.expiryDate.toISOString(), '2026-12-31T00:00:00.000Z');
});

test('extracts JobPosting JSON-LD from arrays and graphs, then normalizes it for the Job model', () => {
  const postings = extractSchemaJobPostings(`
    <html><head><script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[
        {"@type":"Organization","name":"Example Company"},
        {"@type":["JobPosting","Thing"],"title":"Remote Designer",
         "description":"<p>Design accessible products.</p>",
         "datePosted":"2026-08-01","validThrough":"2026-12-01",
         "employmentType":["FULL_TIME","CONTRACT"],"jobLocationType":"TELECOMMUTE",
         "jobLocation":[{"address":{"addressLocality":"Lagos","addressCountry":"NG"}}],
         "hiringOrganization":{"name":"Example Company"},
         "baseSalary":{"currency":"USD","value":{"minValue":90000,"maxValue":110000}},
         "url":"https://careers.example.com/jobs/remote-designer"}
      ]}
    </script></head><body></body></html>
  `, 'https://careers.example.com/jobs/remote-designer');

  assert.equal(postings.length, 1);
  assert.equal(postings[0].title, 'Remote Designer');
  assert.equal(postings[0].description, 'Design accessible products.');
  assert.equal(postings[0].employmentType, 'FULL_TIME, CONTRACT');
  assert.match(postings[0].salary, /USD/);
  assert.match(postings[0].salary, /110000/);
  assert.match(postings[0].location, /Lagos/);
  assert.match(postings[0].location, /NG/);
  assert.equal(postings[0].workplaceType, 'remote');
  assert.equal(postings[0].validThrough.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(postings[0].applicationUrl, 'https://careers.example.com/jobs/remote-designer');

  const crawledAt = new Date('2026-10-12T00:00:00.000Z');
  const normalized = normalizeSchemaJobPosting(
    postings[0],
    'https://careers.example.com',
    crawledAt,
  );
  const normalizedAgain = normalizeSchemaJobPosting(
    postings[0],
    'https://careers.example.com',
    new Date('2026-10-13T00:00:00.000Z'),
  );
  const secondOpening = normalizeSchemaJobPosting(
    {
      ...postings[0],
      applicationUrl: 'https://careers.example.com/jobs/remote-designer-second-opening',
    },
    'https://careers.example.com',
    crawledAt,
  );
  assert.equal(normalized.sourceKey, normalizedAgain.sourceKey);
  assert.notEqual(normalized.sourceKey, secondOpening.sourceKey);
  assert.equal(normalized.companyName, 'Example Company');
  assert.equal(normalized.sourceProvider, 'career-crawler:careers.example.com');
  assert.equal(normalized.source, 'aggregated');
  assert.equal(normalized.isDirectPosting, false);
  assert.equal(normalized.jobType, 'Remote');
  assert.equal(normalized.salaryCurrency, 'USD');
  assert.equal(normalized.eligibilityScope, 'africa_friendly');
  assert.equal(normalized.isWorldwideRemote, false);
  assert.equal(normalized.salaryRange, postings[0].salary);
  assert.equal(normalized.expiryDate.toISOString(), '2026-12-01T00:00:00.000Z');
  const modelJob = new Job(normalized);
  assert.equal(modelJob.validateSync(), undefined);
  assert.equal(modelJob.source, 'aggregated');
  assert.equal(modelJob.department, '');

  const withoutDeadline = normalizeSchemaJobPosting(
    { ...postings[0], validThrough: null },
    'https://careers.example.com',
    crawledAt,
  );
  assert.equal(withoutDeadline.expiryDate, null);
  assert.equal(new Job(withoutDeadline).validateSync(), undefined);
});

test('discovers configured domains without requiring sitemap URLs', () => {
  assert.deepEqual(parseCrawlerTargets('careers.example.com, https://jobs.example.org/'), [
    { url: 'https://careers.example.com' },
    { url: 'https://jobs.example.org' },
  ]);
  assert.deepEqual(parseCrawlerTargets(
    '[{"url":"https://example.com","companyName":"Example"},{"domain":"example.com"}]',
  ), [{ url: 'https://example.com', companyName: 'Example' }]);
  assert.deepEqual(parseCrawlerTargets('https://job-boards.greenhouse.io/acme'), [
    { url: 'https://job-boards.greenhouse.io/acme' },
  ]);
  assert.deepEqual(parseCrawlerTargets(
    '[{"domain":"https://job-boards.greenhouse.io","companySlug":"acme","companyName":"Acme"}]',
  ), [{ url: 'https://job-boards.greenhouse.io/acme', companyName: 'Acme' }]);
  assert.deepEqual(parseCrawlerTargets('https://job-boards.greenhouse.io'), [
    { url: 'https://job-boards.greenhouse.io/paystack' },
  ]);
  assert.deepEqual(parseCrawlerTargets('job-boards.greenhouse.io/'), [
    { url: 'https://job-boards.greenhouse.io/paystack' },
  ]);
  assert.deepEqual(parseCrawlerTargets('https://job-boards.greenhouse.io/paystack/'), [
    { url: 'https://job-boards.greenhouse.io/paystack' },
  ]);
  assert.deepEqual(parseCrawlerTargets('https://apply.workable.com/paystack/'), [
    { url: 'https://apply.workable.com/paystack' },
  ]);
  assert.deepEqual(parseCrawlerTargets('https://acme.bamboohr.com/careers/'), [
    { url: 'https://acme.bamboohr.com/careers' },
  ]);
  assert.deepEqual(parseCrawlerTargets(
    '[{"domain":"https://apply.workable.com","companyHandle":"acme"},{"url":"https://acme.bamboohr.com/jobs/"}]',
  ), [
    { url: 'https://apply.workable.com/acme' },
    { url: 'https://acme.bamboohr.com/jobs' },
  ]);
  assert.throws(() => parseCrawlerTargets('http://example.com'), /HTTPS/);
  assert.throws(() => parseCrawlerTargets('https://127.0.0.1'), /public DNS hostname/);
  assert.equal(isCareerJobUrl('https://example.com/careers'), true);
  assert.equal(isCareerJobUrl('https://example.com/jobs/remote-designer'), true);
  assert.equal(isCareerJobUrl('https://example.com/company/about'), false);
});

test('allows target domains and ATS redirect hosts without opening redirects generally', () => {
  assert.equal(isAllowedCrawlerHost('www.whytecleon.com', 'whytecleon.com'), true);
  assert.equal(isAllowedCrawlerHost('boards.greenhouse.io', 'whytecleon.com'), true);
  assert.equal(isAllowedCrawlerHost('jobs.lever.co', 'workforcegroup.com'), true);
  assert.equal(isAllowedCrawlerHost('careers.myworkdayjobs.com', 'workforcegroup.com'), true);
  assert.equal(isAllowedCrawlerHost('untrusted.example', 'whytecleon.com'), false);
});

test('source allowlist prevents disabled ATS and configured-domain fetches', async () => {
  const previousAllowlist = process.env.JOB_EXTERNAL_SOURCE_ALLOWLIST;
  process.env.JOB_EXTERNAL_SOURCE_ALLOWLIST = 'none';
  try {
    assert.deepEqual(await ingestNigerianAtsBoards(), {
      fetched: 0,
      upserted: 0,
      unique: 0,
    });
    const results = await runCareerCrawls('https://example.com');
    assert.deepEqual(results, [{
      source: 'nigerian-public-ats',
      fetched: 0,
      upserted: 0,
      unique: 0,
    }]);
  } finally {
    if (previousAllowlist === undefined) delete process.env.JOB_EXTERNAL_SOURCE_ALLOWLIST;
    else process.env.JOB_EXTERNAL_SOURCE_ALLOWLIST = previousAllowlist;
  }
});

test('provides direct career-page URLs when a domain sitemap is missing', () => {
  assert.deepEqual(getCareerPageFallbackUrls('https://whytecleon.com'), [
    'https://whytecleon.com/careers/',
    'https://whytecleon.com/jobs/',
  ]);
  assert.deepEqual(getCareerPageFallbackUrls('https://workforcegroup.com/careers/openings'), [
    'https://workforcegroup.com/careers/openings',
    'https://workforcegroup.com/careers/',
    'https://workforcegroup.com/jobs/',
  ]);
});

test('recognizes explicit worldwide location scopes without treating bare remote as unrestricted', () => {
  for (const location of [
    'Worldwide',
    'Worldwide only',
    'Anywhere',
    'Global',
    'Remote - Worldwide',
  ]) {
    assert.equal(isWorldwideOnly(location), true, `${location} should be accepted`);
  }

  for (const location of [
    'US-only',
    'United States',
    'Remote - UK only',
    'Europe only',
    'Canada',
    'Australia',
    'Remote - Worldwide except Nigeria',
    'EMEA',
    '',
    'Remote',
    'Remote only',
    'Fully remote',
  ]) {
    assert.equal(isWorldwideOnly(location), false, `${location} should be rejected`);
  }
});

test('Himalayas ingestion rejects closed or unspecified geography and retains eligible remote roles', () => {
  const base = {
    companyName: 'Example Company',
    title: 'Specialist',
    description: 'Deliver reliable services.',
    applicationLink: 'https://company.example/apply',
  };
  for (const locationRestriction of [
    'Remote - United States only',
    'Remote - Europe only',
    'Remote - Canada',
    'Remote',
  ]) {
    assert.equal(normalizeJob({ ...base, locationRestriction }), null);
  }

  const worldwide = normalizeJob({ ...base, locationRestriction: 'Worldwide remote' });
  const africaRemote = normalizeJob({ ...base, locationRestriction: 'Remote - Africa' });
  const emeaRemote = normalizeJob({ ...base, locationRestriction: 'Remote - EMEA' });
  const secondOpening = normalizeJob({
    ...base,
    applicationLink: 'https://company.example/apply/second',
    locationRestriction: 'Worldwide remote',
  });
  const languageGated = normalizeJob({
    ...base,
    locationRestriction: 'Worldwide remote',
    requirements: 'Fluent French required.',
  });

  assert.equal(worldwide.eligibilityScope, 'worldwide');
  assert.equal(africaRemote.eligibilityScope, 'africa_friendly');
  assert.equal(emeaRemote.eligibilityScope, 'africa_friendly');
  assert.notEqual(worldwide.sourceKey, secondOpening.sourceKey);
  assert.equal(worldwide.isActive, true);
  assert.equal(isEligibleJobForUser(languageGated), false);
  assert.equal(isEligibleJobForUser(languageGated, ['French']), true);
});

test('normalizes remote API jobs with provider attribution and validates the Job model', () => {
  const applyUrl = 'https://company.example/apply/role-42';
  const listingUrl = 'https://himalayas.app/jobs/role-42';
  const normalized = normalizeRemoteJob('Himalayas', {
    id: 'role-42',
    company_name: 'Example Company',
    company_slug: 'example-company',
    title: 'Senior React Engineer',
    description: 'Build accessible products for a global team.',
    locationRestrictions: 'Worldwide',
    url: listingUrl,
    applicationLink: applyUrl,
    publication_date: new Date().toISOString(),
    categories: ['Engineering'],
  });

  assert.ok(normalized);
  assert.equal(normalized.source, 'aggregated');
  assert.equal(normalized.sourceProvider, 'himalayas');
  assert.equal(normalized.sourceName, 'Himalayas');
  assert.equal(normalized.sourceUrl, listingUrl);

  const noIdRole = (url) => normalizeRemoteJob('Himalayas', {
    company_name: 'Example Company',
    title: 'Specialist',
    description: 'Deliver reliable services.',
    locationRestrictions: 'Worldwide',
    url,
    applicationLink: applyUrl,
  });
  assert.notEqual(
    noIdRole('https://himalayas.app/jobs/specialist-1').sourceKey,
    noIdRole('https://himalayas.app/jobs/specialist-2').sourceKey,
  );
  assert.equal(normalized.expiryDate, null);
  assert.equal(normalized.applicationLink, applyUrl);
  assert.equal(normalized.isDirectPosting, false);
  assert.equal(normalized.isWorldwideRemote, true);
  assert.equal(normalized.jobType, 'Full-Time');
  assert.equal(normalized.salaryCurrency, '');
  assert.equal(normalized.eligibilityScope, 'worldwide');

  const modelJob = new Job(normalized);
  assert.equal(modelJob.validateSync(), undefined);
  assert.equal(modelJob.sourceName, 'Himalayas');
  assert.equal(modelJob.sourceUrl, listingUrl);

  const restrictedRemote = normalizeRemoteJob('Remotive', {
    company_name: 'Restricted Company',
    title: 'Engineer',
    description: 'Not globally available.',
    candidate_required_location: 'United States',
    url: 'https://remotive.com/remote-jobs/restricted-role',
  });
  assert.equal(restrictedRemote, null);

  assert.equal(normalizeRemoteJob('Remotive', null), null);
  assert.equal(normalizeRemoteJob('Remotive', undefined), null);
  assert.equal(new Job().jobType, 'Full-Time');
  assert.equal(new Job({ source: 'remotive' }).source, 'remotive');
  assert.ok(Job.schema.path('source').enumValues.includes('remotive'));
  assert.equal(Job.schema.path('workplaceType').defaultValue.call(null), 'on-site');
  assert.equal(Job.schema.path('isDirectPosting').defaultValue.call(null), true);
  assert.equal(Job.schema.path('isRemote').defaultValue.call(null), false);
});

test('job ingestion normalizers reject passed deadlines and explicit closed or obsolete states', () => {
  const expiryDate = new Date(Date.now() - 1000);
  const remoteJob = {
    companyName: 'Example Company',
    title: 'Engineer',
    description: 'Build reliable systems.',
    locationRestriction: 'Worldwide remote',
    url: 'https://example.com/jobs/engineer',
    applicationLink: 'https://example.com/jobs/engineer',
  };
  assert.equal(normalizeRemoteJob('Himalayas', { ...remoteJob, expiryDate }), null);
  assert.equal(normalizeRemoteJob('Himalayas', { ...remoteJob, status: 'closed' }), null);
  assert.equal(normalizeJob({ ...remoteJob, expiryDate }), null);
  assert.equal(normalizeJob({ ...remoteJob, status: 'obsolete' }), null);

  const schemaPosting = {
    title: 'Engineer',
    description: 'Build reliable systems.',
    employmentType: 'Full-Time',
    salary: '',
    salaryCurrency: '',
    location: 'Lagos, Nigeria',
    workplaceType: 'on-site',
    validThrough: expiryDate,
    datePosted: null,
    applicationUrl: 'https://careers.example.com/jobs/engineer',
    identifier: 'engineer-1',
    employerName: 'Example Company',
    department: '',
  };
  assert.equal(normalizeSchemaJobPosting(schemaPosting, 'https://careers.example.com'), null);
  assert.equal(normalizeSchemaJobPosting(
    { ...schemaPosting, validThrough: null, status: 'closed' },
    'https://careers.example.com',
  ), null);

  const localJob = {
    title: 'Accountant',
    companyName: 'Example Ltd',
    location: 'Lagos, Nigeria',
    description: 'Manage financial reporting.',
    detailUrl: 'https://www.myjobmag.com/job/accountant',
  };
  assert.equal(normalizeMyJobMagListing({ ...localJob, expiryDate }), null);
  assert.equal(normalizeMyJobMagListing({ ...localJob, status: 'filled' }), null);

  const hubstaffJob = {
    title: 'Remote Engineer',
    companyName: 'Example Ltd',
    description: 'Build reliable systems.',
    sourceUrl: 'https://hubstafftalent.net/jobs/remote-engineer',
    applicationUrl: 'https://hubstafftalent.net/jobs/remote-engineer/apply',
    expiryDate,
  };
  assert.equal(normalizeHubstaffTalentListing(hubstaffJob), null);
  assert.equal(normalizeHubstaffTalentListing({ ...hubstaffJob, expiryDate: null, status: 'closed' }), null);

  const greenhouse = NIGERIAN_ATS_BOARDS.find(({ type }) => type === 'greenhouse');
  assert.equal(normalizePublicAtsJob({
    id: 'expired-1',
    title: 'Engineer',
    content: 'Build reliable systems.',
    location: { name: 'Lagos, Nigeria' },
    absolute_url: 'https://boards.greenhouse.io/moniepoint/jobs/expired-1',
    expiryDate,
  }, greenhouse), null);

  assert.throws(() => normalizeWebhookJobPayload({
    id: 'closed-1',
    title: 'Engineer',
    description: 'Build reliable systems.',
    location: 'Lagos, Nigeria',
    status: 'closed',
    absolute_url: 'https://careers.example.com/jobs/closed-1',
  }, employer), /marked closed or obsolete/);
});

test('cleans raw HTML, style markup, and encoded entities from job text', () => {
  assert.equal(
    cleanHtmlSnippet('<p style="color:red">Senior &amp; <strong>skilled</strong></p><style>.x{color:red}</style>'),
    'Senior & skilled',
  );
  assert.equal(
    cleanHtmlSnippet('&lt;p style=&quot;color:red&quot;&gt;Encoded &amp; safe&lt;/p&gt;'),
    'Encoded & safe',
  );

  const normalizedRemote = normalizeRemoteJob('Remotive', {
    company_name: 'Example Co',
    title: 'Engineer',
    description: '<p style="font-size:12px">Build &amp; maintain <b>services</b>.</p>',
    location: 'Worldwide',
    url: 'https://remotive.com/remote-jobs/example-engineer',
  });

  test('preserves full job-description sections and removes unsafe markup', () => {
    const description = cleanHtmlDescription(
      '<h2>Responsibilities</h2><ul><li>Own delivery.</li><li>Support customers.</li></ul><script>unsafe()</script>',
    );
    assert.equal(description, 'Responsibilities\nOwn delivery.\nSupport customers.');
    assert.equal(cleanHtmlDescription(`<p>${'Full description. '.repeat(400)}</p>`).length > 5000, true);
  });
  assert.equal(normalizedRemote.description, 'Build & maintain services.');
  assert.equal(normalizedRemote.excerpt, 'Build & maintain services.');
});

test('parses MyJobMag agency listings and normalizes attribution for the Job model', () => {
  const html = `
    <main class="jobs">
      <li class="job-list-li">
        <div class="job-info">
          <h2><a href="/job/senior-accountant-123">Senior Accountant</a></h2>
          <div class="company-name">Acme Recruitment</div>
          <span class="job-location">Lagos, Nigeria</span>
          <p class="job-desc">Manage financial reporting and monthly accounts.</p>
        </div>
      </li>
      <li class="job-list-li">
        <div class="job-info">
          <h2><a href="/job/operations-manager-456">Operations Manager</a></h2>
          <div class="company">at Bridge Talent Partners</div>
          <div class="job-details"><span>Abuja, Nigeria</span></div>
          <p>Lead day-to-day operations across the business.</p>
        </div>
      </li>
      <li class="job-list-li">
        <div class="job-info">
          <h2><a href="/job/consultant-789">Consultant</a></h2>
          <span>at Generic Agency in Ibadan</span>
          <div class="job-details"><span>Ibadan, Nigeria</span></div>
          <p class="job-desc">Advise clients on business transformation.</p>
        </div>
      </li>
      <a href="/job/senior-accountant-123">Duplicate listing link</a>
    </main>
  `;
  const listings = parseMyJobMagListings(html);
  assert.equal(listings.length, 3);
  assert.deepEqual(listings[0], {
    title: 'Senior Accountant',
    companyName: 'Acme Recruitment',
    location: 'Lagos, Nigeria',
    description: 'Manage financial reporting and monthly accounts.',
    detailUrl: 'https://www.myjobmag.com/job/senior-accountant-123',
    status: '',
    expiryDate: '',
    isActive: true,
  });
  assert.ok(MYJOBMAG_TARGETS.some(({ url }) => url === 'https://www.myjobmag.com/jobs-location/lagos'));
  assert.ok(MYJOBMAG_TARGETS.some(({ url }) => url === 'https://www.myjobmag.com/jobs-location/abuja'));
  assert.ok(MYJOBMAG_TARGETS.some(({ url }) => url === 'https://www.myjobmag.com/jobs-location/rivers'));
  assert.ok(MYJOBMAG_TARGETS.some(({ url }) => url === 'https://www.myjobmag.com/jobs-location/delta'));
  assert.ok(MYJOBMAG_TARGETS.some(({ url }) => url.includes('/jobs-by-industry/')));
  assert.equal(listings[1].companyName, 'Bridge Talent Partners');
  assert.equal(listings[1].location, 'Abuja, Nigeria');
  assert.equal(listings[1].description, 'Lead day-to-day operations across the business.');
  assert.equal(listings[2].companyName, 'Generic Agency');
  assert.equal(listings[2].location, 'Ibadan, Nigeria');

  const normalized = normalizeMyJobMagListing(listings[0]);
  assert.equal(normalized.source, 'aggregated');
  assert.equal(normalized.sourceName, 'MyJobMag');
  assert.equal(normalized.sourceProvider, 'myjobmag');
  assert.equal(normalized.sourceUrl, listings[0].detailUrl);
  assert.equal(normalized.applicationLink, listings[0].detailUrl);
  assert.equal(normalized.location, 'Lagos, Nigeria');
  assert.equal(normalized.eligibilityScope, 'africa_friendly');
  assert.equal(normalized.expiryDate, null);
  const modelJob = new Job(normalized);
  assert.equal(modelJob.validateSync(), undefined);
});

test('recognizes all Nigerian states, the FCT, and major commercial cities', () => {
  const states = [
    'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
    'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Gombe',
    'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara',
    'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau',
    'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
  ];
  const cities = [
    'Abuja', 'Warri', 'Asaba', 'Benin City', 'Uyo', 'Owerri', 'Abeokuta',
    'Kaduna', 'Jos', 'Port Harcourt', 'Onitsha', 'Ilorin', 'Ado Ekiti',
  ];
  for (const location of [...states, ...cities, 'FCT', 'Lagos, NG']) {
    assert.equal(isNigerianLocation(location), true, `${location} should be Nigerian`);
  }
  assert.equal(isNigerianLocation('Nairobi, Kenya'), false);
});

test('parses recent Nigerian RSS job items, normalizes them, and rejects stale or unsafe entries', () => {
  const source = NIGERIAN_JOB_FEEDS[0];
  const feed = (date, link = 'https://www.hotnigerianjobs.com/jobs/role-1') => `
    <rss><channel>
      <item>
        <title>Graduate Accountant at Lagos Example Ltd</title>
        <link>${link}</link>
        <description><![CDATA[<p>Lagos Example Ltd is hiring in Lagos, Nigeria.</p>]]></description>
        <pubDate>${date}</pubDate>
      </item>
    </channel></rss>
  `;
  const recent = parseNigerianJobFeed(feed(new Date().toUTCString()), source);
  assert.equal(recent.length, 1);
  assert.equal(recent[0].companyName, 'Lagos Example Ltd');
  assert.equal(recent[0].location, 'Lagos, Nigeria');

  const normalized = normalizeNigerianFeedListing(recent[0]);
  assert.ok(normalized);
  assert.equal(normalized.sourceProvider, 'hotnigerianjobs');
  assert.equal(normalized.sourceName, 'Hot Nigerian Jobs');
  assert.equal(normalized.sourceUrl, recent[0].detailUrl);
  assert.equal(new Job(normalized).validateSync(), undefined);

  const jobGurusItems = parseNigerianJobFeed(`
    <rss><channel><item>
      <title>Software Analyst Job</title>
      <company>Good Company</company>
      <location>Abuja, Nigeria</location>
      <link>https://www.jobgurus.com.ng/jobs/view/software-analyst</link>
      <description><![CDATA[<p>Support software delivery and testing.</p>]]></description>
      <pubDate>${new Date().toUTCString()}</pubDate>
    </item></channel></rss>
  `, NIGERIAN_JOB_FEEDS[1]);
  assert.equal(jobGurusItems.length, 1);
  assert.equal(jobGurusItems[0].companyName, 'Good Company');
  assert.equal(jobGurusItems[0].location, 'Abuja, Nigeria');
  assert.equal(normalizeNigerianFeedListing(jobGurusItems[0]).sourceProvider, 'jobgurus');

  assert.equal(parseNigerianJobFeed(feed('Mon, 01 Jan 2024 00:00:00 GMT'), source).length, 0);
  assert.equal(parseNigerianJobFeed(
    feed(new Date().toUTCString(), 'https://untrusted.example/jobs/role-1'),
    source,
  ).length, 0);
});

test('discovers only sequential same-host MyJobMag pagination and deduplicates overlapping feeds', () => {
  const pageUrl = 'https://www.myjobmag.com/jobs-location/lagos';
  assert.equal(
    getMyJobMagNextPage('<a href="/jobs-location/lagos/2">Next</a>', pageUrl),
    'https://www.myjobmag.com/jobs-location/lagos/2',
  );
  assert.equal(getMyJobMagNextPage(
    '<a href="https://untrusted.example/jobs-location/lagos/2">Next</a>',
    pageUrl,
  ), '');
  assert.equal(getMyJobMagNextPage(
    '<a href="/jobs-location/lagos/3">Next</a>',
    `${pageUrl}/1`,
  ), '');

  const listing = {
    sourceUrl: 'https://jobs.example.ng/role',
    title: 'Accountant',
    companyName: 'Example Ltd',
    location: 'Lagos',
    jobType: 'Full-Time',
  };
  assert.equal(deduplicateLocalListings([
    listing,
    { ...listing, title: 'Different title, duplicate URL' },
    { ...listing, sourceUrl: 'https://jobs.example.ng/role-copy' },
  ]).length, 1);
  assert.equal(NIGERIAN_JOB_FEEDS.length, 2);
});

test('normalizes public Greenhouse and Workable postings only for Nigerian locations', () => {
  const greenhouse = NIGERIAN_ATS_BOARDS.find(({ type }) => type === 'greenhouse');
  const workable = NIGERIAN_ATS_BOARDS.find(({ type }) => type === 'workable');
  const greenhouseJob = normalizePublicAtsJob({
    id: 721,
    title: 'Software Engineer',
    content: '<p>Build payment products.</p>',
    location: { name: 'Lagos, Nigeria' },
    absolute_url: 'https://boards.greenhouse.io/moniepoint/jobs/721',
    employment_type: 'Full-time',
  }, greenhouse);
  const workableJob = normalizePublicAtsJob({
    shortcode: 'AB12CD',
    title: 'Product Designer',
    description: '<p>Design financial tools.</p>',
    location: { city: 'Lagos', region: 'Lagos', country: 'Nigeria', countryCode: 'NG' },
    workplace: 'hybrid',
    employmentType: 'Full-time',
  }, workable);

  assert.ok(greenhouseJob);
  assert.ok(workableJob);
  assert.equal(greenhouseJob.companyName, 'Moniepoint');
  assert.equal(greenhouseJob.sourceProvider, 'greenhouse:moniepoint');
  assert.equal(workableJob.companyName, 'Kuda');
  assert.equal(workableJob.location, 'Lagos, Lagos, Nigeria, NG');
  assert.equal(workableJob.workplaceType, 'hybrid');
  assert.match(workableJob.applicationLink, /apply\.workable\.com\/kuda\/j\/AB12CD/);
  assert.equal(new Job(greenhouseJob).validateSync(), undefined);
  assert.equal(new Job(workableJob).validateSync(), undefined);

  assert.equal(normalizePublicAtsJob({
    ...workableJob,
    location: { city: 'London', country: 'United Kingdom', countryCode: 'GB' },
  }, workable), null);
});

test('upserts newly discovered local jobs and dispatches each new job alert once', async () => {
  const previousMyJobMagSetting = process.env.ENABLE_MYJOBMAG;
  process.env.ENABLE_MYJOBMAG = 'true';
  const originalFindOne = Job.findOne;
  const originalUpdateOne = Job.updateOne;
  const originalSuppressionFind = JobIngestionSuppression.find;
  const originalCounterUpdate = JobIngestionCounter.findOneAndUpdate;
  const alertedIds = [];
  let nextId = 0;
  Job.findOne = () => ({ select: async () => null });
  JobIngestionSuppression.find = () => ({
    select: () => ({ lean: async () => [] }),
  });
  JobIngestionCounter.findOneAndUpdate = async () => ({ count: 1 });
  Job.updateOne = async () => {
    nextId += 1;
    return { upsertedCount: 1, upsertedId: `new-job-${nextId}` };
  };
  try {
    const listing = normalizeMyJobMagListing({
      title: 'Accountant',
      companyName: 'Example Ltd',
      location: 'Lagos, Nigeria',
      description: 'Manage financial reporting.',
      detailUrl: 'https://www.myjobmag.com/job/accountant',
    });
    const result = await upsertLocalJobListings(
      [listing, listing],
      async (ids) => alertedIds.push(...ids),
    );
    assert.equal(result.upserted, 2);
    assert.deepEqual(alertedIds, ['new-job-1', 'new-job-2']);
  } finally {
    Job.findOne = originalFindOne;
    Job.updateOne = originalUpdateOne;
    JobIngestionSuppression.find = originalSuppressionFind;
    JobIngestionCounter.findOneAndUpdate = originalCounterUpdate;
    if (previousMyJobMagSetting === undefined) delete process.env.ENABLE_MYJOBMAG;
    else process.env.ENABLE_MYJOBMAG = previousMyJobMagSetting;
  }
});

test('remote feed publication dates are accepted only for the current Lagos day', () => {
  const now = new Date('2026-12-15T23:30:00.000Z');
  assert.equal(isSamePostingDay({ postedAt: '2026-12-16T00:30:00.000Z' }, now), true);
  assert.equal(isSamePostingDay({ pubDate: '2026-12-15T22:30:00.000Z' }, now), false);
  assert.equal(isSamePostingDay({ publication_date: '2026-12-15' }, now), false);
  assert.equal(isSamePostingDay({}, now), false);
});

test('parses Hubstaff Talent remote jobs and normalizes them for the Job model', () => {
  const searchUrl = buildHubstaffSearchPageUrl(4);
  assert.equal(searchUrl.searchParams.get('page'), '4');
  assert.equal(searchUrl.searchParams.get('search[countries][]'), '');
  assert.equal([...searchUrl.searchParams.keys()].some((key) => /payrate|budget/.test(key)), false);

  const resultHtml = `
    <div class="search-result">
      <div class="main-details">
        <a class="name" href="/jobs/remote-product-designer">Remote Product Designer</a>
        <span class="label label-hourly">hourly</span>
        <div class="pay-rate">$25/hr</div>
        <div class="job-company">
          <a class="job-agency">Example Client</a>
          <i class="hi-remote"></i>
          <span class="a-tooltip" data-original-title="November 15, 2026 at 11:24 am">5 hrs ago</span>
        </div>
        <div class="profil-bio">Design and maintain accessible product interfaces.</div>
        <div class="list-inline"><a class="tag">Figma</a><a class="tag">Product Design</a></div>
      </div>
    </div>
    <div class="search-result">
      <div class="main-details">
        <a class="name" href="/jobs/fixed-price-developer">Fixed-price Developer</a>
        <span class="label label-fixed_price">fixed price</span>
        <div class="budget">$1,200</div>
        <div class="job-company"><a class="job-agency">Another Client</a><i class="hi-remote"></i></div>
        <div class="profil-bio">Build an integration for the client platform.</div>
      </div>
    </div>
    <div class="search-result">
      <div class="main-details">
        <a class="name" href="https://example.com/jobs/not-hubstaff">Not a Hubstaff listing</a>
        <a class="job-agency">Unknown</a>
        <div class="profil-bio">This listing must be rejected.</div>
        <i class="hi-remote"></i>
      </div>
    </div>
  `;
  const jsResponse = `$('#results').html(${JSON.stringify(resultHtml).replace(/\$/g, '\\$')});`;
  const parsedHtml = extractHubstaffResultsHtml(jsResponse);
  const listings = parseHubstaffTalentListings(parsedHtml);

  assert.equal(listings.length, 2);
  assert.deepEqual(listings[0], {
    title: 'Remote Product Designer',
    companyName: 'Example Client',
    description: 'Design and maintain accessible product interfaces.',
    locationRestriction: '',
    sourceUrl: 'https://hubstafftalent.net/jobs/remote-product-designer',
    applicationUrl: 'https://hubstafftalent.net/jobs/remote-product-designer/apply',
    salary: '$25/hr',
    jobType: 'hourly',
    tags: ['Figma', 'Product Design'],
    postedDate: 'November 15, 2026 at 11:24 am',
    status: '',
    expiryDate: '',
    isActive: true,
  });
  assert.equal(listings[1].salary, '$1,200');
  assert.equal(listings[1].jobType, 'fixed price');
  assert.equal(
    parseHubstaffTalentListings(`
      <div class="search-result">
        <div class="main-details">
          <a class="name" href="/jobs/location-restricted">Designer</a>
          <div class="job-company"><a class="job-agency">Example Client</a><i class="hi-remote"></i></div>
          <div class="job-location">United States</div>
          <div class="profil-bio">Design interfaces.</div>
        </div>
      </div>
    `)[0].locationRestriction,
    'United States',
  );

  const normalized = normalizeHubstaffTalentListing(listings[0], new Date('2026-11-15T12:00:00Z'));
  const normalizedAgain = normalizeHubstaffTalentListing(listings[0], new Date('2026-11-16T12:00:00Z'));
  assert.equal(normalized.sourceKey, normalizedAgain.sourceKey);
  assert.equal(normalized.source, 'aggregated');
  assert.equal(normalized.sourceProvider, 'hubstafftalent');
  assert.equal(normalized.sourceName, 'Hubstaff Talent');
  assert.equal(normalized.location, 'Worldwide remote');
  assert.equal(normalized.workplaceType, 'remote');
  assert.equal(normalized.salaryCurrency, '');
  assert.equal(normalized.eligibilityScope, 'worldwide');
  assert.equal(normalized.jobType, 'Contract');
  assert.equal(normalized.salaryRange, '$25/hr');
  assert.equal(normalized.applicationLink, 'https://hubstafftalent.net/jobs/remote-product-designer/apply');
  assert.notEqual(normalized.pubDate.getTime(), new Date('2026-11-15T12:00:00Z').getTime());
  assert.equal(normalized.expiryDate, null);
  assert.deepEqual(normalized.tags, ['Figma', 'Product Design']);

  const modelJob = new Job(normalized);
  assert.equal(modelJob.validateSync(), undefined);

  const normalizedFixedPrice = normalizeHubstaffTalentListing(listings[1]);
  assert.ok(normalizedFixedPrice);
  assert.equal(normalizedFixedPrice.jobType, 'Contract');
  assert.equal(
    normalizeHubstaffTalentListing({
      ...listings[0],
      description: 'Applicants must be US residents.',
    }),
    null,
  );
});
