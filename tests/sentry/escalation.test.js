import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SentryEscalation, Level } from '../../src/sentry/escalation.js';
import { SENTRY } from '../../src/config.js';
import { State } from '../../src/presence/state-machine.js';

// Mock performance.now for deterministic tests
vi.stubGlobal('performance', { now: () => 0 });

describe('SentryEscalation', () => {
  let sentry;
  let actions;

  beforeEach(() => {
    actions = [];
    sentry = new SentryEscalation(SENTRY);
    sentry.onAction((action) => actions.push(action));
  });

  it('starts at Level 0 (AMBIENT)', () => {
    expect(sentry.level).toBe(Level.AMBIENT);
  });

  it('escalates to ALERT on motion detection', () => {
    sentry.update(State.APPROACHING, 0);
    expect(sentry.level).toBe(Level.ALERT);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'ramp_chirp_rate', rate: SENTRY.level1RateHz })
    );
  });

  it('escalates to CONFIRM after motion persists for confirmTime', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);

    expect(sentry.level).toBe(Level.CONFIRM);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'capture_photo' })
    );
  });

  it('escalates to NOTIFY after person confirmed', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);

    expect(sentry.level).toBe(Level.NOTIFY);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'send_alert' })
    );
  });

  it('escalates to DETER after notify timeout with no user response', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);

    // Mock performance.now to return a known value for confirmPerson
    vi.stubGlobal('performance', { now: () => 10000 });
    sentry.confirmPerson(true);

    const notifyTime = actions.find(a => a.type === 'send_alert').timestamp;
    sentry.tick(notifyTime + SENTRY.notifyTimeoutMs + 1);

    expect(sentry.level).toBe(Level.DETER);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'play_alarm' })
    );
  });

  it('de-escalates to AMBIENT when target leaves', () => {
    sentry.update(State.APPROACHING, 0);
    expect(sentry.level).toBe(Level.ALERT);

    sentry.update(State.AWAY, 3000);
    expect(sentry.level).toBe(Level.AMBIENT);
  });

  it('does NOT de-escalate from NOTIFY without user acknowledgment', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);

    expect(sentry.level).toBe(Level.NOTIFY);

    sentry.update(State.AWAY, 10000);
    expect(sentry.level).toBe(Level.NOTIFY);
  });

  it('acknowledges and resets to AMBIENT', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);
    sentry.confirmPerson(true);

    sentry.acknowledge();
    expect(sentry.level).toBe(Level.AMBIENT);
  });

  it('escalates to DOCUMENT from DETER when target still present', () => {
    sentry.update(State.APPROACHING, 0);
    sentry.update(State.APPROACHING, SENTRY.confirmTimeMs + 1);

    vi.stubGlobal('performance', { now: () => 10000 });
    sentry.confirmPerson(true);

    const notifyTime = actions.find(a => a.type === 'send_alert').timestamp;
    sentry.tick(notifyTime + SENTRY.notifyTimeoutMs + 1);

    expect(sentry.level).toBe(Level.DETER);

    sentry.update(State.PRESENT, notifyTime + SENTRY.notifyTimeoutMs + 5000);
    expect(sentry.level).toBe(Level.DOCUMENT);
    expect(actions).toContainEqual(
      expect.objectContaining({ type: 'start_recording' })
    );
  });
});
