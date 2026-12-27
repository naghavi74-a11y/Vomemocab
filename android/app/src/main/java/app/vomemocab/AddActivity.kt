package app.vomemocab

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast

/**
 * "Vomemocab" in the menu of selected text, and under Share: keeps the text for
 * the Inbox and closes at once, so the person can go on reading.
 */
class AddActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val extra = if (intent.action == Intent.ACTION_PROCESS_TEXT) Intent.EXTRA_PROCESS_TEXT else Intent.EXTRA_TEXT
        val text = intent.getCharSequenceExtra(extra)?.toString()?.trim().orEmpty()
        if (text.isNotEmpty()) {
            Texts.add(this, text.take(5000))
            Toast.makeText(this, R.string.added, Toast.LENGTH_SHORT).show()
        }
        finish()
    }
}
