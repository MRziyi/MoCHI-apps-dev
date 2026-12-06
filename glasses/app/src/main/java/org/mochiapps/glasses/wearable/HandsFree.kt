package org.mochiapps.glasses.wearable

import android.content.Context
import android.os.SystemClock
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.ReceiveChannel
import org.mochiapps.glasses.shared.GlassesMic
import org.mochiapps.glasses.shared.SpeechGate

/**
 * Hands-free conversation: while a Guide conversation is open, the microphone listens for the
 * wearer's own voice. Speaking starts a turn (and stops the Guide if it is talking); a pause sends it.
 *
 * Audio stays on the glasses until a turn starts. A turn's audio, including the moment before the
 * wearer began, goes to the phone through [openTurn].
 */
internal class HandsFree(private val context: Context, private val host: Host) {
    interface Host {
        /** True while the glasses speaker plays the Guide, a spoken card, or a cue. */
        fun playbackActive(): Boolean
        /** The wearer began speaking while no turn was open. */
        fun speechStarted(bargeIn: Boolean)
        /** The open turn ended: [SpeechGate.Event.END], [SpeechGate.Event.DISCARD] or [SpeechGate.Event.NO_SPEECH]. */
        fun turnEnded(event: SpeechGate.Event)
        fun level(level: Float)
        /** True while the wearer is asked a yes-or-no question, so a single short word counts. */
        fun expectingAnswer(): Boolean = false
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val main = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val gate = SpeechGate()
    private var job: Job? = null
    @Volatile private var sink: Channel<ByteArray>? = null
    @Volatile var running = false; private set
    /** When false, speech is measured but does not start a turn. */
    @Volatile var listening = true
    private var lastLog = 0L

    fun start() {
        if (job?.isActive == true) return
        running = true
        job = scope.launch {
            try {
                GlassesMic.listen(context, true, opened = {
                    android.util.Log.i(TAG, "Hands-free microphone open")
                }, finished = { !isActive }) { pcm -> receive(pcm) }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { android.util.Log.w(TAG, "Hands-free microphone stopped", e) }
            finally {
                running = false
                synchronized(gate) { sink?.close(); sink = null; gate.listen() }
            }
        }
    }

    fun stop() {
        job?.cancel(); job = null
        running = false
        synchronized(gate) { sink?.close(); sink = null; gate.listen() }
    }

    /**
     * Starts a turn. With [heard], the turn begins with the audio from just before the wearer started.
     * A [held] turn ends only by [finishTurn] (tap to send), never by a pause.
     */
    fun openTurn(heard: Boolean, held: Boolean = false): ReceiveChannel<ByteArray> = synchronized(gate) {
        sink?.close()
        val channel = Channel<ByteArray>(Channel.UNLIMITED)
        val detected = heard && gate.mode == SpeechGate.Mode.TURN
        if (detected) gate.preRoll().let { roll -> roll.toList().chunked(1280).forEach { channel.trySend(it.toByteArray()) } }
        else gate.beginTurn(false, held)
        sink = channel
        android.util.Log.i(TAG, "Turn open (heard=$heard, floor=%.1f dBFS, wearer=%s)".format(gate.floorDb, gate.speechDb?.let { "%.1f".format(it) }))
        channel
    }

    /** Sends a held turn: returns how much of it was voiced, and learns the wearer's level from it. */
    fun finishTurn(): Int = synchronized(gate) {
        sink?.close(); sink = null
        if (gate.mode == SpeechGate.Mode.TURN) gate.finish() else 0
    }

    /** Counts the open turn's voice from now on, for example after a spoken instruction ends. */
    fun restartTurn(held: Boolean) = synchronized(gate) {
        if (gate.mode == SpeechGate.Mode.TURN) gate.beginTurn(false, held)
    }

    /** True while a turn is open. */
    val inTurn: Boolean get() = synchronized(gate) { gate.mode == SpeechGate.Mode.TURN }

    /** Voiced time of the open turn so far. */
    val voicedMs: Int get() = synchronized(gate) { gate.voicedMs }

    fun closeTurn() = synchronized(gate) {
        sink?.close(); sink = null
        if (gate.mode == SpeechGate.Mode.TURN) gate.listen()
    }

    /** The phone's live transcript of the turn so far reads as finished, or as needing more words. */
    fun transcript(finished: Boolean) = synchronized(gate) { gate.hint(finished) }

    /** Demo input: mixed into the shared microphone, so every listener hears it. */
    fun inject(pcm: ByteArray) = GlassesMic.inject(pcm)

    /** The wearer's speech level, learned from their turns; null until a held turn has taught it. */
    var wearerLevel: Float?
        get() = synchronized(gate) { gate.speechDb }
        set(value) { if (value != null) synchronized(gate) { gate.remember(value) } }
    fun noise(pcm: ByteArray?) = GlassesMic.noise(pcm)

    private suspend fun receive(pcm: ByteArray) {
        val playback = host.playbackActive()
        val answers = host.expectingAnswer()
        val event: SpeechGate.Event
        val turn: Boolean
        synchronized(gate) {
            gate.answers = answers
            event = gate.process(pcm, playback)
            sink?.trySend(pcm)
            turn = gate.mode == SpeechGate.Mode.TURN
        }
        val level = gate.level
        main.launch { host.level(level) }
        val now = SystemClock.elapsedRealtime()
        // adb shell setprop log.tag.HandsFree VERBOSE: every packet, to tune levels on a device.
        if (android.util.Log.isLoggable(TAG, android.util.Log.VERBOSE)) android.util.Log.v(TAG, "frame %.1f floor=%.1f echo=%.1f playback=$playback ${gate.mode}".format(gate.levelDb, gate.floorDb, gate.echoDb))
        if (now - lastLog >= 1000) {
            lastLog = now
            android.util.Log.d(TAG, "level=%.1f floor=%.1f echo=%.1f wearer=%s playback=$playback mode=${gate.mode}".format(
                gate.levelDb, gate.floorDb, gate.echoDb, gate.speechDb?.let { "%.1f".format(it) }))
        }
        when (event) {
            SpeechGate.Event.NONE -> Unit
            SpeechGate.Event.START, SpeechGate.Event.BARGE_IN -> if (!turn) {
                // Speech starts a turn only once a held turn has taught the wearer's level:
                // before that, a nearby voice could not be told apart from the wearer's.
                if (!listening || gate.speechDb == null) synchronized(gate) { gate.listen() } else {
                    android.util.Log.i(TAG, "Wearer speech detected (${event.name}, level=%.1f, floor=%.1f, echo=%.1f)".format(gate.levelDb, gate.floorDb, gate.echoDb))
                    // Hold the gate in a turn until the host opens or declines it.
                    synchronized(gate) { gate.beginTurn(true) }
                    main.launch { host.speechStarted(event == SpeechGate.Event.BARGE_IN) }
                }
            }
            else -> {
                android.util.Log.i(TAG, "Turn ${event.name} (voiced=${gate.voicedMs} ms, silence=${gate.silenceMs} ms)")
                synchronized(gate) { gate.listen() }
                main.launch { host.turnEnded(event) }
            }
        }
    }

    /** Returns to listening when the host does not take a detected onset. */
    fun decline() = synchronized(gate) { if (sink == null) gate.listen() }

    companion object { const val TAG = "HandsFree" }
}
