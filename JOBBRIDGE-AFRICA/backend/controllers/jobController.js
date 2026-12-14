import asyncHandler from 'express-async-handler';
import mongoose from 'mongoose';
import Job from '../models/Job.js';
import JobOutboundClick from '../models/JobOutboundClick.js';
import User from '../models/userModel.js';
import JobReport from '../models/JobReport.js';
import {
  buildFreshExternalJobDateFilter,
  buildActiveJobFilter,
  buildEligibleActiveJobFilter,
  buildJobScopeFilter,
} from '../utils/jobFilters.js';
import {
  createResponseCacheKey,
  getOrLoadCachedResponse,
} from '../utils/responseCache.js';
import {
  africaRelevanceExpression,
  buildEligibleJobFilter,
  buildEligibilityScopeFilter,
  buildTimezonePolicyFilter,
  deriveJobSignals,
  isEligibleJobForUser,
} from '../utils/jobSignals.js';
import { extractSalaryCurrency } from '../utils/salary.js';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizeDeduplicationField = (field) => ({
  $toLower: {
    $trim: {
      input: {
        $convert: {
          input: `$${field}`,
          to: 'string',
          onError: '',
          onNull: '',
        },
      },
    },
  },
});

const jobFieldLength = (field) => ({
  $strLenCP: {
    $convert: {
      input: `$${field}`,
      to: 'string',
      onError: '',
      onNull: '',
    },
  },
});

const jobDeduplicationKeyStage = () => ({
  $addFields: {
    _deduplicationKey: {
      title: normalizeDeduplicationField('title'),
      companyName: normalizeDeduplicationField('companyName'),
      department: normalizeDeduplicationField('department'),
      jobType: normalizeDeduplicationField('jobType'),
      location: normalizeDeduplicationField('location'),
      eligibilityScope: normalizeDeduplicationField('eligibilityScope'),
    },
  },
});

const jobDeduplicationCountStages = () => [
  jobDeduplicationKeyStage(),
  { $project: { _id: 0, _deduplicationKey: 1 } },
  { $group: { _id: '$_deduplicationKey' } },
  { $count: 'total' },
];

const jobDeduplicationStages = () => [
  jobDeduplicationKeyStage(),
  {
    $addFields: {
      _listingCompleteness: {
        $add: [
          jobFieldLength('fullDescription'),
          jobFieldLength('description'),
          jobFieldLength('excerpt'),
          jobFieldLength('requirements'),
          jobFieldLength('qualifications'),
          jobFieldLength('responsibilities'),
          jobFieldLength('benefits'),
          jobFieldLength('applicationInstructions'),
          jobFieldLength('applicationLink'),
          jobFieldLength('salary'),
        ],
      },
    },
  },
  {
    $project: {
      _id: 1,
      _deduplicationKey: 1,
      _listingCompleteness: 1,
      pubDate: 1,
      createdAt: 1,
      source: 1,
      workplaceType: 1,
      isDirectPosting: 1,
      _searchPriority: 1,
    },
  },
  { $sort: { _listingCompleteness: -1, pubDate: -1, createdAt: -1, _id: -1 } },
  {
    $group: {
      _id: '$_deduplicationKey',
      jobId: { $first: '$_id' },
      createdAt: { $first: '$createdAt' },
      source: { $first: '$source' },
      workplaceType: { $first: '$workplaceType' },
      isDirectPosting: { $first: '$isDirectPosting' },
      _searchPriority: { $first: '$_searchPriority' },
    },
  },
  {
    $project: {
      _id: '$jobId',
      jobId: 1,
      createdAt: 1,
      source: 1,
      workplaceType: 1,
      isDirectPosting: 1,
      _searchPriority: 1,
    },
  },
];

const JOB_LIST_FIELDS = [
  '_id',
  'title',
  'companyName',
  'companyLogo',
  'companyLogoUrl',
  'companySlug',
  'location',
  'locationRestriction',
  'jobType',
  'workplaceType',
  'isRemote',
  'isWorldwideRemote',
  'salary',
  'salaryRange',
  'salaryCurrency',
  'eligibilityScope',
  'timezonePolicy',
  'expiryDate',
  'postedAt',
  'source',
  'sourceProvider',
  'sourceName',
  'isDirectPosting',
  'verificationStatus',
  'applicationLink',
  'pubDate',
  'createdAt',
  'postedBy',
];

