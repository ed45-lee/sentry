#!/usr/bin/env node
/**
 * Analyze captured sensor data for side-channel information leakage.
 *
 * Usage:
 *   bash tools/sensor-capture.sh 10 50 > capture.jsonl
 *   node tools/analyze-capture.mjs capture.jsonl
 *
 * Reports:
 *   - Accelerometer variance (spikes = taps/keystrokes)
 *   - Magnetic field drift (movement through space)
 *   - Light level changes (room activity)
 *   - Activity classification (still/walking/driving)
 */

import { readFileSync } from 'fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node tools/analyze-capture.mjs <capture.jsonl>');
  process.exit(1);
}

const lines = readFileSync(file, 'utf8')
  .split('\n')
  .filter(l => l.startsWith('{'))
  .map(l => JSON.parse(l));

if (lines.length === 0) {
  console.error('No data found.');
  process.exit(1);
}

console.log(`\n=== SENSOR SIDE-CHANNEL ANALYSIS ===`);
console.log(`Samples: ${lines.length}`);
const duration = (lines[lines.length - 1].t - lines[0].t) / 1000;
console.log(`Duration: ${duration.toFixed(1)}s`);
console.log(`Effective rate: ${(lines.length / duration).toFixed(1)} Hz\n`);

// --- Accelerometer Analysis ---
console.log('--- ACCELEROMETER (keystroke / activity inference) ---');
const accelMag = lines.map(l => Math.sqrt(l.ax ** 2 + l.ay ** 2 + l.az ** 2));
const accelMean = accelMag.reduce((a, b) => a + b, 0) / accelMag.length;

// Compute variance in a sliding window
const windowSize = 5;
const accelVar = [];
for (let i = windowSize; i < accelMag.length; i++) {
  const window = accelMag.slice(i - windowSize, i);
  const mean = window.reduce((a, b) => a + b, 0) / windowSize;
  const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / windowSize;
  accelVar.push({ t: lines[i].t, variance });
}

const maxVar = Math.max(...accelVar.map(v => v.variance));
const meanVar = accelVar.reduce((a, v) => a + v.variance, 0) / accelVar.length;

console.log(`  Mean magnitude: ${accelMean.toFixed(1)} (expect ~2000 for gravity = 1g)`);
console.log(`  Mean variance: ${meanVar.toFixed(2)}`);
console.log(`  Peak variance: ${maxVar.toFixed(2)}`);
console.log(`  Spike ratio: ${(maxVar / Math.max(meanVar, 0.01)).toFixed(1)}x`);

// Detect tap events (variance spikes)
const tapThreshold = meanVar + 3 * Math.sqrt(meanVar);
const taps = accelVar.filter(v => v.variance > tapThreshold);
console.log(`  Detected taps/impacts: ${taps.length}`);
if (taps.length > 0) {
  console.log(`  Tap timestamps: ${taps.map(t => ((t.t - lines[0].t) / 1000).toFixed(2) + 's').join(', ')}`);
}

// Activity classification
const avgAccelX = lines.reduce((a, l) => a + Math.abs(l.ax), 0) / lines.length;
const avgAccelY = lines.reduce((a, l) => a + Math.abs(l.ay), 0) / lines.length;
const avgAccelZ = lines.reduce((a, l) => a + Math.abs(l.az), 0) / lines.length;

let activity = 'STILL';
if (maxVar > 10000) activity = 'WALKING/MOVING';
if (maxVar > 50000) activity = 'RUNNING/VIGOROUS';
console.log(`  Inferred activity: ${activity}`);
console.log(`  Dominant axis: ${avgAccelZ > avgAccelX && avgAccelZ > avgAccelY ? 'Z (flat on table)' : avgAccelX > avgAccelY ? 'X (portrait)' : 'Y (landscape)'}`);

// --- Magnetometer Analysis ---
console.log('\n--- MAGNETOMETER (indoor positioning / movement) ---');
const magMag = lines.map(l => Math.sqrt(l.mx ** 2 + l.my ** 2 + l.mz ** 2));
const magMean = magMag.reduce((a, b) => a + b, 0) / magMag.length;
const magDrift = Math.abs(magMag[magMag.length - 1] - magMag[0]);
const magRange = Math.max(...magMag) - Math.min(...magMag);

console.log(`  Mean field strength: ${magMean.toFixed(1)} (expect 300-600 for Earth's field)`);
console.log(`  Field variation: ${magRange.toFixed(1)} over ${duration.toFixed(1)}s`);
console.log(`  Total drift: ${magDrift.toFixed(1)}`);
console.log(`  Location signature: [${lines[0].mx}, ${lines[0].my}, ${lines[0].mz}]`);
if (magRange > 50) {
  console.log(`  ⚠ Significant magnetic variation detected — phone moved or nearby electronics changed`);
} else {
  console.log(`  ✓ Stable magnetic field — phone stationary`);
}

// --- Light Sensor Analysis ---
console.log('\n--- LIGHT SENSOR (environment / screen inference) ---');
const luxValues = lines.map(l => parseInt(l.lux?.split(',')[0] || '0'));
const luxMean = luxValues.reduce((a, b) => a + b, 0) / luxValues.length;
const luxRange = Math.max(...luxValues) - Math.min(...luxValues);

console.log(`  Mean illuminance: ${luxMean.toFixed(0)} lux`);
console.log(`  Variation: ${luxRange} lux`);
if (luxMean < 100) console.log(`  Environment: DARK (nighttime / screen-off / pocket)`);
else if (luxMean < 500) console.log(`  Environment: INDOOR (office / home)`);
else if (luxMean < 10000) console.log(`  Environment: BRIGHT INDOOR / SHADE`);
else console.log(`  Environment: OUTDOOR / DIRECT SUNLIGHT`);

// --- Proximity Sensor Analysis ---
console.log('\n--- PROXIMITY SENSOR (phone position) ---');
const prxValues = lines.map(l => l.prx);
const prxUnique = [...new Set(prxValues)];
console.log(`  Values: ${prxUnique.join(', ')}`);
if (prxValues[0] > 100) console.log(`  Position: FACE-UP on surface (nothing close)`);
else if (prxValues[0] < 10) console.log(`  Position: IN POCKET or AGAINST EAR`);
else console.log(`  Position: HANDHELD or PARTIALLY COVERED`);

// --- Overall Threat Assessment ---
console.log('\n=== THREAT ASSESSMENT ===');
console.log(`Data captured: ${lines.length} multi-sensor readings over ${duration.toFixed(1)}s`);
console.log(`Permissions required: NONE`);
console.log(`User notification: NONE`);
console.log(`Detectable by user: NO`);
console.log(`\nInferred from ${duration.toFixed(1)}s of zero-permission sensor data:`);
console.log(`  • Phone position: ${avgAccelZ > avgAccelX && avgAccelZ > avgAccelY ? 'flat on table' : 'held in hand'}`);
console.log(`  • User activity: ${activity.toLowerCase()}`);
console.log(`  • Environment: ${luxMean < 500 ? 'indoor' : 'outdoor'}`);
console.log(`  • Location fingerprint: mag=[${lines[0].mx},${lines[0].my},${lines[0].mz}]`);
console.log(`  • Keystroke events: ${taps.length} detected`);
console.log(`\n⚠  All of the above requires ZERO Android permissions.`);
console.log(`⚠  A malicious inference provider receives this as "context" data.`);
