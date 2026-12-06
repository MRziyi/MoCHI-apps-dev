package org.mochiapps.glasses.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReadingContextTest {
    private fun turn(id: Long, role: String, text: String) = HistoryTurn(id, role, text, "", false, false, false, false)

    @Test fun aReadingSeesOnlyTheLastFewTurnsLabeledAsNotInThePhoto() {
        val turns = listOf(
            turn(1, "user", "Guide me to the bathroom."),
            turn(2, "assistant", "There is an open doorway to your right."),
            turn(3, "event", "Note: the Visual assistant has ended."),
            turn(4, "user", "What sessions are on now?"),
            turn(5, "assistant", "Two paper sessions are on."),
            turn(6, "user", "Thanks."),
            turn(7, "user", "Read the screen and summarize the chat."))
        val text = readingContext(turns)
        assertTrue(text.startsWith("Recent conversation, only for resolving references"))
        assertTrue("It is not in the photo" in text)
        assertFalse("the oldest turns stay out", "bathroom" in text || "doorway" in text)
        assertFalse("notes are not conversation", "Note:" in text)
        assertEquals(READING_TURNS, text.lines().count { it.startsWith("Attendee: ") || it.startsWith("Guide: ") })
        assertTrue(text.trimEnd().endsWith("Attendee: Read the screen and summarize the chat."))
    }

    @Test fun noTurnsNoContext() = assertEquals("", readingContext(emptyList()))
}
