import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Job from '../models/Job.js';
import { EXTERNAL_JOB_SOURCES } from '../utils/jobFilters.js';

export const SCRAPED_JOB_SOURCES = [
  ...new Set([
    ...EXTERNAL_JOB_SOURCES,
    'scraped',
    'external',
    'remote_api',
  ]),
];

export const getAfricaLagosDayBounds = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const year = Number(values.year);
  const month = Number(values.month) - 1;
  const day = Number(values.day);
  const lagosOffsetMs = 60 * 60 * 1000;
  const start = new Date(Date.UTC(year, month, day) - lagosOffsetMs);
  const end = new Date(Date.UTC(year, month, day + 1) - lagosOffsetMs);
  return {
    dayKey: `${values.year}-${values.month}-${values.day}`,
    start,
    end,
  };
};

const scrapedScope = () => ({
  source: { $in: SCRAPED_JOB_SOURCES },
  isDirectPosting: { $ne: true },
});

export const buildPreTodayScrapedJobFilter = (now = new Date()) => {
  const { start } = getAfricaLagosDayBounds(now);
  return {
    $and: [
      scrapedScope(),
      {
        $or: [
          { postedAt: { $lt: start } },
          {
            $and: [
              { postedAt: null },
              { createdAt: { $lt: start } },
            ],
          },
        ],
      },
    ],
  };
};

export const buildTodayScrapedJobFilter = (now = new Date()) => {
  const { start, end } = getAfricaLagosDayBounds(now);
  return {
    $and: [
      scrapedScope(),
      {
        $or: [
          { postedAt: { $gte: start, $lt: end } },
          {
            $and: [
              { postedAt: null },
              { createdAt: { $gte: start, $lt: end } },
            ],
          },
        ],
      },
    ],
  };
};

export const buildEmployerJobFilter = () => ({
  $or: [
    { source: 'employer' },
    {
      $and: [
        { source: null },
        { isDirectPosting: { $ne: false } },
      ],
    },
  ],
});

export const prunePreTodayScrapedJobs = async ({ execute = false, now = new Date() } = {}) => {
  const [employerCount, todayCount, preTodayCount] = await Promise.all([
    Job.countDocuments(buildEmployerJobFilter()),
    Job.countDocuments(buildTodayScrapedJobFilter(now)),
    Job.countDocuments(buildPreTodayScrapedJobFilter(now)),
  ]);

  const result = {
    mode: execute ? 'execute' : 'dry-run',
    employerJobsPreserved: employerCount,
    todayScrapedJobsPreserved: todayCount,
    preTodayScrapedJobsToDelete: preTodayCount,
    deletedCount: 0,
    remainingJobCount: null,
  };

  if (!execute) return result;

  const deletion = await Job.deleteMany(buildPreTodayScrapedJobFilter(now));
  result.deletedCount = deletion.deletedCount || 0;
  result.remainingJobCount = await Job.countDocuments({});
  return result;
};

const printResult = (result) => {
  console.info(`Prune mode: ${result.mode}`);
  console.info(`Employer jobs preserved: ${result.employerJobsPreserved}`);
  console.info(`Today's scraped jobs preserved: ${result.todayScrapedJobsPreserved}`);
  if (result.mode === 'dry-run') {
    console.info(`Pre-today scraped jobs that would be deleted: ${result.preTodayScrapedJobsToDelete}`);
    return;
  }
  console.info(`Pre-today scraped jobs deleted: ${result.deletedCount}`);
  console.info(`Remaining total job count: ${result.remainingJobCount}`);
};

export const run = async (argv = process.argv.slice(2)) => {
  const unexpectedArgs = argv.filter((argument) => argument !== '--execute');
  if (unexpectedArgs.length || argv.filter((argument) => argument === '--execute').length > 1) {
    throw new Error('Usage: node scripts/prunePreTodayScrapedJobs.js [--execute]');
  }

  await connectDB();
  try {
    const result = await prunePreTodayScrapedJobs({ execute: argv.includes('--execute') });
    printResult(result);
  } finally {
    await mongoose.disconnect();
  }
};

const isDirectExecution = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  run().catch((error) => {
    console.error(`Pre-today scraped-job prune failed: ${error.message}`);
    process.exitCode = 1;
  });
}
