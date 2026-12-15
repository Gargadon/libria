package com.bi.libria

import android.os.Bundle
import android.view.ActionMode
import android.view.MenuItem
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
    private val welcomeAds = WelcomeAds(this)
    private var selectionMode: ActionMode? = null

    override fun onActionModeStarted(mode: ActionMode) {
        super.onActionModeStarted(mode)
        if (mode.type != ActionMode.TYPE_FLOATING) return
        val webView = currentFocus as? WebView ?: return
        selectionMode = mode
        webView.evaluateJavascript(
            """(() => {
                const selection = window.getSelection();
                if (!selection || selection.isCollapsed) return false;
                const editorBlock = node => {
                    const element = node?.nodeType === 1 ? node : node?.parentElement;
                    return element?.closest('.ed__doc [data-libria-spelling][contenteditable="true"]');
                };
                const start = editorBlock(selection.anchorNode);
                return !!start && start === editorBlock(selection.focusNode);
            })()"""
        ) { selected ->
            if (selectionMode !== mode || selected != "true") return@evaluateJavascript
            addWordAction(mode, webView, R.id.word_spelling, R.string.word_spelling, "spelling")
            addWordAction(mode, webView, R.id.word_synonyms, R.string.word_synonyms, "synonyms")
        }
    }

    override fun onActionModeFinished(mode: ActionMode) {
        if (selectionMode === mode) selectionMode = null
        super.onActionModeFinished(mode)
    }

    private fun addWordAction(mode: ActionMode, webView: WebView, id: Int, title: Int, action: String) {
        if (mode.menu.findItem(id) != null) return
        mode.menu.add(0, id, 0, title).apply {
            setShowAsAction(MenuItem.SHOW_AS_ACTION_NEVER)
            setOnMenuItemClickListener {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('libria-word-action', {detail:'$action', cancelable:true}))"
                ) { unhandled ->
                    if (selectionMode === mode && unhandled == "false") mode.finish()
                }
                true
            }
        }
    }


    internal fun setWelcomeAdsVisible(visible: Boolean) = welcomeAds.setVisible(visible)

    override fun onResume() {
        super.onResume()
        welcomeAds.resume()
    }

    override fun onPause() {
        welcomeAds.pause()
        super.onPause()
    }

    override fun onDestroy() {
        welcomeAds.destroy()
        super.onDestroy()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        val content = findViewById<android.view.View>(android.R.id.content)
        var keyboardVisible = false
        ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
            val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            val visible = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (visible != keyboardVisible) {
                keyboardVisible = visible
                webView.evaluateJavascript(
                    "document.documentElement.classList.toggle('android-ime', $visible)", null
                )
            }
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(content)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new Event('libria-back', {cancelable:true}))"
                ) { unhandled ->
                    if (unhandled == "true") moveTaskToBack(true)
                }
            }
        })
    }
}
