import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getDailyIngestionLimit,
  getIngestionDayKey,
} from '../utils/jobIngestionLimit.js';

test('daily ingestion limits default to ten and honor an explicit burst cap', () => {
  assert.equal(getDailyIngestionLimit({ normalLimit: undefined, burstLimit: undefined }), 10);
  assert.equal(getDailyIngestionLimit({
    normalLimit: '12',
    burstLimit: '25',
    allowBurst: 'true',
  }), 25);
  assert.equal(getDailyIngestionLimit({
    normalLimit: '12',
    burstLimit: '0',
    allowBurst: 'true',
  }), 25);
});

test('ingestion day keys use the Africa/Lagos calendar day', () => {
  assert.equal(getIngestionDayKey(new Date('2026-12-15T23:30:00.000Z')), '2026-12-16');
  assert.equal(getIngestionDayKey(new Date('2026-12-15T22:30:00.000Z')), '2026-12-15');
});
