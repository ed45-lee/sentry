import { describe, it, expect, beforeEach } from 'vitest';
import { PresenceStateMachine, State } from '../../src/presence/state-machine.js';
import { PRESENCE } from '../../src/config.js';

describe('PresenceStateMachine', () => {
  let fsm;

  beforeEach(() => {
    fsm = new PresenceStateMachine(PRESENCE);
  });

  it('starts in AWAY state', () => {
    expect(fsm.state).toBe(State.AWAY);
  });

  it('transitions AWAY → APPROACHING on inbound motion', () => {
    fsm.update({
      motion: true,
      targets: [{ range: 2.5, velocity: -0.5, appeared: false, power: 60 }],
      disappeared: false,
    }, 0);

    expect(fsm.state).toBe(State.APPROACHING);
  });

  it('transitions APPROACHING → PRESENT after hold time with close stationary target', () => {
    fsm.update({
      motion: true,
      targets: [{ range: 2.0, velocity: -0.5, appeared: false, power: 60 }],
      disappeared: false,
    }, 0);

    expect(fsm.state).toBe(State.APPROACHING);

    fsm.update({
      motion: false,
      targets: [{ range: 1.0, velocity: -0.05, appeared: false, power: 80 }],
      disappeared: false,
    }, PRESENCE.stateHoldMs + 1);

    expect(fsm.state).toBe(State.PRESENT);
  });

  it('transitions PRESENT → LEAVING on outbound motion', () => {
    fsm._forceState(State.PRESENT, 0);

    fsm.update({
      motion: true,
      targets: [{ range: 2.0, velocity: 0.8, appeared: false, power: 50 }],
      disappeared: false,
    }, 5000);

    expect(fsm.state).toBe(State.LEAVING);
  });

  it('transitions LEAVING → AWAY after target disappears', () => {
    fsm._forceState(State.LEAVING, 0);

    fsm.update({
      motion: true,
      targets: [],
      disappeared: true,
    }, PRESENCE.stateHoldMs + 1);

    expect(fsm.state).toBe(State.AWAY);
  });

  it('transitions APPROACHING → AWAY if target disappears', () => {
    fsm._forceState(State.APPROACHING, 0);

    fsm.update({
      motion: true,
      targets: [],
      disappeared: true,
    }, 500);

    expect(fsm.state).toBe(State.AWAY);
  });

  it('stays PRESENT while target is close and stationary', () => {
    fsm._forceState(State.PRESENT, 0);

    for (let t = 1000; t < 10000; t += 1000) {
      fsm.update({
        motion: false,
        targets: [{ range: 0.8, velocity: 0.02, appeared: false, power: 90 }],
        disappeared: false,
      }, t);
    }

    expect(fsm.state).toBe(State.PRESENT);
  });

  it('emits state change events', () => {
    const transitions = [];
    fsm.onTransition((from, to, ts) => transitions.push({ from, to, ts }));

    fsm.update({
      motion: true,
      targets: [{ range: 2.0, velocity: -0.5, appeared: false, power: 60 }],
      disappeared: false,
    }, 100);

    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toEqual({
      from: State.AWAY,
      to: State.APPROACHING,
      ts: 100,
    });
  });
});
