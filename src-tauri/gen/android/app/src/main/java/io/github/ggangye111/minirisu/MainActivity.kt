package io.github.ggangye111.minirisu

import android.Manifest
import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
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
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import java.io.File
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class MainActivity : TauriActivity() {
    // Wry's default back handling goes back in the WebView history and closes the
    // app when there is none. Risu is a single page app, so that either does nothing
    // useful or closes the app by accident. The app decides what back means instead.
    override val handleBackNavigation: Boolean = false

    private lateinit var webView: WebView
    private val netUsage by lazy { NetUsage(this) }

    override fun onWebViewCreate(webView: WebView) {
        this.webView = webView

        // Remove Android WebView's white overscroll edge glow/stretch and fading edges,
        // plus Android Q+ system bar translucent contrast scrims that create white top/bottom blur.
        webView.overScrollMode = android.view.View.OVER_SCROLL_NEVER
        webView.isVerticalFadingEdgeEnabled = false
        webView.isHorizontalFadingEdgeEnabled = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }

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
        webView.addJavascriptInterface(Diagnostics(), "MINIRisuDiagnostics")
        webView.addJavascriptInterface(AppFiles(), "MINIRisuAppFiles")
        webView.addJavascriptInterface(keepAlive, "MINIRisuKeepAlive")
        webView.addJavascriptInterface(assetSync, "MINIRisuAssetSync")
        webView.addJavascriptInterface(netUsage, "MINIRisuNetUsage")
        netUsage.start()
    }

    private val keepAlive = KeepAlive()
    private val assetSync = AssetSync()

    /** True while MINIRisu is on screen; reply-finished notifications are only posted when it is not. */
    @Volatile private var inForeground = false

    // MINIRisu: while KeepAlive has active work in the background (HypaV3 -> main model -> Asset Maid),
    // Android's WebView pauses JS timers and sandboxed plugin iframes on onPause/onStop.
    // We gently keep the WebView's JS loop ticking ONLY while active work is running, and stop immediately
    // once all KeepAlive reasons release or the app returns to the foreground.
    private val bgHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var bgTickerRunning = false
    private val bgTickRunnable = object : Runnable {
        override fun run() {
            if (inForeground || !keepAlive.hasActiveWork() || !::webView.isInitialized) {
                bgTickerRunning = false
                return
            }
            try {
                webView.resumeTimers()
                webView.evaluateJavascript("window.__minirisuBgTick && window.__minirisuBgTick()", null)
            } catch (_: Exception) {}
            bgHandler.postDelayed(this, BG_TICK_INTERVAL_MS)
        }
    }

    private fun keepWebViewAwakeInBackground() {
        if (inForeground || !keepAlive.hasActiveWork() || !::webView.isInitialized) return
        bgHandler.post {
            if (inForeground || !keepAlive.hasActiveWork() || !::webView.isInitialized) return@post
            try {
                // Keep Chromium's PageVisibility active while a reply/HypaV3/plugin hold is running,
                // so Android WebView does not clamp timers (1/min) or freeze sandboxed plugin iframes
                // (AssetMaid, MemoryNote, S2D.TTS) between pipeline steps.
                webView.dispatchWindowVisibilityChanged(android.view.View.VISIBLE)
                webView.onResume()
                webView.resumeTimers()
            } catch (_: Exception) {}
            if (!bgTickerRunning) {
                bgTickerRunning = true
                bgHandler.postDelayed(bgTickRunnable, BG_TICK_INTERVAL_MS)
            }
        }
    }

    private fun stopBgTicker() {
        bgTickerRunning = false
        bgHandler.removeCallbacks(bgTickRunnable)
    }

    private fun restoreWebViewBackgroundVisibilityIfIdle() {
        if (inForeground || keepAlive.hasActiveWork() || !::webView.isInitialized) return
        bgHandler.post {
            if (inForeground || keepAlive.hasActiveWork() || !::webView.isInitialized) return@post
            try {
                webView.dispatchWindowVisibilityChanged(android.view.View.GONE)
            } catch (_: Exception) {}
        }
    }

    override fun onResume() {
        stopBgTicker()
        super.onResume()
        inForeground = true
        // She is looking at the app now: the "답장 도착" notifications have done their job.
        KeepAliveService.clearReplyNotifications(this)
    }

    override fun onPause() {
        inForeground = false
        if (::webView.isInitialized) {
            try {
                webView.evaluateJavascript("window.__minirisuFlushSave && window.__minirisuFlushSave()", null)
            } catch (_: Exception) {}
        }
        super.onPause()
        netUsage.sample()
        if (keepAlive.hasActiveWork()) {
            keepWebViewAwakeInBackground()
        }
    }

    override fun onStop() {
        super.onStop()
        if (keepAlive.hasActiveWork()) {
            keepWebViewAwakeInBackground()
        }
    }

    override fun onDestroy() {
        stopBgTicker()
        netUsage.stop()
        super.onDestroy()
    }

    /**
     * Reference-counted keep-alive foreground service bridge (window.MINIRisuKeepAlive).
     * Active only while a chat reply or asset sync runs, so Android keeps DNS/network open
     * when Jeongmin briefly leaves the app. Its notification shows the reply's progress
     * (src/ts/android/keepAlive.ts), and notifyReply tells her a reply arrived while she was away.
     */
    inner class KeepAlive {
        /** `seq` orders entries by last change: the notification shows whatever changed most recently. */
        private inner class Shown(val title: String, val text: String, val seq: Long)
        private val activeReasons = ConcurrentHashMap<String, Shown>()
        private val changeCounter = java.util.concurrent.atomic.AtomicLong(0)
        @Volatile private var askedNotificationPermission = false

        fun hasActiveWork(): Boolean = activeReasons.isNotEmpty()

        private fun current(): Shown? = activeReasons.values.maxByOrNull { it.seq }

        private fun show() {
            val shown = current() ?: return
            // Android 12+ refuses to *start* a foreground service from the background, so while the service
            // already runs (a reply just ended, a plugin takes over) only its notification is rewritten.
            KeepAliveService.update(this@MainActivity, shown.title, shown.text)
        }

        @JavascriptInterface
        fun acquire(reason: String, label: String) {
            val key = reason.ifBlank { "default" }
            activeReasons[key] = Shown(KeepAliveService.DEFAULT_TITLE, label.ifBlank { KeepAliveService.DEFAULT_LABEL }, changeCounter.incrementAndGet())
            maybeRequestNotificationPermission()
            show()
            if (!inForeground) {
                keepWebViewAwakeInBackground()
            }
        }

        @JavascriptInterface
        fun update(reason: String, title: String, text: String) {
            val key = reason.ifBlank { "default" }
            if (!activeReasons.containsKey(key)) return
            activeReasons[key] = Shown(title.ifBlank { KeepAliveService.DEFAULT_TITLE }, text, changeCounter.incrementAndGet())
            show()
        }

        @JavascriptInterface
        fun release(reason: String) {
            val key = reason.ifBlank { "default" }
            activeReasons.remove(key)
            if (current() != null) {
                show()
            } else {
                stopBgTicker()
                restoreWebViewBackgroundVisibilityIfIdle()
                KeepAliveService.stop(this@MainActivity)
            }
        }

        @JavascriptInterface
        fun notifyReply(key: String, title: String, text: String) {
            if (inForeground) return
            KeepAliveService.postReplyNotification(this@MainActivity, key, title, text)
        }

        private fun maybeRequestNotificationPermission() {
            if (askedNotificationPermission || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
            askedNotificationPermission = true
            if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                runOnUiThread {
                    try {
                        ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                            9101
                        )
                    } catch (_: Exception) {}
                }
            }
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        // Notify the WebView on split-screen / background / low-memory pressure so JS caches
        // and inactive chats are released before Android kills the process (LOW_MEMORY).
        if (::webView.isInitialized && level >= TRIM_MEMORY_RUNNING_MODERATE) {
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.__minirisuTrimMemory && window.__minirisuTrimMemory($level)",
                    null
                )
            }
        }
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

        /**
         * Copies a local AppData file (e.g. an Asset Maid PNG illustration) byte-for-byte into
         * Android's Download folder without passing bytes through WebView memory or <canvas>,
         * preserving 100% of NovelAI PNG metadata chunks.
         */
        @JavascriptInterface
        fun copyAppFile(sourcePath: String, fileName: String, mimeType: String): String {
            val dataRoot = File(applicationInfo.dataDir).canonicalFile
            val source = try {
                val f = File(sourcePath).canonicalFile
                if (f.path.startsWith(dataRoot.path + File.separator) && f.isFile && f.canRead()) f else null
            } catch (_: Exception) {
                null
            } ?: return ""

            val name = safeFileName(fileName.ifBlank { source.name })
            val mime = mimeType.ifBlank {
                when (name.substringAfterLast('.', "").lowercase()) {
                    "png" -> "image/png"
                    "jpg", "jpeg" -> "image/jpeg"
                    "webp" -> "image/webp"
                    "gif" -> "image/gif"
                    else -> "application/octet-stream"
                }
            }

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
                    val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return ""
                    val file = uniqueFile(dir, name)
                    Session(file.outputStream(), null, file)
                }
            } catch (_: Exception) {
                return ""
            }

            return try {
                source.inputStream().buffered(65536).use { input ->
                    session.stream.use { output ->
                        input.copyTo(output, 65536)
                    }
                }
                val savedName = if (session.uri != null) {
                    contentResolver.update(session.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
                    queryDisplayName(session.uri)
                } else {
                    session.file?.name ?: ""
                }
                notify("다운로드 폴더에 원본 저장했어요: $savedName")
                savedName
            } catch (_: Exception) {
                discard(session)
                notify("원본 저장에 실패했어요")
                ""
            }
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
     * Writes files inside this app's own data folder (Risu's AppData: save file, chats, assets,
     * plugin storage) for src/ts/storage/appDataFs.ts.
     *
     * Why: on Android, Tauri cannot use its binary IPC (the WebView does not give the request
     * body to the app), so every Tauri writeFile turns the bytes into a JSON list of numbers -
     * a 30MB save becomes a 100MB+ string built on the page's main thread. That froze the app
     * on every save and used a lot of memory. Here the bytes come as base64 pieces instead.
     *
     * A file is written to a temporary name and renamed when complete, so a cut-off write never
     * leaves a half file behind. `copyTo` makes an extra copy (the save backup) on a background
     * thread, so the page does not wait for it.
     */
    inner class AppFiles {
        private inner class Session(val target: File, val temp: File, val stream: OutputStream)

        private val sessions = ConcurrentHashMap<String, Session>()
        private val copier = Executors.newSingleThreadExecutor()
        private val dataRoot: File by lazy { File(applicationInfo.dataDir).canonicalFile }

        /** @return a session id, or "" when the path is outside the app's data folder or can't be created. */
        @JavascriptInterface
        fun begin(path: String): String {
            val target = insideData(path) ?: return ""
            return try {
                target.parentFile?.mkdirs()
                val id = UUID.randomUUID().toString()
                val temp = File(target.parentFile, ".${target.name}.$id.part")
                sessions[id] = Session(target, temp, temp.outputStream().buffered(1 shl 20))
                id
            } catch (e: Exception) {
                ""
            }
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

        /** @return "" when saved, otherwise what went wrong. */
        @JavascriptInterface
        fun commit(id: String, copyTo: String): String {
            val session = sessions.remove(id) ?: return "unknown session"
            return try {
                session.stream.close()
                if (!session.temp.renameTo(session.target)) {
                    session.temp.delete()
                    return "could not replace ${session.target.name}"
                }
                val copyTarget = if (copyTo.isNotEmpty()) insideData(copyTo) else null
                if (copyTarget != null) {
                    copier.execute {
                        try { session.target.copyTo(copyTarget, overwrite = true) } catch (_: Exception) {}
                    }
                }
                ""
            } catch (e: Exception) {
                session.temp.delete()
                e.message ?: e.javaClass.simpleName
            }
        }

        @JavascriptInterface
        fun abort(id: String) {
            val session = sessions.remove(id) ?: return
            try { session.stream.close() } catch (_: Exception) {}
            session.temp.delete()
        }

        private fun insideData(path: String): File? {
            if (path.isEmpty()) return null
            val file = File(path).canonicalFile
            return if (file.path.startsWith(dataRoot.path + File.separator)) file else null
        }
    }

    /**
     * Downloads missing Risu account assets straight to AppData/assets in parallel native threads
     * (window.MINIRisuAssetSync), bypassing WebView memory, Base64 conversion, and CORS limits.
     */
    inner class AssetSync {
        private val dataRoot: File by lazy { File(applicationInfo.dataDir).canonicalFile }
        private val running = AtomicBoolean(false)
        private val cancelled = AtomicBoolean(false)
        private val totalCount = AtomicInteger(0)
        private val downloadedCount = AtomicInteger(0)
        private val skippedCount = AtomicInteger(0)
        private val failedCount = AtomicInteger(0)
        private val failedKeys = ConcurrentLinkedQueue<String>()
        private val coordinator = Executors.newSingleThreadExecutor()

        @JavascriptInterface
        fun start(baseDir: String, hubUrl: String, authToken: String, keysJson: String): Boolean {
            if (!running.compareAndSet(false, true)) return false
            val rootDir = insideDataDir(baseDir)
            if (rootDir == null) {
                running.set(false)
                return false
            }
            val keys = try {
                val arr = org.json.JSONArray(keysJson)
                List(arr.length()) { arr.optString(it, "") }.filter { it.startsWith("assets/") && !it.contains("..") }
            } catch (_: Exception) {
                running.set(false)
                return false
            }

            cancelled.set(false)
            totalCount.set(keys.size)
            downloadedCount.set(0)
            skippedCount.set(0)
            failedCount.set(0)
            failedKeys.clear()

            if (keys.isEmpty()) {
                running.set(false)
                return true
            }

            val cleanHub = hubUrl.trimEnd('/')
            keepAlive.acquire("asset-sync", "에셋 내려받는 중… (0/${keys.size})")

            coordinator.execute {
                val pool = Executors.newFixedThreadPool(8)
                try {
                    val queue = ConcurrentLinkedQueue(keys)
                    val workers = List(8) {
                        pool.submit {
                            while (!cancelled.get()) {
                                val key = queue.poll() ?: break
                                processOne(rootDir, cleanHub, authToken, key)
                                reportAssetProgress(keys.size)
                            }
                        }
                    }
                    for (w in workers) {
                        try { w.get() } catch (_: Exception) {}
                    }
                } finally {
                    pool.shutdownNow()
                    keepAlive.release("asset-sync")
                    running.set(false)
                }
            }
            return true
        }

        private val lastProgressAt = java.util.concurrent.atomic.AtomicLong(0)

        /** Keep the notification's count moving instead of staying at "(0/N)" for the whole sync. */
        private fun reportAssetProgress(total: Int) {
            val now = System.currentTimeMillis()
            val last = lastProgressAt.get()
            if (now - last < ASSET_PROGRESS_INTERVAL_MS || !lastProgressAt.compareAndSet(last, now)) return
            val done = downloadedCount.get() + skippedCount.get() + failedCount.get()
            keepAlive.update("asset-sync", KeepAliveService.DEFAULT_TITLE, "에셋 내려받는 중… ($done/$total)")
        }

        @JavascriptInterface
        fun cancel() {
            cancelled.set(true)
        }

        @JavascriptInterface
        fun status(): String {
            val failedArr = org.json.JSONArray()
            for (k in failedKeys) failedArr.put(k)
            return org.json.JSONObject()
                .put("running", running.get())
                .put("cancelled", cancelled.get())
                .put("total", totalCount.get())
                .put("downloaded", downloadedCount.get())
                .put("skipped", skippedCount.get())
                .put("failed", failedCount.get())
                .put("failedKeys", failedArr)
                .toString()
        }

        private fun processOne(rootDir: File, hubUrl: String, authToken: String, key: String) {
            val target = insideData(File(rootDir, key).path)
            if (target == null) {
                recordFailure(key)
                return
            }
            if (target.exists() && target.length() > 0L) {
                skippedCount.incrementAndGet()
                return
            }
            target.parentFile?.mkdirs()

            val primaryUrl = "$hubUrl/rs/$key"
            var ok = downloadWithRetry(primaryUrl, emptyMap(), target)
            if (!ok && !cancelled.get() && authToken.isNotBlank()) {
                val hexKey = key.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) }
                val fallbackUrl = "$hubUrl/api/account/read/$hexKey"
                val headers = mapOf(
                    "x-risu-auth" to authToken,
                    "x-risu-key" to key,
                    "x-risu-save-date" to "0"
                )
                ok = downloadWithRetry(fallbackUrl, headers, target)
            }

            if (ok) {
                downloadedCount.incrementAndGet()
            } else if (!cancelled.get()) {
                recordFailure(key)
            }
        }

        private fun downloadWithRetry(urlStr: String, headers: Map<String, String>, target: File): Boolean {
            for (attempt in 0..1) {
                if (cancelled.get()) return false
                if (downloadOnce(urlStr, headers, target)) return true
                if (attempt == 0 && !cancelled.get()) {
                    try { Thread.sleep(800) } catch (_: InterruptedException) { return false }
                }
            }
            return false
        }

        private fun downloadOnce(urlStr: String, headers: Map<String, String>, target: File): Boolean {
            val temp = File(target.parentFile, ".${target.name}.${UUID.randomUUID()}.part")
            var conn: HttpURLConnection? = null
            return try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 15_000
                    readTimeout = 30_000
                    instanceFollowRedirects = true
                    for ((k, v) in headers) setRequestProperty(k, v)
                }
                val code = conn.responseCode
                if (code != HttpURLConnection.HTTP_OK) {
                    return false
                }
                var written = 0L
                conn.inputStream.use { input ->
                    temp.outputStream().buffered(65536).use { output ->
                        val buf = ByteArray(65536)
                        while (!cancelled.get()) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            output.write(buf, 0, n)
                            written += n
                        }
                    }
                }
                if (cancelled.get() || written <= 0L) {
                    temp.delete()
                    return false
                }
                if (!temp.renameTo(target)) {
                    temp.delete()
                    return false
                }
                true
            } catch (_: Exception) {
                temp.delete()
                false
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
            }
        }

        private fun recordFailure(key: String) {
            failedCount.incrementAndGet()
            failedKeys.add(key)
        }

        private fun insideDataDir(path: String): File? {
            if (path.isEmpty()) return null
            val dir = File(path).canonicalFile
            return if (dir.path == dataRoot.path || dir.path.startsWith(dataRoot.path + File.separator)) dir else null
        }

        private fun insideData(path: String): File? {
            if (path.isEmpty()) return null
            val file = File(path).canonicalFile
            return if (file.path.startsWith(dataRoot.path + File.separator)) file else null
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
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    window.isStatusBarContrastEnforced = false
                    window.isNavigationBarContrastEnforced = false
                }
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

    /**
     * For the developer window (src/lib/Others/DevConsole.svelte): why the app's earlier runs ended,
     * as Android recorded it (crash, not responding, killed for memory, ...), plus memory figures.
     */
    inner class Diagnostics {
        /** JSON array, newest first. Empty on Android 10 and older, which do not keep these records. */
        @JavascriptInterface
        fun getExitReasons(): String {
            val list = org.json.JSONArray()
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return list.toString()
            val manager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            for (info in manager.getHistoricalProcessExitReasons(packageName, 0, MAX_EXIT_RECORDS)) {
                val item = org.json.JSONObject()
                item.put("time", info.timestamp)
                item.put("reason", exitReasonName(info.reason))
                item.put("description", info.description ?: "")
                item.put("status", info.status)
                item.put("importance", info.importance)
                item.put("pssKb", info.pss)
                item.put("rssKb", info.rss)
                if (info.reason == ApplicationExitInfo.REASON_ANR ||
                    info.reason == ApplicationExitInfo.REASON_CRASH_NATIVE) {
                    item.put("trace", readTrace(info))
                }
                list.put(item)
            }
            return list.toString()
        }

        /** Current memory: this app's use, and how much the phone has left. */
        @JavascriptInterface
        fun getMemoryInfo(): String {
            val manager = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val system = ActivityManager.MemoryInfo()
            manager.getMemoryInfo(system)
            val own = android.os.Debug.MemoryInfo()
            android.os.Debug.getMemoryInfo(own)
            return org.json.JSONObject()
                .put("appTotalPssKb", own.totalPss)
                .put("deviceAvailMb", system.availMem / 1048576)
                .put("deviceTotalMb", system.totalMem / 1048576)
                .put("lowMemory", system.lowMemory)
                .put("android", Build.VERSION.RELEASE)
                .put("model", Build.MODEL)
                .toString()
        }

        private fun readTrace(info: ApplicationExitInfo): String {
            return try {
                info.traceInputStream?.use { stream ->
                    val bytes = stream.readBytes()
                    String(bytes, 0, minOf(bytes.size, MAX_TRACE_BYTES))
                } ?: ""
            } catch (e: Exception) {
                ""
            }
        }

        private fun exitReasonName(reason: Int): String = when (reason) {
            ApplicationExitInfo.REASON_ANR -> "ANR"
            ApplicationExitInfo.REASON_CRASH -> "CRASH"
            ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE"
            ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
            ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
            ApplicationExitInfo.REASON_SIGNALED -> "SIGNALED"
            ApplicationExitInfo.REASON_EXIT_SELF -> "EXIT_SELF"
            ApplicationExitInfo.REASON_USER_REQUESTED -> "USER_REQUESTED"
            ApplicationExitInfo.REASON_USER_STOPPED -> "USER_STOPPED"
            ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "PERMISSION_CHANGE"
            ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "DEPENDENCY_DIED"
            ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "INITIALIZATION_FAILURE"
            ApplicationExitInfo.REASON_OTHER -> "OTHER"
            else -> "UNKNOWN($reason)"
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
        private const val MAX_EXIT_RECORDS = 8
        private const val MAX_TRACE_BYTES = 60_000
        /** Shortest gap between two asset-sync notification updates (Android drops faster updates anyway). */
        private const val ASSET_PROGRESS_INTERVAL_MS = 1000L
        /** Heartbeat interval to keep Android WebView & sandboxed plugin iframes awake while KeepAlive is active. */
        private const val BG_TICK_INTERVAL_MS = 1200L
    }
}
