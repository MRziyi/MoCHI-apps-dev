package org.mochiapps.glasses.shared

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.sin
import kotlin.random.Random

/**
 * Synthetic scenes at 16 kHz: a near-field wearer, a crowd, a fan, and the Guide's own echo.
 * Levels are in dBFS as the glasses microphone reports them.
 */
class SpeechGateTest {
    private val rate = SpeechGate.RATE

    /** Speech-like sound: a voiced tone with syllables of 120–260 ms and short gaps between them. */
    private fun speech(ms: Int, db: Double, seed: Int): DoubleArray {
        val r = Random(seed)
        val out = DoubleArray(rate * ms / 1000)
        val amp = 10.0.pow(db / 20) * 32768 * 1.6
        var i = 0
        var f0 = 110.0 + r.nextDouble() * 90
        while (i < out.size) {
            val syl = rate * (120 + r.nextInt(140)) / 1000
            val gap = rate * (30 + r.nextInt(70)) / 1000
            val loud = 0.5 + r.nextDouble() * 0.5
            for (k in 0 until syl) {
                if (i + k >= out.size) break
                val env = sin(PI * k / syl) * loud
                val t = (i + k).toDouble() / rate
                out[i + k] = amp * env * (sin(2 * PI * f0 * t) + 0.5 * sin(4 * PI * f0 * t) + 0.25 * sin(6 * PI * f0 * t)) / 1.75
            }
            i += syl + gap
            f0 = (f0 + r.nextDouble() * 20 - 10).coerceIn(90.0, 240.0)
        }
        return out
    }

    private fun noise(ms: Int, db: Double, seed: Int): DoubleArray {
        val r = Random(seed)
        val amp = 10.0.pow(db / 20) * 32768 * 1.73
        return DoubleArray(rate * ms / 1000) { (r.nextDouble() * 2 - 1) * amp }
    }

    /** Many distant talkers at once. */
    private fun babble(ms: Int, db: Double, seed: Int): DoubleArray {
        val sum = DoubleArray(rate * ms / 1000)
        repeat(10) { k ->
            val s = speech(ms, db - 10, seed * 31 + k)
            val shift = Random(seed + k).nextInt(rate)
            for (i in sum.indices) sum[i] += s[(i + shift) % s.size]
        }
        return sum
    }

    private fun silence(ms: Int) = DoubleArray(rate * ms / 1000)

    private fun mix(vararg parts: DoubleArray): DoubleArray {
        val n = parts.maxOf { it.size }
        return DoubleArray(n) { i -> parts.sumOf { if (i < it.size) it[i] else 0.0 } }
    }

    private fun concat(vararg parts: DoubleArray): DoubleArray = parts.fold(DoubleArray(0)) { a, b -> a + b }

    private data class Hit(val event: SpeechGate.Event, val atMs: Int)

    /** Feeds 40 ms packets like the glasses microphone; [playback] says when the Guide is audible. */
    private fun run(gate: SpeechGate, audio: DoubleArray, playback: (Int) -> Boolean = { false },
                    onEvent: (Hit) -> Unit = {}, each: (Int) -> Unit = {}): List<Hit> {
        val hits = mutableListOf<Hit>()
        val packet = rate * 40 / 1000
        var i = 0
        while (i < audio.size) {
            val n = minOf(packet, audio.size - i)
            val bytes = ByteArray(n * 2)
            for (k in 0 until n) {
                val v = audio[i + k].toInt().coerceIn(-32768, 32767)
                bytes[k * 2] = v.toByte(); bytes[k * 2 + 1] = (v shr 8).toByte()
            }
            val at = i * 1000 / rate
            val e = gate.process(bytes, playback(at))
            each(at + 40)
            if (System.getenv("GATE_TRACE") != null && at % 200 == 0) println("trace $at e=%.1f floor=%.1f echo=%.1f speech=%s mode=${gate.mode} voiced=${gate.voicedMs} sil=${gate.silenceMs}".format(gate.levelDb, gate.floorDb, gate.echoDb, gate.speechDb?.let { "%.1f".format(it) }))
            if (e != SpeechGate.Event.NONE) {
                if (System.getenv("GATE_TRACE") != null) println("event $e at $at")
                val hit = Hit(e, at + 40)
                hits += hit
                onEvent(hit)
                when (e) {
                    SpeechGate.Event.START, SpeechGate.Event.BARGE_IN -> gate.beginTurn(true)
                    else -> gate.listen()
                }
            }
            i += n
        }
        return hits
    }

