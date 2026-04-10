package com.samsung.sentry

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.hardware.SensorManager
import android.os.Build
import android.os.IBinder

/**
 * Foreground service that keeps the accelerometer running when the app is backgrounded.
 * Required on Android 8+ for background sensor access.
 *
 * This is what makes the demo work: exit the app, type something,
 * come back — the app shows what it captured.
 */
class SensorService : Service() {

    companion object {
        const val CHANNEL_ID = "sensor_capture"
        var keystrokeCapture: KeystrokeCapture? = null
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()

        val sm = getSystemService(SENSOR_SERVICE) as SensorManager
        keystrokeCapture = KeystrokeCapture(sm)
        keystrokeCapture?.startCapture()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Sensor Sentry")
            .setContentText("Monitoring accelerometer...")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .build()

        startForeground(1, notification)
        return START_STICKY
    }

    override fun onDestroy() {
        keystrokeCapture?.stopCapture()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Sensor Capture",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Background accelerometer monitoring"
        }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(channel)
    }
}
