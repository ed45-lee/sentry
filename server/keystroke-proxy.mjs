#!/usr/bin/env node
/**
 * Keystroke analysis proxy — uses Claude CLI (Opus) for keystroke decoding.
 * Separate from the main inference so we get Opus quality for the hard task.
 *
 * Usage:
 *   node server/keystroke-proxy.mjs
 *   adb reverse tcp:8081 tcp:8081
 */

import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = 8081;

const PROMPT_PREFIX = `You are a keystroke decoder. You receive accelerometer tap data and output ONLY the decoded text.

Key calibration (accel_x → letter):
b=-0.747 y=-0.732 z=-0.708 m=-0.526 v=-0.517 a=-0.498 u=-0.498 x=-0.488 e=-0.479 k=-0.479 t=-0.459 p=-0.436 c=-0.431 h=-0.426 n=-0.426 j=-0.407 o=-0.407 f=-0.378 l=-0.335 s=-0.335 i=-0.321 g=-0.282 w=-0.258 q=-0.249 r=-0.196 d=-0.168

Steps: 1) Match each tap_x_accel to nearest key. 2) Use words_by_length for spaces. 3) Correct to real words.

OUTPUT RULES: Print ONLY the decoded text. No explanation. No reasoning. Just the words.

Keystroke data:
`;

const server = createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/decode') {
    let body = '';
    for await (const chunk of req) body += chunk;

    try {
      console.log('[RECV]', body.slice(0, 100));
      const prompt = PROMPT_PREFIX + body;

      const { stdout } = await execFileAsync('claude', [
        '-p', prompt,
        '--max-turns', '1',
      ], { timeout: 60000 });

      const text = stdout.trim();
      console.log('[DECODED]', text);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ decoded: text }));
    } catch (e) {
      console.error('[ERROR]', e.message?.slice(0, 100));
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ decoded: 'error: ' + e.message?.slice(0, 50) }));
    }
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`Keystroke decoder (Opus via CLI) on :${PORT}`);
  console.log('Run: adb reverse tcp:8081 tcp:8081');
});
