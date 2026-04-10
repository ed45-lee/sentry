package com.samsung.sentry

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.sqrt

/**
 * Infers private information from zero-permission sensor data.
 * Each method demonstrates a specific side-channel attack.
 */
class SideChannelAnalyzer {

    // --- Phone Position ---
    data class PhonePosition(val position: String, val detail: String)

    fun inferPosition(gravity: FloatArray, proximity: Float): PhonePosition {
        val gx = gravity[0]
        val gy = gravity[1]
        val gz = gravity[2]
        val mag = sqrt(gx * gx + gy * gy + gz * gz)

        if (mag < 1f) return PhonePosition("Unknown", "Insufficient data")

        // Normalize
        val nx = gx / mag
        val ny = gy / mag
        val nz = gz / mag

        val position: String
        val detail: String

        when {
            nz > 0.8f && proximity > 3f -> {
                position = "Face-up on surface"
                detail = "Desk, table, or nightstand. Screen visible."
            }
            nz < -0.8f -> {
                position = "Face-down"
                detail = "User intentionally hid the screen."
            }
            ny > 0.8f -> {
                position = "Upright (portrait)"
                detail = "Held in hand or in a dock. User actively looking at screen."
            }
            ny < -0.8f -> {
                position = "Upside-down"
                detail = "Possibly in bag or unusual holder."
            }
            nx > 0.7f -> {
                position = "Tilted left (landscape)"
                detail = "Watching video or gaming."
            }
            nx < -0.7f -> {
                position = "Tilted right (landscape)"
                detail = "Watching video or gaming."
            }
            proximity < 1f -> {
                position = "Against body"
                detail = "In pocket or held to ear (phone call)."
            }
            else -> {
                position = "Tilted / in motion"
                val angle = Math.toDegrees(atan2(ny.toDouble(), nz.toDouble()))
                detail = "Tilt angle: ${angle.toInt()}°"
            }
        }

        return PhonePosition(position, detail)
    }

    // --- User Activity ---
    data class Activity(val activity: String, val confidence: String, val detail: String)

    fun inferActivity(accelHistory: ArrayDeque<FloatArray>): Activity {
        if (accelHistory.size < 50) return Activity("Collecting...", "", "Need more samples")

        // Compute magnitude variance over recent window
        val recent = synchronized(accelHistory) { accelHistory.toList().takeLast(200) }
        val magnitudes = recent.map { sqrt(it[0] * it[0] + it[1] * it[1] + it[2] * it[2]) }
        val mean = magnitudes.average()
        val variance = magnitudes.map { (it - mean) * (it - mean) }.average()
        val stddev = sqrt(variance)

        // Compute axis dominance for walking detection (periodic vertical bounce)
        val zValues = recent.map { it[2].toDouble() }
        val zVariance = zValues.map { (it - zValues.average()) * (it - zValues.average()) }.average()

        return when {
            stddev < 0.15 -> Activity("Still", "HIGH",
                "Phone stationary. User sitting, phone on desk, or sleeping.")
            stddev < 0.8 -> Activity("Micro-movements", "MEDIUM",
                "Subtle motion — fidgeting, breathing, or typing on the phone.")
            stddev < 2.5 && zVariance > 1.0 -> Activity("Walking", "HIGH",
                "Periodic vertical acceleration pattern. ~${estimateStepsPerMin(magnitudes)} steps/min.")
            stddev < 5.0 -> Activity("Active movement", "MEDIUM",
                "Significant motion — walking fast, gesturing, or in a vehicle.")
            stddev < 15.0 -> Activity("Running / vigorous", "HIGH",
                "High-amplitude periodic motion.")
            else -> Activity("Vehicle / transport", "MEDIUM",
                "Large accelerations — driving, bus, or train.")
        }
    }

    private fun estimateStepsPerMin(magnitudes: List<Float>): Int {
        // Count zero-crossings of mean-subtracted signal as crude step estimate
        val mean = magnitudes.average()
        var crossings = 0
        for (i in 1 until magnitudes.size) {
            if ((magnitudes[i - 1] - mean) * (magnitudes[i] - mean) < 0) crossings++
        }
        // Each step = 2 crossings, assuming ~100Hz sample rate
        val durationSec = magnitudes.size / 100.0
        val stepsPerSec = crossings / (2.0 * durationSec)
        return (stepsPerSec * 60).toInt().coerceIn(0, 200)
    }

    // --- Environment ---
    data class Environment(val type: String, val detail: String)

