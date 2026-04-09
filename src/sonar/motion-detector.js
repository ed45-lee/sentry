/**
 * Frame-to-frame motion detection via range differencing.
 *
 * Tracks targets across consecutive frames and computes
 * radial velocity from change in range over the frame interval.
 *
 * Positive velocity = moving away from phone.
 * Negative velocity = moving toward phone.
 */
export class MotionDetector {
  constructor(config) {
    this.config = config;
    this.prevFrame = null;
    this.frameIntervalMs = config.chirpDurationMs + config.guardIntervalMs;
  }

  /**
   * @param {Array<{range: number, power: number}>} ranges - Sorted by range
   * @returns {null | {motion: boolean, targets: Array, disappeared: boolean}}
   */
  pushFrame(ranges) {
    const prev = this.prevFrame;
    this.prevFrame = ranges;

    if (prev === null) return null;

    const dt = this.frameIntervalMs / 1000;
    const targets = [];

    if (ranges.length === 0 && prev.length > 0) {
      return { motion: true, targets: [], disappeared: true };
    }

    for (const curr of ranges) {
      const match = this._findClosest(prev, curr.range);

      if (!match) {
        targets.push({
          range: curr.range,
          power: curr.power,
          velocity: 0,
          appeared: true,
        });
        continue;
      }

      const velocity = (curr.range - match.range) / dt;

      targets.push({
        range: curr.range,
        power: curr.power,
        velocity,
        appeared: false,
      });
    }

    const motionThreshold = this.config.rangeResolution / dt * 0.5;
    const motion = targets.some(t => t.appeared || Math.abs(t.velocity) > motionThreshold);

    return { motion, targets, disappeared: false };
  }

  _findClosest(prevRanges, targetRange) {
    if (prevRanges.length === 0) return null;

    let best = null;
    let bestDist = Infinity;

    for (const p of prevRanges) {
      const dist = Math.abs(p.range - targetRange);
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }

    return bestDist < 1.0 ? best : null;
  }
}