const JOB_SIGNAL_FIELDS = [
  'excerpt',
  'fullDescription',
  'requirements',
  'qualifications',
  'responsibilities',
  'benefits',
];
const JOB_AGGREGATE_FIELDS = [...new Set([
  ...JOB_LIST_FIELDS,
  ...JOB_SIGNAL_FIELDS,
  '_searchPriority',
])];
const jobListProjection = {
  $project: Object.fromEntries(JOB_AGGREGATE_FIELDS.map((field) => [field, 1])),
};

const jobListItem = (job) => {
  const description = String(job.description || job.excerpt || '').replace(/\s+/g, ' ').trim();
  const postingDate = job.postedAt || job.createdAt || job.lastSeenAt;
  const ageInDays = postingDate
    ? Math.max(0, Math.floor((Date.now() - new Date(postingDate).getTime()) / (24 * 60 * 60 * 1000)))
    : null;
  const fields = Object.fromEntries(
    JOB_LIST_FIELDS
      .filter((field) => job[field] !== undefined)
      .map((field) => [field, job[field]]),
  );
  return {
    ...fields,
    description: description.length > 600 ? `${description.slice(0, 599).trimEnd()}…` : description,
    ...deriveJobSignals(job),
    verificationStatus: job.verificationStatus
      || (job.source === 'employer' ? 'employer_posted' : 'unverified'),
    listingAgeDays: Number.isFinite(ageInDays) ? ageInDays : null,
  };
};

const parseOptionalExpiryDate = (value, res) => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    res.status(400);
    throw new Error('Application deadline must be a valid date.');
  }
  return date;
};

const parseBoolean = (value, name, res) => {
  if (value === undefined) return undefined;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  res.status(400);
  throw new Error(`${name} must be true or false`);
};

const normalizeEmployerName = (value) => (
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
);
const employerNameKey = (value) => normalizeEmployerName(value).toLocaleLowerCase('en');
const PLACEHOLDER_EMPLOYER_NAMES = new Set([
  '',
  'unknown',
  'n/a',
  'na',
  'none',
  'null',
  'not specified',
  'not provided',
  'confidential',
  'company confidential',
  'undisclosed',
  'employer',
  'various',
]);
const PUBLIC_JOB_CACHE_TTL_MS = 30_000;
const PUBLIC_JOB_METADATA_CACHE_TTL_MS = 60_000;

const cacheLanguages = (languages) => (
  Array.isArray(languages)
    ? languages.map((language) => String(language).trim().toLowerCase()).sort()
    : []
);

const featuredEmployerPipeline = (languages = []) => [
  {
    $match: {
      $and: [
        buildActiveJobFilter(),
        { sourceProvider: { $ne: 'jobbridge-fallback' } },
        buildEligibleJobFilter(languages),
      ],
    },
  },
  ...jobDeduplicationStages(),
  {
    $lookup: {
      from: Job.collection.name,
      localField: 'jobId',
      foreignField: '_id',
      as: 'featuredJob',
    },
  },
  { $unwind: '$featuredJob' },
  {
    $project: {
      _id: 1,
      companyName: '$featuredJob.companyName',
      lastSeenAt: '$featuredJob.lastSeenAt',
      pubDate: '$featuredJob.pubDate',
      createdAt: '$featuredJob.createdAt',
      postedAt: '$featuredJob.postedAt',
      isWorldwideRemote: '$featuredJob.isWorldwideRemote',
    },
  },
  {
    $addFields: {
      _employerKey: {
        $toLower: {
          $trim: {
            input: {
              $convert: {
                input: '$companyName',
                to: 'string',
                onError: '',
                onNull: '',
              },
            },
          },
        },
      },
      _employerActivity: { $ifNull: ['$postedAt', '$createdAt'] },
      _globalRemoteListing: {
        $cond: [{ $eq: ['$isWorldwideRemote', true] }, 1, 0],
      },
    },
  },
  { $match: { _employerKey: { $ne: '' } } },
  {
    $group: {
      _id: '$_employerKey',
      name: { $min: '$companyName' },
      listingCount: { $sum: 1 },
      mostRecent: { $max: '$_employerActivity' },
      globalRemoteListings: { $sum: '$_globalRemoteListing' },
    },
  },
  { $sort: { listingCount: -1, mostRecent: -1, globalRemoteListings: -1, name: 1 } },
];

