package app.vomemocab

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.widget.Toast

/** Keeps a text for the Inbox and says so, wherever the person is reading. */
private fun keep(context: Context, text: String) {
    val clean = text.replace(Regex("\\s+"), " ").trim()
    val say = if (clean.isEmpty()) context.getString(R.string.nothing) else {
        Texts.add(context, text.trim().take(5000))
        context.getString(R.string.added, if (clean.length > 40) clean.take(38).trimEnd() + "…" else clean)
    }
    Toast.makeText(context.applicationContext, say, Toast.LENGTH_SHORT).show()
}

/**
 * "Vomemocab" in the menu of selected text, and under Share: keeps the text for
 * the Inbox and closes at once, so the person can go on reading.
 */
class AddActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val extra = if (intent.action == Intent.ACTION_PROCESS_TEXT) Intent.EXTRA_PROCESS_TEXT else Intent.EXTRA_TEXT
        val text = intent.getCharSequenceExtra(extra)?.toString().orEmpty()
        if (text.isNotBlank()) keep(this, text)
        finish()
    }
}

/**
 * Puts the copied text into the Inbox: for the button in the Quick Settings and
 * the entry on the app's icon. Android shows the clipboard only to a window
 * that has the focus, so this one is there for a moment, invisible.
 */
class PasteActivity : Activity() {
    private var done = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        Handler(Looper.getMainLooper()).postDelayed({ if (!done) finish() }, 4000) // the focus never came
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus || done) return
        done = true
        val copied = (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
        keep(this, copied?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty())
        finish()
    }

    override fun finish() {
        super.finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}

/** The button in the Quick Settings (swipe down from the top of the screen). */
class AddTile : TileService() {
    override fun onStartListening() {
        qsTile?.apply {
            state = Tile.STATE_INACTIVE // a button, not a switch
            if (Build.VERSION.SDK_INT >= 29) subtitle = getString(R.string.tile_sub)
            updateTile()
        }
    }

    override fun onClick() {
        if (isLocked) unlockAndRun { add() } else add()
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    private fun add() {
        val paste = Intent(this, PasteActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 0, paste, PendingIntent.FLAG_IMMUTABLE))
        else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(paste)
        }
    }
}
