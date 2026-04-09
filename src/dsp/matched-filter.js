/**
 * Matched filter (cross-correlation) for FMCW sonar.
 *
 * Unlike dechirp (which requires TX/RX alignment), matched filtering
 * finds the chirp wherever it appears in the received signal.
 * The correlation peak location = round-trip delay = range.
 *
 * @param {Float32Array} template - Chirp reference (N samples)
 * @param {Float32Array} received - Captured audio (M samples, M >= N)
 * @returns {Float32Array} - Correlation magnitude at each lag (M - N + 1 values)
 */
export function matchedFilter(template, received) {
  const N = template.length;
  const M = received.length;
  const numLags = M - N + 1;

  if (numLags <= 0) {
    return new Float32Array(0);
  }

  const result = new Float32Array(numLags);

  for (let lag = 0; lag < numLags; lag++) {
    let sum = 0;
    for (let i = 0; i < N; i++) {
      sum += template[i] * received[lag + i];
    }
    result[lag] = Math.abs(sum);
  }

  return result;
}

/**
 * Convert correlation lag to physical range.
 * lag (samples) → time delay → distance = c × delay / 2
 *
 * @param {number} lag - Sample lag in correlation output
 * @param {number} sampleRate
 * @param {number} speedOfSound
 * @returns {number} - Range in meters
 */
export function lagToRange(lag, sampleRate, speedOfSound) {
  const delay = lag / sampleRate; // seconds
  return (speedOfSound * delay) / 2; // divide by 2 for round-trip
}
