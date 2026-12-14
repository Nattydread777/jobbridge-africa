import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import Job from '../models/Job.js';
import JobDigestDelivery from '../models/JobDigestDelivery.js';
import User from '../models/userModel.js';
import {
  createJobAlertUnsubscribeUrl,
  createJobAlertUnsubscribeApiUrl,
  sendJobDigestEmail,
} from './emailService.js';
import { rankJobsForUser, isRecommendationProfileReady } from './jobRecommendationService.js';
import { buildEligibleActiveJobFilter } from '../utils/jobFilters.js';

const DIGEST_INTERVAL_MS = 15 * 60 * 1000;
const LOCK_DURATION_MS = 10 * 60 * 1000;
const MIN_DIGEST_MATCH_SCORE = 0.6;
const MIN_TARGET_ROLE_MATCH_SCORE = 0.6;
const MAX_DIGEST_CANDIDATES = 500;
const MAX_DIGEST_JOBS_PER_EMAIL = 20;
const frequencyIntervals = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

const privateUserFields = [
  '-password',
  '+jobAlertPreferences.unsubscribeVersion',
  '+jobAlertPreferences.lastDigestAt',
  '+jobAlertPreferences.lastDigestCheckAt',
  '+jobAlertPreferences.welcomeDigestSentAt',
  '+jobAlertPreferences.digestLockToken',
  '+jobAlertPreferences.digestLockUntil',
].join(' ');

export const isDigestDue = (preferences, now = new Date(), forceWelcome = false) => {
  if (forceWelcome && !preferences?.welcomeDigestSentAt) return true;
  const frequency = preferences?.frequency || 'daily';
  const interval = frequencyIntervals[frequency] || frequencyIntervals.daily;
  const lastCheckedAt = preferences?.lastDigestAt || preferences?.lastDigestCheckAt;
  const lastCheckedMilliseconds = new Date(lastCheckedAt).getTime();
  return !lastCheckedAt
    || Number.isNaN(lastCheckedMilliseconds)
    || now.getTime() - lastCheckedMilliseconds >= interval;
};

const hasDueDeliveryRetry = async (userId, now) => {
  const staleSendingCutoff = new Date(now.getTime() - LOCK_DURATION_MS);
  return Boolean(await JobDigestDelivery.exists({
    userId,
    $or: [
      { status: 'failed', nextAttemptAt: { $lte: now } },
      { status: 'sending', updatedAt: { $lte: staleSendingCutoff } },
    ],
  }));
};

export const createUnsubscribeToken = (user) => {
  const preferences = user.jobAlertPreferences || {};
  const version = preferences.unsubscribeVersion;
  if (!version) throw new Error('Job alert unsubscribe version is missing.');
  return jwt.sign(
    { purpose: 'job-alert-unsubscribe', version },
    process.env.JOB_ALERT_UNSUBSCRIBE_SECRET || process.env.JWT_SECRET,
    { subject: String(user._id) },
  );
};

export const selectPersonalizedDigestJobs = (user, jobs) => {
  const matches = rankJobsForUser(user, jobs)
    .filter(({ score, fit_context: fitContext }) => (
      score >= MIN_DIGEST_MATCH_SCORE
      || fitContext.target_role.score >= MIN_TARGET_ROLE_MATCH_SCORE
    ));
  const targetRoles = user.workPreferences?.targetRoles || [];
  if (!targetRoles.length) return matches;

  const prioritized = [];
  const selectedMatches = new Set();
  const coveredRoles = new Set();
  for (const targetRole of targetRoles) {
    const roleKey = String(targetRole).trim().toLowerCase();
    if (!roleKey || coveredRoles.has(roleKey)) continue;
    const candidate = matches.find((candidateMatch) => (
      !selectedMatches.has(candidateMatch)
      && candidateMatch.fit_context.target_role.matches.some((match) => (
        match.role === targetRole && match.score >= MIN_TARGET_ROLE_MATCH_SCORE
      ))
    ));
    if (!candidate) continue;

    prioritized.push(candidate);
    selectedMatches.add(candidate);
    candidate.fit_context.target_role.matches
      .filter(({ score }) => score >= MIN_TARGET_ROLE_MATCH_SCORE)
      .forEach(({ role }) => coveredRoles.add(String(role).trim().toLowerCase()));
  }

  return [...prioritized, ...matches.filter((match) => !selectedMatches.has(match))];
};

