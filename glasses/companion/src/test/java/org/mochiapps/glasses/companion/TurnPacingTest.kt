package org.mochiapps.glasses.companion

import org.junit.Assert.assertEquals
import org.junit.Test

/** How the live transcript paces a hands-free turn: finished (true), unfinished (false), unclear (null). */
class TurnPacingTest {
    @Test fun finishedRequests() {
        for (t in listOf("What sessions are happening right now?", "Describe the poster for me.", "Yes.", "No!",
            "What is this poster about?", "Where is the author?", "Thanks, that's all for now."))
            assertEquals(t, true, soundsComplete(t) ?: true)
        assertEquals(true, soundsComplete("Describe the poster for me."))
        assertEquals(true, soundsComplete("Yes."))
    }

    @Test fun unfinishedRequests() {
        for (t in listOf("Can you find me a session about?", "Can you find me a session about", "Tell me about the",
            "I want to go to the session and", "Find the room for...", "Read the poster,", "Add it to my plan because"))
            assertEquals(t, false, soundsComplete(t))
    }

    @Test fun unclearWithoutPunctuation() {
        assertEquals(null, soundsComplete("Describe the poster"))
        assertEquals(null, soundsComplete("What is this about?"))
        assertEquals(null, soundsComplete(""))
    }
}
