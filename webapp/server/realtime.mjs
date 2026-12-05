/**
 * OpenAI Realtime (gpt-realtime-2) for Ask voice chat, matching the glasses VoiceGuide
 * session shape (instructions + tools + audio/pcm 24 kHz + marin + gpt-4o-transcribe).
 * MoCHI mints an ephemeral client secret on the server; the API key never leaves the server.
 *
 * Env (same names as PapersClaw / the glasses Model services; list on mochi-papersclaw, do not set):
 *   OPENAI_API_KEY                         used when AZURE_OPENAI_REALTIME_DEPLOYMENT is unset
 *   OPENAI_REALTIME_MODEL                  default gpt-realtime-2
 *   OPENAI_REALTIME_VOICE                  default marin
 *   AZURE_OPENAI_ENDPOINT                  optional Azure Realtime path
 *   AZURE_OPENAI_API_KEY
 *   AZURE_OPENAI_API_VERSION
 *   AZURE_OPENAI_REALTIME_DEPLOYMENT       preferred when set (with ENDPOINT + KEY); GA /openai/v1 mint
 */
export const DEFAULT_REALTIME_MODEL = 'gpt-realtime-2';
export const DEFAULT_REALTIME_VOICE = 'marin';
export const LOOKUP_TOOL = 'lookup_program';
import { VIEW_KEYS, toolDefinitions as viewToolDefinitions, assistantInstructions } from '../public/js/core/view-assistant.js';
import { appKnowledgeText } from '../public/js/core/app-knowledge.js';
import { realtimeGreetingInstructions } from '../public/js/core/ask-greeting.js';
import { authSettings, requestOrcidSession, assertSameOrigin } from './auth.mjs';
import { reserveAiUsage } from './ai-quota.mjs';

export const VOICE_SIGN_IN_CODE = 'orcid_required';
export const VOICE_SIGN_IN_ERROR = 'Sign in with ORCID to use voice.';

/** Valid ORCID session, or null. Sign-in must be enabled on the server. */
export function voiceSessionOf(req, env = process.env) {
  return requestOrcidSession(req, env);
}

/**
 * Realtime voice (SDP exchange and lookup) is limited to signed-in people (#227).
 * Returns a { status, body } response when the request is refused, otherwise null.
 */
export function requireVoiceOrcid(req, env = process.env) {
  const s = authSettings(env);
  if (!s.enabled) {
    return { status: 403, body: { error: 'Voice is only available after you sign in with ORCID, and sign-in is not enabled on this server.', code: VOICE_SIGN_IN_CODE } };
  }
  if (!voiceSessionOf(req, env)) {
    return { status: 401, body: { error: VOICE_SIGN_IN_ERROR, code: VOICE_SIGN_IN_CODE } };
  }
  return null;
}


/** The page assistant's view (#217), only from the known list; anything else is the plain voice guide. */
export function assistantView(view) {
  const v = String(view || '').trim().toLowerCase();
  return VIEW_KEYS.includes(v) ? v : '';
}

/** Public mint errors must not include key fragments (OpenAI returns "sk-abc…xyz"). */
export function publicRealtimeErrorMessage(err) {
  const raw = String(err && (err.message || err) || '');
  if (/incorrect api key|invalid api key|invalid_api_key/i.test(raw)) {
    return 'Live voice is not available because the OpenAI API key is invalid. A valid OPENAI_API_KEY or an Azure Realtime deployment (AZURE_OPENAI_REALTIME_DEPLOYMENT) is required.';
  }
  return raw.replace(/sk-[A-Za-z0-9_\-*]+/g, 'sk-…').replace(/ek_[A-Za-z0-9_\-*]+/g, 'ek-…');
}

/** GA Azure Realtime URLs (no api-version). Preview /openai/realtimeapi/?api-version= was deprecated 30 Apr 2026. */
export function azureRealtimeUrls(endpoint) {
  const base = String(endpoint || '').replace(/\/+$/, '');
  return {
    clientSecrets: `${base}/openai/v1/realtime/client_secrets`,
    calls: `${base}/openai/v1/realtime/calls`,
  };
}

