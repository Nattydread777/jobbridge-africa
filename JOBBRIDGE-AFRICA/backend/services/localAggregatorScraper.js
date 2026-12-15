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
  isNigerianLocation,
  NIGERIA_LOCATION_PATTERN,
} from '../utils/jobSignals.js';
import { getUpsertedJobId } from '../utils/getUpsertedJobId.js';
import {
  filterSuppressedJobListings,
  markExistingJobObsolete,
} from './jobCleanupService.js';
import {
  isExternalSourceProviderEnabled,
} from '../utils/jobFilters.js';
import {
  getJobPostingExpiryDate,
  isIngestibleJobPosting,
} from '../utils/jobLifecycle.js';
import { claimDailyIngestionSlot } from '../utils/jobIngestionLimit.js';

export const MYJOBMAG_TARGETS = [
  {
    location: 'Lagos, Nigeria',
    url: 'https://www.myjobmag.com/jobs-location/lagos',
  },
  {
    location: 'Abuja, Nigeria',
    url: 'https://www.myjobmag.com/jobs-location/abuja',
  },
  {
    location: 'Rivers, Nigeria',
    url: 'https://www.myjobmag.com/jobs-location/rivers',
  },
  {
    location: 'Delta, Nigeria',
    url: 'https://www.myjobmag.com/jobs-location/delta',
  },
  {
    category: 'ict-telecommunications',
    url: 'https://www.myjobmag.com/jobs-by-industry/ict-telecommunications',
  },
  {
    category: 'banking-financial-services',
    url: 'https://www.myjobmag.com/jobs-by-industry/banking-financial-services',
  },
  {
    category: 'engineering-technical',
    url: 'https://www.myjobmag.com/jobs-by-industry/engineering-technical',
  },
  {
    category: 'medical',
    url: 'https://www.myjobmag.com/jobs-by-industry/medical',
  },
  {
    category: 'oil-and-gas',
    url: 'https://www.myjobmag.com/jobs-by-industry/oil-and-gas',
  },
];
export const NIGERIAN_JOB_FEEDS = [
  {
    provider: 'hotnigerianjobs',
    sourceName: 'Hot Nigerian Jobs',
    url: 'https://www.hotnigerianjobs.com/feed/rss',
  },
  {
    provider: 'jobgurus',
    sourceName: 'Jobgurus',
    url: 'https://www.jobgurus.com.ng/jobs/feed',
  },
];
const REQUEST_TIMEOUT_MS = 20000;
const REQUEST_DELAY_MS = 750;
const MAX_PAGES_PER_TARGET = 3;
const MAX_FEED_AGE_DAYS = 30;
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const USER_AGENT = 'JobBridgeAfrica-JobAggregator/1.0 (+https://jobbridgeafrica.com)';

const textOf = (element) => element
  .text()
  .replace(/\s+/g, ' ')
  .trim();

