/**
 * Breaks and meals ("coffee time", "next break", "lunch today") and recurring sessions (several sessions with one title).
 * Answers list every matching session, ordered from the app clock: on now, then upcoming, then the ones that are over.
 * Pure; unit tested in tests/breaks.test.mjs.
 */
import { fold } from './program.js';

const t = (s) => fold(s.title);
/** Which sessions count for each kind. Break-type sessions, plus title words ("Late-breaking Work" never matches). */
export const BREAK_KINDS = {
  coffee: { one: 'coffee break', many: 'coffee breaks', test: (s) => /\b(coffee|tea break)\b/.test(t(s)) || (s.type === 'Break' && !/\blunch\b/.test(t(s))) },
  lunch: { one: 'lunch', many: 'lunches', test: (s) => /\blunch(box)?\b/.test(t(s)) },
  reception: { one: 'reception', many: 'receptions', test: (s) => /\breceptions?\b/.test(t(s)) },
  break: { one: 'break', many: 'breaks', test: (s) => s.type === 'Break' || /\b(coffee|lunch|lunchbox|breaks?)\b/.test(t(s)) },
};

/** Word typed -> kind. */
export function breakKind(word) {
  const w = fold(word);
  if (/^(coffee|tea)/.test(w)) return 'coffee';
  if (/^lunch/.test(w)) return 'lunch';
  if (/^reception/.test(w)) return 'reception';
  return 'break';
}

const byTime = (a, b) => (a.day - b.day) || (a.startMin - b.startMin) || a.title.localeCompare(b.title);
export const isOnNow = (s, { day, minute }) => s.day === day && s.startMin <= minute && minute < s.endMin;
export const isUpcoming = (s, { day, minute }) => s.day > day || (s.day === day && s.startMin > minute);

/** On now first, then upcoming by time, then the ones that are over (by time). */
export function upcomingFirst(list, clock) {
  const now = []; const next = []; const past = [];
  for (const s of list.slice().sort(byTime)) (isOnNow(s, clock) ? now : isUpcoming(s, clock) ? next : past).push(s);
  return { now, next, past, ordered: [...now, ...next, ...past] };
}

/** Every session with the same (folded) title as `s`, not cancelled. */
export function sameTitleSessions(M, s) {
  const k = t(s);
  return M.sessions.filter((x) => !x.cancelled && t(x) === k);
}

const range = (s) => (s.start === s.end ? s.start : `${s.start}–${s.end}`);
export function dayWord(M, d, clock) {
  if (d === clock.day) return 'today';
  if (d === clock.day + 1) return 'tomorrow';
  return M.days[d] ? M.days[d].label : '';
}
const where = (s) => s.room || 'room to be announced';
const joinAnd = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * { kind, when: null|'today'|'tomorrow', next } -> { list, ordered, now, next, past, lines }.
 * `ordered` is what to show as cards (on now, then upcoming; past ones only when nothing is left).
 */
export function breaksAnswer(M, { kind = 'break', when = null } = {}, clock) {
  const K = BREAK_KINDS[kind] || BREAK_KINDS.break;
  const all = M.sessions.filter((s) => !s.cancelled && s.day != null && K.test(s)).sort(byTime);
  const label = M.edition.label;
  if (!all.length) {
    return { list: [], ordered: [], now: [], next: [], past: [], lines: [`The ${label} programme lists no ${K.many}.${kind === 'coffee' || kind === 'break' ? ' Check the venue signs or the conference app for catering times.' : ''}`] };
  }
  const scopeDay = when === 'today' ? clock.day : when === 'tomorrow' ? clock.day + 1 : null;
  const list = scopeDay == null ? all : all.filter((s) => s.day === scopeDay);
  const { now, next, past, ordered } = upcomingFirst(list, clock);
  const lines = [];
  const named = (s) => (fold(s.title) === fold(K.one) ? '' : ` ${s.title}`);
  for (const s of now) lines.push(`${s.title} is on now until ${s.end}, ${where(s)}.`);
  if (next[0]) lines.push(`${now.length ? 'After that' : `Next ${K.one}`}: ${dayWord(M, next[0].day, clock)} ${range(next[0])}, ${where(next[0])}${named(next[0]) ? ` (${next[0].title})` : ''}.`);
  const left = now.length + next.length;
  if (!left) {
    const later = upcomingFirst(all, clock).next[0];
    lines.push(`No more ${K.many}${scopeDay == null ? '' : ` ${dayWord(M, scopeDay, clock)}`}.${later ? ` Next: ${dayWord(M, later.day, clock)} ${range(later)}, ${where(later)}.` : ''}`);
  }
  // all of them, grouped by day; when some are still to come, days that are over are only named
  const days = new Map();
  for (const s of list) { if (!days.has(s.day)) days.set(s.day, []); days.get(s.day).push(s); }
  const counts = [...days.values()].map((x) => x.length);
  const mode = counts.slice().sort((x, y) => counts.filter((c) => c === y).length - counts.filter((c) => c === x).length || y - x)[0];
  if (scopeDay == null && days.size > 1) lines.push(`There ${list.length === 1 ? 'is' : 'are'} ${list.length} in the programme, ${counts.every((c) => c === mode) ? '' : 'usually '}${mode} a day:`);
  else if (list.length > 1) lines.push(`${list.length} ${list[0].day === clock.day ? 'today' : `on ${M.days[list[0].day].label}`}:`);
  const overDays = [];
  for (const [d, xs] of days) {
    if (left && scopeDay == null && d < clock.day) { overDays.push(d); continue; }
    const oneRoom = xs.every((s) => s.room === xs[0].room);
    const parts = xs.map((s) => `${range(s)}${named(s)}${oneRoom ? '' : `, ${where(s)}`}${left && !isOnNow(s, clock) && !isUpcoming(s, clock) ? ' (over)' : ''}`);
    lines.push(`${M.days[d].label}${d === clock.day ? ' (today)' : ''}: ${joinAnd(parts)}${oneRoom ? `, ${where(xs[0])}` : ''}.`);
  }
  if (overDays.length) lines.push(`${overDays.length === 1 ? M.days[overDays[0]].label : `${M.days[overDays[0]].label} to ${M.days[overDays[overDays.length - 1]].label}`}: over.`);
  return { list, ordered: now.length || next.length ? [...now, ...next] : ordered, now, next, past, lines };
}

/** Answer for a title that several sessions share (a recurring session), from the app clock. */
export function recurringAnswer(M, sessions, clock) {
  const { now, next, past, ordered } = upcomingFirst(sessions, clock);
  const s0 = sessions[0];
  const lines = [`${s0.title}: ${sessions.length} times in the programme.`];
  for (const s of now) lines.push(`On now until ${s.end}, ${where(s)}.`);
  if (next[0]) lines.push(`${now.length ? 'After that' : 'Next'}: ${dayWord(M, next[0].day, clock)} ${range(next[0])}, ${where(next[0])}.`);
  if (!now.length && !next.length) lines.push('All of them are over.');
  if (next.length > 1) lines.push(`Then ${joinAnd(next.slice(1, 4).map((s) => `${dayWord(M, s.day, clock)} ${s.start}`))}${next.length > 4 ? ` and ${next.length - 4} more` : ''}.`);
  return { ordered: now.length || next.length ? [...now, ...next, ...past] : ordered, now, next, past, lines };
}
