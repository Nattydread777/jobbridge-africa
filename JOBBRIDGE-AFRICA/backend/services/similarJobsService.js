import Application from '../models/Application.js';
import Job from '../models/Job.js';
import { buildEligibleActiveJobFilter } from '../utils/jobFilters.js';
import {
  createJobAlertUnsubscribeApiUrl,
  createJobAlertUnsubscribeUrl,
  sendSimilarJobsEmail,
} from './emailService.js';
import {
  createUnsubscribeToken,
  selectPersonalizedDigestJobs,
} from './jobDigestService.js';
import { isRecommendationProfileReady } from './jobRecommendationService.js';

export const sendSimilarJobsAfterApplication = async ({ applicant, appliedJobId }) => {
  if (!applicant || applicant.role !== 'job_seeker') {
    return { sent: false, reason: 'not-job-seeker' };
  }
  if (applicant.emailVerified !== true) return { sent: false, reason: 'email-unverified' };
  if (applicant.jobAlertPreferences?.enabled !== true) {
    return { sent: false, reason: 'alerts-disabled' };
  }
  if (!isRecommendationProfileReady(applicant)) {
    return { sent: false, reason: 'profile-incomplete' };
  }

  const applications = await Application.find({ applicant: applicant._id }).select('job');
  const appliedJobIds = [...new Set([
    String(appliedJobId),
    ...applications.map(({ job }) => String(job?._id || job)),
  ])];
  const candidateJobs = await Job.find({
    $and: [
      buildEligibleActiveJobFilter(applicant.languages),
      { _id: { $nin: appliedJobIds } },
    ],
  }).sort({ lastSeenAt: -1, createdAt: -1 }).limit(200);
  const matches = selectPersonalizedDigestJobs(applicant, candidateJobs).slice(0, 5);
  if (!matches.length) return { sent: false, reason: 'no-similar-matches' };

  const unsubscribeToken = createUnsubscribeToken(applicant);
  await sendSimilarJobsEmail({
    recipient: applicant.email,
    name: applicant.name,
    jobs: matches,
    unsubscribeUrl: createJobAlertUnsubscribeUrl(unsubscribeToken),
    listUnsubscribeUrl: createJobAlertUnsubscribeApiUrl(unsubscribeToken),
  });
  return { sent: true, count: matches.length };
};
