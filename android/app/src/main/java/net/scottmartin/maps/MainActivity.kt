package net.scottmartin.maps

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.app.PictureInPictureParams
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.res.Configuration
import android.graphics.BitmapFactory
import android.location.Location
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Base64
import android.util.Rational
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONObject

/** The site, in an app of its own. What it asks for, and what it is told, is in src/shell.ts. */
class MainActivity : ComponentActivity() {
    private lateinit var frame: FrameLayout
    private lateinit var web: WebView
    private lateinit var speech: Speech
    private lateinit var positions: Positions
    private val site = Uri.parse(BuildConfig.SITE)
    /** The page, once it has said something. */
    private var page: JavaScriptReplyProxy? = null
    private var watched = false
    private var inFront = false

    private val askPlace = registerForActivityResult(RequestMultiplePermissions()) { if (positions.allowed) follow() else tell("refused") }
    private val askNotices = registerForActivityResult(RequestPermission()) {}
    private var choosing: ValueCallback<Array<Uri>>? = null
    private val chooseFiles = registerForActivityResult(StartActivityForResult()) { result ->
        val many = result.data?.clipData
        choosing?.onReceiveValue(if (many != null) Array(many.itemCount) { many.getItemAt(it).uri } else listOfNotNull(result.data?.data).toTypedArray())
        choosing = null
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        speech = Speech(this) { id -> runOnUiThread { tell("said") { put("id", id) } } }
        positions = Positions(this, ::moved)
        frame = FrameLayout(this)
        // The page stays clear of the bars and the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val taken = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(frame)
        brighten()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // The page keeps what is open in its history.
            override fun handleOnBackPressed() { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }
        })
        // One opened from the list of recent apps has the link it was once started with.
        val again = state != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        open(if (again) "" else linked(intent))
    }
    /** What a link to the site says after the #, with it. Empty if this is something else. */
    private fun linked(intent: Intent): String {
        val to = intent.data ?: return ""
        return if (intent.action == Intent.ACTION_VIEW && to.scheme == site.scheme && to.authority == site.authority) to.encodedFragment?.let { "#$it" }.orEmpty() else ""
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open(hash: String = "") {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web = WebView(this)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // Guidance speaks without being pressed.
            mediaPlaybackRequiresUserGesture = false
            // The page says how it fits the screen.
            useWideViewPort = true
            // The page has sizes of its own, as in a browser.
            textZoom = 100
        }
        // Guidance goes on in the page while nobody sees it.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        web.webViewClient = Pages()
        web.webChromeClient = Windows()
        web.setDownloadListener { url, _, _, _, _ -> download(Uri.parse(url)) }
        WebViewCompat.addWebMessageListener(web, "MapsShell", setOf("${site.scheme}://${site.authority}")) { _, message, _, main, reply ->
            if (main) { page = reply; message.data?.let { asked(JSONObject(it)) } }
        }
        frame.addView(web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        web.loadUrl(BuildConfig.SITE + hash)
    }

    // What the page asks for ------------------------------------------------------------------------
    private fun asked(m: JSONObject) {
        when (m.getString("do")) {
            "allowed" -> tell("allowed") { put("yes", positions.allowed) }
            "watch" -> {
                watched = true
                // Each new watcher gets a position soon, also from a device that is not moving.
                positions.stop()
                if (positions.allowed) follow() else askPlace.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
            "unwatch" -> { watched = false; follow() }
            "say" -> speech.say(m.getInt("id"), m.getString("text"))
            "hush" -> speech.hush()
            "soften" -> speech.soften(m.getBoolean("on"))
            "guide" -> guide(m)
            "end" -> end()
            "dark" -> { dark = m.getBoolean("on"); brighten() }
            "share" -> startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, m.getString("title")).putExtra(Intent.EXTRA_TEXT, m.getString("url")), null))
            "save" -> save(m.getString("name"), m.getString("text"))
        }
    }
    private fun tell(what: String, more: JSONObject.() -> Unit = {}) { page?.postMessage(JSONObject().put("is", what).apply(more).toString()) }
    private fun moved(p: Location) = tell("position") {
        put("at", p.time); put("lon", p.longitude); put("lat", p.latitude); put("accuracy", p.accuracy.toDouble())
        put("speed", if (p.hasSpeed()) p.speed.toDouble() else JSONObject.NULL)
        put("heading", if (p.hasBearing()) p.bearing.toDouble() else JSONObject.NULL)
    }
    /** Positions are only needed while the page is seen or guides. */
    private fun follow() { if (watched && (inFront || GuideService.running)) positions.start() else positions.stop() }

    // Guidance --------------------------------------------------------------------------------------
    private var iconOf = ""
    private var icon: android.graphics.Bitmap? = null
    private fun guide(m: JSONObject) {
        if (!positions.allowed) return
        val picture = m.getString("icon")
        if (picture != iconOf) { iconOf = picture; icon = Base64.decode(picture, Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) } }
        if (!GuideService.running) {
            // Android only lets this begin while the app is in front.
            if (!inFront) return
            if (Build.VERSION.SDK_INT >= 33) askNotices.launch(Manifest.permission.POST_NOTIFICATIONS)
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        GuideService.show(this, Turn(m.getString("title"), m.getString("text"), m.getString("far"), icon, m.getInt("done")))
        floats(true)
    }
    private fun end() {
        GuideService.end(this)
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        floats(false)
        follow()
    }

    // The small window over other apps --------------------------------------------------------------
    private var floating = false
    private fun shape() = PictureInPictureParams.Builder().setAspectRatio(Rational(3, 4))
    private fun floats(on: Boolean) {
        if (floating == on) return
        floating = on
        if (Build.VERSION.SDK_INT >= 31) setPictureInPictureParams(shape().setAutoEnterEnabled(on).build())
    }
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < 31 && floating) enterPictureInPictureMode(shape().build())
    }
    override fun onPictureInPictureModeChanged(on: Boolean, config: Configuration) {
        super.onPictureInPictureModeChanged(on, config)
        tell("small") { put("on", on) }
    }

    // The app ---------------------------------------------------------------------------------------
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == GuideService.LEAVE) { tell("leave"); return }
        val hash = linked(intent)
        if (hash.isNotEmpty()) { if (page != null) tell("open") { put("hash", hash) } else web.loadUrl(BuildConfig.SITE + hash) }
    }
    override fun onStart() { super.onStart(); inFront = true; follow() }
    override fun onStop() { super.onStop(); inFront = false; follow() }
    override fun onConfigurationChanged(config: Configuration) { super.onConfigurationChanged(config); brighten() }
    override fun onDestroy() {
        GuideService.end(this)
        positions.stop()
        speech.close()
        web.destroy()
        super.onDestroy()
    }
    /** Whether the page is dark, once it has said so. */
    private var dark: Boolean? = null
    /** The bars look like the page: dark signs on light ground, or light ones on dark. */
    private fun brighten() {
        val night = dark ?: (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)
        val like = Configuration(resources.configuration).apply { uiMode = if (night) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO }
        window.decorView.setBackgroundColor(createConfigurationContext(like).getColor(R.color.ground))
        WindowCompat.getInsetsController(window, window.decorView).apply { isAppearanceLightStatusBars = !night; isAppearanceLightNavigationBars = !night }
    }

    // Files -----------------------------------------------------------------------------------------
    private fun download(from: Uri) {
        val name = from.lastPathSegment ?: return
        getSystemService(DownloadManager::class.java).enqueue(DownloadManager.Request(from).setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name))
        note("Downloading $name")
    }
    private fun save(name: String, text: String) {
        val put = runCatching {
            val file = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, name) })!!
            contentResolver.openOutputStream(file)!!.use { it.write(text.toByteArray()) }
        }
        note(if (put.isSuccess) "Saved in Downloads" else "The file could not be saved")
    }
    private fun note(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private inner class Pages : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val to = request.url
            if (to.scheme == site.scheme && to.authority == site.authority) return false
            if (to.host == "github.com" && to.path.orEmpty().contains("/releases/download/")) download(to)
            else try { startActivity(Intent(Intent.ACTION_VIEW, to).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: ActivityNotFoundException) { note("No app opens this") }
            return true
        }
        /** Only before the page has been opened once with a connection. After that it keeps itself on the device. */
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            view.visibility = View.INVISIBLE
            val text = TextView(this@MainActivity).apply { setText(R.string.first); gravity = Gravity.CENTER; textSize = 18f; setPadding(80, 0, 80, 0) }
            text.setOnClickListener { frame.removeView(text); view.visibility = View.VISIBLE; view.loadUrl(BuildConfig.SITE) }
            frame.addView(text, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        }
        /** The page ran out of memory, or was ended by Android. It begins again. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            page = null
            watched = false
            end()
            frame.removeView(view)
            view.destroy()
            open()
            return true
        }
    }
    private inner class Windows : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, done: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            choosing?.onReceiveValue(null)
            choosing = done
            // Any kind, as Android does not know what a map file is.
            chooseFiles.launch(Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri("com.android.providers.downloads.documents", "downloads"))
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE))
            return true
        }
    }
}
