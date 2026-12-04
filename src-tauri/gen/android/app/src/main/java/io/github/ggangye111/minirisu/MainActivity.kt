package io.github.ggangye111.minirisu

import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import java.io.File
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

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
        webView.addJavascriptInterface(Files(), "MINIRisuFiles")
        webView.addJavascriptInterface(SystemBars(), "MINIRisuSystemBars")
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

    /**
     * Saves files into the phone's public Download folder, called from JS as window.MINIRisuFiles
     * (src/ts/android/nativeFiles.ts). The WebView ignores <a download> and blob: URLs, so the
     * web side streams the bytes here in base64 pieces: begin -> append... -> finish (or abort).
     * Pieces go straight to the file, so a large ZIP never sits in memory as a whole.
     */
    inner class Files {
        private inner class Session(val stream: OutputStream, val uri: Uri?, val file: File?)

        private val sessions = ConcurrentHashMap<String, Session>()

        /** @return a session id, or "" when the file could not be created. */
        @JavascriptInterface
        fun begin(fileName: String, mimeType: String): String {
            val name = safeFileName(fileName)
            val mime = mimeType.ifBlank { "application/octet-stream" }
            val session = try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, name)
                        put(MediaStore.Downloads.MIME_TYPE, mime)
                        put(MediaStore.Downloads.IS_PENDING, 1)
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return ""
                    val stream = contentResolver.openOutputStream(uri)
                    if (stream == null) {
                        contentResolver.delete(uri, null, null)
                        return ""
                    }
                    Session(stream, uri, null)
                } else {
                    // Android 9 and older need a storage permission for the public folder,
                    // so the file goes to this app's own Download folder instead.
                    val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return ""
                    val file = uniqueFile(dir, name)
                    Session(file.outputStream(), null, file)
                }
            } catch (e: Exception) {
                return ""
            }
            val id = UUID.randomUUID().toString()
            sessions[id] = session
            return id
        }

        @JavascriptInterface
        fun append(id: String, base64: String): Boolean {
            val session = sessions[id] ?: return false
            return try {
                session.stream.write(Base64.decode(base64, Base64.DEFAULT))
                true
            } catch (e: Exception) {
                false
            }
        }

        /** @return the saved file's name ("" on failure). Shows a short notice either way. */
        @JavascriptInterface
        fun finish(id: String): String {
            val session = sessions.remove(id) ?: return ""
            return try {
                session.stream.close()
                val savedName = if (session.uri != null) {
                    contentResolver.update(session.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
                    queryDisplayName(session.uri)
                } else {
                    session.file?.name ?: ""
                }
                notify("다운로드 폴더에 저장했어요: $savedName")
                savedName
            } catch (e: Exception) {
                discard(session)
                notify("저장하지 못했어요")
                ""
            }
        }

        @JavascriptInterface
        fun abort(id: String) {
            sessions.remove(id)?.let { discard(it) }
            notify("저장하지 못했어요")
        }

        private fun discard(session: Session) {
            try { session.stream.close() } catch (_: Exception) {}
            if (session.uri != null) {
                try { contentResolver.delete(session.uri, null, null) } catch (_: Exception) {}
            }
            session.file?.delete()
        }

        private fun queryDisplayName(uri: Uri): String {
            contentResolver.query(uri, arrayOf(MediaStore.Downloads.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) return cursor.getString(0) ?: ""
            }
            return ""
        }

        private fun uniqueFile(dir: File, name: String): File {
            var file = File(dir, name)
            val dot = name.lastIndexOf('.')
            val base = if (dot > 0) name.substring(0, dot) else name
            val ext = if (dot > 0) name.substring(dot) else ""
            var n = 1
            while (file.exists()) {
                file = File(dir, "$base ($n)$ext")
                n++
            }
            return file
        }

        private fun safeFileName(fileName: String): String {
            val cleaned = File(fileName).name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim()
            return cleaned.ifEmpty { "download" }
        }

        private fun notify(message: String) {
            runOnUiThread { Toast.makeText(this@MainActivity, message, Toast.LENGTH_SHORT).show() }
        }
    }

    /**
     * Paints the status bar and navigation bar with the colors at the top and bottom edge of the
     * page (src/ts/android/systemBars.ts), so they match whatever theme Risu or a plugin shows.
     */
    inner class SystemBars {
        @JavascriptInterface
        fun setColors(top: String, bottom: String) {
            val topColor = parseColor(top) ?: return
            val bottomColor = parseColor(bottom) ?: return
            runOnUiThread {
                window.statusBarColor = topColor
                window.navigationBarColor = bottomColor
                val controller = WindowCompat.getInsetsController(window, window.decorView)
                controller.isAppearanceLightStatusBars = isLight(topColor)
                controller.isAppearanceLightNavigationBars = isLight(bottomColor)
            }
        }

        private fun parseColor(value: String): Int? = try { Color.parseColor(value) } catch (e: Exception) { null }

        // Light background -> dark icons. Uses relative luminance like the web side does.
        private fun isLight(color: Int): Boolean {
            fun channel(c: Int): Double {
                val v = c / 255.0
                return if (v <= 0.03928) v / 12.92 else Math.pow((v + 0.055) / 1.055, 2.4)
            }
            val l = 0.2126 * channel(Color.red(color)) + 0.7152 * channel(Color.green(color)) + 0.0722 * channel(Color.blue(color))
            return l > 0.4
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
