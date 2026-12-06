package org.mochiapps.glasses.shared

import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Hands-free turn taking for the wearer's own voice, from 16 kHz PCM16 mono.
 *
 * The wearer's mouth is a few centimeters from the glasses microphone, so their speech arrives far
 * louder than people around them. The gate follows the room's noise floor and only opens for speech
 * that stands well above it, has a syllable rhythm (crowd hum and fans are steady), and lasts.
 *
 * - **Listening:** reports [Event.START] for the wearer's speech. While the Guide is speaking, the
 *   bar is raised above the Guide's own echo and the speech must last longer: [Event.BARGE_IN].
 * - **In a turn:** reports [Event.END] after the wearer stops. A pause shorter than [Config.endSilenceMs]
 *   keeps the turn open, so a sentence can pause for thought. The live transcript refines this
 *   ([hint]): after a finished sentence a short pause ([Config.pauseMs]) ends the turn, and after
 *   words that need more ("a session about…") the turn waits longer ([Config.unfinishedSilenceMs]).
 *   [Event.DISCARD] ends a turn that held too little speech to send; [Event.NO_SPEECH] ends a turn
 *   where the wearer never spoke.
 *
 * Time comes only from the audio, so the same input always gives the same events.
 */
class SpeechGate(val config: Config = Config()) {
    data class Config(
        /** Onset: frames above the floor by this much count as loud. */
        val onsetSnrDb: Float = 14f,
        /** Once the wearer's level is known: the bar sits this far below it, and at least [knownSnrDb] above the floor. */
        val onsetBelowSpeechDb: Float = 12f, val knownSnrDb: Float = 8f,
        /** Absolute minimum level for the wearer's voice. */
        val minSpeechDbfs: Float = -66f,
        /** Loud, rhythmic speech needed within [onsetWindowMs] to start a turn. */
        val onsetMs: Int = 260, val onsetWindowMs: Int = 400,
        /** While the Guide speaks: the margin above its echo, and the speech needed to interrupt. */
        val bargeOverEchoDb: Float = 6f, val bargeMs: Int = 360, val bargeWindowMs: Int = 700,
        /** Echo level assumed when the Guide starts speaking, above the floor, before it is measured. */
        val initialEchoOverFloorDb: Float = 16f,
        /** In a turn, levels above max(floor + this, wearer level - [releaseBelowSpeechDb]) count as talking. */
        val releaseSnrDb: Float = 9f, val releaseBelowSpeechDb: Float = 22f,
        /** Silence that ends a turn: after an unfinished sentence, and after a finished one. */
        val endSilenceMs: Int = 1900, val pauseMs: Int = 750, val unfinishedSilenceMs: Int = 3200,
        /** A turn with no speech ends after this. A turn with less speech than [minVoicedMs] is discarded. */
        val noSpeechMs: Int = 8000, val minVoicedMs: Int = 360,
        /** While a short answer is expected ([answers]): a one-word "yes" or "no" is enough to start and to send. */
        val answerOnsetMs: Int = 160, val answerMinVoicedMs: Int = 160,
        val maxTurnMs: Int = 60000,
        /** Audio kept from before the onset, so the first syllable is not lost. */
        val preRollMs: Int = 1200,
        /** Syllable rhythm: minimum spread of frame levels within [onsetWindowMs]. */
        val minModulationDb: Float = 3.2f,
    )

    enum class Event { NONE, START, BARGE_IN, END, DISCARD, NO_SPEECH }
    enum class Mode { LISTEN, TURN }

    var mode = Mode.LISTEN; private set
    /**
     * While listening: the last few frames already sound like the wearer starting to speak. It comes
     * well before [Event.START] or [Event.BARGE_IN] and may be a false alarm, so it suits only an
     * action that is undone if no turn follows, such as pausing a reply.
     */
    var onset = false; private set
    /** True while the wearer is asked a yes-or-no question: short words start and make a turn. */
    var answers = false
    private val minVoiced get() = if (answers) config.answerMinVoicedMs else config.minVoicedMs
    /** Smoothed input level, 0..1, for the HUD waveform. */
    var level = 0f; private set
    var levelDb = -90f; private set
    var floorDb = -70f; private set
    var echoDb = -90f; private set
    /** The wearer's typical speech level, learned from their turns; null until heard. */
    var speechDb: Float? = null; private set
    /** Restores a wearer level learned earlier, so listening works right after a restart. */
    fun remember(level: Float) { if (level in -90f..0f) speechDb = level }
    var turnMs = 0; private set
    var voicedMs = 0; private set
    var silenceMs = 0; private set
    /** What the transcript says about the words so far: true finished, false unfinished, null unknown. */
    private var complete: Boolean? = null
    private val turnLevels = ArrayList<Float>()

