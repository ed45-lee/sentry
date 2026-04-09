import { describe, it, expect } from 'vitest';
import { MotionDetector } from '../../src/sonar/motion-detector.js';
import { SONAR } from '../../src/config.js';

describe('MotionDetector', () => {
  it('suppresses single-frame detections (persistence filter)', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([]);                            // frame 0: baseline
    const r = detector.pushFrame([{ range: 1.5, power: 80 }]); // frame 1: target appears

    // Should NOT report yet — only 1 consecutive frame
    expect(r.motion).toBe(false);
    expect(r.targets).toHaveLength(0);
  });

  it('reports target after consecutive confirmations', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([]);
    detector.pushFrame([{ range: 1.5, power: 80 }]);  // streak=1
    const r = detector.pushFrame([{ range: 1.5, power: 82 }]); // streak=2 → confirmed

    expect(r.targets).toHaveLength(1);
    expect(r.targets[0].range).toBeCloseTo(1.5, 1);
  });

  it('detects approaching motion after confirmation', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([]);
    detector.pushFrame([{ range: 2.0, power: 60 }]);  // streak=1
    const r = detector.pushFrame([{ range: 1.7, power: 70 }]); // streak=2 → confirmed

    expect(r.motion).toBe(true);
    expect(r.targets[0].velocity).toBeLessThan(0); // approaching
  });

  it('detects departing motion after confirmation', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([]);
    detector.pushFrame([{ range: 1.0, power: 80 }]);
    const r = detector.pushFrame([{ range: 1.5, power: 60 }]);

    expect(r.motion).toBe(true);
    expect(r.targets[0].velocity).toBeGreaterThan(0); // departing
  });

  it('detects confirmed target disappearing', () => {
    const detector = new MotionDetector(SONAR);

    // Establish confirmed target
    detector.pushFrame([]);
    detector.pushFrame([{ range: 1.5, power: 70 }]);
    detector.pushFrame([{ range: 1.5, power: 72 }]); // confirmed

    // Target gone for 2 frames
    detector.pushFrame([]);
    const r = detector.pushFrame([]);

    expect(r.disappeared).toBe(true);
    expect(r.motion).toBe(true);
  });

  it('ignores single-frame dropout of confirmed target', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([]);
    detector.pushFrame([{ range: 1.5, power: 70 }]);
    detector.pushFrame([{ range: 1.5, power: 72 }]); // confirmed

    // One frame dropout — should NOT report disappeared
    const r = detector.pushFrame([]);
    expect(r.disappeared).toBe(false);
  });

  it('returns null on first frame', () => {
    const detector = new MotionDetector(SONAR);
    const result = detector.pushFrame([{ range: 1.0, power: 80 }]);
    expect(result).toBeNull();
  });
});
