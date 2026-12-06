package org.mochiapps.glasses.companion

import android.test.InstrumentationTestCase
import org.mochiapps.glasses.shared.InteractionSound.Kind

@Suppress("DEPRECATION")
class SoundFeedbackTest : InstrumentationTestCase() {
    private val guide = GuideSession(card = "Would you like to keep this reading?")
    private val shot = guide.copy(oneShot = true, until = 5000L)

    fun testSameWaitingCueAcrossGuideAndCaptureBoundary() {
        fun cue(session: GuideSession?, now: Long) = session.feedbackCue(MicPhase.Idle, false, false, true, now)
        assertEquals(Kind.WAITING, cue(guide, 5000L))
        assertEquals(Kind.WAITING, cue(shot, 4999L))
        assertNull(cue(shot, 5000L))
        assertNull(cue(shot.copy(until = 0L), 100L))
        assertNull(cue(null, 100L))
        assertNull(cue(GuideSession(), 100L))
        assertEquals(Kind.WAITING, cue(shot.copy(oneShot = false, until = 0L), 9000L))
    }

    fun testCaptureAndSpeechTakePrecedenceOverPassiveCues() {
        for (session in listOf(guide, shot)) {
            assertEquals(Kind.WORKING, session.feedbackCue(MicPhase.Idle, false, true, true, 100L))
            assertEquals(Kind.RECOGNIZING, session.feedbackCue(MicPhase.Transcribing, false, false, true, 100L))
            assertNull(session.feedbackCue(MicPhase.Idle, false, false, false, 100L))
            assertNull(session.feedbackCue(MicPhase.Idle, true, true, true, 100L))
            for (phase in listOf(MicPhase.Starting, MicPhase.Recording))
                assertNull(session.feedbackCue(phase, false, true, true, 100L))
        }
    }
}