    private val frameSamples = RATE * FRAME_MS / 1000
    private val pending = ShortArray(frameSamples)
    private var pendingCount = 0
    private var oddByte: Int? = null
    private var hpIn = 0f
    private var hpOut = 0f
    private val hpAlpha = exp(-2.0 * Math.PI * 110.0 / RATE).toFloat()

    private val historyFrames = 100
    private val history = FloatArray(historyFrames) { -90f }
    private val loud = BooleanArray(historyFrames)
    private var frames = 0L
    private var smoothed = -90f
    private var speechFrames = 0
    private var playbackFrames = 0
    private var hangFrames = 0
    private var learnedEchoOverFloor: Float? = null

    private val preRoll = ByteArray(RATE * 2 * config.preRollMs / 1000)
    private var preRollAt = 0
    private var preRollFill = 0

    /** The last [Config.preRollMs] of audio, oldest first. */
    fun preRoll(): ByteArray {
        val out = ByteArray(preRollFill)
        val start = (preRollAt - preRollFill + preRoll.size) % preRoll.size
        for (i in 0 until preRollFill) out[i] = preRoll[(start + i) % preRoll.size]
        return out
    }

    /** A turn that only the wearer's gesture ends (tap to send): pauses and silence do not end it. */
    private var held = false

    /**
     * Starts a turn. [heard] means an onset was just detected, so its speech already counts. A [held]
     * turn raises no END, DISCARD or NO_SPEECH: [finish] closes it.
     */
    fun beginTurn(heard: Boolean, held: Boolean = false) {
        mode = Mode.TURN
        onset = false
        this.held = held
        turnMs = 0; silenceMs = 0; complete = null
        turnLevels.clear()
        voicedMs = if (heard) speechFrames * FRAME_MS else 0
        speechFrames = 0
    }

    /** Closes the open turn as sent: learns the wearer's level from it and returns its voiced time. */
    fun finish(): Int {
        val voiced = voicedMs
        if (mode == Mode.TURN && voiced >= minVoiced) ended()
        listen()
        return voiced
    }

    /** Back to listening for the next turn. */
    fun listen() {
        mode = Mode.LISTEN
        held = false
        speechFrames = 0; complete = null
        loud.fill(false)
    }

    /**
     * The live transcript of the words so far reads as [finished] (a shorter pause ends the turn) or
     * unfinished (the turn waits longer). It applies until the wearer speaks again.
     */
    fun hint(finished: Boolean) { if (mode == Mode.TURN && silenceMs > 0) complete = finished }
    fun hintComplete() = hint(true)

    /**
     * Feeds audio; returns the first event it caused. [playback] is true while the Guide or a cue
     * is audible from the glasses speaker.
     */
    fun process(pcm: ByteArray, playback: Boolean): Event {
        var event = Event.NONE
        var i = 0
        oddByte?.let { lo ->
            if (pcm.isNotEmpty()) { push(((lo and 255) or (pcm[0].toInt() shl 8)).toShort()); i = 1; oddByte = null }
        }
        while (i + 1 < pcm.size) {
            if (push(((pcm[i].toInt() and 255) or (pcm[i + 1].toInt() shl 8)).toShort())) {
                val e = frame(playback)
                if (event == Event.NONE) event = e
            }
            i += 2
        }
        if (i < pcm.size) oddByte = pcm[i].toInt()
        remember(pcm)
        return event
    }

    private fun remember(pcm: ByteArray) {
        for (b in pcm) {
            preRoll[preRollAt] = b
            preRollAt = (preRollAt + 1) % preRoll.size
        }
        preRollFill = min(preRoll.size, preRollFill + pcm.size)
    }

    private fun push(sample: Short): Boolean {
        pending[pendingCount++] = sample
        return pendingCount == frameSamples
    }

