package org.mochiapps.glasses.companion

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.produceState
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp

@Composable
internal fun ConversationDetail(
    record: Result, turns: List<HistoryTurn>, readingId: Long?, fromRecent: Boolean,
    results: Results, onResume: () -> Unit,
    onSaved:(String,Long?) -> Unit = {_,_->}, onReadingPosition:(Int)->Unit = {}, onPeople:(Long)->Unit = {}
) {
    val colors = MaterialTheme.colorScheme
    for (turn in turns) key(turn.id) {
        val user = turn.role == "user"
        val event = turn.role == "event"
        val position=if(turn.id==readingId) Modifier.onGloballyPositioned {
            onReadingPosition(it.positionInParent().y.roundToInt())
        } else Modifier
        BoxWithConstraints(Modifier.fillMaxWidth().then(position),
            contentAlignment = when { event -> Alignment.Center; user -> Alignment.CenterEnd; else -> Alignment.CenterStart }) {
            val corner = 16.dp
            val shape = when {
                user -> RoundedCornerShape(corner, corner, 4.dp, corner)
                event -> RoundedCornerShape(10.dp)
                else -> RoundedCornerShape(corner, corner, corner, 4.dp)
            }
            Surface(Modifier.widthIn(max = maxWidth * .89f), shape = shape,
                color = when { user -> colors.primaryContainer; event -> Color.Transparent; else -> MaterialTheme.mochi.guideBubble },
                contentColor = if (user) colors.onPrimaryContainer else colors.onSurface,
                border = if (turn.id == readingId) BorderStroke(2.dp, colors.primary) else panelBorder()) {
                Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    val who = when { user -> "You"; event -> "Action"; turn.action.isEmpty() -> "Guide"; else -> "Guide · "+turn.action }
                    val showBookmark = fromRecent && turn.role=="assistant" && turn.text.isNotBlank() && !turn.retry
                    Row(if (showBookmark) Modifier.fillMaxWidth() else Modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(who, style = MaterialTheme.typography.labelMedium,
                            color = if (user) colors.onPrimaryContainer.copy(alpha = .75f) else colors.onSurfaceVariant)
                        if (showBookmark) {
                            Spacer(Modifier.width(8.dp))
                            CollectionBookmark(results,record.id,turn.id,turn.pinned,onSaved)
                        }
                    }
                    Text(turn.text, style = if (event) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyLarge,
                        color = if (event) colors.onSurfaceVariant else Color.Unspecified)
                    if(fromRecent && !turn.retry && turn.role=="assistant" && turn.action in setOf(GlassAction.Person.label,GlassAction.Scene.label))
                        TextButton(onClick={onPeople(turn.id)}, contentPadding = PaddingValues(horizontal = 0.dp)) {
                            Icon(MochiIcons.Groups, null, Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Choose people from this view")
                        }
                    if (turn.interrupted) Text("Playback interrupted", style = MaterialTheme.typography.labelSmall)
                    if (turn.hasImage) OriginalPhoto(results, turn.id, record.title)
                }
            }
        }
    }
    PrimaryButton("Continue this conversation", Modifier.coachTarget("resume").padding(top = 4.dp), icon = MochiIcons.Forum, onClick = onResume)
}

@Composable
internal fun ConversationHeader(record: Result, reading: HistoryTurn?, results: Results, coaching: Boolean,
                                onSaved:(String,Long?)->Unit = {_,_->}, onDelete: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(shape = MaterialTheme.shapes.large, color = colors.surfaceContainerHigh, border = panelBorder()) {
        Row(Modifier.fillMaxWidth().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.tourVisible(!coaching)) { DeleteResult(onDelete) }
            Column(Modifier.weight(1f).padding(horizontal = 6.dp)) {
                Text(record.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                Text((reading?.action ?: record.action)+" · "+record.stamp, style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant)
            }
            Box(Modifier.tourVisible(!coaching)) {
                CollectionBookmark(results,record.id,reading?.id,reading?.pinned ?: record.pinned,onSaved)
            }
        }
    }
}

@Composable
private fun CollectionBookmark(results:Results,thread:String,turn:Long?,saved:Boolean,onSaved:(String,Long?)->Unit) {
    var editor by rememberSaveable(thread,turn) { mutableStateOf(false) }
    BookmarkIcon(saved,if(turn==null) "conversation" else "reply") { editor=true }
    if(editor) {
        val entry=results.collectionRecord(thread,turn)
        CollectionNoteEditor(entry?.note.orEmpty(),saved,onDismiss={editor=false},onSave={ note ->
            if(results.saveCollection(thread,turn,note)) onSaved(thread,turn)
            editor=false
        },onRemove={
            if(turn==null) results.pin(thread,false) else results.pinTurn(turn,false)
            editor=false
        })
    }
}

