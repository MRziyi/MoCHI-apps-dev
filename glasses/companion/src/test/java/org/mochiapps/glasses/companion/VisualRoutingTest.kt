package org.mochiapps.glasses.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The camera works two ways: one look, or the one Visual assistant with a goal. */
class VisualRoutingTest {
    private val live = GuideDecision("", "start_visual_assistant", "Read the poster")

    @Test fun naming_the_assistant_starts_it_without_a_goal() {
        for (command in listOf("启用 Visual Assistant", "不，我的意思是启用Visual Agent。", "Open the vision agent", "打开视觉助手")) {
            assertEquals("", visualGoal(command))
            val routed = routeVisualTool(GuideDecision("", "update_profile", "Watch the scene"), command)
            assertEquals("start_visual_assistant", routed.tool)
            assertEquals("", routed.argument)
        }
        assertEquals("Find a tissue box", visualGoal("Find a tissue box"))
    }

    @Test fun one_question_about_a_poster_is_one_look() {
        for (said in listOf("帮我看看这个 poster 的内容", "用视觉助手解释这张海报的内容", "")) {
            val routed = routeVisualTool(live, said)
            assertEquals(said, "look", routed.tool)
            assertEquals(said, "poster", routed.focus)
        }
    }

    @Test fun ongoing_goals_stay_live_with_their_goal_and_person() {
        val walk = routeVisualTool(live.copy(argument = "Tell me about posters that match my interests as I walk"), "Tell me about posters that match my interests as I walk")
        assertEquals("start_visual_assistant", walk.tool)
        assertTrue(walk.argument.contains("posters"))
        val next = routeVisualTool(live.copy(argument = "我看完了，请再带我找下一张海报。"), "我看完了，请再带我找下一张海报。")
        assertEquals("start_visual_assistant", next.tool)
        val person = routeVisualTool(live.copy(argument = "Find Dana Lee", watchFor = "Dana Lee"), "Can you find Dana Lee for me")
        assertEquals("start_visual_assistant", person.tool)
        assertEquals("Dana Lee", person.watchFor)
    }

    @Test fun a_look_focus_picks_the_reading_or_leaves_it_to_the_photo() {
        assertEquals(GlassAction.Poster, lookFocus("poster"))
        assertEquals(GlassAction.Person, lookFocus("people"))
        assertEquals(GlassAction.Slide, lookFocus("slide"))
        assertNull(lookFocus("auto"))
        assertEquals("Look", captureLabel(null))
        assertTrue(isCaptureLabel("Look") && isCaptureLabel(GlassAction.Poster.label) && !isCaptureLabel("Visual assistant"))
    }
}
