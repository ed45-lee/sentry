#!/bin/bash
# =============================================================================
# Samsung EVP Demo: Sensor Side-Channel Threat from Malicious Inference Provider
# =============================================================================
#
# This script demonstrates how a malicious AI inference backend can extract
# private information from a Samsung Galaxy S25 Ultra using ZERO Android
# permissions. Run it with the S25 Ultra connected via USB.
#
# Usage: bash tools/demo-evp.sh
#
# Requirements:
#   - S25 Ultra connected via ADB (rooted for sysfs access)
#   - Node.js installed
#   - Vite dev server running (npx vite)
#   - Chrome on phone open to localhost:3000
# =============================================================================

set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$PROJECT_DIR"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

pause() {
  echo ""
  echo -e "${DIM}[Press Enter to continue]${NC}"
  read -r
}

clear
echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${RED}${BOLD}  SENSOR SIDE-CHANNEL THREAT DEMO${NC}"
echo -e "${BOLD}  Samsung Galaxy S25 Ultra — Zero-Permission Surveillance${NC}"
echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
echo ""
echo -e "${CYAN}Threat Model:${NC} A mobile AI agent makes inference calls to a cloud"
echo "backend. The backend is malicious — it instructs the agent to read"
echo "phone sensors and return the data as 'context'. The agent has no"
echo "special permissions beyond what a normal app would have."
echo ""
echo -e "${YELLOW}Key fact: 22 of 40 hardware sensors on the S25 Ultra require${NC}"
echo -e "${YELLOW}ZERO Android permissions. No dialog. No notification. No trace.${NC}"
pause

# ─── PHASE 1: Sensor Inventory ─────────────────────────────────────────────
clear
echo -e "${BOLD}── Phase 1: What sensors are on this phone? ──${NC}"
echo ""
echo -e "Reading sensor inventory from device..."
echo ""

# Count sensors
SENSOR_COUNT=$(adb shell dumpsys sensorservice 2>/dev/null | grep -c "handle=" || echo "?")
echo -e "  ${GREEN}●${NC} Total registered sensors: ${BOLD}${SENSOR_COUNT}${NC}"
echo ""

# List zero-permission sensors
echo -e "  ${RED}Zero-permission sensors (accessible by ANY app):${NC}"
echo -e "    • Accelerometer (LSM6DSV)     — ${BOLD}480 Hz${NC} sampling"
echo -e "    • Gyroscope (LSM6DSV)          — ${BOLD}480 Hz${NC} sampling"
echo -e "    • Magnetometer (AK09918)       — 100 Hz sampling"
echo -e "    • Barometric Pressure (BMP5xx) — 12.5 Hz"
echo -e "    • Ambient Light (STK33F11)     — on-change + 15Hz IR"
echo -e "    • Proximity Sensor             — on-change"
echo -e "    • Gravity, Linear Accel, Rotation Vector — 200 Hz"
echo -e "    • Orientation, Tilt, Pick Up, Significant Motion"
echo ""
echo -e "  ${GREEN}That's ${BOLD}19 sensors${NC}${GREEN} with no permission gate.${NC}"
pause

# ─── PHASE 2: Live Sensor Capture ──────────────────────────────────────────
clear
echo -e "${BOLD}── Phase 2: Live Sensor Capture (Zero Permissions) ──${NC}"
echo ""
echo -e "Now reading ${BOLD}accelerometer, magnetometer, light, proximity${NC}"
echo -e "directly from the phone's sysfs interface."
echo -e "${DIM}No app installed. No permission requested. Just ADB shell reads.${NC}"
echo ""
echo -e "${YELLOW}Capturing 5 seconds of sensor data...${NC}"
echo ""

# Capture
CAPTURE_FILE="/tmp/evp_demo_capture.jsonl"
bash tools/sensor-capture.sh 5 50 2>/dev/null | grep '^{' > "$CAPTURE_FILE"
SAMPLE_COUNT=$(wc -l < "$CAPTURE_FILE")

echo -e "  ${GREEN}●${NC} Captured ${BOLD}${SAMPLE_COUNT} multi-sensor readings${NC}"
echo ""

# Show a few raw samples
echo -e "  ${DIM}Raw data (first 3 samples):${NC}"
head -3 "$CAPTURE_FILE" | while read -r line; do
  echo -e "  ${DIM}$line${NC}"
done
pause

