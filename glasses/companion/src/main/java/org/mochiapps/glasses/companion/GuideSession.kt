package org.mochiapps.glasses.companion

import org.mochiapps.glasses.shared.InteractionSound
import android.content.SharedPreferences
import org.json.JSONObject
import java.util.UUID

/** The phone owns the open interaction. Only an unanswered, standalone capture has a deadline. */
internal data class GuideSession(
    val id: String = UUID.randomUUID().toString(),
    val oneShot: Boolean = false,
    val until: Long = 0,
    val owner: String = "Guide",
    val card: String = "",
    val pending: String = "",
    val argument: String = "",
    val ticket: String = "",
    val failedTurn: Long = 0,
    val inFlight: String = "",
    val task: String = "",
    val planPrompt: String = "",
) {
    val isPlanDecision get() = pending in setOf("add_plan_sessions","remove_plan_session","replace_plan_sessions")
    val decisionTitle get() = when {
        isPlanDecision -> "Confirm plan"
        pending=="meet_person" -> "Add person"
        pending=="recall" -> "Continue conversation"
        pending=="align" -> "Align photo"
        pending=="retake" -> "Retry capture"
        pending=="resume" -> "Resume observation"
        pending=="reread" -> "Use saved photo"
        else -> "Confirm"
    }
    val hasDecision get() = ticket.isNotBlank() && pending.isNotBlank()
    fun planBaseCard(request: () -> String): String = card.ifBlank { request() }

    fun clearQuestion() = copy(pending="", argument="", ticket="", failedTurn=0,planPrompt="")
    fun question(kind: String, value: String, failed: Long = 0) =
        copy(pending=kind, argument=value, ticket=UUID.randomUUID().toString(), failedTurn=failed,planPrompt="")
    fun persist(prefs: SharedPreferences) {
        val data = JSONObject().put("id",id).put("oneShot",oneShot).put("until",until)
            .put("owner",owner).put("card",card).put("pending",pending)
            .put("argument",argument).put("ticket",ticket).put("failedTurn",failedTurn)
            .put("inFlight",inFlight).put("task",task).put("planPrompt",planPrompt)
        prefs.edit().putString("open_guide",data.toString()).apply()
    }
    companion object {
        fun restore(prefs: SharedPreferences): GuideSession? {
            val raw = prefs.getString("open_guide",null) ?: return null
            val s = runCatching {
                val j = JSONObject(raw)
                GuideSession(j.getString("id"),j.getBoolean("oneShot"),j.optLong("until"),
                    j.optString("owner","Guide"),j.optString("card"),j.optString("pending"),
                    j.optString("argument"),j.optString("ticket"),j.optLong("failedTurn"),j.optString("inFlight"),j.optString("task"),j.optString("planPrompt"))
            }.getOrNull()
            if (s == null || (s.oneShot && s.until > 0 && s.until <= System.currentTimeMillis())) {
                prefs.edit().remove("open_guide").apply()
                return null
            }
            return s
        }
    }
}

/** A finished standalone reading offers the same closed-microphone turn as a regular Guide reply. */
internal fun GuideSession?.feedbackCue(
    phase: MicPhase, speaking: Boolean, working: Boolean, canReply: Boolean, now: Long
): InteractionSound.Kind? = when {
    speaking || phase == MicPhase.Starting || phase == MicPhase.Recording -> null
    phase == MicPhase.Transcribing -> InteractionSound.Kind.RECOGNIZING
    working -> InteractionSound.Kind.WORKING
    this == null || card.isBlank() || !canReply -> null
    oneShot && until <= now -> null
    else -> InteractionSound.Kind.WAITING
}
