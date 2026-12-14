import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Job from '../models/Job.js';
import { deriveJobSignals } from '../utils/jobSignals.js';

const BATCH_SIZE = 250;

const backfillJobSearchSignals = async () => {
  await connectDB();
  const cursor = Job.find({})
    .select([
      'title',
      'locationRestriction',
      'location',
      'excerpt',
      'description',
      'fullDescription',
      'requirements',
      'qualifications',
      'responsibilities',
      'benefits',
      'isRemote',
      'isWorldwideRemote',
      'workplaceType',
      'jobType',
      'eligibilityScope',
      'timezonePolicy',
      'languageRequirements',
      'minimumLanguageCount',
      'hasLanguageGate',
    ].join(' '))
    .lean()
    .cursor({ batchSize: BATCH_SIZE });

  let operations = [];
  let updated = 0;
  try {
    for await (const job of cursor) {
      operations.push({
        updateOne: {
          filter: { _id: job._id },
          update: { $set: deriveJobSignals(job) },
        },
      });
      if (operations.length >= BATCH_SIZE) {
        await Job.bulkWrite(operations, { ordered: false, timestamps: false });
        updated += operations.length;
        operations = [];
      }
    }
    if (operations.length) {
      await Job.bulkWrite(operations, { ordered: false, timestamps: false });
      updated += operations.length;
    }
    console.info(`Backfilled search signals for ${updated} job(s).`);
  } finally {
    await cursor.close();
    await mongoose.connection.close();
  }
};

backfillJobSearchSignals().catch((error) => {
  console.error('Job search signal backfill failed:', error);
  process.exitCode = 1;
});
