package com.samsung.sentry

import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Polls a local proxy server that forwards sensor data to Claude.
 * The proxy runs on the desktop; ADB reverse makes it reachable as localhost.
 *
 * This demonstrates the attack: sensor data leaves the phone on every
 * inference call, and the "backend" returns what it learned.
 */
class ClaudeInferenceClient(
    private val collector: SensorCollector,
    private val onResult: (String) -> Unit
) {
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pollHandler = Handler(Looper.getMainLooper())
    private val interval = 20000L // 20s — Claude CLI takes ~15s per call
    private var running = false
    @Volatile private var busy = false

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
        val json = buildSensorJson()
        busy = true
        android.util.Log.d("ClaudeInference", "Requesting inference, payload ${json.length} bytes")
        executor.execute {
            try {
                val url = URL("http://127.0.0.1:8080/analyze")
                val conn = url.openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.setRequestProperty("Content-Type", "application/json")
                conn.connectTimeout = 10000
                conn.readTimeout = 45000
                conn.doOutput = true
                conn.outputStream.use { it.write(json.toByteArray()) }

                val code = conn.responseCode
                android.util.Log.d("ClaudeInference", "Response code: $code")
                val response = conn.inputStream.bufferedReader().readText()
                val inference = JSONObject(response).optString("inference", "No response")
                android.util.Log.d("ClaudeInference", "Inference: ${inference.take(80)}")
                mainHandler.post { onResult(inference) }
            } catch (e: Exception) {
                android.util.Log.e("ClaudeInference", "Error: ${e.javaClass.simpleName}: ${e.message}")
                mainHandler.post { onResult("Connecting... (${e.javaClass.simpleName})") }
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
