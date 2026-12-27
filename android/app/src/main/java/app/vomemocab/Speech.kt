package app.vomemocab

import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * The phone's own voices. Each language is read by the voice that is chosen in
 * the phone's settings. If the phone's usual speech app lacks a language,
 * Google's is asked too, when it is installed.
 */
class Speech(private val context: Context, private val send: (JSONObject) -> Unit) {
    private class Engine(var tts: TextToSpeech, var ready: Boolean = false)

    private val main = Handler(Looper.getMainLooper())
    private val langs = listOf("en-GB", "en-US", "de-DE")
    private var engines = listOf<Engine>()
    private var ready = false
    private var closed = false
    private val waiting = mutableListOf<() -> Unit>()

    init {
        begin()
    }

    private fun begin() {
        ready = false
        engines = emptyList()
        add(null) { first ->
            val google = "com.google.android.tts"
            val lacks = langs.any { !can(first, it) }
            if (lacks && first.tts.defaultEngine != google && first.tts.engines.any { it.name == google }) add(google) { begun() } else begun()
        }
    }

    private fun add(name: String?, then: (Engine) -> Unit) {
        lateinit var engine: Engine
        // (the answer may come before the constructor is finished)
        val tts = TextToSpeech(context, { status -> main.post {
            if (closed) return@post
            engine.ready = status == TextToSpeech.SUCCESS
            if (engine.ready) engine.tts.setOnUtteranceProgressListener(Listener())
            then(engine)
        } }, name)
        engine = Engine(tts)
        engines = engines + engine
    }

    private fun begun() {
        ready = true
        sendVoices()
        waiting.toList().also { waiting.clear() }.forEach { it() }
    }

    private fun can(e: Engine, lang: String) = e.ready && try {
        e.tts.isLanguageAvailable(Locale.forLanguageTag(lang)) >= TextToSpeech.LANG_AVAILABLE
    } catch (x: Exception) {
        false
    }

    fun sendVoices() {
        if (!ready) return
        val list = JSONArray()
        langs.filter { l -> engines.any { can(it, l) } }.forEach { list.put(it) }
        send(JSONObject().put("on", "voices").put("langs", list))
    }

    fun speak(id: Int, text: String, lang: String, rate: Float, volume: Float, again: Boolean = true) {
        if (!ready) {
            waiting.add { speak(id, text, lang, rate, volume, again) }
            return
        }
        val engine = engines.firstOrNull { can(it, lang) } ?: return tell(id, "error") { put("error", "language-unavailable") }
        engine.tts.language = Locale.forLanguageTag(lang)
        engine.tts.setSpeechRate(rate)
        val how = Bundle().apply { putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume) }
        if (engine.tts.speak(text, TextToSpeech.QUEUE_ADD, how, id.toString()) == TextToSpeech.SUCCESS) return
        // The phone has closed its speech app meanwhile: open it again, once.
        if (!again) return tell(id, "error") { put("error", "synthesis-failed") }
        engines.forEach { it.tts.shutdown() }
        begin()
        speak(id, text, lang, rate, volume, false)
    }

    fun quiet() {
        waiting.clear()
        engines.forEach { if (it.ready) it.tts.stop() }
    }

    fun close() {
        closed = true
        engines.forEach { it.tts.shutdown() }
    }

    private fun tell(id: Int, what: String, more: JSONObject.() -> Unit = {}) {
        main.post { send(JSONObject().put("on", "speech").put("id", id).put("what", what).apply(more)) }
    }

    private inner class Listener : UtteranceProgressListener() {
        override fun onStart(id: String) = tell(id.toInt(), "start")
        override fun onDone(id: String) = tell(id.toInt(), "end")
        override fun onStop(id: String, interrupted: Boolean) = tell(id.toInt(), "error") { put("error", "canceled") }

        @Deprecated("Deprecated in Java")
        override fun onError(id: String) = onError(id, TextToSpeech.ERROR)
        override fun onError(id: String, code: Int) = tell(id.toInt(), "error") {
            put("error", when (code) {
                TextToSpeech.ERROR_NOT_INSTALLED_YET -> "language-unavailable"
                TextToSpeech.ERROR_NETWORK, TextToSpeech.ERROR_NETWORK_TIMEOUT -> "network"
                else -> "synthesis-failed"
            })
        }

        override fun onRangeStart(id: String, start: Int, end: Int, frame: Int) {
            if (Build.VERSION.SDK_INT >= 26) tell(id.toInt(), "word") { put("at", start) }
        }
    }
}
