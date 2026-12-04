package io.github.ggangye111.minirisu

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.content.ContextCompat

/**
 * Keeps MINIRisu's network/DNS alive while a chat reply is streaming or assets are syncing,
 * even when Jeongmin briefly switches to the home screen or another app.
 * Uses a silent (IMPORTANCE_LOW) notification with a moving progress bar, rewritten by
 * src/ts/android/keepAlive.ts as the reply arrives, and stops itself immediately when work ends.
 * A reply that finishes while the app is in the background gets its own audible notification on a
 * separate channel (postReplyNotification), because the ongoing one disappears with the service.
 */
class KeepAliveService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            running = false
            releaseWakeLock()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val title = intent?.getStringExtra(EXTRA_TITLE)?.ifBlank { DEFAULT_TITLE } ?: DEFAULT_TITLE
        val label = intent?.getStringExtra(EXTRA_LABEL)?.ifBlank { DEFAULT_LABEL } ?: DEFAULT_LABEL
        ensureChannel(this)
        val notification = buildNotification(this, title, label)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        running = true
        acquireWakeLock()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running = false
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MINIRisu:KeepAlive").apply {
                setReferenceCounted(false)
                // Safety cap so a lock can never stay held indefinitely if the process is killed abruptly.
                acquire(30L * 60L * 1000L)
            }
        } catch (_: Exception) {
            // Best effort; foreground service alone already keeps network/DNS active on modern Android.
        }
    }

    private fun releaseWakeLock() {
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {}
        wakeLock = null
    }

    companion object {
        private const val CHANNEL_ID = "minirisu_keep_alive"
        private const val REPLY_CHANNEL_ID = "minirisu_reply_done"
        private const val NOTIFICATION_ID = 4102
        /** Reply notifications use ids from here up, one per chat room. */
        private const val REPLY_NOTIFICATION_BASE = 5000
        private const val REPLY_NOTIFICATION_SPAN = 4096
        private const val ACTION_START = "io.github.ggangye111.minirisu.KEEP_ALIVE_START"
        private const val ACTION_STOP = "io.github.ggangye111.minirisu.KEEP_ALIVE_STOP"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_LABEL = "label"
        const val DEFAULT_TITLE = "MINIRisu"
        const val DEFAULT_LABEL = "응답 받아오는 중…"

        @Volatile private var running = false
        private val postedReplyIds = java.util.concurrent.ConcurrentHashMap.newKeySet<Int>()

        fun start(context: Context, title: String, label: String) {
            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_LABEL, label)
            }
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (_: Exception) {
                // Android 12+ may reject starting a foreground service if already fully backgrounded.
            }
        }

        /** Rewrite the ongoing notification in place (no service restart). */
        fun update(context: Context, title: String, label: String) {
            if (!running) {
                start(context, title, label)
                return
            }
            try {
                ensureChannel(context)
                manager(context).notify(NOTIFICATION_ID, buildNotification(context, title, label))
            } catch (_: Exception) {}
        }

        fun stop(context: Context) {
            val intent = Intent(context, KeepAliveService::class.java).apply {
                action = ACTION_STOP
            }
            try {
                context.stopService(intent)
            } catch (_: Exception) {}
        }

        /** "답장 도착" notification for one chat room (`key`), replacing that room's previous one. */
        fun postReplyNotification(context: Context, key: String, title: String, text: String) {
            try {
                ensureReplyChannel(context)
                val id = REPLY_NOTIFICATION_BASE + Math.floorMod(key.hashCode(), REPLY_NOTIFICATION_SPAN)
                val notification = builder(context, REPLY_CHANNEL_ID)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setAutoCancel(true)
                    .setContentIntent(openAppIntent(context))
                    .build()
                manager(context).notify(id, notification)
                postedReplyIds.add(id)
            } catch (_: Exception) {}
        }

        fun clearReplyNotifications(context: Context) {
            if (postedReplyIds.isEmpty()) return
            try {
                val m = manager(context)
                for (id in postedReplyIds) m.cancel(id)
            } catch (_: Exception) {}
            postedReplyIds.clear()
        }

        private fun manager(context: Context) =
            context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = manager(context)
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "응답 · 동기화 유지",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "채팅 응답이나 에셋을 받아오는 동안 백그라운드 연결을 유지해요"
                setShowBadge(false)
                enableLights(false)
                enableVibration(false)
                setSound(null, null)
            }
            manager.createNotificationChannel(channel)
        }

        private fun ensureReplyChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = manager(context)
            if (manager.getNotificationChannel(REPLY_CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                REPLY_CHANNEL_ID,
                "답장 도착",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "앱을 닫아 둔 사이에 봇 답장이 끝나면 알려 줘요"
            }
            manager.createNotificationChannel(channel)
        }

        private fun openAppIntent(context: Context): PendingIntent {
            val openIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
            return PendingIntent.getActivity(context, 0, openIntent, pendingFlags)
        }

        private fun builder(context: Context, channel: String): Notification.Builder =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, channel)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context)
            }

        private fun buildNotification(context: Context, title: String, label: String): Notification {
            // The reply's final length is unknown until it ends, so the bar moves (indeterminate)
            // and the text carries the real numbers: characters received and time waited.
            return builder(context, CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(label)
                .setStyle(Notification.BigTextStyle().bigText(label))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(0, 0, true)
                .setContentIntent(openAppIntent(context))
                .build()
        }
    }
}
