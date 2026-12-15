import JobIngestionCounter from '../models/JobIngestionCounter.js';

export const DEFAULT_DAILY_INGESTED_JOBS = 10;
export const DEFAULT_DAILY_BURST_JOBS = 25;
export const INGESTION_DAY_TIME_ZONE = 'Africa/Lagos';

const positiveInteger = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const getDailyIngestionLimit = ({
  normalLimit = process.env.MAX_DAILY_INGESTED_JOBS,
  burstLimit = process.env.MAX_DAILY_BURST_JOBS,
  allowBurst = process.env.ALLOW_DAILY_CAP_BURST,
} = {}) => (
  String(allowBurst).toLowerCase() === 'true'
    ? positiveInteger(burstLimit, DEFAULT_DAILY_BURST_JOBS)
    : positiveInteger(normalLimit, DEFAULT_DAILY_INGESTED_JOBS)
);

export const getIngestionDayKey = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: INGESTION_DAY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export const claimDailyIngestionSlot = async (now = new Date()) => {
  const dayKey = getIngestionDayKey(now);
  const limit = getDailyIngestionLimit();
  const update = {
    $inc: { count: 1 },
    $setOnInsert: {
      dayKey,
      expiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    },
  };
  const options = { upsert: true, new: true, setDefaultsOnInsert: true };
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const counter = await JobIngestionCounter.findOneAndUpdate(
        { dayKey, count: { $lt: limit } },
        update,
        options,
      );
      return Boolean(counter);
    } catch (error) {
      if (error.code !== 11000 || attempt === 2) throw error;
    }
  }
  return false;
};