@Composable
private fun CollectionNoteEditor(initial:String,saved:Boolean,onDismiss:()->Unit,onSave:(String)->Unit,onRemove:()->Unit) {
    var note by rememberSaveable(initial) { mutableStateOf(initial) }
    AlertDialog(onDismissRequest=onDismiss,
        title={ Text(if(saved) "Edit notes" else "Save to Collection") },
        text={ OutlinedTextField(note,{if(it.length<=4000) note=it},Modifier.fillMaxWidth(),minLines=3,maxLines=7,label={Text("Your notes")}) },
        confirmButton={ TextButton(onClick={onSave(note)}) { Text("Save") } },
        dismissButton={
            Row {
                if(saved) TextButton(onClick=onRemove) { Text("Remove bookmark") }
                TextButton(onClick=onDismiss) { Text("Cancel") }
            }
        })
}

@Composable
internal fun CollectionDetail(entry:Results.CollectionRecord,results:Results,onNotesSaved:()->Unit,onRemoved:()->Unit,onDiscover:()->Unit) {
    var edit by rememberSaveable(entry.thread,entry.turn) { mutableStateOf(false) }
    var deleting by rememberSaveable(entry.thread,entry.turn) { mutableStateOf(false) }
    Column(verticalArrangement=Arrangement.spacedBy(16.dp)) {
        NotesCard(entry.note) { edit=true }
        if(entry.text.isNotBlank()) ListGroup("Guide reply") {
            PanelText(entry.text,muted=false,style=MaterialTheme.typography.bodyLarge)
        }
        entry.image?.let { SavedPhoto(results,it,"Saved image for "+entry.title) }
        TonalButton("Open the conversation",icon=MochiIcons.Forum,onClick=onDiscover)
        TextButton(onClick={deleting=true},modifier=Modifier.fillMaxWidth()) {
            Icon(MochiIcons.DeleteOutline,null,Modifier.size(18.dp),tint=MaterialTheme.colorScheme.error); Spacer(Modifier.width(6.dp))
            Text("Delete from Collection",color=MaterialTheme.colorScheme.error)
        }
    }
    if(deleting) AlertDialog(onDismissRequest={deleting=false},title={Text("Delete this bookmark?")},
        text={Text("This removes the saved item and its notes from Collection.")},
        confirmButton={TextButton(onClick={results.removeBookmark(entry.thread,entry.turn);deleting=false;onRemoved()}){Text("Delete",color=MaterialTheme.colorScheme.error)}},
        dismissButton={TextButton(onClick={deleting=false}){Text("Cancel")}})
    if(edit) CollectionNoteEditor(entry.note,true,onDismiss={edit=false},onSave={ note ->
        if(results.saveCollection(entry.thread,entry.turn,note)) onNotesSaved()
        edit=false
    },onRemove={
        if(entry.turn==null) results.pin(entry.thread,false) else results.pinTurn(entry.turn,false)
        edit=false
        onRemoved()
    })
}

@Composable
internal fun BookmarkIcon(saved: Boolean, item: String, toggle: () -> Unit) {
    val action = if (saved) "Remove $item bookmark" else "Bookmark $item"
    IconToggleButton(checked = saved, onCheckedChange = { toggle() },
        modifier = Modifier.semantics { stateDescription = if (saved) "Bookmarked" else "Not bookmarked" }) {
        Icon(if (saved) MochiIcons.Bookmark else MochiIcons.BookmarkBorder, action,
            tint = if (saved) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** The wearer's own notes on a saved item or a person, with Add or Edit. */
@Composable
internal fun NotesCard(note: String, label: String = "Your notes", edit: () -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer, border = panelBorder()) {
        Column(Modifier.padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 14.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Icon(MochiIcons.EditNote, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(10.dp))
                Text(label, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleSmall)
                TextButton(onClick = edit) { Text(if (note.isBlank()) "Add" else "Edit") }
            }
            Text(note.ifBlank { "Add a note to remember why this matters." }, Modifier.padding(end = 8.dp),
                style = MaterialTheme.typography.bodyLarge,
                color = if (note.isBlank()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
        }
    }
}
