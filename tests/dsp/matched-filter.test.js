import { describe, it, expect } from 'vitest';
import { matchedFilter, lagToRange } from '../../src/dsp/matched-filter.js';
import { generateChirp } from '../../src/dsp/chirp.js';
import { SONAR } from '../../src/config.js';

describe('matchedFilter', () => {
  it('finds the chirp at the correct delay in the received signal', () => {
    const chirp = generateChirp(SONAR);
    const N = chirp.length;

    // Simulate: silence + delayed chirp echo
    const delay = 100; // samples — should map to a physical range
    const received = new Float32Array(N + delay + 200); // extra space
    for (let i = 0; i < N; i++) {
      received[delay + i] = chirp[i] * 0.5; // attenuated echo
    }

    const corr = matchedFilter(chirp, received);

    // Peak should be at lag = delay
    let peakLag = 0;
    let peakVal = 0;
    for (let i = 0; i < corr.length; i++) {
      if (corr[i] > peakVal) {
        peakVal = corr[i];
        peakLag = i;
      }
    }

    expect(peakLag).toBe(delay);
    expect(peakVal).toBeGreaterThan(0);
  });

  it('finds two separated echoes', () => {
    const chirp = generateChirp(SONAR);
    const N = chirp.length;

    // Two echoes separated by more than chirp length
    const delay1 = 100;
    const delay2 = N + 200;
    const received = new Float32Array(delay2 + N + 100);
    for (let i = 0; i < N; i++) {
      received[delay1 + i] += chirp[i] * 0.8;
      received[delay2 + i] += chirp[i] * 0.3;
    }

    const corr = matchedFilter(chirp, received);

    // Find global max — should be at delay1
    let maxLag = 0, maxVal = 0;
    for (let i = 0; i < corr.length; i++) {
      if (corr[i] > maxVal) { maxVal = corr[i]; maxLag = i; }
    }
    expect(maxLag).toBe(delay1);

    // Second peak: find max in the region around delay2
    let max2 = 0, lag2 = 0;
    for (let i = delay2 - 10; i < Math.min(delay2 + 10, corr.length); i++) {
      if (corr[i] > max2) { max2 = corr[i]; lag2 = i; }
    }
    expect(lag2).toBe(delay2);
    expect(max2).toBeGreaterThan(maxVal * 0.1); // weaker but present
  });

  it('returns near-zero for uncorrelated signal', () => {
    const chirp = generateChirp(SONAR);
    const noise = new Float32Array(chirp.length + 200);
    // Random noise
    for (let i = 0; i < noise.length; i++) {
      noise[i] = (Math.random() - 0.5) * 0.01;
    }

    const corr = matchedFilter(chirp, noise);
    const maxCorr = Math.max(...corr);

    // Should be much smaller than a real chirp correlation
    expect(maxCorr).toBeLessThan(5); // real peak is ~480 for N=960
  });
});

describe('lagToRange', () => {
  it('converts lag to correct range', () => {
    // 100 samples at 48kHz = 2.08ms delay
    // range = 343 * 0.00208 / 2 = 0.357m
    const range = lagToRange(100, 48000, 343);
    expect(range).toBeCloseTo(0.357, 2);
  });
});
