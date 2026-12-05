/**
 * Grounded Ask: retrieve programme records, compose a template answer, optionally ask a GPT
 * deployment to phrase the same records (temperature 0, JSON, cited IDs validated).
 * Never invent papers or people. Presence answers are always template-only.
 */
import { retrieve, compactRecords, allowedIds, EMPTY_TEXT, emptyAnswerText, AUTHOR_CAVEAT, NOT_CHECKED_IN, SIGNED_IN_LABEL, isPresenceQuestion, unsupportedAnswerFacts } from './retrieve.mjs';
import { modelConfig, publicModelStatus, chatJson, visionJson } from './openai.mjs';
import { listPublic, presenceTtlDays, handlePresence, _resetPresenceForTesting } from './presence.mjs';
import { presenceFile, createPresenceStore } from './presence.mjs';
import { matchProgramFact } from './program-facts.mjs';
import { personInQuestion } from './voice-results.mjs';
import { requestOrcidSession, assertSameOrigin } from './auth.mjs';
import { reserveAiUsage } from './ai-quota.mjs';

const LIST_CAP = 8;

export { retrieve, EMPTY_TEXT, emptyAnswerText, publicModelStatus, handlePresence, _resetPresenceForTesting };
export { compactRecords, unsupportedAnswerFacts, factsFromRecords, formatSessionDate, datePartsFromIso } from './retrieve.mjs';

export function sandboxNote(model) {
  if (model?.edition?.synthetic || model?.edition?.id === 'sandbox') {
    return "This answer is from the CHI 2027 sandbox, a synthetic test programme, not the official CHI 2027 programme.";
  }
  return '';
}

function dayLabel(model, session) {
  const d = model.days[session.day];
  return d?.label || session.date || '';
}

function sessionSub(model, s) {
  const bits = [dayLabel(model, s), s.start && s.end ? `${s.start}–${s.end}` : s.start, s.room || 'Room to be announced'];
  if (s.cancelled) bits.push('cancelled');
  return bits.filter(Boolean).join(' · ');
}

function isWhenQuestion(question) {
  return /(?:when(?:['’]s|\s+is|\s+will)|(?:what|whats|what['’]s)\s+time|\btime\s*\??\s*$)/i.test(String(question || ''));
}

function itemWhenLine(model, it) {
  const s = it.sessionId ? model.session(it.sessionId) : null;
  const authors = (it.authors || []).slice(0, 3).map((a) => a.name).filter(Boolean);
  const by = authors.length ? `, by ${authors.join(', ')},` : '';
  const start = it.start || s?.start;
  const end = it.end || s?.end;
  const when = start && end ? `${start}–${end}` : (start || '');
  const day = s ? dayLabel(model, s) : '';
  const room = s?.room || 'a room to be announced';
  const sess = s ? `, in “${s.title}”` : '';
  return `“${it.title}”${by} is ${[day, when, `in ${room}`].filter(Boolean).join(', ')}${sess}`;
}

function paperSub(model, it) {
  const s = it.sessionId ? model.session(it.sessionId) : null;
  const authors = (it.authors || []).slice(0, 4).map((a) => a.name).join(', ');
  const more = (it.authors || []).length > 4 ? ' et al.' : '';
  return [authors + more, s ? sessionSub(model, s) : '', it.award].filter(Boolean).join(' · ');
}

function followupsFor(retrieved) {
  if (retrieved.intent === 'presence_list' || retrieved.intent === 'presence_person') return ["Who's here?", 'Papers by a name I know'];
  if (retrieved.empty) return ['What sessions are on Tuesday?', "Who's here?"];
  if (retrieved.intent === 'authorship') return ['When is it?', 'Is this person signed in to MoCHI?'];
  return ['When is it?', 'Who wrote it?', "What's next?"];
}

function sourceSession(model, s) {
  return { kind: 'session', id: s.id, title: s.title, sub: sessionSub(model, s) };
}
function sourceItem(model, it) {
  return { kind: 'item', id: it.id, title: it.title, sub: paperSub(model, it), award: it.award || '', sessionId: it.sessionId || '' };
}
function sourcePerson(p, label) {
  return { kind: 'person', id: p.id, title: p.name, sub: [p.affiliation || '', label].filter(Boolean).join(' · '), label };
}
function sourcePresence(p) {
  return { kind: 'presence', id: p.orcid, title: p.name || 'Signed-in attendee', sub: [p.affiliation || '', SIGNED_IN_LABEL].filter(Boolean).join(' · '), label: SIGNED_IN_LABEL };
}

