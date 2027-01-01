package it.davideghiotto.jarvistv

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.tv.TvContract
import android.media.tv.TvInputInfo
import android.media.tv.TvInputManager
import android.media.tv.TvView
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.res.ResourcesCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * The mini PC's HDMI input, shown by JARVIS itself rather than by the TV's own player.
 *
 * That is the whole trick: the input is a [TvView] in our window, so the remote's keys
 * come to us, and we pass them to the mini PC (jarvis-server /api/hdmi/key), which has
 * no CEC to receive them any other way.
 *
 *  - arrows, OK, digits and play/pause go to the page on the mini PC
 *  - BACK goes back there, and out to the dock when there is nothing to go back to
 *  - MENU moves to the next HDMI input, and remembers it
 *  - volume, source, power and HOME stay the TV's
 */
class HdmiActivity : AppCompatActivity() {

    companion object {
        /** An app opened from the mini PC's page is on top of this screen. The TV sends BACK from it
         *  to the dock; [HomeActivity] then brings this screen back, unless HOME was pressed. */
        var covered = false

        private const val TAG = "Hdmi"
        private const val KEY_INPUT = "hdmi_input"
        private val JSON = "application/json".toMediaType()

        /** The physical HDMI inputs, or none when the TV will not show them to an app. */
        fun inputs(ctx: Context): List<TvInputInfo> = runCatching {
            val tim = ctx.getSystemService(Context.TV_INPUT_SERVICE) as? TvInputManager
            tim?.tvInputList.orEmpty().filter { it.type == TvInputInfo.TYPE_HDMI && it.isPassthroughInput }
        }.onFailure { Log.w(TAG, "no inputs: $it") }.getOrDefault(emptyList())

        fun open(ctx: Context) = ctx.startActivity(
            Intent(ctx, HdmiActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
    }

    private lateinit var tv: TvView
    private lateinit var note: TextView
    private lateinit var prefs: Prefs
    private val sp by lazy { getSharedPreferences("jarvis", Context.MODE_PRIVATE) }
    private val tim by lazy { getSystemService(Context.TV_INPUT_SERVICE) as TvInputManager }
    private var input: TvInputInfo? = null

    private val http = OkHttpClient.Builder().liveAddress()
        .connectTimeout(3, TimeUnit.SECONDS).readTimeout(6, TimeUnit.SECONDS).build()
    /** One thread: keys reach the page in the order they were pressed. */
    private val sender = Executors.newSingleThreadExecutor()
    private val inFlight = AtomicInteger()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        tv = TvView(this).apply {
            setCallback(object : TvView.TvInputCallback() {
                override fun onVideoAvailable(inputId: String) = say(null)
                override fun onVideoUnavailable(inputId: String, reason: Int) {
                    Log.i(TAG, "$inputId: no video, reason $reason")
                    if (reason != TvInputManager.VIDEO_UNAVAILABLE_REASON_TUNING) say(getString(R.string.hdmi_no_signal))
                }
                override fun onConnectionFailed(inputId: String) = refused(inputId, "connection failed")
                override fun onDisconnected(inputId: String) = refused(inputId, "disconnected")
            })
        }
        note = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 22f
            typeface = ResourcesCompat.getFont(context, R.font.sora_regular)
            setBackgroundColor(0xCC000000.toInt())
            val p = Ui.px(this, 20f).toInt()
            setPadding(p, p, p, p)
            visibility = View.GONE
        }
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(tv, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            addView(note, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.CENTER))
        })
    }

    private fun refused(inputId: String, why: String) {
        Log.w(TAG, "$inputId: $why")
        say(getString(R.string.hdmi_refused))
    }

    override fun onStart() {
        super.onStart()
        covered = false
        warmUp()
        val all = inputs(this)
        val saved = sp.getString(KEY_INPUT, null)
        // the one chosen with MENU, as long as it is switched on; else the first that is
        val live = all.filter { state(it) == TvInputManager.INPUT_STATE_CONNECTED }
        tune(live.find { it.id == saved } ?: live.firstOrNull() ?: all.find { it.id == saved } ?: all.firstOrNull())
    }

    override fun onStop() {
        super.onStop()
        covered = !isFinishing
        tv.reset()
    }

    override fun onDestroy() {
        sender.shutdownNow()
        super.onDestroy()
    }

    /** Opens the connection now: made by the first key, it kept that key waiting a second. */
    private fun warmUp() = sender.execute {
        runCatching { http.newCall(Request.Builder().url("http://${prefs.serverHost}:${prefs.serverPort}/healthz").build()).execute().close() }
    }

    private fun state(i: TvInputInfo) =
        runCatching { tim.getInputState(i.id) }.getOrDefault(TvInputManager.INPUT_STATE_DISCONNECTED)

    private fun tune(next: TvInputInfo?) {
        input = next ?: return say(getString(R.string.hdmi_none))
        Log.i(TAG, "tuning ${next.id}, state ${state(next)}")
        val uri: Uri = TvContract.buildChannelUriForPassthroughInput(next.id)
        runCatching { tv.tune(next.id, uri) }.onFailure { refused(next.id, "$it") }
    }

    private fun nextInput() {
        val all = inputs(this)
        if (all.isEmpty()) return
        val next = all[(all.indexOfFirst { it.id == input?.id } + 1) % all.size]
        sp.edit().putString(KEY_INPUT, next.id).apply()
        say(next.loadLabel(this).toString(), 2000)
        tune(next)
    }

    private val hush = Runnable { note.visibility = View.GONE }

    private fun say(text: String?, forMs: Long = 0) {
        note.removeCallbacks(hush)
        if (text == null) { note.visibility = View.GONE; return }
        note.text = text
        note.visibility = View.VISIBLE
        if (forMs > 0) note.postDelayed(hush, forMs)
    }

    // ── keys ─────────────────────────────────────────────────────────────────────

    private fun name(code: Int) = when (code) {
        KeyEvent.KEYCODE_DPAD_UP -> "Up"
        KeyEvent.KEYCODE_DPAD_DOWN -> "Down"
        KeyEvent.KEYCODE_DPAD_LEFT -> "Left"
        KeyEvent.KEYCODE_DPAD_RIGHT -> "Right"
        KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> "Ok"
        KeyEvent.KEYCODE_BACK -> "Back"
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> "PlayPause"
        in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> (code - KeyEvent.KEYCODE_0).toString()
        else -> null
    }

    override fun dispatchKeyEvent(e: KeyEvent): Boolean {
        val down = e.action == KeyEvent.ACTION_DOWN
        if (e.keyCode == KeyEvent.KEYCODE_MENU) {
            if (down && e.repeatCount == 0) nextInput()
            return true
        }
        val key = name(e.keyCode) ?: return super.dispatchKeyEvent(e)
        if (!down) return true
        val repeat = e.repeatCount > 0
        // held arrows repeat, as far as the mini PC keeps up; nothing else does
        if (repeat && (e.keyCode !in KeyEvent.KEYCODE_DPAD_UP..KeyEvent.KEYCODE_DPAD_RIGHT || inFlight.get() > 0)) return true
        send(key, repeat)
        return true
    }

    private fun send(key: String, repeat: Boolean) {
        inFlight.incrementAndGet()
        sender.execute {
            val body = JSONObject().put("key", key).put("repeat", repeat).toString().toRequestBody(JSON)
            val url = "http://${prefs.serverHost}:${prefs.serverPort}/api/hdmi/key"
            val answer = runCatching {
                http.newCall(Request.Builder().url(url).post(body).build()).execute().use {
                    JSONObject(it.body?.string() ?: "{}")
                }
            }.onFailure { Log.w(TAG, "key $key: $it") }.getOrNull()
            inFlight.decrementAndGet()
            runOnUiThread {
                val error = if (answer == null) getString(R.string.jarvis_offline) else answer.optString("error")
                when {
                    // BACK always gets you out, even with the mini PC switched off
                    key == "Back" && (answer?.optBoolean("exit") == true || error.isNotEmpty()) -> finish()
                    error.isNotEmpty() -> say(error, 3000)
                }
            }
        }
    }
}