    @Test fun quietRoomSentenceWithThinkingPause() {
        val room = -66.0
        val audio = mix(noise(9000, room, 1), concat(silence(1000), speech(1800, -24.0, 2), silence(1300), speech(1200, -24.0, 3), silence(4700)))
        val hits = run(SpeechGate(), audio)
        assertEquals(listOf(SpeechGate.Event.START, SpeechGate.Event.END), hits.map { it.event })
        assertTrue("starts promptly: ${hits[0]}", hits[0].atMs in 1150..1550)
        // The 1.3 s pause inside the sentence keeps the turn open; the turn ends about 2 s after the last word.
        assertTrue("ends after the last word: ${hits[1]}", hits[1].atMs in 7000..7600)
    }

    @Test fun finishedSentenceEndsSooner() {
        val gate = SpeechGate()
        val audio = mix(noise(6000, -66.0, 4), concat(silence(800), speech(1500, -24.0, 5), silence(3700)))
        var hinted = false
        val hits = mutableListOf<Hit>()
        val packet = rate * 40 / 1000
        var i = 0
        while (i < audio.size) {
            val at = i * 1000 / rate
            if (!hinted && gate.mode == SpeechGate.Mode.TURN && at >= 2300 + 350) { gate.hintComplete(); hinted = true }
            val bytes = ByteArray(packet * 2)
            for (k in 0 until packet) { val v = audio[i + k].toInt(); bytes[k * 2] = v.toByte(); bytes[k * 2 + 1] = (v shr 8).toByte() }
            val e = gate.process(bytes, false)
            if (e != SpeechGate.Event.NONE) { hits += Hit(e, at + 40); if (e == SpeechGate.Event.START) gate.beginTurn(true) else gate.listen() }
            i += packet
        }
        assertEquals(listOf(SpeechGate.Event.START, SpeechGate.Event.END), hits.map { it.event })
        assertTrue("ends about 0.8 s after speech: ${hits[1]}", hits[1].atMs in 2900..3400)
    }

    /** Hands-free listening begins after a turn the wearer started with a hold, which teaches their level. */
    private fun knownWearer(): SpeechGate = SpeechGate().also { gate ->
        gate.beginTurn(false)
        run(gate, mix(noise(6000, -64.0, 12), concat(silence(500), speech(2500, -22.0, 13), silence(3000))))
        check(gate.mode == SpeechGate.Mode.LISTEN && gate.speechDb != null)
    }

    @Test fun crowdAloneNeverStartsATurn() {
        val hits = run(knownWearer(), mix(noise(20000, -66.0, 6), concat(silence(2000), babble(18000, -38.0, 7))))
        assertEquals(emptyList<Hit>(), hits)
    }

    @Test fun wearerIsHeardOverACrowdAndPausesDoNotSend() {
        val crowd = babble(16000, -38.0, 8)
        val wearer = concat(silence(5000), speech(1600, -20.0, 9), silence(1200), speech(1400, -20.0, 10), silence(6800))
        val hits = run(SpeechGate(), mix(noise(16000, -66.0, 11), crowd, wearer))
        assertEquals(listOf(SpeechGate.Event.START, SpeechGate.Event.END), hits.map { it.event })
        assertTrue("${hits[0]}", hits[0].atMs in 5100..5600)
        assertTrue("${hits[1]}", hits[1].atMs in 10900..11900)
    }

    @Test fun nearbyTalkerDoesNotStartOnceTheWearerIsKnown() {
        val gate = knownWearer()
        // Someone a meter away talks at a normal level.
        val hits = run(gate, mix(noise(10000, -64.0, 14), concat(silence(1000), speech(8000, -42.0, 15))))
        assertEquals(emptyList<Hit>(), hits)
    }

    @Test fun fanTurningOnIsIgnored() {
        val audio = concat(noise(3000, -66.0, 16), noise(12000, -44.0, 17))
        assertEquals(emptyList<Hit>(), run(SpeechGate(), audio))
    }

    @Test fun guideEchoDoesNotInterruptButTheWearerDoes() {
        val gate = SpeechGate()
        val echo = concat(silence(1000), speech(9000, -36.0, 18))
        val wearer = concat(silence(7000), speech(1500, -20.0, 19))
        val audio = mix(noise(12000, -64.0, 20), echo, wearer)
        val hits = run(gate, audio, playback = { it in 1000 until 10000 })
        assertEquals(SpeechGate.Event.BARGE_IN, hits.firstOrNull()?.event)
        assertTrue("barges in during the wearer's words: ${hits[0]}", hits[0].atMs in 7300..7900)
    }

