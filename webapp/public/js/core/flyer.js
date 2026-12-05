/**
 * Post-conference flyer: a poster-style summary of the user's own journal (notes, saved photos, matched programme
 * items) and saved items. Template-based and on the device: every line on it is the user's own words, a photo they
 * took, or a title / name / organisation / room / time copied from the programme. No AI service, nothing invented.
 * buildFlyer() makes a plain model; flyerHtml() renders it for the screen and for print (A4 / Letter, "Print / save
 * as PDF"); drawFlyer() paints the same model to a canvas for "Save as PNG".
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** ISO date of the last programme day (null when the programme has no days). */
export function conferenceEnd(M) { const d = M && M.days && M.days[M.days.length - 1]; return d ? d.iso : null; }

/** Has the conference ended? True from the day after the last programme day, in the conference's time zone. */
export function conferenceEnded(M, now = new Date()) {
  const end = conferenceEnd(M); if (!end) return false;
  let today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: (M.conference && M.conference.timeZone) || 'UTC' }).format(now); } catch { today = now.toISOString().slice(0, 10); }
  return today > end;
}

/** "13–17 April 2026" from the first and last programme day. */
export function dateRange(M) {
  const a = M.days && M.days[0] && M.days[0].iso; const b = conferenceEnd(M);
  if (!a || !b) return '';
  const [ya, ma, da] = a.split('-').map(Number); const [yb, mb, db] = b.split('-').map(Number);
  if (a === b) return `${da} ${MONTHS[ma - 1]} ${ya}`;
  if (ya === yb && ma === mb) return `${da}–${db} ${MONTHS[ma - 1]} ${ya}`;
  return `${da} ${MONTHS[ma - 1]} – ${db} ${MONTHS[mb - 1]} ${yb}`;
}

export function buildFlyer({ M, journal = [], saved = [], interests = '', planCount = 0 }) {
  const entries = journal.slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const photos = entries.filter((e) => e.photoId);
  const people = entries.filter((e) => e.type === 'badge' && e.match && e.match.kind === 'person').map((e) => ({ name: e.match.title, org: e.match.sub || '', id: e.match.id, note: e.text || '', photoId: e.photoId, entryId: e.id, example: !!e.example }));
  const papers = entries.filter((e) => e.type === 'poster' && e.match && e.match.kind === 'paper').map((e) => {
    const it = M.item(e.match.id); const s = it && it.sessionId && M.session(it.sessionId);
    const authors = it ? it.authors.map((a) => a.name).filter(Boolean) : [];
    const where = s ? `${M.days[s.day].label} ${(it.start || s.start)}${s.room ? ` · ${s.room}` : ''}` : '';
    return { at: e.at, title: e.match.title, authors: authors.length > 4 ? `${authors.slice(0, 4).join(', ')} and ${authors.length - 4} more` : authors.join(', '), where, id: e.match.id, note: e.text || '', photoId: e.photoId, entryId: e.id, example: !!e.example };
  });
  // posters that are not in the programme: what they said (title and authors read from the photo)
  for (const e of entries) {
    const r = e.type === 'poster' && !e.match && e.result && e.result.read;
    if (!r || !r.title) continue;
    const a = r.authors || [];
    papers.push({ at: e.at, title: r.title, authors: a.length > 4 ? `${a.slice(0, 4).join(', ')} and ${a.length - 4} more` : a.join(', '), where: 'Not in the programme', id: '', note: e.text || '', photoId: e.photoId, entryId: e.id, example: !!e.example, read: true });
  }
  papers.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const notes = entries.filter((e) => e.type === 'note' && e.text).map((e) => ({ text: e.text, at: e.at, entryId: e.id, example: !!e.example }));
  const savedItems = saved.filter((x) => x.kind !== 'reply' && x.kind !== 'scan').slice(0, 12).map((x) => ({ title: x.title, note: x.note || '' }));
  const example = entries.some((e) => e.example);
  return {
    title: `My ${M.edition.label}`, conference: M.conference.fullName || M.conference.name || '', where: M.conference.location || '', dates: dateRange(M),
    example, interests: String(interests || '').trim(),
    stats: { photos: photos.length, badges: entries.filter((e) => e.type === 'badge').length, posters: entries.filter((e) => e.type === 'poster').length, notes: notes.length + entries.filter((e) => e.type !== 'note' && e.text).length, saved: savedItems.length, plan: planCount },
    people, papers, notes, savedItems, photoIds: photos.map((e) => e.photoId).slice(0, 6),
    empty: !entries.length && !savedItems.length,
  };
}

