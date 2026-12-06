package org.mochiapps.glasses.companion

import java.time.LocalTime
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

/**
 * A small program for the recorded demo scenario. Session times are placed around the current
 * venue-local time so "who is presenting now" can be reproduced on any day. The Guide reads it
 * through the same tools as a synced SIGCHI program (find_author_sessions, search_program, ...).
 */
internal fun demoSchedule(now: ZonedDateTime = ZonedDateTime.now()): Schedule {
    val clock = DateTimeFormatter.ofPattern("HH:mm")
    val start = now.toLocalTime().withSecond(0).withNano(0).let { it.withMinute(it.minute / 5 * 5) }
    fun at(minutes: Long): String {
        val t = start.plusMinutes(minutes)
        // Keep every slot on today's date, even close to midnight.
        return if (minutes > 0 && t < start) "23:59" else if (minutes < 0 && t > start) "00:00" else t.format(clock)
    }
    val poster = "“AI Scientists” with Productive Friction: Preserving Human Agency in AI-Mediated Research"
    val items = listOf(
        ProgramItem("demo-s1", 0, at(-15), "Paper Session: AI in Research Practice", "Room 204", "AI and research",
            endTime = at(45), track = "Papers",
            description = "Talks on how AI systems change scientific and scholarly work."),
        ProgramItem("demo-s1-p1", 0, at(-15), "Productive Friction for AI Scientists", "Room 204", "Paper", parentId = "demo-s1",
            endTime = at(45), authors = listOf("Dana Lee"), presenters = listOf("Dana Lee"),
            keywords = listOf("AI scientists", "friction", "human agency"),
            description = "A design framework that uses friction in AI-mediated research to preserve human agency."),
        ProgramItem("demo-s2", 0, at(150), "Posters: Human–AI Collaboration · author Q&A", "Poster Hall", "Posters",
            endTime = at(210), track = "Posters",
            description = "Posters stay on display all day. Authors stand by their posters during this Q&A slot."),
        ProgramItem("demo-s2-p1", 0, at(150), poster, "Poster Hall", "Poster", parentId = "demo-s2",
            endTime = at(210), authors = listOf("Dana Lee"), keywords = listOf("AI scientists", "productive friction", "human agency"),
            description = "Four types of productive friction (temporal, structural, interactional, boundary) and what should stay human in AI-mediated research."),
        ProgramItem("demo-s3", 0, at(30), "Accessible Conference Navigation", "Room 310", "Accessibility",
            endTime = at(90), track = "Papers"),
        ProgramItem("demo-s4", 0, at(60), "Panel: Agency and Assistance", "Room 204", "Panel", endTime = at(120), track = "Panels"),
    )
    val today = now.toLocalDate().format(DateTimeFormatter.ofPattern("MMM d, yyyy", java.util.Locale.US))
    val event = Conference("demo", "MoCHI Demo Day", "DEMO", now.year, now.zone.id)
    return Schedule(event, listOf(today), items, System.currentTimeMillis())
}

/** Venue-local status of a session relative to now, for spoken "is she presenting now" questions. */
internal fun sessionTiming(item: ProgramItem, date: String?, zone: java.time.ZoneId, now: ZonedDateTime = ZonedDateTime.now(zone)): String {
    if (date == null || item.time.isBlank()) return ""
    val day = runCatching { java.time.LocalDate.parse(date, DateTimeFormatter.ofPattern("MMM d, yyyy", java.util.Locale.US)) }.getOrNull() ?: return ""
    val begins = runCatching { ZonedDateTime.of(day, LocalTime.parse(item.time), zone) }.getOrNull() ?: return ""
    val ends = runCatching { ZonedDateTime.of(day, LocalTime.parse(item.endTime), zone) }.getOrNull()
    val minutes = java.time.Duration.between(now, begins).toMinutes()
    return when {
        now.isBefore(begins) -> if (minutes < 120) "starts in $minutes min" else "upcoming"
        ends != null && now.isBefore(ends) -> "in progress now"
        ends == null && minutes > -60 -> "started ${-minutes} min ago"
        else -> "ended"
    }
}
