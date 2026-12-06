package org.mochiapps.glasses.companion

import android.content.Context
import android.test.InstrumentationTestCase
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

@Suppress("DEPRECATION")
class GuideHistoryTest : InstrumentationTestCase() {
    private val ctx get() = instrumentation.context
    private val prefs get() = ctx.getSharedPreferences("companion",Context.MODE_PRIVATE)

    override fun setUp() {
        super.setUp()
        check(ctx.packageName.endsWith(".test"))
        ctx.deleteDatabase("guide-history.db")
        prefs.edit().clear().commit()
    }

    fun testBadgeSaveRequiresAnExplicitRequest() {
        assertTrue(requestsPeopleSave("Read Dana's badge and add them to my People to meet list. I'd like to follow up."))
        assertTrue(requestsPeopleSave("读一下姓名牌，然后加入待会面的人"))
        assertFalse(requestsPeopleSave("Read the badge. Who is here?"))
        assertFalse(requestsPeopleSave("Do not add this person to my People to meet list."))
        assertFalse(requestsPeopleSave("Show my People to meet list."))
    }

    fun testFirstPlanUsesRequestAsItsUnderlyingConversation() {
        val question="Recommend sessions about co-creation and add them to my plan"
        val fresh=GuideSession()
        assertEquals(question,fresh.planBaseCard { question })
        val previous=fresh.copy(card="Here are the options we discussed.")
        assertEquals(previous.card,previous.planBaseCard { question })
        val proposal=fresh.question("add_plan_sessions","7").copy(card=fresh.planBaseCard { question },planPrompt="Add this session?")
        assertEquals(question,proposal.clearQuestion().card)
        assertEquals("",proposal.clearQuestion().planPrompt)
    }

    fun testInterestChangesPreserveExistingPersonalContext() {
        val base="# Background\n"+"Detailed context, including exceptions. ".repeat(2500)+"\n- VR"
        val passage="I collaborate with Mei on tactile diagrams and want to hear her present.\nI prefer audio during demos, except when comparing layouts."
        val appended=editProfile(base,"add",passage,"")!!
        assertEquals(base+"\n\n"+passage,appended)
        assertEquals(appended,editProfile(appended,"add",passage,""))
        assertEquals(appended.replace("during demos","during live demos"),editProfile(appended,"update","during live demos","during demos"))
        assertNull(editProfile(appended,"remove","","Detailed context"))
        assertEquals(base.replace("- VR","")+ "\n\n"+passage,editProfile(appended,"remove","","- VR"))
        assertTrue(profileExcerpt(appended).length<7000)
        assertTrue(readProfile(appended,"during demos",0).contains(passage))
        assertEquals(base.replace("- VR","Spatial audio")+"\n\n"+passage,
            mergeProfileDraft(base,base.replace("- VR","Spatial audio"),appended))
    }

    fun testOnlySuccessfulOriginalSurvivesRetriesAndProcessRestart() {
        val jpeg=ByteArray(2_200_000) { (it%127).toByte() }
        val first=Results(ctx)
        val fail=first.append("thread","Slide","assistant","Turn left","Describe slide",retry=true)
        first.append("thread","Slide","user","Ready")
        val good=first.append("thread","Slide","assistant","Group A","Describe slide",jpeg=jpeg,replaces=fail)
        first.pinTurn(good,true)
        first.close()

        val saved=Results(ctx)
        assertEquals(listOf("Ready","Group A"),saved.turns("thread").map { it.text })
        assertTrue(saved.image(good)!!.contentEquals(jpeg))
        assertEquals(good,saved.savedTurns().single().id)
        saved.deleteImage(good)
        assertNull(saved.image(good))
        assertEquals(2,saved.turns("thread").size)
        saved.delete("thread")
        assertTrue(saved.savedTurns().isEmpty())
        saved.close()
    }