export const getDigestSkipReason = (user) => {
  if (!user) return 'user-not-found';
  if (user.role !== 'job_seeker') return 'not-job-seeker';
  if (user.emailVerified !== true) return 'email-unverified';
  if (!user.jobAlertPreferences?.enabled) return 'alerts-disabled';
  if (!isRecommendationProfileReady(user)) return 'profile-incomplete';
  return null;
};

const recommendationJobsFor = async (user, jobIds) => {
  const filters = [buildEligibleActiveJobFilter(user.languages)];
  if (Array.isArray(jobIds)) filters.push({ _id: { $in: jobIds } });
  const jobs = await Job.find({
    $and: filters,
  }).sort({ lastSeenAt: -1, createdAt: -1 }).limit(
    Array.isArray(jobIds) ? Math.min(jobIds.length, MAX_DIGEST_CANDIDATES) : MAX_DIGEST_CANDIDATES,
  );
  return selectPersonalizedDigestJobs(user, jobs);
};

const claimDigestLock = async (userId, lockToken, now) => User.findOneAndUpdate(
  {
    _id: userId,
    role: 'job_seeker',
    emailVerified: true,
    'jobAlertPreferences.enabled': true,
    $or: [
      { 'jobAlertPreferences.digestLockUntil': { $exists: false } },
      { 'jobAlertPreferences.digestLockUntil': null },
      { 'jobAlertPreferences.digestLockUntil': { $lt: now } },
    ],
  },
  {
    $set: {
      'jobAlertPreferences.digestLockToken': lockToken,
      'jobAlertPreferences.digestLockUntil': new Date(now.getTime() + LOCK_DURATION_MS),
    },
  },
  { new: true },
).select(privateUserFields);

const releaseDigestLock = async (userId, lockToken, updates = {}) => {
  await User.updateOne(
    { _id: userId, 'jobAlertPreferences.digestLockToken': lockToken },
    {
      $set: {
        ...updates,
        'jobAlertPreferences.digestLockToken': null,
        'jobAlertPreferences.digestLockUntil': null,
      },
    },
  );
};

const loadEligibleDigestJobs = async (user, matches, now) => {
  const jobIds = matches.map(({ job }) => job._id);
  const deliveries = await JobDigestDelivery.find({
    userId: user._id,
    jobId: { $in: jobIds },
  }).select('jobId status nextAttemptAt updatedAt attempts');
  const byJobId = new Map(deliveries.map((delivery) => [String(delivery.jobId), delivery]));
  return matches.filter(({ job }) => {
    const delivery = byJobId.get(String(job._id));
    if (!delivery) return true;
    if (delivery.status === 'sent') return false;
    if (delivery.status === 'sending' && now.getTime() - delivery.updatedAt.getTime() < LOCK_DURATION_MS) {
      return false;
    }
    return !delivery.nextAttemptAt || delivery.nextAttemptAt <= now;
  }).slice(0, MAX_DIGEST_JOBS_PER_EMAIL);
};

const reserveDeliveries = async (user, jobs) => {
  if (!jobs.length) return;
  await JobDigestDelivery.bulkWrite(jobs.map(({ job, score }) => ({
    updateOne: {
      filter: { userId: user._id, jobId: job._id },
      update: {
        $set: {
          status: 'sending',
          frequency: user.jobAlertPreferences.frequency,
          matchScore: score,
          lastError: '',
          nextAttemptAt: null,
        },
        $setOnInsert: { userId: user._id, jobId: job._id },
        $inc: { attempts: 1 },
      },
      upsert: true,
    },
  })));
};