export function compose(model, question, retrieved) {
  const note = sandboxNote(model);
  const wrap = (text, sources, extra = {}) => ({
    text,
    sources,
    followups: followupsFor(retrieved),
    empty: !!retrieved.empty,
    intent: retrieved.intent,
    engine: 'template',
    sandbox: Boolean(note),
    ...extra,
  });

  if (retrieved.intent === 'presence_list') {
    const people = retrieved.presence || [];
    if (!people.length) {
      return wrap('No one has opted in to show themselves as at CHI\'27 on MoCHI right now.', []);
    }
    const names = people.map((p) => p.name || p.orcid);
    const text = people.length === 1
      ? `${names[0]} is signed in to MoCHI.`
      : `${people.length} people have opted in to show themselves as at CHI'27: ${names.join(', ')}. Each is signed in to MoCHI.`;
    return wrap(text, people.map(sourcePresence));
  }

  if (retrieved.intent === 'presence_person') {
    const name = retrieved.filters?.name || 'That person';
    const hit = (retrieved.presence || [])[0];
    if (hit) {
      return wrap(`${hit.name || name} is signed in to MoCHI.`, [sourcePresence(hit)]);
    }
    const author = (retrieved.people || [])[0];
    const paper = (retrieved.items || [])[0];
    if (author && paper) {
      const paperTitle = `“${paper.title}”`;
      return wrap(NOT_CHECKED_IN(author.name || name, paperTitle) + '.', [sourceItem(model, paper), sourcePerson(author, AUTHOR_CAVEAT)]);
    }
    if (author) {
      return wrap(`${author.name} is listed as an author in the CHI'27 programme, but hasn't checked in on MoCHI.`, [sourcePerson(author, AUTHOR_CAVEAT)]);
    }
    return wrap(emptyAnswerText(question), []);
  }

  if (retrieved.empty) return wrap(emptyAnswerText(question), []);

  const sessions = (retrieved.sessions || []);
  const items = (retrieved.items || []);
  const people = (retrieved.people || []);
  const sources = [];
  const seen = new Set();
  const add = (src) => { const k = `${src.kind}:${src.id}`; if (seen.has(k)) return; seen.add(k); sources.push(src); };

  if (retrieved.intent === 'authorship') {
    const who = people[0]?.name || retrieved.filters?.author?.name || 'This author';
    for (const it of items.slice(0, LIST_CAP)) add(sourceItem(model, it));
    for (const p of people) add(sourcePerson(p, AUTHOR_CAVEAT));
    const n = items.length;
    const list = items.slice(0, LIST_CAP).map((it) => `“${it.title}”`).join('; ');
    const more = n > LIST_CAP ? ` and ${n - LIST_CAP} more` : '';
    const text = n
      ? `${who} is ${AUTHOR_CAVEAT}. ${n === 1 ? 'One item' : `${n} items`} in the programme${list ? `: ${list}${more}` : ''}.`
      : `${who} is not listed as an author in the CHI'27 programme.`;
    return wrap(n ? text : emptyAnswerText(question), sources, { empty: !n });
  }

  if (retrieved.intent === 'award') {
    for (const it of items.slice(0, LIST_CAP)) add(sourceItem(model, it));
    const n = items.length;
    const kind = retrieved.filters?.award === 'Best Paper' ? 'Best Paper' : (retrieved.filters?.award === 'Honorable Mention' ? 'Honorable Mention' : 'award');
    const list = items.slice(0, LIST_CAP).map((it) => `“${it.title}” (${it.award})`).join('; ');
    const text = n ? `I found ${n} ${kind} ${n === 1 ? 'paper' : 'papers'} in the CHI'27 programme: ${list}${n > LIST_CAP ? `, and ${n - LIST_CAP} more` : ''}.` : EMPTY_TEXT;
    return wrap(n ? text : emptyAnswerText(question), sources, { empty: !n });
  }

  if (retrieved.intent === 'next') {
    for (const s of sessions.slice(0, LIST_CAP)) add(sourceSession(model, s));
    if (!sessions.length) return wrap(emptyAnswerText(question), []);
    const first = sessions[0];
    const text = sessions.length === 1
      ? `Next is “${first.title}” at ${first.start}, ${first.room || 'room to be announced'}, ${dayLabel(model, first)}.`
      : `Next, at ${first.start} on ${dayLabel(model, first)}, ${sessions.length} sessions start, including “${first.title}” in ${first.room || 'a room to be announced'}.`;
    return wrap(text, sources);
  }

  for (const s of sessions.slice(0, LIST_CAP)) add(sourceSession(model, s));
  for (const it of items.slice(0, LIST_CAP)) add(sourceItem(model, it));

  const bits = [];
  if (sessions.length) bits.push(`${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}`);
  if (items.length) bits.push(`${items.length} ${items.length === 1 ? 'paper' : 'papers'}`);
  const firstS = sessions[0];
  const firstI = items[0];
  let text;
  if (isWhenQuestion(question) && items.length) {
    const lines = items.slice(0, LIST_CAP).map((it) => itemWhenLine(model, it));
    const more = items.length > LIST_CAP ? ` And ${items.length - LIST_CAP} more.` : '';
    text = `${lines.join('. ')}.${more}`;
  } else if (isWhenQuestion(question) && sessions.length) {
    text = sessions.slice(0, LIST_CAP).map((s) => {
      const when = s.start && s.end ? `${s.start}–${s.end}` : (s.start || '');
      return `“${s.title}” is ${[dayLabel(model, s), when, `in ${s.room || 'a room to be announced'}`].filter(Boolean).join(', ')}.`;
    }).join(' ');
  } else if (firstS && sessions.length === 1 && items.length <= 1) {
    text = `“${firstS.title}” is ${dayLabel(model, firstS)} ${firstS.start}–${firstS.end} in ${firstS.room || 'a room to be announced'}.`;
    if (firstS.cancelled) text = `“${firstS.title}” is listed as cancelled.`;
  } else if (firstI && items.length === 1 && sessions.length <= 1) {
    const s = firstI.sessionId ? model.session(firstI.sessionId) : null;
    text = `“${firstI.title}”${s ? ` is in “${s.title}”, ${sessionSub(model, s)}` : ' is in the CHI\'27 programme'}.`;
  } else {
    text = `I found ${bits.join(' and ')} in the CHI'27 programme.`;
    if (firstS) text += ` For example, “${firstS.title}” (${sessionSub(model, firstS)}).`;
    else if (firstI) text += ` For example, “${firstI.title}”.`;
  }
  return wrap(text, sources);
}