    fun testCollectionSavesCurrentReplyWithImageAndSeparateEditableNote() {
        val results=Results(ctx)
        try {
            val image=byteArrayOf(1,2,3)
            val target=results.append("current","TARDIS: tabletop augmented reality","assistant","A desktop AR toolkit.","Read poster",jpeg=image)
            results.append("other","An unrelated scan","assistant","Other reply","Read poster")
            assertEquals("Saved to Collection.",results.bookmarkRequest("bookmark this","current","Follow up with the authors"))
            val saved=results.savedTurns().single()
            assertEquals(target,saved.id)
            assertEquals("Follow up with the authors",saved.note)
            assertEquals("TARDIS: tabletop augmented reality",saved.title)
            assertEquals(target,results.collectionRecord("current",target)?.image)
            assertTrue(results.image(target)!!.contentEquals(image))
            val old=results.collectionRecord("current",target)!!
            assertTrue(results.saveCollection("current",target,"Ask about the evaluation"))
            results.titleCollection(old,"Stale title")
            assertFalse(results.collectionRecord("current",target)!!.hasSavedTitle)
            results.titleCollection(results.collectionRecord("current",target)!!,"TARDIS evaluation follow-up")
            assertEquals("TARDIS evaluation follow-up",results.savedTurns().single().title)
        } finally { results.close() }
    }

    fun testLibraryClearAndExportPreserveIndependentBookmarksAndIgnoreStaleTitles() {
        val results=Results(ctx)
        try {
            val a=results.append("thread","Schedule","assistant","First reply")
            val shot=results.append("thread","Poster","assistant","CAVE poster",action="Read poster",jpeg=byteArrayOf(4,5))
            results.saveCollection("thread",shot,"Follow up")
            results.updateSessionTitle("thread",a,"Outdated")
            assertFalse(results.record("thread")!!.title=="Outdated")
            results.updateSessionTitle("thread",shot,"Schedule and CAVE")
            assertEquals("Schedule and CAVE",results.record("thread")!!.title)
            val person=MeetPerson("Mira Chen","MoCHI Lab","poster","Accessible Poster Browsing")
            results.savePeople(listOf(person))
            results.clearLibrary(false)
            assertEquals(listOf(person),results.peopleToMeet())
            assertTrue(results.items.isEmpty())
            assertEquals(listOf(shot),results.turns("thread").map { it.id })
            val bytes=ByteArrayOutputStream()
            results.exportLibrary(bytes,true,emptyList())
            val files=mutableMapOf<String,ByteArray>()
            java.util.zip.ZipInputStream(bytes.toByteArray().inputStream()).use { zip ->
                while(true) { val file=zip.nextEntry ?: break; files[file.name]=zip.readBytes() }
            }
            assertTrue(files["images/$shot.jpg"]!!.contentEquals(byteArrayOf(4,5)))
            val manifest=JSONObject(String(files["library.json"]!!))
            assertEquals(person,MeetPerson.fromJson(manifest.getJSONArray("peopleToMeet").getJSONObject(0)))
            assertTrue(manifest.toString().contains("Follow up"))
            results.add("Guide","New","Keep this history")
            results.clearLibrary(true)
            assertTrue(results.peopleToMeet().isEmpty())
            assertTrue(results.savedTurns().isEmpty())
            assertNull(results.record("thread"))
            assertEquals("New",results.items.single().title)
        } finally { results.close() }
    }

    fun testPosterBookmarkSkipsIntroAndKeepsTheReferencedCapture() {
        val results=Results(ctx)
        try {
            val photo=results.append("thread","Demo","assistant","Visible result",GlassAction.Poster.label,byteArrayOf(4))
            val intro=results.append("thread","Guide","assistant","Let me look at the poster.")
            results.append("other","Other poster","assistant","Another result",GlassAction.Poster.label,byteArrayOf(5))
            results.bookmarkRequest("bookmark this","thread","Visit the authors",intro,GlassAction.Poster)
            assertEquals(photo,results.savedTurns().single().id)
            assertEquals("Visit the authors",results.collectionRecord("thread",photo)?.note)
            assertFalse(results.collectionRecord("thread",intro)!!.saved)
        } finally { results.close() }
    }

    fun testPeopleKeepTheirSourceAndNotesIndependentlyOfSessionHistory() {
        val results=Results(ctx)
        try {
            val shot=results.append("thread","People","assistant","Two participants",GlassAction.Scene.label,byteArrayOf(2,4))
            val person=MeetPerson("Morgan",note="Compare study methods",sourceTurn=shot)
            results.savePeople(listOf(person))
            results.clearLibrary(false)
            assertEquals(shot,results.peopleToMeet().single().sourceTurn)
            assertTrue(results.image(shot)!!.contentEquals(byteArrayOf(2,4)))
            val bytes=ByteArrayOutputStream()
            results.exportLibrary(bytes,true,emptyList())
            val files=mutableMapOf<String,ByteArray>()
            java.util.zip.ZipInputStream(bytes.toByteArray().inputStream()).use { zip ->
                while(true) {val item=zip.nextEntry ?: break;files[item.name]=zip.readBytes()}
            }
            assertTrue(files["images/$shot.jpg"]!!.contentEquals(byteArrayOf(2,4)))
            assertTrue(String(files["library.json"]!!).contains(person.note))
            results.updatePersonNote(person,"Ask about recruitment")
            assertEquals("Ask about recruitment",results.peopleToMeet().single().note)
            results.removePerson(person)
            assertNull(results.record("thread"))
        } finally { results.close() }
    }

