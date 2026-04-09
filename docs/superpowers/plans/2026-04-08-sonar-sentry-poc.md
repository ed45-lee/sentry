# Sonar Sentry PoC Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a working FMCW ultrasonic sonar system in the browser that detects presence, estimates range, and triggers automated actions — validating the physics before porting to Android/agentd.

**Architecture:** Web Audio API emits inaudible 18-22kHz FMCW chirps through the phone speaker, captures reflections via the mic, and extracts range + motion via dechirp-and-FFT signal processing. A presence state machine interprets sonar readings into semantic states (AWAY/APPROACHING/PRESENT/LEAVING), which drive a sentry-mode escalation ladder. The pipeline is built as pure-function DSP modules (testable in Node) wired together through an AudioWorklet in the browser.

**Tech Stack:** Vanilla JS (ES modules), Web Audio API + AudioWorklet, Vite (dev server), Vitest (tests), Canvas API (visualization). No frameworks, no heavy deps.

---

## FMCW Sonar Physics Reference

```
Parameters:
  Sample rate (Fs)    = 48000 Hz
  Chirp start (f0)    = 18000 Hz
  Chirp end (f1)      = 22000 Hz
  Bandwidth (BW)      = 4000 Hz
  Chirp duration (T)  = 20 ms = 960 samples
  Guard interval      = 30 ms (captures echoes up to ~5m)
  Frame period        = 50 ms → 20 fps max
  Speed of sound (c)  = 343 m/s

Derived:
  Range resolution    = c / (2 * BW) = 343 / 8000 ≈ 4.3 cm
  Max unambiguous rng = c * T / 2 = 343 * 0.02 / 2 = 3.43 m

Beat frequency ↔ Range:
  f_beat = (2 * R * BW) / (c * T)
  R      = (f_beat * c * T) / (2 * BW)

  At R = 1.0m → f_beat ≈ 1166 Hz
  At R = 2.0m → f_beat ≈ 2332 Hz
  At R = 3.0m → f_beat ≈ 3499 Hz

Chirp signal:
  s(t) = sin(2π * (f0 * t + (BW / (2*T)) * t²))

Dechirp (range processing):
  mix(t) = tx(t) × rx(t)
  FFT(mix) → peaks at beat frequencies → range bins
```

---

## File Structure

```
sentry/
├── package.json
├── vite.config.js
├── vitest.config.js
├── public/
│   └── index.html
├── src/
│   ├── dsp/
│   │   ├── chirp.js              # FMCW chirp generation (pure math)
│   │   ├── fft.js                # Radix-2 FFT (no deps)
│   │   ├── dechirp.js            # Mix TX/RX + spectral extraction
│   │   └── peak-detector.js      # Find peaks in magnitude spectrum
│   ├── sonar/
│   │   ├── pipeline.js           # Web Audio graph: speaker → mic → worklet
│   │   ├── processor.worklet.js  # AudioWorklet: captures frames, runs dechirp
│   │   ├── range-estimator.js    # Beat freq → distance, multi-target
│   │   └── motion-detector.js    # Frame-to-frame phase diff → velocity
│   ├── presence/
│   │   └── state-machine.js      # AWAY/APPROACHING/PRESENT/LEAVING FSM
│   ├── sentry/
│   │   └── escalation.js         # 6-level sentry mode escalation ladder
│   ├── viz/
│   │   └── dashboard.js          # Canvas: range plot + spectrogram + state
│   ├── config.js                 # Shared sonar parameters
│   └── main.js                   # Entry point, wires everything together
└── tests/
    ├── dsp/
    │   ├── chirp.test.js
    │   ├── fft.test.js
    │   ├── dechirp.test.js
    │   └── peak-detector.test.js
    ├── sonar/
    │   ├── range-estimator.test.js
    │   └── motion-detector.test.js
    ├── presence/
    │   └── state-machine.test.js
    └── sentry/
        └── escalation.test.js
```

**Responsibility map:**

| File | Responsibility | I/O |
|------|---------------|-----|
| `config.js` | Single source of truth for all sonar parameters | Exports constants |
| `chirp.js` | Generate chirp sample buffer | `(config) → Float32Array` |
| `fft.js` | Compute FFT of real signal | `(Float32Array) → {re[], im[]}` |
| `dechirp.js` | Multiply TX×RX, FFT, return magnitude spectrum | `(tx, rx) → Float32Array` |
| `peak-detector.js` | Find peaks above noise floor in spectrum | `(spectrum, config) → [{bin, mag}]` |
| `range-estimator.js` | Convert beat-freq peaks to distances | `(peaks, config) → [{range, power}]` |
| `motion-detector.js` | Compare consecutive frames for velocity | `(prev, curr) → [{range, velocity}]` |
| `state-machine.js` | FSM: sonar readings → presence state | `(reading) → state` |
| `escalation.js` | Sentry mode levels with action triggers | `(state, elapsed) → level + actions` |
| `pipeline.js` | Web Audio graph management | Browser API orchestration |
| `processor.worklet.js` | Real-time audio frame capture | Runs in AudioWorklet thread |
| `dashboard.js` | Canvas rendering of sonar data | Reads pipeline output, draws |

---

## Phase A: DSP Foundation

### Task 1: Project Scaffold + Shared Config

**Files:**
- Create: `package.json`
- Create: `vite.config.js`
- Create: `vitest.config.js`
- Create: `src/config.js`

- [ ] **Step 1: Initialize project**

```bash
cd /home/eddy/ai_related/sentry
npm init -y
npm install -D vite vitest
```

- [ ] **Step 2: Write vite.config.js**

```js
// vite.config.js
import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  publicDir: 'public',
  server: {
    // Required: AudioWorklet + getUserMedia need secure context
    https: false, // localhost is treated as secure
    port: 3000,
  },
  build: {
    target: 'esnext',
  },
});
```

- [ ] **Step 3: Write vitest.config.js**

```js
// vitest.config.js
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
  },
});
```

- [ ] **Step 4: Write src/config.js**

```js
// src/config.js
// FMCW sonar parameters — single source of truth
export const SONAR = Object.freeze({
  sampleRate: 48000,       // Hz — Web Audio default on most devices
  chirpStartHz: 18000,     // Hz — lower bound of chirp sweep
  chirpEndHz: 22000,       // Hz — upper bound of chirp sweep
  bandwidthHz: 4000,       // Hz — chirpEnd - chirpStart
  chirpDurationMs: 20,     // ms — duration of one chirp
  guardIntervalMs: 30,     // ms — silence after chirp to capture echoes
  speedOfSound: 343,       // m/s — at ~20°C sea level

  // Derived (computed once, frozen)
  get chirpSamples() { return Math.round(this.sampleRate * this.chirpDurationMs / 1000); }, // 960
  get frameSamples() { return Math.round(this.sampleRate * (this.chirpDurationMs + this.guardIntervalMs) / 1000); }, // 2400
  get rangeResolution() { return this.speedOfSound / (2 * this.bandwidthHz); }, // ~0.043m
  get maxRange() { return (this.speedOfSound * this.chirpDurationMs / 1000) / 2; }, // ~3.43m
});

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
  level0RateHz: 0.5,   // Ambient: slow chirps
  level1RateHz: 10,    // Alert: fast chirps
  confirmTimeMs: 5000, // Motion must persist 5s to confirm
  notifyTimeoutMs: 30000, // 30s before auto-escalate from notify → deter
});
```

- [ ] **Step 5: Add scripts to package.json**

Update the `scripts` section in `package.json`:

```json
{
  "scripts": {
    "dev": "vite",
    "test": "vitest",
    "test:run": "vitest run",
    "build": "vite build"
  }
}
```

- [ ] **Step 6: Verify setup**

```bash
npx vitest run
```

Expected: "No test files found" (or similar), no errors. Confirms vitest is wired up.

- [ ] **Step 7: Commit**

```bash
git init
git add package.json vite.config.js vitest.config.js src/config.js
git commit -m "chore: scaffold sonar sentry PoC project"
```

---

### Task 2: FFT Implementation

**Files:**
- Create: `src/dsp/fft.js`
- Create: `tests/dsp/fft.test.js`

> **Why custom FFT?** Keeps deps at zero. A radix-2 FFT is ~50 lines. We need it in Node for tests (no AnalyserNode outside browser). The Web Audio AnalyserNode uses its own FFT internally, but our dechirp processing needs raw complex output, not just magnitudes.

- [ ] **Step 1: Write the failing test**

