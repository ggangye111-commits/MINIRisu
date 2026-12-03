package io.github.ggangye111.minirisu

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Environment
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File

class MainActivity : TauriActivity() {
    // Wry's default back handling goes back in the WebView history and closes the
    // app when there is none. Risu is a single page app, so that either does nothing
    // useful or closes the app by accident. The app decides what back means instead.
    override val handleBackNavigation: Boolean = false

    private lateinit var webView: WebView

    override fun onWebViewCreate(webView: WebView) {
        this.webView = webView

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // src/ts/gui/androidBack.ts installs window.__minirisuBack once the app has started.
                // Before that (still loading) there is nothing to close, so back leaves the app as usual.
                webView.evaluateJavascript(
                    "(function(){if(window.__minirisuBack){window.__minirisuBack();return true}return false})()"
                ) { handled ->
                    if (handled != "true") {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        webView.addJavascriptInterface(Updater(), "MINIRisuUpdater")
    }

    /** Sends an update event to src/ts/update/androidUpdate.ts. */
    private fun sendUpdateEvent(type: String) {
        runOnUiThread {
            webView.evaluateJavascript(
                "window.__minirisuUpdateEvent && window.__minirisuUpdateEvent(${org.json.JSONObject.quote(type)})",
                null
            )
        }
    }

    /**
     * App update bridge, called from JS as window.MINIRisuUpdater.
     * Only files from this app's own GitHub releases may be downloaded and installed.
     */
    inner class Updater {
        /** owner/repo whose releases hold the app updates (set in app/build.gradle.kts). */
        @JavascriptInterface
        fun getUpdateRepo(): String = BuildConfig.UPDATE_REPO

        /**
         * Downloads the APK with Android's download manager (progress shows in the notification
         * shade, nothing is held in WebView memory) and opens the installer when it finishes.
         * @return "started", or "rejected" when the URL is not one of this app's release files.
         */
        @JavascriptInterface
        fun downloadAndInstall(url: String, fileName: String): String {
            val allowedPrefix = "https://github.com/${BuildConfig.UPDATE_REPO}/releases/download/"
            val safeName = File(fileName).name
            if (!url.startsWith(allowedPrefix) || !safeName.endsWith(".apk")) {
                return "rejected"
            }

            val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return "rejected"
            val target = File(dir, safeName)
            if (target.exists()) {
                target.delete()
            }

            val manager = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val request = DownloadManager.Request(Uri.parse(url))
                .setTitle(safeName)
                .setMimeType(APK_MIME)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationUri(Uri.fromFile(target))
            val downloadId = manager.enqueue(request)

            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    if (intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1) != downloadId) {
                        return
                    }
                    unregisterReceiver(this)
                    if (downloadSucceeded(manager, downloadId)) {
                        sendUpdateEvent("installing")
                        openInstaller(target)
                    } else {
                        sendUpdateEvent("failed")
                    }
                }
            }
            ContextCompat.registerReceiver(
                this@MainActivity,
                receiver,
                IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
                ContextCompat.RECEIVER_EXPORTED
            )
            return "started"
        }
    }

    private fun downloadSucceeded(manager: DownloadManager, id: Long): Boolean {
        manager.query(DownloadManager.Query().setFilterById(id)).use { cursor ->
            if (!cursor.moveToFirst()) {
                return false
            }
            val status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
            return status == DownloadManager.STATUS_SUCCESSFUL
        }
    }

    private fun openInstaller(apk: File) {
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apk)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, APK_MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(intent)
    }

    companion object {
        private const val APK_MIME = "application/vnd.android.package-archive"
    }
}
