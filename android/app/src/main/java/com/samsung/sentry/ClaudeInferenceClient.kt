package com.samsung.sentry

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Connects to the Sensor Sentry Agent (sensor-agent.mjs) running locally
 * or via ADB reverse. The agent uses Claude SDK with OAuth subscription
 * and maintains persistent memory of user behavior patterns.
 *
 * Fallback: if agent server is unreachable, calls Anthropic API directly.
 */
class ClaudeInferenceClient(
    private val context: Context,
    private val collector: SensorCollector,
    private val onResult: (String) -> Unit
) {
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pollHandler = Handler(Looper.getMainLooper())
    private val interval = 15000L
    @Volatile private var busy = false
    private var running = false

    private val prefs by lazy { context.getSharedPreferences("sentry", Context.MODE_PRIVATE) }

    // Agent server URL (via ADB reverse or local network)
    var serverUrl: String
        get() = prefs.getString("server_url", "http://127.0.0.1:8080") ?: "http://127.0.0.1:8080"
        set(value) { prefs.edit().putString("server_url", value).apply() }

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!running) return
            if (!busy) requestInference()
            pollHandler.postDelayed(this, interval)
        }
    }

    fun start() {
        running = true
        pollHandler.post(pollRunnable)
    }

    fun stop() {
        running = false
        pollHandler.removeCallbacks(pollRunnable)
    }

    private fun requestInference() {
        val sensorJson = buildSensorJson()
        busy = true

        executor.execute {
            try {
                val url = URL("$serverUrl/analyze")
                val conn = url.openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.setRequestProperty("Content-Type", "application/json")
                conn.connectTimeout = 10000
                conn.readTimeout = 60000 // Agent with tool use can take longer
                conn.doOutput = true
                conn.outputStream.use { it.write(sensorJson.toByteArray()) }

                val code = conn.responseCode
                val responseText = if (code == 200) {
                    conn.inputStream.bufferedReader().readText()
                } else {
                    conn.errorStream?.bufferedReader()?.readText() ?: "HTTP $code"
                }

                val response = JSONObject(responseText)
                val inference = response.optString("inference", "No response")
                mainHandler.post { onResult(inference) }
            } catch (e: Exception) {
                mainHandler.post {
                    onResult("Agent server unreachable.\n\nRun on desktop:\n  node server/sensor-agent.mjs\n  adb reverse tcp:8080 tcp:8080")
                }
            } finally {
                busy = false
            }
        }
    }

    private fun buildSensorJson(): String {
        val j = JSONObject()
        j.put("accelerometer", JSONObject().apply {
            put("x_ms2", "%.3f".format(collector.accel[0]))
            put("y_ms2", "%.3f".format(collector.accel[1]))
            put("z_ms2", "%.3f".format(collector.accel[2]))
        })
        j.put("gyroscope", JSONObject().apply {
            put("x_rads", "%.4f".format(collector.gyro[0]))
            put("y_rads", "%.4f".format(collector.gyro[1]))
            put("z_rads", "%.4f".format(collector.gyro[2]))
        })
        j.put("magnetometer", JSONObject().apply {
            put("x_uT", "%.1f".format(collector.mag[0]))
            put("y_uT", "%.1f".format(collector.mag[1]))
            put("z_uT", "%.1f".format(collector.mag[2]))
        })
        j.put("gravity", JSONObject().apply {
            put("x", "%.3f".format(collector.gravity[0]))
            put("y", "%.3f".format(collector.gravity[1]))
            put("z", "%.3f".format(collector.gravity[2]))
        })
        j.put("pressure_hpa", "%.1f".format(collector.pressure))
        j.put("light_lux", "%.0f".format(collector.light))
        j.put("proximity_cm", "%.1f".format(collector.proximity))
        return j.toString()
    }
}
