package org.mochiapps.glasses.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceAnswerTest {
    @Test fun wholeAnswersAreDecidedOnThePhone() {
        for (yes in listOf("Yes", "yeah please", "Okay, go ahead.", "do it", "that's right", "sure thanks", "确认", "好的"))
            assertEquals(yes, true, shortVoiceAnswer(yes))
        for (no in listOf("No", "no thanks", "not now", "don't", "never mind", "cancel", "不要", "算了"))
            assertEquals(no, false, shortVoiceAnswer(no))
    }

    @Test fun anythingElseGoesToTheGuide() {
        for (other in listOf("Okay, what is this?", "No, wait, read it again", "Can you read my screen now?",
                "yes no", "okay stop", "Stop the visual assistant and tell me the time", ""))
            assertEquals(other, null, shortVoiceAnswer(other))
    }

    @Test fun anEndedVisualSessionIsANoteThatTheRequestIsDone() {
        val note = visualEndedNote("Okay, end this visual assistant session.")
        assertTrue(note.startsWith("Note: the Visual assistant has ended"))
        assertTrue("request is complete" in note && "use look" in note)
    }
}
