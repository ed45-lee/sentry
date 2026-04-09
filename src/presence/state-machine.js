export const State = Object.freeze({
  AWAY: 'AWAY',
  APPROACHING: 'APPROACHING',
  PRESENT: 'PRESENT',
  LEAVING: 'LEAVING',
});

/**
 * Finite state machine for presence detection.
 *
 *   AWAY → APPROACHING       (motion detected, target approaching)
 *   APPROACHING → PRESENT    (target close + stationary for holdTime)
 *   APPROACHING → AWAY       (target disappeared)
 *   PRESENT → LEAVING        (target moving away)
 *   LEAVING → AWAY           (target gone + holdTime elapsed)
 *   LEAVING → PRESENT        (target stopped leaving)
 */
export class PresenceStateMachine {
  constructor(config) {
    this.config = config;
    this.state = State.AWAY;
    this.stateEnteredAt = 0;
    this._listeners = [];
  }

  onTransition(fn) {
    this._listeners.push(fn);
  }

  /**
   * @param {object} reading - Motion detector output
   * @param {number} timestampMs
   */
  update(reading, timestampMs) {
    const elapsed = timestampMs - this.stateEnteredAt;
    const closest = reading.targets?.[0] ?? null;
    const nextState = this._nextState(reading, closest, elapsed);

    if (nextState !== this.state) {
      const prev = this.state;
      this.state = nextState;
      this.stateEnteredAt = timestampMs;
      for (const fn of this._listeners) fn(prev, nextState, timestampMs);
    }
  }

  _nextState(reading, closest, elapsed) {
    switch (this.state) {
      case State.AWAY:
        if (reading.motion && closest && closest.velocity < this.config.approachingDoppler) {
          return State.APPROACHING;
        }
        if (closest && closest.appeared) {
          return State.APPROACHING;
        }
        return State.AWAY;

      case State.APPROACHING:
        if (reading.disappeared || !closest) {
          return State.AWAY;
        }
        if (!reading.motion &&
            closest.range < this.config.presenceMaxDistance &&
            elapsed >= this.config.stateHoldMs) {
          return State.PRESENT;
        }
        return State.APPROACHING;

      case State.PRESENT:
        if (reading.disappeared) {
          return State.LEAVING;
        }
        if (closest && closest.velocity > this.config.leavingDoppler && reading.motion) {
          return State.LEAVING;
        }
        return State.PRESENT;

      case State.LEAVING:
        if (reading.disappeared) {
          return State.AWAY;
        }
        if (closest && !reading.motion) {
          return State.PRESENT;
        }
        return State.LEAVING;

      default:
        return State.AWAY;
    }
  }

  _forceState(state, timestampMs) {
    this.state = state;
    this.stateEnteredAt = timestampMs;
  }
}
