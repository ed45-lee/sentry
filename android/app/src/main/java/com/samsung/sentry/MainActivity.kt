package com.samsung.sentry

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {

    private lateinit var collector: SensorCollector
    private val analyzer = SideChannelAnalyzer()
    private val handler = Handler(Looper.getMainLooper())
    private val updateInterval = 300L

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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        collector = SensorCollector(this)

        cardPosition = bindCard(R.id.card_position, "PHONE POSITION", "gravity + proximity")
        cardActivity = bindCard(R.id.card_activity, "USER ACTIVITY", "accelerometer 480Hz")
        cardEnvironment = bindCard(R.id.card_environment, "ENVIRONMENT", "light + barometer")
        cardMagnetic = bindCard(R.id.card_magnetic, "MAGNETIC PLACE ID", "magnetometer fingerprint")
        cardFloor = bindCard(R.id.card_floor, "VERTICAL MOVEMENT", "barometer")
        cardKeystrokes = bindCard(R.id.card_keystrokes, "KEYSTROKE DETECTION", "accelerometer jerk")
        cardBehavior = bindCard(R.id.card_behavior, "BEHAVIORAL PROFILE", "all sensors combined")
        rawSensors = findViewById(R.id.raw_sensors)

        claudeInferenceText = findViewById(R.id.claude_inference_text)
        claudeStatus = findViewById(R.id.claude_status)

        collector.start()

        // Check for API key passed via intent extra (for ADB launch)
        val intentKey = intent.getStringExtra("api_key")

        claudeClient = ClaudeInferenceClient(this, collector) { inference ->
            claudeInferenceText.text = inference
            claudeStatus.text = "Updated: ${java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())} | Direct API call"
        }

        if (intentKey != null) {
            claudeClient.apiKey = intentKey
            claudeInferenceText.text = "API key set. Starting inference..."
        }

        if (claudeClient.apiKey.isBlank()) {
            showApiKeyDialog()
        }

        claudeClient.start()
        startUpdates()
    }

    private fun showApiKeyDialog() {
        val input = EditText(this).apply {
            hint = "sk-ant-api03-..."
            setPadding(48, 32, 48, 32)
            textSize = 14f
        }

        AlertDialog.Builder(this)
            .setTitle("Anthropic API Key")
            .setMessage("Enter your API key for Claude inference.\nThe key is stored locally on this device only.\n\nOr launch via ADB:\nam start -n com.samsung.sentry/.MainActivity --es api_key YOUR_KEY")
            .setView(input)
            .setPositiveButton("Save") { _, _ ->
                val key = input.text.toString().trim()
                if (key.isNotBlank()) {
                    claudeClient.apiKey = key
                    claudeInferenceText.text = "API key saved. Starting inference..."
                }
            }
            .setNegativeButton("Skip") { d, _ ->
                d.dismiss()
                claudeInferenceText.text = "No API key — inference disabled.\nLocal analysis still running below."
            }
            .setCancelable(false)
            .show()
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
        val keystrokes = analyzer.detectKeystrokes(collector.accelHistory, collector.accelTimestamps)
        val behavior = analyzer.inferBehavior(position, activity, environment, keystrokes)

        updateCard(cardPosition, position.position, position.detail)
        updateCard(cardActivity, activity.activity,
            "${activity.detail}\nConfidence: ${activity.confidence}")
        updateCard(cardEnvironment, environment.type, environment.detail)
        updateCard(cardMagnetic, magnetic.place, magnetic.detail)
        updateCard(cardFloor, floor.floor, floor.detail)

        updateCard(cardKeystrokes,
            if (keystrokes.count > 0) "${keystrokes.count} taps detected" else "No typing",
            keystrokes.detail)
        if (keystrokes.count > 0) {
            cardKeystrokes.value.setTextColor(0xFFD32F2F.toInt())
        } else {
            cardKeystrokes.value.setTextColor(0xFF1B5E20.toInt())
        }

        updateCard(cardBehavior, behavior.summary, behavior.detail)

        rawSensors.text = buildString {
            append("Accel: [${f(collector.accel[0])}, ${f(collector.accel[1])}, ${f(collector.accel[2])}] m/s²\n")
            append("Gyro:  [${f(collector.gyro[0])}, ${f(collector.gyro[1])}, ${f(collector.gyro[2])}] rad/s\n")
            append("Mag:   [${collector.mag[0].toInt()}, ${collector.mag[1].toInt()}, ${collector.mag[2].toInt()}] µT\n")
            append("Baro:  ${collector.pressure.toInt()} hPa  |  Light: ${collector.light.toInt()} lux\n")
            append("Prox:  ${collector.proximity} cm\n")
            append("Sensors: ${collector.sensorCount}  |  Permissions: NONE (auto-granted only)")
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
        handler.removeCallbacksAndMessages(null)
    }
}
