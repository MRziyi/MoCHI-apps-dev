package org.mochiapps.glasses.companion

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.text.DateFormat
import java.util.Date
import java.io.ByteArrayOutputStream

internal data class Result(val id: String, val time: Long, val action: String, val title: String, val text: String, val pinned: Boolean) {
    val stamp: String get() = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.MEDIUM).format(Date(time))
}
internal data class HistoryTurn(
    val id: Long, val role: String, val text: String, val action: String,
    val hasImage: Boolean, val retry: Boolean, val interrupted: Boolean, val pinned: Boolean,
)

internal data class MeetPerson(val name:String, val affiliation:String="", val sessionId:String="", val sessionTitle:String="",
                              val note:String="", val sourceTurn:Long=0) {
    fun toJson() = JSONObject().put("name",name).put("affiliation",affiliation)
        .put("sessionId",sessionId).put("sessionTitle",sessionTitle).put("note",note).put("sourceTurn",sourceTurn)
    companion object {
        fun fromTool(args:JSONObject):List<MeetPerson> {
            val selected=args.optJSONArray("people")
                ?: return if (args.has("name")) listOf(fromJson(args)) else emptyList()
            return (0 until selected.length()).map { fromJson(selected.getJSONObject(it)) }
        }
        fun fromJson(json:JSONObject) = MeetPerson(json.optString("name").trim(),json.optString("affiliation").trim(),
            json.optString("sessionId",json.optString("session_id")),json.optString("sessionTitle"),json.optString("note"),json.optLong("sourceTurn"))
    }
}

