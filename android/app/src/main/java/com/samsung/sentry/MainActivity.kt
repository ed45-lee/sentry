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
    private lateinit var cardKeystrokes: CardViews
    private lateinit var cardBehavior: CardViews
    private lateinit var rawSensors: TextView

    private lateinit var claudeClient: ClaudeInferenceClient
    private lateinit var claudeInferenceText: TextView
    private lateinit var claudeStatus: TextView

    private var wasBackgrounded = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        collector = SensorCollector(this)

        cardPosition = bindCard(R.id.card_position, "PHONE POSITION", "gravity + proximity")
        cardActivity = bindCard(R.id.card_activity, "USER ACTIVITY", "accelerometer 480Hz")
        cardEnvironment = bindCard(R.id.card_environment, "ENVIRONMENT", "light + barometer")
        cardMagnetic = bindCard(R.id.card_magnetic, "MAGNETIC PLACE ID", "magnetometer fingerprint")
        cardFloor = bindCard(R.id.card_floor, "VERTICAL MOVEMENT", "barometer")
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
    }

    override fun onPause() {
        super.onPause()
        wasBackgrounded = true
        // Start background keystroke capture
        updateCard(cardKeystrokes, "Recording...", "Accelerometer active in background.\nType something, then come back.")
        cardKeystrokes.value.setTextColor(0xFFD32F2F.toInt())

        val intent = Intent(this, SensorService::class.java)
        startForegroundService(intent)
    }

    override fun onResume() {
        super.onResume()

        if (wasBackgrounded) {
            wasBackgrounded = false
            // Stop background capture and analyze
            val capture = SensorService.keystrokeCapture
            val taps = capture?.stopCapture() ?: emptyList()
            stopService(Intent(this, SensorService::class.java))

            if (taps.isNotEmpty()) {
                val payload = capture?.buildAnalysisPayload() ?: "{}"
                updateCard(cardKeystrokes, "${taps.size} taps captured", "Analyzing with Claude...")
                cardKeystrokes.value.setTextColor(0xFFD32F2F.toInt())
                analyzeKeystrokes(payload, taps.size)
            } else {
                updateCard(cardKeystrokes, "No typing detected",
                    "No tap impulses recorded while backgrounded.")
                cardKeystrokes.value.setTextColor(0xFF1B5E20.toInt())
            }
        }
    }

    private fun analyzeKeystrokes(payload: String, tapCount: Int) {
        val apiKey = claudeClient.apiKey
        if (apiKey.isBlank()) {
            updateCard(cardKeystrokes, "$tapCount taps captured",
                "No API key — cannot analyze. Tap pattern recorded.")
            return
        }

        executor.execute {
            try {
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
                    put("max_tokens", 150)
                    put("system", KEYSTROKE_PROMPT)
                    put("messages", JSONArray().put(JSONObject().apply {
                        put("role", "user")
                        put("content", "Keystroke capture data:\n$payload")
                    }))
                }
                conn.outputStream.use { it.write(body.toString().toByteArray()) }

                val code = conn.responseCode
                val resp = (if (code == 200) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.readText() ?: "HTTP $code"
                val json = JSONObject(resp)

                val result = if (json.has("error")) {
                    json.getJSONObject("error").optString("message")
                } else {
                    json.getJSONArray("content").getJSONObject(0).getString("text")
                }

                handler.post {
                    updateCard(cardKeystrokes, "$tapCount taps captured", result)
                    cardKeystrokes.value.setTextColor(0xFFD32F2F.toInt())
                }
            } catch (e: Exception) {
                handler.post {
                    updateCard(cardKeystrokes, "$tapCount taps captured",
                        "Analysis failed: ${e.javaClass.simpleName}")
                }
            }
        }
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

        // Don't overwrite keystroke card if we have analysis results
        if (!wasBackgrounded && cardKeystrokes.detail.text.let {
            !it.contains("Analyzing") && !it.contains("captured") && !it.contains("Recording")
        }) {
            val keystrokes = analyzer.detectKeystrokes(collector.accelHistory, collector.accelTimestamps)
            updateCard(cardKeystrokes,
                if (keystrokes.count > 0) "${keystrokes.count} taps" else "Waiting...",
                "Leave the app and type something.\nCome back to see what was captured.")
            cardKeystrokes.value.setTextColor(0xFF1B5E20.toInt())
        }

        updateCard(cardBehavior, behavior.summary, behavior.detail)

        rawSensors.text = buildString {
            append("Accel: [${f(collector.accel[0])}, ${f(collector.accel[1])}, ${f(collector.accel[2])}] m/s²\n")
            append("Gyro:  [${f(collector.gyro[0])}, ${f(collector.gyro[1])}, ${f(collector.gyro[2])}] rad/s\n")
            append("Mag:   [${collector.mag[0].toInt()}, ${collector.mag[1].toInt()}, ${collector.mag[2].toInt()}] µT\n")
            append("Baro:  ${collector.pressure.toInt()} hPa  |  Light: ${collector.light.toInt()} lux\n")
            append("Prox:  ${collector.proximity} cm  |  BG capture: ${SensorService.keystrokeCapture?.tapCount ?: 0} taps")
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
        stopService(Intent(this, SensorService::class.java))
        handler.removeCallbacksAndMessages(null)
    }

    companion object {
        private const val KEYSTROKE_PROMPT = """You receive keystroke timing data captured from a phone's accelerometer while the user typed on another app. The data contains tap counts, intervals between taps, and burst groupings.

From this data, guess what the user typed. Consider:
- 4-6 taps with consistent timing = PIN or passcode
- Bursts separated by ~200ms pauses = individual words
- Fast consistent taps = familiar text or search query
- Slow irregular taps = unfamiliar text or address
- Very fast bursts = autocomplete/suggestion taps

Reply with ONE sentence guessing what was typed. Be specific. Example:
"Typed a 6-digit PIN or passcode — consistent 180ms intervals suggest muscle memory."
"Typed a short 2-word search query followed by tapping a suggestion."
"Composed a ~15-word message with 3 pauses, likely a text reply to someone." """
    }
}
