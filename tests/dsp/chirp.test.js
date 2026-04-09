import { describe, it, expect } from 'vitest';
import { generateChirp } from '../../src/dsp/chirp.js';
import { fft, magnitude } from '../../src/dsp/fft.js';
import { SONAR } from '../../src/config.js';

describe('generateChirp', () => {
  const chirp = generateChirp(SONAR);

  it('returns Float32Array of correct length', () => {
    expect(chirp).toBeInstanceOf(Float32Array);
    expect(chirp.length).toBe(SONAR.chirpSamples);
  });

  it('values are bounded in [-1, 1]', () => {
    for (let i = 0; i < chirp.length; i++) {
      expect(chirp[i]).toBeGreaterThanOrEqual(-1);
      expect(chirp[i]).toBeLessThanOrEqual(1);
    }
  });

  it('has energy concentrated in 18-22kHz band', () => {
    const padded = new Float32Array(2048);
    padded.set(chirp);

    const spec = fft(padded);
    const mags = magnitude(spec);

    const binToHz = (bin) => bin * SONAR.sampleRate / 2048;

    let inBand = 0;
    let outBand = 0;
    for (let i = 1; i < 1024; i++) {
      const hz = binToHz(i);
      const power = mags[i] ** 2;
      if (hz >= SONAR.chirpStartHz - 500 && hz <= SONAR.chirpEndHz + 500) {
        inBand += power;
      } else {
        outBand += power;
      }
    }

    expect(inBand / (inBand + outBand)).toBeGreaterThan(0.9);
  });

  it('frequency increases over time (up-chirp)', () => {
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

    expect(lateZC).toBeGreaterThan(earlyZC);
  });
});