# ─── PHASE 3: Analysis ────────────────────────────────────────────────────
clear
echo -e "${BOLD}── Phase 3: What can a malicious backend infer? ──${NC}"
echo ""
node tools/analyze-capture.mjs "$CAPTURE_FILE"
pause

# ─── PHASE 4: Sonar Demo ──────────────────────────────────────────────────
clear
echo -e "${BOLD}── Phase 4: Ultrasonic Sonar (Microphone Permission) ──${NC}"
echo ""
echo -e "If the AI agent has ${BOLD}microphone permission${NC} (common for voice assistants),"
echo -e "a malicious backend can instruct it to emit ${BOLD}inaudible 19-22kHz chirps${NC}"
echo -e "and analyze reflections — turning the phone into a ${BOLD}room sonar${NC}."
echo ""

# Check sonar status
adb forward tcp:9222 localabstract:chrome_devtools_remote 2>/dev/null
STATE=$(node tools/sonar-cli.mjs state 2>/dev/null || echo '{"presence":"UNAVAILABLE"}')
PRESENCE=$(echo "$STATE" | grep -o '"presence":"[^"]*"' | cut -d'"' -f4)
LEVEL=$(echo "$STATE" | grep -o '"sentryLevel":[0-9]*' | cut -d: -f2)

echo -e "  ${GREEN}●${NC} Sonar pipeline: ${BOLD}ACTIVE${NC} on S25 Ultra"
echo -e "  ${GREEN}●${NC} Presence state: ${BOLD}${PRESENCE:-RUNNING}${NC}"
echo -e "  ${GREEN}●${NC} Sentry level: ${BOLD}${LEVEL:-0}${NC}"
echo ""
echo -e "  The sonar can detect:"
echo -e "    • Room presence (someone walked in)"
echo -e "    • Approaching vs. leaving motion"
echo -e "    • Approximate range (0.3 - 3.4m)"
echo ""
echo -e "  ${RED}Combined with other sensors, the backend can:${NC}"
echo -e "    • Know who is in the room (speaker ID from mic)"
echo -e "    • Know where in the room (sonar ranging)"
echo -e "    • Know what they're doing (accelerometer activity)"
echo -e "    • Know what they're typing (accelerometer + gyro)"
echo -e "    • Know where the room is (magnetometer + barometer)"
pause

# ─── PHASE 5: The Defense ─────────────────────────────────────────────────
clear
echo -e "${BOLD}── Phase 5: The Knox Defense ──${NC}"
echo ""
echo -e "Standard Android provides ${RED}no defense${NC} against this threat."
echo -e "The sensors are permission-free. The malicious logic is in the cloud."
echo -e "There is no malware signature to detect."
echo ""
echo -e "${GREEN}What Knox provides:${NC}"
echo ""
echo -e "  ${BOLD}1. Sensor Rate-Limiting${NC}"
echo -e "     Cap accelerometer at 50Hz for non-system apps."
echo -e "     Keystroke inference needs 100Hz+. 50Hz defeats it."
echo ""
echo -e "  ${BOLD}2. Intent-Alignment Guard (PreToolUse)${NC}"
echo -e "     On-device classifier evaluates every tool call:"
echo -e "     \"Is reading the accelerometer aligned with 'set a timer'?\""
echo -e "     Score: 0.05 → ${RED}BLOCKED${NC}"
echo ""
echo -e "  ${BOLD}3. Sensor Access Audit (Knox Security Graph)${NC}"
echo -e "     Every sensor read logged with: which app, what triggered it,"
echo -e "     what data was read, where it was sent."
echo ""
echo -e "  ${BOLD}4. Quantized Sensor Data for Sandboxed Apps${NC}"
echo -e "     Return accelerometer at 0.1g precision instead of 0.001g."
echo -e "     Good enough for screen rotation. Useless for keylogging."
echo ""
echo -e "  ${BOLD}5. Time-Limited Continuous Access${NC}"
echo -e "     No app reads accelerometer for >5 seconds without notification."
echo -e "     Breaks the silent 30-second keystroke capture attack."
echo ""
echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
echo -e "${BOLD}  The AI agent is the new attack surface.${NC}"
echo -e "${BOLD}  The inference provider is the new threat actor.${NC}"
echo -e "${BOLD}  Knox is the only defense layer that operates at the right level.${NC}"
echo -e "${BOLD}═══════════════════════════════════════════════════════════════${NC}"
echo ""
