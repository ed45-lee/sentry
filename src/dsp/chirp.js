/**
 * Generate an FMCW linear chirp signal.
 *
 * s(t) = sin(2π × (f0 × t + (BW / 2T) × t²))
 *
 * Instantaneous frequency sweeps linearly from f0 to f0 + BW.
 *
 * @param {object} config - Sonar config
 * @returns {Float32Array} - Chirp samples in [-1, 1]
 */
export function generateChirp(config) {
  const {
    sampleRate,
    chirpStartHz: f0,
    bandwidthHz: BW,
    chirpSamples: N,
    chirpDurationMs,
  } = config;

  const T = chirpDurationMs / 1000;
  const chirpRate = BW / T;
  const samples = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (f0 * t + (chirpRate / 2) * t * t);
    samples[i] = (config.chirpAmplitude ?? 1) * Math.sin(phase);
  }

  return samples;
}
