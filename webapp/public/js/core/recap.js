/**
 * Recap poster (WF9): one long scroll of the user's conference. While the conference runs it covers one day; after
 * it ends, all of it. buildRecap() makes a plain model; recapHtml() renders it; drawRecapCard() paints the share card.
 *
 * Real numbers come from this phone only: My plan, the journal (scans and notes) and the programme.
 * Everything else needs data the app does not have (other attendees, coffee chats, earlier years). Those values live
 * in SAMPLE and every one is shown with a "sample" tag. When My plan has nothing for the period, the sessions
 * themselves are a sample too (m.sampled) and the page says so at the top.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const SAMPLE = {
  sessionsPct: 88, gemPeople: 19, chats: 7, chatsPct: 94, popups: 4, receptions: 2, countries: 4,
  twins: 5, twinsShare: 82, topPct: 6,
  rooms: [ // papers per year, oldest first
    { name: 'Productive Friction', n: [3, 8, 14, 21, 24] },
    { name: 'Synthetic Consensus', n: [6, 9, 11, 12, 15] },
    { name: 'Relational AI Fragility', n: [2, 4, 9, 13, 12] },
    { name: 'Agents that negotiate', n: [0, 0, 0, 0, 7], isNew: true },
  ],
};

const COLOUR_NAMES = ['Coral', 'Apricot', 'Honey', 'Lime', 'Mint', 'Jade', 'Teal', 'Sky', 'Periwinkle', 'Lavender', 'Orchid', 'Rose'];
const PERSONAS = {
  11: { name: 'The Vibe Captain', quote: 'Front row at nine, last one out of the reception.' },
  '01': { name: 'The Hallway Grandmaster', quote: 'The slides will be online forever. The people are only here for a few days.' },
  10: { name: 'The Paper Machine', quote: 'Coffee is a rumour. There is another session at half past.' },
  '00': { name: 'The Quiet Observer', quote: 'Fewer rooms, longer thoughts.' },
};
const QUADRANT = [['01', 'Hallway Grandmaster'], ['11', 'Vibe Captain'], ['00', 'Quiet Observer'], ['10', 'Paper Machine']]; // row by row, social energy up, sessions right

const hashHue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
export const roomHue = (room) => hashHue(room || 'room');
/** "9 am", "2:30 pm" from minutes after midnight. */
export const ampm = (min) => { const h = Math.floor(min / 60) % 24; const m = min % 60; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`; };
const dayName = (M, d) => new Date(`${M.days[d].iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const CITY = { sandbox: 'Pittsburgh' }; // CHI 2027 is in Pittsburgh; the sandbox feed still carries an older venue
const cityOf = (M) => { if (CITY[M.edition.id]) return CITY[M.edition.id]; const p = String(M.conference.location || '').split(',').map((x) => x.trim()).filter(Boolean); return !p.length ? '' : (p[0].split(' ').length > 2 ? p[p.length - 1] : p[0]); };
const byTime = (a, b) => (a.day - b.day) || (a.startMin - b.startMin);

/** A stand-in plan when My plan is empty: every k-th session, about five a day. Deterministic. */
function samplePlan(M, days) {
  return days.flatMap((d) => {
    const list = M.sessions.filter((s) => s.day === d && !s.cancelled && s.type !== 'Break' && s.room).sort(byTime);
    const k = Math.max(1, Math.floor(list.length / 5));
    return list.filter((_, i) => i % k === Math.floor(k / 2)).slice(0, 5);
  });
}

const editionName = (M) => M.edition.label.replace(/ sandbox$/, '');
const recapDays = (M, scope, day) => (scope === 'day' ? [day] : M.days.map((d) => d.index));
const plannedIn = (M, planIds, days) => planIds.map((id) => M.session(id)).filter((s) => s && !s.cancelled && days.includes(s.day));

/** Label of the Schedule bar and of a single-day recap sheet. */
export const TODAYS_HIGHLIGHTS = "Today's highlights";

export function recapTitle({ M, scope = 'all', day = 0 } = {}) {
  return scope === 'day' ? TODAYS_HIGHLIGHTS : `My ${editionName(M)}`;
}

/** Copy for the floating Schedule bar. "Sample preview" is only used when the plan is empty. */
export function recapBarCopy(summary) {
  const title = TODAYS_HIGHLIGHTS;
  const detail = summary.sampled ? 'Sample preview' : `${summary.count} ${summary.count === 1 ? 'session' : 'sessions'}`;
  return { title, detail, aria: `${title}. ${detail}. Open` };
}

/** Just what the bar on Sessions shows. Cheap enough for every render; buildRecap() is not. */
export function recapSummary({ M, planIds = [], scope = 'all', day = 0 }) {
  const count = plannedIn(M, planIds, recapDays(M, scope, day)).length;
  return { title: recapTitle({ M, scope, day }), count, sampled: count === 0 };
}

/** The conference-local date (YYYY-MM-DD) of a UTC timestamp. */
function localDate(M, at) {
  const d = new Date(at); if (!at || Number.isNaN(d.getTime())) return '';
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: (M.conference && M.conference.timeZone) || 'UTC' }).format(d); } catch { return d.toISOString().slice(0, 10); }
}