const markDeliveryFailure = async (user, jobs, error) => {
  const records = await JobDigestDelivery.find({
    userId: user._id,
    jobId: { $in: jobs.map(({ job }) => job._id) },
  }).select('jobId attempts');
  const attempts = new Map(records.map((record) => [String(record.jobId), record.attempts]));
  const now = new Date();
  await JobDigestDelivery.bulkWrite(jobs.map(({ job }) => {
    const delay = Math.min(7 * 24 * 60 * 60 * 1000, 60 * 60 * 1000 * (2 ** Math.max(0, (attempts.get(String(job._id)) || 1) - 1)));
    return {
      updateOne: {
        filter: { userId: user._id, jobId: job._id },
        update: {
          $set: {
            status: 'failed',
            lastError: String(error.message || 'Email delivery failed').slice(0, 500),
            nextAttemptAt: new Date(now.getTime() + delay),
          },
        },
      },
    };
  }));
};

export const deliverJobDigestForUser = async (userId, { forceWelcome = false, jobIds } = {}) => {
  const user = await User.findById(userId).select(privateUserFields);
  const skipReason = getDigestSkipReason(user);
  if (skipReason) {
    if (skipReason === 'email-unverified') {
      console.info(`Job digest skipped for user ${userId}: email is not verified.`);
    }
    return { sent: false, reason: skipReason };
  }

  const now = new Date();
  const digestDue = isDigestDue(user.jobAlertPreferences, now, forceWelcome);
  if (!digestDue && !await hasDueDeliveryRetry(user._id, now)) {
    return { sent: false, reason: 'not-due' };
  }
  const lockToken = randomUUID();
  const lockedUser = await claimDigestLock(user._id, lockToken, now);
  if (!lockedUser) return { sent: false, reason: 'already-locked' };

  try {
    if (!lockedUser.jobAlertPreferences.unsubscribeVersion) {
      lockedUser.jobAlertPreferences.unsubscribeVersion = randomUUID().replace(/-/g, '');
      await lockedUser.save();
    }
    const matches = await recommendationJobsFor(lockedUser, jobIds);
    const jobsToSend = await loadEligibleDigestJobs(lockedUser, matches, now);
    if (!jobsToSend.length) {
      await releaseDigestLock(lockedUser._id, lockToken, {
        'jobAlertPreferences.lastDigestCheckAt': now,
      });
      return { sent: false, reason: 'no-new-matches' };
    }

    const stillSubscribed = await User.exists({
      _id: lockedUser._id,
      'jobAlertPreferences.enabled': true,
      'jobAlertPreferences.unsubscribeVersion': lockedUser.jobAlertPreferences.unsubscribeVersion,
    });
    if (!stillSubscribed) {
      await releaseDigestLock(lockedUser._id, lockToken, {
        'jobAlertPreferences.lastDigestCheckAt': now,
      });
      return { sent: false, reason: 'preferences-changed' };
    }

    await reserveDeliveries(lockedUser, jobsToSend);
    const isWelcome = !lockedUser.jobAlertPreferences.welcomeDigestSentAt;
    const unsubscribeToken = createUnsubscribeToken(lockedUser);
    try {
      await sendJobDigestEmail({
        recipient: lockedUser.email,
        name: lockedUser.name,
        jobs: jobsToSend,
        unsubscribeUrl: createJobAlertUnsubscribeUrl(unsubscribeToken),
        listUnsubscribeUrl: createJobAlertUnsubscribeApiUrl(unsubscribeToken),
        context: isWelcome
          ? 'Welcome to JobBridge Africa. These roles are a starting point based on the profile details you shared.'
          : 'New roles matching your profile and saved work preferences are now available.',
      });
    } catch (error) {
      await markDeliveryFailure(lockedUser, jobsToSend, error);
      console.error(`Job digest delivery failed for user ${lockedUser._id}:`, error.message);
      await releaseDigestLock(lockedUser._id, lockToken, {
        'jobAlertPreferences.lastDigestCheckAt': now,
      });
      return { sent: false, reason: 'delivery-failed' };
    }

    await JobDigestDelivery.updateMany(
      { userId: lockedUser._id, jobId: { $in: jobsToSend.map(({ job }) => job._id) } },
      { $set: { status: 'sent', sentAt: new Date(), nextAttemptAt: null, lastError: '' } },
    );
    await releaseDigestLock(lockedUser._id, lockToken, {
      'jobAlertPreferences.lastDigestAt': now,
      'jobAlertPreferences.lastDigestCheckAt': now,
      ...(isWelcome ? { 'jobAlertPreferences.welcomeDigestSentAt': now } : {}),
    });
    return { sent: true, count: jobsToSend.length };
  } catch (error) {
    await releaseDigestLock(lockedUser._id, lockToken, {
      'jobAlertPreferences.lastDigestCheckAt': now,
    });
    throw error;
  }
};

