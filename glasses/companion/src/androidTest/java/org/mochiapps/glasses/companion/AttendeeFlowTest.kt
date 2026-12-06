package org.mochiapps.glasses.companion

import android.content.Context
import android.graphics.*
import android.test.InstrumentationTestCase
import kotlinx.coroutines.*
import java.io.ByteArrayOutputStream

@Suppress("DEPRECATION")
class AttendeeFlowTest : InstrumentationTestCase() {
    private fun standalone(body:suspend (PhoneRuntime,android.content.SharedPreferences)->Unit) = runBlocking {
        withContext(Dispatchers.Main) {
            val ctx=instrumentation.context
            check(ctx.packageName.endsWith(".test"))
            val app=PhoneRuntime.get(ctx)
            if(app.wizard.active) app.wizard.finish()
            val prefs=ctx.getSharedPreferences("companion",Context.MODE_PRIVATE)
            val original=prefs.getStringSet("plan",emptySet()).orEmpty().toSet()
            val debug=app.localDebug
            val oldMode=app.phoneOnly
            app.selectDevice(true)
            app.endSession()
            app.eyewear.fixtureIdentity("")
            app.changeDebug(true)
            prefs.edit().putStringSet("plan",emptySet()).commit()
            app.openComposer()
            val id=app.session!!.id
            try { withTimeout(14000) { body(app,prefs) } }
            finally {
                app.endSession();app.results.delete(id);app.changeDebug(debug);app.selectDevice(oldMode)
                prefs.edit().putStringSet("plan",original).commit()
            }
        }
    }

    fun testFinishingSilentInputDoesNotQualifyAsAQuestion() {
        val gate = VoiceActivity()
        repeat(40) { gate.observe(ByteArray(640)) }
        assertFalse(gate.hasInput)
        val speech = ByteArray(640) { i -> if (i % 4 == 1) 9 else 0 }
        gate.observe(speech)
        assertFalse(gate.hasInput)
        repeat(4) { gate.observe(speech) }
        repeat(80) { gate.observe(ByteArray(640)) }
        assertTrue(gate.hasInput)
    }

    fun testEndedHandsetSessionRemovesTheCard() = standalone { app,_ ->
        app.execute("what is my plan","Write")
        while(app.working.isNotEmpty()) delay(20)
        assertNotNull(app.visiblePhoneCard)
        app.cancelInteraction()
        assertNull(app.session)
        assertNull(app.visiblePhoneCard)
    }

    fun testStandaloneGuideCanSearchAndConfirmOrCancelPlanChanges() = standalone { app,prefs ->
        assertFalse(app.usingGlasses)
        assertTrue(app.guideAvailable)
        app.execute("search for Mira Chen","Write")
        while(app.working.isNotEmpty()) delay(20)
        assertTrue(app.session!!.card.contains("Accessible Poster Browsing"))
        fun plan()=prefs.getStringSet("plan",emptySet()).orEmpty()
        suspend fun request(text:String):String {
            app.execute(text,"Write")
            while(!app.session!!.hasDecision) delay(20)
            assertFalse(app.guideNeedsGlassesDecision)
            return app.session!!.ticket
        }
        val add=request("add to plan Accessible Poster Browsing")
        assertTrue(plan().isEmpty())
        app.hudConfirm(add)
        assertEquals(setOf("poster"),plan())
        val remove=request("remove from plan Accessible Poster Browsing")
        app.hudEnd(remove)
        app.hudConfirm(remove)
        assertEquals(setOf("poster"),plan())
        app.hudConfirm(request("remove from plan Accessible Poster Browsing"))
        assertTrue(plan().isEmpty())
        assertTrue(app.voiceMessage.contains("Removed"))
    }

