package app.vomemocab

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.inputmethodservice.InputMethodService
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import androidx.core.content.ContextCompat

/** adb shell am broadcast -a vm.type --es how commit|fast|compose|finish|delete|delkey|enter --es text x */
class TestKeyboard : InputMethodService() {
    private val orders = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            val to = currentInputConnection ?: return
            val text = i.getStringExtra("text") ?: ""
            resultData = "type=${currentInputEditorInfo?.inputType}"
            when (i.getStringExtra("how")) {
                "commit" -> to.commitText(text, 1)
                "fast" -> text.forEach { to.commitText(it.toString(), 1) }
                "compose" -> to.setComposingText(text, 1)
                "finish" -> to.finishComposingText()
                "delete" -> to.deleteSurroundingText(1, 0)
                "delkey" -> for (a in 0..1) to.sendKeyEvent(KeyEvent(a, KeyEvent.KEYCODE_DEL))
                "enter" -> to.performEditorAction((currentInputEditorInfo?.imeOptions ?: 0) and EditorInfo.IME_MASK_ACTION)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        ContextCompat.registerReceiver(this, orders, IntentFilter("vm.type"), ContextCompat.RECEIVER_EXPORTED)
    }

    override fun onCreateInputView(): View = object : View(this) {
        override fun onMeasure(w: Int, h: Int) = setMeasuredDimension(MeasureSpec.getSize(w), (270 * resources.displayMetrics.density).toInt())
    }.apply { setBackgroundColor(Color.LTGRAY) }

    override fun onEvaluateFullscreenMode() = false
}