    @Test fun guideEchoAloneNeverInterrupts() {
        val audio = mix(noise(16000, -64.0, 21), concat(silence(500), speech(15000, -33.0, 22)))
        assertEquals(emptyList<Hit>(), run(SpeechGate(), audio, playback = { it >= 500 }))
    }

    /** A live model's replies: three seconds each, with half a second of silence between them. */
    private val shortReplies = listOf(1000 until 4000, 4500 until 7500, 8000 until 11000)
    private fun replyEcho(seed: Int) = concat(silence(1000), speech(3000, -36.0, seed), silence(500),
        speech(3000, -36.0, seed + 1), silence(500), speech(3000, -36.0, seed + 2), silence(1000))

    @Test fun wearerInterruptsEarlyInAShortReply() {
        val gate = SpeechGate()
        val audio = mix(noise(12000, -64.0, 50), replyEcho(51), concat(silence(8100), speech(1500, -20.0, 54)))
        var onsetAt = -1
        val hits = run(gate, audio, playback = { at -> shortReplies.any { at in it } }, each = { at -> if (gate.onset && onsetAt < 0) onsetAt = at })
        assertEquals(SpeechGate.Event.BARGE_IN, hits.firstOrNull()?.event)
        // The first reply taught the echo, so the third needs only a short check before it can be interrupted.
        assertTrue("barges in during the third reply: ${hits[0]}", hits[0].atMs in 8300..9000)
        // A syllable inside the reply's first 200 ms falls in the echo check; the next one is an onset.
        assertTrue("the onset comes first: $onsetAt", onsetAt in 8100..8500 && onsetAt < hits[0].atMs)
    }

    @Test fun onsetComesWithinAFewSyllableFramesOfTheWearer() {
        val gate = SpeechGate()
        val audio = mix(noise(12000, -64.0, 57), replyEcho(51), concat(silence(9000), speech(1500, -20.0, 54)))
        var onsetAt = -1
        run(gate, audio, playback = { at -> shortReplies.any { at in it } }, each = { at -> if (gate.onset && onsetAt < 0) onsetAt = at })
        assertTrue("onset at $onsetAt", onsetAt in 9000..9200)
    }

    @Test fun shortRepliesAloneNeverInterruptOrSoundLikeAnOnset() {
        val gate = SpeechGate()
        var onsets = 0
        val hits = run(gate, mix(noise(12000, -64.0, 55), replyEcho(56)), playback = { at -> shortReplies.any { at in it } },
            each = { if (gate.onset) onsets++ })
        assertEquals(emptyList<Hit>(), hits)
        assertEquals(0, onsets)
    }

    @Test fun heldTurnWithoutSpeechEnds() {
        val gate = SpeechGate()
        gate.beginTurn(false)
        val hits = mutableListOf<Hit>()
        run(SpeechGate().also { it.beginTurn(false) }, noise(9000, -62.0, 23), onEvent = { hits += it })
        assertEquals(SpeechGate.Event.NO_SPEECH, hits.firstOrNull()?.event)
        assertTrue("${hits[0]}", hits[0].atMs in 7900..8200)
    }

    @Test fun aCoughIsDiscarded() {
        val g = SpeechGate()
        g.beginTurn(false)
        val hits = run(g, mix(noise(5000, -64.0, 24), concat(silence(1000), speech(180, -22.0, 25), silence(3800))))
        assertEquals(listOf(SpeechGate.Event.DISCARD), hits.map { it.event })
    }

    /** A one-word answer like "yes": about a quarter second of voice. */
    private fun shortAnswer(seed: Int) = mix(noise(4000, -66.0, seed), concat(silence(1000), speech(260, -24.0, seed + 1), silence(2740)))

    @Test fun aShortYesIsTooShortForAnOrdinaryTurn() {
        val events = run(knownWearer(), shortAnswer(40)).map { it.event }
        assertTrue("no turn is sent: $events", SpeechGate.Event.END !in events)
    }

    @Test fun aShortYesIsAnAnswerWhenOneIsExpected() {
        val gate = knownWearer().also { it.answers = true }
        assertEquals(listOf(SpeechGate.Event.START, SpeechGate.Event.END), run(gate, shortAnswer(40)).map { it.event })
    }

    @Test fun crowdAloneNeverStartsWhileAnAnswerIsExpected() {
        val gate = knownWearer().also { it.answers = true }
        assertEquals(emptyList<Hit>(), run(gate, mix(noise(20000, -66.0, 6), concat(silence(2000), babble(18000, -38.0, 7)))))
    }

