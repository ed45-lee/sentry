package com.samsung.sentry

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Bundle
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.sqrt

/**
 * Calibration activity — user types each letter a-z while we record
 * the accelerometer signature. Builds a per-key fingerprint that maps
 * screen tap position to accelerometer response.
 *
 * This is exactly what an attacker would do to train a keystroke model.
 */
class CalibrationActivity : AppCompatActivity(), SensorEventListener {

    private lateinit var sm: SensorManager
    private lateinit var promptText: TextView
    private lateinit var statusText: TextView
    private lateinit var inputField: EditText

    private val letters = ('a'..'z').toList()
    private var currentIndex = 0

    // Accel recording for current key
    private var prevAccel = FloatArray(3)
    private var recording = false
    private val currentKeyData = mutableListOf<FloatArray>() // [jerk, ax, ay, az] per sample
    private var tapDetected = false

    // All calibration results
    private val calibrationData = JSONObject()
    private val allKeySamples = JSONArray()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_calibration)

        sm = getSystemService(SENSOR_SERVICE) as SensorManager
        promptText = findViewById(R.id.prompt_letter)
        statusText = findViewById(R.id.calibration_status)
        inputField = findViewById(R.id.calibration_input)

        sm.registerListener(
            this,
            sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER),
            SensorManager.SENSOR_DELAY_FASTEST
        )

        inputField.requestFocus()
        showKeyboard()
        showNextLetter()

        inputField.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) {
                val typed = s?.toString() ?: return
                if (typed.isNotEmpty()) {
                    val char = typed.last()
                    recordKey(char)
                    inputField.setText("")
                }
            }
        })
    }

    private fun showNextLetter() {
        if (currentIndex < letters.size) {
            val letter = letters[currentIndex]
            promptText.text = letter.uppercase()
            statusText.text = "Type '${letter}' — ${currentIndex + 1} / ${letters.size}"
            recording = true
            currentKeyData.clear()
            tapDetected = false
        } else {
            finishCalibration()
        }
    }

    private fun recordKey(typed: Char) {
        recording = false
        val expected = letters[currentIndex]

        // Save the accel data captured around this keypress
        val entry = JSONObject().apply {
            put("key", expected.toString())
            put("typed", typed.toString())
            put("correct", typed == expected)
            put("samples", currentKeyData.size)
            if (currentKeyData.isNotEmpty()) {
                // Find the peak jerk sample (the actual tap moment)
                val peakSample = currentKeyData.maxByOrNull { it[0] }
                put("peak_jerk", peakSample?.get(0) ?: 0f)
                put("peak_ax", peakSample?.get(1) ?: 0f)
                put("peak_ay", peakSample?.get(2) ?: 0f)
                put("peak_az", peakSample?.get(3) ?: 0f)

                // Store all jerk values around the tap
                val jerks = JSONArray()
                currentKeyData.forEach { jerks.put("%.4f".format(it[0])) }
                put("jerk_trace", jerks)

                // Store accel x values (key position indicator)
                val axVals = JSONArray()
                currentKeyData.forEach { axVals.put("%.4f".format(it[1])) }
                put("accel_x_trace", axVals)
            }
        }
        allKeySamples.put(entry)

        currentIndex++
        showNextLetter()
    }

    private fun finishCalibration() {
        recording = false
        sm.unregisterListener(this)

        // Compute summary statistics
        val jerkValues = mutableListOf<Float>()
        for (i in 0 until allKeySamples.length()) {
            val entry = allKeySamples.getJSONObject(i)
            jerkValues.add(entry.optDouble("peak_jerk", 0.0).toFloat())
        }
        jerkValues.sort()

        calibrationData.put("device", "Samsung Galaxy S25 Ultra")
        calibrationData.put("sensor", "LSM6DSV Accelerometer")
        calibrationData.put("timestamp", System.currentTimeMillis())
        calibrationData.put("keys", allKeySamples)
        calibrationData.put("summary", JSONObject().apply {
            put("total_keys", allKeySamples.length())
            put("min_jerk", jerkValues.firstOrNull() ?: 0f)
            put("max_jerk", jerkValues.lastOrNull() ?: 0f)
            put("median_jerk", jerkValues.getOrNull(jerkValues.size / 2) ?: 0f)
            put("recommended_threshold", jerkValues.getOrNull(jerkValues.size / 4) ?: 0.3f)
        })

        // Save to file
        val file = File(getExternalFilesDir(null), "keystroke_calibration.json")
        file.writeText(calibrationData.toString(2))

        promptText.text = "Done!"
        statusText.text = "Saved to ${file.absolutePath}\n" +
            "Keys: ${allKeySamples.length()}\n" +
            "Jerk range: ${"%.3f".format(jerkValues.firstOrNull())} — ${"%.3f".format(jerkValues.lastOrNull())}\n" +
            "Recommended threshold: ${"%.3f".format(jerkValues.getOrNull(jerkValues.size / 4))}"

        // Also save to internal storage for the app to read
        val internal = File(filesDir, "keystroke_calibration.json")
        internal.writeText(calibrationData.toString(2))
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (!recording || event.sensor.type != Sensor.TYPE_ACCELEROMETER) return

        val jx = event.values[0] - prevAccel[0]
        val jy = event.values[1] - prevAccel[1]
        val jz = event.values[2] - prevAccel[2]
        val jerkMag = sqrt(jx * jx + jy * jy + jz * jz)

        prevAccel = event.values.clone()

        // Keep a window of samples around the keypress
        currentKeyData.add(floatArrayOf(jerkMag, event.values[0], event.values[1], event.values[2]))
        // Keep last 100 samples only
        if (currentKeyData.size > 100) currentKeyData.removeAt(0)
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun showKeyboard() {
        inputField.postDelayed({
            val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
            imm.showSoftInput(inputField, InputMethodManager.SHOW_IMPLICIT)
        }, 300)
    }

    override fun onDestroy() {
        super.onDestroy()
        sm.unregisterListener(this)
    }
}