const collectFeaturedEmployers = (rows) => {
  const employersByName = new Map();
  for (const row of rows) {
    const name = normalizeEmployerName(row.name);
    const key = employerNameKey(name);
    if (PLACEHOLDER_EMPLOYER_NAMES.has(key)) continue;

    const existing = employersByName.get(key);
    if (!existing) {
      employersByName.set(key, {
        name,
        listingCount: Number(row.listingCount) || 0,
        mostRecent: row.mostRecent || null,
        globalRemoteListings: Number(row.globalRemoteListings) || 0,
      });
      continue;
    }

    existing.listingCount += Number(row.listingCount) || 0;
    existing.globalRemoteListings += Number(row.globalRemoteListings) || 0;
    if (new Date(row.mostRecent || 0) > new Date(existing.mostRecent || 0)) {
      existing.name = name;
      existing.mostRecent = row.mostRecent;
    }
  }
  return [...employersByName.values()].sort((a, b) => (
    b.listingCount - a.listingCount
    || new Date(b.mostRecent || 0) - new Date(a.mostRecent || 0)
    || b.globalRemoteListings - a.globalRemoteListings
    || a.name.localeCompare(b.name)
  ));
};

export const getFeaturedEmployers = asyncHandler(async (req, res) => {
  const cacheKey = createResponseCacheKey('featured-employers', {
    languages: cacheLanguages(req.user?.languages),
  });
  const employers = await getOrLoadCachedResponse(
    cacheKey,
    async () => {
      const rows = await Job.aggregate(featuredEmployerPipeline(req.user?.languages)).allowDiskUse(true);
      return collectFeaturedEmployers(rows);
    },
    PUBLIC_JOB_METADATA_CACHE_TTL_MS,
  );
  const all = String(req.query?.all || '').toLowerCase() === 'true';
  const requestedLimit = Number.parseInt(req.query?.limit, 10) || 12;
  const limit = Math.min(24, Math.max(1, requestedLimit));
  res.status(200).json({
    employers: all ? employers : employers.slice(0, limit),
    total: employers.length,
  });
});

const getJobScopeCounts = (baseFilters, filters, languages) => {
  const cacheKey = createResponseCacheKey('jobs:scope-counts', {
    filters,
    languages: cacheLanguages(languages),
  });
  return getOrLoadCachedResponse(
    cacheKey,
    async () => {
      const [scopeCountResult] = await Job.aggregate([
        { $match: { $and: baseFilters } },
        {
          $facet: {
            all: [...jobDeduplicationCountStages()],
            local: [
              { $match: buildJobScopeFilter('local') },
              ...jobDeduplicationCountStages(),
            ],
            remote: [
              { $match: buildJobScopeFilter('remote') },
              ...jobDeduplicationCountStages(),
            ],
          },
        },
      ]).allowDiskUse(true);
      return {
        all: scopeCountResult?.all?.[0]?.total || 0,
        local: scopeCountResult?.local?.[0]?.total || 0,
        remote: scopeCountResult?.remote?.[0]?.total || 0,
      };
    },
    PUBLIC_JOB_METADATA_CACHE_TTL_MS,
  );
};

export const getJobSummary = asyncHandler(async (req, res) => {
  const languages = req.user?.languages || [];
  const cacheKey = createResponseCacheKey('jobs:summary', {
    languages: cacheLanguages(languages),
  });
  const summary = await getOrLoadCachedResponse(
    cacheKey,
    async () => {
      const activeEligibleJobs = buildEligibleActiveJobFilter(languages);
      const [countRows, sampleJob] = await Promise.all([
        Job.aggregate([
          { $match: activeEligibleJobs },
          ...jobDeduplicationCountStages(),
        ]).allowDiskUse(true),
        Job.findOne(activeEligibleJobs)
          .select('_id title companyName location sourceProvider slug')
          .sort({ createdAt: -1 })
          .lean(),
      ]);
      return { total: countRows[0]?.total || 0, sampleJob };
    },
    PUBLIC_JOB_METADATA_CACHE_TTL_MS,
  );
  res.status(200).json(summary);
});