    @Test fun preRollHoldsTheFirstSyllable() {
        val gate = SpeechGate()
        val hits = run(gate, mix(noise(3000, -66.0, 26), concat(silence(1000), speech(2000, -24.0, 27))))
        assertEquals(SpeechGate.Event.START, hits.first().event)
        assertEquals(gate.config.preRollMs * 32, gate.preRoll().size)
    }

    @Test fun loudGuideEchoInACrowdNeverInterrupts() {
        val gate = knownWearer()
        val audio = mix(noise(20000, -64.0, 30), babble(20000, -40.0, 31), concat(silence(1000), speech(18000, -26.0, 32)))
        assertEquals(emptyList<Hit>(), run(gate, audio, playback = { it in 1000 until 19000 }))
    }

    @Test fun wearerInterruptsALoudGuideInACrowd() {
        val gate = knownWearer()
        val audio = mix(noise(14000, -64.0, 33), babble(14000, -40.0, 34), concat(silence(1000), speech(12000, -30.0, 35)),
            concat(silence(8000), speech(1800, -18.0, 36)))
        val hits = run(gate, audio, playback = { it in 1000 until 13000 })
        assertEquals(SpeechGate.Event.BARGE_IN, hits.firstOrNull()?.event)
        assertTrue("${hits[0]}", hits[0].atMs in 8200..9300)
    }

    @Test fun manyTurnsInACrowdKeepWorking() {
        val gate = knownWearer()
        val parts = mutableListOf<DoubleArray>()
        repeat(4) { k -> parts += silence(3000); parts += speech(1500 + k * 300, -21.0, 40 + k); parts += silence(3500) }
        val wearer = concat(*parts.toTypedArray())
        val audio = mix(noise(wearer.size * 1000 / rate, -64.0, 50), babble(wearer.size * 1000 / rate, -39.0, 51), wearer)
        val hits = run(gate, audio)
        assertEquals(List(4) { listOf(SpeechGate.Event.START, SpeechGate.Event.END) }.flatten(), hits.map { it.event })
    }

    @Test fun unfinishedWordsWaitThroughALongPause() {
        val gate = SpeechGate()
        val audio = mix(noise(10000, -66.0, 60), concat(silence(800), speech(1400, -24.0, 61), silence(2600), speech(1200, -24.0, 62), silence(4000)))
        val hits = mutableListOf<Hit>()
        val packet = rate * 40 / 1000
        var i = 0
        var hinted = false
        while (i + packet <= audio.size) {
            val at = i * 1000 / rate
            // The transcript of the first half ends on "about": unfinished.
            if (!hinted && gate.mode == SpeechGate.Mode.TURN && at >= 2200 + 400) { gate.hint(false); hinted = true }
            val bytes = ByteArray(packet * 2)
            for (k in 0 until packet) { val v = audio[i + k].toInt(); bytes[k * 2] = v.toByte(); bytes[k * 2 + 1] = (v shr 8).toByte() }
            val e = gate.process(bytes, false)
            if (e != SpeechGate.Event.NONE) { hits += Hit(e, at + 40); if (e == SpeechGate.Event.START) gate.beginTurn(true) else gate.listen() }
            i += packet
        }
        assertEquals("$hits", listOf(SpeechGate.Event.START, SpeechGate.Event.END), hits.map { it.event })
        assertTrue("one turn for the whole sentence: $hits", hits[1].atMs in 7800..8400)
    }

    /** A soft-spoken wearer on a low-gain microphone path, with a crowd only 12 dB below them. */
    private fun quietWearer(): SpeechGate = SpeechGate().also { gate ->
        gate.beginTurn(false)
        run(gate, mix(noise(6000, -84.0, 70), concat(silence(500), speech(2500, -50.0, 71), silence(3000))))
        check(gate.mode == SpeechGate.Mode.LISTEN && gate.speechDb != null)
    }

    @Test fun quietWearerInACrowdTakesTurns() {
        val gate = quietWearer()
        val wearer = concat(silence(4000), speech(1800, -50.0, 72), silence(5200))
        val hits = run(gate, mix(noise(11000, -84.0, 73), babble(11000, -62.0, 74), wearer))
        assertEquals("$hits", listOf(SpeechGate.Event.START, SpeechGate.Event.END), hits.map { it.event })
    }

    @Test fun crowdNeverStartsForAQuietWearer() {
        val hits = run(quietWearer(), mix(noise(20000, -84.0, 75), babble(20000, -62.0, 76)))
        assertEquals(emptyList<Hit>(), hits)
    }
}
