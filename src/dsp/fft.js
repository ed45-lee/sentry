/**
 * Radix-2 Cooley-Tukey FFT for real-valued input.
 * Input length MUST be a power of 2.
 * Returns { re: number[], im: number[] } — complex spectrum.
 */
export function fft(signal) {
  const N = signal.length;

  if (N === 1) {
    return { re: [signal[0]], im: [0] };
  }

  const even = new Float32Array(N / 2);
  const odd = new Float32Array(N / 2);
  for (let i = 0; i < N / 2; i++) {
    even[i] = signal[2 * i];
    odd[i] = signal[2 * i + 1];
  }

  const E = fft(even);
  const O = fft(odd);

  const re = new Array(N);
  const im = new Array(N);

  for (let k = 0; k < N / 2; k++) {
    const angle = -2 * Math.PI * k / N;
    const twRe = Math.cos(angle);
    const twIm = Math.sin(angle);

    const tRe = twRe * O.re[k] - twIm * O.im[k];
    const tIm = twRe * O.im[k] + twIm * O.re[k];

    re[k]         = E.re[k] + tRe;
    im[k]         = E.im[k] + tIm;
    re[k + N / 2] = E.re[k] - tRe;
    im[k + N / 2] = E.im[k] - tIm;
  }

  return { re, im };
}

/**
 * Compute magnitude spectrum: sqrt(re² + im²) for each bin.
 */
export function magnitude(spectrum) {
  const N = spectrum.re.length;
  const mags = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    mags[i] = Math.sqrt(spectrum.re[i] ** 2 + spectrum.im[i] ** 2);
  }
  return mags;
}