    fun inferEnvironment(light: Float, pressure: Float): Environment {
        val lightDesc = when {
            light < 5 -> "Dark — nighttime, pocket, or screen-off"
            light < 50 -> "Dim — bedroom, theater, or night mode"
            light < 300 -> "Indoor — office or home lighting"
            light < 1000 -> "Bright indoor — well-lit office, kitchen"
            light < 10000 -> "Shade / cloudy — near window or overcast outdoor"
            light < 40000 -> "Direct sunlight"
            else -> "Extremely bright — reflective surface or direct noon sun"
        }

        val pressureDesc = if (pressure > 0) {
            "Barometric: ${pressure.toInt()} hPa"
        } else {
            "Barometer unavailable"
        }

        return Environment(
            when {
                light < 5 -> "Dark"
                light < 300 -> "Indoor"
                light < 1000 -> "Bright indoor"
                light < 10000 -> "Outdoor (shade)"
                else -> "Outdoor (sun)"
            },
            "$lightDesc\n$pressureDesc"
        )
    }

    // --- Floor Level (relative tracking) ---
    data class FloorInfo(val floor: String, val detail: String)

    fun inferFloor(pressureHistory: ArrayDeque<Float>, baselinePressure: Float): FloorInfo {
        if (pressureHistory.isEmpty() || baselinePressure == 0f)
            return FloorInfo("—", "No barometer data")

        val current = pressureHistory.last()
        val deltaHpa = baselinePressure - current // positive = went up
        val floorsChanged = deltaHpa / 1.2f

        val value = when {
            abs(floorsChanged) < 0.3f -> "No change"
            floorsChanged > 0 -> "+${"%.0f".format(floorsChanged)} floor(s) up"
            else -> "${"%.0f".format(floorsChanged)} floor(s) down"
        }

        val detail = buildString {
            append("Pressure: ${current.toInt()} hPa (baseline: ${baselinePressure.toInt()} hPa)\n")
            if (abs(deltaHpa) > 0.5f) {
                append("Vertical movement detected — can track elevator use,\nstairwell traversal, and building floor transitions.")
            } else {
                append("Stable — no vertical movement.\nPressure changes of ~1.2 hPa = 1 floor (~3m).")
            }
        }

        return FloorInfo(value, detail)
    }

    // --- Keystroke Detection ---
    data class KeystrokeInfo(val count: Int, val detail: String)

    fun detectKeystrokes(accelHistory: ArrayDeque<FloatArray>, timestamps: ArrayDeque<Long>): KeystrokeInfo {
        if (accelHistory.size < 30) return KeystrokeInfo(0, "Collecting baseline...")

        val recent = synchronized(accelHistory) { accelHistory.toList() }
        val times = synchronized(timestamps) { timestamps.toList() }

        // Compute jerk (derivative of acceleration) — keystroke impulses have high jerk
        var tapCount = 0
        val tapTimes = mutableListOf<Long>()
        val cooldownNs = 80_000_000L // 80ms cooldown between taps

        for (i in 2 until recent.size) {
            val jerkX = recent[i][0] - recent[i - 1][0]
            val jerkY = recent[i][1] - recent[i - 1][1]
            val jerkZ = recent[i][2] - recent[i - 1][2]
            val jerkMag = sqrt(jerkX * jerkX + jerkY * jerkY + jerkZ * jerkZ)

            if (jerkMag > 3.0f) { // threshold for tap impulse
                val lastTap = tapTimes.lastOrNull() ?: 0L
                if (times[i] - lastTap > cooldownNs) {
                    tapCount++
                    tapTimes.add(times[i])
                }
            }
        }

        val detail = if (tapCount > 0) {
            buildString {
                append("$tapCount tap impulses in last ${recent.size} samples\n")
                if (tapCount >= 3) {
                    // Estimate typing speed
                    val spanNs = tapTimes.last() - tapTimes.first()
                    val spanSec = spanNs / 1_000_000_000.0
                    val wpm = if (spanSec > 0) (tapCount / 5.0 / spanSec * 60).toInt() else 0
                    append("Est. typing speed: ~$wpm WPM\n")
                }
                append("At 480Hz, each tap's vibration signature can identify\nthe key pressed (academic: 70-90% accuracy on PINs).")
            }
        } else {
            "No typing detected.\nWhen user types, accelerometer captures tap impulses\nthat can be mapped to specific keys."
        }

        return KeystrokeInfo(tapCount, detail)
    }

    // --- Magnetic Place Learning ---
    data class MagneticPlace(val place: String, val detail: String)

    // Learned locations — agent builds this over time
    private val knownPlaces = mutableListOf<Pair<String, FloatArray>>()
    private var lastLearnedMag = FloatArray(3)

