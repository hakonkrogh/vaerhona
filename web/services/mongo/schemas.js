import { Schema } from 'mongoose';

import { MODEL_NAMES } from './utils';

export const snapshotPlaceSchema = new Schema({
  cuid: { type: 'String', required: true },
  name: { type: 'String', required: true },
  boxId: { type: 'String', required: true },
  isPublic: { type: 'Boolean', required: true, default: false },
  firstSnapshot: { type: Schema.Types.ObjectId, ref: MODEL_NAMES.SNAPSHOT },
  firstSnapshotDate: { type: 'Date' },
  lastSnapshot: { type: Schema.Types.ObjectId, ref: MODEL_NAMES.SNAPSHOT },
  lastSnapshotDate: { type: 'Date' },
  lat: { type: 'Number', required: false },
  lon: { type: 'Number', required: false },
});

const yrWeatherSchema = new Schema(
  {
    airTemperature: { type: 'Number' },
    windSpeed: { type: 'Number' },
    windFromDirection: { type: 'Number' },
    windSpeedOfGust: { type: 'Number' },
    airPressureAtSeaLevel: { type: 'Number' },
    cloudAreaFraction: { type: 'Number' },
    dewPointTemperature: { type: 'Number' },
    relativeHumidity: { type: 'Number' },
  },
  { _id: false }
);

export const snapshotSchema = new Schema({
  cuid: { type: 'String', required: true },
  boxId: { type: String, required: false },
  place: { type: Schema.Types.ObjectId, ref: MODEL_NAMES.SNAPSHOT_PLACE },
  placeCuid: { type: 'String', required: true },
  temperature: { type: 'Number', required: true },
  humidity: { type: 'Number', required: true },
  pressure: { type: 'Number', required: false },
  dateAdded: { type: 'Date', default: Date.now, required: true },
  yrWeather: { type: yrWeatherSchema, required: false },
  // How the box was doing, see device/README.md. Cleaned by
  // services/diagnostics.js. The API does not return it.
  diagnostics: { type: Schema.Types.Mixed, required: false },
});

// Serves every snapshot list query, in both directions. Create it with
// scripts/create-snapshot-index.mjs. Mongoose must not do it, see
// services/init.js.
snapshotSchema.index({ placeCuid: 1, dateAdded: -1 });
