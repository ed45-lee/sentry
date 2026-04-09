/**
 * Find spectral peaks above the noise floor.
 *
 * A peak is a local maximum whose magnitude exceeds noiseMultiplier × median.
 *
 * @param {Float32Array} spectrum - Magnitude spectrum
 * @param {{ minBin: number, maxBin: number, noiseMultiplier: number }} opts
 * @returns {Array<{bin: number, magnitude: number}>} Sorted by magnitude descending
 */
export function findPeaks(spectrum, { minBin, maxBin, noiseMultiplier }) {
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

  peaks.sort((a, b) => b.magnitude - a.magnitude);
  return peaks;
}
