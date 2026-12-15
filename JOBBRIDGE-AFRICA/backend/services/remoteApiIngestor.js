import axios from 'axios';
import { createHash } from 'node:crypto';
import Job from '../models/Job.js';
import { alertJobSeekersOfNewJobs } from './jobDigestService.js';
import { cleanHtmlSnippet } from '../utils/sanitizer.js';
import {
  deriveJobSignals,
  isGeographicallyEligibleJob,
  isRegionRestrictedJob,
  WORLDWIDE_PATTERN,
} from '../utils/jobSignals.js';
import { extractSalaryCurrency } from '../utils/salary.js';
import { evaluateExternalJobQuality } from '../utils/externalJobQuality.js';
import { getUpsertedJobId } from '../utils/getUpsertedJobId.js';
import {
  filterSuppressedJobListings,
  markExistingJobObsolete,
} from './jobCleanupService.js';
import {
  isExternalSourceProviderEnabled,
  MAX_FEED_JOB_AGE_DAYS,
} from '../utils/jobFilters.js';
import {
  getJobPostingExpiryDate,
  isSamePostingDay,
  isIngestibleJobPosting,
} from '../utils/jobLifecycle.js';
import { claimDailyIngestionSlot } from '../utils/jobIngestionLimit.js';
import { ingestHubstaffTalentJobs } from './hubstaffTalentScraper.js';

const HIMALAYAS_API = 'https://himalayas.app/jobs/api/search';
const REMOTIVE_API = 'https://remotive.com/api/remote-jobs';
const REQUEST_TIMEOUT_MS = 20000;
const REMOTIVE_INTERVAL_MS = 12 * 60 * 60 * 1000;
const HIMALAYAS_REQUEST_DELAY_MS = 1000;
const HIMALAYAS_MAX_PAGES = 50;
const API_USER_AGENT = 'JobBridgeAfricaRemoteJobs/1.0 (+https://jobbridgeafrica.com)';

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const getWithRateLimitBackoff = async (request, maxAttempts = 3) => {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      if (error.response?.status !== 429 || attempt === maxAttempts) throw error;
      const retryAfterSeconds = Number(error.response.headers?.['retry-after']);
      const delayMs = Number.isFinite(retryAfterSeconds)
        ? Math.min(Math.max(retryAfterSeconds * 1000, 1000), 60_000)
        : 2 ** attempt * 1000;
      console.warn(`Remote feed rate-limited; retrying in ${Math.round(delayMs / 1000)} seconds.`);
      await sleep(delayMs);
    }
  }
  throw new Error('Remote feed retry exhausted.');
};

const asText = (value) => {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ');
  if (!value || typeof value !== 'object') return '';
  if (value.name || value.value || value.country || value.region || value.location) {
    return [value.name, value.value, value.country, value.region, value.location]
      .map(asText)
      .filter(Boolean)
      .join(', ');
  }
  return [value.currency, value.minValue, value.maxValue, value.period || value.unitText]
    .filter((part) => part !== undefined && part !== null && part !== '')
    .join(' ');
};

