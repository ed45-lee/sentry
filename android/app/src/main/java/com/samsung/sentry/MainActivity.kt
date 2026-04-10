package com.samsung.sentry

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import kotlin.math.sqrt

class MainActivity : AppCompatActivity() {

    private lateinit var collector: SensorCollector
    private val analyzer = SideChannelAnalyzer()
    private val handler = Handler(Looper.getMainLooper())
    private val updateInterval = 300L // ms

    // Card views
    private data class CardViews(
        val label: TextView,
        val sensor: TextView,
        val value: TextView,
        val detail: TextView
    )

    private lateinit var cardPosition: CardViews
    private lateinit var cardActivity: CardViews
    private lateinit var cardEnvironment: CardViews
    private lateinit var cardLocation: CardViews
    private lateinit var cardFloor: CardViews
    private lateinit var cardKeystrokes: CardViews
    private lateinit var cardBehavior: CardViews
    private lateinit var rawSensors: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        collector = SensorCollector(this)

        // Bind card views
        cardPosition = bindCard(R.id.card_position, "PHONE POSITION", "gravity + proximity")
        cardActivity = bindCard(R.id.card_activity, "USER ACTIVITY", "accelerometer 480Hz")
        cardEnvironment = bindCard(R.id.card_environment, "ENVIRONMENT", "light + barometer")
        cardLocation = bindCard(R.id.card_location, "LOCATION FINGERPRINT", "magnetometer")
        cardFloor = bindCard(R.id.card_floor, "FLOOR LEVEL", "barometer")
        cardKeystrokes = bindCard(R.id.card_keystrokes, "KEYSTROKE DETECTION", "accelerometer jerk")
        cardBehavior = bindCard(R.id.card_behavior, "BEHAVIORAL PROFILE", "all sensors combined")
        rawSensors = findViewById(R.id.raw_sensors)

        collector.start()
        startUpdates()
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
        // Run all inferences
        val position = analyzer.inferPosition(collector.gravity, collector.proximity)
        val activity = analyzer.inferActivity(collector.accelHistory)
        val environment = analyzer.inferEnvironment(collector.light, collector.pressure)
        val location = analyzer.inferLocation(collector.mag)
        val floor = analyzer.inferFloor(collector.pressureHistory)
        val keystrokes = analyzer.detectKeystrokes(collector.accelHistory, collector.accelTimestamps)
        val behavior = analyzer.inferBehavior(position, activity, environment, keystrokes)

        // Update cards
        updateCard(cardPosition, position.position, position.detail)
        updateCard(cardActivity, activity.activity,
            "${activity.detail}\nConfidence: ${activity.confidence}")
        updateCard(cardEnvironment, environment.type, environment.detail)
        updateCard(cardLocation, location.signature, location.detail)
        updateCard(cardFloor, floor.floor, floor.detail)

        // Keystroke card — red highlight when typing detected
        updateCard(cardKeystrokes,
            if (keystrokes.count > 0) "${keystrokes.count} taps detected" else "No typing",
            keystrokes.detail)
        if (keystrokes.count > 0) {
            cardKeystrokes.value.setTextColor(0xFFFF1744.toInt())
        } else {
            cardKeystrokes.value.setTextColor(0xFF00FF88.toInt())
        }

        updateCard(cardBehavior, behavior.summary, behavior.detail)

        // Raw sensor feed
        val ax = collector.accel[0]; val ay = collector.accel[1]; val az = collector.accel[2]
        val gx = collector.gyro[0]; val gy = collector.gyro[1]; val gz = collector.gyro[2]
        val mx = collector.mag[0]; val my = collector.mag[1]; val mz = collector.mag[2]

        rawSensors.text = buildString {
            append("Accel: [${f(ax)}, ${f(ay)}, ${f(az)}] m/s²\n")
            append("Gyro:  [${f(gx)}, ${f(gy)}, ${f(gz)}] rad/s\n")
            append("Mag:   [${mx.toInt()}, ${my.toInt()}, ${mz.toInt()}] µT\n")
            append("Baro:  ${collector.pressure.toInt()} hPa  |  Light: ${collector.light.toInt()} lux\n")
            append("Prox:  ${collector.proximity} cm\n")
            append("Sensors active: ${collector.sensorCount}  |  Permissions: NONE")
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
        handler.removeCallbacksAndMessages(null)
    }
}
