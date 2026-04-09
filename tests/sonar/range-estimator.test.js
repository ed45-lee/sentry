import { describe, it, expect } from 'vitest';
import { estimateRanges } from '../../src/sonar/range-estimator.js';
import { SONAR } from '../../src/config.js';

describe('estimateRanges', () => {
  it('converts a single peak bin to correct range', () => {
    // Target at 1.0m → beat freq ≈ 1166 Hz
    // With fftSize=1024, bin = 1166 * 1024 / 48000 ≈ 25
    const fftSize = 1024;
    const peaks = [{ bin: 25, magnitude: 100 }];

    const ranges = estimateRanges(peaks, fftSize, SONAR);

    expect(ranges).toHaveLength(1);
    expect(ranges[0].range).toBeCloseTo(1.0, 0);
    expect(ranges[0].power).toBe(100);
  });

  it('converts multiple peaks to sorted ranges', () => {
    const fftSize = 1024;
    const peaks = [
      { bin: 50, magnitude: 80 },
      { bin: 25, magnitude: 100 },
    ];

    const ranges = estimateRanges(peaks, fftSize, SONAR);

    expect(ranges).toHaveLength(2);
    expect(ranges[0].range).toBeLessThan(ranges[1].range);
  });

  it('filters out targets beyond max range', () => {
    const fftSize = 1024;
    const peaks = [
      { bin: 25, magnitude: 100 },
      { bin: 200, magnitude: 50 },
    ];

    const ranges = estimateRanges(peaks, fftSize, SONAR);

    expect(ranges).toHaveLength(1);
    expect(ranges[0].range).toBeCloseTo(1.0, 0);
  });

  it('returns empty array for no peaks', () => {
    const ranges = estimateRanges([], 1024, SONAR);
    expect(ranges).toHaveLength(0);
  });
});
