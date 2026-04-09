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
    const freq = 1000;
    const bin = Math.round(freq * N / Fs);

    const signal = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      signal[i] = Math.sin(2 * Math.PI * freq * i / Fs);
    }

    const result = fft(signal);
    const mags = magnitude(result);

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
    expect(result.re[0]).toBeCloseTo(10, 5);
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
    expect(mags[0]).toBeCloseTo(5, 5);
    expect(mags[1]).toBeCloseTo(1, 5);
  });
});