/** CSP connect-src hosts for the Azure resource (SDP POST) plus *.openai.azure.com for other Azure OpenAI WebRTC/ICE HTTPS or WSS hosts. Raw ICE UDP is not governed by CSP. */
export function azureRealtimeConnectSrc(endpoint) {
  const hosts = [];
  const add = (h) => { if (h && !hosts.includes(h)) hosts.push(h); };
  try {
    const raw = String(endpoint || '').trim();
    if (raw) {
      const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
      if (u.hostname) {
        add(`https://${u.hostname}`);
        add(`wss://${u.hostname}`);
      }
    }
  } catch { /* ignore a bad endpoint */ }
  add('https://*.openai.azure.com');
  add('wss://*.openai.azure.com');
  return hosts;
}

export function realtimeConfig(env = process.env) {
  const openaiKey = String(env.OPENAI_API_KEY || '').trim();
  const model = String(env.OPENAI_REALTIME_MODEL || DEFAULT_REALTIME_MODEL).trim() || DEFAULT_REALTIME_MODEL;
  const voice = String(env.OPENAI_REALTIME_VOICE || DEFAULT_REALTIME_VOICE).trim() || DEFAULT_REALTIME_VOICE;
  const azureEndpoint = String(env.AZURE_OPENAI_ENDPOINT || '').replace(/\/+$/, '');
  const azureKey = String(env.AZURE_OPENAI_API_KEY || '');
  const azureDeployment = String(env.AZURE_OPENAI_REALTIME_DEPLOYMENT || '').trim();
  const azureVersion = String(env.AZURE_OPENAI_API_VERSION || '2025-04-01-preview');
  const azure = Boolean(azureEndpoint && azureKey && azureDeployment);
  const openai = Boolean(openaiKey);
  // Prefer Azure when a realtime deployment is configured, even if a (possibly invalid) OPENAI_API_KEY is also set.
  const provider = azure ? 'azure' : (openai ? 'openai' : '');
  return {
    configured: Boolean(provider),
    provider,
    model: provider === 'azure' ? azureDeployment : (provider === 'openai' ? model : ''),
    voice,
    openaiKey,
    azureEndpoint,
    azureKey,
    azureVersion,
    azureDeployment,
  };
}

export function realtimeInstructions(editionLabel = "the CHI'27 programme", summary = '') {
  const grounding = summary
    ? `For the facts in PROGRAMME SUMMARY below (days, keynotes, plenaries, breaks, receptions, awards, invited talks), answer directly from it. For anything else (papers, topics, authors, rooms of other sessions, who is here), call ${LOOKUP_TOOL} first and answer from its result.`
    : `Call ${LOOKUP_TOOL} before stating any programme fact.`;
  return `You are MoCHI, a concise spoken conference guide for ${editionLabel}.
${grounding} Use only the summary or the tool result. The tool result's "results" are the programme records the attendee also sees as cards: answer directly from them. For several papers, say how many ("total"), name up to three titles briefly with day and time, then ask which one they want to hear more about. For one paper, give its title, session, day, time and room. "matchedAuthor" marks the papers where the person asked about is an author. If the tool result has "clarify", answer briefly and ask that question. If neither has it, say you could not find that in the CHI'27 program. Never invent papers, people, times, rooms, dates, years, or attendance. Do not state a year.
"Who's here", "who is at CHI'27", and "is X here" answers come only from people who opted in to show themselves on MoCHI. Never list programme authors as being at the conference.
If someone is listed as an author but has not checked in, say they are listed on a paper but have not checked in on MoCHI. For authorship or presenting questions, say they are listed as an author and may not attend in person.
Keep spoken answers brief. Do not read long lists. Respond in the language the attendee used.${summary ? `\n\nPROGRAMME SUMMARY (official feed; times are local to the venue):\n${summary}` : ''}`;
}

const summaryCache = new WeakMap();

