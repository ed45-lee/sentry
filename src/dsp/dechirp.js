import { fft, magnitude } from './fft.js';

/**
 * Dechirp processing: mix TX reference with RX signal, then FFT.
 *
 * 1. Element-wise multiply tx × rx (dechirping)
 * 2. Zero-pad to next power of 2
 * 3. FFT → magnitude spectrum
 *
 * @param {Float32Array} tx - Reference chirp
 * @param {Float32Array} rx - Received signal (same length as tx)
 * @param {object} config - Sonar config
 * @returns {{ spectrum: Float32Array, fftSize: number }}
 */
export function dechirp(tx, rx, config) {
  const N = tx.length;

  const mixed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    mixed[i] = tx[i] * rx[i];
  }

  const fftSize = nextPow2(N);
  const padded = new Float32Array(fftSize);
  padded.set(mixed);

  const spectrum = magnitude(fft(padded));

  return { spectrum, fftSize };
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}
