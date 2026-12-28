package app.vomemocab

import android.app.StatusBarManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.webkit.WebView
import androidx.core.content.getSystemService
import androidx.core.net.toUri
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * The messages between the pages (web/public/android.js) and the phone. Only
 * the app's own address can send them. {"do": …} comes in, {"on": …} goes out;
 * a question carries a number "n", and its answer carries the same one.
 */
class Bridge(private val app: MainActivity) {
    private var page: JavaScriptReplyProxy? = null
    private var ready = false // the page can take words from other apps
    private val speech = Speech(app.applicationContext) { send(it) }

    fun connect(web: WebView) {
        val start = BuildConfig.START.toUri()
        val origin = "${start.scheme}://${start.host}" + if (start.port > 0) ":${start.port}" else ""
        WebViewCompat.addWebMessageListener(web, "VomemocabAndroid", setOf(origin)) { _, message, _, isMainFrame, reply ->
            if (!isMainFrame) return@addWebMessageListener
            page = reply
            message.data?.let { answer(JSONObject(it)) }
        }
    }

    fun pageLeft() {
        ready = false
        speech.quiet()
    }

    fun close() {
        page = null
        speech.close()
    }

    private fun send(message: JSONObject) {
        page?.postMessage(message.toString())
    }

    private fun reply(to: JSONObject, build: JSONObject.() -> Unit) = send(JSONObject().put("n", to.getInt("n")).apply(build))

    private fun answer(m: JSONObject) {
        when (m.getString("do")) {
            "hello" -> speech.sendVoices()
            "ready" -> {
                ready = true
                speech.sendVoices()
                sendTexts()
            }
            "speak" -> speech.speak(m.getInt("id"), m.getString("text"), m.getString("lang"), m.optDouble("rate", 1.0).toFloat(), m.optDouble("volume", 1.0).toFloat())
            "quiet" -> speech.quiet()
            "typing" -> app.typing()
            "addTile" -> addTile(m)
            "voiceSettings" -> app.start(Intent("com.android.settings.TTS_SETTINGS"))
            "open" -> app.openOutside(m.getString("url").toUri())
            "paste" -> reply(m) { put("text", app.getSystemService<ClipboardManager>()?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(app)?.toString() ?: "") }
            "copy" -> {
                app.getSystemService<ClipboardManager>()?.setPrimaryClip(ClipData.newPlainText("Vomemocab", m.getString("text")))
                reply(m) { put("ok", true) }
            }
            "save" -> save(m)
            "textsDone" -> Texts.remove(app, m.getJSONArray("ids"))
        }
    }

    /** Android asks whether the button may join the Quick Settings (from Android 13 on). */
    private fun addTile(m: JSONObject) {
        if (Build.VERSION.SDK_INT < 33) return reply(m) { put("result", "by hand") }
        val bar = app.getSystemService<StatusBarManager>() ?: return reply(m) { put("result", "by hand") }
        bar.requestAddTileService(ComponentName(app, AddTile::class.java), app.getString(R.string.app_name), Icon.createWithResource(app, R.drawable.tile), app.mainExecutor) { code ->
            reply(m) {
                put("result", when (code) {
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED, StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED -> "added"
                    StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED -> "no"
                    else -> "by hand"
                })
            }
        }
    }

    private fun save(m: JSONObject) {
        val failed = { why: String -> reply(m) { put("error", why) } }
        try {
            app.save(m.getString("name")) { uri: Uri? ->
                if (uri == null) reply(m) { put("canceled", true) }
                else thread {
                    val error = try {
                        app.contentResolver.openOutputStream(uri, "wt")!!.use { it.write(m.getString("text").toByteArray()) }
                        null
                    } catch (e: Exception) {
                        e.message ?: e.toString()
                    }
                    app.runOnUiThread { if (error == null) reply(m) { put("ok", true) } else failed(error) }
                }
            }
        } catch (e: Exception) {
            failed(e.message ?: e.toString())
        }
    }

    /** Words and sentences sent from other apps (AddActivity). They stay until the page has saved them. */
    fun sendTexts() {
        if (!ready) return
        val list = Texts.all(app)
        if (list.length() > 0) send(JSONObject().put("on", "texts").put("list", list))
    }
}

/** What was sent from other apps and is not in the Inbox yet. */
object Texts {
    private const val KEY = "texts"
    private fun store(c: android.content.Context) = c.getSharedPreferences("vomemocab", android.content.Context.MODE_PRIVATE)

    fun all(c: android.content.Context) = JSONArray(store(c).getString(KEY, "[]"))

    @android.annotation.SuppressLint("ApplySharedPref") // it must be safe before the message appears
    @Synchronized
    fun add(c: android.content.Context, text: String) {
        val id = "${System.currentTimeMillis()}-${(0..9999).random()}"
        store(c).edit().putString(KEY, all(c).put(JSONObject().put("id", id).put("text", text)).toString()).commit()
    }

    @Synchronized
    fun remove(c: android.content.Context, ids: JSONArray) {
        val gone = (0 until ids.length()).map { ids.getString(it) }.toSet()
        val old = all(c)
        val left = JSONArray()
        for (i in 0 until old.length()) if (old.getJSONObject(i).getString("id") !in gone) left.put(old.getJSONObject(i))
        store(c).edit().putString(KEY, left.toString()).apply()
    }
}
