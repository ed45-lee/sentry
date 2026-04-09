import { describe, it, expect } from 'vitest';
import { dechirp } from '../../src/dsp/dechirp.js';
import { generateChirp } from '../../src/dsp/chirp.js';
import { SONAR } from '../../src/config.js';

describe('dechirp', () => {
  it('detects a synthetic echo at a known delay', () => {
    const tx = generateChirp(SONAR);
    const N = SONAR.chirpSamples;

    // Target at ~1m → delay = 2 * 1m / 343 m/s ≈ 280 samples
    const targetRange = 1.0;
    const delaySamples = Math.round(2 * targetRange * SONAR.sampleRate / SONAR.speedOfSound);

    const rx = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const srcIdx = i - delaySamples;
      rx[i] = (srcIdx >= 0 && srcIdx < N) ? tx[srcIdx] * 0.5 : 0;
    }

    const result = dechirp(tx, rx, SONAR);

    expect(result.spectrum).toBeInstanceOf(Float32Array);
    expect(result.fftSize).toBeGreaterThanOrEqual(N);

    let peakBin = 0;
    let peakMag = 0;
    for (let i = 1; i < result.fftSize / 2; i++) {
      if (result.spectrum[i] > peakMag) {
        peakMag = result.spectrum[i];
        peakBin = i;
      }
    }

    const beatFreq = peakBin * SONAR.sampleRate / result.fftSize;
    const estimatedRange = (beatFreq * SONAR.speedOfSound * SONAR.chirpDurationMs / 1000)
                           / (2 * SONAR.bandwidthHz);

    expect(Math.abs(estimatedRange - targetRange)).toBeLessThan(SONAR.rangeResolution * 2);
  });

  it('detects two targets at different ranges', () => {
    const tx = generateChirp(SONAR);
    const N = SONAR.chirpSamples;

    const target1 = 0.8;
    const target2 = 1.8;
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