// @desc    Get all jobs (public)
// @route   GET /api/jobs
// @access  Public
export const getJobs = asyncHandler(async (req, res) => {
  const {
    q,
    search,
    scope,
    company,
    eligibilityScope,
    timezonePolicy,
    includeRestricted,
    location,
    country,
    city,
    jobType,
    employmentType,
    seniority,
    isRemote,
    remote,
    workplaceType,
    category,
    datePosted,
    page = 1,
    cursor,
    limit = 24,
  } = req.query;
  const pageNumber = Math.max(1, Number.parseInt(page, 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 24));
  const selectedScope = String(scope || 'all').trim().toLowerCase();
  if (!['all', 'local', 'remote'].includes(selectedScope)) {
    res.status(400);
    throw new Error('scope must be all, local, or remote');
  }
  const remoteFilter = parseBoolean(isRemote !== undefined ? isRemote : remote, 'remote', res);
  const selectedWorkplace = workplaceType === undefined
    ? undefined
    : String(workplaceType).trim().toLowerCase();
  if (selectedWorkplace && !['remote', 'hybrid', 'on-site'].includes(selectedWorkplace)) {
    res.status(400);
    throw new Error('workplaceType must be remote, hybrid, or on-site');
  }
  const filters = [buildEligibleActiveJobFilter(req.user?.languages)];
  parseBoolean(includeRestricted, 'includeRestricted', res);
  const validEligibilityScopes = ['worldwide', 'africa_friendly', 'region_restricted'];
  if (eligibilityScope && !validEligibilityScopes.includes(String(eligibilityScope))) {
    res.status(400);
    throw new Error('eligibilityScope must be worldwide, africa_friendly, or region_restricted');
  }
  const validTimezonePolicies = ['africa_eu_friendly', 'flexible_async', 'specific_timezone'];
  if (timezonePolicy && !validTimezonePolicies.includes(String(timezonePolicy))) {
    res.status(400);
    throw new Error('timezonePolicy must be africa_eu_friendly, flexible_async, or specific_timezone');
  }
  if (eligibilityScope) {
    filters.push(buildEligibilityScopeFilter(String(eligibilityScope)));
  }
  if (timezonePolicy) {
    filters.push(buildTimezonePolicyFilter(String(timezonePolicy)));
  }
  const keyword = String(q || search || '').trim();

  if (keyword) {
    const escaped = escapeRegex(keyword);
    const regex = { $regex: escaped, $options: 'i' };
    filters.push({
      $or: [
        { title: regex },
        { companyName: regex },
        { excerpt: regex },
        { description: regex },
        { seniority: regex },
        { categories: regex },
        { tags: regex },
      ],
    });
  }
  const companyName = String(company || '').trim();
  if (companyName) {
    if (companyName.length > 160) {
      res.status(400);
      throw new Error('Company filter must be 160 characters or fewer.');
    }
    const companyPattern = companyName.split(/\s+/).map(escapeRegex).join('\\s+');
    filters.push({ companyName: { $regex: `^${companyPattern}$`, $options: 'i' } });
  }

  const worldwideCountry = String(country || '').toLowerCase() === 'worldwide';
  if (worldwideCountry) {
    filters.push({ isWorldwideRemote: true });
  }
  const locationTerms = location
    ? [{ value: location, includeWorldwideRemote: false }]
    : [
      { value: city, includeWorldwideRemote: false },
      ...(!worldwideCountry ? [{ value: country, includeWorldwideRemote: true }] : []),
    ];
  for (const term of locationTerms.filter(({ value }) => value)) {
    const escapedLocation = escapeRegex(String(term.value).trim());
    filters.push({
      $or: [
        { location: { $regex: escapedLocation, $options: 'i' } },
        { locationRestriction: { $regex: escapedLocation, $options: 'i' } },
        ...(term.includeWorldwideRemote
          ? [{ $and: [{ isRemote: true }, { isWorldwideRemote: true }] }]
          : []),
      ],
    });
  }

  const typeFilter = employmentType || jobType;
  if (typeFilter) filters.push({ jobType: String(typeFilter) });
  if (category) {
    const escapedCategory = escapeRegex(String(category).trim());
    filters.push({
      $or: [
        { categories: { $regex: escapedCategory, $options: 'i' } },
        { tags: { $regex: escapedCategory, $options: 'i' } },
      ],
    });
  }
  if (selectedWorkplace) {
    if (selectedWorkplace === 'remote') {
      filters.push({
        $or: [
          { workplaceType: 'remote' },
          { isRemote: true },
          { jobType: 'Remote' },
        ],
      });
    } else if (selectedWorkplace === 'hybrid') {
      filters.push({ workplaceType: 'hybrid' });
    } else {
      filters.push({
        $or: [
          { workplaceType: 'on-site' },
          {
            workplaceType: { $exists: false },
            isRemote: { $ne: true },
            jobType: { $ne: 'Remote' },
          },
        ],
      });
    }
  } else if (remoteFilter === true) {
    filters.push({
      $or: [
        { isRemote: true },
        { workplaceType: 'remote' },
        { isWorldwideRemote: true },
        { jobType: 'Remote' },
      ],
    });
  } else if (remoteFilter === false) {
    filters.push({
      $or: [
        { workplaceType: { $in: ['hybrid', 'on-site'] } },
        {
          workplaceType: { $exists: false },
          isRemote: { $ne: true },
          isWorldwideRemote: { $ne: true },
          jobType: { $ne: 'Remote' },
        },
      ],
    });
  }
  if (seniority) {
    const escapedSeniority = escapeRegex(String(seniority));
    filters.push({ seniority: { $regex: escapedSeniority, $options: 'i' } });
  }
  if (datePosted) {
    const ageInHours = { '24h': 24, '7d': 24 * 7, '30d': 24 * 30 }[String(datePosted)];
    if (!ageInHours) {
      res.status(400);
      throw new Error('datePosted must be 24h, 7d, or 30d');
    }
    const postedAfter = new Date(Date.now() - ageInHours * 60 * 60 * 1000);
    filters.push(buildFreshExternalJobDateFilter(postedAfter));
  }
  const baseFilters = [...filters];
  if (selectedScope !== 'all') filters.push(buildJobScopeFilter(selectedScope));

  let cursorValue;
  if (cursor) {
    try {
      cursorValue = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    } catch {
      res.status(400);
      throw new Error('Invalid pagination cursor');
    }

    const cursorDate = new Date(cursorValue.createdAt);
    const cursorPriority = Number(cursorValue.priority);
    if (!mongoose.isValidObjectId(cursorValue.id)
      || Number.isNaN(cursorDate.getTime())
      || !Number.isInteger(cursorPriority)
      || cursorPriority < 0
      || cursorPriority > 16) {
      res.status(400);
      throw new Error('Invalid pagination cursor');
    }
  }

  const query = { $and: filters };
  const responseCacheKey = createResponseCacheKey('jobs:response', {
    query: req.query,
    languages: cacheLanguages(req.user?.languages),
  });
  const responseBody = await getOrLoadCachedResponse(responseCacheKey, async () => {
    const scopeCountFilters = Object.fromEntries(
      Object.entries(req.query).filter(([key]) => !['scope', 'page', 'cursor', 'limit'].includes(key)),
    );
    const scopeCountsPromise = getJobScopeCounts(
      baseFilters,
      scopeCountFilters,
      req.user?.languages,
    );
    const priorityStage = {
      $addFields: {
        source: { $ifNull: ['$source', 'employer'] },
        workplaceType: {
          $ifNull: [
            '$workplaceType',
            {
              $cond: [
                {
                  $or: [
                    { $eq: ['$isRemote', true] },
                    { $eq: ['$jobType', 'Remote'] },
                    { $eq: ['$isWorldwideRemote', true] },
                  ],
                },
                'remote',
                'on-site',
              ],
            },
          ],
        },
        isDirectPosting: {
          $cond: [
            { $eq: [{ $ifNull: ['$source', 'employer'] }, 'employer'] },
            { $ifNull: ['$isDirectPosting', true] },
            false,
          ],
        },
        _searchPriority: {
          $cond: [
            {
              $and: [
                { $eq: [{ $ifNull: ['$source', 'employer'] }, 'employer'] },
                { $ne: [{ $ifNull: ['$isDirectPosting', true] }, false] },
              ],
            },
            1,
            0,
          ],
        },
      },
    };
    const regionalPriorityStage = {
      $addFields: {
        _searchPriority: {
          $add: [
            { $multiply: [africaRelevanceExpression(), 3] },
            { $ifNull: ['$_searchPriority', 0] },
          ],
        },
      },
    };
    const pipeline = [
      { $match: query },
      priorityStage,
      regionalPriorityStage,
      ...jobDeduplicationStages(),
    ];
    if (cursorValue) {
      const cursorDate = new Date(cursorValue.createdAt);
      const cursorPriority = Number(cursorValue.priority);
      pipeline.push({
        $match: {
          $or: [
            { _searchPriority: { $lt: cursorPriority } },
            {
              _searchPriority: cursorPriority,
              createdAt: { $lt: cursorDate },
            },
            {
              _searchPriority: cursorPriority,
              createdAt: cursorDate,
              _id: { $lt: new mongoose.Types.ObjectId(cursorValue.id) },
            },
          ],
        },
      });
    }
    pipeline.push(
      { $sort: { _searchPriority: -1, createdAt: -1, _id: -1 } },
      { $skip: cursorValue ? 0 : (pageNumber - 1) * pageSize },
      { $limit: pageSize + 1 },
      {
        $lookup: {
          from: Job.collection.name,
          localField: 'jobId',
          foreignField: '_id',
          as: 'deduplicatedJob',
        },
      },
      { $unwind: '$deduplicatedJob' },
      {
        $replaceRoot: {
          newRoot: {
            $mergeObjects: [
              '$deduplicatedJob',
              {
                source: '$source',
                workplaceType: '$workplaceType',
                isDirectPosting: '$isDirectPosting',
                _searchPriority: '$_searchPriority',
              },
            ],
          },
        },
      },
      jobListProjection,
      {
        $lookup: {
          from: User.collection.name,
          localField: 'postedBy',
          foreignField: '_id',
          as: 'postedByUser',
        },
      },
      { $unwind: { path: '$postedByUser', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          postedBy: {
            $cond: [
              { $ifNull: ['$postedByUser._id', false] },
              {
                _id: '$postedByUser._id',
                name: '$postedByUser.name',
                email: '$postedByUser.email',
              },
              null,
            ],
          },
        },
      },
      { $unset: 'postedByUser' },
    );
    const [jobs, scopeCounts] = await Promise.all([
      Job.aggregate(pipeline).allowDiskUse(true),
      scopeCountsPromise,
    ]);
    const total = scopeCounts[selectedScope];
    const hasMore = jobs.length > pageSize;
    if (hasMore) jobs.pop();
    const lastJob = jobs[jobs.length - 1];
    const nextCursor = hasMore && lastJob
      ? Buffer.from(JSON.stringify({
        createdAt: lastJob.createdAt.toISOString(),
        id: lastJob._id.toString(),
        priority: lastJob._searchPriority,
      })).toString('base64url')
      : null;

    return {
      jobs: jobs.map(jobListItem),
      page: pageNumber,
      limit: pageSize,
      total,
      scopeCounts,
      totalPages: Math.ceil(total / pageSize),
      nextCursor,
    };
  }, PUBLIC_JOB_CACHE_TTL_MS);
  res.status(200).json(responseBody);
});

