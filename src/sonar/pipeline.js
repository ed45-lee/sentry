import { generateChirp } from '../dsp/chirp.js';
import { dechirp } from '../dsp/dechirp.js';
import { findPeaks } from '../dsp/peak-detector.js';
import { estimateRanges } from './range-estimator.js';
import { MotionDetector } from './motion-detector.js';
import { SONAR } from '../config.js';

/**
 * Web Audio sonar pipeline — synchronized chirp-then-capture model.
 *
 * Instead of continuous capture, we:
 * 1. Emit a chirp
 * 2. Capture exactly one frame of audio (chirp duration)
 * 3. Process that frame (it contains the chirp + reflections)
 * 4. Wait until next chirp time
 *
 * This eliminates false detections from processing noise-only frames.
 */
export class SonarPipeline {
  constructor() {
    this.ctx = null;
    this.chirpBuffer = null;
    this.chirpRef = null;
    this.motionDetector = new MotionDetector(SONAR);
    this.running = false;
    this.chirpRateHz = 1;
    this._intervalId = null;
    this._listeners = [];
    this.workletNode = null;
    this._chirpPending = false;     // true after chirp emitted, waiting for frame
    this._bgSpectrum = null;        // background spectrum for subtraction
    this._bgFrames = 0;
  }

  onReading(fn) {
    this._listeners.push(fn);
  }

  async start() {
    this.ctx = new AudioContext({ sampleRate: SONAR.sampleRate });

    const chirpSamples = generateChirp(SONAR);
    this.chirpBuffer = this.ctx.createBuffer(1, chirpSamples.length, SONAR.sampleRate);
    this.chirpBuffer.getChannelData(0).set(chirpSamples);
    this.chirpRef = chirpSamples;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        sampleRate: SONAR.sampleRate,
      },
    });
    const micSource = this.ctx.createMediaStreamSource(stream);

    await this.ctx.audioWorklet.addModule('/processor.worklet.js');
    this.workletNode = new AudioWorkletNode(this.ctx, 'sonar-processor');

    this.workletNode.port.postMessage({
      type: 'start',
      frameSamples: SONAR.chirpSamples,
    });

    this.workletNode.port.onmessage = (e) => {
      if (e.data.type === 'frame') {
        this._onFrame(e.data.data);
      }
    };

    micSource.connect(this.workletNode);
    const silencer = this.ctx.createGain();
    silencer.gain.value = 0;
    this.workletNode.connect(silencer).connect(this.ctx.destination);

    this.running = true;

    // Calibration: capture a few background frames (no chirp) to learn noise floor
    this._calibrating = true;
    this._bgFrames = 0;
    this._bgSpectrum = null;

    // After 500ms of background capture, start chirping
    setTimeout(() => {
      this._calibrating = false;
      this._scheduleChirps();
    }, 500);
  }

  stop() {
    this.running = false;
    if (this._intervalId) clearInterval(this._intervalId);
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'stop' });
    }
    if (this.ctx) this.ctx.close();
  }

  setChirpRate(hz) {
    this.chirpRateHz = hz;
    if (this.running && !this._calibrating) {
      clearInterval(this._intervalId);
      this._scheduleChirps();
    }
  }

  _scheduleChirps() {
    const intervalMs = 1000 / this.chirpRateHz;
    this._intervalId = setInterval(() => this._emitChirp(), intervalMs);
    this._emitChirp();
  }

  _emitChirp() {
    if (!this.running || !this.ctx) return;
    this._chirpPending = true;
    const source = this.ctx.createBufferSource();
    source.buffer = this.chirpBuffer;
    source.connect(this.ctx.destination);
    source.start();
  }

  _onFrame(rxSamples) {
    // During calibration: accumulate background spectrum
    if (this._calibrating) {
      const { spectrum, fftSize } = dechirp(this.chirpRef, rxSamples, SONAR);
      if (!this._bgSpectrum) {
        this._bgSpectrum = new Float32Array(spectrum.length);
      }
      for (let i = 0; i < spectrum.length; i++) {
        this._bgSpectrum[i] += spectrum[i];
      }
      this._bgFrames++;
      return;
    }

    // After calibration: only process frames that follow a chirp
    if (!this._chirpPending) return; // discard noise-only frames
    this._chirpPending = false;

    this._processFrame(rxSamples);
  }

  _processFrame(rxSamples) {
    let { spectrum, fftSize } = dechirp(this.chirpRef, rxSamples, SONAR);

    // Background subtraction: remove static reflections / speaker-to-mic leakage
    if (this._bgSpectrum && this._bgFrames > 0) {
      const subtracted = new Float32Array(spectrum.length);
      for (let i = 0; i < spectrum.length; i++) {
        const bg = this._bgSpectrum[i] / this._bgFrames;
        subtracted[i] = Math.max(0, spectrum[i] - bg * 1.5); // 1.5x margin
      }
      spectrum = subtracted;
    }

    // Range bins
    const T = SONAR.chirpDurationMs / 1000;
    const minBeatHz = (2 * 0.3 * SONAR.bandwidthHz) / (SONAR.speedOfSound * T);
    const maxBeatHz = (2 * SONAR.maxRange * SONAR.bandwidthHz) / (SONAR.speedOfSound * T);
    const minBin = Math.max(1, Math.floor(minBeatHz * fftSize / SONAR.sampleRate));
    const maxBin = Math.min(fftSize / 2, Math.ceil(maxBeatHz * fftSize / SONAR.sampleRate));

    // Higher noise multiplier — only report confident detections
    const peaks = findPeaks(spectrum, { minBin, maxBin, noiseMultiplier: 8 });
    const ranges = estimateRanges(peaks, fftSize, SONAR);
    const motion = this.motionDetector.pushFrame(ranges);

    const reading = {
      timestamp: performance.now(),
      ranges,
      motion,
      spectrum,
      fftSize,
    };

    for (const fn of this._listeners) fn(reading);
  }
}
