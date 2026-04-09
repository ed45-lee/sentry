import { generateChirp } from '../dsp/chirp.js';
import { dechirp } from '../dsp/dechirp.js';
import { findPeaks } from '../dsp/peak-detector.js';
import { estimateRanges } from './range-estimator.js';
import { MotionDetector } from './motion-detector.js';
import { SONAR } from '../config.js';

/**
 * Web Audio sonar pipeline.
 *
 * Manages speaker output (chirps), mic input (AudioWorklet),
 * and DSP processing on each captured frame.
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
  }

  onReading(fn) {
    this._listeners.push(fn);
  }

  async start() {
    this.ctx = new AudioContext({ sampleRate: SONAR.sampleRate });

    // Generate chirp reference
    const chirpSamples = generateChirp(SONAR);
    this.chirpBuffer = this.ctx.createBuffer(1, chirpSamples.length, SONAR.sampleRate);
    this.chirpBuffer.getChannelData(0).set(chirpSamples);
    this.chirpRef = chirpSamples;

    // Mic input — disable all processing that would destroy our chirp
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        sampleRate: SONAR.sampleRate,
      },
    });
    const micSource = this.ctx.createMediaStreamSource(stream);

    // AudioWorklet for frame capture
    await this.ctx.audioWorklet.addModule('/src/sonar/processor.worklet.js');
    this.workletNode = new AudioWorkletNode(this.ctx, 'sonar-processor');

    this.workletNode.port.postMessage({
      type: 'start',
      frameSamples: SONAR.chirpSamples,
    });

    this.workletNode.port.onmessage = (e) => {
      if (e.data.type === 'frame') {
        this._processFrame(e.data.data);
      }
    };

    micSource.connect(this.workletNode);
    // Connect to destination with zero gain (required for worklet to run)
    const silencer = this.ctx.createGain();
    silencer.gain.value = 0;
    this.workletNode.connect(silencer).connect(this.ctx.destination);

    this.running = true;
    this._scheduleChirps();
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
    if (this.running) {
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
    const source = this.ctx.createBufferSource();
    source.buffer = this.chirpBuffer;
    source.connect(this.ctx.destination);
    source.start();
  }

  _processFrame(rxSamples) {
    const { spectrum, fftSize } = dechirp(this.chirpRef, rxSamples, SONAR);

    // Search bins for 0.2m to maxRange
    const T = SONAR.chirpDurationMs / 1000;
    const minBeatHz = (2 * 0.2 * SONAR.bandwidthHz) / (SONAR.speedOfSound * T);
    const maxBeatHz = (2 * SONAR.maxRange * SONAR.bandwidthHz) / (SONAR.speedOfSound * T);
    const minBin = Math.max(1, Math.floor(minBeatHz * fftSize / SONAR.sampleRate));
    const maxBin = Math.min(fftSize / 2, Math.ceil(maxBeatHz * fftSize / SONAR.sampleRate));

    const peaks = findPeaks(spectrum, { minBin, maxBin, noiseMultiplier: 4 });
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