```js
// tests/dsp/fft.test.js
import { describe, it, expect } from 'vitest';
import { fft, magnitude } from '../../src/dsp/fft.js';

describe('fft', () => {
  it('returns correct length for power-of-2 input', () => {
    const signal = new Float32Array(16).fill(0);
    const result = fft(signal);
    expect(result.re).toHaveLength(16);
    expect(result.im).toHaveLength(16);
  });

  it('detects a pure sine wave at the correct bin', () => {
    const N = 256;
    const Fs = 48000;
    const freq = 1000; // Hz
    const bin = Math.round(freq * N / Fs); // bin 5

    const signal = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      signal[i] = Math.sin(2 * Math.PI * freq * i / Fs);
    }

    const result = fft(signal);
    const mags = magnitude(result);

    // Find peak bin
    let peakBin = 0;
    let peakVal = 0;
    for (let i = 1; i < N / 2; i++) {
      if (mags[i] > peakVal) {
        peakVal = mags[i];
        peakBin = i;
      }
    }

    expect(peakBin).toBe(bin);
  });

  it('DC component equals sum of samples', () => {
    const signal = new Float32Array([1, 2, 3, 4]);
    const result = fft(signal);
    expect(result.re[0]).toBeCloseTo(10, 5); // sum = 1+2+3+4
    expect(result.im[0]).toBeCloseTo(0, 5);
  });

  it('zero signal produces zero output', () => {
    const signal = new Float32Array(8).fill(0);
    const result = fft(signal);
    for (let i = 0; i < 8; i++) {
      expect(result.re[i]).toBeCloseTo(0, 10);
      expect(result.im[i]).toBeCloseTo(0, 10);
    }
  });
});

describe('magnitude', () => {
  it('computes sqrt(re^2 + im^2) for each bin', () => {
    const spectrum = { re: [3, 0], im: [4, 1] };
    const mags = magnitude(spectrum);
    expect(mags[0]).toBeCloseTo(5, 5);       // sqrt(9+16)
    expect(mags[1]).toBeCloseTo(1, 5);       // sqrt(0+1)
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/dsp/fft.test.js
```

Expected: FAIL — module `../../src/dsp/fft.js` not found.

- [ ] **Step 3: Implement radix-2 Cooley-Tukey FFT**

```js
// src/dsp/fft.js

/**
 * Radix-2 Cooley-Tukey FFT for real-valued input.
 * Input length MUST be a power of 2.
 * Returns { re: number[], im: number[] } — complex spectrum.
 */
export function fft(signal) {
  const N = signal.length;

  // Base case
  if (N === 1) {
    return { re: [signal[0]], im: [0] };
  }

  // Split even/odd
  const even = new Float32Array(N / 2);
  const odd = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) {
    even[i] = signal[2 * i];
    odd[i] = signal[2 * i + 1];
  }

  const E = fft(even);
  const O = fft(odd);

  const re = new Array(N);
  const im = new Array(N);

  for (let k = 0; k < N / 2; k++) {
    const angle = -2 * Math.PI * k / N;
    const twRe = Math.cos(angle);
    const twIm = Math.sin(angle);

    // Twiddle factor × odd
    const tRe = twRe * O.re[k] - twIm * O.im[k];
    const tIm = twRe * O.im[k] + twIm * O.re[k];

    re[k]         = E.re[k] + tRe;
    im[k]         = E.im[k] + tIm;
    re[k + N / 2] = E.re[k] - tRe;
    im[k + N / 2] = E.im[k] - tIm;
  }

  return { re, im };
}

/**
 * Compute magnitude spectrum: sqrt(re² + im²) for each bin.
 */
export function magnitude(spectrum) {
  const N = spectrum.re.length;
  const mags = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    mags[i] = Math.sqrt(spectrum.re[i] ** 2 + spectrum.im[i] ** 2);
  }
  return mags;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/dsp/fft.test.js
```

Expected: 5 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dsp/fft.js tests/dsp/fft.test.js
git commit -m "feat: add radix-2 FFT with magnitude computation"
```

---

### Task 3: FMCW Chirp Generator

**Files:**
- Create: `src/dsp/chirp.js`
- Create: `tests/dsp/chirp.test.js`

- [ ] **Step 1: Write the failing test**

```js
// tests/dsp/chirp.test.js
import { describe, it, expect } from 'vitest';
import { generateChirp } from '../../src/dsp/chirp.js';
import { fft, magnitude } from '../../src/dsp/fft.js';
import { SONAR } from '../../src/config.js';

