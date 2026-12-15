import axios from 'axios';
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import Job from '../models/Job.js';
import { alertJobSeekersOfNewJobs } from './jobDigestService.js';
import { cleanHtmlSnippet } from '../utils/sanitizer.js';
import { evaluateExternalJobQuality } from '../utils/externalJobQuality.js';
import {
  deriveJobSignals,
  isGeographicallyEligibleJob,
} from '../utils/jobSignals.js';
import { extractSalaryCurrency } from '../utils/salary.js';
import { getUpsertedJobId } from '../utils/getUpsertedJobId.js';
import { isExternalSourceProviderEnabled } from '../utils/jobFilters.js';
import {
  filterSuppressedJobListings,
  markExistingJobObsolete,
} from './jobCleanupService.js';
import {
  getJobPostingExpiryDate,
  isSamePostingDay,
  isIngestibleJobPosting,
} from '../utils/jobLifecycle.js';
import { claimDailyIngestionSlot } from '../utils/jobIngestionLimit.js';

const HUBSTAFF_ORIGIN = 'https://hubstafftalent.net';
const MAX_PAGES = 50;
const REQUEST_DELAY_MS = 1000;
const REQUEST_TIMEOUT_MS = 20000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const SYNC_INTERVAL_MS = 12 * 60 * 60 * 1000;
const USER_AGENT = 'JobBridgeAfricaBot/1.0 (+https://jobbridgeafrica.com)';

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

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
      console.warn(`Hubstaff Talent rate-limited; retrying in ${Math.round(delayMs / 1000)} seconds.`);
      await pause(delayMs);
    }
  }
  throw new Error('Hubstaff Talent retry exhausted.');
};
export const buildHubstaffSearchPageUrl = (page) => {
  const url = new URL('/search/jobs', HUBSTAFF_ORIGIN);
  url.searchParams.set('page', String(page));
  url.searchParams.set('search[keywords]', '');
  url.searchParams.set('search[type]', '');
  url.searchParams.set('search[countries][]', '');
  url.searchParams.set('search[languages][]', '');
  url.searchParams.set('search[experience_level]', '-1');
  return url;
};

const textOf = (element) => element
  .text()
  .replace(/\s+/g, ' ')
  .trim();

const firstText = ($container, selectors) => {
  for (const selector of selectors) {
    const value = textOf($container.find(selector).first());
    if (value) return value;
  }
  return '';
};

