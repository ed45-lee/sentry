import { describe, it, expect } from 'vitest';
import { findPeaks } from '../../src/dsp/peak-detector.js';

describe('findPeaks', () => {
  it('finds a single clear peak', () => {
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
    expect(peaks[0].bin).toBe(10);
    expect(peaks[1].bin).toBe(30);
  });

  it('ignores peaks below noise floor', () => {
    const spectrum = new Float32Array(64);
    spectrum.fill(10);
    spectrum[20] = 25;

    const peaks = findPeaks(spectrum, { minBin: 1, maxBin: 32, noiseMultiplier: 3 });
    expect(peaks).toHaveLength(0);
  });

  it('respects min/max bin bounds', () => {
    const spectrum = new Float32Array(64);
    spectrum[5] = 100;
    spectrum[50] = 100;
    spectrum[20] = 80;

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
