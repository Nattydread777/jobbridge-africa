import {
  AFRICA_COUNTRY_CODE_PATTERN,
  AFRICA_CITY_PATTERN,
  AFRICA_REGION_PATTERN,
  WORLDWIDE_PATTERN,
  buildEligibleJobFilter,
  buildEligibilityScopeFilter,
} from './jobSignals.js';
import { OBSOLETE_JOB_STATUSES } from './jobLifecycle.js';

export const DEFAULT_MAX_FEED_JOB_AGE_DAYS = 30;
export const getMaxFeedJobAgeDays = (value = process.env.JOB_MAX_AGE_DAYS) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_FEED_JOB_AGE_DAYS;
};
export const MAX_FEED_JOB_AGE_DAYS = getMaxFeedJobAgeDays();
export const EXTERNAL_JOB_SOURCES = ['himalayas', 'remotive', 'aggregated'];

export const buildFreshExternalJobDateFilter = (cutoff) => ({
  $or: [
    { postedAt: { $gte: cutoff } },
    {
      $and: [
        { postedAt: null },
        { createdAt: { $gte: cutoff } },
      ],
    },
    {
      $and: [
        { postedAt: null },
        { createdAt: null },
        { lastSeenAt: { $gte: cutoff } },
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
    {
      $and: [
        { postedAt: null },
        { createdAt: null },
        { lastSeenAt: { $lt: cutoff } },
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
  const feedFreshnessFilter = {
    $or: [
      { source: { $in: ['employer', null] } },
      {
        $and: [
          { source: { $in: EXTERNAL_JOB_SOURCES } },
          buildFreshExternalJobDateFilter(freshnessCutoff),
          { verificationStatus: { $ne: 'low_trust' } },
        ],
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