export const getEmployerJobs = asyncHandler(async (req, res) => {
  const jobs = await Job.find({ postedBy: req.user._id }).sort({ createdAt: -1 });
  res.status(200).json({ jobs, total: jobs.length });
});

// @desc    Get single job by ID (public)
// @route   GET /api/jobs/:id
// @access  Public
export const getJobById = asyncHandler(async (req, res) => {
  const requestedId = String(req.params.id);
  const id = requestedId.match(/([a-f\d]{24})$/i)?.[1];
  if (!id || !mongoose.isValidObjectId(id)) {
    res.status(400);
    throw new Error('Invalid job ID');
  }
  const job = await Job.findOne({
    $and: [
      { _id: id },
      buildActiveJobFilter(),
    ],
  }).populate('postedBy', 'name email');
  if (job) {
    const jobData = job.toObject({ virtuals: true });
    if (!isEligibleJobForUser(jobData, req.user?.languages)) {
      res.status(404);
      throw new Error('Job not found');
    }
    res.status(200).json({ ...jobData, ...deriveJobSignals(jobData) });
  } else {
    res.status(404);
    throw new Error('Job not found');
  }
});

export const reportJob = asyncHandler(async (req, res) => {
  const { reason, details = '', email = '' } = req.body || {};
  const validReasons = ['scam', 'misleading', 'expired', 'inaccurate', 'other'];
  const normalizedDetails = typeof details === 'string' ? details.trim() : '';
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (!validReasons.includes(reason)) {
    res.status(400);
    throw new Error('Choose a valid reason for reporting this job.');
  }
  if (typeof details !== 'string' || normalizedDetails.length > 2000) {
    res.status(400);
    throw new Error('Report details must be 2,000 characters or fewer.');
  }
  if (normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    res.status(400);
    throw new Error('Enter a valid email address.');
  }
  const reportJobId = String(req.params.id).match(/([a-f\d]{24})$/i)?.[1];
  if (!mongoose.isValidObjectId(reportJobId)) {
    res.status(400);
    throw new Error('Invalid job ID.');
  }
  const jobExists = await Job.exists({ _id: reportJobId });
  if (!jobExists) {
    res.status(404);
    throw new Error('Job not found.');
  }

  await JobReport.create({
    job: reportJobId,
    reason,
    details: normalizedDetails,
    email: normalizedEmail,
  });
  res.status(201).json({ message: 'Thank you. Your report has been sent for review.' });
});

