package org.mochiapps.glasses.companion

import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import androidx.compose.runtime.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

internal data class Conference(val id: String, val name: String, val shortName: String, val year: Int, val timeZone: String = "UTC")
internal data class Schedule(val event: Conference, val dates: List<String>, val items: List<ProgramItem>, val synced: Long)

private fun JSONArray.objects() = (0 until length()).mapNotNull { optJSONObject(it) }

/** Official SIGCHI External App feeds. User tokens are scoped to api.sigchi.org and kept in memory. */
internal class ConferenceSync(context: Context) {
    private val file = AtomicFile(File(context.filesDir,"conference-program.json"))
    private val prefs = context.getSharedPreferences("companion",Context.MODE_PRIVATE)
    private val lock = Mutex()
    var events by mutableStateOf(emptyList<Conference>()); private set
    var schedule by mutableStateOf<Schedule?>(null); private set
    var busy by mutableStateOf(false); private set
    /** Replace the in-memory program with the recorded demo scenario until the next restore or sync. */
    fun useDemo(demo: Schedule) { schedule = demo; message = "Demo program loaded." }
    var message by mutableStateOf(""); private set
    private var token: String? = null
    val configured get() = BuildConfig.SIGCHI_CLIENT.isNotBlank() && BuildConfig.SIGCHI_HOST.isNotBlank()
    private fun event(j: JSONObject) = Conference(j.getString("id"),j.getString("name"),j.getString("shortName"),j.getInt("year"),j.optString("timeZoneName","UTC"))
    private fun request(url: String, credential: String? = null): String {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.instanceFollowRedirects=false; c.connectTimeout=10000; c.readTimeout=30000
            if (credential!=null) {
                require(c.url.host=="api.sigchi.org")
                c.requestMethod="POST"; c.doOutput=true
                c.setRequestProperty("Sigchi-User-Token",credential)
                // SIGCHI registration and redirect values belong to the existing server integration.
                c.setRequestProperty("Public-App-Signature","client: ${BuildConfig.SIGCHI_CLIENT}, app: CHI4U")
                c.setRequestProperty("Content-Type","application/json")
                c.outputStream.use { it.write("""{"lastSyncDate":0}""".toByteArray()) }
            }
            check(c.responseCode in 200..299) { "SIGCHI returned HTTP ${c.responseCode}." }
            return c.inputStream.bufferedReader().use { it.readText() }
        } finally { c.disconnect() }
    }
    internal fun parse(j: JSONObject, stamp: Long): Schedule {
        val meta=j.getJSONObject("conference")
        val event=event(meta)
        // SIGCHI encodes venue-local wall time in its public feed. Read those clock fields as UTC,
        // as the official external-app example does, to avoid shifting the displayed schedule.
        val zone=ZoneOffset.UTC
        fun list(key: String) = j.optJSONArray(key)?.objects().orEmpty()
        fun index(key: String) = list(key).associateBy { it.getString("id") }
        fun ids(item: JSONObject, key: String): List<String> {
            val array=item.optJSONArray(key) ?: return emptyList()
            return (0 until array.length()).mapNotNull { i -> array.optString(i).takeUnless { it.isBlank() || it=="null" } }
        }
        fun text(item: JSONObject?, key: String) =
            if (item == null || item.isNull(key)) "" else item.optString(key).trim()
        val slots=index("timeSlots")
        val rooms=index("rooms")
        val types=index("contentTypes")
        val contents=index("contents")
        val people=index("people")
        val tracks=index("tracks")
        val awards=index("recognitions")
        val floors=buildMap {
            for (floor in list("floors")) for (room in ids(floor,"roomIds")) put(room,text(floor,"name"))
        }
        fun names(personIds: List<String>) = personIds.mapNotNull { id ->
            people[id]?.let { person -> listOf("firstName","middleInitial","lastName").map { text(person,it) }
                .filter { it.isNotBlank() }.joinToString(" ").takeIf { it.isNotBlank() } }
        }
        fun category(item: JSONObject) = types[text(item,"typeId")]?.let {
            text(it,"displayName").ifBlank { text(it,"name") }
        }.orEmpty()
        val entries = list("sessions").map { it to slots[text(it,"timeSlotId")] } +
            list("events").map { it to it }
        val days=mutableListOf<String>()
        val items=mutableListOf<ProgramItem>()
        val date=DateTimeFormatter.ofPattern("MMM d, yyyy",java.util.Locale.US).withZone(zone)
        val clock=DateTimeFormatter.ofPattern("HH:mm").withZone(zone)
        fun time(value: Long) = if (value>0) clock.format(Instant.ofEpochMilli(value)) else ""
        val linked=mutableSetOf<String>()
        for ((entry,slot) in entries.sortedBy { (_, slot) -> slot?.optLong("startDate")?.takeIf { it>0 } ?: Long.MAX_VALUE }) {
            val sid=entry.getString("id")
            val id="acm-${event.id}-$sid"
            val start=slot?.optLong("startDate") ?: 0L
            val end=slot?.optLong("endDate") ?: 0L
            val day=if(start>0) date.format(Instant.ofEpochMilli(start)) else "Unscheduled"
            if(day !in days) days.add(day)
            val dayIndex=days.indexOf(day)
            val roomId=text(entry,"roomId")
            val room=rooms[roomId]
            val place=text(room,"name")
            val venue=listOf(floors[roomId].orEmpty(),text(room,"note")).filter { it.isNotBlank() }.joinToString(" · ")
            items.add(ProgramItem(id,dayIndex,time(start),text(entry,"name"),place,category(entry).ifBlank { "Other" },
                endTime=time(end),description=text(entry,"description"),chairs=names(ids(entry,"chairIds")),
                presenters=names(ids(entry,"presenterIds")),venueDetails=venue,links=programLinks(entry),
                officialSessionUrl=if(entry.has("timeSlotId") && sid.all(Char::isDigit))
                    "https://programs.sigchi.org/${Uri.encode(event.shortName.lowercase())}/${event.year}/my-schedule/session/$sid"
                else ""))
            var offset=0L
            for(cid in ids(entry,"contentIds")) {
                val child=contents[cid] ?: continue
                linked.add(cid)
                val duration=child.optInt("durationOverride",types[text(child,"typeId")]?.optInt("duration") ?: 0).coerceAtLeast(0)
                val at=if(start>0) start+offset else 0L
                items.add(contentItem(child,"$id-$cid",dayIndex,time(at),place,id,
                    if(at>0 && duration>0) time(at+60000L*duration) else "",category(child),venue,people,tracks,awards))
                if (!entry.optBoolean("isParallelPresentation")) offset+=60000L*duration
            }
        }
        val unscheduled = contents.filterKeys { it !in linked }.values
        if (unscheduled.isNotEmpty()) {
            if ("Unscheduled" !in days) days.add("Unscheduled")
            for (child in unscheduled) items.add(contentItem(child,"acm-${event.id}-content-${child.getString("id")}",
                days.indexOf("Unscheduled"),"","",null,"",category(child),"",people,tracks,awards))
        }
        check(items.isNotEmpty()) { "This program has no entries." }
        return Schedule(event,days,items,stamp)
    }

    private fun programLinks(item: JSONObject): List<Pair<String,String>> =
        (item.optJSONArray("addons")?.objects() ?: item.optJSONObject("addons")?.let { addons ->
            addons.keys().asSequence().mapNotNull { addons.optJSONObject(it) }.toList()
        }.orEmpty()).mapNotNull { addon ->
            val url=addon.optString("url")
            if (Uri.parse(url).scheme !in setOf("https","http")) null
            else addon.optString("title",addon.optString("name","More information")).let { title ->
                if (addon.optString("type")=="doiLink") title.ifBlank { "Open in ACM Digital Library" }
                else addon.optString("name","Open program link").ifBlank { "Open program link" }
            } to url
        }

    private fun contentItem(child: JSONObject,id: String,day: Int,time: String,place: String,parent: String?,end: String,
                            kind: String,venue: String,people: Map<String,JSONObject>,tracks: Map<String,JSONObject>,
                            awards: Map<String,JSONObject>): ProgramItem {
        fun clean(row: JSONObject?,key: String) = if(row==null || row.isNull(key)) "" else row.optString(key).trim()
        fun values(field: String): List<String> {
            val array=child.optJSONArray(field) ?: return listOf(clean(child,field)).filter { it.isNotBlank() }
            return (0 until array.length()).mapNotNull { index ->
                val item=array.opt(index)
                (if(item is JSONObject) clean(item,"name") else array.optString(index)).takeUnless { it.isBlank() || it=="null" }
            }
        }
        val authors=child.optJSONArray("authors")?.objects().orEmpty().mapNotNull { author ->
            val person=people[author.optString("personId")] ?: author
            val name=listOf("firstName","middleInitial","lastName").map { clean(person,it) }.filter { it.isNotBlank() }.joinToString(" ")
            val affiliation=(author.optJSONArray("affiliations") ?: person.optJSONArray("affiliations"))
                ?.objects().orEmpty().map { clean(it,"institution") }.filter { it.isNotBlank() }.distinct()
            name.takeIf { it.isNotBlank() }?.let { (listOf(it)+affiliation).joinToString(" · ") }
        }
        val recognitions=(listOf(clean(child,"award"))+values("recognitionIds").map { clean(awards[it],"name") }).filter { it.isNotBlank() }
        return ProgramItem(id,day,time,clean(child,"title").ifBlank { "Untitled program item" },place,kind.ifBlank { "Other" },parent,end,
            clean(child,"abstract"),authors,track=clean(tracks[clean(child,"trackId")],"name"),
            keywords=(values("keywords")+values("tags")).distinct(),recognition=recognitions.joinToString(" · "),
            venueDetails=venue,links=programLinks(child),isPresentation=true)
    }

    suspend fun restore() = lock.withLock {
        if (schedule == null) schedule=withContext(Dispatchers.IO) {
            runCatching { file.openRead().bufferedReader().use { parse(JSONObject(it.readText()),file.baseFile.lastModified()) } }.getOrNull()
        }
    }
    suspend fun loadEvents() = runSync {
        events=withContext(Dispatchers.IO) {
            JSONArray(request("https://files.sigchi.org/conference/cache/program-list")).objects()
                .filter { it.optJSONObject("publicationInfo")?.optBoolean("isProgramEnabled")==true }
                .map { event(it.getJSONObject("conference")) }.sortedByDescending { it.year }
        }
        message="Select a conference."
    }
    suspend fun sync(event: Conference) = runSync {
        schedule=withContext(Dispatchers.IO) {
            val url="https://files.sigchi.org/conference/program/${Uri.encode(event.shortName)}/${event.year}"
            val body=request(url)
            val result=parse(JSONObject(body),System.currentTimeMillis())
            check(result.event.id==event.id) { "Conference ID did not match." }
            val handle=file.startWrite()
            try { handle.write(body.toByteArray()); file.finishWrite(handle) }
            catch (e: Exception) { file.failWrite(handle); throw e }
            result
        }
        message="Program synced."
        if (token!=null) syncPlanLocked()
    }
    fun loginUrl(): Uri {
        check(configured)
        val nonce=java.util.UUID.randomUUID().toString()
        prefs.edit().putString("sigchi_login",nonce).apply()
        val callback=Uri.Builder().scheme("https").authority(BuildConfig.SIGCHI_HOST).path("/chi4u/sigchi").appendQueryParameter("state",nonce).build()
        return Uri.parse("https://programs.sigchi.org/login").buildUpon()
            .appendQueryParameter("clientId",BuildConfig.SIGCHI_CLIENT).appendQueryParameter("callback",callback.toString()).build()
    }
    suspend fun callback(uri: Uri) {
        if (!configured || uri.scheme!="https" || uri.host!=BuildConfig.SIGCHI_HOST || uri.path!="/chi4u/sigchi") return
        val state=prefs.getString("sigchi_login",null) ?: return
        if (uri.getQueryParameter("state")!=state) return
        prefs.edit().remove("sigchi_login").apply()
        token=uri.getQueryParameter("token")?.takeIf { it.isNotBlank() }
        restore()
        runSync { syncPlanLocked() }
    }
    private suspend fun syncPlanLocked() {
        val known=schedule ?: error("Select and sync your conference first.")
        val credential=token ?: error("Sign in with SIGCHI to sync My plan.")
        val ids=withContext(Dispatchers.IO) {
            val reply=JSONObject(request("https://api.sigchi.org/api/cloud/external/read/all",credential))
            val rows=reply.optJSONArray("myScheduleSessions") ?: error("SIGCHI sign-in expired. Sign in again.")
            val knownIds=known.items.filterNot { it.isPresentation }.mapTo(hashSetOf()) { it.id }
            buildSet {
                for (s in rows.objects().filter { it.optString("conferenceId")==known.event.id }) {
                    val sessionId="acm-${known.event.id}-${s.optString("sessionId")}"
                    if (sessionId in knownIds && s.optJSONArray("myScheduleContents")?.objects().orEmpty().any { it.optBoolean("isAdded") }) {
                        add(sessionId)
                    }
                }
            }
        }
        val prefix="acm-${known.event.id}-"
        val other=prefs.getStringSet("plan",emptySet()).orEmpty().filterNot { it.startsWith(prefix) }
        prefs.edit().putStringSet("plan",(other+ids).toSet()).putLong("plan_sync_"+known.event.id,System.currentTimeMillis()).apply()
        message="Program and My plan are synced."
    }
    private suspend fun runSync(action: suspend () -> Unit) {
        if (busy) return
        busy=true
        try { lock.withLock { action() } }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (e: Exception) { message=e.message ?: "Sync failed. Try again." }
        finally { busy=false }
    }
}
