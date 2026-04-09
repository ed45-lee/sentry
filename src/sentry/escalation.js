import { State } from '../presence/state-machine.js';

export const Level = Object.freeze({
  AMBIENT: 0,
  ALERT: 1,
  CONFIRM: 2,
  NOTIFY: 3,
  DETER: 4,
  DOCUMENT: 5,
});

/**
 * Sentry mode escalation ladder.
 *
 * Level 0 AMBIENT  → slow chirps, baseline
 * Level 1 ALERT    → motion detected, ramp scanning
 * Level 2 CONFIRM  → persistent motion, take photo, run person detection
 * Level 3 NOTIFY   → person confirmed, alert user
 * Level 4 DETER    → no user response, alarm + flash
 * Level 5 DOCUMENT → continuous recording + timeline
 */
export class SentryEscalation {
  constructor(config) {
    this.config = config;
    this.level = Level.AMBIENT;
    this.levelEnteredAt = 0;
    this.notifiedAt = null;
    this._listeners = [];
  }

  onAction(fn) {
    this._listeners.push(fn);
  }

  update(presenceState, timestampMs) {
    const elapsed = timestampMs - this.levelEnteredAt;

    switch (this.level) {
      case Level.AMBIENT:
        if (presenceState === State.APPROACHING || presenceState === State.PRESENT) {
          this._escalateTo(Level.ALERT, timestampMs);
          this._emit({ type: 'ramp_chirp_rate', rate: this.config.level1RateHz, timestamp: timestampMs });
          this._emit({ type: 'start_audio_recording', timestamp: timestampMs });
        }
        break;

      case Level.ALERT:
        if (presenceState === State.AWAY) {
          this._escalateTo(Level.AMBIENT, timestampMs);
          this._emit({ type: 'ramp_chirp_rate', rate: this.config.level0RateHz, timestamp: timestampMs });
          return;
        }
        if (elapsed >= this.config.confirmTimeMs) {
          this._escalateTo(Level.CONFIRM, timestampMs);
          this._emit({ type: 'capture_photo', timestamp: timestampMs });
          this._emit({ type: 'run_person_detection', timestamp: timestampMs });
        }
        break;

      case Level.CONFIRM:
        if (presenceState === State.AWAY) {
          this._escalateTo(Level.AMBIENT, timestampMs);
          this._emit({ type: 'ramp_chirp_rate', rate: this.config.level0RateHz, timestamp: timestampMs });
        }
        break;

      case Level.NOTIFY:
        // Incident open — do not de-escalate on AWAY
        break;

      case Level.DETER:
        if (presenceState === State.PRESENT || presenceState === State.APPROACHING) {
          this._escalateTo(Level.DOCUMENT, timestampMs);
          this._emit({ type: 'start_recording', timestamp: timestampMs });
          this._emit({ type: 'log_timeline', event: 'target_still_present', timestamp: timestampMs });
        }
        break;

      case Level.DOCUMENT:
        break;
    }
  }

  confirmPerson(isPerson) {
    if (this.level !== Level.CONFIRM) return;
    if (isPerson) {
      const now = performance.now();
      this._escalateTo(Level.NOTIFY, now);
      this.notifiedAt = now;
      this._emit({ type: 'send_alert', timestamp: now });
    } else {
      this._escalateTo(Level.AMBIENT, performance.now());
    }
  }

  tick(timestampMs) {
    if (this.level === Level.NOTIFY && this.notifiedAt !== null) {
      if (timestampMs - this.notifiedAt >= this.config.notifyTimeoutMs) {
        this._escalateTo(Level.DETER, timestampMs);
        this._emit({ type: 'play_alarm', timestamp: timestampMs });
        this._emit({ type: 'flash_screen', timestamp: timestampMs });
      }
    }
  }

  acknowledge() {
    this._escalateTo(Level.AMBIENT, performance.now());
    this._emit({ type: 'ramp_chirp_rate', rate: this.config.level0RateHz, timestamp: performance.now() });
    this._emit({ type: 'incident_acknowledged', timestamp: performance.now() });
  }

  _escalateTo(newLevel, timestampMs) {
    this.level = newLevel;
    this.levelEnteredAt = timestampMs;
    if (newLevel === Level.AMBIENT) {
      this.notifiedAt = null;
    }
  }

  _emit(action) {
    for (const fn of this._listeners) fn(action);
  }
}