const asDate = (value) => {
  if (!value) return null;
  const numericValue = typeof value === 'number'
    || (typeof value === 'string' && /^\d+$/.test(value))
    ? Number(value)
    : null;
  const dateValue = numericValue === null ? value : numericValue < 1e12 ? numericValue * 1000 : numericValue;
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const isWorldwideOnly = (locationString) => {
  const location = asText(locationString).trim();
  return Boolean(
    location
    && new RegExp(WORLDWIDE_PATTERN, 'i').test(location)
    && !isRegionRestrictedJob({ location, locationRestriction: location }),
  );
};

const normalizeJobType = (value) => {
  const type = asText(value).toLowerCase();
  if (type.includes('part')) return 'Part-Time';
  if (type.includes('contract') || type.includes('freelance') || type.includes('temporary')) return 'Contract';
  if (type.includes('intern')) return 'Internship';
  if (type.includes('remote')) return 'Remote';
  return 'Full-Time';
};

const safeHttpUrl = (value) => {
  try {
    const url = new URL(asText(value));
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
};

const sourceIdentity = (sourceName, job, companyName, companySlug, title, location, sourceUrl) => {
  if (sourceName === 'Himalayas') {
    const legacyIdentity = asText(job.slug || job.id)
      || sourceUrl.toLowerCase()
      || `${companySlug}\u0000${title.toLowerCase()}`;
    return createHash('sha256').update(legacyIdentity).digest('hex');
  }
  const externalId = asText(job.id || job.slug || job.job_id || job.guid);
  const stableValue = externalId || `${companyName}\u0000${title}\u0000${location}\u0000${sourceUrl}`;
  return createHash('sha256').update(`${sourceName.toLowerCase()}\u0000${stableValue}`).digest('hex');
};

export const normalizeRemoteJob = (sourceName, rawJob) => {
  if (!rawJob || typeof rawJob !== 'object' || Array.isArray(rawJob)) return null;
  if (!isIngestibleJobPosting(rawJob)) return null;

  const companyName = asText(rawJob.companyName || rawJob.company_name || rawJob.company?.name);
  const title = asText(rawJob.title || rawJob.position);
  const description = cleanHtmlSnippet(rawJob.description || rawJob.excerpt || rawJob.description_text);
  const excerpt = cleanHtmlSnippet(rawJob.excerpt) || description.slice(0, 400);
  const location = asText(
    rawJob.locationRestriction || rawJob.locationRestrictions || rawJob.location_restrictions || rawJob.location
      || rawJob.candidate_required_location || rawJob.regions,
  );
  const sourceUrl = safeHttpUrl(
    rawJob.sourceUrl || rawJob.source_url || rawJob.jobUrl || rawJob.url
      || rawJob.applicationLink || rawJob.applicationUrl || rawJob.apply_url,
  );
  const applicationLink = safeHttpUrl(
    rawJob.applicationLink || rawJob.applicationUrl || rawJob.apply_url || rawJob.url
      || rawJob.sourceUrl || rawJob.source_url || rawJob.jobUrl,
  );

  if (!companyName || !title || !description || !sourceUrl || !applicationLink) return null;

  const postedAt = asDate(
    rawJob.postedAt || rawJob.pubDate || rawJob.publication_date || rawJob.date || rawJob.createdAt,
  );
  const expiryDate = getJobPostingExpiryDate(rawJob);

  const companySlug = asText(rawJob.companySlug || rawJob.company_slug || rawJob.company?.slug)
    || companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const sourceKey = sourceIdentity(sourceName, rawJob, companyName, companySlug, title, location, sourceUrl);
  const workplaceType = 'remote';
  const salarySource = rawJob.salary || rawJob.salaryRange || rawJob.salary_range;
  const salary = asText(salarySource);

  const normalized = {
    sourceKey,
    source: 'aggregated',
    sourceProvider: sourceName.toLowerCase(),
    sourceName,
    sourceUrl,
    isDirectPosting: false,
    isRemote: true,
    isWorldwideRemote: isWorldwideOnly(location),
    workplaceType,
    title,
    companyName,
    companySlug,
    excerpt,
    description,
    ...(postedAt ? { postedAt, pubDate: postedAt } : {}),
    applicationLink,
    locationRestriction: location,
    location: location || 'Remote',
    jobType: normalizeJobType(rawJob.employmentType || rawJob.job_type || rawJob.jobType),
    seniority: asText(rawJob.seniority || rawJob.experience),
    salary,
    salaryRange: salary || 'Competitive',
    salaryCurrency: extractSalaryCurrency(
      rawJob.salaryCurrency || rawJob.salary_currency,
      salarySource,
    ),
    categories: Array.isArray(rawJob.categories) ? rawJob.categories.map(asText).filter(Boolean) : [],
    tags: Array.isArray(rawJob.tags) ? rawJob.tags.map(asText).filter(Boolean) : [],
    expiryDate,
    isApproved: true,
    isActive: true,
  };
  const qualified = { ...normalized, ...evaluateExternalJobQuality(normalized) };
  if (!isGeographicallyEligibleJob(qualified)) return null;
  return { ...qualified, ...deriveJobSignals(qualified) };
};

const getHimalayasJobs = (payload) => {
  if (Array.isArray(payload?.jobs)) return payload.jobs;
  if (Array.isArray(payload?.data?.jobs)) return payload.data.jobs;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload)) return payload;
  throw new Error('Himalayas API response did not contain a jobs array.');
};