export function validateCitations(model, retrieved, cites) {
  const allowed = allowedIds(retrieved);
  const kept = [];
  const dropped = [];
  for (const c of cites || []) {
    if (!c || !c.kind || !c.id) { dropped.push(c); continue; }
    const key = `${c.kind}:${c.id}`;
    const ok = allowed.has(key)
      || (c.kind === 'session' && allowed.has(`session:${c.id}`) && model.session(c.id))
      || (c.kind === 'item' && allowed.has(`item:${c.id}`) && model.item(c.id))
      || (c.kind === 'person' && allowed.has(`person:${c.id}`));
    if (ok) kept.push(c);
    else dropped.push(c);
  }
  return { kept, dropped };
}

function sourcesFromCites(model, retrieved, kept) {
  const sessions = new Map((retrieved.sessions || []).map((s) => [s.id, s]));
  const items = new Map((retrieved.items || []).map((it) => [it.id, it]));
  const people = new Map((retrieved.people || []).map((p) => [p.id, p]));
  const presence = new Map((retrieved.presence || []).map((p) => [p.orcid, p]));
  const out = [];
  for (const c of kept) {
    if (c.kind === 'session' && (sessions.get(c.id) || model.session(c.id))) out.push(sourceSession(model, sessions.get(c.id) || model.session(c.id)));
    else if (c.kind === 'item' && (items.get(c.id) || model.item(c.id))) out.push(sourceItem(model, items.get(c.id) || model.item(c.id)));
    else if (c.kind === 'person' && people.get(c.id)) out.push(sourcePerson(people.get(c.id), AUTHOR_CAVEAT));
    else if (c.kind === 'presence' && presence.get(c.id)) out.push(sourcePresence(presence.get(c.id)));
  }
  return out;
}

