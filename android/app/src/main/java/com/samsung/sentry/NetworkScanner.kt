package com.samsung.sentry

import android.bluetooth.BluetoothManager
import android.content.Context
import android.net.wifi.WifiManager

/**
 * Scans WiFi and Bluetooth — these require user-granted permissions
 * (ACCESS_FINE_LOCATION, BLUETOOTH_SCAN, BLUETOOTH_CONNECT).
 *
 * Shows what an AI agent with "reasonable" permissions can learn.
 */
class NetworkScanner(private val context: Context) {

    data class WifiInfo(
        val connectedSSID: String?,
        val nearbyNetworks: List<Pair<String, Int>>, // SSID, RSSI
    )

    data class BtInfo(
        val pairedDevices: List<String>,
    )

    fun scanWifi(): WifiInfo {
        return try {
            val wm = context.getSystemService(Context.WIFI_SERVICE) as WifiManager

            val connected = try {
                val info = wm.connectionInfo
                @Suppress("DEPRECATION")
                val ssid = info?.ssid?.replace("\"", "")
                if (ssid != null && ssid != "<unknown ssid>") ssid else null
            } catch (_: SecurityException) { null }

            val nearby = try {
                @Suppress("DEPRECATION")
                wm.scanResults
                    ?.filter { it.SSID.isNotBlank() }
                    ?.sortedByDescending { it.level }
                    ?.distinctBy { it.SSID }
                    ?.take(8)
                    ?.map { it.SSID to it.level }
                    ?: emptyList()
            } catch (_: SecurityException) { emptyList() }

            WifiInfo(connected, nearby)
        } catch (_: Exception) {
            WifiInfo(null, emptyList())
        }
    }

    fun scanBluetooth(): BtInfo {
        return try {
            val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
            val adapter = bm.adapter ?: return BtInfo(emptyList())

            val paired = try {
                @Suppress("MissingPermission")
                adapter.bondedDevices?.mapNotNull { it.name }?.take(8) ?: emptyList()
            } catch (_: SecurityException) { emptyList() }

            BtInfo(paired)
        } catch (_: Exception) {
            BtInfo(emptyList())
        }
    }
}