export function flyerHtml(m, { photoUrls = {} } = {}) {
  const stat = (n, l) => (n ? `<li><b>${n}</b><span>${esc(l)}${n === 1 ? '' : 's'}</span></li>` : '');
  const stats = [stat(m.stats.badges, 'badge'), stat(m.stats.posters, 'poster'), stat(m.stats.notes, 'note'), stat(m.stats.saved, 'saved item'), stat(m.stats.plan, 'session in my plan')].join('');
  const noteLine = (t) => (t ? `<p class="fl-note">“${esc(t)}”</p>` : '');
  return `<article class="flyer" id="flyer" aria-label="Your flyer">
  <header class="fl-head">${m.example ? '<p class="fl-example">EXAMPLE · made from sample entries, not a real log</p>' : ''}<p class="fl-kicker">${esc(m.conference || 'Conference')}</p><h2>${esc(m.title)}</h2><p class="fl-sub">${[m.dates, m.where].filter(Boolean).map(esc).join(' · ')}</p></header>
  ${stats ? `<ul class="fl-stats">${stats}</ul>` : ''}
  ${m.interests ? `<section class="fl-sec"><h3>What I came for</h3><p>${esc(m.interests)}</p></section>` : ''}
  ${m.people.length ? `<section class="fl-sec"><h3>People I met</h3><ul>${m.people.map((p) => `<li><b>${esc(p.name)}</b>${p.org ? `<span class="fl-org">${esc(p.org)}</span>` : ''}${noteLine(p.note)}</li>`).join('')}</ul></section>` : ''}
  ${m.papers.length ? `<section class="fl-sec"><h3>Posters and papers I saw</h3><ul>${m.papers.map((p) => `<li><b>${esc(p.title)}</b>${p.authors ? `<span class="fl-org">${esc(p.authors)}</span>` : ''}${p.where ? `<span class="fl-org">${esc(p.where)}</span>` : ''}${noteLine(p.note)}</li>`).join('')}</ul></section>` : ''}
  ${m.notes.length ? `<section class="fl-sec"><h3>My notes</h3><ul>${m.notes.map((n) => `<li>${esc(n.text)}</li>`).join('')}</ul></section>` : ''}
  ${m.savedItems.length ? `<section class="fl-sec"><h3>Saved to read</h3><ul>${m.savedItems.map((x) => `<li>${esc(x.title)}${noteLine(x.note)}</li>`).join('')}</ul></section>` : ''}
  ${m.photoIds.length ? `<section class="fl-sec"><h3>Photos</h3><div class="fl-photos">${m.photoIds.map((id) => (photoUrls[id] ? `<img src="${esc(photoUrls[id])}" alt="A photo I took">` : '')).join('')}</div></section>` : ''}
  <footer class="fl-foot">Made on my phone with MoCHI from my own notes, photos and the programme. Nothing left this device.</footer>
</article>`;
}