export const trackOutboundClick = asyncHandler(async (req, res) => {
  const jobId = String(req.params.id);
  if (!mongoose.isValidObjectId(jobId)) {
    res.status(400);
    throw new Error('Invalid job ID.');
  }
  const linkType = req.body?.linkType || 'application';
  if (!['application', 'source'].includes(linkType)) {
    res.status(400);
    throw new Error('Link type must be application or source.');
  }
  const job = await Job.findById(jobId).select(
    'source sourceProvider sourceName applicationLink sourceUrl',
  );
  if (!job) {
    res.status(404);
    throw new Error('Job not found.');
  }
  const targetUrl = linkType === 'source' ? job.sourceUrl : job.applicationLink;
  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch {
    res.status(400);
    throw new Error('This job does not have a valid external link.');
  }
  if (!['http:', 'https:'].includes(parsedTarget.protocol)) {
    res.status(400);
    throw new Error('This job does not have a valid external link.');
  }

  await JobOutboundClick.create({
    jobId: job._id,
    source: job.sourceName || job.sourceProvider || job.source || 'unknown',
    userId: req.user?._id || null,
    linkType,
  });
  res.status(202).json({ message: 'Outbound click recorded.' });
});

// @desc    Create a new job (employer only)
// @route   POST /api/jobs
// @access  Private/Employer
export const createJob = asyncHandler(async (req, res) => {
  const { 
    title, 
    location, 
    jobType, 
    workplaceType,
    salaryRange, 
    salaryCurrency,
    description, 
    fullDescription,
    requirements,
    qualifications,
    responsibilities,
    benefits,
    applicationInstructions,
    expiryDate,
    applicationEmail 
  } = req.body;

  if (!title || !location || !description) {
    res.status(400);
    throw new Error('Please fill in all required fields');
  }
  const parsedExpiryDate = parseOptionalExpiryDate(expiryDate, res);
  if (parsedExpiryDate && parsedExpiryDate.getTime() <= Date.now()) {
    res.status(400);
    throw new Error('Application deadline must be in the future.');
  }
  const normalizedWorkplaceType = String(workplaceType || (jobType === 'Remote' ? 'remote' : 'on-site'))
    .trim()
    .toLowerCase();
  if (!['remote', 'hybrid', 'on-site'].includes(normalizedWorkplaceType)) {
    res.status(400);
    throw new Error('Workplace type must be remote, hybrid, or on-site');
  }

  const descriptionText = fullDescription || description;
  const jobSignals = deriveJobSignals({
    location,
    locationRestriction: location,
    workplaceType: normalizedWorkplaceType,
    isRemote: normalizedWorkplaceType === 'remote',
    isWorldwideRemote: normalizedWorkplaceType === 'remote'
      && /\b(worldwide|global(?:ly)?|anywhere|any location)\b/i.test(location),
    description: descriptionText,
    requirements,
    qualifications,
    responsibilities,
    benefits,
  });
  const job = await Job.create({
    title,
    companyName: req.user.companyName,
    companySlug: req.user.companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
    company: req.user._id,
    location,
    jobType,
    workplaceType: normalizedWorkplaceType,
    source: 'employer',
    isDirectPosting: true,
    isRemote: normalizedWorkplaceType === 'remote',
    isWorldwideRemote: normalizedWorkplaceType === 'remote'
      && /\b(worldwide|global(?:ly)?|anywhere|any location)\b/i.test(location),
    salaryRange,
    salaryCurrency: extractSalaryCurrency(salaryCurrency, salaryRange),
    ...jobSignals,
    description: descriptionText,
    fullDescription: descriptionText,
    requirements,
    qualifications,
    responsibilities,
    benefits,
    applicationInstructions,
    expiryDate: parsedExpiryDate,
    applicationEmail: applicationEmail || req.user.email,
    postedBy: req.user._id,
  });

  res.status(201).json(job);
});