/**
 * The journal date a recap keeps. Decided by the clock setting, not by whether today is a conference day:
 * on the Live clock a day recap keeps that day's real date (also after the conference has ended);
 * the demo clock's day is not a real date, so it keeps every entry. 'all' always keeps every entry.
 */
export function recapJournalDay(M, { scope, day, clock }) {
  return scope === 'day' && clock === 'live' && M.days[day] ? M.days[day].iso : null;
}

/**
 * scope 'day' (with day index) or 'all'. journal: store.journal(). journalDay: ISO date to keep for a day recap,
 * or null to keep every entry (the demo clock's day is not a real date).
 */
export function buildRecap({ M, planIds = [], journal = [], scope = 'all', day = 0, journalDay = null }) {
  const days = recapDays(M, scope, day);
  let sessions = plannedIn(M, planIds, days).sort(byTime);
  const sampled = sessions.length === 0;
  if (sampled) sessions = samplePlan(M, days).sort(byTime);
  const name = editionName(M);
  const onDay = (d) => sessions.filter((s) => s.day === d);

  // the grind: bars per day (whole conference) or per hour (one day)
  let bars;
  if (scope === 'day') {
    const hours = sessions.map((s) => Math.floor(s.startMin / 60));
    const from = hours.length ? Math.min(...hours) : 9; const to = hours.length ? Math.max(...hours) : 17;
    bars = Array.from({ length: to - from + 1 }, (_, i) => ({ label: ampm((from + i) * 60).replace(' ', ''), n: hours.filter((h) => h === from + i).length }));
  } else bars = M.days.map((d) => ({ label: d.label.split(' ')[0], n: onDay(d.index).length }));
  const peak = Math.max(1, ...bars.map((b) => b.n));
  const topAt = bars.findIndex((b) => b.n === peak); bars.forEach((b, i) => { b.top = i === topAt; });
  const busyDay = scope === 'day' ? day : (M.days.map((d) => d.index).sort((a, b) => onDay(b).length - onDay(a).length)[0] ?? 0);
  const busyList = onDay(busyDay);
  const route = busyList.map((s) => s.room).filter((r, i, a) => r && r !== a[i - 1]);
  const busiest = { day: busyDay, name: dayName(M, busyDay), n: busyList.length, from: busyList.length ? ampm(busyList[0].startMin) : '', to: busyList.length ? ampm(Math.max(...busyList.map((s) => s.endMin))) : '', rooms: new Set(route).size, route };

  // taste: one tile per session, sized by the papers in it
  const topics = sessions.map((s) => ({ label: s.title.replace(/^WS\d+:\s*/, ''), n: Math.max(1, s.itemIds.length) })).sort((a, b) => b.n - a.n).slice(0, 14);
  const types = new Map(); sessions.forEach((s) => types.set(s.type, (types.get(s.type) || 0) + 1));
  const score = sessions.length ? Math.round(100 * (1 - [...types.values()].reduce((t, n) => t + (n / sessions.length) ** 2, 0))) : 0;

  // colour: circular mean of the room hues
  let x = 0; let y = 0;
  sessions.forEach((s) => { const a = roomHue(s.room) * Math.PI / 180; x += Math.cos(a); y += Math.sin(a); });
  const hue = Math.round(((Math.atan2(y, x) * 180 / Math.PI) + 360) % 360);
  const colour = { hue, css: `hsl(${hue} 62% 74%)`, name: COLOUR_NAMES[Math.floor(((hue + 15) % 360) / 30)] };

  // hallway: what this phone logged
  // e.at is UTC: an 8:30 pm scan in Pittsburgh is already tomorrow there. Entries without an edition predate the field.
  const log = journal.filter((e) => e && !e.example && (!e.edition || e.edition === M.edition.id) && (!journalDay || localDate(M, e.at) === journalDay));
  const badges = log.filter((e) => e.type === 'badge');
  const hallway = { badges: badges.length, posters: log.filter((e) => e.type === 'poster').length, notes: log.filter((e) => e.type === 'note').length, institutions: new Set(badges.map((e) => e.match && e.match.sub).filter(Boolean)).size };

  // FOMO: the most sessions planned for the same minute
  let fomo = { n: 0 };
  for (const s of sessions) {
    const n = sessions.filter((o) => o.day === s.day && o.startMin <= s.startMin && s.startMin < o.endMin).length;
    if (n > fomo.n) fomo = { n, day: dayName(M, s.day), at: ampm(s.startMin) };
  }

  const social = hallway.badges + hallway.posters + hallway.notes;
  const key = `${social >= 3 ? 1 : 0}${sessions.length / days.length >= 4 ? 1 : 0}`.split('').reverse().join(''); // [sessions][social]
  const persona = { key, ...PERSONAS[key] };
  const year = Number((name.match(/\d{4}/) || [])[0]) || Number(M.conference.year) || new Date().getFullYear(); // the edition's year (the sandbox feed carries older dates)
  return {
    scope, day, sampled, name, city: cityOf(M), nDays: M.days.length, title: recapTitle({ M, scope, day }),
    dayName: scope === 'day' ? dayName(M, day) : '', dayIndex: day, lastDay: day === M.days.length - 1,
    count: sessions.length, first: sessions[0] ? { title: sessions[0].title, day: dayName(M, sessions[0].day), at: ampm(sessions[0].startMin), room: sessions[0].room } : null,
    bars, busiest, topics, top3: topics.slice(0, 3).map((t) => t.label), score, colour, hallway, fomo, persona,
    years: SAMPLE.rooms[0].n.map((_, i) => year - (SAMPLE.rooms[0].n.length - 1 - i)), sample: SAMPLE,
  };
}

