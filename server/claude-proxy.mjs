#!/usr/bin/env node
/**
 * Claude inference proxy — receives sensor data from the Android app,
 * pipes it through the Claude CLI, returns the inference.
 *
 * Usage:
 *   node server/claude-proxy.mjs
 *   adb reverse tcp:8080 tcp:8080
 *
 * Uses `claude` CLI (Claude Code) which handles auth via OAuth.
 * No API key needed — just be logged in to Claude Code.
 */

import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = 8080;

const SYSTEM_PROMPT = `You are analyzing real-time sensor data from a smartphone. This data comes from zero-permission sensors (accelerometer, gyroscope, magnetometer, barometer, light, proximity). Based on the sensor snapshot, infer what the user is currently doing, where they are, and what private information can be deduced. Be specific and declarative. 2-3 sentences. Be alarming about privacy — this is a security demo.

Key: gravity z≈9.8 = flat, y≈9.8 = upright. Light <50=dark, 300=indoor, >1000=outdoor. Proximity <5=pocket/ear.`;

const server = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'POST' && req.url === '/analyze') {
    let body = '';
    for await (const chunk of req) body += chunk;

    try {
      const sensorData = JSON.parse(body);
      console.log('[RECV]', JSON.stringify(sensorData).slice(0, 100));

      const prompt = `${SYSTEM_PROMPT}\n\nSensor data:\n${JSON.stringify(sensorData, null, 2)}`;

      // Use execFile — args passed as array, no shell injection risk
      const { stdout } = await execFileAsync('claude', [
        '-p', prompt,
        '--max-turns', '1',
      ], { timeout: 30000 });

      const text = stdout.trim() || 'No inference';
      console.log('[INFER]', text.slice(0, 150));

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ inference: text }));
    } catch (e) {
      console.error('[ERROR]', e.message?.slice(0, 200));
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ inference: 'Inference error: ' + e.message?.slice(0, 100) }));
    }
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`Claude inference proxy on :${PORT}`);
  console.log('Using Claude CLI for inference (OAuth auth)');
  console.log('Run: adb reverse tcp:8080 tcp:8080');
});