// @desc    Update a job (employer only)
// @route   PUT /api/jobs/:id
// @access  Private/Employer
export const updateJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error('Job not found');
  }

  if (job.postedBy.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized to update this job');
  }

  job.title = req.body.title || job.title;
  job.location = req.body.location || job.location;
  job.jobType = req.body.jobType || job.jobType;
  if (req.body.workplaceType !== undefined) {
    const normalizedWorkplaceType = String(req.body.workplaceType).trim().toLowerCase();
    if (!['remote', 'hybrid', 'on-site'].includes(normalizedWorkplaceType)) {
      res.status(400);
      throw new Error('Workplace type must be remote, hybrid, or on-site');
    }
    job.workplaceType = normalizedWorkplaceType;
    job.isRemote = normalizedWorkplaceType === 'remote';
    job.isWorldwideRemote = normalizedWorkplaceType === 'remote'
      && /\b(worldwide|global(?:ly)?|anywhere|any location)\b/i.test(job.location);
  } else if (req.body.location !== undefined) {
    job.isWorldwideRemote = job.isRemote
      && /\b(worldwide|global(?:ly)?|anywhere|any location)\b/i.test(job.location);
  }
  if (req.body.salaryRange !== undefined) {
    job.salaryRange = req.body.salaryRange || job.salaryRange;
    job.salaryCurrency = extractSalaryCurrency(req.body.salaryCurrency, job.salaryRange);
  } else if (req.body.salaryCurrency !== undefined) {
    job.salaryCurrency = extractSalaryCurrency(req.body.salaryCurrency, job.salaryRange);
  }
  job.description = req.body.fullDescription || req.body.description || job.description;
  job.fullDescription = req.body.fullDescription || req.body.description || job.fullDescription || job.description;
  job.requirements = req.body.requirements || job.requirements;
  job.qualifications = req.body.qualifications ?? job.qualifications;
  job.responsibilities = req.body.responsibilities || job.responsibilities;
  job.benefits = req.body.benefits || job.benefits;
  job.applicationInstructions = req.body.applicationInstructions ?? job.applicationInstructions;
  if (Object.prototype.hasOwnProperty.call(req.body, 'expiryDate')) {
    job.expiryDate = parseOptionalExpiryDate(req.body.expiryDate, res);
  }
  job.applicationEmail = req.body.applicationEmail || job.applicationEmail;
  const jobSignals = deriveJobSignals({
    ...job.toObject(),
    eligibilityScope: undefined,
    timezonePolicy: undefined,
  });
  Object.assign(job, jobSignals);

  const updatedJob = await job.save();
  res.status(200).json(updatedJob);
});

// @desc    Delete a job (employer only)
// @route   DELETE /api/jobs/:id
// @access  Private/Employer
export const deleteJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error('Job not found');
  }

  if (job.postedBy.toString() !== req.user._id.toString()) {
    res.status(403);
    throw new Error('Not authorized to delete this job');
  }

  await Job.findByIdAndDelete(req.params.id);
  res.status(200).json({ message: 'Job deleted successfully' });
});