export async function answerQuestion(model, question, {
  history = [], savedSessionIds = [], presenceList = [], now, env = process.env, fetchModel = chatJson, deterministic = false, reserveModel,
} = {}) {
  // Ask UIST-style programme facts first (keynotes, plenaries, breaks, reception, dates), with follow-up
  // context from the attendee's earlier questions. Deterministic, built from the feed (server/program-facts.mjs).
  if (!isPresenceQuestion(question)) {
    const context = (history || []).filter((h) => h && h.role !== 'assistant').map((h) => String(h.text || h.content || '')).slice(-3);
    const fact = matchProgramFact(model, question, { context });
    if (fact) {
      const note = sandboxNote(model);
      return {
        text: fact.clarify ? `${fact.text} ${fact.clarify}` : fact.text,
        sources: fact.sources,
        followups: fact.clarify ? ['Opening keynote', 'Closing keynote'] : ['When is it?', "What's next?"],
        empty: false,
        intent: 'fact',
        engine: 'facts',
        sandbox: Boolean(note),
        clarify: fact.clarify || '',
        factId: fact.id,
        retrieved: { intent: 'fact', empty: false, sessions: [], items: [], people: [] },
      };
    }
  }
  let retrieved = retrieve(model, question, { presenceList, savedSessionIds, now });
  if (retrieved.empty && !isPresenceQuestion(question)) {
    // Ask UIST routes person names first: "what papers does Demo Researcher have", "Demo Researcher's talk".
    const person = personInQuestion(model, question);
    if (person) {
      const byName = retrieve(model, `papers by ${person.name}`, { presenceList, savedSessionIds, now });
      if (!byName.empty) retrieved = byName;
    }
  }
  const template = compose(model, question, retrieved);
  const useModel = !deterministic && modelConfig(env).configured && !isPresenceQuestion(question) && !retrieved.empty;
  if (!useModel) return { ...template, retrieved };
  try {
    const records = compactRecords(retrieved, model);
    const hist = (history || []).slice(-6).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: String(h.text || h.content || '').slice(0, 500) }));
    await reserveModel?.();
    const gpt = await fetchModel([
      {
        role: 'system',
        content: 'You answer questions about the CHI programme using ONLY the provided records. Return JSON of the form {"text": string, "cite": [{"kind": "session"|"item"|"person"|"presence", "id": string}]}. Cite only IDs from the records. If the records do not answer the question, set text to "I couldn\'t find that in the CHI\'27 program." and cite []. Each record already includes an explicit date as a weekday and day/month (for example "Tue 29 Apr" or "Tuesday 29 April") and omits the year. Do not state a year, and do not state a date, time, or room that is not in the records. Do not invent papers, people, times, rooms, dates, years, or attendance. Programme authors are not necessarily at the conference. Temperature is 0.',
      },
      ...hist,
      { role: 'user', content: JSON.stringify({ question, records, sandbox: sandboxNote(model) || undefined }) },
    ], { env });
    const text = String(gpt?.text || '').trim();
    const { kept, dropped } = validateCitations(model, retrieved, gpt?.cite || gpt?.cites || []);
    const droppedFacts = text ? unsupportedAnswerFacts(text, records, { editionLabel: model?.edition?.label || '' }) : [];
    if (!text || dropped.length || droppedFacts.length) {
      // Unknown IDs or a year/date/time/room that is not in the records: use the template.
      if (dropped.length || droppedFacts.length) {
        return { ...template, retrieved, engine: 'template', droppedIds: dropped, droppedFacts };
      }
    }
    const sources = sourcesFromCites(model, retrieved, kept);
    const finalSources = sources.length ? sources : template.sources;
    const finalText = text || template.text;
    const withNote = finalText;
    return {
      text: withNote,
      sources: finalSources,
      followups: template.followups,
      empty: template.empty,
      intent: retrieved.intent,
      engine: 'gpt',
      sandbox: template.sandbox,
      retrieved,
    };
  } catch {
    return { ...template, retrieved };
  }
}

export async function loadPresenceList(env = process.env, now = Date.now()) {
  const store = createPresenceStore(presenceFile(env));
  return listPublic(store, { ttlDays: presenceTtlDays(env), now });
}