// ---------- HTML ----------
const S = '<span class="rc-s">sample</span>';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function cityArt() { // a flat skyline at the meeting of two rivers: dotted hills, block towers, a yellow bridge, three sparks
  const B = [[18, 128, 26, 60, 'gold'], [44, 150, 22, 38, 'pink', 1], [66, 118, 20, 70, 'orange'], [86, 132, 24, 56, 'pink', 1], [110, 140, 26, 48, 'blue'], [136, 150, 30, 38, 'gold', 1],
    [160, 84, 30, 104, 'blue'], [190, 136, 22, 52, 'pink'], [212, 100, 34, 88, 'gold', 1], [246, 146, 24, 42, 'orange', 1], [270, 124, 22, 64, 'blue'], [292, 112, 20, 76, 'orange'], [312, 148, 24, 40, 'gold']];
  const towers = B.map(([x, y, w, h, c, dot]) => `<rect class="${c}" x="${x}" y="${y}" width="${w}" height="${h}"/>${dot ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#rc-dots)"/>` : `<line x1="${x + w - 5}" y1="${y + 6}" x2="${x + w - 5}" y2="${y + h}"/>`}`).join('');
  const crown = [214, 222, 230, 238].map((x) => `<path class="gold" d="M${x} 100l3-9 3 9z"/>`).join('');
  const spark = (x, y, r, c) => `<path class="${c}" d="M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}z"/>`;
  return `<svg class="rc-art" viewBox="0 0 350 250" role="img" aria-label="Poster art: a city skyline between two rivers, with a yellow bridge">
    <defs><pattern id="rc-dots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.5" fill="#fff" opacity=".85"/><circle cx="6" cy="6" r="1.5" fill="#fff" opacity=".85"/></pattern></defs>
    <path class="lav" d="M0 128q30-14 60-4t62-6 60 2 62-8 60 6 46-4v80H0z"/><path d="M0 128q30-14 60-4t62-6 60 2 62-8 60 6 46-4v80H0z" fill="url(#rc-dots)"/>
    <rect class="river" x="0" y="184" width="350" height="66"/><path class="sand" d="M0 182h350v10L175 244 0 192z"/>
    <g class="towers">${towers}${crown}</g>
    <g class="span"><path d="M0 204h350"/><path d="M-20 204q34-34 68 0M302 204q34-34 68 0"/></g>
    <circle cx="175" cy="226" r="7" fill="#fff"/><circle class="river" cx="175" cy="226" r="3.5"/>
    ${spark(282, 34, 22, 'navy')}${spark(318, 52, 15, 'gold')}${spark(296, 74, 13, 'coral')}</svg>`;
}

function streamSvg(m) { // stacked bands, thickness = papers that year (sample)
  const rooms = m.sample.rooms; const n = m.years.length; const W = 340; const H = 190;
  const total = Math.max(...m.years.map((_, i) => rooms.reduce((t, r) => t + r.n[i], 0)));
  const xs = m.years.map((_, i) => 10 + i * (W - 20) / (n - 1));
  const base = m.years.map(() => 0);
  const bands = rooms.map((r, k) => {
    const lo = base.slice(); r.n.forEach((v, i) => { base[i] += v; });
    const yy = (v) => (H - 8 - v / total * (H - 16)).toFixed(1);
    const up = xs.map((px, i) => `${px.toFixed(1)},${yy(base[i])}`); const down = xs.map((px, i) => `${px.toFixed(1)},${yy(lo[i])}`).reverse();
    return `<polygon class="b${k}" points="${[...up, ...down].join(' ')}"/>`;
  }).join('');
  return `<svg class="rc-stream" viewBox="0 0 ${W} ${H}" role="img" aria-label="Sample chart: four rooms growing from ${m.years[0]} to ${m.years[n - 1]}">${bands}</svg>`;
}

const sec = (cls, eyebrow, inner) => `<section class="rc-sec ${cls}" aria-label="${esc(eyebrow)}"><p class="rc-eye">${esc(eyebrow)}</p>${inner}</section>`;

export function recapHtml(m, { days = [], canShare = false } = {}) {
  const day = m.scope === 'day';
  const span = day ? m.dayName : `${m.nDays} days`;
  const scopeNav = `<nav class="rc-scope" aria-label="Recap period">${days.map((d) => `<a href="#/recap/day/${d.index}" ${day && d.index === m.dayIndex ? 'aria-current="page"' : ''}>${esc(d.label.split(' ')[0])}</a>`).join('')}<a href="#/recap/all" ${day ? '' : 'aria-current="page"'}>All ${m.nDays} days</a></nav>`;

  const opening = sec('rc-open', 'Opening', `${cityArt()}
    <h1 class="rc-h">${esc(m.city)}.<br>${esc(day ? `${m.dayName}.` : `${m.nDays} days.`)}</h1>
    ${m.first ? `<p class="rc-p">${day ? `Your ${esc(m.dayName)} in ${esc(m.city)} began at <b>${esc(m.first.at)}</b>` : `You spent ${m.nDays} days in ${esc(m.city)}. At <b>${esc(m.first.at)} on ${esc(m.first.day)}</b> your ${esc(m.name)} began`}, with <b>${esc(m.first.title)}</b>.</p>` : ''}
    <p class="rc-scroll" aria-hidden="true">Scroll ↓</p>`);

  const b = m.busiest;
  const grind = sec('rc-grind', day ? 'The day' : 'The grind', `<p class="rc-big">${m.count}</p>
    <p class="rc-sub">${m.count === 1 ? 'session' : 'sessions'}, more than ${m.sample.sessionsPct}% of attendees ${S}</p>
    <div class="rc-bars" role="img" aria-label="${esc(m.bars.map((x) => `${x.label}: ${x.n}`).join(', '))}">${m.bars.map((x) => `<div class="${x.top ? 'top' : ''}"><i style="height:${Math.max(4, Math.round(100 * x.n / Math.max(1, ...m.bars.map((k) => k.n))))}%"></i><span>${esc(x.label)}</span></div>`).join('')}</div>
    ${b.n ? `<p class="rc-p">${day ? 'It ran' : `${esc(b.name)} was your hardest day:`} <b>${esc(b.from)} to ${esc(b.to)}, ${plural(b.rooms, 'room')}</b>${b.rooms <= 2 ? ', and you barely left your seat' : ''}.</p>
    <ol class="rc-route" aria-label="${esc(b.name)} route, room by room">${b.route.slice(0, 7).map((r) => `<li><i style="background:hsl(${roomHue(r)} 62% 60%)"></i>${esc(r)}</li>`).join('')}</ol>` : ''}`);

  const tile = (t, i) => `<span class="t${Math.min(i, 3)}">${esc(t.label)}</span>`;
  const taste = sec('rc-taste', 'Your taste', `<p class="rc-score">Cross-track score<br><b>${m.score}</b></p>
    <div class="rc-tiles" aria-hidden="true">${m.topics.map(tile).join('')}</div>
    <p class="rc-p"><b>Your taste: ${m.score >= 50 ? 'a carefully curated cross-track collection' : 'deep in one track, and proud of it'}.</b></p>
    <p class="rc-note">Tile size = papers in the session. The dark tiles are your top 3: ${esc(m.top3.join('; '))}. The score is how evenly your sessions spread across session types.</p>
    <div class="rc-gem"><p class="rc-eye">Hidden gem</p><p class="rc-p">You were one of only <b>${m.sample.gemPeople} people</b> ${S} at <b>${esc((m.topics[m.topics.length - 1] || { label: 'a workshop' }).label)}</b>. Sharp eye.</p></div>`);

  const colour = `<section class="rc-sec rc-colour" aria-label="Your colour" style="--rc-c:${m.colour.css}"><p class="rc-eye">Your colour</p>
    <p class="rc-h">${esc(m.colour.name)}</p>
    <p class="rc-p">is the average colour of your ${esc(day ? m.dayName : m.name)}.</p>
    <p class="rc-p">Each room has a colour. Blend the ${plural(m.count, 'session')} you joined and you get this one: curious, calm, a little contrarian.</p>
    <p class="rc-note">Colour = the mix of your rooms' colours. The personality line is playful, not a measurement.</p></section>`;

  const years = sec('rc-years', 'Your rooms over the years', `<p class="rc-h2">${m.years[0]} → ${m.years[m.years.length - 1]} ${S}</p>
    <p class="rc-sub">How your rooms grew</p>
    ${streamSvg(m)}
    <div class="rc-yrs" aria-hidden="true">${m.years.map((yv) => `<span>${yv}</span>`).join('')}</div>
    <ul class="rc-legend">${m.sample.rooms.map((r, k) => `<li><i class="b${k}"></i>${r.isNew ? 'New: ' : ''}${esc(r.name)}</li>`).join('')}</ul>
    <p class="rc-p">You joined <b>Productive Friction</b> the year after it took off: from ${m.sample.rooms[0].n[0]} papers in ${m.years[0]} to ${m.sample.rooms[0].n[3]} in ${m.years[3]}.</p>
    <p class="rc-p">And you helped start a new room: <b>Agents that negotiate</b>.</p>
    <p class="rc-note">Band thickness = papers that year. Every number in this section is a sample: the app has no history of earlier years on this phone.</p>`);

  const h = m.hallway;
  const hallway = sec('rc-hall', 'Hallway track', `<p class="rc-big">${m.sample.chats}</p>
    <p class="rc-sub">coffee chats you started, more than ${m.sample.chatsPct}% of attendees ${S}</p>
    <p class="rc-p">Add <b>${m.sample.popups} pop-ups</b> and <b>${m.sample.receptions} receptions</b> ${S}. You may have found more ideas in the hallway than in the seats.</p>
    <dl class="rc-stats"><div><dt>${h.badges}</dt><dd>${h.badges === 1 ? 'badge' : 'badges'} scanned</dd></div><div><dt>${h.posters}</dt><dd>${h.posters === 1 ? 'poster' : 'posters'} scanned</dd></div><div><dt>${h.notes}</dt><dd>${h.notes === 1 ? 'note' : 'notes'} taken</dd></div><div><dt>${h.institutions}</dt><dd>${h.institutions === 1 ? 'institution' : 'institutions'}</dd></div><div><dt>${m.sample.countries}</dt><dd>countries ${S}</dd></div></dl>
    ${h.badges + h.posters + h.notes ? '' : '<p class="rc-note">Scan a badge or a poster in Ask MoCHI and it is counted here.</p>'}`);

  const quirks = sec('rc-quirks', day ? 'Quirks' : 'Quirks (the two that stood out)', `<div class="rc-card"><p class="rc-eye">FOMO index</p>
      ${m.fomo.n >= 2 ? `<p class="rc-p">${esc(m.fomo.day)}, ${esc(m.fomo.at)}: you saved <b>${m.fomo.n} sessions at the same time</b>. One body, ${m.fomo.n === 2 ? 'two' : 'many'} curiosities.</p><div class="rc-stack" aria-hidden="true">${'<i></i>'.repeat(Math.min(m.fomo.n, 5))}</div>` : '<p class="rc-p">No two sessions at the same time. <b>One body, one curiosity at a time.</b></p>'}</div>
    <div class="rc-card"><p class="rc-eye">Parallel universe</p>
      <p class="rc-p"><b>${m.sample.twins} attendees</b> shared ${m.sample.twinsShare}% of your schedule ${S}. You probably passed each other at the elevators many times.</p>
      <p class="rc-note">MoCHI has no accounts, so it cannot find them yet. Only people who opt in could ever be contacted.</p></div>`);

  const persona = sec('rc-persona', `Your ${m.name} persona`, `<p class="rc-h">${esc(m.persona.name)}</p>
    <blockquote class="rc-quote">“${esc(m.persona.quote)}”</blockquote>
    <div class="rc-quad" role="img" aria-label="Persona map. Up: social energy. Right: sessions. You are ${esc(m.persona.name)}.">${QUADRANT.map(([k, n]) => `<span class="${k === m.persona.key ? 'me' : ''}">${n}</span>`).join('')}</div>
    <p class="rc-axes" aria-hidden="true"><span>↑ Social energy</span><span>Sessions →</span></p>
    <p class="rc-note">${m.sampled ? 'From the sample sessions, since My plan is empty, and' : 'From your sessions per day and'} what you scanned or noted. Playful, not a measurement.</p>`);

  const teaser = sec('rc-persona rc-teaser', 'Still to come', `<p class="rc-h2">${m.lastDay ? 'That was the last day.' : `Day ${m.dayIndex + 1} of ${m.nDays}.`}</p>
    <p class="rc-p">Your persona and your rooms over the years arrive with the full recap, once ${esc(m.name)} ends.</p>
    <a class="rc-btn" href="#/recap/all">Preview all ${m.nDays} days</a>`);

  const head = day ? m.topics[0] ? m.topics[0].label : m.dayName : m.persona.name;
  const sp = m.sampled ? ' · sample' : ''; // with a sample plan, every number on the card comes from it
  const share = sec('rc-share', 'Share', `<fieldset class="rc-fmt"><legend class="sr-only">Card shape</legend>
      <label><input type="radio" name="rc-fmt" value="story" checked><span>Story 9:16</span></label><label><input type="radio" name="rc-fmt" value="square"><span>Square 1:1</span></label><label><input type="radio" name="rc-fmt" value="wide"><span>Wide</span></label></fieldset>
    <div class="rc-sharecard" id="rc-card" style="--rc-c:${m.colour.css}" data-title="${esc(m.title)}" data-sample="${m.sampled ? 1 : ''}" data-head="${esc(head)}" data-foot="${esc(`${m.name} · ${m.city} · MoCHI`)}">
      <p class="rc-eye">${esc(m.title)}${day ? '' : ' persona'}</p>
      ${m.sampled ? '<p class="rc-cardtag">Sample, not your data</p>' : ''}
      <p class="rc-h2" data-f="persona">${esc(head)}</p>
      <dl><div data-f="sessions"><dt>${m.count}</dt><dd>Sessions${sp}</dd></div><div data-f="chats"><dt>${m.sample.chats}</dt><dd>Chats started · sample</dd></div><div data-f="top"><dt>Top ${m.sample.topPct}%</dt><dd>Hallway track · sample</dd></div><div data-f="keyword"><dt class="txt">${esc(m.top3[0] || '')}</dt><dd>Top session${sp}</dd></div></dl>
      <p class="rc-foot">${esc(`${m.name} · ${m.city} · MoCHI`)}</p>
    </div>
    <label class="rc-switch"><input type="checkbox" id="rc-hide"><span>Hide all numbers</span></label>
    <fieldset class="rc-show"><legend>Choose what to show</legend>${[['sessions', 'Sessions'], ['chats', 'Chats'], ['top', 'Top %'], ['keyword', 'Top session'], ['persona', day ? 'Headline' : 'Persona']].map(([k, l]) => `<label><input type="checkbox" data-show="${k}" checked><span>${l}</span></label>`).join('')}</fieldset>
    <div class="rc-actions">${canShare ? '<button class="rc-btn" type="button" data-act="recap-share">Share</button>' : ''}<button class="rc-btn ${canShare ? 'ghost' : ''}" type="button" data-act="recap-save">Save image</button></div>
    <p class="rc-note">Names of people you met never appear. Private until you share it.</p>`);

  return `<article class="recap" id="recap">
    <header class="rc-top"><b>${esc(m.title)}</b><span><button type="button" data-act="recap-to-share">Share</button><a href="#/schedule" aria-label="${esc(m.title === TODAYS_HIGHLIGHTS ? "Close today's highlights" : 'Close the recap')}">✕</a></span></header>
    ${scopeNav}
    ${m.sampled ? `<p class="rc-banner">Sample recap. My plan has no sessions for ${esc(day ? m.dayName : m.name)}, so these are stand-ins. <a href="#/schedule">Add sessions</a> to see your own.</p>` : `<p class="rc-banner">Anything tagged ${S} is a stand-in: it needs data from other attendees, which this phone does not have.</p>`}
    ${opening}${grind}${taste}${colour}${day ? '' : years}${hallway}${quirks}${day ? teaser : persona}${share}
  </article>`;
}