const hubstaffUrl = (value, baseUrl = HUBSTAFF_ORIGIN, allowApplicationPath = false) => {
  try {
    const url = new URL(value, baseUrl);
    if (url.protocol !== 'https:'
      || !['hubstafftalent.net', 'www.hubstafftalent.net'].includes(url.hostname)
      || !(/^\/jobs\/[^/]+\/?$/i.test(url.pathname)
        || (allowApplicationPath && /^\/jobs\/[^/]+\/apply\/?$/i.test(url.pathname)))) return '';
    url.hostname = 'hubstafftalent.net';
    url.pathname = url.pathname.replace(/\/+$/, '');
    url.search = '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
};

const parseDate = (value) => {
  if (!value) return null;
  const normalizedValue = String(value).trim().replace(/\s+at\s+/i, ' ');
  const date = new Date(normalizedValue);
  return Number.isNaN(date.getTime()) ? null : date;
};

const normalizeJobType = (value) => {
  const type = String(value || '').toLowerCase();
  if (type.includes('part')) return 'Part-Time';
  if (type.includes('intern')) return 'Internship';
  if (type.includes('hourly') || type.includes('fixed') || type.includes('contract')
    || type.includes('freelance') || type.includes('temporary')) return 'Contract';
  if (type.includes('remote')) return 'Remote';
  return 'Full-Time';
};

export const extractHubstaffResultsHtml = (responseBody) => {
  if (typeof responseBody !== 'string') {
    throw new Error('Hubstaff Talent returned a non-text search response.');
  }
  if (/^\s*</.test(responseBody)) return responseBody;

  const assignment = responseBody.match(/\$\('#results'\)\.html\(("(?:\\.|[^"\\])*")\);/);
  if (!assignment) {
    throw new Error('Hubstaff Talent search response did not contain job results.');
  }

  try {
    const jsonCompatibleLiteral = assignment[1].replace(/\\(?!["\\/bfnrtu])/g, '');
    return JSON.parse(jsonCompatibleLiteral);
  } catch {
    throw new Error('Hubstaff Talent search response contained invalid job results.');
  }
};

export const parseHubstaffTalentListings = (html, baseUrl = HUBSTAFF_ORIGIN) => {
  const $ = load(html);
  const listings = [];
  const seenUrls = new Set();

  $('.search-result').each((_, element) => {
    const card = $(element);
    const titleLink = card.find('.main-details a.name').first();
    const sourceUrl = hubstaffUrl(titleLink.attr('href'), baseUrl);
    if (!sourceUrl || seenUrls.has(sourceUrl)) return;

    const title = textOf(titleLink);
    const companyName = firstText(card, ['.job-company a.job-agency', '.job-company .job-agency']);
    const description = firstText(card, ['.profil-bio', '.job-description', '.description']);
    const status = card.attr('data-status')
      || firstText(card, ['.job-status', '.status', '.job-state']);
    const expiryDate = card.attr('data-expiry-date')
      || firstText(card, ['time.expiry-date', '.expiry-date', '.application-deadline']);
    const isActive = !/^(?:false|0|no)$/i.test(card.attr('data-active') || '');
    const locationRestriction = firstText(card, [
      '.job-location-restriction',
      '.location-restriction',
      '.job-location',
    ]);
    const remote = card.find('.hi-remote').length > 0
      || /\bremote job\b/i.test(firstText(card, ['.job-company']));
    if (!title || !companyName || !description || !remote) return;

    const postedDate = card.find('.a-tooltip').first().attr('data-original-title')
      || firstText(card, ['.posted-date', 'time[datetime]']);
    const postedDateTime = card.find('time[datetime]').first().attr('datetime') || postedDate;
    const salary = firstText(card, [
      '.pay-rate',
      '.budget',
      '.job-budget',
      '.budget-range',
      '.fixed-price',
    ]);
    const tags = [...new Set(card.find('.tag').map((__, tag) => textOf($(tag))).get().filter(Boolean))];
    const label = firstText(card, ['.main-details > .label', '.job-type']);
    const applicationUrl = new URL(`${new URL(sourceUrl).pathname}/apply`, HUBSTAFF_ORIGIN).href;

    seenUrls.add(sourceUrl);
    listings.push({
      title,
      companyName,
      description,
      locationRestriction,
      sourceUrl,
      applicationUrl,
      salary,
      jobType: label,
      tags,
      postedDate: postedDateTime,
      status,
      expiryDate,
      isActive,
    });
  });

  return listings;
};

export const normalizeHubstaffTalentListing = (listing, now = new Date()) => {
  if (!listing || typeof listing !== 'object') return null;
  if (!isIngestibleJobPosting(listing, now)) return null;

  const title = String(listing.title || '').trim();
  const companyName = String(listing.companyName || '').trim();
  const description = cleanHtmlSnippet(listing.description);
  const sourceUrl = hubstaffUrl(listing.sourceUrl);
  const applicationLink = hubstaffUrl(listing.applicationUrl, HUBSTAFF_ORIGIN, true);
  if (!title || !companyName || !description || !sourceUrl || !applicationLink) return null;

  const postedAt = parseDate(listing.postedDate);
  const sourceKey = createHash('sha256').update(sourceUrl.toLowerCase()).digest('hex');
  const statedLocation = String(listing.locationRestriction || listing.location || '').trim();
  const hasSpecificLocation = Boolean(
    statedLocation && !/^(?:fully\s+)?remote(?:\s+job)?$/i.test(statedLocation),
  );
  // The unfiltered remote search does not limit applicants to a particular country.
  const locationRestriction = hasSpecificLocation ? statedLocation : 'Worldwide';
  const normalized = {
    sourceKey,
    source: 'aggregated',
    sourceProvider: 'hubstafftalent',
    sourceName: 'Hubstaff Talent',
    sourceUrl,
    isDirectPosting: false,
    isRemote: true,
    isWorldwideRemote: !hasSpecificLocation || /\b(worldwide|global(?:ly)?|anywhere|any location)\b/i.test(locationRestriction),
    workplaceType: 'remote',
    title,
    companyName,
    companySlug: companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    location: locationRestriction === 'Worldwide' ? 'Worldwide remote' : locationRestriction,
    locationRestriction,
    excerpt: description.slice(0, 400),
    description,
    applicationLink,
    jobType: normalizeJobType(listing.jobType),
    salary: String(listing.salary || '').trim(),
    salaryRange: String(listing.salary || '').trim() || 'Competitive',
    salaryCurrency: extractSalaryCurrency(undefined, listing.salary),
    categories: [],
    tags: Array.isArray(listing.tags) ? [...new Set(listing.tags.map(String).map(tag => tag.trim()).filter(Boolean))] : [],
    ...(postedAt ? { postedAt, pubDate: postedAt } : {}),
    expiryDate: getJobPostingExpiryDate(listing),
    isApproved: true,
    isActive: true,
  };
  const qualified = { ...normalized, ...evaluateExternalJobQuality(normalized) };
  if (!isGeographicallyEligibleJob(qualified)) return null;
  return { ...qualified, ...deriveJobSignals(qualified) };
};

const upsertHubstaffJob = async (normalized) => {
  const { sourceKey, postedAt, ...fields } = normalized;
  const existing = await Job.findOne({ sourceUrl: fields.sourceUrl }).select('_id sourceKey');
  const update = {
    ...fields,
    lastSeenAt: new Date(),
    ...(existing?.sourceKey ? {} : { sourceKey }),
  };

  if (!existing && !await claimDailyIngestionSlot()) return null;

  try {
    return existing
      ? await Job.updateOne({ _id: existing._id }, { $set: update }, { runValidators: true })
      : await Job.updateOne(
        { sourceKey },
        {
          $set: { ...update, sourceKey },
          $setOnInsert: postedAt ? { postedAt } : {},
        },
        { upsert: true, runValidators: true },
      );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const duplicate = await Job.findOne({ sourceUrl: fields.sourceUrl }).select('_id');
    if (!duplicate) throw error;
    return Job.updateOne(
      { _id: duplicate._id },
      { $set: { ...fields, lastSeenAt: new Date() } },
      { runValidators: true },
    );
  }
};

const axiosOptions = {
  timeout: REQUEST_TIMEOUT_MS,
  maxContentLength: MAX_RESPONSE_BYTES,
  maxBodyLength: MAX_RESPONSE_BYTES,
};

export const ingestHubstaffTalentJobs = async () => {
  if (!isExternalSourceProviderEnabled('hubstafftalent')) {
    console.info('Hubstaff Talent ingestion is disabled by JOB_EXTERNAL_SOURCE_ALLOWLIST.');
    return { pages: 0, fetched: 0, upserted: 0, skipped: 0, failedPages: 0, disabled: true };
  }

  let fetched = 0;
  let upserted = 0;
  let skipped = 0;
  let failedPages = 0;
  let pages = 0;
  let pageLimitReached = false;
  const newJobIds = [];
  const seenListingUrls = new Set();
  let csrfToken = '';
  const firstPageUrl = buildHubstaffSearchPageUrl(1);

  try {
    const initialResponse = await getWithRateLimitBackoff(() => axios.get(firstPageUrl.href, {
      ...axiosOptions,
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': USER_AGENT,
      },
    }));
    csrfToken = load(initialResponse.data)('meta[name="csrf-token"]').attr('content') || '';
  } catch (error) {
    console.error('Hubstaff Talent could not initialize its search session:', error.message);
    return { pages, fetched, upserted, skipped, failedPages: 1 };
  }

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const pageUrl = buildHubstaffSearchPageUrl(page);

    try {
      const response = await getWithRateLimitBackoff(() => axios.get(pageUrl.href, {
        ...axiosOptions,
        responseType: 'text',
        headers: {
          Accept: 'text/javascript, application/javascript, application/ecmascript, application/x-ecmascript',
          'User-Agent': USER_AGENT,
          'X-Requested-With': 'XMLHttpRequest',
          Referer: `${HUBSTAFF_ORIGIN}/search/jobs`,
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
      }));
      const html = extractHubstaffResultsHtml(response.data);
      const listings = parseHubstaffTalentListings(html, pageUrl.href);
      pages += 1;
      const newListings = listings.filter(({ sourceUrl }) => !seenListingUrls.has(sourceUrl));
      newListings.forEach(({ sourceUrl }) => seenListingUrls.add(sourceUrl));
      if (!newListings.length) break;
      const firstOldIndex = newListings.findIndex((listing) => !isSamePostingDay(listing));
      const sameDayListings = firstOldIndex === -1
        ? newListings
        : newListings.slice(0, firstOldIndex);
      const hasOlderListings = firstOldIndex !== -1;
      fetched += sameDayListings.length;
      skipped += newListings.length - sameDayListings.length;

      for (const listing of sameDayListings) {
        if (isIngestibleJobPosting({
          ...listing,
          description: `${listing.description} ${listing.title}`,
        })) continue;
        const expiryDate = getJobPostingExpiryDate(listing);
        await markExistingJobObsolete({
          sourceUrl: listing.sourceUrl,
          sourceProvider: 'hubstafftalent',
          status: expiryDate && expiryDate <= new Date() ? 'expired' : 'obsolete',
        });
      }

      const normalizedResults = sameDayListings.map((listing) => ({
        normalized: normalizeHubstaffTalentListing(listing),
      }));
      skipped += normalizedResults.filter(({ normalized }) => !normalized).length;
      const normalizedListings = normalizedResults.filter(({ normalized }) => normalized);
      const unsuppressedListings = await filterSuppressedJobListings(
        normalizedListings.map(({ normalized }) => normalized),
      );
      const unsuppressedKeys = new Set(unsuppressedListings.map(({ sourceKey }) => sourceKey));
      for (const { normalized } of normalizedListings) {
        if (!unsuppressedKeys.has(normalized.sourceKey)) {
          skipped += 1;
          continue;
        }
        const result = await upsertHubstaffJob(normalized);
        if (!result) {
          skipped += 1;
          continue;
        }
        if (result.upsertedCount || result.modifiedCount) upserted += 1;
        const newJobId = getUpsertedJobId(result);
        if (newJobId && normalized.verificationStatus !== 'low_trust') newJobIds.push(newJobId);
      }

      console.info(`Hubstaff Talent page ${page}: parsed ${newListings.length} new remote listings.`);
      if (page === MAX_PAGES) pageLimitReached = true;
      if (hasOlderListings) break;
    } catch (error) {
      failedPages += 1;
      console.error(`Hubstaff Talent page ${page} failed:`, error.message);
    } finally {
      if (page < MAX_PAGES) await pause(REQUEST_DELAY_MS);
    }
  }

  if (pageLimitReached) {
    console.warn(`Hubstaff Talent pagination stopped at the safety limit of ${MAX_PAGES} pages.`);
  }
  if (newJobIds.length) await alertJobSeekersOfNewJobs(newJobIds);
  console.info(`Hubstaff Talent ingestion: ${pages} pages, ${fetched} fetched, ${upserted} inserted or updated, ${skipped} skipped, ${failedPages} failed pages.`);
  return { pages, fetched, upserted, skipped, failedPages, pageLimitReached };
};

export const scheduleHubstaffTalentIngestion = () => {
  let isRunning = false;
  const run = async () => {
    if (isRunning) {
      console.info('Hubstaff Talent ingestion skipped because a previous run is still active.');
      return;
    }
    isRunning = true;
    try {
      await ingestHubstaffTalentJobs();
    } catch (error) {
      console.error('Hubstaff Talent ingestion failed:', error.message);
    } finally {
      isRunning = false;
    }
  };

  void run();
  setInterval(() => void run(), SYNC_INTERVAL_MS).unref();
  console.info('Hubstaff Talent scraper scheduled every 12 hours.');
};