/**
 * Compact, deterministic programme summary for the voice session (keynotes, plenaries, breaks, receptions,
 * awards, invited talks). Built only from the loaded programme; no year is stated.
 */
export function programSummary(model) {
  if (!model || !Array.isArray(model.sessions)) return '';
  if (summaryCache.has(model)) return summaryCache.get(model);
  const days = model.days || [];
  const dayLabel = (s) => (days.find((d) => d.iso === s.date) || days[s.day] || {}).label || s.date || '';
  const lines = [];
  if (days.length) lines.push(`Days: ${days[0].label} to ${days[days.length - 1].label}.`);
  if (model.edition?.synthetic) lines.push('This is the CHI 2027 sandbox (synthetic test) programme.');
  const sessionOf = (it) => (model.sessionById?.get?.(it.sessionId)) || model.sessions.find((x) => x.id === it.sessionId) || {};
  const keynotes = (model.items || []).filter((it) => /keynote/i.test(`${it.type || ''} ${it.title || ''}`));
  for (const it of keynotes.slice(0, 6)) {
    const ss = sessionOf(it);
    const who = (it.authors || []).map((a) => a.name).filter(Boolean).join(', ');
    lines.push(`Keynote: "${it.title}"${who ? `, by ${who}` : ''}, ${dayLabel(ss)} ${it.start || ss.start}–${it.end || ss.end}, ${ss.room || 'room to be announced'}${ss.title ? ` (in "${ss.title}")` : ''}.`);
  }
  const pick = (re) => model.sessions.filter((x) => re.test(`${x.type || ''}|${x.title || ''}`) && !x.cancelled);
  const grouped = (list, cap) => {
    const by = new Map();
    for (const x of list) {
      const k = x.title;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(`${dayLabel(x)} ${x.start}–${x.end}${x.room ? ` ${x.room}` : ''}`);
    }
    return [...by].slice(0, cap).map(([t, when]) => `"${t}": ${when.slice(0, 12).join('; ')}${when.length > 12 ? '; …' : ''}.`);
  };
  for (const l of grouped(pick(/plenary/i), 4)) lines.push(`Plenary ${l}`);
  for (const l of grouped(pick(/^Break\||coffee break|lunch/i), 4)) lines.push(`Break ${l}`);
  for (const l of grouped(pick(/^Events\|/i).filter((x) => !/plenary/i.test(x.title)), 12)) lines.push(`Event ${l}`);
  for (const l of grouped(pick(/^Awards\|/i), 8)) lines.push(`Award session ${l}`);
  for (const l of grouped(pick(/^Invited Talks\|/i), 8)) lines.push(`Invited talk ${l}`);
  const out = lines.join('\n').slice(0, 6000);
  summaryCache.set(model, out);
  return out;
}

export function realtimeTools() {
  return [{
    type: 'function',
    name: LOOKUP_TOOL,
    description: "Look up the official CHI programme and opt-in MoCHI presence. Call this before answering any question about sessions, times, rooms, papers, authors, or who is at the conference. Pass the attendee's question in their own words, as a short question (for example \"When is the opening keynote?\").",
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: "The attendee's question in their own words." },
      },
      required: ['question'],
      additionalProperties: false,
    },
  }];
}

export function sessionPayload(cfg, { editionLabel, summary = '', view = '', greet = false, allowInterruptions = true } = {}) {
  const format = { type: 'audio/pcm', rate: 24000 };
  const page = assistantView(view);
  // Ask voice chat (no page view) speaks the fixed greeting first; the page assistant has its own intro.
  const greetBlock = (greet || !page) ? `\n\n${realtimeGreetingInstructions(true)}` : '';
  return {
    type: 'realtime',
    model: cfg.model,
    instructions: realtimeInstructions(editionLabel, summary) + greetBlock + (page ? `\n\n${assistantInstructions(page)}` : `\n\nAPP KNOWLEDGE (MoCHI itself, for questions about how the app works):\n${appKnowledgeText()}`),
    tools: page ? [...realtimeTools(), ...viewToolDefinitions(page)] : realtimeTools(),
    output_modalities: ['audio'],
    audio: {
      input: {
        format,
        turn_detection: { type: 'server_vad', interrupt_response: allowInterruptions },
        transcription: { model: 'gpt-4o-transcribe' },
      },
      output: { format, voice: cfg.voice },
    },
  };
}

