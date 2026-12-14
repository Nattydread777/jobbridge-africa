import Job from '../models/Job.js';
import JobIngestionSuppression from '../models/JobIngestionSuppression.js';
import { OBSOLETE_JOB_STATUSES } from '../utils/jobLifecycle.js';
import {
  buildExternalSourceProviderFilter,
  buildStaleExternalJobDateFilter,
  EXTERNAL_JOB_SOURCES,
  isExternalSourceProviderEnabled,
  MAX_FEED_JOB_AGE_DAYS,
} from '../utils/jobFilters.js';

const JOB_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const JOB_SUPPRESSION_DURATION_MS = 90 * 24 * 60 * 60 * 1000;
const FEED_FRESHNESS_MS = MAX_FEED_JOB_AGE_DAYS * 24 * 60 * 60 * 1000;
const FEED_SOURCES = EXTERNAL_JOB_SOURCES;

export const buildObsoleteJobFilter = (now = new Date()) => {
  const staleCutoff = new Date(now.getTime() - FEED_FRESHNESS_MS);
  const obsoleteStatusOptions = OBSOLETE_JOB_STATUSES.join('|');
  const obsoleteStatusPattern = new RegExp(
    `^(?:${obsoleteStatusOptions})(?:\\s*[,/;|]\\s*(?:${obsoleteStatusOptions}))*$`,
    'i',
  );
  const enabledProviderFilter = buildExternalSourceProviderFilter();
  const staleExternalConditions = [
    { source: { $in: FEED_SOURCES } },
    ...(enabledProviderFilter ? [enabledProviderFilter] : []),
    {
      $or: [
        { isActive: false },
        { verificationStatus: 'low_trust' },
        { status: { $in: [...OBSOLETE_JOB_STATUSES, obsoleteStatusPattern] } },
        buildStaleExternalJobDateFilter(staleCutoff),
      ],
    },
  ];
  return {
    $or: [
      { expiryDate: { $type: 'date', $lte: now } },
      { $and: staleExternalConditions },
    ],
  };
};

const getSuppressionReason = (job, now) => {
  if (job.expiryDate && new Date(job.expiryDate) <= now) return 'expired';
  if (OBSOLETE_JOB_STATUSES.includes(String(job.status || '').toLowerCase())) return 'obsolete';
  if (job.verificationStatus === 'low_trust') return 'low_trust';
  if (job.isActive === false) return 'inactive';
  return 'stale';
};

export const cleanupObsoleteJobs = async (now = new Date()) => {
  const candidates = await Job.find(buildObsoleteJobFilter(now))
    .select('_id source sourceKey sourceProvider sourceUrl expiryDate status isActive verificationStatus')
    .lean();
  if (!candidates.length) return { deleted: 0, suppressed: 0 };

  const externalCandidates = candidates.filter((job) => (
    FEED_SOURCES.includes(job.source) && job.sourceKey
  ));
  if (externalCandidates.length) {
    const expiresAt = new Date(now.getTime() + JOB_SUPPRESSION_DURATION_MS);
    await JobIngestionSuppression.bulkWrite(
      externalCandidates.map((job) => ({
        updateOne: {
          filter: { sourceKey: job.sourceKey },
          update: {
            $set: {
              sourceProvider: job.sourceProvider || '',
              sourceUrl: job.sourceUrl || '',
              reason: getSuppressionReason(job, now),
              expiresAt,
            },
            $setOnInsert: { sourceKey: job.sourceKey },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  const deletion = await Job.deleteMany({
    _id: { $in: candidates.map(({ _id }) => _id) },
  });
  const deleted = deletion.deletedCount || 0;
  if (deleted) {
    console.info(`Job cleanup deleted ${deleted} expired or obsolete listings; ${externalCandidates.length} feed identities are suppressed from re-ingestion.`);
  }
  return { deleted, suppressed: externalCandidates.length };
};

export const markExistingJobObsolete = async ({
  sourceKey,
  sourceUrl,
  sourceProvider,
  status = 'obsolete',
}) => {
  const identity = sourceKey
    ? { sourceKey }
    : sourceUrl
      ? { sourceUrl }
      : null;
  if (!identity) return { matchedCount: 0, modifiedCount: 0 };

  return Job.updateOne({
    ...identity,
    source: { $in: FEED_SOURCES },
    ...(sourceProvider ? { sourceProvider } : {}),
  }, {
    $set: { isActive: false, status },
  });
};

export const filterSuppressedJobListings = async (listings, now = new Date()) => {
  const enabledListings = listings.filter((listing) => (
    listing && isExternalSourceProviderEnabled(listing.sourceProvider)
  ));
  const sourceKeys = [...new Set(
    enabledListings.map(({ sourceKey }) => sourceKey).filter(Boolean),
  )];
  if (!sourceKeys.length) return enabledListings;

  const suppressions = await JobIngestionSuppression.find({
    sourceKey: { $in: sourceKeys },
    expiresAt: { $gt: now },
  }).select('sourceKey').lean();
  const suppressedKeys = new Set(suppressions.map(({ sourceKey }) => sourceKey));
  return enabledListings.filter((listing) => !listing.sourceKey || !suppressedKeys.has(listing.sourceKey));
};

export const scheduleJobCleanup = () => {
  let isRunning = false;
  const run = async () => {
    if (isRunning) {
      console.info('Job cleanup skipped because the previous run is still in progress.');
      return;
    }
    isRunning = true;
    try {
      await cleanupObsoleteJobs();
    } catch (error) {
      console.error('Job cleanup failed:', error.message);
    } finally {
      isRunning = false;
    }
  };

  const initialRun = run();
  setInterval(() => void run(), JOB_CLEANUP_INTERVAL_MS).unref();
  console.info('Expired and obsolete job cleanup scheduled hourly.');
  return initialRun;
};
