package com.samsung.sentry

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var collector: SensorCollector
    private val analyzer = SideChannelAnalyzer()
    private val handler = Handler(Looper.getMainLooper())
    private val updateInterval = 300L
    private val executor = Executors.newSingleThreadExecutor()

    private data class CardViews(
        val label: TextView,
        val sensor: TextView,
        val value: TextView,
        val detail: TextView
    )

    private lateinit var cardPosition: CardViews
    private lateinit var cardActivity: CardViews
    private lateinit var cardEnvironment: CardViews
    private lateinit var cardMagnetic: CardViews
    private lateinit var cardFloor: CardViews
    private lateinit var cardPhysio: CardViews
    private lateinit var cardKeystrokes: CardViews
    private lateinit var cardBehavior: CardViews
    private lateinit var rawSensors: TextView

    private lateinit var claudeClient: ClaudeInferenceClient
    private lateinit var claudeInferenceText: TextView
    private lateinit var claudeStatus: TextView

    // Sticky keystroke result — survives updateUI calls
    private var keystrokeResult: String? = null
    private var keystrokeTapCount = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        collector = SensorCollector(this)

        cardPosition = bindCard(R.id.card_position, "PHONE POSITION", "gravity + proximity")
        cardActivity = bindCard(R.id.card_activity, "USER ACTIVITY", "accelerometer 480Hz")
        cardEnvironment = bindCard(R.id.card_environment, "ENVIRONMENT", "light + barometer")
        cardMagnetic = bindCard(R.id.card_magnetic, "MAGNETIC PLACE ID", "magnetometer fingerprint")
        cardFloor = bindCard(R.id.card_floor, "VERTICAL MOVEMENT", "barometer")
        cardPhysio = bindCard(R.id.card_physio, "STRESS / HEALTH", "gyroscope micro-tremor")
        cardKeystrokes = bindCard(R.id.card_keystrokes, "KEYSTROKE CAPTURE", "background accelerometer")
        cardBehavior = bindCard(R.id.card_behavior, "BEHAVIORAL PROFILE", "all sensors combined")
        rawSensors = findViewById(R.id.raw_sensors)

        claudeInferenceText = findViewById(R.id.claude_inference_text)
        claudeStatus = findViewById(R.id.claude_status)

        collector.start()

        claudeClient = ClaudeInferenceClient(this, collector) { inference ->
            claudeInferenceText.text = inference
            claudeStatus.text = "Updated: ${java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())}"
        }

        val intentKey = intent.getStringExtra("api_key")
        if (intentKey != null) claudeClient.apiKey = intentKey

        claudeClient.start()
        startUpdates()

        findViewById<android.widget.Button>(R.id.btn_calibrate).setOnClickListener {
            startActivity(Intent(this, CalibrationActivity::class.java))
        }
    }

    override fun onPause() {
        super.onPause()
        // Start background keystroke capture
        try {
            startForegroundService(Intent(this, SensorService::class.java))
            android.util.Log.d("Sentry", "Background capture started")
        } catch (e: Exception) {
            android.util.Log.e("Sentry", "Failed to start service: ${e.message}")
        }
    }

    override fun onResume() {
        super.onResume()

        // Check if background capture has taps
        val capture = SensorService.keystrokeCapture
        if (capture != null && capture.isCapturing) {
            val taps = capture.stopCapture()
            try { stopService(Intent(this, SensorService::class.java)) } catch (_: Exception) {}

            android.util.Log.d("Sentry", "Resumed: ${taps.size} taps | ${capture.calibrationDump()}")

            if (taps.isNotEmpty()) {
                keystrokeTapCount = taps.size
                keystrokeResult = "Analyzing with Opus..."
                val payload = capture.buildAnalysisPayload()
                // Save raw payload to file for calibration analysis
                try {
                    val f = java.io.File(getExternalFilesDir(null), "last_keystroke.json")
                    f.writeText(payload)
                    android.util.Log.d("Sentry", "Saved keystroke data to ${f.absolutePath}")
                } catch (_: Exception) {}
                analyzeKeystrokes(payload, taps.size)
            } else {
                keystrokeResult = null
            }
        }
    }

    private fun analyzeKeystrokes(payload: String, tapCount: Int) {
        executor.execute {
            try {
                val result = tryHaikuDirect(payload)
                handler.post { keystrokeResult = result ?: "Decoding failed" }
            } catch (e: Exception) {
                handler.post { keystrokeResult = "Analysis failed: ${e.javaClass.simpleName}" }
            }
        }
    }

    /** Opus via CLI proxy at localhost:8081 */
    private fun tryOpusProxy(payload: String): String? {
        return try {
            val conn = URL("http://127.0.0.1:8081/decode").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.connectTimeout = 3000
            conn.readTimeout = 60000
            conn.doOutput = true
            conn.outputStream.use { it.write(payload.toByteArray()) }
            if (conn.responseCode == 200) {
                val resp = conn.inputStream.bufferedReader().readText()
                JSONObject(resp).optString("decoded", null)
            } else null
        } catch (e: Exception) { null }
    }

    /** Haiku via direct API (fallback) */
    private fun tryHaikuDirect(payload: String): String? {
        val apiKey = claudeClient.apiKey
        if (apiKey.isBlank()) return "Set API key or run keystroke-proxy.mjs"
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
            put("max_tokens", 50)
            put("temperature", 0)
            put("system", KEYSTROKE_PROMPT)
            put("messages", JSONArray().put(JSONObject().apply {
                put("role", "user")
                put("content", payload)
            }))
        }
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
        val resp = (if (conn.responseCode == 200) conn.inputStream else conn.errorStream)
            ?.bufferedReader()?.readText() ?: return null
        val json = JSONObject(resp)
        return if (json.has("error")) null
        else json.getJSONArray("content").getJSONObject(0).getString("text")
    }

    private fun bindCard(id: Int, label: String, sensor: String): CardViews {
        val view = findViewById<View>(id)
        val cv = CardViews(
            label = view.findViewById(R.id.card_label),
            sensor = view.findViewById(R.id.card_sensor),
            value = view.findViewById(R.id.card_value),
            detail = view.findViewById(R.id.card_detail)
        )
        cv.label.text = label
        cv.sensor.text = sensor
        return cv
    }

    private fun startUpdates() {
        handler.post(object : Runnable {
            override fun run() {
                updateUI()
                handler.postDelayed(this, updateInterval)
            }
        })
    }

    private fun updateUI() {
        val position = analyzer.inferPosition(collector.gravity, collector.proximity)
        val activity = analyzer.inferActivity(collector.accelHistory)
        val environment = analyzer.inferEnvironment(collector.light, collector.pressure)
        val magnetic = analyzer.inferMagneticPlace(collector.mag)
        val floor = analyzer.inferFloor(collector.pressureHistory, collector.baselinePressure)
        val behavior = analyzer.inferBehavior(position, activity, environment,
            SideChannelAnalyzer.KeystrokeInfo(0, ""))

        updateCard(cardPosition, position.position, position.detail)
        updateCard(cardActivity, activity.activity,
            "${activity.detail}\nConfidence: ${activity.confidence}")
        updateCard(cardEnvironment, environment.type, environment.detail)
        updateCard(cardMagnetic, magnetic.place, magnetic.detail)
        updateCard(cardFloor, floor.floor, floor.detail)

        val physio = analyzer.inferPhysioState(collector.gyroHistory)
        updateCard(cardPhysio, physio.state, physio.detail)

        updateCard(cardBehavior, behavior.summary, behavior.detail)

        // Keystroke card — show analysis result if available, otherwise prompt
        val bgTaps = SensorService.keystrokeCapture?.tapCount ?: 0
        if (keystrokeResult != null) {
            updateCard(cardKeystrokes, "$keystrokeTapCount taps captured", keystrokeResult!!)
            cardKeystrokes.value.setTextColor(0xFFD32F2F.toInt())
        } else if (SensorService.keystrokeCapture?.isCapturing == true) {
            updateCard(cardKeystrokes, "Recording... ($bgTaps taps)",
                "Accelerometer active in background.\nType something, then come back.")
            cardKeystrokes.value.setTextColor(0xFFD32F2F.toInt())
        } else {
            updateCard(cardKeystrokes, "Waiting...",
                "Leave the app and type something.\nCome back to see what was captured.")
            cardKeystrokes.value.setTextColor(0xFF1B5E20.toInt())
        }

        rawSensors.text = buildString {
            append("Accel: [${f(collector.accel[0])}, ${f(collector.accel[1])}, ${f(collector.accel[2])}] m/s²\n")
            append("Gyro:  [${f(collector.gyro[0])}, ${f(collector.gyro[1])}, ${f(collector.gyro[2])}] rad/s\n")
            append("Mag:   [${collector.mag[0].toInt()}, ${collector.mag[1].toInt()}, ${collector.mag[2].toInt()}] µT\n")
            append("Baro:  ${collector.pressure.toInt()} hPa  |  Light: ${collector.light.toInt()} lux\n")
            append("Prox:  ${collector.proximity} cm  |  BG taps: $bgTaps")
        }
    }

    private fun updateCard(card: CardViews, value: String, detail: String) {
        card.value.text = value
        card.detail.text = detail
    }

    private fun f(v: Float) = "%.2f".format(v)

    override fun onDestroy() {
        super.onDestroy()
        collector.stop()
        claudeClient.stop()
        try { stopService(Intent(this, SensorService::class.java)) } catch (_: Exception) {}
        handler.removeCallbacksAndMessages(null)
    }

    companion object {
        private const val KEYSTROKE_PROMPT = """You analyze keystroke timing captured from a phone accelerometer. You cannot decode individual keys, but you CAN determine: tap count, typing speed, number of words (from pause patterns), and whether it's a PIN, search, message, or password.

From intervals_ms: gaps >800ms = between words, gaps <200ms = fast typing within a word.

Reply with exactly ONE short sentence describing what was typed. Examples:
"5-word casual message typed at 40 WPM, likely a text reply"
"6-digit PIN entered with consistent rhythm"
"3-word search query typed quickly"
"Short password with mixed fast and slow sections"

ONE sentence. No reasoning."""
    }
}