export const alertJobSeekersOfNewJobs = async (jobIds) => {
  const newJobIds = [...new Set((jobIds || []).filter(Boolean).map(String))];
  if (!newJobIds.length) return { checked: 0, sent: 0, failed: 0 };

  let optedInUsers;
  try {
    optedInUsers = await User.find({
      role: 'job_seeker',
      emailVerified: true,
      'jobAlertPreferences.enabled': true,
    }).select('_id');
  } catch (error) {
    console.error('Could not load opted-in seekers for new-job alerts:', error.message);
    return { checked: 0, sent: 0, failed: 1 };
  }

  let sent = 0;
  let failed = 0;
  const skipped = optedInUsers.length ? {} : { 'no-verified-opted-in-seekers': 1 };
  for (const user of optedInUsers) {
    try {
      const result = await deliverJobDigestForUser(user._id, { jobIds: newJobIds });
      if (result.sent) sent += 1;
      else if (result.reason === 'delivery-failed') failed += 1;
      else skipped[result.reason] = (skipped[result.reason] || 0) + 1;
    } catch (error) {
      failed += 1;
      console.error(`New-job alert failed for user ${user._id}:`, error.message);
    }
  }
  console.info('New-job alert dispatch completed', {
    jobs: newJobIds.length,
    checked: optedInUsers.length,
    sent,
    failed,
    skipped,
  });
  return { checked: optedInUsers.length, sent, failed };
};

let schedulerRunning = false;

export const runScheduledJobDigests = async () => {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    const users = await User.find({
      role: 'job_seeker',
      emailVerified: true,
      'jobAlertPreferences.enabled': true,
    })
      .select('_id')
      .sort({ 'jobAlertPreferences.lastDigestCheckAt': 1 });
    let sent = 0;
    let failed = 0;
    const skipped = users.length ? {} : { 'no-verified-opted-in-seekers': 1 };
    for (const user of users) {
      try {
        const result = await deliverJobDigestForUser(user._id);
        if (result.sent) sent += 1;
        else if (result.reason === 'delivery-failed') failed += 1;
        else skipped[result.reason] = (skipped[result.reason] || 0) + 1;
      } catch (error) {
        failed += 1;
        console.error(`Scheduled job digest failed for user ${user._id}:`, error.message);
      }
    }
    console.info('Scheduled job digest run completed', {
      checked: users.length,
      sent,
      failed,
      skipped,
    });
    return { checked: users.length, sent, failed, skipped };
  } finally {
    schedulerRunning = false;
  }
};

export const scheduleJobDigests = () => {
  void runScheduledJobDigests().catch((error) => {
    console.error('Job digest scheduler failed:', error.message);
  });
  const timer = setInterval(() => {
    void runScheduledJobDigests().catch((error) => {
      console.error('Job digest scheduler failed:', error.message);
    });
  }, DIGEST_INTERVAL_MS);
  timer.unref?.();
  return timer;
};