const getRemotiveJobs = (payload) => {
  if (Array.isArray(payload?.jobs)) return payload.jobs;
  throw new Error('Remotive API response did not contain a jobs array.');
};

const upsertJobs = async (sourceName, rawJobs, { sameDayOnly = false } = {}) => {
  let accepted = 0;
  let upserted = 0;
  const newJobIds = [];
  const sameDayJobs = sameDayOnly
    ? rawJobs.filter((rawJob) => isSamePostingDay(rawJob))
    : rawJobs;
  for (const rawJob of sameDayJobs) {
    if (!isIngestibleJobPosting(rawJob)) {
      const sourceUrl = safeHttpUrl(
        rawJob?.sourceUrl || rawJob?.source_url || rawJob?.jobUrl || rawJob?.url
          || rawJob?.applicationLink || rawJob?.applicationUrl || rawJob?.apply_url,
      );
      const expiryDate = getJobPostingExpiryDate(rawJob);
      await markExistingJobObsolete({
        sourceUrl,
        sourceProvider: sourceName.toLowerCase(),
        status: expiryDate && expiryDate <= new Date() ? 'expired' : 'obsolete',
      });
    }
  }
  const candidates = sameDayJobs.map((rawJob) => normalizeRemoteJob(sourceName, rawJob)).filter(Boolean);
  const staleCutoff = Date.now() - MAX_FEED_JOB_AGE_DAYS * 24 * 60 * 60 * 1000;
  const freshCandidates = candidates.filter((job) => (
    !job.postedAt || job.postedAt.getTime() >= staleCutoff
  ));
  const normalizedJobs = await filterSuppressedJobListings(freshCandidates);
  let rejected = rawJobs.length - normalizedJobs.length;

  for (const normalized of normalizedJobs) {
    const { sourceKey, postedAt, ...fields } = normalized;
    const existing = await Job.exists({
      sourceKey,
      source: 'aggregated',
      sourceProvider: sourceName.toLowerCase(),
    });
    if (!existing && !await claimDailyIngestionSlot()) {
      rejected += 1;
      continue;
    }
    const result = await Job.updateOne(
      { sourceKey, source: 'aggregated', sourceProvider: sourceName.toLowerCase() },
      {
        $set: { ...fields, lastSeenAt: new Date() },
        $setOnInsert: { sourceKey, ...(postedAt ? { postedAt } : {}) },
      },
      { upsert: true, runValidators: true },
    );
    accepted += 1;
    if (result.upsertedCount || result.modifiedCount) upserted += 1;
    const newJobId = getUpsertedJobId(result);
    if (newJobId && normalized.verificationStatus !== 'low_trust') newJobIds.push(newJobId);
  }

  console.info(`${sourceName} ingestion: ${rawJobs.length} fetched, ${accepted} geographically eligible accepted, ${rejected} rejected, ${upserted} inserted or updated.`);
  return { fetched: rawJobs.length, accepted, rejected, upserted, newJobIds };
};

const getJson = async (url, params = {}) => {
  const response = await getWithRateLimitBackoff(() => axios.get(url, {
    params,
    headers: {
      Accept: 'application/json',
      'User-Agent': API_USER_AGENT,
    },
    timeout: REQUEST_TIMEOUT_MS,
    maxContentLength: 10 * 1024 * 1024,
    maxBodyLength: 10 * 1024 * 1024,
  }));
  return response.data;
};

