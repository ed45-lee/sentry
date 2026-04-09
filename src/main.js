import { SonarPipeline } from './sonar/pipeline.js';
import { PresenceStateMachine, State } from './presence/state-machine.js';
import { SentryEscalation, Level } from './sentry/escalation.js';
import { Dashboard } from './viz/dashboard.js';
import { SONAR, PRESENCE, SENTRY } from './config.js';

const pipeline = new SonarPipeline();
const presence = new PresenceStateMachine(PRESENCE);
const sentry = new SentryEscalation(SENTRY);
const dashboard = new Dashboard('dashboard');

const statusEl = document.getElementById('status');
const stateEl = document.getElementById('state-badge');
const readingsEl = document.getElementById('readings');
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');
const btnSentry = document.getElementById('btn-sentry');

// =============================================================
// DEBUG API — window.S exposes everything for programmatic control
// =============================================================
const debugLog = [];      // circular buffer of last 200 readings
const MAX_LOG = 200;

window.S = {
  pipeline,
  presence,
  sentry,
  config: { SONAR, PRESENCE, SENTRY },

  // Start sonar — returns promise
  async start(rateHz = SENTRY.level0RateHz) {
    await pipeline.start();
    pipeline.setChirpRate(rateHz);
    btnStart.disabled = true;
    btnStop.disabled = false;
    return 'started at ' + rateHz + ' Hz';
  },

  stop() {
    pipeline.stop();
    btnStart.disabled = false;
    return 'stopped';
  },

  setRate(hz) {
    pipeline.setChirpRate(hz);
    return 'rate set to ' + hz;
  },

  // Get last N readings as JSON string (for CDP retrieval)
  readings(n = 10) {
    return JSON.stringify(debugLog.slice(-n));
  },

  // Get single latest reading
  latest() {
    return JSON.stringify(debugLog[debugLog.length - 1] || null);
  },

  // Get state summary
  state() {
    return JSON.stringify({
      presence: presence.state,
      sentryLevel: sentry.level,
      readingCount: debugLog.length,
      lastReading: debugLog[debugLog.length - 1] || null,
    });
  },

  // Raw spectrum of last reading (for analysis)
  spectrum() {
    const last = debugLog[debugLog.length - 1];
    if (!last) return '[]';
    return JSON.stringify(last._spectrum);
  },

  // Clear log
  clear() { debugLog.length = 0; return 'cleared'; },
};

// =============================================================
// Sentry actions
// =============================================================
sentry.onAction((action) => {
  switch (action.type) {
    case 'ramp_chirp_rate':
      pipeline.setChirpRate(action.rate);
      break;
    case 'play_alarm':
      playAlarm();
      break;
    case 'flash_screen':
      document.body.style.background = '#ff0000';
      setTimeout(() => { document.body.style.background = '#0a0a0a'; }, 200);
      break;
  }
});

// =============================================================
// Presence transitions → UI + sentry
// =============================================================
presence.onTransition((from, to, ts) => {
  stateEl.textContent = to;
  stateEl.className = `state-badge state-${to}`;

  const line = document.createElement('div');
  line.textContent = `[${new Date(ts).toLocaleTimeString()}] ${from} → ${to}`;
  line.style.color = { APPROACHING: '#ff8800', PRESENT: '#00ff88', LEAVING: '#ff4444', AWAY: '#888' }[to];
  readingsEl.prepend(line);

  sentry.update(to, ts);
});

// =============================================================
// Sonar readings → debug log + presence + dashboard
// =============================================================
pipeline.onReading((reading) => {
  // Build compact debug record
  const record = {
    t: Math.round(reading.timestamp),
    ranges: reading.ranges.map(r => ({ r: +r.range.toFixed(3), p: +r.power.toFixed(1) })),
    motion: reading.motion ? {
      moving: reading.motion.motion,
      targets: reading.motion.targets.map(t => ({
        r: +t.range.toFixed(3),
        v: +t.velocity.toFixed(2),
        appeared: t.appeared,
      })),
      disappeared: reading.motion.disappeared,
    } : null,
    state: presence.state,
    sentry: sentry.level,
    energy: reading.energy ?? 0,
    peakDev: reading.peakDeviation ?? 0,
    sigLags: reading.significantLags ?? 0,
  };

  debugLog.push(record);
  if (debugLog.length > MAX_LOG) debugLog.shift();

  // Feed presence FSM
  if (reading.motion) {
    presence.update(reading.motion, reading.timestamp);
  }

  // Draw
  dashboard.draw(reading, presence.state);

  // Update status
  const e = reading.energy ?? 0;
  const pd = reading.peakDeviation ?? 0;
  if (reading.ranges.length > 0) {
    const closest = reading.ranges[0];
    statusEl.textContent = `${closest.range.toFixed(2)}m E=${e} pk=${pd} | ${presence.state} | L${sentry.level}`;
  } else {
    statusEl.textContent = `E=${e} pk=${pd} | ${presence.state} | L${sentry.level}`;
  }
});

// Sentry tick
setInterval(() => sentry.tick(performance.now()), 1000);

// =============================================================
// UI Controls (kept for manual use, but debug API is primary)
// =============================================================
btnStart.addEventListener('click', () => window.S.start());
btnStop.addEventListener('click', () => window.S.stop());
btnSentry.addEventListener('click', () => {
  pipeline.setChirpRate(SENTRY.level1RateHz);
  btnSentry.disabled = true;
});

function playAlarm() {
  if (!pipeline.ctx) return;
  const osc = pipeline.ctx.createOscillator();
  const gain = pipeline.ctx.createGain();
  osc.frequency.value = 880;
  osc.type = 'square';
  gain.gain.value = 0.3;
  osc.connect(gain).connect(pipeline.ctx.destination);
  osc.start();
  osc.stop(pipeline.ctx.currentTime + 2);
}