/** Break text into at most maxLines lines of maxW (measured by measure); the last line ends in … if text was cut. */
export function fitLines(text, measure, maxW, maxLines = 2) {
  const lines = []; let line = '';
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    const t = line ? `${line} ${w}` : w;
    if (line && measure(t) > maxW) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  let last = lines.slice(maxLines - 1).join(' ');
  while (last && measure(`${last}…`) > maxW) last = last.slice(0, -1);
  return [...lines.slice(0, maxLines - 1), `${last.trimEnd()}…`];
}

/** Paint the share card. card: { title, head, foot, colour, sample, fields: [{value, label}], format: 'story'|'square'|'wide' }. */
export function drawRecapCard(canvas, card) {
  const [W, H] = { story: [1080, 1920], square: [1080, 1080], wide: [1600, 900] }[card.format] || [1080, 1920];
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d'); const pad = 90;
  g.fillStyle = '#1d2f57'; g.fillRect(0, 0, W, H);
  g.fillStyle = card.colour || '#F2676A'; g.beginPath(); g.arc(W - pad, pad, H * 0.2, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff'; g.textBaseline = 'top';
  g.font = '600 34px Inter, system-ui, sans-serif'; g.fillText(card.title, pad, pad);
  if (card.sample) { g.fillStyle = '#F2B32B'; g.font = '700 30px Inter, system-ui, sans-serif'; g.fillText('SAMPLE, NOT YOUR DATA', pad, pad + 56); g.fillStyle = '#ffffff'; }
  let y = H * 0.24;
  if (card.head) {
    g.font = '800 84px "Playfair Display", Georgia, serif';
    const lines = fitLines(card.head, (t) => g.measureText(t).width, W - pad * 2, 2);
    lines.forEach((l, i) => g.fillText(l, pad, y + i * 96, W - pad * 2));
    y += (lines.length - 1) * 96 + 150;
  }
  const bottom = H - pad - 28 - 24; // the footer's top, less a gap
  const cols = card.format === 'wide' ? 4 : 2; const cw = (W - pad * 2) / cols;
  card.fields.forEach((f, i) => {
    const fx = pad + (i % cols) * cw; const fy = y + Math.floor(i / cols) * 210;
    if (fy + 112 + 28 > bottom) return; // no room left above the footer
    g.fillStyle = '#F2B32B'; g.font = `800 ${String(f.value).length > 9 ? 40 : 88}px "Playfair Display", Georgia, serif`; g.fillText(String(f.value).slice(0, 26), fx, fy + (String(f.value).length > 9 ? 40 : 0), cw - 20);
    g.fillStyle = '#c9c6e6'; g.font = '500 28px Inter, system-ui, sans-serif'; g.fillText(f.label, fx, fy + 112, cw - 20);
  });
  g.fillStyle = '#c9c6e6'; g.font = '500 28px Inter, system-ui, sans-serif'; g.fillText(card.foot, pad, H - pad - 28);
  return canvas;
}
