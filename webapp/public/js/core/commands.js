/**
 * One command grammar for voice and text (spec §7). Spoken and typed input go through the same parse().
 * Phrases follow the glasses app (MoCHI-apps/glasses PhoneRuntime.kt execute()/dispatch(), Guide.kt tools).
 * Normalisation as on Android: lowercase, punctuation stripped, a leading "hey guide / guide / please /
 * can you / could you" removed. Pure; unit tested in tests/commands.test.mjs.
 */

export function normalize(input) {
  let s = String(input || '').toLowerCase().replace(/[\u2019']/g, "'").replace(/[^\p{L}\p{N}'\s-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i += 1) s = s.replace(/^(hey guide|ok guide|guide|please|can you|could you|would you|i want to|i'd like to)\s+/, '').trim();
  return s.replace(/\s+please$/, '').trim();
}

const SCREENS = {
  today: 'museum', museum: 'museum', 'museum of chi': 'museum',
  home: 'community', briefing: 'today', schedule: 'schedule', programme: 'schedule', program: 'schedule',
  'my plan': 'plan', plan: 'plan', saved: 'saved', bookmarks: 'saved', collection: 'saved', guide: 'guide',
  scan: 'scan', camera: 'scan', settings: 'settings', speech: 'settings', voice: 'settings', privacy: 'settings', appearance: 'settings', help: 'help',
  connections: 'community', community: 'community', 'speed dating': 'community', 'speed-dating': 'community',
};

const BREAK_WORD = "(coffee(?: time| break| breaks)?|tea(?: time| break| breaks)?|breaks?|lunch(?: time| break| breaks)?|lunches|receptions?|snacks?|catering)";
const BREAK_RE = new RegExp(`^(?:(?:when|where|what time)(?: can| could| do| should| will) (?:i|we) (?:get|grab|have|find)(?: a| an| some| my| our)?|(?:when|where|what time) (?:is|are|'s|s)(?: there)?(?: a| an| the| any)?|is there(?: a| an| any)?|(?:show|list|tell)(?: me)?(?: about)?(?: the| all)?|any|all)? ?(?:the )?(next )?${BREAK_WORD}(?: break)?( today| tomorrow| now)?$`);
function breakKindOf(w) { return /^(coffee|tea)/.test(w) ? 'coffee' : /^lunch/.test(w) ? 'lunch' : /^reception/.test(w) ? 'reception' : 'break'; }

/** -> { intent, ...args }. intent 'ask' = free text (search fallback). */
export function parse(input) {
  const raw = String(input || '').trim();
  const s = normalize(raw);
  if (!s) return { intent: 'empty' };
  let m;
  // confirmation words (exact, never fuzzy)
  if (/^(yes|yeah|yep|confirm|ok|okay|do it|add anyway|yes add anyway)$/.test(s)) return { intent: 'confirm', choice: s.includes('anyway') ? 'anyway' : 'yes' };
  if (/^(replace|replace it|replace them)$/.test(s)) return { intent: 'confirm', choice: 'replace' };
  if (/^(no|nope|cancel|never mind|nevermind|don't)$/.test(s)) return { intent: 'cancel' };
  if (/^(undo|undo that|undo remove|put it back)$/.test(s)) return { intent: 'undo' };
  if (/^(stop|stop audio|stop everything|stop talking|quiet|be quiet|shut up)$/.test(s)) return { intent: 'stop' };
  if (/^(help|what can i say|what can you do|commands)$/.test(s)) return { intent: 'help' };
  if (/^(repeat|repeat last answer|repeat that|say that again|again)$/.test(s)) return { intent: 'repeat' };
  if (/^(speak|talk) faster$|^faster$/.test(s)) return { intent: 'speed', delta: 0.25 };
  if (/^(speak|talk) slower$|^slower$/.test(s)) return { intent: 'speed', delta: -0.25 };
  // spicy questions (UIST 2026 Coffee "How spicy?" questions): level words, optional target ("this talk" = the open one)
  if (/^(more|new|other|different|another set of|next) questions$|^(new|more) spicy questions$/.test(s)) return { intent: 'spicy-more' };
  if (/^(spicier|hotter|make it spicier|spicier questions|hotter questions)$/.test(s)) return { intent: 'spicy-level', delta: 1 };
  if (/^(milder|gentler|make it milder|milder questions|gentler questions)$/.test(s)) return { intent: 'spicy-level', delta: -1 };
  if ((m = /^(?:(mild|gentle|easy|medium|hot|hottest|spiciest|very spicy|tough|hard)\s+)?(?:spicy\s+)?(?:questions?|qs)(?: to ask| i (?:can|could) ask)?(?:(?: the authors)?(?: (?:for|about|on|of) (.+)))?$/.exec(s))
    || (m = /^what (?:should|can|could) i ask(?: the (?:authors?|speakers?|presenters?))?()(?: (?:about|for|on) (.+))?$/.exec(s))) {
    const lv = { mild: 0, gentle: 0, easy: 0, medium: 1, hot: 2, hottest: 2, spiciest: 2, 'very spicy': 2, tough: 2, hard: 2 }[m[1]];
    const t = (m[2] || '').trim();
    const target = !t || /^(this|that|it|this one|that one|the authors?|(?:this|that|the) (?:talk|paper|session|poster|demo|presentation|item))$/.test(t) ? 'this' : t;
    return { intent: 'spicy', level: lv === undefined ? null : lv, target };
  }
  if (/^(brief me( on today)?|today'?s briefing|todays briefing|briefing|daily briefing|what'?s (on )?today|get today'?s briefing)$/.test(s)) return { intent: 'briefing' };
  if (/^(what'?s next|whats next|what is next|coming up|next session|what'?s coming up)$/.test(s)) return { intent: 'next' };
  if (/^(what'?s on now|whats on now|what is on now|now|happening now)$/.test(s)) return { intent: 'now' };
  if (/^(my plan|what is my plan|what'?s my plan|whats my plan|read my plan|read plan)$/.test(s)) return { intent: 'plan' };
  if (/^(show|open) (my )?plan$/.test(s)) return { intent: 'open', screen: 'plan' };
  if (/^(read|list|show) (my )?(bookmarks|collection|saved( items)?)$|^read collection$/.test(s)) return { intent: 'collection' };
  if (/^(export|download) (my )?(plan|calendar)( to calendar)?$|^add (my )?plan to (my )?calendar$/.test(s)) return { intent: 'export' };
  if (/^plan my (chi|day|conference)$|^(draft|suggest) (a |my )?plan$/.test(s)) return { intent: 'draft' };
  if ((m = /^(?:scan|read)(?: a| the| this| that)? (?:name )?badge$/.exec(s))) return { intent: 'scan', kind: 'badge' };
  if ((m = /^(?:scan|read)(?: a| the| this| that)? (poster|slide)$|^describe(?: the| this)? slide$/.exec(s))) return { intent: 'scan', kind: 'poster' };
  if (/^(what is|what'?s) in front of me$|^describe (the )?scene$/.test(s)) return { intent: 'unavailable', what: 'scene' };
  if (/^start (people alerts|scanning|visual assistant|recognition)$/.test(s)) return { intent: 'unavailable', what: s.replace(/^start /, '') };
  if ((m = /^(?:open|go to|show)(?: the)? (.+?)(?: page| screen| tab)?$/.exec(s)) && SCREENS[m[1]]) return { intent: 'open', screen: SCREENS[m[1]] };
  if ((m = /^my interests are (.+)$|^i'?m interested in (.+)$/.exec(s))) return { intent: 'interests', text: (m[1] || m[2]).trim() };
  if ((m = /^replace (.+?) with (.+)$/.exec(s))) return { intent: 'replace', from: m[1], to: m[2] };
  if ((m = /^(?:remove|delete|drop) (?:from (?:my )?plan |from the plan )?(.+?)(?: from (?:my |the )?plan)?$/.exec(s))) return { intent: 'remove', title: m[1] };
  if ((m = /^add (?:to (?:my )?plan |to the plan )?(.+?)(?: to (?:my |the )?plan)?$/.exec(s))) return { intent: 'add', title: m[1] };
  if ((m = /^(?:unbookmark|unsave)(?: session| paper)? (.+)$/.exec(s))) return { intent: 'unbookmark', title: m[1] };
  if ((m = /^(?:save this|bookmark this)(?: with (?:a )?note (.+))?$/.exec(s))) return { intent: 'bookmark-this', note: (m[1] || '').trim() };
  if ((m = /^(?:bookmark|save)(?: session| paper)? (.+)$/.exec(s))) return { intent: 'bookmark', title: m[1] };
  // breaks and meals: "coffee time", "when can I get coffee", "next break", "lunch today", "coffee tomorrow"
  if ((m = BREAK_RE.exec(s))) return { intent: 'breaks', kind: breakKindOf(m[2]), when: m[3] ? m[3].trim() : null, next: !!m[1] };
  if ((m = /^(where|when) (?:is|are|'s|s|was|does|do) (?:the )?(.+?)(?: (?:take place|happen|start|being held|held))?$/.exec(s))
    || (m = /^(?:what (time|room)|which (room)) (?:is|are) (?:the )?(.+)$/.exec(s))) {
    const ask = m[1] === 'when' || m[1] === 'time' ? 'when' : 'where';
    const title = (m[3] || m[2] || '').trim();
    if (/^(?:my )?next(?: session| talk| thing)?(?: in my plan)?$/.test(title)) return { intent: 'next' };
    if (title && !/^(on now|lunch)$/.test(title)) return { intent: 'where', ask, title };
  }
  if ((m = /^(?:tell me about|read details of|details of|open session|what is) (.+)$/.exec(s))) return { intent: 'details', title: m[1] };
  if ((m = /^(?:sessions by|papers by|talks by|work by|find (?:the )?work (?:of|by)|who is) (.+)$/.exec(raw.toLowerCase().replace(/^(hey guide|ok guide|guide|please)[\s,]+/, '')))) return { intent: 'author', name: m[1].replace(/[?.!]+$/, '').trim() };
  if ((m = /^(?:which themes fit|themes about) (.+)$/.exec(s))) return { intent: 'unavailable', what: 'themes', topic: m[1] };
  if ((m = /^(?:continue our|find our|we talked about|find our talk about) (.+)$/.exec(s))) return { intent: 'recall', text: m[1] };
  if ((m = /^(?:search for|search|find sessions about|sessions about|sessions on|find sessions on|look for|find) (.+)$/.exec(s))) {
    return { intent: 'search', query: m[1] };
  }
  // "Last, First" typed alone is a name lookup
  if (/^[\p{L}' .-]{2,}, ?[\p{L}' .-]+$/u.test(raw) && raw.split(',').length === 2 && raw.split(/\s+/).length <= 5) return { intent: 'author', name: raw };
  return { intent: 'ask', text: s };
}

/** Grammar for the help sheet and the suggestion list (label, example, screen). */
export const EXAMPLES = [
  ['Brief me on today', 'briefing'], ["What's next?", 'next'], ['My plan', 'plan'],
  ['Search for accessibility', 'search'], ['Sessions by Huang, Yun', 'author'], ['Add to plan blind and low vision', 'add'],
  ['Remove from plan blind and low vision', 'remove'], ['Replace A with B', 'replace'], ['Tell me about vibe coding', 'details'], ['Where is UXAgent', 'where'], ['Coffee time', 'breaks'], ['Next break', 'breaks'], ['Lunch today', 'breaks'],
  ['Bookmark session screen readers', 'bookmark'], ['Read my bookmarks', 'collection'], ['Scan a badge', 'scan'], ['Read the poster', 'scan'],
  ['Spicy questions for this talk', 'spicy'], ['Hot questions for vibe coding', 'spicy'], ['More questions', 'spicy-more'], ['Plan my CHI', 'draft'], ['Export my plan', 'export'], ['My interests are accessibility and older adults', 'interests'],
  ['Speak slower / speak faster', 'speed'], ['Repeat', 'repeat'], ['Stop', 'stop'], ['Undo', 'undo'], ['Open settings', 'open'], ['Help', 'help'],
];

/**
 * Command words a typed line can start with, and the template a suggestion keeps ("where is …" stays "where is …").
 * Longest first. `stripCommand` returns { prefix, rest, kind }; kind is what to suggest after it.
 */
export const COMMAND_PREFIXES = [
  ['add to my plan', 'add', 'session'], ['add to plan', 'add', 'session'], ['add', 'add', 'session'],
  ['remove from my plan', 'remove', 'plan'], ['remove from plan', 'remove', 'plan'], ['remove', 'remove', 'plan'], ['delete', 'remove', 'plan'], ['drop', 'remove', 'plan'],
  ['tell me about', 'tell me about', 'any'], ['read details of', 'tell me about', 'any'], ['details of', 'tell me about', 'any'], ['open session', 'tell me about', 'session'],
  ["what's", 'tell me about', 'any'], ['whats', 'tell me about', 'any'], ['what is', 'tell me about', 'any'],
  ['where is the', 'where is', 'place'], ['where is', 'where is', 'place'], ["where's", 'where is', 'place'], ['wheres', 'where is', 'place'], ['where are', 'where is', 'place'], ['which room is', 'where is', 'place'], ['what room is', 'where is', 'place'],
  ['when is the', 'when is', 'any'], ['when is', 'when is', 'any'], ["when's", 'when is', 'any'], ['whens', 'when is', 'any'], ['what time is', 'when is', 'any'],
  ['search for', 'search for', 'any'], ['search', 'search for', 'any'], ['look for', 'search for', 'any'], ['find', 'search for', 'any'],
  ['sessions about', 'search for', 'any'], ['sessions on', 'search for', 'any'],
  ['bookmark', 'bookmark', 'any'], ['save', 'bookmark', 'any'],
  ['spicy questions for', 'spicy questions for', 'paper'], ['questions for', 'spicy questions for', 'paper'],
];
const PREFIX_SORTED = COMMAND_PREFIXES.slice().sort((a, b) => b[0].length - a[0].length);
/** Words that are never a title search on their own. */
export const COMMAND_WORDS = new Set(`${COMMAND_PREFIXES.map((p) => p[0]).join(' ')} the a an to my me plan about of for is are in on at session sessions talk talks paper papers please`.split(/\s+/));

export function stripCommand(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').replace(/^\s+/, '');
  for (const [p, prefix, kind] of PREFIX_SORTED) {
    if (t === p || t.startsWith(`${p} `)) return { prefix, kind, rest: t.slice(p.length).trim().replace(/[?.!]+$/, '') };
  }
  return { prefix: '', kind: 'any', rest: t.trim().replace(/[?.!]+$/, '') };
}

/** True when the text is only command words (nothing to search for yet). */
export const onlyCommandWords = (text) => String(text || '').toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean).every((w) => COMMAND_WORDS.has(w));

/** “Brief me on today” and “what’s next” open Schedule and are spoken or shown as a reply (the Schedule page no longer has a Your briefing strip). The logo / empty hash land on Community (#122); #/museum is the Museum of CHI, with #/today as an alias (Refs #57). */
export const BRIEFING_HASH = '#/schedule';
