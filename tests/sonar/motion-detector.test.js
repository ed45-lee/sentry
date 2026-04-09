import { describe, it, expect } from 'vitest';
import { MotionDetector } from '../../src/sonar/motion-detector.js';
import { SONAR } from '../../src/config.js';

describe('MotionDetector', () => {
  it('reports no motion when ranges are identical between frames', () => {
    const detector = new MotionDetector(SONAR);

    const frame1 = [{ range: 1.5, power: 80 }];
    const frame2 = [{ range: 1.5, power: 82 }];

    detector.pushFrame(frame1);
    const result = detector.pushFrame(frame2);

    expect(result.motion).toBe(false);
    expect(result.targets).toHaveLength(1);
    expect(Math.abs(result.targets[0].velocity)).toBeLessThan(SONAR.rangeResolution * 20);
  });

  it('detects approaching motion (decreasing range)', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([{ range: 2.0, power: 60 }]);
    const result = detector.pushFrame([{ range: 1.7, power: 70 }]);

    expect(result.motion).toBe(true);
    expect(result.targets[0].velocity).toBeLessThan(0);
  });

  it('detects departing motion (increasing range)', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([{ range: 1.0, power: 80 }]);
    const result = detector.pushFrame([{ range: 1.5, power: 60 }]);

    expect(result.motion).toBe(true);
    expect(result.targets[0].velocity).toBeGreaterThan(0);
  });

  it('detects target appearing', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([]);
    const result = detector.pushFrame([{ range: 2.0, power: 50 }]);

    expect(result.motion).toBe(true);
    expect(result.targets[0].appeared).toBe(true);
  });

  it('detects target disappearing', () => {
    const detector = new MotionDetector(SONAR);

    detector.pushFrame([{ range: 1.5, power: 70 }]);
    const result = detector.pushFrame([]);

    expect(result.motion).toBe(true);
    expect(result.disappeared).toBe(true);
  });

  it('returns null on first frame', () => {
    const detector = new MotionDetector(SONAR);
    const result = detector.pushFrame([{ range: 1.0, power: 80 }]);
    expect(result).toBeNull();
  });
});
