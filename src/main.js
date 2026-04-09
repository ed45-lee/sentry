import { SonarPipeline } from './sonar/pipeline.js';
import { PresenceStateMachine, State } from './presence/state-machine.js';
import { SentryEscalation, Level } from './sentry/escalation.js';
import { Dashboard } from './viz/dashboard.js';
import { PRESENCE, SENTRY } from './config.js';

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

// --- Sentry actions ---
sentry.onAction((action) => {
  console.log('[SENTRY]', action.type, action);

  const line = document.createElement('div');
  line.style.color = '#ff4444';
  line.textContent = `[SENTRY ${new Date(action.timestamp).toLocaleTimeString()}] ${action.type}`;
  readingsEl.prepend(line);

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
    case 'capture_photo':
      statusEl.textContent = 'SENTRY: Capturing photo...';
      break;
    case 'send_alert':
      statusEl.textContent = 'SENTRY: Alert sent!';
      break;
  }
});

// --- Presence transitions → UI + sentry ---
presence.onTransition((from, to, ts) => {
  stateEl.textContent = to;
  stateEl.className = `state-badge state-${to}`;

  const line = document.createElement('div');
  line.textContent = `[${new Date(ts).toLocaleTimeString()}] ${from} → ${to}`;
  line.style.color = { APPROACHING: '#ff8800', PRESENT: '#00ff88', LEAVING: '#ff4444', AWAY: '#888' }[to];
  readingsEl.prepend(line);

  sentry.update(to, ts);
});

// --- Sonar readings → presence + dashboard ---
pipeline.onReading((reading) => {
  if (reading.motion) {
    presence.update(reading.motion, reading.timestamp);
  }
  dashboard.draw(reading, presence.state);

  if (reading.ranges.length > 0) {
    const closest = reading.ranges[0];
    statusEl.textContent = `Closest: ${closest.range.toFixed(2)}m | Power: ${closest.power.toFixed(0)} | State: ${presence.state} | Sentry: L${sentry.level}`;
  } else {
    statusEl.textContent = `No targets | State: ${presence.state} | Sentry: L${sentry.level}`;
  }
});

// --- Sentry tick (time-based escalation) ---
setInterval(() => sentry.tick(performance.now()), 1000);

// --- Controls ---
btnStart.addEventListener('click', async () => {
  try {
    await pipeline.start();
    pipeline.setChirpRate(SENTRY.level0RateHz);
    statusEl.textContent = 'Sonar active — scanning at 0.5 Hz';
    btnStart.disabled = true;
    btnStop.disabled = false;
    btnSentry.disabled = false;
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    console.error(err);
  }
});

btnStop.addEventListener('click', () => {
  pipeline.stop();
  statusEl.textContent = 'Stopped.';
  btnStart.disabled = false;
  btnStop.disabled = true;
  btnSentry.disabled = true;
});

btnSentry.addEventListener('click', () => {
  pipeline.setChirpRate(SENTRY.level1RateHz);
  statusEl.textContent = 'SENTRY MODE ACTIVE — scanning at 10 Hz';
  btnSentry.textContent = 'Sentry Active';
  btnSentry.style.borderColor = '#ff4444';
  btnSentry.style.color = '#ff4444';
  btnSentry.disabled = true;
});

// --- Alarm ---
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
