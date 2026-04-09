// FMCW sonar parameters — single source of truth
export const SONAR = {
  sampleRate: 48000,       // Hz — Web Audio default on most devices
  chirpStartHz: 19000,     // Hz — near-ultrasonic, inaudible to most adults
  chirpEndHz: 22000,       // Hz — well below Nyquist (24kHz)
  bandwidthHz: 3000,       // Hz — chirpEnd - chirpStart
  chirpDurationMs: 20,     // ms — duration of one chirp
  guardIntervalMs: 30,     // ms — silence after chirp to capture echoes
  speedOfSound: 343,       // m/s — at ~20°C sea level
  chirpAmplitude: 1.0,     // full amplitude — get signal working first, tune volume later
};

// Derived constants (computed once)
SONAR.chirpSamples = Math.round(SONAR.sampleRate * SONAR.chirpDurationMs / 1000); // 960
SONAR.frameSamples = Math.round(SONAR.sampleRate * (SONAR.chirpDurationMs + SONAR.guardIntervalMs) / 1000); // 2400
SONAR.rangeResolution = SONAR.speedOfSound / (2 * SONAR.bandwidthHz); // ~0.043m
SONAR.maxRange = (SONAR.speedOfSound * SONAR.chirpDurationMs / 1000) / 2; // ~3.43m

Object.freeze(SONAR);

// Presence detection thresholds
export const PRESENCE = Object.freeze({
  motionThreshold: 0.3,        // m/s — minimum velocity to count as motion
  presenceMinDistance: 0.2,     // m — closer than this is "on the phone"
  presenceMaxDistance: 3.0,     // m — farther than this is out of range
  approachingDoppler: -0.1,    // m/s — negative = moving toward phone
  leavingDoppler: 0.1,         // m/s — positive = moving away
  stateHoldMs: 2000,           // ms — hold state for this long before transition
});

// Sentry mode
export const SENTRY = Object.freeze({
  level0RateHz: 0.5,           // Ambient: slow chirps
  level1RateHz: 10,            // Alert: fast chirps
  confirmTimeMs: 5000,         // Motion must persist 5s to confirm
  notifyTimeoutMs: 30000,      // 30s before auto-escalate from notify → deter
});
