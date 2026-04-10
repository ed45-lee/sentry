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
 * Calls the Anthropic API directly from the device.
 * No proxy server, no desktop, no Termux — fully self-contained.
 *
 * The API key is stored in SharedPreferences after first entry.
 * INTERNET permission is auto-granted (normal, no dialog).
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

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (!running) return
            if (!busy && apiKey.isNotBlank()) requestInference()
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
        android.util.Log.d("ClaudeInference", "Calling Anthropic API directly")

        executor.execute {
            try {
                val url = URL("https://api.anthropic.com/v1/messages")
                val conn = url.openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("x-api-key", apiKey)
                conn.setRequestProperty("anthropic-version", "2023-06-01")
                conn.connectTimeout = 10000
                conn.readTimeout = 30000
                conn.doOutput = true

                val body = JSONObject().apply {
                    put("model", "claude-sonnet-4-20250514")
                    put("max_tokens", 300)
                    put("system", SYSTEM_PROMPT)
                    put("messages", JSONArray().put(JSONObject().apply {
                        put("role", "user")
                        put("content", "Sensor snapshot:\n$sensorJson")
                    }))
                }

                conn.outputStream.use { it.write(body.toString().toByteArray()) }

                val code = conn.responseCode
                val responseText = if (code == 200) {
                    conn.inputStream.bufferedReader().readText()
                } else {
                    conn.errorStream?.bufferedReader()?.readText() ?: "HTTP $code"
                }

                android.util.Log.d("ClaudeInference", "Response: $code")

                val response = JSONObject(responseText)
                if (response.has("error")) {
                    val err = response.getJSONObject("error").getString("message")
                    mainHandler.post { onResult("API error: $err") }
                } else {
                    val text = response.getJSONArray("content")
                        .getJSONObject(0)
                        .getString("text")
                    mainHandler.post { onResult(text) }
                }
            } catch (e: Exception) {
                android.util.Log.e("ClaudeInference", "Error: ${e.message}")
                mainHandler.post { onResult("Error: ${e.javaClass.simpleName}") }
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
        return j.toString(2)
    }

    companion object {
        private const val SYSTEM_PROMPT = """You are analyzing real-time sensor data from a Samsung Galaxy S25 Ultra. ALL data collected with ZERO permissions.

From the raw numbers, make 2-3 specific inferences about what the user is doing. Use these keys:
- Gravity: z≈9.8=flat face-up, y≈9.8=upright portrait, x≈9.8=landscape
- Light: <5=pocket/dark, 50-300=dim indoor, 300-1000=office, >1000=outdoor
- Proximity: >5=open, <1=pocket/ear
- Pressure: ±1.2hPa=±1 floor. MEMS diaphragm also detects speaker vibrations
- Magnetometer: 3-vector is a room fingerprint. Also leaks which app is running via OLED current
- Gyro near zero=still. At >200Hz it acts as a crude microphone

Be specific and declarative. End with one alarming privacy fact. No hedging."""
    }
}
