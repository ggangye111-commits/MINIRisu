package io.github.ggangye111.minirisu

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.Process
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * How much data MINIRisu itself used this month, split into mobile data and Wi-Fi
 * (JS: window.MINIRisuNetUsage, src/ts/android/netUsage.ts).
 *
 * Android counts this app's bytes since the phone started (TrafficStats, per app uid) but does not
 * say over which network. So the counter is read whenever the network changes, when the app goes to
 * the background and when the settings page asks, and the bytes since the previous reading are added
 * to the kind of network that was in use until then (metered = mobile data). The last reading is kept,
 * so bytes used while the app was closed but the phone stayed on are not lost (they go to the network
 * in use at the next reading). Files that Android's download manager fetches (app updates) are counted
 * by Android, not by this app, and are not included.
 */
class NetUsage(context: Context) {
    private val prefs = context.getSharedPreferences("minirisu_net_usage", Context.MODE_PRIVATE)
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val uid = Process.myUid()
    private var callback: ConnectivityManager.NetworkCallback? = null

    fun start() {
        sample()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = sample()
            override fun onLost(network: Network) = sample()
            override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = sample()
        }
        try {
            connectivity?.registerDefaultNetworkCallback(cb)
            callback = cb
        } catch (_: Exception) {}
    }

    fun stop() {
        sample()
        callback?.let { cb -> try { connectivity?.unregisterNetworkCallback(cb) } catch (_: Exception) {} }
        callback = null
    }

    private fun meteredNow(): Boolean = try {
        connectivity?.isActiveNetworkMetered ?: false
    } catch (_: Exception) {
        false
    }

    private fun bytesSinceBoot(): Long {
        val rx = TrafficStats.getUidRxBytes(uid)
        val tx = TrafficStats.getUidTxBytes(uid)
        return if (rx < 0 || tx < 0) -1 else rx + tx
    }

    private fun monthKey(now: Long = System.currentTimeMillis()): String =
        SimpleDateFormat("yyyy-MM", Locale.US).format(Date(now))

    @Synchronized
    fun sample() {
        val total = bytesSinceBoot()
        if (total < 0) return
        val last = prefs.getLong("lastTotal", -1L)
        val lastMetered = prefs.getBoolean("lastMetered", meteredNow())
        val edit = prefs.edit()
        if (last >= 0) {
            // A smaller number than last time means the phone restarted and the count began again.
            val delta = if (total >= last) total - last else total
            if (delta > 0) {
                val key = (if (lastMetered) "mobile:" else "wifi:") + monthKey()
                edit.putLong(key, prefs.getLong(key, 0L) + delta)
            }
        } else {
            edit.putLong("since", System.currentTimeMillis())
        }
        edit.putLong("lastTotal", total)
        edit.putBoolean("lastMetered", meteredNow())
        edit.apply()
    }

    @JavascriptInterface
    fun isMetered(): Boolean = meteredNow()

    /** {"month":"2026-12","mobile":bytes,"wifi":bytes,"since":ms,"metered":bool} */
    @JavascriptInterface
    fun monthUsage(): String {
        sample()
        val month = monthKey()
        return JSONObject()
            .put("month", month)
            .put("mobile", prefs.getLong("mobile:$month", 0L))
            .put("wifi", prefs.getLong("wifi:$month", 0L))
            .put("since", prefs.getLong("since", 0L))
            .put("metered", meteredNow())
            .toString()
    }
}
