package net.scottmartin.maps

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/** The voice of the device, and making other sound softer while something is said. `said` is called when it is over, in any thread. */
class Speech(context: Context, private val said: (id: Int) -> Unit) {
    private val sound = context.getSystemService(AudioManager::class.java)
    private val guidance = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(guidance).build()
    private val later = Handler(Looper.getMainLooper())
    /** What came before the voice was ready. */
    private val early = mutableListOf<Pair<Int, String>>()
    private var state = 0
    private val voice: TextToSpeech = TextToSpeech(context) { status -> later.post { ready(status == TextToSpeech.SUCCESS) } }

    private fun ready(works: Boolean) {
        state = if (works) 1 else -1
        if (works) {
            voice.language = Locale.US
            voice.setAudioAttributes(guidance)
            voice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String) {}
                override fun onDone(id: String) = said(id.toInt())
                override fun onStop(id: String, interrupted: Boolean) = said(id.toInt())
                @Deprecated("Deprecated in Java") override fun onError(id: String) = said(id.toInt())
                override fun onError(id: String, code: Int) = said(id.toInt())
            })
        }
        early.forEach { (id, text) -> say(id, text) }
        early.clear()
    }
    fun say(id: Int, text: String) {
        when {
            state == 0 -> early += id to text
            state < 0 || voice.speak(text, TextToSpeech.QUEUE_ADD, null, id.toString()) != TextToSpeech.SUCCESS -> said(id)
        }
    }
    fun hush() { early.clear(); if (state > 0) voice.stop() }

    private val louder = Runnable { sound.abandonAudioFocusRequest(focus) }
    fun soften(on: Boolean) {
        later.removeCallbacks(louder)
        // Not up and down between two sentences.
        if (on) sound.requestAudioFocus(focus) else later.postDelayed(louder, 400)
    }
    fun close() { later.removeCallbacks(louder); louder.run(); voice.shutdown() }
}
