export const OBSOLETE_JOB_STATUSES = [
  'closed',
  'expired',
  'inactive',
  'draft',
  'rejected',
  'filled',
  'archived',
  'paused',
  'obsolete',
  'removed',
  'deleted',
  'cancelled',
  'canceled',
];

export const POSTING_DAY_TIME_ZONE = 'Africa/Lagos';

export const getPostingDate = (posting) => {
  const rawValue = posting?.postedAt
    ?? posting?.pubDate
    ?? posting?.publication_date
    ?? posting?.publishedAt
    ?? posting?.published_at
    ?? posting?.postedDate
    ?? posting?.date
    ?? posting?.createdAt;
  if (rawValue === undefined || rawValue === null || rawValue === '') return null;
  const numericValue = typeof rawValue === 'number'
    || (typeof rawValue === 'string' && /^\d+$/.test(rawValue))
    ? Number(rawValue)
    : null;
  const dateValue = numericValue === null
    ? rawValue
    : numericValue < 1e12 ? numericValue * 1000 : numericValue;
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const getPostingDayKey = (date, timeZone = POSTING_DAY_TIME_ZONE) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export const isSamePostingDay = (posting, now = new Date()) => {
  const postedAt = getPostingDate(posting);
  return Boolean(postedAt && getPostingDayKey(postedAt) === getPostingDayKey(now));
};

const OBSOLETE_STATUS_SET = new Set(OBSOLETE_JOB_STATUSES);
const CLOSED_ANNOUNCEMENT_PATTERN = /\b(?:no longer accepting applications|applications? (?:are )?(?:closed|no longer accepted)|application deadline has passed|(?:job|role|position|vacancy) (?:has been )?(?:closed|filled|expired|removed|cancelled|canceled)|(?:job|role|position|vacancy) is (?:closed|filled|expired|obsolete))\b/i;

export const getJobPostingExpiryDate = (posting) => {
  const rawValue = posting?.expiryDate
    ?? posting?.expiry_date
    ?? posting?.validThrough
    ?? posting?.deadline
    ?? posting?.applicationDeadline
    ?? posting?.application_deadline
    ?? posting?.expires_at
    ?? posting?.valid_through
    ?? posting?.deadlineDate
    ?? posting?.endDate
    ?? posting?.end_date;
  if (rawValue === undefined || rawValue === null || rawValue === '') return null;
  const numericValue = typeof rawValue === 'number'
    || (typeof rawValue === 'string' && /^\d+$/.test(rawValue))
    ? Number(rawValue)
    : null;
  const dateValue = numericValue === null
    ? rawValue
    : numericValue < 1e12 ? numericValue * 1000 : numericValue;
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const isObsoleteJobPosting = (posting) => {
  if (!posting || typeof posting !== 'object') return false;
  const activeFlag = posting.isActive ?? posting.is_active ?? posting.active;
  const closedFlag = posting.isClosed ?? posting.is_closed ?? posting.closed;
  const expiredFlag = posting.isExpired ?? posting.is_expired ?? posting.expired;
  const obsoleteFlag = posting.isObsolete ?? posting.obsolete ?? posting.deleted ?? posting.removed;
  const activeValue = String(activeFlag ?? '').toLowerCase();
  const closedValue = String(closedFlag ?? '').toLowerCase();
  const expiredValue = String(expiredFlag ?? '').toLowerCase();
  const obsoleteValue = String(obsoleteFlag ?? '').toLowerCase();
  if (posting.isActive === false || posting.is_active === false || posting.active === false
    || posting.isClosed === true || posting.closed === true
    || posting.is_closed === true
    || posting.isExpired === true || posting.expired === true
    || posting.is_expired === true
    || posting.isObsolete === true || posting.obsolete === true
    || posting.deleted === true || posting.removed === true
    || ['false', '0', 'no', 'inactive'].includes(activeValue)
    || ['true', '1', 'yes'].includes(closedValue)
    || ['true', '1', 'yes'].includes(expiredValue)
    || ['true', '1', 'yes'].includes(obsoleteValue)) return true;

  const status = String(posting.status || posting.state || posting.jobStatus || posting.job_status || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  return OBSOLETE_STATUS_SET.has(status)
    || status.split(/[,\/;|]+/).some((state) => OBSOLETE_STATUS_SET.has(state.trim()))
    || /^(?:closed|expired|inactive|filled|archived|paused|obsolete|removed|deleted|cancelled|canceled)(?:\s+job|\s+posting)?$/.test(status)
    || /^(?:no longer accepting applications|applications closed|application closed|not accepting applications)$/.test(status);
};

export const hasObsoleteJobAnnouncement = (posting) => {
  const text = [
    posting?.title,
    posting?.status,
    posting?.description,
    posting?.excerpt,
  ].filter(Boolean).join(' ');
  return CLOSED_ANNOUNCEMENT_PATTERN.test(text);
};

export const isIngestibleJobPosting = (posting, now = new Date()) => {
  const expiryDate = getJobPostingExpiryDate(posting);
  return !isObsoleteJobPosting(posting)
    && !hasObsoleteJobAnnouncement(posting)
    && (!expiryDate || expiryDate.getTime() > now.getTime());
};