const detailUrl = (href, baseUrl) => {
  try {
    const url = new URL(href, baseUrl);
    if (url.protocol !== 'https:'
      || !(url.hostname === 'myjobmag.com' || url.hostname.endsWith('.myjobmag.com'))) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
};

const safeFeedUrl = (href, baseUrl) => {
  try {
    const url = new URL(href, baseUrl);
    const sourceHost = new URL(baseUrl).hostname.toLowerCase();
    const sourceDomain = sourceHost.replace(/^www\./, '');
    const candidateHost = url.hostname.toLowerCase();
    if (url.protocol !== 'https:'
      || (candidateHost !== sourceDomain
        && !candidateHost.endsWith(`.${sourceDomain}`))) return '';
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
};

const firstText = ($container, selectors) => {
  for (const selector of selectors) {
    const value = textOf($container.find(selector).first());
    if (value) return value;
  }
  return '';
};

const companyFromText = (value) => {
  const match = value.match(/\bat\s+(.+?)(?=\s+(?:in|located|posted)\b|$)/i);
  return match?.[1]?.trim().replace(/[.,;|]+$/, '') || '';
};

const inferFeedCompany = (title, description) => {
  const fromTitle = companyFromText(title);
  if (fromTitle) return fromTitle;

  const intro = cleanHtmlSnippet(description);
  const fromDescription = intro.match(/^(.{2,90}?)\s+(?:invites|is recruiting|is hiring|seeks|is seeking|is looking for)\b/i);
  if (fromDescription) return fromDescription[1].trim().replace(/[.,;|]+$/, '');

  const recruitment = title.match(/^(.{2,80}?)\s+(?:is\s+)?(?:recruiting|recruitment|hiring)\b/i);
  return recruitment?.[1]?.trim().replace(/[.,;|]+$/, '') || '';
};

const isJobAnnouncement = (title, description) => (
  /\b(?:job|jobs|vacanc(?:y|ies)|recruit(?:ment|ing)|hiring|position|opening|employment)\b/i
    .test(`${title} ${description}`)
);

const locationFromText = (value) => {
  const match = String(value || '').match(new RegExp(String.raw`\b${NIGERIA_LOCATION_PATTERN}\b`, 'i'));
  return match?.[0] ? `${match[0]}, Nigeria` : 'Nigeria';
};

const isFreshFeedItem = (value, now = new Date()) => {
  const publishedAt = value ? new Date(value) : null;
  return !publishedAt
    || Number.isNaN(publishedAt.getTime())
    || publishedAt.getTime() >= now.getTime() - MAX_FEED_AGE_DAYS * 24 * 60 * 60 * 1000;
};

export const parseMyJobMagListings = (
  html,
  baseUrl = MYJOBMAG_TARGETS[0].url,
  defaultLocation = 'Nigeria',
) => {
  const $ = load(html);
  const listings = [];
  const seenUrls = new Set();

  $('.job-info, li.job-list-li').each((_, container) => {
    const card = $(container);
    const anchor = card.find('h2 a, .job-info h2 a').first();
    if (!anchor.length) return;
    const url = detailUrl(anchor.attr('href'), baseUrl);
    if (!url || !/(?:^|\/)jobs?\/[^/]+/i.test(new URL(url).pathname) || seenUrls.has(url)) return;

    const title = textOf(anchor);
    const companyText = firstText(card, [
      '.job-info .company-name',
      '.company-name',
      '.job-info .company',
      '.company',
    ]);
    const companyName = companyText.replace(/^at\s+/i, '')
      || companyFromText(title)
      || companyFromText(textOf(card));
    const location = firstText(card, [
      '.job-info .job-location',
      '.job-location',
      '.job-details span',
      '.job-item a[href*="jobs-location"]',
      '#job-date span a[href*="jobs-location"]',
    ]) || defaultLocation;
    const description = firstText(card, [
      '.job-desc',
      '.job-info p',
    ]);
    const status = card.attr('data-status')
      || firstText(card, ['.job-status', '.status', '.job-state']);
    const isActive = !/^(?:false|0|no|inactive)$/i.test(card.attr('data-active') || '');
    const expiryDate = card.attr('data-expiry-date')
      || firstText(card, ['time.expiry-date', '.expiry-date', '.application-deadline']);
    if (!title || !companyName || !description) return;
    seenUrls.add(url);
    listings.push({
      title,
      companyName,
      location: location || 'Nigeria',
      description,
      detailUrl: url,
      status,
      expiryDate,
      isActive,
    });
  });

  return listings;
};

export const getMyJobMagNextPage = (html, pageUrl) => {
  const currentUrl = new URL(pageUrl);
  const currentPath = currentUrl.pathname.replace(/\/+$/, '');
  const currentPageMatch = currentPath.match(/\/(\d+)$/);
  const currentPage = currentPageMatch ? Number(currentPageMatch[1]) : 1;
  const basePath = currentPageMatch ? currentPath.slice(0, currentPageMatch.index) : currentPath;
  const expectedPath = `${basePath}/${currentPage + 1}`;
  const $ = load(html);
  const nextHref = $('a[href]').toArray().find((anchor) => {
    const candidateUrl = safeFeedUrl($(anchor).attr('href'), currentUrl.href);
    if (!candidateUrl) return false;
    const candidate = new URL(candidateUrl);
    return candidate.pathname.replace(/\/+$/, '') === expectedPath && !candidate.search;
  });
  return nextHref ? safeFeedUrl($(nextHref).attr('href'), currentUrl.href) : '';
};

export const parseNigerianJobFeed = (xml, source) => {
  const $ = load(xml, { xmlMode: true });
  const listings = [];
  $('item').each((_, item) => {
    const fields = {};
    $(item).children().each((__, child) => {
      const field = child.name?.split(':').pop()?.toLowerCase();
      if (field && !fields[field]) fields[field] = $(child).text().trim();
    });
    const title = cleanHtmlSnippet(fields.title);
    const description = fields.description || fields.encoded || fields.content || '';
    const url = safeFeedUrl(fields.link || fields.guid, source.url);
    const companyName = fields.company || inferFeedCompany(title, description);
    const pubDate = fields.pubdate || fields.date || '';
    const status = fields.status || fields.state || '';
    const expiryDate = fields.expirydate || fields.deadline || fields.expires || '';
    const isActive = !/^(?:false|0|no)$/i.test(fields.isactive || '');
    if (!url || !title || !companyName || !isJobAnnouncement(title, description)) return;
    if (!isFreshFeedItem(pubDate)) return;
    listings.push({
      title,
      companyName,
      location: fields.location || locationFromText(`${title} ${description}`),
      description,
      detailUrl: url,
      pubDate,
      status,
      expiryDate,
      isActive,
      source,
    });
  });
  return listings;
};

export const normalizeNigerianFeedListing = (listing, now = new Date()) => {
  if (!listing || typeof listing !== 'object') return null;
  const title = cleanHtmlSnippet(listing.title);
  const companyName = cleanHtmlSnippet(listing.companyName || inferFeedCompany(title, listing.description));
  const description = cleanHtmlSnippet(listing.description);
  const source = listing.source;
  const location = cleanHtmlSnippet(listing.location || locationFromText(`${title} ${description}`));
  const sourceUrl = source?.url ? safeFeedUrl(listing.detailUrl || '', source.url) : '';
  if (!title || !companyName || !description || !sourceUrl
    || !isNigerianLocation(location)
    || !isJobAnnouncement(title, description)
    || !isIngestibleJobPosting({ ...listing, title, description })
    || !isFreshFeedItem(listing.pubDate, now)) return null;

  const sourceKey = createHash('sha256')
    .update(`${source.provider}:${sourceUrl.toLowerCase()}`)
    .digest('hex');
  const parsedPostedAt = listing.pubDate ? new Date(listing.pubDate) : null;
  const postedAt = parsedPostedAt && !Number.isNaN(parsedPostedAt.getTime()) ? parsedPostedAt : null;
  const workplaceType = /\bhybrid\b/i.test(`${title} ${description}`)
    ? 'hybrid'
    : /\bremote\b/i.test(`${title} ${description}`)
      ? 'remote'
      : 'on-site';
  const normalized = {
    sourceKey,
    source: 'aggregated',
    sourceProvider: source.provider,
    sourceName: source.sourceName,
    sourceUrl,
    isDirectPosting: false,
    isRemote: workplaceType === 'remote',
    isWorldwideRemote: workplaceType === 'remote'
      && /\b(worldwide|global(?:ly)?|anywhere|any location)\b/i.test(`${title} ${description}`),
    workplaceType,
    title,
    companyName,
    companySlug: companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    location,
    locationRestriction: location,
    excerpt: description.slice(0, 400),
    description,
    applicationLink: sourceUrl,
    jobType: /\bintern(ship)?\b/i.test(title) ? 'Internship'
      : /\bcontract\b/i.test(title) ? 'Contract'
        : /\bpart[- ]time\b/i.test(title) ? 'Part-Time'
          : workplaceType === 'remote' ? 'Remote' : 'Full-Time',
    ...(postedAt ? { postedAt, pubDate: postedAt } : {}),
    expiryDate: getJobPostingExpiryDate(listing),
    isApproved: true,
    isActive: true,
  };
  const qualified = { ...normalized, ...evaluateExternalJobQuality(normalized) };
  if (!isGeographicallyEligibleJob(qualified)) return null;
  return { ...qualified, ...deriveJobSignals(qualified) };
};

export const deduplicateLocalListings = (listings) => {
  const seenUrls = new Set();
  const seenRoles = new Set();
  return listings.filter((listing) => {
    if (!listing?.sourceUrl || !listing.title || !listing.companyName) return false;
    const urlKey = listing.sourceUrl.toLowerCase();
    const roleKey = [
      listing.title,
      listing.companyName,
      listing.location || '',
      listing.jobType || '',
    ].map((value) => String(value).trim().toLowerCase()).join('|');
    if (seenUrls.has(urlKey) || seenRoles.has(roleKey)) return false;
    seenUrls.add(urlKey);
    seenRoles.add(roleKey);
    return true;
  });
};

export const normalizeMyJobMagListing = (listing) => {
  if (!listing || typeof listing !== 'object') return null;
  const title = String(listing.title || '').trim();
  const companyName = String(listing.companyName || '').trim();
  const description = cleanHtmlSnippet(listing.description);
  const location = String(listing.location || 'Nigeria').trim();
  const listingUrl = detailUrl(listing.detailUrl || listing.sourceUrl || '', MYJOBMAG_TARGETS[0].url);
  if (!title || !companyName || !description || !listingUrl
    || !isNigerianLocation(location)
    || !isIngestibleJobPosting({ ...listing, title, description })) return null;

  const sourceKey = createHash('sha256').update(listingUrl.toLowerCase()).digest('hex');
  const sourceDate = listing.postedAt || listing.pubDate || listing.datePosted || listing.date;
  const parsedPostedAt = sourceDate ? new Date(sourceDate) : null;
  const postedAt = parsedPostedAt && !Number.isNaN(parsedPostedAt.getTime()) ? parsedPostedAt : null;
  const normalized = {
    sourceKey,
    source: 'aggregated',
    sourceProvider: 'myjobmag',
    sourceName: 'MyJobMag',
    sourceUrl: listingUrl,
    isDirectPosting: false,
    isRemote: false,
    isWorldwideRemote: false,
    workplaceType: 'on-site',
    title,
    companyName,
    companySlug: companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    location,
    locationRestriction: location,
    excerpt: description.slice(0, 400),
    description,
    applicationLink: listingUrl,
    jobType: 'Full-Time',
    ...(postedAt ? { postedAt, pubDate: postedAt } : {}),
    expiryDate: getJobPostingExpiryDate(listing),
    isApproved: true,
    isActive: true,
  };
  const qualified = { ...normalized, ...evaluateExternalJobQuality(normalized) };
  if (!isGeographicallyEligibleJob(qualified)) return null;
  return { ...qualified, ...deriveJobSignals(qualified) };
};

export const upsertLocalJobListings = async (
  listings,
  alertNewJobs = alertJobSeekersOfNewJobs,
) => {
  let upserted = 0;
  const newJobIds = [];
  const unsuppressedListings = await filterSuppressedJobListings(listings);
  for (const normalized of unsuppressedListings) {
    const { sourceKey, postedAt, ...fields } = normalized;
    try {
      const existing = await Job.findOne({ sourceUrl: fields.sourceUrl }).select('_id sourceKey');
      const update = {
        ...fields,
        lastSeenAt: new Date(),
        ...(existing?.sourceKey ? {} : { sourceKey }),
      };
      if (!existing && !await claimDailyIngestionSlot()) continue;
      const result = existing
        ? await Job.updateOne(
          { _id: existing._id },
          { $set: update },
          { runValidators: true },
        )
        : await Job.updateOne(
          { sourceKey },
          {
            $set: { ...update, sourceKey },
            $setOnInsert: postedAt ? { postedAt } : {},
          },
          { upsert: true, runValidators: true },
        );
      if (result.upsertedCount || result.modifiedCount) upserted += 1;
      const newJobId = getUpsertedJobId(result);
      if (newJobId && normalized.verificationStatus !== 'low_trust') newJobIds.push(newJobId);
    } catch (error) {
      if (error.code !== 11000) throw error;
      const duplicate = await Job.findOne({ sourceUrl: fields.sourceUrl }).select('_id');
      if (!duplicate) throw error;
      const retry = await Job.updateOne(
        { _id: duplicate._id },
        { $set: { ...fields, lastSeenAt: new Date() } },
        { runValidators: true },
      );
      if (retry.modifiedCount) upserted += 1;
    }
  }

  const uniqueNewJobIds = [...new Map(newJobIds.map((id) => [id.toString(), id])).values()];
  if (uniqueNewJobIds.length) await alertNewJobs(uniqueNewJobIds);
  return {
    upserted,
    newJobIds: uniqueNewJobIds,
    suppressed: listings.length - unsuppressedListings.length,
  };
};

export const ingestMyJobMagListings = async () => {
  const myJobMagListings = [];
  const feedListings = [];
  let hasMadeRequest = false;
  const waitBeforeRequest = async () => {
    if (hasMadeRequest) await new Promise((resolve) => setTimeout(resolve, REQUEST_DELAY_MS));
    hasMadeRequest = true;
  };

  for (const target of MYJOBMAG_TARGETS) {
    if (!isExternalSourceProviderEnabled('myjobmag')) break;
    let pageUrl = target.url;
    for (let pageNumber = 1; pageUrl && pageNumber <= MAX_PAGES_PER_TARGET; pageNumber += 1) {
      try {
        await waitBeforeRequest();
        const response = await axios.get(pageUrl, {
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'User-Agent': USER_AGENT,
          },
          timeout: REQUEST_TIMEOUT_MS,
          maxContentLength: 5 * 1024 * 1024,
          maxBodyLength: 5 * 1024 * 1024,
        });
        if (typeof response.data !== 'string') {
          throw new Error('MyJobMag returned an unexpected non-HTML response.');
        }
        const listings = parseMyJobMagListings(response.data, pageUrl, target.location || 'Nigeria');
        myJobMagListings.push(...listings);
        console.info(`MyJobMag ${target.category || target.location}: page ${pageNumber} parsed ${listings.length} listings.`);
        pageUrl = pageNumber < MAX_PAGES_PER_TARGET
          ? getMyJobMagNextPage(response.data, pageUrl)
          : '';
      } catch (error) {
        console.error(`MyJobMag ${target.category || target.location} page ${pageNumber} fetch failed:`, error.message);
        pageUrl = '';
      }
    }
  }

  for (const source of NIGERIAN_JOB_FEEDS) {
    if (!isExternalSourceProviderEnabled(source.provider)) continue;
    try {
      await waitBeforeRequest();
      const response = await axios.get(source.url, {
        headers: {
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
          'User-Agent': USER_AGENT,
        },
        timeout: REQUEST_TIMEOUT_MS,
        maxContentLength: 5 * 1024 * 1024,
        maxBodyLength: 5 * 1024 * 1024,
        responseType: 'text',
      });
      if (typeof response.data !== 'string') {
        throw new Error('The RSS endpoint returned an unexpected non-XML response.');
      }
      const listings = parseNigerianJobFeed(response.data, source);
      feedListings.push(...listings);
      console.info(`${source.sourceName}: parsed ${listings.length} recent job listings.`);
    } catch (error) {
      console.error(`${source.sourceName} feed fetch failed:`, error.message);
    }
  }

  const rawListings = [
    ...myJobMagListings.map((listing) => ({ ...listing, sourceProvider: 'myjobmag' })),
    ...feedListings.map((listing) => ({
      ...listing,
      sourceProvider: listing.source.provider,
    })),
  ];
  for (const listing of rawListings) {
    if (isIngestibleJobPosting(listing)) continue;
    const expiryDate = getJobPostingExpiryDate(listing);
    await markExistingJobObsolete({
      sourceUrl: listing.detailUrl,
      sourceProvider: listing.sourceProvider,
      status: expiryDate && expiryDate <= new Date() ? 'expired' : 'obsolete',
    });
  }

  const normalizedListings = deduplicateLocalListings([
    ...myJobMagListings.map(normalizeMyJobMagListing),
    ...feedListings.map((listing) => normalizeNigerianFeedListing(listing)),
  ].filter(Boolean));
  const { upserted } = await upsertLocalJobListings(normalizedListings);
  const fetched = myJobMagListings.length + feedListings.length;
  console.info(`Nigerian job ingestion: ${fetched} listings fetched, ${normalizedListings.length} unique eligible jobs, ${upserted} inserted or updated.`);
  return { fetched, upserted, unique: normalizedListings.length };
};

export const scheduleMyJobMagScrapes = () => {
  let isRunning = false;
  const run = async () => {
    if (isRunning) {
      console.info('MyJobMag scrape skipped because the previous run is still in progress.');
      return;
    }
    isRunning = true;
    try {
      await ingestMyJobMagListings();
    } catch (error) {
      console.error('MyJobMag ingestion failed:', error.message);
    } finally {
      isRunning = false;
    }
  };

  void run();
  setInterval(() => void run(), DAILY_INTERVAL_MS).unref();
  console.info('Nigerian job feeds and MyJobMag pages scheduled to run daily.');
};