export async function handleAsk(req, path, {
  model, readBody, env = process.env, now = Date.now(), fetchModel = chatJson, extractImage = visionJson,
} = {}) {
  if (req.method === 'GET' && path === '/ask/status') {
    return { status: 200, body: publicModelStatus(env) };
  }
  if (req.method === 'POST' && path === '/ask') {
    const session = requestOrcidSession(req, env);
    if (session && req.headers?.origin) assertSameOrigin(req, env);
    const body = readBody ? await readBody(req) : {};
    const question = String(body.question || body.q || '').trim();
    if (!question) {
      const err = new Error('question is required'); err.status = 400; throw err;
    }
    const presenceList = await loadPresenceList(env, now);
    const answer = await answerQuestion(model, question, {
      history: body.history || [],
      savedSessionIds: body.savedSessionIds || body.saved || [],
      presenceList,
      now,
      env,
      fetchModel,
      deterministic: !session,
      reserveModel: session && (() => reserveAiUsage(session.orcid, env, now)),
    });
    return {
      status: 200,
      body: {
        text: answer.text,
        sources: answer.sources,
        followups: answer.followups,
        empty: answer.empty,
        intent: answer.intent,
        engine: answer.engine,
        sandbox: answer.sandbox,
      },
    };
  }
  if (req.method === 'POST' && path === '/ask/vision') {
    const session = requestOrcidSession(req, env);
    if (!session) {
      return { status: 401, body: { code: 'orcid_required', error: 'Sign in with ORCID to analyze a photo.' } };
    }
    if (req.headers?.origin) assertSameOrigin(req, env);
    const cfg = modelConfig(env);
    if (!cfg.vision) {
      const err = new Error('Vision is not configured'); err.status = 503; throw err;
    }
    const body = readBody ? await readBody(req) : {};
    const image = body.image || body.dataUrl || '';
    if (!image) {
      const err = new Error('image is required'); err.status = 400; throw err;
    }
    await reserveAiUsage(session.orcid, env, now);
    const extracted = await extractImage({
      image,
      prompt: 'This is a photo of a research poster or a conference name badge. Return JSON {"kind":"poster"|"badge","title":string,"authors":string[],"name":string}. Use title and authors for a poster, name for a badge. If you cannot read the photo, use empty strings and []. Do not invent names.',
      env,
    });
    const title = String(extracted?.title || '').trim();
    const authors = Array.isArray(extracted?.authors) ? extracted.authors.map((a) => String(a).trim()).filter(Boolean) : [];
    const name = String(extracted?.name || '').trim();
    const kind = extracted?.kind === 'badge' ? 'badge' : 'poster';
    const q = kind === 'badge'
      ? (name ? `papers by ${name}` : '')
      : (title || authors[0] ? `${title ? `When is ${title}?` : ''} ${authors[0] ? `papers by ${authors[0]}` : ''}`.trim() : '');
    let answer = null;
    if (q) {
      const presenceList = await loadPresenceList(env, now);
      answer = await answerQuestion(model, q, { presenceList, now, env, deterministic: true });
    }
    let text;
    if (kind === 'poster' && title) {
      const inProg = answer && !answer.empty;
      text = inProg
        ? `I see a poster titled “${title}”${authors.length ? ` by ${authors.join(', ')}` : ''}. ${answer.text}`
        : `I see a poster titled “${title}”${authors.length ? ` by ${authors.join(', ')}` : ''}. It's not in the CHI'27 programme.`;
    } else if (kind === 'badge' && name) {
      text = `I see a badge for ${name}. ${answer && !answer.empty ? answer.text : `${name} is not a clear match in the CHI'27 programme.`}`;
    } else {
      text = "I couldn't read a title or name from that photo.";
    }
    return {
      status: 200,
      body: {
        kind, title, authors, name, text,
        sources: answer?.sources || [],
        followups: answer?.followups || ['Not right? Tell me the title'],
        engine: 'vision',
        sandbox: Boolean(sandboxNote(model)),
      },
    };
  }
  return null;
}

/** Count cited IDs that are not in the retrieved/allowed set (0 for template answers). */
export function hallucinationCount(answer) {
  if (!answer?.retrieved) return 0;
  const allowed = allowedIds(answer.retrieved);
  let n = 0;
  for (const s of answer.sources || []) {
    const key = `${s.kind}:${s.id}`;
    if (!allowed.has(key)) n += 1;
  }
  return n;
}