async function mintOpenAI(cfg, session, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.openaiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ session }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const rawMsg = body?.error?.message || `Realtime session HTTP ${res.status}`;
    const err = new Error(publicRealtimeErrorMessage(rawMsg));
    err.status = (res.status === 401 || res.status === 403 || /incorrect api key|invalid api key/i.test(rawMsg)) ? 503 : 502;
    throw err;
  }
  const value = body.value || body.client_secret?.value || body.client_secret;
  if (!value || typeof value !== 'string') {
    const err = new Error('Realtime session did not return a client secret');
    err.status = 502;
    throw err;
  }
  return {
    clientSecret: value,
    expiresAt: body.expires_at || body.client_secret?.expires_at || null,
    model: cfg.model,
    provider: 'openai',
    callUrl: 'https://api.openai.com/v1/realtime/calls',
  };
}

async function mintAzure(cfg, session, { fetchImpl = fetch } = {}) {
  const urls = azureRealtimeUrls(cfg.azureEndpoint);
  const res = await fetchImpl(urls.clientSecrets, {
    method: 'POST',
    headers: { 'api-key': cfg.azureKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ session: { ...session, type: 'realtime', model: cfg.azureDeployment } }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const rawMsg = body?.error?.message || `Azure Realtime HTTP ${res.status}`;
    const err = new Error(publicRealtimeErrorMessage(rawMsg));
    err.status = res.status === 401 || res.status === 403 ? 503 : 502;
    throw err;
  }
  const value = body.value || body.client_secret?.value || body.client_secret;
  if (!value || typeof value !== 'string') {
    const err = new Error('Azure Realtime session did not return a client secret');
    err.status = 502;
    throw err;
  }
  return {
    clientSecret: value,
    expiresAt: body.expires_at || body.client_secret?.expires_at || null,
    model: cfg.azureDeployment,
    provider: 'azure',
    callUrl: urls.calls,
  };
}

export async function mintRealtimeSession({ env = process.env, editionLabel, summary = '', fetchImpl = fetch, view = '', allowInterruptions = true } = {}) {
  const cfg = realtimeConfig(env);
  if (!cfg.configured) {
    const err = new Error('Realtime voice is not configured');
    err.status = 503;
    throw err;
  }
  const session = sessionPayload(cfg, { editionLabel, summary, view, allowInterruptions });
  return cfg.provider === 'openai' ? mintOpenAI(cfg, session, { fetchImpl }) : mintAzure(cfg, session, { fetchImpl });
}

export function realtimePublicStatus(env = process.env) {
  const cfg = realtimeConfig(env);
  return {
    realtime: cfg.configured,
    model: cfg.configured ? cfg.model : '',
    fallback: true,
    provider: cfg.provider || '',
    deployment: cfg.provider === 'azure' ? cfg.azureDeployment : '',
  };
}

export const SDP_MAX_BYTES = 32 * 1024;
export const SDP_RATE_MAX = 10;
export const SDP_RATE_WINDOW_MS = 15 * 60 * 1000;

const sdpAttempts = new Map();

export function _resetSdpRateLimitForTesting() { sdpAttempts.clear(); }

/** Rate-limit SDP exchanges per client IP (each attempt mints an ephemeral secret). */
export function allowRealtimeSdp(ip, now = Date.now()) {
  const key = String(ip || '?');
  const recent = (sdpAttempts.get(key) || []).filter((t) => t > now - SDP_RATE_WINDOW_MS);
  if (recent.length >= SDP_RATE_MAX) {
    sdpAttempts.set(key, recent);
    return false;
  }
  recent.push(now);
  sdpAttempts.set(key, recent);
  return true;
}

function publicCallError(status, text) {
  let raw = '';
  try { const j = JSON.parse(text); raw = j?.error?.message || j?.error || text; } catch { raw = text; }
  return publicRealtimeErrorMessage(String(raw || `Realtime call HTTP ${status}`).slice(0, 200));
}

/**
 * Mint an ephemeral Azure/OpenAI secret on the server and POST the browser's SDP offer to the GA
 * /openai/v1/realtime/calls URL. The resource key and ephemeral secret never go to the client.
 */
export async function exchangeRealtimeSdp(offerSdp, { env = process.env, editionLabel, summary = '', fetchImpl = fetch, now = Date.now(), clientIp = '?', view = '', allowInterruptions = true, reserveModel } = {}) {
  const sdp = String(offerSdp || '');
  if (Buffer.byteLength(sdp, 'utf8') > SDP_MAX_BYTES) {
    const err = new Error('SDP offer is too large');
    err.status = 413;
    throw err;
  }
  if (!/^\s*v=/i.test(sdp)) {
    const err = new Error('A WebRTC SDP offer is required');
    err.status = 400;
    throw err;
  }
  if (!allowRealtimeSdp(clientIp, now)) {
    const err = new Error('Too many live voice attempts. Please wait a few minutes and try again.');
    err.status = 429;
    throw err;
  }
  if (realtimeConfig(env).configured) await reserveModel?.();
  const minted = await mintRealtimeSession({ env, editionLabel, summary, fetchImpl, view, allowInterruptions });
  let res;
  try {
    res = await fetchImpl(minted.callUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${minted.clientSecret}`, 'Content-Type': 'application/sdp' },
      body: sdp,
    });
  } catch {
    const err = new Error('Live voice could not reach the realtime service.');
    err.status = 502;
    throw err;
  }
  const text = await (typeof res.text === 'function' ? res.text() : Promise.resolve(String(res.body || '')));
  if (!res.ok) {
    const err = new Error(publicCallError(res.status, text));
    err.status = (res.status === 401 || res.status === 403 || res.status === 429) ? 503 : (res.status >= 400 && res.status < 500 ? res.status : 502);
    throw err;
  }
  if (!/^\s*v=/i.test(text)) {
    const err = new Error('Realtime call did not return an SDP answer');
    err.status = 502;
    throw err;
  }
  return { sdp: text, model: minted.model, provider: minted.provider };
}

const VOICE_FILLER = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'for', 'at', 'in', 'on', 'is', 'are', 'was', 'what', 'whats', "what's", 'when', 'where', 'which', 'who', 'time', 'times', 'room', 'rooms', 'location', 'place', 'venue', 'details', 'detail', 'info', 'information', 'tell', 'me', 'about', 'gives', 'give', 'giving', 'please', 'can', 'you', 'could', 'i', 'want', 'to', 'know', 'find', 'look', 'up', 'chi', "chi'27", 'chi27', '2027', 'program', 'programme', 'conference', 'official', 'schedule', 'it', 'does', 'do', 'start', 'starts', 'held', 'happening']);

const VOICE_SYNONYMS = [
  [/\b(opening|closing) ceremony\b/g, '$1 plenary'],
  [/\bceremony\b/g, 'plenary'],
  [/\bkeynote (speakers?|speech|talks?|address|lecture)\b/g, 'keynote'],
  [/\b(speakers?|speech|address)\b/g, 'keynote'],
  [/\bcoffee\b/g, 'coffee break'],
  [/\bbreaks?\b/g, 'coffee break'],
];

/** Core-term rewrites of a spoken question, for the structured retrieval ("When is the keynote", "keynote", "papers by <name>"). */
export function voiceQueryVariants(text) {
  const raw = String(text || '');
  const out = [];
  const add = (q) => { const t = q.replace(/\s+/g, ' ').trim(); if (t && t.toLowerCase() !== raw.toLowerCase().trim() && !out.includes(t)) out.push(t); };
  // "Who is Mutale Nkonde?" / "Tell me about Jingwen Zhu": a person name (two or more capitalised words).
  const name = /\b(?:who(?:'s| is| are)|about|by|is)\s+((?:[A-Z][\p{L}'’-]+)(?:\s+[A-Z][\p{L}'’-]+)+)/u.exec(raw)
    || /^\s*((?:[A-Z][\p{L}'’-]+)(?:\s+[A-Z][\p{L}'’-]+){1,3})\s*[?.!]?\s*$/u.exec(raw);
  if (name && !/^(CHI|The|Opening|Closing|National|Coffee)\b/.test(name[1])) add(`papers by ${name[1]}`);
  const words = raw.toLowerCase().replace(/[?!.,;:"“”]+/g, ' ').split(/\s+/).filter(Boolean);
  let core = words.filter((w) => !VOICE_FILLER.has(w)).join(' ').trim();
  if (core) { add(`When is the ${core}`); add(core); }
  let syn = ` ${core} `;
  for (const [re, to] of VOICE_SYNONYMS) syn = syn.replace(re, to);
  syn = syn.replace(/\b(\w+(?: break)?) \1\b/g, '$1').replace(/\bcoffee break coffee break\b/g, 'coffee break').trim();
  if (syn && syn !== core) { add(`When is the ${syn}`); add(syn); }
  return out;
}

export async function handleRealtime(req, path, { model, readBody, env = process.env, fetchImpl = fetch, lookup, clientIp = '?' } = {}) {
  if (req.method === 'GET' && path === '/ask/realtime/status') {
    return { status: 200, body: realtimePublicStatus(env) };
  }
  // The old token endpoint now accepts the same SDP offer as the current client.
  // Both paths negotiate exactly one call on the server and never return an ephemeral credential.
  if (req.method === 'POST' && (path === '/ask/realtime/sdp' || path === '/ask/realtime/session')) {
    const denied = requireVoiceOrcid(req, env);
    if (denied) return denied;
    if (req.headers?.origin) assertSameOrigin(req, env);
    const session = requestOrcidSession(req, env);
    const body = readBody ? await readBody(req) : {};
    const offer = typeof body === 'string' ? body : (body.sdp || body.offer || '');
    const view = typeof body === 'string' ? '' : assistantView(body.view);
    const allowInterruptions = body?.allowInterruptions !== false;
    const exchanged = await exchangeRealtimeSdp(offer, {
      env, editionLabel: model?.edition?.label, summary: programSummary(model), fetchImpl, clientIp, view, allowInterruptions,
      reserveModel: () => reserveAiUsage(session.orcid, env),
    });
    return { status: 200, body: exchanged };
  }
  if (req.method === 'POST' && path === '/ask/realtime/lookup') {
    const denied = requireVoiceOrcid(req, env);
    if (denied) return denied;
    if (!lookup) {
      const err = new Error('lookup is not available');
      err.status = 500;
      throw err;
    }
    const body = readBody ? await readBody(req) : {};
    const question = String(body.question || body.argument || body.q || '').slice(0, 500).trim();
    const transcript = String(body.transcript || '').slice(0, 500).trim();
    // Earlier things the attendee said in this call, for follow-ups ("who is the speaker" after "when is the keynote").
    const context = (Array.isArray(body.context) ? body.context : []).map((t) => String(t || '').slice(0, 300)).filter(Boolean).slice(-3);
    const opts = { savedSessionIds: body.savedSessionIds || [], voice: true, history: context.map((text) => ({ role: 'user', text })) };
    // Spoken questions carry extra words ("keynote time and room", "CHI 2027 keynote details") that the
    // structured retrieval does not match. Try the model's words, the attendee's words, then their core terms.
    const tries = [question, transcript, ...voiceQueryVariants(question), ...voiceQueryVariants(transcript)]
      .filter((q, i, all) => q && all.indexOf(q) === i).slice(0, 10);
    let out = null;
    for (const q of tries.length ? tries : ['']) {
      const got = await lookup(q, opts);
      if (!out) out = got;
      if (got && !got.empty) { out = got; break; }
    }
    return { status: 200, body: out };
  }
  return null;
}
