(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AcmCalendarUtils = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function parseClock(value) {
    const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?$/i);
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = match[3]?.toLowerCase();
    if (minute > 59 || hour > (period ? 12 : 23)) return null;
    if (period === 'p' && hour !== 12) hour += 12;
    if (period === 'a' && hour === 12) hour = 0;
    return { hour, minute };
  }

  function localDateTime(date, time) {
    const clock = parseClock(time);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) || !clock) return null;
    return `${date}T${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}:00`;
  }

  function zonedToUtc(date, time, timeZone) {
    const clock = parseClock(time);
    const dateMatch = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!clock || !dateMatch || !timeZone) return null;
    const target = Date.UTC(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]), clock.hour, clock.minute);
    let guess = target;
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    for (let pass = 0; pass < 3; pass += 1) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
      const observed = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
      guess += target - observed;
    }
    return new Date(guess);
  }

  function escapeIcs(value) {
    return String(value || '')
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function utcStamp(value) {
    return value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  function foldIcsLine(line) {
    const encoder = new TextEncoder();
    const chunks = [];
    let current = '';
    let limit = 75;
    for (const character of String(line)) {
      if (current && encoder.encode(current + character).length > limit) {
        chunks.push(current);
        current = character;
        limit = 74;
      } else {
        current += character;
      }
    }
    chunks.push(current);
    return chunks.join('\r\n ');
  }

  function eventDescription(session, meta) {
    return [
      session.parent_session ? `Program theme: ${session.parent_session}` : '',
      Array.isArray(session.speakers) && session.speakers.length ? `Speakers: ${session.speakers.join(', ')}` : '',
      session.abstract || '',
      session.personal_note ? `My note:\n${session.personal_note}` : '',
      session.source_url || meta.source || '',
    ].filter(Boolean).join('\n\n');
  }

  /** Without meta.venue_address / meta.offsite_addresses (CSCW) this is the original `room || venue || location`. */
  function eventLocation(session, meta) {
    const room = String(session.room || '').trim();
    const offsite = meta.offsite_addresses && room ? meta.offsite_addresses[room] : '';
    if (offsite) return `${room}, ${offsite}`;
    if (meta.venue_address) return [room, meta.venue, meta.venue_address].filter(Boolean).join(', ');
    return session.room || meta.venue || meta.location || '';
  }

  function eventKey(session, meta) {
    const prefix = (meta && meta.slug) || 'cscw26';
    return `${prefix}-${String(session.stable_id || session.id).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  }

  function toGoogleEvent(session, meta) {
    const start = localDateTime(session.date_iso, session.start_time);
    const end = localDateTime(session.date_iso, session.end_time);
    if (!start || !end || !meta.timezone) return null;
    return {
      summary: session.title,
      location: eventLocation(session, meta),
      description: eventDescription(session, meta),
      start: { dateTime: start, timeZone: meta.timezone },
      end: { dateTime: end, timeZone: meta.timezone },
      extendedProperties: { private: { papersclawUid: eventKey(session, meta) } },
      source: session.source_url ? { title: 'Official program', url: session.source_url } : undefined,
    };
  }

  function buildIcs(sessions, meta, generatedAt = new Date()) {
    const events = sessions.map((session) => {
      const start = zonedToUtc(session.date_iso, session.start_time, meta.timezone);
      const end = zonedToUtc(session.date_iso, session.end_time, meta.timezone);
      if (!start || !end || end <= start) return null;
      return [
        'BEGIN:VEVENT',
        `UID:${escapeIcs(eventKey(session, meta))}@papersclaw`,
        `DTSTAMP:${utcStamp(generatedAt)}`,
        `DTSTART:${utcStamp(start)}`,
        `DTEND:${utcStamp(end)}`,
        `SUMMARY:${escapeIcs(session.title)}`,
        `LOCATION:${escapeIcs(eventLocation(session, meta))}`,
        `DESCRIPTION:${escapeIcs(eventDescription(session, meta))}`,
        'END:VEVENT',
      ].join('\r\n');
    }).filter(Boolean);
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//PapersClaw//${meta.conference || 'CSCW 2026'}//EN`, 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR', '']
      .join('\r\n')
      .split('\r\n')
      .map(foldIcsLine)
      .join('\r\n');
  }

  function validSessions(sessions) {
    return sessions.filter((session) => session.date_iso && parseClock(session.start_time) && parseClock(session.end_time));
  }

  return { buildIcs, eventKey, eventLocation, foldIcsLine, localDateTime, parseClock, toGoogleEvent, validSessions, zonedToUtc };
}));
