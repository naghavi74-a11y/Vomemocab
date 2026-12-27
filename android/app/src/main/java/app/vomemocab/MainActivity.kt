package app.vomemocab

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.inputmethod.InputMethodManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.getSystemService
import androidx.core.net.toUri
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * One window that shows the app's pages (the same ones as on the iPhone; they
 * update themselves). Bridge.kt gives them what only the phone can do.
 */
class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    private var web: WebView? = null
    private var note: View? = null
    private lateinit var bridge: Bridge
    private var shown = false // the start screen can go
    private var failed = false // the page that is loading did not come
    private val main = Handler(Looper.getMainLooper())

    // ---- files: saving a backup, choosing one ----
    private var saving: ((Uri?) -> Unit)? = null
    private val saveFile = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        saving?.invoke(uri)
        saving = null
    }
    private var choosing: ValueCallback<Array<Uri>>? = null
    private val chooseFile = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        choosing?.onReceiveValue(if (uri == null) null else arrayOf(uri))
        choosing = null
    }

    override fun onCreate(state: Bundle?) {
        installSplashScreen().setKeepOnScreenCondition { !shown }
        super.onCreate(state)
        enableEdgeToEdge(SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT), SystemBarStyle.light(Color.TRANSPARENT, Color.BLACK))
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        volumeControlStream = AudioManager.STREAM_MUSIC

        root = FrameLayout(this).apply { setBackgroundColor(Color.WHITE) }
        setContentView(root)
        // The pages get the space between the phone's bars, and above the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val keys = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keys.bottom))
            WindowInsetsCompat.CONSUMED
        }

        bridge = Bridge(this)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = back()
        })
        watchNetwork()
        open()
        main.postDelayed({ shown = true }, 6000) // whatever happens
    }

    // ------------------------------------------------------------ the pages

    @SuppressLint("SetJavaScriptEnabled") // the app is its pages; only its own address is opened here
    private fun open() {
        note?.let(root::removeView)
        note = null
        if (web != null) {
            failed = false
            web?.loadUrl(BuildConfig.START)
            return
        }
        if (!newEnough()) return showOld()
        if (BuildConfig.PROBE) WebView.setWebContentsDebuggingEnabled(true)
        val view = try {
            WebView(this)
        } catch (e: Exception) {
            return showOld()
        }
        web = view
        view.setBackgroundColor(Color.WHITE)
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false // sounds from the first moment
            textZoom = 100 // the pages choose the largest text that fits
            setSupportZoom(false)
            allowFileAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = "$userAgentString VomemocabAndroid/${BuildConfig.VERSION_CODE}"
        }
        view.webViewClient = Client()
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(v: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                choosing?.onReceiveValue(null)
                choosing = callback
                try {
                    chooseFile.launch(arrayOf("*/*"))
                } catch (e: ActivityNotFoundException) {
                    choosing = null
                    return false
                }
                return true
            }
        }
        bridge.connect(view)
        root.addView(view, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        view.loadUrl(BuildConfig.START)
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (isOurs(request.url)) return false
            if (request.isForMainFrame) openOutside(request.url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) {
            bridge.pageLeft()
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            if (!failed) shown = true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showOffline()
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) showOffline()
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: android.net.http.SslError) {
            handler.cancel()
            showOffline()
        }

        // The phone needed the memory: the page is opened again, its data is saved.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            bridge.pageLeft()
            root.removeView(view)
            view.destroy()
            web = null
            open()
            return true
        }
    }

    fun isOurs(url: Uri) = url.toString().startsWith(BuildConfig.START) && url.lastPathSegment?.startsWith("admin") != true

    fun openOutside(url: Uri) {
        if (url.scheme !in listOf("http", "https", "mailto", "market")) return
        start(Intent(Intent.ACTION_VIEW, url))
    }

    fun start(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (e: Exception) {
        Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show()
        false
    }

    fun save(name: String, then: (Uri?) -> Unit) {
        saving?.invoke(null)
        saving = then
        saveFile.launch(name)
    }

    /**
     * A field has the cursor. Android 16 can miss that after the pages were
     * loaded again: no keyboard comes, or one that cannot delete.
     */
    fun typing() {
        val page = web ?: return
        val keyboard = getSystemService<InputMethodManager>() ?: return
        if (keyboard.isAcceptingText) return
        page.requestFocus()
        keyboard.restartInput(page)
        keyboard.showSoftInput(page, 0)
    }

    private fun back() {
        val page = web
        if (page == null || note != null) {
            moveTaskToBack(true)
            return
        }
        page.evaluateJavascript("window.__vmBack ? window.__vmBack() : false") { if (it != "true") moveTaskToBack(true) }
    }

    // ------------------------------------------------------------ when the pages cannot be shown

    private fun showOffline() {
        failed = true
        show(getString(R.string.offline), getString(R.string.again)) { open() }
    }

    private fun showOld() {
        val name = WebViewCompat.getCurrentWebViewPackage(this)?.packageName ?: "com.google.android.webview"
        show(getString(R.string.old), getString(R.string.update)) { openOutside("market://details?id=$name".toUri()) }
    }

    /** The pages use what browsers can do since 2022 (version 108), and messages between page and app. */
    private fun newEnough(): Boolean {
        val version = WebViewCompat.getCurrentWebViewPackage(this)?.versionName?.substringBefore('.')?.toIntOrNull()
        return version != null && version >= 108 && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
    }

    private fun show(text: String, action: String, go: () -> Unit) {
        note?.let(root::removeView)
        fun dp(x: Int) = (x * resources.displayMetrics.density).toInt()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(32), dp(32), dp(32))
            setBackgroundColor(getColor(R.color.mist))
            isClickable = true
        }
        box.addView(ImageView(this).apply { setImageResource(R.drawable.logo) }, LinearLayout.LayoutParams(dp(84), dp(84)))
        box.addView(TextView(this).apply {
            this.text = text
            textSize = 17f
            gravity = Gravity.CENTER
            setTextColor(getColor(R.color.ink))
            setLineSpacing(0f, 1.2f)
        }, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { setMargins(0, dp(24), 0, dp(24)) })
        box.addView(Button(this).apply {
            this.text = action
            isAllCaps = false
            textSize = 17f
            stateListAnimator = null
            setTextColor(getColor(R.color.ink))
            setBackgroundResource(R.drawable.button)
            setPadding(dp(24), dp(12), dp(24), dp(14))
            setOnClickListener { go() }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, dp(56)))
        note = box
        root.addView(box, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        shown = true
    }

    // ------------------------------------------------------------ the phone

    /** The pages ask whether there is internet, and wait for it to come back. */
    private fun watchNetwork() {
        val phone = getSystemService<ConnectivityManager>() ?: return
        val watcher = object : ConnectivityManager.NetworkCallback() {
            private val here = mutableSetOf<Network>()
            override fun onAvailable(network: Network) = tell { here.add(network) }
            override fun onLost(network: Network) = tell { here.remove(network) }
            private fun tell(change: () -> Unit) {
                main.post {
                    change()
                    web?.setNetworkAvailable(here.isNotEmpty())
                }
            }
        }
        val request = android.net.NetworkRequest.Builder().addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
        phone.registerNetworkCallback(request, watcher)
        stopWatching = { phone.unregisterNetworkCallback(watcher) }
        if (phone.activeNetwork == null) main.post { web?.setNetworkAvailable(false) }
    }

    private var stopWatching: (() -> Unit)? = null

    override fun onResume() {
        super.onResume()
        web?.onResume()
        // The phone's "WebView" part was updated meanwhile.
        if (web == null && newEnough()) open()
        bridge.sendTexts()
    }

    override fun onPause() {
        web?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        stopWatching?.invoke()
        bridge.close()
        web?.let {
            root.removeView(it)
            it.destroy()
        }
        web = null
        super.onDestroy()
    }
}
