import { generateChirp } from '../dsp/chirp.js';
import { matchedFilter } from '../dsp/matched-filter.js';
import { MotionDetector } from './motion-detector.js';
import { SONAR } from '../config.js';

/**
 * Web Audio sonar pipeline — energy-based presence detection.
 *
 * Instead of resolving individual range bins (requires high SNR),
 * we track total reflected energy changes. When someone enters the room,
 * they change the acoustic environment — the total correlation energy
 * shifts relative to the calibrated empty-room baseline.
 *
 * This is robust to low SNR and is what SoundWave/FingerIO used
 * for room-scale presence detection.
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
    this._chirpPending = false;

    // Calibration: average correlation profile of empty room
    this._baseline = null;
    this._baselineVar = null;
    this._calFrames = 0;
    this._calTarget = 20;
    this._calAccum = null;
    this._calSq = null;

    // Rolling energy smoother
    this._energyHistory = [];
    this._energyWindowSize = 5;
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
      frameSamples: SONAR.frameSamples,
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
    this._calFrames = 0;
    this._baseline = null;
    this._baselineVar = null;
    this._calAccum = null;
    this._calSq = null;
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
    this._chirpPending = true;
    const source = this.ctx.createBufferSource();
    source.buffer = this.chirpBuffer;
    source.connect(this.ctx.destination);
    source.start();
  }

  _onFrame(rxSamples) {
    if (!this._chirpPending) return;
    this._chirpPending = false;

    const corr = matchedFilter(this.chirpRef, rxSamples);

    // Calibration phase: accumulate baseline statistics
    if (this._calFrames < this._calTarget) {
      if (!this._calAccum) {
        this._calAccum = new Float32Array(corr.length);
        this._calSq = new Float32Array(corr.length);
      }
      for (let i = 0; i < corr.length; i++) {
        this._calAccum[i] += corr[i];
        this._calSq[i] += corr[i] * corr[i];
      }
      this._calFrames++;

      if (this._calFrames === this._calTarget) {
        const n = this._calTarget;
        this._baseline = new Float32Array(corr.length);
        this._baselineVar = new Float32Array(corr.length);
        for (let i = 0; i < corr.length; i++) {
          this._baseline[i] = this._calAccum[i] / n;
          this._baselineVar[i] = (this._calSq[i] / n) - (this._baseline[i] ** 2);
        }
        console.log('[SONAR] calibration complete — baseline learned from', n, 'frames');
        this._calAccum = null;
        this._calSq = null;
      }
      return;
    }

    this._processFrame(corr);
  }

  _processFrame(corr) {
    // Compute deviation from baseline
    // For each lag, how many standard deviations is the current value
    // above the baseline? This is essentially a CFAR detector.
    const minLag = Math.floor(0.3 * 2 * SONAR.sampleRate / SONAR.speedOfSound); // ~84
    const maxLag = Math.min(corr.length, Math.ceil(SONAR.maxRange * 2 * SONAR.sampleRate / SONAR.speedOfSound)); // ~952

    let totalDeviation = 0;
    let peakDeviation = 0;
    let peakLag = 0;
    let significantLags = 0;
    const deviationThreshold = 3.0; // 3 sigma

    const deviations = new Float32Array(corr.length);

    for (let i = minLag; i < maxLag; i++) {
      const stddev = Math.sqrt(Math.max(this._baselineVar[i], 1e-10));
      const dev = (corr[i] - this._baseline[i]) / stddev;
      deviations[i] = Math.max(0, dev); // only care about increases

      if (dev > deviationThreshold) {
        totalDeviation += dev;
        significantLags++;
      }
      if (dev > peakDeviation) {
        peakDeviation = dev;
        peakLag = i;
      }
    }

    // Compute approximate range from peak deviation lag
    const peakRange = peakLag > 0
      ? (SONAR.speedOfSound * peakLag) / (2 * SONAR.sampleRate)
      : null;

    // Rolling median of energy — smooths out single-frame spikes
    const rawEnergy = totalDeviation;
    this._energyHistory.push(rawEnergy);
    if (this._energyHistory.length > this._energyWindowSize) {
      this._energyHistory.shift();
    }
    const sorted = [...this._energyHistory].sort((a, b) => a - b);
    const energy = sorted[Math.floor(sorted.length / 2)]; // median

    // Presence decision: median energy must exceed threshold
    // Threshold tuned so idle room (with occasional spikes) stays below
    const presenceDetected = energy > 100;
    const ranges = presenceDetected && peakRange
      ? [{ range: +peakRange.toFixed(3), power: +peakDeviation.toFixed(1) }]
      : [];

    const motion = this.motionDetector.pushFrame(ranges);

    const reading = {
      timestamp: performance.now(),
      ranges,
      motion,
      energy: +energy.toFixed(1),
      peakDeviation: +peakDeviation.toFixed(1),
      significantLags,
      spectrum: deviations,
      fftSize: corr.length,
    };

    for (const fn of this._listeners) fn(reading);
  }
}
