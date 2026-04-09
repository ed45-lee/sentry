/**
 * Convert spectral peak bins to physical range estimates.
 *
 * R = (f_beat × c × T) / (2 × BW)
 * f_beat = bin × Fs / fftSize
 *
 * @param {Array<{bin: number, magnitude: number}>} peaks
 * @param {number} fftSize
 * @param {object} config
 * @returns {Array<{range: number, power: number}>} Sorted by range ascending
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
