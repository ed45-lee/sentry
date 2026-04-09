/**
 * Frame-to-frame motion detection with persistence filtering.
 *
 * A target must appear in at least `confirmFrames` consecutive frames
 * before being reported. This eliminates single-frame noise ghosts.
 *
 * Positive velocity = moving away from phone.
 * Negative velocity = moving toward phone.
 */
export class MotionDetector {
  constructor(config) {
    this.config = config;
    this.prevFrame = null;
    this.frameIntervalMs = config.chirpDurationMs + config.guardIntervalMs;

    // Persistence filter: track how many consecutive frames each target appears
    this.confirmFrames = 2;     // require 2 consecutive detections
    this._streak = 0;           // consecutive frames with any target
    this._emptyStreak = 0;      // consecutive frames with NO target
    this._confirmedPresent = false; // have we confirmed a real target?
  }

  /**
   * @param {Array<{range: number, power: number}>} ranges - Sorted by range
   * @returns {null | {motion: boolean, targets: Array, disappeared: boolean}}
   */
  pushFrame(ranges) {
    const prev = this.prevFrame;
    this.prevFrame = ranges;

    if (prev === null) return null;

    // Update streaks
    if (ranges.length > 0) {
      this._streak++;
      this._emptyStreak = 0;
    } else {
      this._emptyStreak++;
      this._streak = 0;
    }

    const dt = this.frameIntervalMs / 1000;

    // Target disappeared — check if confirmed target has been gone long enough
    if (ranges.length === 0) {
      if (this._confirmedPresent && this._emptyStreak >= this.confirmFrames) {
        this._confirmedPresent = false;
        return { motion: true, targets: [], disappeared: true };
      }
      return { motion: false, targets: [], disappeared: false };
    }

    // Not enough consecutive frames — suppress until confirmed
    if (this._streak < this.confirmFrames) {
      return { motion: false, targets: [], disappeared: false };
    }

    // Confirmed: target persisted across enough frames
    this._confirmedPresent = true;

    const targets = [];
    for (const curr of ranges) {
      const match = this._findClosest(prev, curr.range);

      if (!match) {
        targets.push({
          range: curr.range,
          power: curr.power,
          velocity: 0,
          appeared: !this._confirmedPresent, // only "appeared" on first confirmation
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
