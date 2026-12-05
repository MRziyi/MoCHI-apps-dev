/**
 * UIST 2026 name-order search (features.nameOrderSearch). Pure helpers used by cscw26.js so a list search
 * written "Last, First" finds the person the program lists as "First Last":
 *   "Huang, yun", "HUANG ,  Yun", "Huang, Y" → Yun Huang;  "Huang, Ting-Hao" → Ting-Hao K Huang (middle initial);
 *   "Da Silva, Cristiano" → Cristiano Da Silva;  "Huang," → anyone whose last name is Huang.
 * Two plain words ("huang yun") are also tried reversed, but only against people's names, never titles or
 * abstracts, so "design study" cannot pull in papers about "study design".
 *
 * Matching is case-, accent- and hyphen-insensitive. The last name must be whole words; the first name may be
 * the start of a word (typing "Huang, Yu" shows Yu, Yudong, Yun Huang...). Only UIST loads this file; without it
 * (CSCW) the search is unchanged.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Uist26NameSearch = api;
}(typeof window !== 'undefined' ? window : null, () => {
  'use strict';

  const MAX_WORDS = 4; // per side; longer comma queries are sentences, not names
  const NAME_TOKEN = /^[\p{L}\p{M}'\u2019.-]{2,}$/u; // a plain (no-comma) name word

  /** Lowercase, no accents, apostrophes dropped, hyphens/dots/other punctuation as spaces. */
  function normalizeName(value) {
    return String(value == null ? '' : value)
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['\u2018\u2019`]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  const words = (value) => {
    const n = normalizeName(value);
    return n ? n.split(' ') : [];
  };

  /**
   * The name order a query asks for, or null when it is not a "Last, First" / "Last First" name.
   * → { last: ['huang'], first: ['yun'], comma: true }
   */
  function parseNameQuery(query) {
    const raw = String(query == null ? '' : query).trim();
    if (!raw || /\d/.test(raw)) return null;
    const commas = raw.split(',').length - 1;
    if (commas === 1) {
      const [left, right] = raw.split(',');
      const last = words(left);
      const first = words(right);
      if (!last.length || last.length > MAX_WORDS || first.length > MAX_WORDS) return null;
      return { last, first, comma: true };
    }
    if (commas > 1) return null;
    const parts = raw.split(/\s+/);
    if (parts.length !== 2 || !parts.every((p) => NAME_TOKEN.test(p))) return null;
    const last = words(parts[0]);
    const first = words(parts[1]);
    // "Wei-Hsun" etc. split into more words; keep the reversed try to simple two-word names.
    if (last.length !== 1 || first.length !== 1) return null;
    return { last, first, comma: false };
  }

  function wordsAt(hay, at, needle, prefixLast) {
    if (at + needle.length > hay.length) return false;
    return needle.every((w, k) => (prefixLast && k === needle.length - 1 ? hay[at + k].startsWith(w) : hay[at + k] === w));
  }

  /** True when `name` ("First M Last") is the person `parsed` (from parseNameQuery) asks for. */
  function nameMatches(name, parsed) {
    if (!parsed || !parsed.last || !parsed.last.length) return false;
    const hay = words(name);
    if (!hay.length) return false;
    const { first, last } = parsed;
    for (let j = 0; j + last.length <= hay.length; j += 1) {
      if (!wordsAt(hay, j, last, false)) continue;
      if (!first.length) return true;
      // The given name comes before the last name (middle names / initials may sit in between).
      for (let i = 0; i + first.length <= j; i += 1) {
        if (wordsAt(hay, i, first, true)) return true;
      }
    }
    return false;
  }

  /** Convenience: parse then match. */
  function queryMatchesName(query, name) {
    return nameMatches(name, parseNameQuery(query));
  }

  return { normalizeName, parseNameQuery, nameMatches, queryMatchesName };
}));
