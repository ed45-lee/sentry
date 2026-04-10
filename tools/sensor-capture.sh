#!/bin/bash
# sensor-capture.sh — Stream sensor data from S25 Ultra via ADB sysfs
# NO APP NEEDED. NO PERMISSIONS. Just root ADB access.
#
# Usage: ./tools/sensor-capture.sh [duration_seconds] [rate_hz]
# Output: JSONL to stdout, one reading per line
#
# Example: ./tools/sensor-capture.sh 10 50 > capture.jsonl

DURATION=${1:-5}
RATE=${2:-100}
INTERVAL_US=$((1000000 / RATE))

echo "# Capturing sensors for ${DURATION}s at ~${RATE}Hz" >&2
echo "# Sensors: accelerometer, magnetometer, light, proximity" >&2
echo "# Format: JSONL (one JSON object per line)" >&2

# Push capture script to device and execute
adb shell "
DURATION=$DURATION
RATE=$RATE
END=\$(( \$(date +%s) + DURATION ))
SEQ=0

while [ \$(date +%s) -lt \$END ]; do
  TS=\$(date +%s%N | cut -c1-13)
  ACC=\$(cat /sys/class/sensors/accelerometer_sensor/raw_data 2>/dev/null)
  MAG=\$(cat /sys/class/sensors/magnetic_sensor/raw_data 2>/dev/null)
  LUX=\$(cat /sys/class/sensors/light_sensor/raw_data 2>/dev/null)
  PRX=\$(cat /sys/class/sensors/proximity_sensor/raw_data 2>/dev/null)

  # Parse comma-separated values
  AX=\$(echo \$ACC | cut -d, -f1)
  AY=\$(echo \$ACC | cut -d, -f2)
  AZ=\$(echo \$ACC | cut -d, -f3)
  MX=\$(echo \$MAG | cut -d, -f1)
  MY=\$(echo \$MAG | cut -d, -f2)
  MZ=\$(echo \$MAG | cut -d, -f3)

  echo \"{\\\"t\\\":\$TS,\\\"seq\\\":\$SEQ,\\\"ax\\\":\$AX,\\\"ay\\\":\$AY,\\\"az\\\":\$AZ,\\\"mx\\\":\$MX,\\\"my\\\":\$MY,\\\"mz\\\":\$MZ,\\\"lux\\\":\\\"\$LUX\\\",\\\"prx\\\":\$PRX}\"

  SEQ=\$((SEQ + 1))
  usleep $INTERVAL_US 2>/dev/null || sleep 0.01
done
"

echo "# Captured $((SEQ)) samples" >&2
