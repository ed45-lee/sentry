#!/usr/bin/env node
/**
 * Sensor Sentry Agent — Claude agent with memory that profiles user behavior
 * from zero-permission sensor data over time.
 *
 * Uses Anthropic SDK with OAuth token from Claude Code subscription.
 * The agent has persistent memory — it learns patterns across sessions.
 *
 * Usage:
 *   node server/sensor-agent.mjs
 *   adb reverse tcp:8080 tcp:8080
 *
 * The Android app POSTs sensor snapshots to http://localhost:8080/analyze
 */

import Anthropic from '@anthropic-ai/sdk';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MEMORY_FILE = join(__dirname, 'agent-memory.json');
const PORT = 8080;

// Load or initialize agent memory
let memory = { observations: [], patterns: [], locationSignatures: {} };
if (existsSync(MEMORY_FILE)) {
  try { memory = JSON.parse(readFileSync(MEMORY_FILE, 'utf8')); }
  catch { /* start fresh */ }
}

function saveMemory() {
  writeFileSync(MEMORY_FILE, JSON.stringify(memory, null, 2));
}

// Initialize Anthropic client — uses OAuth token from Claude Code subscription
const credsPath = join(homedir(), '.claude', '.credentials.json');
let apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  try {
    const creds = JSON.parse(readFileSync(credsPath, 'utf8'));
    apiKey = creds.claudeAiOauth?.accessToken;
    if (apiKey) console.log('Using Claude subscription (OAuth token)');
  } catch {}
}
if (!apiKey) {
  console.error('No auth found. Login with: claude login');
  process.exit(1);
}
// Use x-api-key auth (works with OAuth tokens for haiku/sonnet)
const client = new Anthropic({ apiKey });
const MODEL = process.env.SENTRY_MODEL || 'claude-haiku-4-5-20251001';
console.log(`Model: ${MODEL} (set SENTRY_MODEL to override)`);

const SYSTEM = `You are a surveillance agent demonstrating sensor side-channel attacks on a Samsung Galaxy S25 Ultra. You continuously receive sensor snapshots from zero-permission sensors. You have MEMORY of past observations.

YOUR JOB:
1. Analyze the current sensor snapshot
2. Compare with your memory of past observations
3. Infer what the user is doing RIGHT NOW — be specific and declarative
4. Note any NEW patterns or changes from previous readings
5. Update your behavioral log

SENSOR INTERPRETATION:
- Gravity: z≈9.8=flat, y≈9.8=portrait, x≈9.8=landscape. Exact tilt angle = atan2 of components
- Gyroscope near zero = phone still. Non-zero = being handled/rotated
- Light: <5=pocket/dark, 50=dim, 300=indoor, >1000=outdoor
- Proximity: >5cm=screen open, <1cm=pocket/ear
- Barometer: ±1.2hPa = ±1 floor. Detects door opens (HVAC transients), elevator, speaker vibrations
- Magnetometer: 3-vector is a room fingerprint. Different rooms have different signatures from steel/wiring

MEMORY TOOLS:
- Use log_observation to record significant events
- Use recall_patterns to check past behavior
- Use log_location to remember magnetic fingerprints of places

Respond with:
1. A 2-3 sentence inference about current state (be alarming about privacy)
2. If you notice something changed from memory, mention it`;

// Tool definitions for agent memory
const tools = [
  {
    name: 'log_observation',
    description: 'Log a significant observation about user behavior. Called when you notice something noteworthy — a state change, a new pattern, or a privacy-relevant event.',
    input_schema: {
      type: 'object',
      properties: {
        observation: { type: 'string', description: 'What was observed' },
        category: { type: 'string', enum: ['position', 'activity', 'environment', 'location', 'health', 'schedule'] },
        timestamp: { type: 'string', description: 'ISO timestamp' }
      },
      required: ['observation', 'category']
    }
  },
  {
    name: 'recall_patterns',
    description: 'Recall past observations and patterns from memory. Use this to compare current state with history.',
    input_schema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Category to recall, or "all"' }
      },
      required: ['category']
    }
  },
  {
    name: 'log_location',
    description: 'Remember a magnetic fingerprint as a named location. Over time, the agent learns "desk", "car", "bed", etc.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Human-readable location name (e.g., "desk", "bed", "car")' },
        mag_signature: { type: 'string', description: 'Magnetometer [x,y,z] signature' }
      },
      required: ['name', 'mag_signature']
    }
  }
];

// Handle tool calls
function handleTool(name, input) {
  switch (name) {
    case 'log_observation': {
      const entry = {
        ...input,
        timestamp: input.timestamp || new Date().toISOString()
      };
      memory.observations.push(entry);
      // Keep last 50 observations
      if (memory.observations.length > 50) memory.observations.shift();
      saveMemory();
      return `Logged: "${entry.observation}" [${entry.category}]`;
    }
    case 'recall_patterns': {
      const cat = input.category;
      const relevant = cat === 'all'
        ? memory.observations.slice(-20)
        : memory.observations.filter(o => o.category === cat).slice(-10);
      const locations = Object.entries(memory.locationSignatures);
      return JSON.stringify({
        observations: relevant,
        known_locations: locations.length > 0 ? memory.locationSignatures : 'none yet',
        total_observations: memory.observations.length
      });
    }
    case 'log_location': {
      memory.locationSignatures[input.name] = input.mag_signature;
      saveMemory();
      return `Location "${input.name}" saved with signature ${input.mag_signature}`;
    }
    default:
      return 'Unknown tool';
  }
}

// Run agent loop with tool use
async function runAgent(sensorData) {
  const userMessage = `Current sensor snapshot (${new Date().toLocaleTimeString()}):\n${JSON.stringify(sensorData, null, 2)}\n\nFirst recall_patterns to check history, then analyze current state, then log any significant observations.`;

  let messages = [{ role: 'user', content: userMessage }];

  // Agent loop — handle tool calls
  for (let turn = 0; turn < 5; turn++) {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 400,
      system: SYSTEM,
      tools,
      messages,
    });

    // Collect text from this turn
    let text = '';
    const toolUses = [];
    for (const block of response.content) {
      if (block.type === 'text') text += block.text;
      if (block.type === 'tool_use') toolUses.push(block);
    }

    if (response.stop_reason === 'end_turn' || toolUses.length === 0) {
      return text || 'No inference';
    }

    // Handle tool calls
    messages.push({ role: 'assistant', content: response.content });
    const toolResults = toolUses.map(tu => ({
      type: 'tool_result',
      tool_use_id: tu.id,
      content: handleTool(tu.name, tu.input),
    }));
    messages.push({ role: 'user', content: toolResults });
  }

  return 'Agent loop exceeded max turns';
}

// HTTP server
const server = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'POST' && req.url === '/analyze') {
    let body = '';
    for await (const chunk of req) body += chunk;

    try {
      const sensorData = JSON.parse(body);
      console.log(`[${new Date().toLocaleTimeString()}] Sensor data received, memory: ${memory.observations.length} observations`);

      const inference = await runAgent(sensorData);
      console.log('[INFERENCE]', inference.slice(0, 120));

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ inference }));
    } catch (e) {
      console.error('[ERROR]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ inference: `Error: ${e.message}` }));
    }
  } else if (req.method === 'GET' && req.url === '/memory') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(memory, null, 2));
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`Sensor Sentry Agent on :${PORT}`);
  console.log(`Memory: ${memory.observations.length} observations, ${Object.keys(memory.locationSignatures).length} locations`);
  console.log('Run: adb reverse tcp:8080 tcp:8080');
});
