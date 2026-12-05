/**
 * Split a Connections search string into names when the user separates them with commas (issues #182, #271).
 * "Jane Smith, Alex Chen, Robin Lee" is three people. "Smith, Jane" (a part with one word) is left as a single
 * query, so last-first typing is not treated as two people.
 */
export function parseCommaNames(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { names: [], pair: false };
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return { names: [text], pair: false };
  const wordy = (s) => s.split(/\s+/).filter(Boolean).length >= 2;
  if (parts.every(wordy)) return { names: parts, pair: true };
  return { names: [text], pair: false };
}