    private fun frame(playbackNow: Boolean): Event {
        pendingCount = 0
        var sum = 0.0
        for (s in pending) {
            val x = s.toFloat()
            hpOut = hpAlpha * (hpOut + x - hpIn)
            hpIn = x
            sum += (hpOut * hpOut).toDouble()
        }
        val rms = sqrt(sum / frameSamples) / 32768.0
        val e = (20 * log10(rms + 1e-5)).toFloat()
        levelDb = e
        val slot = (frames % historyFrames).toInt()
        history[slot] = e
        frames++
        smoothed = if (e > smoothed) e else smoothed + (e - smoothed) * 0.35f
        // Noise suppression can leave near-digital silence, so the waveform's zero is at least -62 dBFS.
        level = ((smoothed - max(floorDb + 6f, -62f)) / 32f).coerceIn(0f, 1f)

        // The Guide's echo lingers in the room for a moment after playback stops.
        if (playbackNow) hangFrames = 15 else if (hangFrames > 0) hangFrames--
        val playback = playbackNow || hangFrames > 0
        if (frames <= 10) { floorDb = if (frames == 1L) e else min(floorDb, e); loud[slot] = false; return Event.NONE }
        trackFloor()

        // Before the wearer is known: well above the room. After: near the wearer's own level, which keeps
        // a soft-spoken wearer in a crowd and rejects a loud talker a meter away.
        val known = speechDb
        val onsetBar = max(config.minSpeechDbfs, if (known == null) floorDb + config.onsetSnrDb
            else max(floorDb + config.knownSnrDb, known - config.onsetBelowSpeechDb))
        if (playback) {
            if (playbackFrames == 0) echoDb = max(echoDb, floorDb + (learnedEchoOverFloor ?: config.initialEchoOverFloorDb))
            playbackFrames++
        } else if (playbackFrames > 0) {
            learnedEchoOverFloor = (echoDb - floorDb).coerceIn(0f, 40f)
            playbackFrames = 0
            echoDb = -90f
        }
        // The first moments of the Guide's speech only measure its echo. Once an earlier reply has
        // taught the echo's level, a short check is enough, so the wearer can interrupt a short reply.
        val calibrating = playback && playbackFrames <= calibrationFrames
        val bar = if (calibrating) Float.MAX_VALUE else if (playback) max(onsetBar, echoDb + config.bargeOverEchoDb) else onsetBar
        // Speech rises and falls with each syllable. A crowd or a fan that switches on is loud but steady:
        // measure the spread only over the audio since the sound began.
        val rhythmic = spreadSince(bar, (if (playback) config.bargeWindowMs else config.onsetWindowMs) / FRAME_MS) >= config.minModulationDb
        val isLoud = e > bar && rhythmic
        loud[slot] = isLoud

        return when (mode) {
            Mode.LISTEN -> {
                val window = (if (playback) config.bargeWindowMs else config.onsetWindowMs) / FRAME_MS
                val needed = (if (playback) config.bargeMs else if (answers) config.answerOnsetMs else config.onsetMs) / FRAME_MS
                val count = countLoud(window)
                if (playback) trackEcho(e)
                speechFrames = count
                onset = countLoud(ONSET_FRAMES + 1) >= ONSET_FRAMES
                if (count >= needed) {
                    if (playback) Event.BARGE_IN else Event.START
                } else Event.NONE
            }
            Mode.TURN -> {
                onset = false
                turnMs += FRAME_MS
                val release = max(floorDb + config.releaseSnrDb, speechDb?.let { it - config.releaseBelowSpeechDb } ?: -200f)
                // Averaged over 100 ms so that single peaks from the crowd do not count as talking.
                val voiced = e > onsetBar && rhythmic
                val talking = voiced || average(5) > release
                if (voiced) { voicedMs += FRAME_MS; complete = null; if (turnLevels.size < 3000) turnLevels.add(e) }
                if (talking) silenceMs = 0 else silenceMs += FRAME_MS
                val endAfter = when (complete) { true -> config.pauseMs; false -> config.unfinishedSilenceMs; null -> config.endSilenceMs }
                when {
                    held -> Event.NONE
                    voicedMs == 0 && turnMs >= config.noSpeechMs -> Event.NO_SPEECH
                    voicedMs > 0 && silenceMs >= endAfter -> if (voicedMs < minVoiced) Event.DISCARD else ended()
                    turnMs >= config.maxTurnMs -> if (voicedMs < minVoiced) Event.DISCARD else ended()
                    else -> Event.NONE
                }
            }
        }
    }

