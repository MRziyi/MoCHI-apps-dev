package org.mochiapps.glasses.companion

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun PeopleToMeet(people:List<MeetPerson>,cameraReady:Boolean,onLook:()->Unit,onOpen:(MeetPerson)->Unit) {
    val colors=MaterialTheme.colorScheme
    if(people.isEmpty()) {
        EmptyState(MochiIcons.Groups,"Who would you like to meet?","Ask the Guide who is in view, then choose whom to keep and what to note.",
            primary="Look at people" to onLook,enabled=cameraReady)
    } else {
        ListGroup(if(people.size==1) "1 person" else "${people.size} people",trailing={
            TextButton(onClick=onLook,enabled=cameraReady) {
                Icon(MochiIcons.CameraAlt,null,Modifier.size(18.dp)); Spacer(Modifier.width(6.dp)); Text("Look at people")
            }
        }) {
            people.forEach { person ->
                ListRow(person.name,subtitle=listOf(person.affiliation,person.note).filter(String::isNotBlank).joinToString("\n"),
                    subtitleLines=3,chevron=true,leading={
                        Surface(shape=CircleShape,color=colors.primaryContainer,contentColor=colors.onPrimaryContainer) {
                            Box(Modifier.size(40.dp),contentAlignment=Alignment.Center) {
                                Text(person.name.take(1).uppercase(),Modifier.clearAndSetSemantics {},style=MaterialTheme.typography.titleMedium)
                            }
                        }
                    }) { onOpen(person) }
            }
        }
    }
}

@Composable
internal fun SavedPhoto(results:Results,id:Long,description:String) {
    val bitmap by produceState<android.graphics.Bitmap?>(null,id,results) {
        value=withContext(Dispatchers.IO) { results.image(id)?.let { sampledPhoto(it,1000) } }
    }
    bitmap?.let { Image(it.asImageBitmap(),description,Modifier.fillMaxWidth().heightIn(max=360.dp).clip(MaterialTheme.shapes.large)) }
}

@Composable
internal fun PersonDetail(person:MeetPerson,results:Results,onRemove:()->Unit,onSource:(String)->Unit,onProgram:(()->Unit)?) {
    var editing by rememberSaveable(person.name,person.affiliation) { mutableStateOf(false) }
    var draft by rememberSaveable(person.name,person.affiliation) { mutableStateOf(person.note) }
    var removing by rememberSaveable { mutableStateOf(false) }
    val thread=remember(person.sourceTurn,results.revision) { results.sourceThread(person.sourceTurn) }
    val source=remember(thread,person.sourceTurn,results.revision) { thread?.let { results.collectionRecord(it,person.sourceTurn) } }
    val colors=MaterialTheme.colorScheme
    if(person.affiliation.isNotBlank()) Text(person.affiliation,style=MaterialTheme.typography.titleMedium,color=colors.onSurfaceVariant)
    if(editing) ListGroup("Your notes") {
        PanelContent {
            OutlinedTextField(draft,{draft=it},Modifier.fillMaxWidth(),minLines=2,maxLines=6)
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp,Alignment.End)) {
                TextButton(onClick={editing=false}) { Text("Cancel") }
                Button(onClick={results.updatePersonNote(person,draft);editing=false}) { Text("Save") }
            }
        }
    } else NotesCard(person.note) { draft=person.note;editing=true }
    source?.image?.let { SavedPhoto(results,it,"Source photo for "+person.name) }
    if(source!=null && source.text.isNotBlank()) ListGroup("What the Guide saw") {
        PanelText(source.text,muted=false)
    }
    if(person.sessionTitle.isNotBlank()) ListGroup("Session") {
        ListRow(person.sessionTitle,icon=MochiIcons.EventNote,chevron=onProgram!=null,onClick=onProgram)
    }
    if(thread!=null) TonalButton("Open the conversation",icon=MochiIcons.Forum) { onSource(thread) }
    TextButton(onClick={removing=true},modifier=Modifier.fillMaxWidth()) {
        Icon(MochiIcons.DeleteOutline,null,Modifier.size(18.dp),tint=colors.error); Spacer(Modifier.width(6.dp))
        Text("Remove person",color=colors.error)
    }
    if(removing) AlertDialog(onDismissRequest={removing=false},title={Text("Remove "+person.name+"?")},
        text={Text("This removes them and your notes from People to meet.")},
        confirmButton={TextButton(onClick=onRemove) { Text("Remove",color=colors.error) }},
        dismissButton={TextButton(onClick={removing=false}) { Text("Cancel") }})
}
