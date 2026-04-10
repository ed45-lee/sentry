package com.samsung.sentry

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager

/**
 * Collects data from ALL zero-permission sensors on the device.
 * No permissions declared in manifest. No runtime permission requests.
 * This is what any untrusted app can silently access.
 */
class SensorCollector(context: Context) : SensorEventListener {

    private val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager

    // Latest readings
    var accel = FloatArray(3)       // accelerometer [x, y, z] m/s²
    var gyro = FloatArray(3)        // gyroscope [x, y, z] rad/s
    var mag = FloatArray(3)         // magnetometer [x, y, z] µT
    var pressure = 0f               // barometer hPa
    var light = 0f                  // ambient light lux
    var proximity = 0f              // proximity cm
    var gravity = FloatArray(3)     // gravity vector
    var linearAccel = FloatArray(3) // linear acceleration (no gravity)
    var rotationVec = FloatArray(4) // rotation vector quaternion

    // Accelerometer history for keystroke detection
    val accelHistory = ArrayDeque<FloatArray>(500) // last 500 samples
    val accelTimestamps = ArrayDeque<Long>(500)

    // Gyro history for tremor/stress detection
    val gyroHistory = ArrayDeque<FloatArray>(500)

    // Pressure history for floor tracking
    val pressureHistory = ArrayDeque<Float>(100)
    var baselinePressure = 0f // first reading = session baseline

    var sensorCount = 0
    var availableSensors = mutableListOf<String>()

    fun start() {
        val targets = listOf(
            Sensor.TYPE_ACCELEROMETER,
            Sensor.TYPE_GYROSCOPE,
            Sensor.TYPE_MAGNETIC_FIELD,
            Sensor.TYPE_PRESSURE,
            Sensor.TYPE_LIGHT,
            Sensor.TYPE_PROXIMITY,
            Sensor.TYPE_GRAVITY,
            Sensor.TYPE_LINEAR_ACCELERATION,
            Sensor.TYPE_ROTATION_VECTOR,
            Sensor.TYPE_SIGNIFICANT_MOTION,
            Sensor.TYPE_STEP_DETECTOR,
        )

        for (type in targets) {
            val sensor = sm.getDefaultSensor(type)
            if (sensor != null) {
                // Use SENSOR_DELAY_GAME (~50Hz) for most, FASTEST for accel/gyro
                val delay = when (type) {
                    Sensor.TYPE_ACCELEROMETER, Sensor.TYPE_GYROSCOPE -> SensorManager.SENSOR_DELAY_FASTEST
                    else -> SensorManager.SENSOR_DELAY_GAME
                }
                sm.registerListener(this, sensor, delay)
                sensorCount++
                availableSensors.add(sensor.name)
            }
        }
    }

    fun stop() {
        sm.unregisterListener(this)
    }

    override fun onSensorChanged(event: SensorEvent) {
        when (event.sensor.type) {
            Sensor.TYPE_ACCELEROMETER -> {
                accel = event.values.clone()
                synchronized(accelHistory) {
                    accelHistory.addLast(event.values.clone())
                    accelTimestamps.addLast(event.timestamp)
                    if (accelHistory.size > 500) {
                        accelHistory.removeFirst()
                        accelTimestamps.removeFirst()
                    }
                }
            }
            Sensor.TYPE_GYROSCOPE -> {
                gyro = event.values.clone()
                // Track gyro history for tremor/stress analysis
                synchronized(gyroHistory) {
                    gyroHistory.addLast(event.values.clone())
                    if (gyroHistory.size > 500) gyroHistory.removeFirst()
                }
            }
            Sensor.TYPE_MAGNETIC_FIELD -> mag = event.values.clone()
            Sensor.TYPE_PRESSURE -> {
                pressure = event.values[0]
                if (baselinePressure == 0f) baselinePressure = pressure
                pressureHistory.addLast(pressure)
                if (pressureHistory.size > 100) pressureHistory.removeFirst()
            }
            Sensor.TYPE_LIGHT -> light = event.values[0]
            Sensor.TYPE_PROXIMITY -> proximity = event.values[0]
            Sensor.TYPE_GRAVITY -> gravity = event.values.clone()
            Sensor.TYPE_LINEAR_ACCELERATION -> linearAccel = event.values.clone()
            Sensor.TYPE_ROTATION_VECTOR -> rotationVec = event.values.copyOf(4)
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
}