/** Word-wrap `text` to `maxW` pixels with the context's current font. */
function wrap(g, text, maxW) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) {
    const t = line ? `${line} ${w}` : w;
    if (g.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}

/**
 * Paint the flyer on a canvas (A4 at 150 dpi wide: 1240 px; it grows taller if there is more to show).
 * images: { photoId: CanvasImageSource }. Returns the height used. `canvas` may be null to only measure.
 */
export function drawFlyer(canvas, m, images = {}, { width = 1240, minHeight = 1754, makeCanvas = null } = {}) {
  const pad = 80; const inner = width - pad * 2;
  const accent = '#ff5f05'; const ink = '#161616'; const mute = '#555';
  const font = (px, w = 400) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  // a draw list first, then one measuring pass and one painting pass
  const items = [];
  const H = (t) => items.push({ k: 'h', t });
  const P = (t, o = {}) => items.push({ k: 'p', t, ...o });
  const SP = (n) => items.push({ k: 'sp', n });
  const statLine = [['badge', m.stats.badges], ['poster', m.stats.posters], ['note', m.stats.notes], ['saved item', m.stats.saved], ['session in my plan', m.stats.plan]].filter(([, n]) => n).map(([l, n]) => `${n} ${l}${n === 1 ? '' : 's'}`).join('  ·  ');
  if (statLine) { items.push({ k: 'stats', t: statLine }); }
  if (m.interests) { H('What I came for'); P(m.interests); }
  if (m.people.length) { H('People I met'); for (const p of m.people) { P(p.name, { b: 1 }); if (p.org) P(p.org, { mute: 1, s: 26 }); if (p.note) P(`“${p.note}”`, { i: 1, s: 26 }); SP(10); } }
  if (m.papers.length) { H('Posters and papers I saw'); for (const p of m.papers) { P(p.title, { b: 1 }); if (p.authors) P(p.authors, { mute: 1, s: 26 }); if (p.where) P(p.where, { mute: 1, s: 26 }); if (p.note) P(`“${p.note}”`, { i: 1, s: 26 }); SP(10); } }
  if (m.notes.length) { H('My notes'); for (const n of m.notes) { P(`•  ${n.text}`); SP(6); } }
  if (m.savedItems.length) { H('Saved to read'); for (const x of m.savedItems) { P(`•  ${x.title}`); if (x.note) P(`“${x.note}”`, { i: 1, s: 26 }); SP(6); } }
  const pics = m.photoIds.filter((id) => images[id]);
  if (pics.length) items.push({ k: 'h', t: 'Photos' }, { k: 'pics' });
  const run = (g, paint) => {
    let y = 0;
    const setFont = (px, w) => { g.font = font(px, w); };
    // band
    const lines = [];
    if (m.example) lines.push(['EXAMPLE · made from sample entries, not a real log', 26, 700]);
    lines.push([m.conference || 'Conference', 28, 600], [m.title, 92, 800]);
    const sub = [m.dates, m.where].filter(Boolean).join(' · '); if (sub) lines.push([sub, 30, 500]);
    let bandH = 70; const placed = [];
    for (const [t, size, w] of lines) { setFont(size, w); for (const l of wrap(g, t, inner)) { bandH += Math.round(size * 1.25); placed.push([l, size, w, bandH]); } bandH += 8; }
    bandH += 46;
    if (paint) { g.fillStyle = accent; g.fillRect(0, 0, width, bandH); g.fillStyle = ink; for (const [l, size, w, yy] of placed) { setFont(size, w); g.fillText(l, pad, yy); } }
    y = bandH + 50;
    for (const it of items) {
      if (it.k === 'stats') { setFont(30, 700); for (const l of wrap(g, it.t, inner)) { y += 38; if (paint) { g.fillStyle = ink; g.fillText(l, pad, y); } } y += 30; }
      else if (it.k === 'h') { y += 26; setFont(40, 800); y += 44; if (paint) { g.fillStyle = accent; g.fillText(it.t.toUpperCase(), pad, y); g.fillRect(pad, y + 10, 90, 5); } y += 26; }
      else if (it.k === 'sp') y += it.n;
      else if (it.k === 'p') { const size = it.s || 32; setFont(size, it.b ? 700 : 400); if (it.i) g.font = `italic ${g.font}`; for (const l of wrap(g, it.t, inner)) { y += Math.round(size * 1.32); if (paint) { g.fillStyle = it.mute ? mute : ink; g.fillText(l, pad, y); } } }
      else if (it.k === 'pics') {
        const cols = Math.min(3, pics.length); const gap = 20; const cw = Math.floor((inner - gap * (cols - 1)) / cols); const ch = Math.round(cw * 0.75);
        pics.forEach((id, i) => {
          const col = i % cols; const row = Math.floor(i / cols); const x = pad + col * (cw + gap); const yy = y + row * (ch + gap);
          if (paint) { const im = images[id]; const iw = im.naturalWidth || im.width; const ih = im.naturalHeight || im.height; const s = Math.max(cw / iw, ch / ih); const sw = cw / s; const sh = ch / s; g.save(); g.beginPath(); g.rect(x, yy, cw, ch); g.clip(); g.drawImage(im, (iw - sw) / 2, (ih - sh) / 2, sw, sh, x, yy, cw, ch); g.restore(); }
        });
        y += Math.ceil(pics.length / cols) * (ch + gap);
      }
    }
    y += 40; setFont(24, 400); const foot = 'Made on my phone with MoCHI from my own notes, photos and the programme. Nothing left this device.';
    const fl = wrap(g, foot, inner); for (const l of fl) { y += 32; if (paint) { g.fillStyle = mute; g.fillText(l, pad, y); } }
    return y + 60;
  };
  const probe = (makeCanvas || (() => (typeof document !== 'undefined' ? document.createElement('canvas') : null)))();
  const height = Math.max(minHeight, run(probe.getContext('2d'), false));
  if (canvas) {
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fffdf8'; g.fillRect(0, 0, width, height); g.textBaseline = 'alphabetic';
    run(g, true);
  }
  return height;
}
