package com.samsung.sentry

import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper

/**
 * Scans WiFi and Bluetooth — requires user-granted permissions.
 * Shows what an AI agent with "reasonable" permissions can learn.
 */
class NetworkScanner(private val context: Context) {

    data class WifiInfo(
        val connectedSSID: String?,
        val nearbyNetworks: List<Pair<String, Int>>,
    )

    data class BtInfo(
        val pairedDevices: List<String>,
        val nearbyDevices: List<String>, // BLE scan results
    )

    // BLE scan results accumulator
    private val bleDevices = mutableSetOf<String>()
    private var bleScanning = false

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
            val adapter = bm.adapter ?: return BtInfo(emptyList(), emptyList())

            val paired = try {
                @Suppress("MissingPermission")
                adapter.bondedDevices?.mapNotNull { it.name }?.take(8) ?: emptyList()
            } catch (_: SecurityException) { emptyList() }

            // Start BLE scan if not already scanning
            if (!bleScanning) {
                startBleScan(bm)
            }

            BtInfo(paired, bleDevices.toList().take(10))
        } catch (_: Exception) {
            BtInfo(emptyList(), emptyList())
        }
    }

    @Suppress("MissingPermission")
    private fun startBleScan(bm: BluetoothManager) {
        try {
            val scanner = bm.adapter?.bluetoothLeScanner ?: return
            bleScanning = true
            bleDevices.clear()

            val callback = object : ScanCallback() {
                override fun onScanResult(callbackType: Int, result: ScanResult) {
                    val name = result.device?.name
                    if (name != null && name.isNotBlank()) {
                        bleDevices.add(name)
                    }
                }
            }

            scanner.startScan(callback)

            // Stop after 8 seconds
            Handler(Looper.getMainLooper()).postDelayed({
                try {
                    scanner.stopScan(callback)
                } catch (_: Exception) {}
                bleScanning = false
            }, 8000)
        } catch (_: SecurityException) {
            bleScanning = false
        }
    }
}