    fun testPhoneHudCanUseTheOriginalWithoutClosingTheThread() = standalone { app,prefs ->
        val bitmap=Bitmap.createBitmap(360,480,Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.BLACK)
        val jpeg=ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG,90,it) }.toByteArray()
        bitmap.recycle()
        val session=app.session!!
        val textOnly=prefs.getBoolean("text_only",false)
        prefs.edit().putBoolean("text_only",false).apply()
        try {
            app.interpretCapture(session,jpeg,GlassAction.Slide,"Read this slide",0,true,false,false)
            val prompt=app.displayedPhoneCard
            assertEquals("Align photo",prompt.title)
            assertEquals(app.session!!.ticket,prompt.ticket)
            app.hudEnd(prompt.ticket)
            while(app.working.isNotEmpty()) delay(25)
            assertEquals(session.id,app.session?.id)
            val kept=app.results.turns(session.id).single { it.role=="assistant" && !it.retry }
            assertTrue(app.results.image(kept.id)!!.contentEquals(jpeg))
            assertFalse(app.results.turns(session.id).any { it.retry })
        } finally { prefs.edit().putBoolean("text_only",textOnly).apply() }
    }

    fun testPeopleUseSharedCaptureAndHudConfirmationWithTheSelectedPhotoAndNotes() = standalone { app,prefs ->
        val session=app.session!!
        val jpeg=ByteArrayOutputStream().also { out ->
            val bitmap=Bitmap.createBitmap(80,60,Bitmap.Config.ARGB_8888)
            bitmap.compress(Bitmap.CompressFormat.JPEG,90,out);bitmap.recycle()
        }.toByteArray()
        val priorMode=prefs.getBoolean("text_only",false)
        val people=listOf(MeetPerson("Mira Chen","MoCHI Lab","poster",note="Compare our studies"),
            MeetPerson("Person on the right",note="Ask about the panel"))
        prefs.edit().putBoolean("text_only",false).apply()
        try {
            app.interpretCapture(session,jpeg,GlassAction.Person,"Who is here?",0,true,false,false)
            val row=app.results.turns(session.id).single { it.action==GlassAction.Person.label }
            assertTrue(row.hasImage)
            assertNotNull(app.visiblePhoneCard?.thumbnail)
            app.proposePeople(people,row.id)
            assertEquals("meet_person",app.session!!.pending)
            assertTrue(app.visiblePhoneCard!!.body.contains("Compare our studies"))
            app.hudEnd(app.session!!.ticket)
            assertFalse(app.results.peopleToMeet().any { it.name==people.first().name })
            app.proposePeople(people,row.id)
            app.hudConfirm(app.session!!.ticket)
            while(app.results.peopleToMeet().none { it.name==people.first().name }) delay(20)
            val saved=app.results.peopleToMeet().single { it.name=="Mira Chen" }
            assertEquals("Accessible Poster Browsing",saved.sessionTitle)
            assertEquals(row.id,saved.sourceTurn)
            assertEquals("Compare our studies",saved.note)
            assertTrue(app.results.image(saved.sourceTurn)!!.contentEquals(jpeg))
            assertTrue(prefs.getStringSet("plan",emptySet()).orEmpty().isEmpty())
        } finally {
            people.forEach(app.results::removePerson)
            prefs.edit().putBoolean("text_only",priorMode).apply()
        }
    }

    fun testEverySingleCaptureSendsOnePhotoToTheVisionEndpoint() = runBlocking {
        var calls=0
        var expected=""
        val guide=Guide(transport={path,request ->
            calls++
            assertEquals("/v1/chat/completions",path)
            val messages=request.getJSONArray("messages")
            val parts=messages.getJSONObject(messages.length()-1).getJSONArray("content")
            assertEquals(2,parts.length())
            // Posters and slides go at full resolution, so small print such as the author line stays legible.
            assertEquals(expected,parts.getJSONObject(1).getJSONObject("image_url").getString("detail"))
            org.json.JSONObject("""{"choices":[{"message":{"content":"{\"title\":\"Reading\",\"text\":\"Observed.\",\"retry\":false}"}}]}""")
        })
        for(action in GlassAction.entries) {
            expected=if(action==GlassAction.Poster || action==GlassAction.Slide) "original" else "high"
            assertEquals("Observed.",guide.describe(byteArrayOf(1),action,"Read this").getString("text"))
        }
        assertEquals(GlassAction.entries.size,calls)
    }
}

@Suppress("UNCHECKED_CAST")
internal fun Eyewear.fixtureIdentity(name:String) {
    val field=Eyewear::class.java.getDeclaredField("identity\$delegate").apply { isAccessible=true }
    (field.get(this) as androidx.compose.runtime.MutableState<String>).value=name
}
