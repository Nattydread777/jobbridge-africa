import mongoose from 'mongoose';

const jobIngestionSuppressionSchema = new mongoose.Schema({
  sourceKey: { type: String, required: true, unique: true },
  sourceProvider: { type: String, default: '' },
  sourceUrl: { type: String, default: '' },
  reason: {
    type: String,
    enum: ['expired', 'obsolete', 'inactive', 'stale', 'low_trust'],
    required: true,
  },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

jobIngestionSuppressionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const JobIngestionSuppression = mongoose.model(
  'JobIngestionSuppression',
  jobIngestionSuppressionSchema,
);
export default JobIngestionSuppression;