    fun inferMagneticPlace(mag: FloatArray): MagneticPlace {
        val total = sqrt(mag[0] * mag[0] + mag[1] * mag[1] + mag[2] * mag[2])
        val sig = "[${mag[0].toInt()}, ${mag[1].toInt()}, ${mag[2].toInt()}]"

        // Check if we recognize this location
        val match = knownPlaces.minByOrNull { p ->
            val dx = p.second[0] - mag[0]
            val dy = p.second[1] - mag[1]
            val dz = p.second[2] - mag[2]
            sqrt(dx * dx + dy * dy + dz * dz)
        }

        val dist = match?.let { p ->
            val dx = p.second[0] - mag[0]
            val dy = p.second[1] - mag[1]
            val dz = p.second[2] - mag[2]
            sqrt(dx * dx + dy * dy + dz * dz)
        } ?: Float.MAX_VALUE

        val place = if (dist < 20f && match != null) {
            match.first
        } else {
            "New location"
        }

        val detail = buildString {
            append("Magnetic signature: $sig (${total.toInt()} µT)\n")
            if (total > 100) {
                append("Strong EM field — near electronics/motors.\n")
            }
            append("Steel, wiring, and appliances create permanent\n")
            append("magnetic distortions unique to each room.\n")
            append("Agent learns: desk, car, nightstand, gym locker\n")
            append("all have distinct signatures — GPS not needed.")
        }

        return MagneticPlace(place, detail)
    }

    // --- Physiological State (from gyroscope micro-tremor) ---
    data class PhysioState(val state: String, val detail: String)

    fun inferPhysioState(gyroHistory: ArrayDeque<FloatArray>): PhysioState {
        if (gyroHistory.size < 100) return PhysioState("Collecting...", "Need more gyroscope data")

        val recent = synchronized(gyroHistory) { gyroHistory.toList().takeLast(300) }

        // Compute gyroscope magnitude variance — hand tremor indicator
        val mags = recent.map { sqrt(it[0] * it[0] + it[1] * it[1] + it[2] * it[2]).toDouble() }
        val mean = mags.average()
        val variance = mags.map { (it - mean) * (it - mean) }.average()
        val tremor = sqrt(variance) // RMS tremor amplitude

        // Physiological tremor: 8-12 Hz normal, amplitude indicates state
        // Resting tremor <0.01 rad/s RMS = calm
        // 0.01-0.03 = normal activity
        // 0.03-0.08 = elevated (stress, caffeine, fatigue)
        // >0.08 = high tremor (anxiety, intoxication, medical condition)

        val state: String
        val detail: String

        when {
            tremor < 0.005 -> {
                state = "Phone on surface"
                detail = "No hand tremor — phone not being held.\n" +
                    "Tremor analysis requires phone in hand."
            }
            tremor < 0.015 -> {
                state = "Calm / relaxed"
                detail = "Hand tremor: ${"%.4f".format(tremor)} rad/s RMS\n" +
                    "Low physiological tremor — relaxed state.\n" +
                    "Baseline for this user's normal."
            }
            tremor < 0.04 -> {
                state = "Normal / alert"
                detail = "Hand tremor: ${"%.4f".format(tremor)} rad/s RMS\n" +
                    "Normal physiological tremor — active, alert.\n" +
                    "Possibly recent caffeine intake."
            }
            tremor < 0.08 -> {
                state = "Elevated"
                detail = "Hand tremor: ${"%.4f".format(tremor)} rad/s RMS\n" +
                    "Above normal — stress, anxiety, fatigue,\n" +
                    "or stimulant use. Trackable over time."
            }
            else -> {
                state = "High tremor"
                detail = "Hand tremor: ${"%.4f".format(tremor)} rad/s RMS\n" +
                    "Significantly elevated — possible anxiety,\n" +
                    "intoxication, or medical condition.\n" +
                    "Over weeks: detects neurological changes."
            }
        }

        return PhysioState(state, detail)
    }

    // --- Behavioral Profile ---
    data class BehaviorProfile(val summary: String, val detail: String)

    fun inferBehavior(
        position: PhonePosition,
        activity: Activity,
        environment: Environment,
        keystrokes: KeystrokeInfo
    ): BehaviorProfile {
        val summary = buildString {
            when {
                activity.activity == "Still" && position.position.contains("Face-up") ->
                    append("Working at desk")
                activity.activity == "Still" && environment.type == "Dark" ->
                    append("Sleeping or resting")
                activity.activity == "Walking" ->
                    append("On the move")
                position.position.contains("Against body") ->
                    append("On a phone call")
                activity.activity.contains("Vehicle") ->
                    append("Commuting")
                keystrokes.count > 5 ->
                    append("Actively typing")
                else ->
                    append("Idle")
            }
        }

        val detail = "Over hours/days a malicious backend builds:\n" +
            "sleep schedule, depression indicators,\n" +
            "intoxication patterns (Fri/Sat gait),\n" +
            "pregnancy (gait shift), relationship\n" +
            "status (phone face-down at night)."

        return BehaviorProfile(summary, detail)
    }
}