internal class Results(context: Context, practice: Boolean = false) {
    private val prefs = context.getSharedPreferences(if(practice) "guide_practice" else "companion", Context.MODE_PRIVATE)
    private val helper = object : SQLiteOpenHelper(context, if(practice) "guide-practice.db" else "guide-history.db", null, 6) {
        override fun onConfigure(db: SQLiteDatabase) {
            db.setForeignKeyConstraintsEnabled(true)
            if (db.version == 0) db.execSQL("PRAGMA auto_vacuum=FULL")
        }
        private fun createPeople(db:SQLiteDatabase) {
            db.execSQL("""CREATE TABLE meet_people (name_key TEXT NOT NULL, affiliation_key TEXT NOT NULL,
                name TEXT NOT NULL, affiliation TEXT NOT NULL, session_id TEXT NOT NULL, session_title TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '', source_turn INTEGER REFERENCES turns(id) ON DELETE SET NULL,
                PRIMARY KEY(name_key,affiliation_key))""")
        }
        override fun onCreate(db: SQLiteDatabase) {
            createPeople(db)
            db.execSQL("""CREATE TABLE sessions (id TEXT PRIMARY KEY, time INTEGER NOT NULL,
                action TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '', saved_title TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0, title_turn INTEGER NOT NULL DEFAULT 0)""")
            db.execSQL("""CREATE TABLE turns (id INTEGER PRIMARY KEY, session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                role TEXT NOT NULL, text TEXT NOT NULL, action TEXT NOT NULL DEFAULT '',
                image BLOB, retry INTEGER NOT NULL DEFAULT 0, interrupted INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
                title TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', saved_title TEXT NOT NULL DEFAULT '')""")
            db.execSQL("CREATE INDEX session_turns ON turns(session,id)")
        }
        override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) {
            if (from < 5) createPeople(db)
            else if (from == 5) {
                db.execSQL("ALTER TABLE meet_people ADD COLUMN note TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE meet_people ADD COLUMN source_turn INTEGER REFERENCES turns(id) ON DELETE SET NULL")
            }
            if (from < 4) {
                db.execSQL("ALTER TABLE sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE sessions ADD COLUMN title_turn INTEGER NOT NULL DEFAULT 0")
            }
            if (from < 2) db.execSQL("ALTER TABLE turns ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0")
            if (from < 3) {
                db.execSQL("ALTER TABLE turns ADD COLUMN title TEXT NOT NULL DEFAULT ''")
                for(table in listOf("turns","sessions")) {
                    db.execSQL("ALTER TABLE $table ADD COLUMN note TEXT NOT NULL DEFAULT ''")
                    db.execSQL("ALTER TABLE $table ADD COLUMN saved_title TEXT NOT NULL DEFAULT ''")
                }
            }
        }
    }
    private val db = helper.writableDatabase
    var items by mutableStateOf(load()); private set
    var revision by mutableIntStateOf(0); private set
    var onReply: ((String)->Unit)?=null
    fun peopleToMeet():List<MeetPerson> = db.rawQuery(
        "SELECT name,affiliation,session_id,session_title,note,source_turn FROM meet_people ORDER BY name_key,affiliation_key",null
    ).use { rows -> buildList {
        while(rows.moveToNext()) add(MeetPerson(rows.getString(0),rows.getString(1),rows.getString(2),rows.getString(3),rows.getString(4),rows.getLong(5)))
    } }

    private fun personKey(text:String) = java.text.Normalizer.normalize(text.trim(),java.text.Normalizer.Form.NFKC)
        .lowercase(java.util.Locale.ROOT).replace(Regex("\\s+")," ")

    fun savePeople(people:List<MeetPerson>) {
        require(people.isNotEmpty())
        db.beginTransaction()
        try {
            for(person in people) {
                require(person.name.isNotBlank() && person.name.length<=150 && person.affiliation.length<=240)
                val key=arrayOf(personKey(person.name),personKey(person.affiliation))
                val previous=db.rawQuery("SELECT note FROM meet_people WHERE name_key=? AND affiliation_key=?",key)
                    .use { if(it.moveToFirst()) it.getString(0) else null }
                val values=ContentValues().apply {
                    put("name_key",key[0]);put("affiliation_key",key[1])
                    if(previous==null) { put("name",person.name.trim());put("affiliation",person.affiliation.trim()) }
                    if(previous==null || person.sessionId.isNotEmpty()) {
                        put("session_id",person.sessionId);put("session_title",person.sessionTitle)
                    }
                    if(person.sourceTurn>0) put("source_turn",person.sourceTurn)
                    val note=person.note.trim()
                    if (note.isNotEmpty() && previous?.lines()?.contains(note)!=true)
                        put("note",listOf(previous.orEmpty(),note).filter(String::isNotBlank).joinToString("\n"))
                }
                if(previous==null) db.insertOrThrow("meet_people",null,values)
                else db.update("meet_people",values,"name_key=? AND affiliation_key=?",key)
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        revision++
    }

    fun updatePersonNote(person:MeetPerson,note:String) {
        val key=arrayOf(personKey(person.name),personKey(person.affiliation))
        db.update("meet_people",ContentValues().apply { put("note",note.trim()) },"name_key=? AND affiliation_key=?",key)
        revision++
    }

    fun removePerson(person:MeetPerson) {
        db.beginTransaction()
        try {
            db.delete("meet_people","name_key=? AND affiliation_key=?",arrayOf(personKey(person.name),personKey(person.affiliation)))
            pruneArchived()
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        refresh()
    }

    fun sourceThread(turn:Long):String? = db.rawQuery("SELECT session FROM turns WHERE id=?",arrayOf(turn.toString()))
        .use { if(it.moveToFirst()) it.getString(0) else null }

    fun savedSessions() = load("pinned=1")
    fun savedSessionLabel(item:Result):String {
        val only=db.rawQuery("SELECT role,action FROM turns WHERE session=? LIMIT 2",arrayOf(item.id)).use {
            if(it.count==1 && it.moveToFirst() && it.getString(0)=="assistant") it.getString(1).ifBlank { item.action } else ""
        }
        return GlassAction.entries.firstOrNull { it.label==only }?.displayName ?: "Conversation"
    }
    fun record(id:String) = load("id=?",arrayOf(id)).firstOrNull()
    private fun load(condition:String="archived=0", args:Array<String>?=null) = db.rawQuery("SELECT id,time,action,title,text,pinned FROM sessions WHERE $condition ORDER BY (SELECT max(t.id) FROM turns t WHERE t.session=sessions.id) DESC, time DESC", args).use {
        buildList { while (it.moveToNext()) add(Result(it.getString(0),it.getLong(1),it.getString(2),it.getString(3),it.getString(4),it.getInt(5)!=0)) }
    }
    fun turns(session: String) = db.rawQuery("SELECT id,role,text,action,image IS NOT NULL,retry,interrupted,pinned FROM turns WHERE session=? ORDER BY id", arrayOf(session)).use {
        buildList { while (it.moveToNext()) add(HistoryTurn(it.getLong(0),it.getString(1),it.getString(2),it.getString(3),it.getInt(4)!=0,it.getInt(5)!=0,it.getInt(6)!=0,it.getInt(7)!=0)) }
    }
    fun append(session: String, title: String, role: String, text: String, action: String = "",
               jpeg: ByteArray? = null, retry: Boolean = false, replaces: Long = 0): Long {
        db.beginTransaction()
        val row: Long
        try {
            db.execSQL("INSERT OR IGNORE INTO sessions(id,time,action,title,text) VALUES(?,?,?,?,?)",
                arrayOf(session,System.currentTimeMillis(),action.ifBlank { "Guide" },title.take(100),""))
            db.execSQL("UPDATE sessions SET archived=0 WHERE id=? AND archived=1",arrayOf(session))
            val values = ContentValues().apply {
                put("session",session); put("role",role); put("text",text); put("action",action); put("title",title.take(100))
                put("retry",retry); put("interrupted",false)
                if (jpeg == null) putNull("image") else put("image",jpeg)
            }
            // Replace only the pending failed attempt for this tool in this conversation.
            if (replaces > 0) db.delete("turns","id=? AND session=? AND action=? AND retry=1",
                arrayOf(replaces.toString(),session,action))
            row = db.insertOrThrow("turns",null,values)
            if (role == "assistant") {
                db.execSQL("UPDATE sessions SET text=?, saved_title='' WHERE id=?", arrayOf(text,session))
                if (action.isNotBlank()) db.execSQL("UPDATE sessions SET title=? WHERE id=? AND action=? AND title_turn=0",
                    arrayOf(title.take(100),session,action))
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        refresh()
        if(role=="assistant" && !retry) onReply?.invoke(session)
        return row
    }
    fun image(id: Long): ByteArray? {
        // Read in slices so a detailed poster can exceed Android's cursor window.
        val out = ByteArrayOutputStream()
        while (true) {
            val bytes = db.rawQuery("SELECT substr(image,?,262144) FROM turns WHERE id=?",
                arrayOf((out.size()+1).toString(),id.toString())).use {
                if (it.moveToFirst() && !it.isNull(0)) it.getBlob(0) else return null
            }
            out.write(bytes)
            if (bytes.size < 262144) return out.toByteArray()
        }
    }
    fun interrupted(id: Long) {
        db.execSQL("UPDATE turns SET interrupted=1 WHERE id=?", arrayOf(id)); revision++
    }
    fun close() = helper.close()
    fun delete(id: String) {
        db.beginTransaction()
        try {
            db.execSQL("UPDATE sessions SET archived=1,pinned=0,note='',saved_title='' WHERE id=?",arrayOf(id))
            db.execSQL("UPDATE turns SET pinned=0,note='',saved_title='' WHERE session=?",arrayOf(id))
            pruneArchived()
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        refresh()
    }
    fun deleteImage(id: Long) { db.execSQL("UPDATE turns SET image=NULL WHERE id=?", arrayOf(id)); revision++ }
    private fun refresh() { items = load(); revision++ }
    fun add(action: String, title: String, text: String): Result {
        val id = UUID.randomUUID().toString()
        append(id,title,"assistant",text,action)
        return items.first { it.id == id }
    }
    fun pin(id: String, pinned: Boolean) {
        if(pinned) db.execSQL("UPDATE sessions SET pinned=1 WHERE id=?",arrayOf(id)) else removeBookmark(id,null)
        refresh()
    }

    data class SavedTurn(val thread: String, val id: Long, val action: String, val text: String, val title:String, val note:String)
    data class CollectionRecord(val thread:String,val turn:Long?,val image:Long?,val title:String,val text:String,val note:String,
                                val hasSavedTitle:Boolean,val saved:Boolean)

    fun savedTurns() = db.rawQuery("SELECT session,id,action,text,title,note,saved_title FROM turns WHERE pinned=1 ORDER BY id DESC",null).use {
        buildList { while(it.moveToNext()) {
            val title=it.getString(6).ifBlank { collectionHeadline(it.getString(4),it.getString(3),it.getString(5),it.getString(2)) }
            add(SavedTurn(it.getString(0),it.getLong(1),it.getString(2),it.getString(3),title,it.getString(5)))
        } }
    }

    fun collectionRecord(thread:String,turn:Long?):CollectionRecord? {
        if(turn!=null) return db.rawQuery(
            "SELECT title,text,note,saved_title,image IS NOT NULL,action,pinned FROM turns WHERE session=? AND id=?",
            arrayOf(thread,turn.toString())
        ).use {
            if(!it.moveToFirst()) return@use null
            val title=it.getString(3)
            CollectionRecord(thread,turn,turn.takeIf { _ -> it.getInt(4)!=0 },
                title.ifBlank { collectionHeadline(it.getString(0),it.getString(1),it.getString(2),it.getString(5)) },
                it.getString(1),it.getString(2),title.isNotBlank(),it.getInt(6)!=0)
        }
        val result=record(thread) ?: return null
        return db.rawQuery("SELECT note,saved_title FROM sessions WHERE id=?",arrayOf(thread)).use {
            if(!it.moveToFirst()) return@use null
            val note=it.getString(0)
            val title=it.getString(1)
            val featured=turns(thread).lastOrNull { row -> row.role=="assistant" }
            CollectionRecord(thread,null,featured?.id?.takeIf { _ -> featured.hasImage },
                title.ifBlank { collectionHeadline(result.title,result.text,note,result.action) },
                result.text,note,title.isNotBlank(),result.pinned)
        }
    }

    fun saveCollection(thread:String,turn:Long?,note:String):Boolean {
        val (table,where,args)=collectionRow(thread,turn)
        val old=collectionRecord(thread,turn) ?: return false
        val normalized=note.trim().take(4000)
        val count=db.update(table,ContentValues().apply {
            put("pinned",1)
            put("note",normalized)
            if(old.note!=normalized) put("saved_title","")
        },where,args)
        if(count>0) refresh()
        return count>0
    }

    fun titleCollection(entry:CollectionRecord,title:String) {
        val name=title.trim().take(90)
        if(name.isBlank()) return
        val (table,where,args)=collectionRow(entry.thread,entry.turn)
        val count=db.update(table,ContentValues().apply { put("saved_title",name) },
            "$where AND note=? AND text=? AND pinned=1",args+arrayOf(entry.note,entry.text))
        if(count>0) revision++
    }

    private fun collectionRow(thread:String,turn:Long?) = if(turn==null)
        Triple("sessions","id=?",arrayOf(thread)) else Triple("turns","session=? AND id=?",arrayOf(thread,turn.toString()))
    fun pinTurn(id: Long, value: Boolean) {
        if(value) db.execSQL("UPDATE turns SET pinned=1 WHERE id=?",arrayOf(id))
        else db.rawQuery("SELECT session FROM turns WHERE id=?",arrayOf(id.toString())).use {
            if(it.moveToFirst()) removeBookmark(it.getString(0),id)
        }
        revision++
    }

    fun titleInput(thread:String):Pair<Long,String>? {
        val turns=turns(thread).filter { !it.retry && it.role!="event" }
        val last=turns.lastOrNull { it.role=="assistant" } ?: return null
        val needed=db.rawQuery("SELECT 1 FROM sessions WHERE id=? AND title_turn<? AND archived=0",
            arrayOf(thread,last.id.toString())).use { it.moveToFirst() }
        if(!needed) return null
        val sample=(turns.take(2)+turns.takeLast(10)).distinctBy { it.id }
        return last.id to sample.joinToString("\n") { "${it.role} ${it.action}: ${it.text.take(450)}" }
    }

    fun updateSessionTitle(thread:String,turn:Long,title:String) {
        if(title.isBlank()) return
        val count=db.update("sessions",ContentValues().apply { put("title",title.take(90));put("title_turn",turn) },
            "id=? AND archived=0 AND title_turn<? AND CAST(? AS INTEGER)=(SELECT max(id) FROM turns WHERE session=? AND role='assistant' AND retry=0)",
            arrayOf(thread,turn.toString(),turn.toString(),thread))
        if(count>0) refresh()
    }

    fun removeBookmark(thread:String,turn:Long?) {
        val (table,where,args)=collectionRow(thread,turn)
        db.beginTransaction()
        try {
            db.execSQL("UPDATE $table SET pinned=0,note='',saved_title='' WHERE $where",args)
            pruneArchived()
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        refresh()
    }

    private fun pruneArchived() {
        db.execSQL("DELETE FROM turns WHERE pinned=0 AND id NOT IN (SELECT source_turn FROM meet_people WHERE source_turn IS NOT NULL) AND session IN (SELECT id FROM sessions WHERE archived=1 AND pinned=0)")
        db.execSQL("DELETE FROM sessions WHERE archived=1 AND pinned=0 AND NOT EXISTS(SELECT 1 FROM turns WHERE session=sessions.id)")
        db.execSQL("UPDATE sessions SET text=(SELECT text FROM turns WHERE session=sessions.id ORDER BY id DESC LIMIT 1) WHERE archived=1 AND pinned=0")
    }

    fun clearLibrary(collection:Boolean) {
        db.beginTransaction()
        try {
            if(collection) {
                db.delete("meet_people",null,null)
                for(table in listOf("sessions","turns")) db.execSQL("UPDATE $table SET pinned=0,note='',saved_title=''")
            } else db.execSQL("UPDATE sessions SET archived=1")
            pruneArchived()
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        if(collection) prefs.edit().remove("saved").remove("notes").apply()
        refresh()
    }

    fun exportLibrary(output:java.io.OutputStream,collection:Boolean,program:List<ProgramItem>) {
        java.util.zip.ZipOutputStream(output.buffered()).use { zip ->
            val manifest=org.json.JSONObject().put("version",1).put("library",if(collection) "collection" else "sessions")
            val records=JSONArray()
            db.beginTransactionNonExclusive()
            try {
                val people=if(collection) peopleToMeet() else emptyList()
                val sources=people.map { it.sourceTurn }.toSet()
                val threads=if(collection) load("pinned=1 OR EXISTS(SELECT 1 FROM turns WHERE session=sessions.id AND (pinned=1 OR id IN (SELECT source_turn FROM meet_people)))") else load()
                for(thread in threads) {
                    val entry=org.json.JSONObject().put("id",thread.id).put("title",thread.title).put("startedAt",thread.time)
                    if(collection && thread.pinned) collectionRecord(thread.id,null)?.let { entry.put("bookmarkTitle",it.title).put("note",it.note) }
                    val messages=JSONArray()
                    for(turn in turns(thread.id)) {
                        if(collection && !thread.pinned && !turn.pinned && turn.id !in sources) continue
                        val item=org.json.JSONObject().put("id",turn.id).put("role",turn.role).put("action",turn.action).put("text",turn.text)
                            .put("interrupted",turn.interrupted).put("retry",turn.retry)
                        if(collection && turn.pinned) collectionRecord(thread.id,turn.id)?.let { item.put("bookmarkTitle",it.title).put("note",it.note) }
                        if(turn.hasImage) image(turn.id)?.let { jpeg ->
                            val name="images/${turn.id}.jpg"
                            zip.putNextEntry(java.util.zip.ZipEntry(name));zip.write(jpeg);zip.closeEntry()
                            item.put("image",name)
                        }
                        messages.put(item)
                    }
                    records.put(entry.put("messages",messages))
                }
                if(collection) {
                    val saved=prefs.getStringSet("saved",emptySet()).orEmpty()
                    val byId=program.associateBy { it.id }
                    manifest.put("peopleToMeet",JSONArray(people.map { it.toJson() }))
                    manifest.put("programBookmarks",JSONArray(saved.sorted().map { id ->
                        org.json.JSONObject().put("id",id).put("title",byId[id]?.title.orEmpty())
                    })).put("notes",JSONArray(prefs.getString("notes","[]")))
                }
                db.setTransactionSuccessful()
            } finally { db.endTransaction() }
            manifest.put("sessions",records)
            zip.putNextEntry(java.util.zip.ZipEntry("library.json"))
            zip.write(manifest.toString(2).toByteArray(Charsets.UTF_8));zip.closeEntry()
        }
    }

    /** Bookmark the last result, or a specifically identifiable earlier result. Ask before guessing. */
    fun bookmarkRequest(input:String,thread:String?=null,note:String?=null,turnId:Long=0,requestedCapture:GlassAction?=null,onSaved:(String,Long)->Unit={_,_->}): String? {
        val q = input.lowercase().trim().trimEnd('.', '?', '!')
        val command=Regex("""^(?:hey[, ]+)?(?:guide[, ]+)?(?:please )?(?:save\b|bookmark\b|收藏|保存)[ ,，:：]*""").find(q) ?: return null
        val reference=q.substring(command.range.last+1).trim()
        val capture = requestedCapture ?: when {
            "poster" in q || "海报" in q -> GlassAction.Poster
            "slide" in q || "幻灯片" in q || "投影片" in q -> GlassAction.Slide
            "badge" in q || "胸牌" in q -> GlassAction.Person
            "scene" in q || "场景" in q -> GlassAction.Scene
            else -> null
        }
        val prior=thread?.let { turns(it).lastOrNull { row -> row.role=="assistant" && !row.retry && (capture==null || row.action==capture.label) } }
        val referential=reference in setOf("","this","that","it","this result","latest","last","last result","recent result","most recent result","this poster","last poster","this slide","that slide","this badge","that badge","this scene","this photo","that photo","this reading","刚才","刚刚","这个","这条","这个海报","这张海报","这张幻灯片","这个胸牌","这张照片","这个场景","最近")
        if(thread!=null && (turnId>0 || referential)) {
            val turn=if(turnId==0L) prior else {
                val history=turns(thread)
                val target=history.firstOrNull { it.id==turnId && it.role=="assistant" && !it.retry }
                when {
                    target==null -> null
                    capture==null || target.action==capture.label -> target
                    target.action.isBlank() && referential -> history.lastOrNull {
                        it.id<target.id && it.role=="assistant" && !it.retry && it.action==capture.label
                    }
                    else -> null
                }
            }
            if(turn!=null) return saveReading(thread,turn.id,note,onSaved)
            return if(capture!=null) "No matching completed reading at that reference. Use the reading ID from this conversation."
                else "No completed reply is available in this conversation."
        }
        if (capture != null) {
            val turns = db.rawQuery("SELECT id,text,session FROM turns WHERE role='assistant' AND action=? AND retry=0 ORDER BY id DESC", arrayOf(capture.label)).use {
                buildList { while(it.moveToNext()) add(Triple(it.getLong(0),it.getString(1),it.getString(2))) }
            }
            val terms = Regex("[a-z0-9]+").findAll(q).map { it.value }.filter {
                it !in setOf("please","save","bookmark","my","the","that","this","last","latest","previous","recent","poster","slide","about","from","i","saw")
            }.toList()
            val matches = turns.filter { (_,body) -> terms.all { body.contains(it,true) } }
            val hit = matches.singleOrNull() ?: matches.firstOrNull()?.takeIf { terms.isEmpty() && (q.contains("last") || q.contains("this") || q.contains("that") || q.contains("刚才")) }
            if (hit != null) return saveReading(hit.third,hit.first,note,onSaved)
            return if (matches.isEmpty()) "No matching reading in Recent activity." else "Which reading? Say its topic or choose it in Recent activity."
        }
        val pool = items.filter { it.text.isNotBlank() }
        val named = pool.filter { it.title.isNotBlank() && q.contains(it.title.lowercase()) }
        val stop = "hey guide please save bookmark the this that my me it last latest most recent previous result one earlier from before i saw just about a an poster slide".split(" ").toSet()
        val terms = Regex("[a-z0-9]+").findAll(q).map { it.value }.filter { it !in stop }.toList()
        val matches = when {
            named.isNotEmpty() -> named
            terms.isNotEmpty() -> pool.filter { r -> terms.all { it in (r.title + " " + r.text).lowercase() } }
            else -> pool
        }
        val hit = when {
            matches.isEmpty() -> return "No matching result in Recent activity."
            matches.size == 1 || named.isNotEmpty() || (terms.isEmpty() && Regex("last|latest|recent|刚才|最近").containsMatchIn(q)) -> matches.first()
            else -> return "Which result? Say its title, or choose it in Collection, Recent activity."
        }
        val featured=turns(hit.id).lastOrNull { it.role=="assistant" && !it.retry }
        if(featured!=null) return saveReading(hit.id,featured.id,note,onSaved)
        return "No completed reply is available in that conversation."
    }
    private fun saveReading(thread:String,id:Long,note:String?,onSaved:(String,Long)->Unit):String {
        val current=collectionRecord(thread,id) ?: return "This reading is no longer available."
        val combined=listOf(current.note,note.orEmpty().trim()).filter(String::isNotBlank).distinct().joinToString("\n")
        if(!saveCollection(thread,id,combined)) return "Could not save this reading."
        onSaved(thread,id)
        return "Saved to Collection."
    }

}


internal fun collectionHeadline(title:String,text:String,note:String,action:String):String {
    val generic=setOf("read poster","read slide","describe slide","describe scene","read name badge","guide","saved reading")
    val clean=title.trim()
    if(clean.isNotEmpty() && clean.lowercase() !in generic && !clean.equals(action,true)) return clean.take(80)
    val parts=text.split(Regex("(?<=[。！？.!?])\\s*|\\n")).map(String::trim).filter(String::isNotBlank)
    val content=parts.firstOrNull { !Regex("^(好[的，。]?|我先|当然|sure[,. ]|okay[,. ]|i['’]ll\\b)",RegexOption.IGNORE_CASE).containsMatchIn(it) }
    return (content ?: note.lineSequence().firstOrNull { it.isNotBlank() } ?: parts.firstOrNull() ?: "Saved reply")
        .replace(Regex("^(这张海报(?:介绍的是|展示了)|this poster\\s+(?:presents|describes|introduces)\\s+)",RegexOption.IGNORE_CASE),"")
        .trim().take(58).trimEnd(',','，','。','.').ifBlank { "Saved reply" }
}
