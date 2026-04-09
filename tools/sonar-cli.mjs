#!/usr/bin/env node
/**
 * Sonar Sentry debug CLI — programmatic control via Chrome DevTools Protocol.
 *
 * Usage:
 *   node tools/sonar-cli.mjs <command> [args...]
 *
 * Commands:
 *   start [rateHz]    Start sonar at given chirp rate (default: 0.5)
 *   stop              Stop sonar
 *   rate <hz>         Set chirp rate
 *   state             Get current state (presence, sentry level)
 *   latest            Get latest sonar reading
 *   readings [n]      Get last N readings (default: 10)
 *   spectrum          Get raw spectrum of last reading
 *   stream [seconds]  Stream readings for N seconds (default: 10)
 *   eval <js>         Evaluate arbitrary JS on the page
 *
 * Requires: adb forward tcp:9222 localabstract:chrome_devtools_remote
 */

import WebSocket from 'ws';
import http from 'http';

const CDP_PORT = 9222;

async function getTarget() {
  return new Promise((resolve, reject) => {
    http.get(`http://localhost:${CDP_PORT}/json`, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        const tabs = JSON.parse(data);
        const target = tabs.find(t => t.url.includes('localhost:3000'));
        if (!target) reject(new Error('No Sonar Sentry tab found. Is Chrome open to localhost:3000?'));
        resolve(target.webSocketDebuggerUrl);
      });
    }).on('error', () => reject(new Error('Cannot connect to Chrome DevTools. Run: adb forward tcp:9222 localabstract:chrome_devtools_remote')));
  });
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

let msgId = 0;

function evaluate(ws, expression, awaitPromise = false) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const handler = (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id === id) {
        ws.off('message', handler);
        if (msg.result?.exceptionDetails) {
          reject(new Error(msg.result.exceptionDetails.text));
        } else {
          resolve(msg.result?.result?.value);
        }
      }
    };
    ws.on('message', handler);
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise } }));
  });
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  if (!cmd || cmd === 'help') {
    console.log(`Usage: node tools/sonar-cli.mjs <command> [args...]
Commands: start, stop, rate, state, latest, readings, spectrum, stream, eval`);
    process.exit(0);
  }

  const wsUrl = await getTarget();
  const ws = await connect(wsUrl);

  try {
    switch (cmd) {
      case 'start': {
        const rate = args[0] || '0.5';
        const result = await evaluate(ws, `(async () => await window.S.start(${rate}))()`, true);
        console.log(result);
        break;
      }
      case 'stop': {
        console.log(await evaluate(ws, 'window.S.stop()'));
        break;
      }
      case 'rate': {
        console.log(await evaluate(ws, `window.S.setRate(${args[0]})`));
        break;
      }
      case 'state': {
        const s = await evaluate(ws, 'window.S.state()');
        console.log(JSON.stringify(JSON.parse(s), null, 2));
        break;
      }
      case 'latest': {
        const r = await evaluate(ws, 'window.S.latest()');
        console.log(JSON.stringify(JSON.parse(r), null, 2));
        break;
      }
      case 'readings': {
        const n = args[0] || 10;
        const r = await evaluate(ws, `window.S.readings(${n})`);
        const readings = JSON.parse(r);
        for (const reading of readings) {
          const { _spectrum, ...compact } = reading;
          console.log(JSON.stringify(compact));
        }
        break;
      }
      case 'spectrum': {
        const s = await evaluate(ws, 'window.S.spectrum()');
        const bins = JSON.parse(s);
        // Print as ASCII bar chart
        const max = Math.max(...bins, 1);
        bins.forEach((v, i) => {
          const bar = '█'.repeat(Math.round((v / max) * 60));
          if (v > max * 0.1) {  // only show significant bins
            console.log(`bin ${String(i).padStart(3)}: ${String(v.toFixed(1)).padStart(8)} ${bar}`);
          }
        });
        break;
      }
      case 'stream': {
        const seconds = parseInt(args[0]) || 10;
        console.error(`Streaming for ${seconds}s...`);

        // Poll readings every 200ms
        const end = Date.now() + seconds * 1000;
        let lastT = 0;
        while (Date.now() < end) {
          const r = await evaluate(ws, 'window.S.readings(20)');
          const readings = JSON.parse(r);
          for (const reading of readings) {
            if (reading.t > lastT) {
              lastT = reading.t;
              const { _spectrum, ...compact } = reading;
              console.log(JSON.stringify(compact));
            }
          }
          await new Promise(r => setTimeout(r, 200));
        }
        console.error('Done.');
        break;
      }
      case 'eval': {
        const expr = args.join(' ');
        const result = await evaluate(ws, expr);
        console.log(result);
        break;
      }
      default:
        console.error(`Unknown command: ${cmd}`);
        process.exit(1);
    }
  } finally {
    ws.close();
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });
