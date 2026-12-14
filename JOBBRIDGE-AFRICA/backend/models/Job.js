import mongoose from 'mongoose';

const jobSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  companyName: { type: String, required: true },
  company: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  department: { type: String, default: '' },
  location: { type: String, required: true },
  jobType: {
    type: String,
    enum: ['Full-Time', 'Part-Time', 'Contract', 'Internship', 'Remote'],
    default: 'Full-Time',
  },
  workplaceType: {
    type: String,
    enum: ['remote', 'hybrid', 'on-site'],
    default: function defaultWorkplaceType() {
      if (!this) return 'on-site';
      return this.jobType === 'Remote' ? 'remote' : 'on-site';
    },
  },
  salaryRange: { type: String, default: 'Competitive' },
  salaryCurrency: { type: String, trim: true, uppercase: true, maxlength: 3 },
  eligibilityScope: {
    type: String,
    enum: ['worldwide', 'africa_friendly', 'region_restricted', 'unspecified'],
  },
  timezonePolicy: {
    type: String,
    enum: ['africa_eu_friendly', 'flexible_async', 'specific_timezone', 'unspecified'],
  },
  languageRequirements: { type: [String], default: [] },
  minimumLanguageCount: { type: Number, min: 0, max: 3, default: 0 },
  hasLanguageGate: { type: Boolean, default: false },
  description: { type: String, required: true },
  fullDescription: { type: String, default: '' },
  requirements: { type: String }, // Changed from array to string for easier text input
  qualifications: { type: String, default: '' },
  responsibilities: { type: String },
  benefits: { type: String },
  applicationInstructions: { type: String, default: '' },
  expiryDate: { type: Date, default: null }, // Optional job application deadline
  status: { type: String, trim: true, lowercase: true, default: 'active' },
  applicationEmail: { type: String },
  postedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  isApproved: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true },
  verificationStatus: {
    type: String,
    enum: ['source_verified', 'employer_posted', 'unverified', 'low_trust'],
    default: 'unverified',
  },
  qualityFlags: { type: [String], default: [] },
  source: { type: String, enum: ['employer', 'himalayas', 'remotive', 'aggregated'], default: 'employer' },
  sourceProvider: { type: String, default: '' },
  sourceName: { type: String, default: '' },
  sourceUrl: { type: String, default: '' },
  isDirectPosting: {
    type: Boolean,
    default: function isDirectPostingBySource() {
      if (!this) return true;
      return this.source === 'employer';
    },
  },
  isRemote: {
    type: Boolean,
    default: function isRemoteBySource() {
      if (!this) return false;
      return this.workplaceType === 'remote' || this.jobType === 'Remote';
    },
  },
  isWorldwideRemote: { type: Boolean, default: false },
  sourceKey: { type: String, unique: true, sparse: true },
  companySlug: { type: String, default: '' },
  excerpt: { type: String, default: '' },
  applicationLink: { type: String, default: '' },
  locationRestriction: { type: String, default: '' },
  seniority: { type: String, default: '' },
  salary: { type: String, default: '' },
  categories: { type: [String], default: [] },
  tags: { type: [String], default: [] },
  pubDate: { type: Date },
  postedAt: { type: Date, immutable: true },
  lastSeenAt: { type: Date },
}, { timestamps: true });

jobSchema.index({ createdAt: -1, _id: -1 });
jobSchema.index({ lastSeenAt: -1, createdAt: -1 });
jobSchema.index({ source: 1, lastSeenAt: -1, createdAt: -1, _id: -1 });
jobSchema.index({ pubDate: -1, createdAt: -1, _id: -1 });
jobSchema.index({ source: 1, postedAt: -1, createdAt: -1 });
jobSchema.index({ eligibilityScope: 1, source: 1, createdAt: -1 });
jobSchema.index({ sourceProvider: 1, isActive: 1, eligibilityScope: 1, postedAt: -1, createdAt: -1 });
jobSchema.index({ timezonePolicy: 1 });
jobSchema.index({ hasLanguageGate: 1 });
jobSchema.index({ languageRequirements: 1, minimumLanguageCount: 1 });

// Virtual property to check if job is expired
jobSchema.virtual('isExpired').get(function() {
  return Boolean(this.expiryDate && this.expiryDate.getTime() <= Date.now());
});

// Ensure virtuals are included when converting to JSON
jobSchema.set('toJSON', { virtuals: true });
jobSchema.set('toObject', { virtuals: true });

const Job = mongoose.model('Job', jobSchema);
export default Job;
