package it.verogaming.stickerit

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updateLayoutParams
import androidx.webkit.WebViewAssetLoader
import java.util.Locale

/**
 * The whole interface is the StickerIt web app (built into assets/www), shown in a WebView and
 * served from https://appassets.androidplatform.net. This activity hosts it and gives it what a
 * browser cannot: WhatsApp, the system file pickers and share sheet, packs from the Windows program.
 */
class MainActivity : ComponentActivity() {

    private lateinit var root: LinearLayout
    private lateinit var topBar: View
    private lateinit var bottomBar: View
    private var webView: WebView? = null
    private lateinit var host: AppHost

    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var resultHandler: ((ActivityResult) -> Unit)? = null

    private val pickMedia = registerForActivityResult(PickVisualMedia()) { uri ->
        finishFileChooser(listOfNotNull(uri))
    }
    private val pickMultipleMedia = registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        finishFileChooser(uris)
    }
    private val openDocument = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        finishFileChooser(listOfNotNull(uri))
    }
    private val openDocuments = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        finishFileChooser(uris)
    }
    private val forResult = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val handler = resultHandler
        resultHandler = null
        handler?.invoke(result)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        disableBarScrims()
        WebView.setWebContentsDebuggingEnabled((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0)

        host = AppHost(this)

        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        topBar = View(this)
        bottomBar = View(this)
        root.addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0))
        root.addView(bottomBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0))
        setContentView(root)

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, 0, bars.right, 0)
            topBar.updateLayoutParams { height = bars.top }
            bottomBar.updateLayoutParams { height = maxOf(bars.bottom, keyboard.bottom) }
            WindowInsetsCompat.CONSUMED
        }

        val saved = ThemeColors.load(this) ?: ThemeColors.system(isSystemDark())
        applyTheme(saved, remember = false)

        createWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val view = webView
                if (view == null) {
                    leave()
                    return
                }
                // The page closes its dialogs, the editor or the side menu; when nothing is open we leave.
                view.evaluateJavascript(BACK_SCRIPT) { result ->
                    if (result != "true") leave()
                }
            }

            private fun leave() {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        })

        if (savedInstanceState == null) host.handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        host.handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        host.onResume()
    }

    override fun onDestroy() {
        host.dispose()
        webView?.let { view ->
            root.removeView(view)
            view.destroy()
        }
        webView = null
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    /** The page paints behind the bars itself: no grey scrim on the button bar. */
    @Suppress("DEPRECATION")
    private fun disableBarScrims() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
        }
    }

    private fun createWebView() {
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/api/files/", host.files.pathHandler)
            .addPathHandler("/", WebAppPathHandler(assets))
            .build()

        val view = WebView(this)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
        }
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.setBackgroundColor(currentTheme.bottom)
        view.addJavascriptInterface(JsBridge(host), "StickerItAndroid")

        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.scheme == "https" && url.host == WebViewAssetLoader.DEFAULT_DOMAIN) return false
                if (url.scheme == "http" || url.scheme == "https" || url.scheme == "mailto") host.openExternal(url)
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Log.w(TAG, "The page's process ended (crash: ${detail.didCrash()}), reloading")
                if (view === webView) {
                    root.removeView(view)
                    webView = null
                    host.detach()
                    view.destroy()
                    createWebView()
                }
                return true
            }
        }

        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: WebChromeClient.FileChooserParams,
            ): Boolean = showFileChooser(filePathCallback, fileChooserParams)

            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    Log.w(TAG, "Page: ${message.message()} (${message.sourceId()}:${message.lineNumber()})")
                }
                return true
            }
        }

        root.addView(view, 1, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        webView = view
        host.attach(view)
        view.loadUrl(START_URL)
    }

    // MARK: - Theme

    private var currentTheme = ThemeColors.system(false)

    fun applyTheme(theme: ThemeColors, remember: Boolean = true) {
        currentTheme = theme
        root.setBackgroundColor(theme.top)
        topBar.setBackgroundColor(theme.top)
        bottomBar.setBackgroundColor(theme.bottom)
        webView?.setBackgroundColor(theme.bottom)
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = !theme.dark
        controller.isAppearanceLightNavigationBars = !theme.dark
        if (remember) theme.save(this)
    }

    private fun isSystemDark(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    // MARK: - Activities with a result

    /** Starts [intent]; false when no app can handle it or another request is still open. */
    fun launchForResult(intent: Intent, handler: (ActivityResult) -> Unit): Boolean {
        if (resultHandler != null) return false
        resultHandler = handler
        return try {
            forResult.launch(intent)
            true
        } catch (error: ActivityNotFoundException) {
            resultHandler = null
            false
        }
    }

    // MARK: - File picker for <input type="file">

    private fun showFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = callback
        val multiple = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
        val types = acceptedMimeTypes(params.acceptTypes)
        try {
            val visual = types.isNotEmpty() && types.all { it.startsWith("image/") || it.startsWith("video/") }
            if (visual) {
                // Photos and videos: the system photo picker, no permissions needed.
                val images = types.any { it.startsWith("image/") }
                val videos = types.any { it.startsWith("video/") }
                val kind = when {
                    images && videos -> PickVisualMedia.ImageAndVideo
                    images -> PickVisualMedia.ImageOnly
                    else -> PickVisualMedia.VideoOnly
                }
                val request = PickVisualMediaRequest.Builder().setMediaType(kind).build()
                if (multiple) pickMultipleMedia.launch(request) else pickMedia.launch(request)
            } else {
                val documents = if (types.isEmpty()) arrayOf("*/*") else types.toTypedArray()
                if (multiple) openDocuments.launch(documents) else openDocument.launch(documents)
            }
        } catch (error: ActivityNotFoundException) {
            Log.w(TAG, "No file picker", error)
            finishFileChooser(emptyList())
        }
        return true
    }

    private fun finishFileChooser(uris: List<Uri>) {
        val callback = fileChooserCallback ?: return
        fileChooserCallback = null
        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    companion object {
        private const val TAG = "StickerIt"
        private const val START_URL = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/index.html"
        private const val BACK_SCRIPT =
            "(function(){try{return !!(window.__stickerItHost&&window.__stickerItHost.back())}catch(e){return false}})()"

        /**
         * MIME types for the `accept` attribute (extensions like ".mov" and types like "video/mp4").
         * Empty means "any file": an extension Android does not know (".stickerit") cannot be filtered on.
         */
        fun acceptedMimeTypes(accept: Array<String>?): List<String> {
            val entries = accept.orEmpty()
                .flatMap { it.split(',') }
                .map { it.trim().lowercase(Locale.ROOT) }
                .filter { it.isNotEmpty() }
            if (entries.isEmpty()) return emptyList()
            val families = entries.filter { it.endsWith("/*") }.map { it.substringBefore('/') }.toSet()
            val result = LinkedHashSet<String>()
            for (entry in entries) {
                if ('/' in entry) {
                    if (entry == "*/*") return emptyList()
                    result += entry
                    continue
                }
                val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(entry.removePrefix("."))
                when {
                    mime != null -> result += mime
                    // ".opus" with "audio/*" already there: covered by the family.
                    families.isNotEmpty() -> Unit
                    else -> return emptyList()
                }
            }
            return result.toList()
        }
    }
}