    /**
     * Follows the peaks of the Guide's echo. After calibration, a frame well above the echo may be the
     * wearer, so it never raises the estimate.
     */
    private fun trackEcho(e: Float) {
        echoDb = when {
            // With the echo's level known from an earlier reply, a frame far above it is the wearer
            // talking as the reply begins, not echo to learn.
            learnedEchoOverFloor != null && playbackFrames <= calibrationFrames && e > echoDb + KNOWN_ECHO_RISE_DB -> echoDb
            playbackFrames <= calibrationFrames -> if (e > echoDb) echoDb + (e - echoDb) * 0.5f else echoDb - 0.03f
            e > echoDb + 3f -> echoDb
            e > echoDb -> echoDb + (e - echoDb) * 0.2f
            else -> echoDb - 0.03f
        }
    }

    /**
     * The floor follows the quietest moments of the last 1.5 s. Speech always has gaps between
     * syllables, so it never lifts the floor; a crowd or a fan does, within a second or two.
     */
    private fun trackFloor() {
        val n = min(FLOOR_FRAMES.toLong(), frames).toInt()
        var low = Float.MAX_VALUE
        for (k in 0 until n) low = min(low, history[((frames - 1 - k) % historyFrames).toInt()])
        val target = low + 3f
        floorDb = if (target < floorDb) floorDb + (target - floorDb) * 0.3f else floorDb + min(target - floorDb, 0.15f)
    }

    /**
     * Learns the wearer's level from a sent turn: the loud part of their voiced frames, so that quieter
     * crowd frames that also passed the bar do not pull it down.
     */
    private fun ended(): Event {
        if (turnLevels.size >= 10) {
            turnLevels.sort()
            val loudPart = turnLevels[turnLevels.size * 3 / 4]
            val current = speechDb
            speechDb = if (current == null) loudPart else current + (loudPart - current) * 0.5f
        }
        return Event.END
    }

    private fun countLoud(window: Int): Int {
        var n = 0
        val last = frames - 1
        for (k in 0 until min(window.toLong(), frames).toInt()) if (loud[((last - k) % historyFrames).toInt()]) n++
        return n
    }

    /** Mean level of the newest frames, in dB. */
    private fun average(window: Int): Float {
        val n = min(window.toLong(), frames).toInt()
        var sum = 0f
        for (k in 0 until n) sum += history[((frames - 1 - k) % historyFrames).toInt()]
        return sum / max(1, n)
    }

    /** [spread] over the newest frames, starting at the first one above [bar] within [window]. */
    private fun spreadSince(bar: Float, window: Int): Float {
        val n = min(window.toLong(), frames).toInt()
        var first = -1
        for (k in n - 1 downTo 0) if (history[((frames - 1 - k) % historyFrames).toInt()] > bar) { first = k; break }
        if (first < 0) return 0f
        return spread(max(first + 1, 6))
    }

    /** Spread between the loud and quiet frames of the window, in dB (90th minus 20th percentile). */
    private fun spread(window: Int): Float {
        val n = min(window.toLong(), frames).toInt()
        if (n < 4) return 0f
        val values = FloatArray(n) { k -> history[((frames - 1 - k) % historyFrames).toInt()] }
        values.sort()
        return values[(n * 9) / 10] - values[n / 5]
    }

    private val calibrationFrames get() = if (learnedEchoOverFloor != null) KNOWN_ECHO_CALIBRATION_FRAMES else CALIBRATION_FRAMES

    companion object {
        const val FRAME_MS = 20; const val RATE = 16000
        private const val CALIBRATION_FRAMES = 30; private const val KNOWN_ECHO_CALIBRATION_FRAMES = 10
        /** How far a reply's echo may sit above the level learned from earlier replies. */
        private const val KNOWN_ECHO_RISE_DB = 6f
        private const val FLOOR_FRAMES = 75
        /** Loud frames among the newest few that count as an [onset]: 60 ms of voice. */
        private const val ONSET_FRAMES = 3
    }
}
