import mongoose from 'mongoose';

const jobIngestionCounterSchema = new mongoose.Schema({
  dayKey: { type: String, required: true, unique: true },
  count: { type: Number, required: true, min: 0 },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

jobIngestionCounterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const JobIngestionCounter = mongoose.model('JobIngestionCounter', jobIngestionCounterSchema);
export default JobIngestionCounter;
