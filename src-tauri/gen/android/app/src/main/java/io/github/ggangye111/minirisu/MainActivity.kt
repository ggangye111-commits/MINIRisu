package io.github.ggangye111.minirisu

import android.webkit.WebView
import androidx.activity.OnBackPressedCallback

class MainActivity : TauriActivity() {
    // Wry's default back handling goes back in the WebView history and closes the
    // app when there is none. Risu is a single page app, so that either does nothing
    // useful or closes the app by accident. The app decides what back means instead.
    override val handleBackNavigation: Boolean = false

    override fun onWebViewCreate(webView: WebView) {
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
    }
}
