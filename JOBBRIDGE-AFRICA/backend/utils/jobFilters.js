import {
  AFRICA_COUNTRY_CODE_PATTERN,
  AFRICA_CITY_PATTERN,
  AFRICA_REGION_PATTERN,
  WORLDWIDE_PATTERN,
  buildEligibleJobFilter,
  buildEligibilityScopeFilter,
} from './jobSignals.js';
import { OBSOLETE_JOB_STATUSES } from './jobLifecycle.js';

export const DEFAULT_MAX_FEED_JOB_AGE_DAYS = 14;
export const getMaxFeedJobAgeDays = (
  value = process.env.SCRAPED_JOB_MAX_AGE_DAYS ?? process.env.JOB_MAX_AGE_DAYS,
) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_FEED_JOB_AGE_DAYS;
};
export const MAX_FEED_JOB_AGE_DAYS = getMaxFeedJobAgeDays();
export const EXTERNAL_JOB_SOURCES = ['himalayas', 'remotive', 'aggregated'];

export const parseExternalSourceAllowlist = (
  value = process.env.JOB_EXTERNAL_SOURCE_ALLOWLIST,
) => {
  if (value === undefined || value === null || !String(value).trim()) return null;
  const entries = String(value).split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  if (!entries.length || entries.includes('*')) return null;
  if (entries.length === 1 && entries[0] === 'none') return [];
  return [...new Set(entries)];
};

export const isExternalSourceProviderEnabled = (
  provider,
  allowlist = parseExternalSourceAllowlist(),
) => {
  const normalizedProvider = String(provider || '').trim().toLowerCase();
  if (normalizedProvider === 'myjobmag'
    && String(process.env.ENABLE_MYJOBMAG).toLowerCase() !== 'true') return false;
  if (normalizedProvider.startsWith('workable:')
    && String(process.env.ENABLE_WORKABLE_ATS).toLowerCase() !== 'true') return false;
  if (allowlist === null) return true;
  return allowlist.some((entry) => (
    entry.endsWith('*')
      ? normalizedProvider.startsWith(entry.slice(0, -1))
      : normalizedProvider === entry
  ));
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const buildExternalSourceProviderFilter = (
  allowlist = parseExternalSourceAllowlist(),
) => {
  if (allowlist === null) return null;
  const exactProviders = allowlist.filter((entry) => !entry.endsWith('*'));
  const providerPrefixes = allowlist.filter((entry) => entry.endsWith('*'));
  const alternatives = [];
  if (exactProviders.length) alternatives.push({ sourceProvider: { $in: exactProviders } });
  alternatives.push(...providerPrefixes.map((entry) => ({
    sourceProvider: { $regex: `^${escapeRegex(entry.slice(0, -1))}` },
  })));
  return alternatives.length ? { $or: alternatives } : { sourceProvider: { $in: [] } };
};

export const buildFreshExternalJobDateFilter = (cutoff) => ({
  $or: [
    { postedAt: { $gte: cutoff } },
    {
      $and: [
        { postedAt: null },
        { createdAt: { $gte: cutoff } },
      ],
    },
  ],
});

export const buildStaleExternalJobDateFilter = (cutoff) => ({
  $or: [
    { postedAt: { $lt: cutoff } },
    {
      $and: [
        { postedAt: null },
        { createdAt: { $lt: cutoff } },
      ],
    },
  ],
});
const obsoleteStatusOptions = OBSOLETE_JOB_STATUSES.join('|');
const obsoleteStatusPattern = new RegExp(
  `^(?:${obsoleteStatusOptions})(?:\\s*[,/;|]\\s*(?:${obsoleteStatusOptions}))*$`,
  'i',
);

export const buildActiveJobFilter = (now = new Date()) => {
  const freshnessCutoff = new Date(now.getTime() - MAX_FEED_JOB_AGE_DAYS * 24 * 60 * 60 * 1000);
  const externalProviderFilter = buildExternalSourceProviderFilter();
  const externalConditions = [
    { source: { $in: EXTERNAL_JOB_SOURCES } },
    buildFreshExternalJobDateFilter(freshnessCutoff),
    { verificationStatus: { $ne: 'low_trust' } },
  ];
  if (externalProviderFilter) externalConditions.push(externalProviderFilter);
  const feedFreshnessFilter = {
    $or: [
      { source: { $in: ['employer', null] } },
      {
        $and: externalConditions,
      },
    ],
  };

  return {
    $and: [
      {
        $or: [
          { expiryDate: { $gt: now } },
          { expiryDate: null },
        ],
      },
      { isApproved: { $ne: false } },
      { isActive: { $ne: false } },
      {
        status: {
          $nin: OBSOLETE_JOB_STATUSES,
          $not: obsoleteStatusPattern,
        },
      },
      feedFreshnessFilter,
    ],
  };
};

export const buildEligibleActiveJobFilter = (languages = [], now = new Date()) => ({
  $and: [
    buildActiveJobFilter(now),
    buildEligibleJobFilter(languages),
  ],
});

export const buildJobScopeFilter = (scope) => {
  if (scope === 'local') {
    return {
      $and: [
        {
          $or: [
            { workplaceType: { $in: ['hybrid', 'on-site'] } },
            { workplaceType: { $exists: false } },
          ],
        },
        { workplaceType: { $ne: 'remote' } },
        { isRemote: { $ne: true } },
        { isWorldwideRemote: { $ne: true } },
        { jobType: { $ne: 'Remote' } },
        { eligibilityScope: { $ne: 'worldwide' } },
        {
          $nor: [
            { location: { $regex: WORLDWIDE_PATTERN, $options: 'i' } },
            { locationRestriction: { $regex: WORLDWIDE_PATTERN, $options: 'i' } },
          ],
        },
        {
          $or: ['location', 'locationRestriction'].flatMap((field) => [
            { [field]: { $regex: AFRICA_REGION_PATTERN, $options: 'i' } },
            { [field]: { $regex: AFRICA_CITY_PATTERN, $options: 'i' } },
            { [field]: { $regex: AFRICA_COUNTRY_CODE_PATTERN, $options: 'i' } },
          ]),
        },
      ],
    };
  }

  if (scope === 'remote') {
    return {
      $and: [
        {
          $or: [
            { isRemote: true },
            { isWorldwideRemote: true },
            { workplaceType: 'remote' },
            { jobType: 'Remote' },
          ],
        },
        {
          $or: [
            buildEligibilityScopeFilter('worldwide'),
            buildEligibilityScopeFilter('africa_friendly'),
          ],
        },
      ],
    };
  }

  return null;
};
