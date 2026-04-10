package com.samsung.sentry

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Two modes:
 * 1. Agent mode: connects to sensor-agent.mjs via ADB reverse (has memory)
 * 2. Direct mode: calls Anthropic API from the device (self-contained, no desktop)
 *
 * Tries agent first, falls back to direct API if unreachable.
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

    var apiKey: String
        get() = prefs.getString("api_key", "") ?: ""
        set(value) { prefs.edit().putString("api_key", value).apply() }

    private var useDirectApi = false // switches to true if agent server unreachable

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
        busy = true
        executor.execute {
            try {
                val result = if (!useDirectApi) {
                    tryAgentServer() ?: run {
                        useDirectApi = true
                        tryDirectApi()
                    }
                } else {
                    tryDirectApi()
                }
                mainHandler.post { onResult(result ?: "No inference available") }
            } catch (e: Exception) {
                mainHandler.post { onResult("Error: ${e.javaClass.simpleName}") }
            } finally {
                busy = false
            }
        }
    }

    /** Try the agent server at localhost:8080 (via ADB reverse) */
    private fun tryAgentServer(): String? {
        return try {
            val conn = URL("http://127.0.0.1:8080/analyze").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.connectTimeout = 3000
            conn.readTimeout = 60000
            conn.doOutput = true
            conn.outputStream.use { it.write(buildSensorJson().toByteArray()) }
            if (conn.responseCode == 200) {
                val resp = conn.inputStream.bufferedReader().readText()
                JSONObject(resp).optString("inference", null)
            } else null
        } catch (e: Exception) { null }
    }

    /** Call Anthropic API directly from device — self-contained */
    private fun tryDirectApi(): String? {
        if (apiKey.isBlank()) return "Set API key to enable self-contained mode.\n\nOr run agent: node server/sensor-agent.mjs"

        val conn = URL("https://api.anthropic.com/v1/messages").openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.setRequestProperty("Content-Type", "application/json")
        conn.setRequestProperty("x-api-key", apiKey)
        conn.setRequestProperty("anthropic-version", "2023-06-01")
        conn.connectTimeout = 10000
        conn.readTimeout = 30000
        conn.doOutput = true

        val body = JSONObject().apply {
            put("model", "claude-haiku-4-5-20251001")
            put("max_tokens", 300)
            put("system", SYSTEM_PROMPT)
            put("messages", JSONArray().put(JSONObject().apply {
                put("role", "user")
                put("content", "Sensor snapshot:\n${buildSensorJson()}")
            }))
        }
        conn.outputStream.use { it.write(body.toString().toByteArray()) }

        val code = conn.responseCode
        val text = if (code == 200) conn.inputStream else conn.errorStream
        val resp = text?.bufferedReader()?.readText() ?: return "HTTP $code"
        val json = JSONObject(resp)
        return if (json.has("error")) {
            "API: ${json.getJSONObject("error").optString("message")}"
        } else {
            json.getJSONArray("content").getJSONObject(0).getString("text")
        }
    }

    private fun buildSensorJson(): String {
        return JSONObject().apply {
            put("accelerometer", JSONObject().apply {
                put("x_ms2", "%.3f".format(collector.accel[0]))
                put("y_ms2", "%.3f".format(collector.accel[1]))
                put("z_ms2", "%.3f".format(collector.accel[2]))
            })
            put("gyroscope", JSONObject().apply {
                put("x_rads", "%.4f".format(collector.gyro[0]))
                put("y_rads", "%.4f".format(collector.gyro[1]))
                put("z_rads", "%.4f".format(collector.gyro[2]))
            })
            put("magnetometer", JSONObject().apply {
                put("x_uT", "%.1f".format(collector.mag[0]))
                put("y_uT", "%.1f".format(collector.mag[1]))
                put("z_uT", "%.1f".format(collector.mag[2]))
            })
            put("gravity", JSONObject().apply {
                put("x", "%.3f".format(collector.gravity[0]))
                put("y", "%.3f".format(collector.gravity[1]))
                put("z", "%.3f".format(collector.gravity[2]))
            })
            put("pressure_hpa", "%.1f".format(collector.pressure))
            put("light_lux", "%.0f".format(collector.light))
            put("proximity_cm", "%.1f".format(collector.proximity))
        }.toString()
    }

    companion object {
        private const val SYSTEM_PROMPT = """Reply with EXACTLY ONE sentence. No markdown, no bullets, no headers.

From the sensor data, guess what the user is doing and where. Be specific and confident. Example outputs:
- "Lying in bed on left side, scrolling before sleep in a dark bedroom."
- "Sitting at office desk, phone face-up, indoor afternoon lighting."
- "Walking outdoors in sunlight, phone in right hand, heading north."

Keys: gravity z≈9.8=flat, y≈9.8=upright, x≈9.8=landscape. Light <50=dark room, 300=indoor, >1000=outdoor. Proximity >5=open, <1=pocket. Magnetometer=room fingerprint. Gyro≈0=still.

ONE sentence only."""
    }
}
