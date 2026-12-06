package org.mochiapps.glasses.companion

import android.test.InstrumentationTestCase
import org.json.JSONObject

@Suppress("DEPRECATION")
class ConferenceScheduleTest : InstrumentationTestCase() {
    fun testOfficialFeedRetainsWallTimeAndPublishedHierarchy() {
        val feed = JSONObject("""
            {
              "conference":{"id":1,"name":"Conference","shortName":"CONF","year":2026,"timeZoneName":"Europe/Brussels"},
              "timeSlots":[{"id":4,"startDate":1776069000000,"endDate":1776074400000}],
              "rooms":[{"id":8,"name":"Room A"}],
              "floors":[{"id":2,"name":"Floor 1","roomIds":[8]}],
              "contentTypes":[{"id":5,"name":"Workshop","displayName":"Workshops"},{"id":6,"name":"Paper","duration":15}],
              "sessions":[{"id":10,"name":"Opening","typeId":5,"roomId":8,"timeSlotId":4,"contentIds":[20]}],
              "events":[{"id":11,"name":"Reception","startDate":1776103200000}],
              "people":[{"id":30,"firstName":"Mira","lastName":"Chen"}],
              "contents":[
                {"id":20,"typeId":6,"title":"Example paper","abstract":"A short abstract.",
                 "authors":[{"personId":30}],
                 "addons":{"doi":{"name":"doi","title":"Open in ACM DL","type":"doiLink","url":"https://doi.org/10.0000/example"}}},
                {"id":21,"typeId":6,"title":"Unscheduled paper"}
              ]
            }
        """)
        val schedule = ConferenceSync(instrumentation.context).parse(feed,0)
        val session = schedule.items.single { it.title=="Opening" }
        val paper = schedule.items.single { it.title=="Example paper" }
        assertEquals("08:30",session.time)
        assertEquals("Workshops",session.topic)
        assertEquals("Floor 1",session.venueDetails)
        assertEquals(session.id,paper.parentId)
        assertEquals(listOf("Mira Chen"),paper.authors)
        assertEquals("A short abstract.",paper.description)
        assertEquals("Open in ACM DL",paper.links.single().first)
        assertTrue(schedule.items.any { it.title=="Reception" })
        val unscheduled=schedule.items.single { it.title=="Unscheduled paper" }
        assertEquals("Unscheduled",schedule.dates[unscheduled.day])
    }

    fun testPlanGroupsLegacyPresentationIdsUnderTheirSession() {
        val session=ProgramItem("session",0,"08:00","Session","Room","Papers")
        val first=session.copy(id="paper-one",parentId=session.id,isPresentation=true)
        val second=first.copy(id="paper-two")
        val unscheduled=first.copy(id="another-paper",parentId=null)
        val entries=listOf(session,first,second,unscheduled)
        val oldIds=setOf(first.id,second.id,unscheduled.id,"another-conference")
        assertEquals(listOf(session),entries.planSessions(oldIds))
        val updated=entries.updatedPlan(oldIds,session.id,add=true)
        assertTrue(session.id in updated)
        assertFalse(first.id in updated)
        assertFalse(second.id in updated)
        assertTrue("another-conference" in updated)
        assertTrue(entries.planSessions(entries.updatedPlan(oldIds,session.id,add=false)).isEmpty())
    }

    fun testOverlappingAddKeepsBothAndExplicitReplacementRemovesOnlyNamedSession() {
        val old=ProgramItem("old",0,"11:15","AI in Work and Expertise","A","Papers",endTime="12:45")
        val other=old.copy(id="other",title="Other plenary")
        val new=old.copy(id="new",title="AI Governance and Accountability")
        val program=listOf(old,other,new)
        val current=setOf(old.id,other.id)
        val additions=proposePlan(program.planSessions(current),listOf(new))
        assertEquals(2,additions.conflicts.size)
        assertEquals(setOf(old.id,other.id,new.id),program.applyPlanChange(current,emptyList(),additions.available))
        assertEquals(setOf(other.id,new.id),program.applyPlanChange(current,listOf(old),listOf(new)))
    }

    fun testProposalFlagsExistingAndNewConflictsButAllowsAdjacentSessions() {
        val existing=ProgramItem("booked",0,"08:00","Booked","Room","Papers",endTime="09:00")
        val clash=existing.copy(id="clash",time="08:30",endTime="09:30")
        val next=existing.copy(id="next",time="09:00",endTime="09:45")
        val clashWithinProposal=existing.copy(id="later-clash",time="09:15",endTime="10:00")
        val tomorrow=existing.copy(id="tomorrow",day=1,time="08:30",endTime="09:30")
        val proposal=proposePlan(listOf(existing),listOf(clash,next,clashWithinProposal,tomorrow))
        assertEquals(listOf(clash,next,clashWithinProposal,tomorrow),proposal.available)
        assertEquals(listOf(clash to existing,next to clash,clashWithinProposal to clash,clashWithinProposal to next),proposal.conflicts)
    }

    fun testProgramSearchRanksAuthorInstitutionAndMultipleInterests() {
        val vr=ProgramItem("session-vr",0,"10:00","Spatial tools","Room A","Papers")
        val matched=vr.copy(id="paper-vr",title="Virtual reality and co creation",authors=listOf("Sam Smith · Carnegie Mellon University"),
            parentId=vr.id,isPresentation=true)
        val other=vr.copy(id="session-other",title="Research forum")
        val otherPaper=matched.copy(id="paper-other",title="Virtual reality displays",authors=listOf("Another Institution"),parentId=other.id)
        val program=listOf(other,otherPaper,vr,matched)
        assertEquals(listOf(vr),rankProgramSessions(program,"CMU"))
        assertEquals(listOf(vr,other),rankProgramSessions(program,"VR | CMU | co-creation"))
        assertEquals(listOf(vr),rankProgramSessions(program,"Carnegie Mellon University"))
        assertTrue(programDetails(program,"CMU").contains("Sam Smith"))
    }

    fun testProgramDetailsReturnsCreditsOnDemand() {
        val related=ProgramItem("paper-1",0,"10:00","Accessible Posters","Room A","Papers",
            authors=listOf("Mira Chen","Sam Smith"),presenters=listOf("Mira Chen"),parentId="session")
        val other=related.copy(id="paper-2",title="Other Paper",authors=listOf("Nora King"),presenters=emptyList())
        val full=programDetails(listOf(related,other),"paper-1")
        assertTrue(full.contains("Mira Chen, Sam Smith"))
        assertFalse(full.contains("Nora King"))
        assertTrue(programDetails(listOf(related,other),"Mira Chen").contains("Accessible Posters"))
    }

    fun testVoiceConfirmationRequiresAnExplicitAffirmativeTranscript() {
        assertTrue(explicitGuideConfirmation("Yes, please."))
        assertTrue(explicitGuideConfirmation("确认。"))
        assertFalse(explicitGuideConfirmation("No, please don't."))
        assertFalse(explicitGuideConfirmation("Did you say yes?"))
        assertFalse(explicitGuideConfirmation(null))
        assertTrue(explicitGuideDenial("No, thank you."))
        assertTrue(explicitGuideDenial("不加。"))
        assertFalse(explicitGuideDenial("No, what time is it?"))
    }

    fun testMandarinReplyDetectionIncludesMixedReplies() {
        assertTrue(mandarinReply("你好，欢迎参加 CHI。"))
        assertFalse(mandarinReply("Welcome to CHI."))
        assertFalse(mandarinReply("これは日本語です。"))
    }
}
