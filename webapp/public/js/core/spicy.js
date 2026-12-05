/**
 * "Spicy questions": questions to ask the authors of a talk or paper, at three levels (Mild / Medium / Hot).
 * Ported from the PapersClaw UIST 2026 Coffee chat (salt-family/ConTour @ 8e675a1, vendored, see
 * public/vendor/contour/README.md):
 * - the questions come from PapersClawCoffeeSnap.generateQuestions (vendor/contour/coffee-snap.js): a fixed bank of
 *   template questions (types Method / Evaluation / Limitation / Future work / Application, 3 levels each),
 *   filled with the paper's system name and a keyword (its keywords, else a title phrase), picked by a seeded random
 *   generator per paper, level and round (↻ New questions = next round, no repeats from the previous round),
 *   with a small sensitive-words filter. No LLM, no network, no API key: the same on every phone.
 * - LEVEL_UI and levelSpoken are copied from ConTour webapp/public/uist26/coffee-mockup.js ("How spicy?" bar).
 * Pure ES module; `Snap` (the coffee-snap.js API) is passed in so Node tests run the exact vendored code.
 */

// ---- copied from ConTour webapp/public/uist26/coffee-mockup.js (LEVELS, LEVEL_UI, levelSpoken) ----
export const LEVELS = ['Mild', 'Medium', 'Spicy'];
// Display-only labels for the "How spicy?" bar: chilis + "Hot" for the top level.
// LEVELS (and chat.level 0/1/2) stay unchanged for questions and calendar text.
export const LEVEL_UI = [
  { label: 'Mild', chilis: 1 },
  { label: 'Medium', chilis: 2 },
  { label: 'Hot', chilis: 3 },
];
export const levelSpoken = (i) => { const l = LEVEL_UI[i] || LEVEL_UI[1]; return `${l.label}, ${l.chilis} chili${l.chilis === 1 ? '' : 's'}`; };
// ---- end of copy ----

export const DEFAULT_LEVEL = 1; // generateQuestions' own default (Medium)
export const clampLevel = (l) => Math.max(0, Math.min(2, Number.isFinite(Number(l)) ? Number(l) : DEFAULT_LEVEL));

/** MoCHI item -> the paper shape coffee-snap.js expects. Abstracts are not in MoCHI's data, so it is ''. */
export function paperOf(item) {
  return { id: item.id, title: item.title, type: item.type || '', keywords: item.keywords || [], abstract: item.abstract || '' };
}

/** 3 questions [{ type, label, text }] for an item at a level and round (deterministic per item). */
export function questionsFor(Snap, item, { level = DEFAULT_LEVEL, round = 0 } = {}) {
  if (!Snap || !item) return [];
  return Snap.generateQuestions({ paper: paperOf(item), level: clampLevel(level), chatId: item.id, round: Math.max(0, round | 0) });
}

/** Sentences for read-aloud / the Guide: an intro, then the numbered questions. */
export function spokenQuestions(item, questions, level) {
  const l = LEVEL_UI[clampLevel(level)].label;
  return [`${l} questions for ${item.title}.`, ...questions.map((q, i) => `${i + 1}. ${q.text}`)];
}

/** Items a session can show questions for (talks, papers, posters, demos), in programme order. */
export const askableItems = (model, session) => (session ? model.itemsOf(session).filter((it) => it && it.title) : []);