describe('generateChirp', () => {
  const chirp = generateChirp(SONAR);

  it('returns Float32Array of correct length', () => {
    expect(chirp).toBeInstanceOf(Float32Array);
    expect(chirp.length).toBe(SONAR.chirpSamples); // 960
  });

  it('values are bounded in [-1, 1]', () => {
    for (let i = 0; i < chirp.length; i++) {
      expect(chirp[i]).toBeGreaterThanOrEqual(-1);
      expect(chirp[i]).toBeLessThanOrEqual(1);
    }
  });

  it('has energy concentrated in 18-22kHz band', () => {
    // Zero-pad to 2048 for FFT (must be power of 2)
    const padded = new Float32Array(2048);
    padded.set(chirp);

    const spec = fft(padded);
    const mags = magnitude(spec);

    const binToHz = (bin) => bin * SONAR.sampleRate / 2048;

    // Sum energy in-band (18-22kHz) vs out-of-band (0-17kHz)
    let inBand = 0;
    let outBand = 0;
    for (let i = 1; i < 1024; i++) {
      const hz = binToHz(i);
      const power = mags[i] ** 2;
      if (hz >= 17500 && hz <= 22500) {
        inBand += power;
      } else {
        outBand += power;
      }
    }

    // In-band should dominate (>90% of total energy)
    expect(inBand / (inBand + outBand)).toBeGreaterThan(0.9);
  });

  it('frequency increases over time (up-chirp)', () => {
    // Compare instantaneous frequency at start vs end
    // Zero-crossing rate is a proxy for frequency
    const quarter = Math.floor(chirp.length / 4);

    function zeroCrossings(arr, start, len) {
      let count = 0;
      for (let i = start + 1; i < start + len; i++) {
        if (arr[i - 1] * arr[i] < 0) count++;
      }
      return count;
    }

    const earlyZC = zeroCrossings(chirp, 0, quarter);
    const lateZC = zeroCrossings(chirp, chirp.length - quarter, quarter);

    // Late quarter should have more zero crossings (higher freq)
    expect(lateZC).toBeGreaterThan(earlyZC);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/dsp/chirp.test.js
```

Expected: FAIL — `generateChirp` not found.

- [ ] **Step 3: Implement chirp generator**

```js
// src/dsp/chirp.js

/**
 * Generate an FMCW linear chirp signal.
 *
 * s(t) = sin(2π × (f0 × t + (BW / 2T) × t²))
 *
 * where f0 = start frequency, BW = bandwidth, T = chirp duration.
 * The instantaneous frequency sweeps linearly from f0 to f0 + BW.
 *
 * @param {object} config - Sonar config with sampleRate, chirpStartHz, bandwidthHz, chirpSamples, chirpDurationMs
 * @returns {Float32Array} - Chirp samples, values in [-1, 1]
 */
export function generateChirp(config) {
  const {
    sampleRate,
    chirpStartHz: f0,
    bandwidthHz: BW,
    chirpSamples: N,
    chirpDurationMs,
  } = config;

  const T = chirpDurationMs / 1000; // seconds
  const chirpRate = BW / T;         // Hz/s — how fast frequency sweeps
  const samples = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    // Phase = 2π × (f0 × t + chirpRate/2 × t²)
    const phase = 2 * Math.PI * (f0 * t + (chirpRate / 2) * t * t);
    samples[i] = Math.sin(phase);
  }

  return samples;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/dsp/chirp.test.js
```

Expected: 4 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dsp/chirp.js tests/dsp/chirp.test.js
git commit -m "feat: add FMCW chirp generator with frequency sweep validation"
```

---

### Task 4: Dechirp Processor

**Files:**
- Create: `src/dsp/dechirp.js`
- Create: `tests/dsp/dechirp.test.js`

> **What is dechirping?** Multiply the received signal by the transmitted chirp reference. If the received signal is a delayed copy of the chirp, the product contains a constant-frequency sinusoid whose frequency equals the beat frequency — directly proportional to the target's range. FFT of the product reveals peaks at each target's beat frequency.

- [ ] **Step 1: Write the failing test**

```js
// tests/dsp/dechirp.test.js
import { describe, it, expect } from 'vitest';
import { dechirp } from '../../src/dsp/dechirp.js';
import { generateChirp } from '../../src/dsp/chirp.js';
import { SONAR } from '../../src/config.js';

describe('dechirp', () => {
  it('detects a synthetic echo at a known delay', () => {
    const tx = generateChirp(SONAR);
    const N = SONAR.chirpSamples; // 960

    // Simulate an echo: TX delayed by `delaySamples`
    // Target at ~1m → delay = 2 * 1m / 343 m/s ≈ 5.83ms ≈ 280 samples
    const targetRange = 1.0; // meters
    const delaySamples = Math.round(2 * targetRange * SONAR.sampleRate / SONAR.speedOfSound);

    // Create RX: delayed copy of TX (with zero-padding)
    const rx = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const srcIdx = i - delaySamples;
      rx[i] = (srcIdx >= 0 && srcIdx < N) ? tx[srcIdx] * 0.5 : 0; // attenuated echo
    }

    const result = dechirp(tx, rx, SONAR);

    // result.spectrum is the magnitude spectrum of the dechirped signal
    // result.fftSize is the FFT size used (next power of 2 >= N)
    expect(result.spectrum).toBeInstanceOf(Float32Array);
    expect(result.fftSize).toBeGreaterThanOrEqual(N);

    // Find peak bin in the beat frequency spectrum
    let peakBin = 0;
    let peakMag = 0;
    for (let i = 1; i < result.fftSize / 2; i++) {
      if (result.spectrum[i] > peakMag) {
        peakMag = result.spectrum[i];
        peakBin = i;
      }
    }

    // Convert peak bin to range
    const beatFreq = peakBin * SONAR.sampleRate / result.fftSize;
    const estimatedRange = (beatFreq * SONAR.speedOfSound * SONAR.chirpDurationMs / 1000)
                           / (2 * SONAR.bandwidthHz);

    // Should be within one range resolution cell of 1.0m
    expect(Math.abs(estimatedRange - targetRange)).toBeLessThan(SONAR.rangeResolution * 2);
  });

  it('detects two targets at different ranges', () => {
    const tx = generateChirp(SONAR);
    const N = SONAR.chirpSamples;

    const target1 = 0.8; // m
    const target2 = 1.8; // m
    const delay1 = Math.round(2 * target1 * SONAR.sampleRate / SONAR.speedOfSound);
    const delay2 = Math.round(2 * target2 * SONAR.sampleRate / SONAR.speedOfSound);

    const rx = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const s1 = i - delay1;
      const s2 = i - delay2;
      if (s1 >= 0 && s1 < N) rx[i] += tx[s1] * 0.5;
      if (s2 >= 0 && s2 < N) rx[i] += tx[s2] * 0.3;
    }

    const result = dechirp(tx, rx, SONAR);

    // Should have at least 2 significant peaks
    const threshold = 0.1 * Math.max(...result.spectrum);
    let peakCount = 0;
    for (let i = 2; i < result.fftSize / 2 - 1; i++) {
      if (result.spectrum[i] > threshold &&
          result.spectrum[i] > result.spectrum[i - 1] &&
          result.spectrum[i] > result.spectrum[i + 1]) {
        peakCount++;
      }
    }
    expect(peakCount).toBeGreaterThanOrEqual(2);
  });

  it('returns near-zero spectrum for silence', () => {
    const tx = generateChirp(SONAR);
    const rx = new Float32Array(SONAR.chirpSamples).fill(0);
    const result = dechirp(tx, rx, SONAR);

    const maxMag = Math.max(...result.spectrum);
    expect(maxMag).toBeLessThan(1e-6);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/dsp/dechirp.test.js
```

Expected: FAIL — `dechirp` not found.

- [ ] **Step 3: Implement dechirp processor**

```js
// src/dsp/dechirp.js
import { fft, magnitude } from './fft.js';

/**
 * Dechirp processing: mix TX reference with RX signal, then FFT.
 *
 * Steps:
 * 1. Element-wise multiply tx × rx (mixing/dechirping)
 * 2. Zero-pad to next power of 2 for FFT
 * 3. FFT → magnitude spectrum
 *
 * @param {Float32Array} tx - Reference chirp signal
 * @param {Float32Array} rx - Received signal (same length as tx)
 * @param {object} config - Sonar config
 * @returns {{ spectrum: Float32Array, fftSize: number }}
 */
export function dechirp(tx, rx, config) {
  const N = tx.length;

  // Step 1: Mix (element-wise multiply)
  const mixed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    mixed[i] = tx[i] * rx[i];
  }

  // Step 2: Zero-pad to next power of 2
  const fftSize = nextPow2(N);
  const padded = new Float32Array(fftSize);
  padded.set(mixed);

  // Step 3: FFT and magnitude
  const spectrum = magnitude(fft(padded));

  return { spectrum, fftSize };
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/dsp/dechirp.test.js
```

Expected: 3 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dsp/dechirp.js tests/dsp/dechirp.test.js
git commit -m "feat: add dechirp processor — mix TX/RX and FFT for range extraction"
```

---

### Task 5: Peak Detector

**Files:**
- Create: `src/dsp/peak-detector.js`
- Create: `tests/dsp/peak-detector.test.js`

- [ ] **Step 1: Write the failing test**

```js
// tests/dsp/peak-detector.test.js
import { describe, it, expect } from 'vitest';
import { findPeaks } from '../../src/dsp/peak-detector.js';

describe('findPeaks', () => {
  it('finds a single clear peak', () => {
    // Synthetic spectrum with one peak at bin 10
    const spectrum = new Float32Array(64);
    spectrum[10] = 100;
    spectrum[9] = 20;
    spectrum[11] = 20;

    const peaks = findPeaks(spectrum, { minBin: 1, maxBin: 32, noiseMultiplier: 3 });
    expect(peaks).toHaveLength(1);
    expect(peaks[0].bin).toBe(10);
    expect(peaks[0].magnitude).toBe(100);
  });

  it('finds multiple peaks', () => {
    const spectrum = new Float32Array(128);
    spectrum[10] = 80;
    spectrum[9] = 15;
    spectrum[11] = 15;
    spectrum[30] = 50;
    spectrum[29] = 10;
    spectrum[31] = 10;

    const peaks = findPeaks(spectrum, { minBin: 1, maxBin: 64, noiseMultiplier: 3 });
    expect(peaks).toHaveLength(2);
    expect(peaks[0].bin).toBe(10); // sorted by magnitude descending
    expect(peaks[1].bin).toBe(30);
  });

  it('ignores peaks below noise floor', () => {
    const spectrum = new Float32Array(64);
    // Set uniform noise floor at 10
    spectrum.fill(10);
    // One peak barely above noise — should be ignored with multiplier=3
    spectrum[20] = 25;

    const peaks = findPeaks(spectrum, { minBin: 1, maxBin: 32, noiseMultiplier: 3 });
    expect(peaks).toHaveLength(0);
  });

  it('respects min/max bin bounds', () => {
    const spectrum = new Float32Array(64);
    spectrum[5] = 100;  // outside minBin
    spectrum[50] = 100; // outside maxBin
    spectrum[20] = 80;  // inside bounds

    const peaks = findPeaks(spectrum, { minBin: 10, maxBin: 40, noiseMultiplier: 2 });
    expect(peaks).toHaveLength(1);
    expect(peaks[0].bin).toBe(20);
  });

  it('returns empty array for flat spectrum', () => {
    const spectrum = new Float32Array(64).fill(5);
    const peaks = findPeaks(spectrum, { minBin: 1, maxBin: 32, noiseMultiplier: 3 });
    expect(peaks).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/dsp/peak-detector.test.js
```

Expected: FAIL — `findPeaks` not found.

- [ ] **Step 3: Implement peak detector**

```js
// src/dsp/peak-detector.js

/**
 * Find spectral peaks above the noise floor.
 *
 * A peak is a local maximum (spectrum[i] > spectrum[i-1] AND spectrum[i] > spectrum[i+1])
 * whose magnitude exceeds noiseMultiplier × median(spectrum) within the search range.
 *
 * @param {Float32Array} spectrum - Magnitude spectrum
 * @param {object} opts
 * @param {number} opts.minBin - Start of search range (inclusive)
 * @param {number} opts.maxBin - End of search range (exclusive)
 * @param {number} opts.noiseMultiplier - Peak must exceed this × noise floor
 * @returns {Array<{bin: number, magnitude: number}>} - Peaks sorted by magnitude descending
 */
export function findPeaks(spectrum, { minBin, maxBin, noiseMultiplier }) {
  // Estimate noise floor as median of magnitudes in search range
  const slice = [];
  for (let i = minBin; i < maxBin; i++) {
    slice.push(spectrum[i]);
  }
  slice.sort((a, b) => a - b);
  const noiseFloor = slice[Math.floor(slice.length / 2)];
  const threshold = noiseFloor * noiseMultiplier;

  const peaks = [];
  for (let i = minBin + 1; i < maxBin - 1; i++) {
    if (spectrum[i] > spectrum[i - 1] &&
        spectrum[i] > spectrum[i + 1] &&
        spectrum[i] > threshold) {
      peaks.push({ bin: i, magnitude: spectrum[i] });
    }
  }

  // Sort by magnitude descending
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  return peaks;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/dsp/peak-detector.test.js
```

Expected: 5 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/dsp/peak-detector.js tests/dsp/peak-detector.test.js
git commit -m "feat: add spectral peak detector with noise floor estimation"
```

---

## Phase B: Sonar Pipeline + Presence Detection

### Task 6: Range Estimator

**Files:**
- Create: `src/sonar/range-estimator.js`
- Create: `tests/sonar/range-estimator.test.js`

- [ ] **Step 1: Write the failing test**

```js
// tests/sonar/range-estimator.test.js
import { describe, it, expect } from 'vitest';
import { estimateRanges } from '../../src/sonar/range-estimator.js';
import { SONAR } from '../../src/config.js';

describe('estimateRanges', () => {
  it('converts a single peak bin to correct range', () => {
    // Target at 1.0m → beat freq ≈ 1166 Hz
    // With fftSize=1024, bin = 1166 * 1024 / 48000 ≈ 24.9 → bin 25
    const fftSize = 1024;
    const peaks = [{ bin: 25, magnitude: 100 }];

    const ranges = estimateRanges(peaks, fftSize, SONAR);

    expect(ranges).toHaveLength(1);
    expect(ranges[0].range).toBeCloseTo(1.0, 0); // within 0.1m
    expect(ranges[0].power).toBe(100);
  });

  it('converts multiple peaks to sorted ranges', () => {
    const fftSize = 1024;
    // bin 25 → ~1.0m, bin 50 → ~2.0m
    const peaks = [
      { bin: 50, magnitude: 80 },
      { bin: 25, magnitude: 100 },
    ];

    const ranges = estimateRanges(peaks, fftSize, SONAR);

    expect(ranges).toHaveLength(2);
    // Sorted by range ascending
    expect(ranges[0].range).toBeLessThan(ranges[1].range);
  });

  it('filters out targets beyond max range', () => {
    const fftSize = 1024;
    // bin 200 → way beyond max range
    const peaks = [
      { bin: 25, magnitude: 100 },
      { bin: 200, magnitude: 50 },
    ];

    const ranges = estimateRanges(peaks, fftSize, SONAR);

    // Only the in-range target should remain
    expect(ranges).toHaveLength(1);
    expect(ranges[0].range).toBeCloseTo(1.0, 0);
  });

  it('returns empty array for no peaks', () => {
    const ranges = estimateRanges([], 1024, SONAR);
    expect(ranges).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/sonar/range-estimator.test.js
```

Expected: FAIL.

- [ ] **Step 3: Implement range estimator**

```js
// src/sonar/range-estimator.js

/**
 * Convert spectral peak bins to physical range estimates.
 *
 * R = (f_beat × c × T) / (2 × BW)
 * f_beat = bin × Fs / fftSize
 *
 * @param {Array<{bin: number, magnitude: number}>} peaks
 * @param {number} fftSize
 * @param {object} config - Sonar config
 * @returns {Array<{range: number, power: number}>} - Sorted by range ascending
 */
export function estimateRanges(peaks, fftSize, config) {
  const { sampleRate, speedOfSound, chirpDurationMs, bandwidthHz, maxRange } = config;
  const T = chirpDurationMs / 1000;

  const results = [];

  for (const peak of peaks) {
    const beatFreq = peak.bin * sampleRate / fftSize;
    const range = (beatFreq * speedOfSound * T) / (2 * bandwidthHz);

    if (range <= maxRange && range > 0) {
      results.push({ range, power: peak.magnitude });
    }
  }

  results.sort((a, b) => a.range - b.range);
  return results;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/sonar/range-estimator.test.js
```

Expected: 4 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sonar/range-estimator.js tests/sonar/range-estimator.test.js
git commit -m "feat: add range estimator — beat frequency to physical distance"
```

---

### Task 7: Motion Detector (Doppler)

**Files:**
- Create: `src/sonar/motion-detector.js`
- Create: `tests/sonar/motion-detector.test.js`

> **How Doppler works here:** Compare the phase of the same range bin across consecutive chirp frames. If a target is moving, the phase of its beat frequency shifts proportionally to its radial velocity. Phase difference Δφ between frames → velocity = (Δφ × c) / (4π × fc × T_frame), where fc is the carrier center frequency.

- [ ] **Step 1: Write the failing test**

```js
// tests/sonar/motion-detector.test.js
import { describe, it, expect } from 'vitest';
import { MotionDetector } from '../../src/sonar/motion-detector.js';
import { SONAR } from '../../src/config.js';

describe('MotionDetector', () => {
  it('reports no motion when ranges are identical between frames', () => {
    const detector = new MotionDetector(SONAR);

    const frame1 = [{ range: 1.5, power: 80 }];
    const frame2 = [{ range: 1.5, power: 82 }];

    detector.pushFrame(frame1);
    const result = detector.pushFrame(frame2);

    expect(result.motion).toBe(false);
    expect(result.targets).toHaveLength(1);
    expect(Math.abs(result.targets[0].velocity)).toBeLessThan(SONAR.rangeResolution * 20); // ~stationary
  });

  it('detects approaching motion (decreasing range)', () => {
    const detector = new MotionDetector(SONAR);

    const frame1 = [{ range: 2.0, power: 60 }];
    const frame2 = [{ range: 1.7, power: 70 }]; // moved 0.3m closer

    detector.pushFrame(frame1);
    const result = detector.pushFrame(frame2);

    expect(result.motion).toBe(true);
    expect(result.targets[0].velocity).toBeLessThan(0); // negative = approaching
  });

  it('detects departing motion (increasing range)', () => {
    const detector = new MotionDetector(SONAR);

    const frame1 = [{ range: 1.0, power: 80 }];
    const frame2 = [{ range: 1.5, power: 60 }]; // moved 0.5m away

    detector.pushFrame(frame1);
    const result = detector.pushFrame(frame2);

    expect(result.motion).toBe(true);
    expect(result.targets[0].velocity).toBeGreaterThan(0); // positive = departing
  });

  it('detects target appearing (no previous frame)', () => {
    const detector = new MotionDetector(SONAR);

    const frame1 = [];
    const frame2 = [{ range: 2.0, power: 50 }];

    detector.pushFrame(frame1);
    const result = detector.pushFrame(frame2);

    expect(result.motion).toBe(true);
    expect(result.targets[0].appeared).toBe(true);
  });

  it('detects target disappearing', () => {
    const detector = new MotionDetector(SONAR);

    const frame1 = [{ range: 1.5, power: 70 }];
    const frame2 = [];

    detector.pushFrame(frame1);
    const result = detector.pushFrame(frame2);

    expect(result.motion).toBe(true);
    expect(result.disappeared).toBe(true);
  });

  it('returns null on first frame (no comparison possible)', () => {
    const detector = new MotionDetector(SONAR);
    const result = detector.pushFrame([{ range: 1.0, power: 80 }]);
    expect(result).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/sonar/motion-detector.test.js
```

Expected: FAIL.

- [ ] **Step 3: Implement motion detector**

```js
// src/sonar/motion-detector.js

/**
 * Frame-to-frame motion detection via range differencing.
 *
 * Tracks the closest target across consecutive frames and computes
 * radial velocity from the change in range over the frame interval.
 *
 * Positive velocity = moving away from phone.
 * Negative velocity = moving toward phone.
 */
export class MotionDetector {
  constructor(config) {
    this.config = config;
    this.prevFrame = null;
    this.frameIntervalMs = config.chirpDurationMs + config.guardIntervalMs; // 50ms
  }

  /**
   * @param {Array<{range: number, power: number}>} ranges - Sorted by range
   * @returns {null | {motion: boolean, targets: Array, disappeared: boolean}}
   */
  pushFrame(ranges) {
    const prev = this.prevFrame;
    this.prevFrame = ranges;

    if (prev === null) return null;

    const dt = this.frameIntervalMs / 1000; // seconds
    const targets = [];
    let disappeared = false;

    if (ranges.length === 0 && prev.length > 0) {
      // Target vanished
      return { motion: true, targets: [], disappeared: true };
    }

    for (const curr of ranges) {
      // Find closest match in previous frame
      const match = this._findClosest(prev, curr.range);

      if (!match) {
        // New target appeared
        targets.push({
          range: curr.range,
          power: curr.power,
          velocity: 0,
          appeared: true,
        });
        continue;
      }

      const velocity = (curr.range - match.range) / dt;

      targets.push({
        range: curr.range,
        power: curr.power,
        velocity,
        appeared: false,
      });
    }

    const motionThreshold = this.config.rangeResolution / dt * 0.5; // half a resolution cell per frame
    const motion = targets.some(t => t.appeared || Math.abs(t.velocity) > motionThreshold) || disappeared;

    return { motion, targets, disappeared };
  }

  _findClosest(prevRanges, targetRange) {
    if (prevRanges.length === 0) return null;

    let best = null;
    let bestDist = Infinity;

    for (const p of prevRanges) {
      const dist = Math.abs(p.range - targetRange);
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }

    // Only match if within 1m (reasonable max movement between frames at 20fps)
    return bestDist < 1.0 ? best : null;
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/sonar/motion-detector.test.js
```

Expected: 6 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sonar/motion-detector.js tests/sonar/motion-detector.test.js
git commit -m "feat: add frame-to-frame motion detector with velocity estimation"
```

---

### Task 8: Presence State Machine

**Files:**
- Create: `src/presence/state-machine.js`
- Create: `tests/presence/state-machine.test.js`

- [ ] **Step 1: Write the failing test**

```js
// tests/presence/state-machine.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { PresenceStateMachine, State } from '../../src/presence/state-machine.js';
import { PRESENCE } from '../../src/config.js';

describe('PresenceStateMachine', () => {
  let fsm;

  beforeEach(() => {
    fsm = new PresenceStateMachine(PRESENCE);
  });

  it('starts in AWAY state', () => {
    expect(fsm.state).toBe(State.AWAY);
  });

  it('transitions AWAY → APPROACHING on inbound motion', () => {
    fsm.update({
      motion: true,
      targets: [{ range: 2.5, velocity: -0.5, appeared: false, power: 60 }],
      disappeared: false,
    }, 0);

    expect(fsm.state).toBe(State.APPROACHING);
  });

  it('transitions APPROACHING → PRESENT after hold time with close stationary target', () => {
    // First: trigger approaching
    fsm.update({
      motion: true,
      targets: [{ range: 2.0, velocity: -0.5, appeared: false, power: 60 }],
      disappeared: false,
    }, 0);

    expect(fsm.state).toBe(State.APPROACHING);

    // Then: target is close and mostly stationary for stateHoldMs
    fsm.update({
      motion: false,
      targets: [{ range: 1.0, velocity: -0.05, appeared: false, power: 80 }],
      disappeared: false,
    }, PRESENCE.stateHoldMs + 1);

    expect(fsm.state).toBe(State.PRESENT);
  });

  it('transitions PRESENT → LEAVING on outbound motion', () => {
    // Force to PRESENT state
    fsm._forceState(State.PRESENT, 0);

    fsm.update({
      motion: true,
      targets: [{ range: 2.0, velocity: 0.8, appeared: false, power: 50 }],
      disappeared: false,
    }, 5000);

    expect(fsm.state).toBe(State.LEAVING);
  });

  it('transitions LEAVING → AWAY after target disappears + hold time', () => {
    fsm._forceState(State.LEAVING, 0);

    fsm.update({
      motion: true,
      targets: [],
      disappeared: true,
    }, PRESENCE.stateHoldMs + 1);

    expect(fsm.state).toBe(State.AWAY);
  });

  it('transitions APPROACHING → AWAY if target disappears quickly', () => {
    fsm._forceState(State.APPROACHING, 0);

    fsm.update({
      motion: true,
      targets: [],
      disappeared: true,
    }, 500);

    expect(fsm.state).toBe(State.AWAY);
  });

  it('stays PRESENT while target is close and stationary', () => {
    fsm._forceState(State.PRESENT, 0);

    for (let t = 1000; t < 10000; t += 1000) {
      fsm.update({
        motion: false,
        targets: [{ range: 0.8, velocity: 0.02, appeared: false, power: 90 }],
        disappeared: false,
      }, t);
    }

    expect(fsm.state).toBe(State.PRESENT);
  });

  it('emits state change events', () => {
    const transitions = [];
    fsm.onTransition((from, to, ts) => transitions.push({ from, to, ts }));

    fsm.update({
      motion: true,
      targets: [{ range: 2.0, velocity: -0.5, appeared: false, power: 60 }],
      disappeared: false,
    }, 100);

    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toEqual({
      from: State.AWAY,
      to: State.APPROACHING,
      ts: 100,
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/presence/state-machine.test.js
```

Expected: FAIL.

- [ ] **Step 3: Implement presence state machine**

```js
// src/presence/state-machine.js

export const State = Object.freeze({
  AWAY: 'AWAY',
  APPROACHING: 'APPROACHING',
  PRESENT: 'PRESENT',
  LEAVING: 'LEAVING',
});

/**
 * Finite state machine for presence detection.
 *
 * State transitions:
 *   AWAY → APPROACHING       (motion detected, target approaching)
 *   APPROACHING → PRESENT    (target close + stationary for holdTime)
 *   APPROACHING → AWAY       (target disappeared)
 *   PRESENT → LEAVING        (target moving away)
 *   LEAVING → AWAY           (target gone + holdTime elapsed)
 *   LEAVING → PRESENT        (target stopped leaving)
 */
export class PresenceStateMachine {
  constructor(config) {
    this.config = config;
    this.state = State.AWAY;
    this.stateEnteredAt = 0;
    this._listeners = [];
  }

  onTransition(fn) {
    this._listeners.push(fn);
  }

  /**
   * @param {object} reading - Motion detector output
   * @param {number} timestampMs - Current time in ms
   */
  update(reading, timestampMs) {
    const elapsed = timestampMs - this.stateEnteredAt;
    const closest = reading.targets?.[0] ?? null;
    const nextState = this._nextState(reading, closest, elapsed);

    if (nextState !== this.state) {
      const prev = this.state;
      this.state = nextState;
      this.stateEnteredAt = timestampMs;
      for (const fn of this._listeners) fn(prev, nextState, timestampMs);
    }
  }

  _nextState(reading, closest, elapsed) {
    switch (this.state) {
      case State.AWAY:
        if (reading.motion && closest && closest.velocity < this.config.approachingDoppler) {
          return State.APPROACHING;
        }
        if (closest && closest.appeared) {
          return State.APPROACHING;
        }
        return State.AWAY;

      case State.APPROACHING:
        if (reading.disappeared || !closest) {
          return State.AWAY;
        }
        if (!reading.motion &&
            closest.range < this.config.presenceMaxDistance &&
            elapsed >= this.config.stateHoldMs) {
          return State.PRESENT;
        }
        return State.APPROACHING;

      case State.PRESENT:
        if (reading.disappeared) {
          return State.LEAVING;
        }
        if (closest && closest.velocity > this.config.leavingDoppler && reading.motion) {
          return State.LEAVING;
        }
        return State.PRESENT;

      case State.LEAVING:
        if (reading.disappeared && elapsed >= this.config.stateHoldMs) {
          return State.AWAY;
        }
        if (reading.disappeared) {
          return State.AWAY; // Gone immediately if disappeared
        }
        if (closest && !reading.motion) {
          return State.PRESENT; // Stopped leaving
        }
        return State.LEAVING;

      default:
        return State.AWAY;
    }
  }

  /** For testing — force a specific state */
  _forceState(state, timestampMs) {
    this.state = state;
    this.stateEnteredAt = timestampMs;
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/presence/state-machine.test.js
```

Expected: 8 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/presence/state-machine.js tests/presence/state-machine.test.js
git commit -m "feat: add presence FSM — AWAY/APPROACHING/PRESENT/LEAVING transitions"
```

---

### Task 9: Web Audio Pipeline

**Files:**
- Create: `src/sonar/processor.worklet.js`
- Create: `src/sonar/pipeline.js`
- Create: `public/index.html`

> **No unit test for this task.** The Web Audio API requires a browser context. Validation is manual: open the page, grant mic permission, verify console output shows range readings.

- [ ] **Step 1: Write the AudioWorklet processor**

```js
// src/sonar/processor.worklet.js

/**
 * AudioWorklet processor that captures mic input frames
 * synchronized with chirp emission timing.
 *
 * Runs in a separate thread. Communicates with main thread via port messages.
 */
class SonarProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.frameSamples = 0;
    this.collecting = false;

    this.port.onmessage = (e) => {
      if (e.data.type === 'start') {
        this.frameSamples = e.data.frameSamples;
        this.collecting = true;
        this.buffer = [];
      }
      if (e.data.type === 'stop') {
        this.collecting = false;
      }
    };
  }

  process(inputs) {
    if (!this.collecting) return true;

    const input = inputs[0]?.[0]; // mono
    if (!input) return true;

    // Accumulate samples
    for (let i = 0; i < input.length; i++) {
      this.buffer.push(input[i]);
    }

    // When we have a full frame, send it to the main thread
    if (this.buffer.length >= this.frameSamples) {
      const frame = new Float32Array(this.buffer.slice(0, this.frameSamples));
      this.port.postMessage({ type: 'frame', data: frame }, [frame.buffer]);
      this.buffer = this.buffer.slice(this.frameSamples);
    }

    return true; // keep processor alive
  }
}

registerProcessor('sonar-processor', SonarProcessor);
```

- [ ] **Step 2: Write the pipeline orchestrator**

```js
// src/sonar/pipeline.js
import { generateChirp } from '../dsp/chirp.js';
import { dechirp } from '../dsp/dechirp.js';
import { findPeaks } from '../dsp/peak-detector.js';
import { estimateRanges } from './range-estimator.js';
import { MotionDetector } from './motion-detector.js';
import { SONAR } from '../config.js';

/**
 * Web Audio sonar pipeline.
 *
 * Manages: AudioContext, speaker output, mic input, AudioWorklet,
 * and wires DSP processing on each captured frame.
 */
export class SonarPipeline {
  constructor() {
    this.ctx = null;
    this.chirpBuffer = null;
    this.motionDetector = new MotionDetector(SONAR);
    this.running = false;
    this.chirpRateHz = 1; // chirps per second (adjustable)
    this._intervalId = null;
    this._listeners = [];
  }

  onReading(fn) {
    this._listeners.push(fn);
  }

  async start() {
    // 1. Create AudioContext at 48kHz
    this.ctx = new AudioContext({ sampleRate: SONAR.sampleRate });

    // 2. Generate chirp reference
    const chirpSamples = generateChirp(SONAR);
    this.chirpBuffer = this.ctx.createBuffer(1, chirpSamples.length, SONAR.sampleRate);
    this.chirpBuffer.getChannelData(0).set(chirpSamples);
    this.chirpRef = chirpSamples;

    // 3. Set up mic input
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,  // CRITICAL: AEC would destroy our chirp
        noiseSuppression: false,  // Same — would filter ultrasonic band
        autoGainControl: false,   // Prevent AGC from squashing chirp
        sampleRate: SONAR.sampleRate,
      },
    });
    const micSource = this.ctx.createMediaStreamSource(stream);

    // 4. Load AudioWorklet
    await this.ctx.audioWorklet.addModule('/src/sonar/processor.worklet.js');
    this.workletNode = new AudioWorkletNode(this.ctx, 'sonar-processor');

    // Tell worklet how many samples per frame
    this.workletNode.port.postMessage({
      type: 'start',
      frameSamples: SONAR.chirpSamples, // capture chirp-duration worth of samples
    });

    // Handle captured frames
    this.workletNode.port.onmessage = (e) => {
      if (e.data.type === 'frame') {
        this._processFrame(e.data.data);
      }
    };

    // Connect mic → worklet (worklet output goes nowhere, it's capture-only)
    micSource.connect(this.workletNode);
    this.workletNode.connect(this.ctx.destination); // required for worklet to run

    // 5. Start chirping
    this.running = true;
    this._scheduleChirps();
  }

  stop() {
    this.running = false;
    if (this._intervalId) clearInterval(this._intervalId);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'stop' });
    }
    if (this.ctx) this.ctx.close();
  }

  setChirpRate(hz) {
    this.chirpRateHz = hz;
    if (this.running) {
      clearInterval(this._intervalId);
      this._scheduleChirps();
    }
  }

  _scheduleChirps() {
    const intervalMs = 1000 / this.chirpRateHz;
    this._intervalId = setInterval(() => this._emitChirp(), intervalMs);
    this._emitChirp(); // fire immediately
  }

  _emitChirp() {
    if (!this.running || !this.ctx) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.chirpBuffer;
    source.connect(this.ctx.destination);
    source.start();
  }

  _processFrame(rxSamples) {
    // 1. Dechirp
    const { spectrum, fftSize } = dechirp(this.chirpRef, rxSamples, SONAR);

    // 2. Find peaks — search bins corresponding to 0.2m to 3.4m
    const minBeatHz = (2 * 0.2 * SONAR.bandwidthHz) / (SONAR.speedOfSound * SONAR.chirpDurationMs / 1000);
    const maxBeatHz = (2 * SONAR.maxRange * SONAR.bandwidthHz) / (SONAR.speedOfSound * SONAR.chirpDurationMs / 1000);
    const minBin = Math.max(1, Math.floor(minBeatHz * fftSize / SONAR.sampleRate));
    const maxBin = Math.min(fftSize / 2, Math.ceil(maxBeatHz * fftSize / SONAR.sampleRate));

    const peaks = findPeaks(spectrum, { minBin, maxBin, noiseMultiplier: 4 });

    // 3. Convert to ranges
    const ranges = estimateRanges(peaks, fftSize, SONAR);

    // 4. Motion detection
    const motion = this.motionDetector.pushFrame(ranges);

    // 5. Emit reading
    const reading = {
      timestamp: performance.now(),
      ranges,
      motion,
      spectrum, // for visualization
      fftSize,
    };

    for (const fn of this._listeners) fn(reading);
  }
}
```

- [ ] **Step 3: Write index.html**

```html
<!-- public/index.html -->
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Sonar Sentry PoC</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'SF Mono', 'Fira Code', monospace;
      background: #0a0a0a;
      color: #e0e0e0;
      padding: 20px;
    }
    h1 { color: #00ff88; margin-bottom: 10px; font-size: 1.4em; }
    .status { margin: 10px 0; font-size: 0.9em; color: #888; }
    .controls { margin: 15px 0; }
    button {
      background: #1a1a2e;
      color: #00ff88;
      border: 1px solid #00ff88;
      padding: 8px 20px;
      font-family: inherit;
      cursor: pointer;
      margin-right: 10px;
    }
    button:hover { background: #00ff8822; }
    button:disabled { opacity: 0.3; cursor: not-allowed; }
    #dashboard {
      margin-top: 20px;
      border: 1px solid #222;
      background: #111;
    }
    .readings {
      margin-top: 15px;
      font-size: 0.85em;
      max-height: 200px;
      overflow-y: auto;
      background: #111;
      padding: 10px;
      border: 1px solid #222;
    }
    .state-badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 3px;
      font-weight: bold;
      font-size: 1.1em;
    }
    .state-AWAY { background: #333; color: #888; }
    .state-APPROACHING { background: #ff880033; color: #ff8800; }
    .state-PRESENT { background: #00ff8833; color: #00ff88; }
    .state-LEAVING { background: #ff440033; color: #ff4444; }
  </style>
</head>
<body>
  <h1>SONAR SENTRY</h1>
  <p class="status" id="status">Ready. Click Start to begin ultrasonic scanning.</p>

  <div class="controls">
    <button id="btn-start">Start Sonar</button>
    <button id="btn-stop" disabled>Stop</button>
    <button id="btn-sentry" disabled>Sentry Mode</button>
    <span class="state-badge state-AWAY" id="state-badge">AWAY</span>
  </div>

  <canvas id="dashboard" width="800" height="400"></canvas>

  <div class="readings" id="readings"></div>

  <script type="module" src="/src/main.js"></script>
</body>
</html>
```

- [ ] **Step 4: Verify in browser**

```bash
cd /home/eddy/ai_related/sentry && npx vite
```

Open `http://localhost:3000`, click "Start Sonar", grant mic permission. Check browser console for `reading` logs. Clap or wave hand near phone/laptop — you should see range values change in the console.

Expected: Console shows objects like `{ timestamp: ..., ranges: [{range: 1.2, power: 45}], motion: {...} }`

- [ ] **Step 5: Commit**

```bash
git add src/sonar/pipeline.js src/sonar/processor.worklet.js public/index.html
git commit -m "feat: add Web Audio sonar pipeline — chirp emission + mic capture + dechirp"
```

---

### Task 10: Visualization Dashboard

**Files:**
- Create: `src/viz/dashboard.js`
- Create: `src/main.js`

- [ ] **Step 1: Implement the canvas dashboard**

```js
// src/viz/dashboard.js

/**
 * Real-time sonar visualization on a canvas element.
 *
 * Layout (top to bottom):
 * - Range plot: horizontal bars showing detected target distances
 * - Spectrogram: scrolling frequency-time display of beat spectrum
 * - State indicator: current presence state with transition history
 */
export class Dashboard {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    this.width = this.canvas.width;
    this.height = this.canvas.height;

    // Spectrogram history (scrolling columns)
    this.spectrogramCols = [];
    this.maxCols = this.width;

    // State history for timeline
    this.stateHistory = [];
  }

  /**
   * @param {object} reading - From SonarPipeline
   * @param {string} presenceState - Current FSM state
   */
  draw(reading, presenceState) {
    const ctx = this.ctx;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, this.width, this.height);

    const rangeHeight = 120;
    const spectrogramHeight = 220;
    const stateHeight = 60;

    // --- Range plot (top) ---
    this._drawRangePlot(ctx, 0, 0, this.width, rangeHeight, reading);

    // --- Spectrogram (middle) ---
    this._drawSpectrogram(ctx, 0, rangeHeight, this.width, spectrogramHeight, reading);

    // --- State bar (bottom) ---
    this._drawStateBar(ctx, 0, rangeHeight + spectrogramHeight, this.width, stateHeight, presenceState);
  }

  _drawRangePlot(ctx, x, y, w, h, reading) {
    ctx.save();
    ctx.translate(x, y);

    // Title
    ctx.fillStyle = '#666';
    ctx.font = '11px monospace';
    ctx.fillText('RANGE (m)', 5, 14);

    // Scale: 0m to 3.5m
    const maxRange = 3.5;
    const barY = 25;
    const barH = h - 35;

    // Grid lines every 0.5m
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1;
    for (let r = 0; r <= maxRange; r += 0.5) {
      const px = (r / maxRange) * w;
      ctx.beginPath();
      ctx.moveTo(px, barY);
      ctx.lineTo(px, barY + barH);
      ctx.stroke();

      ctx.fillStyle = '#444';
      ctx.fillText(`${r.toFixed(1)}`, px - 8, barY + barH + 12);
    }

    // Draw detected targets as glowing bars
    if (reading.ranges) {
      for (const target of reading.ranges) {
        const px = (target.range / maxRange) * w;
        const intensity = Math.min(1, target.power / 100);

        // Glow
        const gradient = ctx.createRadialGradient(px, barY + barH / 2, 0, px, barY + barH / 2, 30);
        gradient.addColorStop(0, `rgba(0, 255, 136, ${intensity})`);
        gradient.addColorStop(1, 'rgba(0, 255, 136, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(px - 30, barY, 60, barH);

        // Marker line
        ctx.strokeStyle = `rgba(0, 255, 136, ${intensity})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px, barY);
        ctx.lineTo(px, barY + barH);
        ctx.stroke();

        // Range label
        ctx.fillStyle = '#00ff88';
        ctx.fillText(`${target.range.toFixed(2)}m`, px - 15, barY - 3);
      }
    }

    ctx.restore();
  }

  _drawSpectrogram(ctx, x, y, w, h, reading) {
    ctx.save();
    ctx.translate(x, y);

    ctx.fillStyle = '#666';
    ctx.font = '11px monospace';
    ctx.fillText('BEAT SPECTRUM', 5, 14);

    if (reading.spectrum) {
      // Normalize spectrum column
      const half = reading.fftSize / 2;
      const col = new Float32Array(half);
      let maxVal = 0;
      for (let i = 0; i < half; i++) {
        col[i] = reading.spectrum[i];
        if (col[i] > maxVal) maxVal = col[i];
      }
      if (maxVal > 0) {
        for (let i = 0; i < half; i++) col[i] /= maxVal;
      }

      this.spectrogramCols.push(col);
      if (this.spectrogramCols.length > this.maxCols) {
        this.spectrogramCols.shift();
      }
    }

    // Draw spectrogram
    const plotY = 20;
    const plotH = h - 25;
    const colWidth = Math.max(1, Math.floor(w / this.maxCols));

    for (let c = 0; c < this.spectrogramCols.length; c++) {
      const col = this.spectrogramCols[c];
      const binH = plotH / col.length;
      const px = c * colWidth;

      for (let b = 0; b < Math.min(col.length, 100); b++) {
        const intensity = col[b];
        const r = Math.floor(intensity * 255);
        const g = Math.floor(intensity * 136);
        ctx.fillStyle = `rgb(${r}, ${g}, 0)`;
        ctx.fillRect(px, plotY + plotH - b * (plotH / 100), colWidth, plotH / 100);
      }
    }

    ctx.restore();
  }

  _drawStateBar(ctx, x, y, w, h, state) {
    ctx.save();
    ctx.translate(x, y);

    const colors = {
      AWAY: '#555',
      APPROACHING: '#ff8800',
      PRESENT: '#00ff88',
      LEAVING: '#ff4444',
    };

    ctx.fillStyle = colors[state] || '#555';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#000';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(state, w / 2, h / 2 + 8);
    ctx.textAlign = 'left';

    ctx.restore();
  }
}
```

- [ ] **Step 2: Wire everything together in main.js**

```js
// src/main.js
import { SonarPipeline } from './sonar/pipeline.js';
import { PresenceStateMachine, State } from './presence/state-machine.js';
import { Dashboard } from './viz/dashboard.js';
import { PRESENCE, SENTRY } from './config.js';

const pipeline = new SonarPipeline();
const presence = new PresenceStateMachine(PRESENCE);
const dashboard = new Dashboard('dashboard');

const statusEl = document.getElementById('status');
const stateEl = document.getElementById('state-badge');
const readingsEl = document.getElementById('readings');
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');
const btnSentry = document.getElementById('btn-sentry');

// Wire presence state changes to UI
presence.onTransition((from, to, ts) => {
  stateEl.textContent = to;
  stateEl.className = `state-badge state-${to}`;

  const line = document.createElement('div');
  line.textContent = `[${new Date(ts).toLocaleTimeString()}] ${from} → ${to}`;
  line.style.color = { APPROACHING: '#ff8800', PRESENT: '#00ff88', LEAVING: '#ff4444', AWAY: '#888' }[to];
  readingsEl.prepend(line);
});

// Wire sonar readings to presence FSM + dashboard
pipeline.onReading((reading) => {
  if (reading.motion) {
    presence.update(reading.motion, reading.timestamp);
  }
  dashboard.draw(reading, presence.state);

  // Log closest target
  if (reading.ranges.length > 0) {
    const closest = reading.ranges[0];
    statusEl.textContent = `Closest: ${closest.range.toFixed(2)}m | Power: ${closest.power.toFixed(0)} | State: ${presence.state}`;
  } else {
    statusEl.textContent = `No targets detected | State: ${presence.state}`;
  }
});

// Button handlers
btnStart.addEventListener('click', async () => {
  try {
    await pipeline.start();
    pipeline.setChirpRate(SENTRY.level0RateHz); // start slow
    statusEl.textContent = 'Sonar active — scanning at 0.5 Hz';
    btnStart.disabled = true;
    btnStop.disabled = false;
    btnSentry.disabled = false;
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    console.error(err);
  }
});

btnStop.addEventListener('click', () => {
  pipeline.stop();
  statusEl.textContent = 'Stopped.';
  btnStart.disabled = false;
  btnStop.disabled = true;
  btnSentry.disabled = true;
});

btnSentry.addEventListener('click', () => {
  pipeline.setChirpRate(SENTRY.level1RateHz); // ramp up
  statusEl.textContent = 'SENTRY MODE — scanning at 10 Hz';
  btnSentry.disabled = true;
});
```

- [ ] **Step 3: Verify in browser**

```bash
cd /home/eddy/ai_related/sentry && npx vite
```

Open `http://localhost:3000`. Click Start. You should see:
- The spectrogram scrolling with received signal energy
- Range markers appearing when you move your hand near the mic
- The state badge transitioning as you approach/leave

- [ ] **Step 4: Commit**

```bash
git add src/viz/dashboard.js src/main.js
git commit -m "feat: add real-time visualization dashboard and wire main entry point"
```

---

## Phase C: Sentry Mode + Agent Integration

### Task 11: Sentry Mode Escalation Ladder

**Files:**
- Create: `src/sentry/escalation.js`
- Create: `tests/sentry/escalation.test.js`

- [ ] **Step 1: Write the failing test**

```js
// tests/sentry/escalation.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { SentryEscalation, Level } from '../../src/sentry/escalation.js';
import { SENTRY } from '../../src/config.js';
import { State } from '../../src/presence/state-machine.js';

describe('SentryEscalation', () => {
  let sentry;
  let actions;

  beforeEach(() => {
    actions = [];
    sentry = new SentryEscalation(SENTRY);
    sentry.onAction((action) => actions.push(action));
  });

  it('starts at Level 0 (AMBIENT)', () => {
    expect(sentry.level).toBe(Level.AMBIENT);
  });

  it('escalates to ALERT on motion detection', () => {
    sentry.update(State.APPROACHING, 0);
    expect(sentry.level).toBe(Level.ALERT);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'ramp_chirp_rate', rate: SENTRY.level1RateHz })
    );
  });

  it('escalates to CONFIRM after motion persists for confirmTime', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);

    expect(sentry.level).toBe(Level.CONFIRM);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'capture_photo' })
    );
  });

  it('escalates to NOTIFY after person confirmed', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true); // ML says it's a person

    expect(sentry.level).toBe(Level.NOTIFY);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'send_alert' })
    );
  });

  it('escalates to DETER after notify timeout with no user response', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);

    const notifyTime = actions.find(a => a.type === 'send_alert').timestamp;
    sentry.tick(notifyTime + SENTRY.notifyTimeoutMs + 1);

    expect(sentry.level).toBe(Level.DETER);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'play_alarm' })
    );
  });

  it('de-escalates to AMBIENT when target leaves', () => {
    sentry.update(State.APPROACHING, 0);
    expect(sentry.level).toBe(Level.ALERT);

    sentry.update(State.AWAY, 3000);
    expect(sentry.level).toBe(Level.AMBIENT);
  });

  it('does NOT de-escalate from NOTIFY without user acknowledgment', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);

    expect(sentry.level).toBe(Level.NOTIFY);

    // Target leaves, but we stay at NOTIFY — incident is open
    sentry.update(State.AWAY, 10000);
    expect(sentry.level).toBe(Level.NOTIFY);
  });

  it('acknowledges and resets to AMBIENT', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);

    sentry.acknowledge(); // user says "it's fine"
    expect(sentry.level).toBe(Level.AMBIENT);
  });

  it('escalates to DOCUMENT from DETER', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);
    const notifyTime = actions.find(a => a.type === 'send_alert').timestamp;
    sentry.tick(notifyTime + SENTRY.notifyTimeoutMs + 1);

    // DETER active, target still present
    sentry.update(State.PRESENT, notifyTime + SENTRY.notifyTimeoutMs + 5000);

    expect(sentry.level).toBe(Level.DOCUMENT);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'start_recording' })
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx vitest run tests/sentry/escalation.test.js
```

Expected: FAIL.

- [ ] **Step 3: Implement escalation ladder**

```js
// src/sentry/escalation.js
import { State } from '../presence/state-machine.js';

export const Level = Object.freeze({
  AMBIENT: 0,   // Slow chirps, baseline monitoring
  ALERT: 1,     // Motion detected, ramp up scanning
  CONFIRM: 2,   // Persistent motion, take photo, run person detection
  NOTIFY: 3,    // Person confirmed, send alert to user
  DETER: 4,     // No user response, play alarm
  DOCUMENT: 5,  // Continuous recording + timeline logging
});

/**
 * Sentry mode escalation ladder.
 *
 * Escalates based on presence state + time. Each level triggers
 * specific actions via the onAction callback. De-escalation requires
 * either the target leaving (levels 0-2) or user acknowledgment (levels 3+).
 */
export class SentryEscalation {
  constructor(config) {
    this.config = config;
    this.level = Level.AMBIENT;
    this.levelEnteredAt = 0;
    this.notifiedAt = null;
    this._listeners = [];
  }

  onAction(fn) {
    this._listeners.push(fn);
  }

  /**
   * @param {string} presenceState - From PresenceStateMachine
   * @param {number} timestampMs
   */
  update(presenceState, timestampMs) {
    const elapsed = timestampMs - this.levelEnteredAt;

    switch (this.level) {
      case Level.AMBIENT:
        if (presenceState === State.APPROACHING || presenceState === State.PRESENT) {
          this._escalateTo(Level.ALERT, timestampMs);
          this._emit({ type: 'ramp_chirp_rate', rate: this.config.level1RateHz, timestamp: timestampMs });
          this._emit({ type: 'start_audio_recording', timestamp: timestampMs });
        }
        break;

      case Level.ALERT:
        if (presenceState === State.AWAY) {
          this._escalateTo(Level.AMBIENT, timestampMs);
          this._emit({ type: 'ramp_chirp_rate', rate: this.config.level0RateHz, timestamp: timestampMs });
          return;
        }
        if (elapsed >= this.config.confirmTimeMs) {
          this._escalateTo(Level.CONFIRM, timestampMs);
          this._emit({ type: 'capture_photo', timestamp: timestampMs });
          this._emit({ type: 'run_person_detection', timestamp: timestampMs });
        }
        break;

      case Level.CONFIRM:
        if (presenceState === State.AWAY) {
          this._escalateTo(Level.AMBIENT, timestampMs);
          this._emit({ type: 'ramp_chirp_rate', rate: this.config.level0RateHz, timestamp: timestampMs });
        }
        // Wait for confirmPerson() call
        break;

      case Level.NOTIFY:
        // Do NOT de-escalate on AWAY — incident is open until acknowledged
        break;

      case Level.DETER:
        if (presenceState === State.PRESENT || presenceState === State.APPROACHING) {
          this._escalateTo(Level.DOCUMENT, timestampMs);
          this._emit({ type: 'start_recording', timestamp: timestampMs });
          this._emit({ type: 'log_timeline', event: 'target_still_present', timestamp: timestampMs });
        }
        break;

      case Level.DOCUMENT:
        // Stays here until acknowledged
        break;
    }
  }

  /** Called when person detection returns a result */
  confirmPerson(isPerson) {
    if (this.level !== Level.CONFIRM) return;
    if (isPerson) {
      const now = performance.now();
      this._escalateTo(Level.NOTIFY, now);
      this.notifiedAt = now;
      this._emit({ type: 'send_alert', timestamp: now });
    } else {
      // Not a person — de-escalate
      this._escalateTo(Level.AMBIENT, performance.now());
    }
  }

  /** Time-based escalation check (call periodically) */
  tick(timestampMs) {
    if (this.level === Level.NOTIFY && this.notifiedAt !== null) {
      if (timestampMs - this.notifiedAt >= this.config.notifyTimeoutMs) {
        this._escalateTo(Level.DETER, timestampMs);
        this._emit({ type: 'play_alarm', timestamp: timestampMs });
        this._emit({ type: 'flash_screen', timestamp: timestampMs });
      }
    }
  }

  /** User acknowledges the incident — reset to AMBIENT */
  acknowledge() {
    this._escalateTo(Level.AMBIENT, performance.now());
    this._emit({ type: 'ramp_chirp_rate', rate: this.config.level0RateHz, timestamp: performance.now() });
    this._emit({ type: 'incident_acknowledged', timestamp: performance.now() });
  }

  _escalateTo(newLevel, timestampMs) {
    this.level = newLevel;
    this.levelEnteredAt = timestampMs;
    if (newLevel === Level.AMBIENT) {
      this.notifiedAt = null;
    }
  }

  _emit(action) {
    for (const fn of this._listeners) fn(action);
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
npx vitest run tests/sentry/escalation.test.js
```

Expected: 9 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/sentry/escalation.js tests/sentry/escalation.test.js
git commit -m "feat: add sentry mode escalation ladder — 6 levels from ambient to document"
```

---

### Task 12: Wire Sentry Mode into Main App

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Update main.js to include sentry escalation**

Add the sentry integration to `src/main.js`. Insert after the existing `presence.onTransition` block:

```js
// Add import at top of file
import { SentryEscalation, Level } from './sentry/escalation.js';

// Add after the `const dashboard = ...` line
const sentry = new SentryEscalation(SENTRY);

// Wire sentry actions to UI and device capabilities
sentry.onAction((action) => {
  console.log('[SENTRY]', action.type, action);

  const line = document.createElement('div');
  line.style.color = '#ff4444';
  line.textContent = `[SENTRY ${new Date(action.timestamp).toLocaleTimeString()}] ${action.type}`;
  readingsEl.prepend(line);

  switch (action.type) {
    case 'ramp_chirp_rate':
      pipeline.setChirpRate(action.rate);
      break;
    case 'play_alarm':
      playAlarm();
      break;
    case 'flash_screen':
      document.body.style.background = '#ff0000';
      setTimeout(() => { document.body.style.background = '#0a0a0a'; }, 200);
      break;
    case 'capture_photo':
      statusEl.textContent = 'SENTRY: Capturing photo...';
      break;
    case 'send_alert':
      statusEl.textContent = 'SENTRY: Alert sent to your devices!';
      break;
  }
});

// Feed presence transitions into sentry
presence.onTransition((from, to, ts) => {
  // existing UI code stays...
  sentry.update(to, ts);
});

// Periodic tick for time-based escalation
setInterval(() => sentry.tick(performance.now()), 1000);

// Alarm sound generator
function playAlarm() {
  if (!pipeline.ctx) return;
  const osc = pipeline.ctx.createOscillator();
  const gain = pipeline.ctx.createGain();
  osc.frequency.value = 880;
  osc.type = 'square';
  gain.gain.value = 0.3;
  osc.connect(gain).connect(pipeline.ctx.destination);
  osc.start();
  osc.stop(pipeline.ctx.currentTime + 2);
}
```

Update the sentry button handler:

```js
// Replace existing btnSentry handler
btnSentry.addEventListener('click', () => {
  sentry.update(State.AMBIENT, performance.now()); // reset
  pipeline.setChirpRate(SENTRY.level0RateHz);
  statusEl.textContent = 'SENTRY MODE ACTIVE — monitoring room';
  btnSentry.textContent = 'Sentry Active';
  btnSentry.style.borderColor = '#ff4444';
  btnSentry.style.color = '#ff4444';
  btnSentry.disabled = true;
});
```

- [ ] **Step 2: Verify in browser**

```bash
npx vite
```

Open `http://localhost:3000`. Click Start → Sentry Mode. Walk into the room — watch the escalation levels progress in the readings log. The alarm should trigger if you stay for long enough without acknowledgment.

- [ ] **Step 3: Commit**

```bash
git add src/main.js
git commit -m "feat: wire sentry mode escalation into main UI with alarm and flash"
```

---

### Task 13: Run All Tests

**Files:** None (validation only)

- [ ] **Step 1: Run full test suite**

```bash
npx vitest run
```

Expected: All tests pass across all files:
- `tests/dsp/fft.test.js` — 5 tests
- `tests/dsp/chirp.test.js` — 4 tests
- `tests/dsp/dechirp.test.js` — 3 tests
- `tests/dsp/peak-detector.test.js` — 5 tests
- `tests/sonar/range-estimator.test.js` — 4 tests
- `tests/sonar/motion-detector.test.js` — 6 tests
- `tests/presence/state-machine.test.js` — 8 tests
- `tests/sentry/escalation.test.js` — 9 tests

**Total: 44 tests**

- [ ] **Step 2: Fix any failures**

If any test fails, investigate and fix before proceeding. Do not skip failing tests.

---

## Post-PoC: Agent Integration Sketch

> These are not TDD tasks — they're architecture notes for the next phase, after the web PoC validates the physics.

### Agent Tool Interface (agentd)

The sonar module becomes an agentd tool. The agent doesn't poll — it requests sonar readings when context demands it.

```python
# Sketch: agent/sonar_tool.py (for agentd integration, Phase 2)

class SonarSensor:
    """agentd tool — the agent calls this to get sonar readings."""

    def ping(self, mode="single") -> dict:
        """
        Emit chirp(s) and return processed reading.

        Args:
            mode: "single" (one chirp) or "burst" (5 chirps, averaged)

        Returns:
            {
                "motion": bool,
                "closest_range_m": float | None,
                "targets": [{"range_m": float, "velocity_ms": float}],
                "presence_state": "AWAY" | "APPROACHING" | "PRESENT" | "LEAVING",
                "confidence": float,  # 0-1, based on SNR
            }
        """
        ...

    def start_monitoring(self, rate_hz=0.5, callback=None):
        """Start continuous monitoring at given rate. Calls callback on state transitions."""
        ...

    def stop_monitoring(self):
        """Stop continuous monitoring."""
        ...
```

### Agent Reasoning Layer

```python
# Sketch: agent/presence_interpreter.py

class PresenceInterpreter:
    """
    Combines sonar + calendar + time-of-day + IMU for richer context.

    This is where the agent REASONS about what the sonar means,
    not just what it detects.
    """

    def interpret(self, sonar_reading, context):
        """
        sonar says "motion at 2m approaching" +
        calendar says "focus mode until 3pm" +
        time is 2:30pm →
        interpretation: "someone is approaching during focus time"
        action: trigger "do not disturb" automation
        """
        ...
```

### PreToolUse Guard Integration

Every automated action from the sentry agent passes through the intent-alignment guard before execution:

```
Sonar detects motion
  → Agent reasons: "intruder detected, should call emergency services"
  → PreToolUse guard evaluates: (task="security monitoring", tool="phone_call", args={number: "911"})
  → Guard verdict: BLOCK (policy: "never auto-dial emergency services without user confirmation")
  → Agent falls back to: send notification to user instead
```

This prevents the escalation chain from taking dangerous autonomous actions — the guard is the safety boundary between observation and action.

---

## Summary

| Phase | Tasks | What it validates |
|-------|-------|-------------------|
| **A: DSP Foundation** | 1-5 | Chirp generation, FFT, dechirp, peak detection, range math — all pure functions, fully tested |
| **B: Pipeline + Presence** | 6-10 | End-to-end audio pipeline, real-time visualization, presence FSM, motion detection |
| **C: Sentry Mode** | 11-13 | Escalation ladder, action triggers, alarm/flash/photo integration |
| **Post-PoC** | — | agentd tool interface, agent reasoning, PreToolUse guard (architecture only) |

**After completing Phase B, you will know:** Can your phone's speaker/mic actually resolve targets at room scale? This is the fundamental physics validation. If the answer is yes, everything else is software.