export const ingestHimalayasRemoteJobs = async () => {
  if (!isExternalSourceProviderEnabled('himalayas')) {
    console.info('Himalayas remote ingestion is disabled by JOB_EXTERNAL_SOURCE_ALLOWLIST.');
    return { sourceName: 'Himalayas', fetched: 0, accepted: 0, rejected: 0, upserted: 0, disabled: true };
  }

  let fetched = 0;
  let accepted = 0;
  let rejected = 0;
  let upserted = 0;
  const newJobIds = [];
  const seenPages = new Set();

  for (let page = 1; page <= HIMALAYAS_MAX_PAGES; page += 1) {
    try {
      const payload = await getJson(`${HIMALAYAS_API}`, { q: '', sort: 'recent', page });
      const jobs = getHimalayasJobs(payload);
      if (jobs.length === 0) break;
      const pageKey = createHash('sha256').update(JSON.stringify(jobs)).digest('hex');
      if (seenPages.has(pageKey)) {
        console.warn(`Himalayas API repeated page ${page}; stopping pagination to avoid duplicate ingestion.`);
        break;
      }
      seenPages.add(pageKey);
      const result = await upsertJobs('Himalayas', jobs);
      fetched += result.fetched;
      accepted += result.accepted;
      rejected += result.rejected;
      upserted += result.upserted;
      newJobIds.push(...result.newJobIds);

      const totalPages = Number(
        payload?.totalPages
        || payload?.total_pages
        || payload?.pagination?.totalPages
        || payload?.pagination?.total_pages,
      );
      if (Number.isFinite(totalPages) && totalPages > 0 && page >= totalPages) break;
      if (page === HIMALAYAS_MAX_PAGES) {
        console.warn(`Himalayas API pagination stopped at the safety limit of ${HIMALAYAS_MAX_PAGES} pages.`);
      }
      if (page < HIMALAYAS_MAX_PAGES) await sleep(HIMALAYAS_REQUEST_DELAY_MS);
    } catch (error) {
      console.error(`Himalayas API ingestion failed on page ${page}:`, error.message);
      break;
    }
  }

  if (newJobIds.length) await alertJobSeekersOfNewJobs(newJobIds);
  return { sourceName: 'Himalayas', fetched, accepted, rejected, upserted };
};

export const ingestRemotiveRemoteJobs = async () => {
  if (!isExternalSourceProviderEnabled('remotive')) {
    console.info('Remotive ingestion is disabled by JOB_EXTERNAL_SOURCE_ALLOWLIST.');
    return { sourceName: 'Remotive', fetched: 0, accepted: 0, rejected: 0, upserted: 0, disabled: true };
  }

  try {
    const payload = await getJson(REMOTIVE_API);
    const result = await upsertJobs('Remotive', getRemotiveJobs(payload), { sameDayOnly: true });
    if (result.newJobIds.length) await alertJobSeekersOfNewJobs(result.newJobIds);
    const { newJobIds, ...summary } = result;
    return { sourceName: 'Remotive', ...summary };
  } catch (error) {
    console.error('Remotive API ingestion failed:', error.message);
    return { sourceName: 'Remotive', fetched: 0, accepted: 0, rejected: 0, upserted: 0, error: error.message };
  }
};

export const scheduleRemoteApiIngestion = () => {
  let isRunning = false;
  const run = async () => {
    if (isRunning) {
      console.info('Remote ingestion skipped because a previous run is still active.');
      return;
    }
    isRunning = true;
    try {
      await ingestRemotiveRemoteJobs();
      await ingestHubstaffTalentJobs();
      await ingestHimalayasRemoteJobs();
    } catch (error) {
      console.error('Remote ingestion runner failed:', error.message);
    } finally {
      isRunning = false;
    }
  };

  void run();
  setInterval(() => void run(), REMOTIVE_INTERVAL_MS).unref();
  console.info('Remote API ingestion scheduled every 12 hours: Remotive, then Hubstaff Talent.');
};