    fun testVersionTwoSavedPosterKeepsLinkAndGetsAContentTitle() {
        val db=ctx.openOrCreateDatabase("guide-history.db",Context.MODE_PRIVATE,null)
        db.execSQL("CREATE TABLE sessions (id TEXT PRIMARY KEY,time INTEGER NOT NULL,action TEXT NOT NULL,title TEXT NOT NULL,text TEXT NOT NULL,pinned INTEGER NOT NULL DEFAULT 0)")
        db.execSQL("CREATE TABLE turns (id INTEGER PRIMARY KEY,session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,role TEXT NOT NULL,text TEXT NOT NULL,action TEXT NOT NULL DEFAULT '',image BLOB,retry INTEGER NOT NULL DEFAULT 0,interrupted INTEGER NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0)")
        db.execSQL("INSERT INTO sessions VALUES('old',0,'Guide','Question','A tabletop AR system.',0)")
        db.execSQL("INSERT INTO turns VALUES(9,'old','assistant','好，我先帮你看看。 这张海报介绍的是 TARDIS 桌面增强现实。','Read poster',X'01',0,0,1)")
        db.version=2
        db.close()
        val migrated=Results(ctx)
        try {
            assertTrue(migrated.peopleToMeet().isEmpty())
            val item=migrated.savedTurns().single()
            assertTrue(item.title.contains("TARDIS"))
            assertEquals(9L,migrated.collectionRecord("old",9)?.image)
            assertTrue(migrated.saveCollection("old",9,"Contact the teams"))
            assertEquals("Contact the teams",migrated.savedTurns().single().note)
        } finally { migrated.close() }
    }

    fun testHistoryHasNoAutomaticEviction() {
        val saved=Results(ctx)
        val first=saved.add("Guide","First","An early reading").id
        repeat(103) { saved.add("Guide","Turn "+it,"Text") }
        assertEquals(104,saved.items.size)
        assertEquals("An early reading",saved.turns(first).single().text)
        saved.close()
    }

    fun testExpiredWindowAndPromotedConversationRestoreDifferently() {
        val expired=GuideSession(oneShot=true,until=1).question("retake","Read poster",1)
        expired.persist(prefs)
        assertNull(GuideSession.restore(prefs))
        val open=expired.copy(oneShot=false,until=0)
        open.persist(prefs)
        assertEquals(open,GuideSession.restore(prefs))
        assertFalse(open.clearQuestion().ticket==open.ticket)
    }

    fun testImageAppearsOnlyInTheRequestedVisualTurn() {
        val requests=mutableListOf<JSONObject>()
        val gateway=Guide(transport={ _,body ->
            requests.add(body)
            val answer=if (body.has("response_format")) """{"title":"Chart","text":"Two groups","retry":false}"""
                else "Would you like the slide or the poster?"
            JSONObject().put("choices",JSONArray().put(JSONObject().put("message",JSONObject().put("content",answer))))
        })
        runBlocking {
            gateway.describe(byteArrayOf(1,2,3),GlassAction.Slide,"Read this chart")
            val turns=listOf(HistoryTurn(7,"assistant","Two groups","Describe slide",true,false,false,false))
            val reply=gateway.ask("What did we see?","Short replies",false,turns,false,listOf("read_saved_image"))
            assertEquals("",reply.tool) // Plain speech alone cannot arm a gesture.
        }
        assertTrue(requests[0].toString().contains("image_url"))
        assertFalse(requests[1].toString().contains("image_url"))
        assertTrue(requests[1].getJSONArray("messages").toString().contains("Saved photo 7"))
        assertFalse(requests[1].getBoolean("store"))
    }

    fun testPracticeRetakeIsReplacedBySamplePoster() {
        val retry=practiceReading(GlassAction.Poster,ReplyLanguage.English,retake=true)
        assertTrue(retry.getBoolean("retry"))
        val result=practiceReading(GlassAction.Poster,ReplyLanguage.English)
        assertFalse(result.getBoolean("retry"))
        assertTrue(result.getString("text").contains("Poster 12"))
    }
}
