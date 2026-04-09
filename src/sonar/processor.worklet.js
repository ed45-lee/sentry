/**
 * AudioWorklet processor — captures mic frames synchronized with chirps.
 * Runs in a dedicated audio thread for deterministic timing.
 */
class SonarProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = [];
    this.frameSamples = 0;
    this.collecting = false;

    this.port.onmessage = (e) => {
      if (e.data.type === 'start') {
        this.frameSamples = e.data.frameSamples;
        this.collecting = true;
        this.buffer = [];
      }
      if (e.data.type === 'stop') {
        this.collecting = false;
      }
    };
  }

  process(inputs) {
    if (!this.collecting) return true;

    const input = inputs[0]?.[0];
    if (!input) return true;

    for (let i = 0; i < input.length; i++) {
      this.buffer.push(input[i]);
    }

    if (this.buffer.length >= this.frameSamples) {
      const frame = new Float32Array(this.buffer.slice(0, this.frameSamples));
      this.port.postMessage({ type: 'frame', data: frame }, [frame.buffer]);
      this.buffer = this.buffer.slice(this.frameSamples);
    }

    return true;
  }
}

registerProcessor('sonar-processor', SonarProcessor);
