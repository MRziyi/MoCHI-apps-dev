'use strict';

/**
 * Organization / affiliation matching for CSCW 2026 (shared by the Ask CSCW server
 * route and the session search bar). Affiliations in the program look like
 * "Institution · Department"; only the institution part is used for matching.
 * Nothing here invents affiliations: it only groups the strings in the program data.
 */
(function initCscw26OrgUtils(root) {
  const STOP = new Set(['the', 'at', 'of', 'and', 'for', 'in', 'de', 'du', 'la', 'des', 'di', 'da']);

  function normalizeOrg(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((token) => token && token !== 'the' && token !== 'at' && token !== 'of')
      .join(' ');
  }

  function institutionOf(org) {
    return String(org || '').split('·')[0].replace(/\s+/g, ' ').trim();
  }

  function acronymOf(name) {
    const tokens = normalizeOrg(name).split(' ').filter((token) => token && !STOP.has(token));
    if (tokens.length < 2) return '';
    return tokens.map((token) => token[0]).join('');
  }

  // Curated aliases. Each target is a label plus a test on the normalized institution.
  const T = (label, re) => ({ label, re });
  const UIUC = T('University of Illinois Urbana-Champaign', /^university illinois( urbana ?champaign)?$|^uiuc$/);
  const UW_SEATTLE = T('University of Washington', /^university washington( bothell| tacoma| seattle)?$/);
  const UW_MADISON = T('University of Wisconsin-Madison', /^university wisconsin( madison)?$/);
  const UWATERLOO = T('University of Waterloo', /^university waterloo$/);
  const BERKELEY = T('University of California, Berkeley', /^(university california berkeley|uc berkeley)$/);
  const CURATED = {
    uiuc: [UIUC], illinois: [UIUC], 'uiuc illinois': [UIUC], 'u i': [UIUC], 'university illinois': [UIUC],
    uic: [T('University of Illinois Chicago', /^university illinois chicago$/)],
    cmu: [T('Carnegie Mellon University', /^carnegie mellon univ(ersity|eristy|iersity)$/)],
    'carnegie mellon': [T('Carnegie Mellon University', /^carnegie mellon univ(ersity|eristy|iersity)$/)],
    mit: [T('Massachusetts Institute of Technology', /^(massachusetts institute technology|mit)( media lab)?$/)],
    uw: [UW_SEATTLE, UW_MADISON, UWATERLOO],
    'u w': [UW_SEATTLE, UW_MADISON, UWATERLOO],
    washington: [UW_SEATTLE],
    'uw madison': [UW_MADISON], wisconsin: [UW_MADISON],
    waterloo: [UWATERLOO],
    ucsd: [T('University of California San Diego', /^(university california san diego|uc san diego)$/)],
    'uc san diego': [T('University of California San Diego', /^(university california san diego|uc san diego)$/)],
    ucb: [BERKELEY], berkeley: [BERKELEY], 'uc berkeley': [BERKELEY],
    ucla: [T('University of California, Los Angeles', /^(university california los angeles|ucla)$/)],
    uci: [T('University of California, Irvine', /^(university california irvine|uc irvine)$/)],
    'uc irvine': [T('University of California, Irvine', /^(university california irvine|uc irvine)$/)],
    umich: [T('University of Michigan', /^university michigan( ann arbor)?$/)],
    michigan: [T('University of Michigan', /^university michigan( ann arbor)?$/)],
    gt: [T('Georgia Institute of Technology', /^georgia (institute technology|tech)$/)],
    gatech: [T('Georgia Institute of Technology', /^georgia (institute technology|tech)$/)],
    'georgia tech': [T('Georgia Institute of Technology', /^georgia (institute technology|tech)$/)],
    nyu: [T('New York University', /^new york university( abu dhabi| shanghai)?$/)],
    'ut austin': [T('The University of Texas at Austin', /^university texas austin$/)],
    utaustin: [T('The University of Texas at Austin', /^university texas austin$/)],
    stanford: [T('Stanford University', /^stanford university$/)],
    cornell: [T('Cornell University', /^cornell (university|tech)$/)],
    harvard: [T('Harvard University', /^harvard (university|medical school|business school|kennedy school)$/)],
    msr: [T('Microsoft Research', /^microsoft( research.*)?$/)],
    'microsoft research': [T('Microsoft Research', /^microsoft( research.*)?$/)],
    microsoft: [T('Microsoft', /^microsoft( research.*| corporation)?$/)],
    google: [T('Google', /^google( research| deepmind| llc| inc)?$/)],
    deepmind: [T('Google DeepMind', /^google deepmind$|^deepmind$/)],
    meta: [T('Meta', /^meta( platforms| ai| reality labs)?( inc)?$|^facebook$/)],
    facebook: [T('Meta', /^meta( platforms| ai| reality labs)?( inc)?$|^facebook$/)],
    ibm: [T('IBM', /^ibm( research.*)?$/)],
    kaist: [T('KAIST', /^kaist$|^korea advanced institute science technology( kaist)?$/)],
    tsinghua: [T('Tsinghua University', /^tsinghua university$/)],
    pku: [T('Peking University', /^peking university$/)],
    peking: [T('Peking University', /^peking university$/)],
    nus: [T('National University of Singapore', /^national university singapore$/)],
    ntu: [
      T('Nanyang Technological University', /^nanyang technological university$/),
      T('National Taiwan University', /^national taiwan university$/),
    ],
    hkust: [T('The Hong Kong University of Science and Technology', /^hong kong university science (and )?technology( guangzhou)?$|^hkust$/)],
    ubc: [T('University of British Columbia', /^university british columbia$/)],
    toronto: [T('University of Toronto', /^university toronto$/)],
    uoft: [T('University of Toronto', /^university toronto$/)],
    psu: [T('The Pennsylvania State University', /^pennsylvania state university$|^penn state( university)?$/)],
    'penn state': [T('The Pennsylvania State University', /^pennsylvania state university$|^penn state( university)?$/)],
    umn: [T('University of Minnesota', /^university minnesota( twin cities)?$/)],
    umd: [T('University of Maryland', /^university maryland( college park| baltimore county)?$/)],
    jhu: [T('Johns Hopkins University', /^johns hopkins university$/)],
    'cu boulder': [T('University of Colorado Boulder', /^university colorado( boulder)?$/)],
    vt: [T('Virginia Tech', /^virginia tech$|^virginia polytechnic institute (and )?state university$/)],
    'virginia tech': [T('Virginia Tech', /^virginia tech$|^virginia polytechnic institute (and )?state university$/)],
    northeastern: [T('Northeastern University', /^northeastern university$/)],
    northwestern: [T('Northwestern University', /^northwestern university$/)],
  };

  function levenshtein(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 99;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
      let diag = prev[0];
      prev[0] = i;
      for (let j = 1; j <= b.length; j += 1) {
        const tmp = prev[j];
        prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
        diag = tmp;
      }
    }
    return prev[b.length];
  }

  /**
   * Build an index from a list of affiliation strings.
   * Returns { institutions: Map(normInst -> { label, raw:Set }) , acronyms: Map(acr -> Set(normInst)) }
   */
  function buildOrgIndex(orgStrings) {
    const institutions = new Map();
    const acronyms = new Map();
    (orgStrings || []).forEach((org) => {
      const inst = institutionOf(org);
      const key = normalizeOrg(inst);
      if (!key) return;
      let entry = institutions.get(key);
      if (!entry) {
        entry = { key, label: inst, counts: new Map(), raw: new Set() };
        institutions.set(key, entry);
      }
      entry.raw.add(org);
      entry.counts.set(inst, (entry.counts.get(inst) || 0) + 1);
      const acr = acronymOf(inst);
      if (acr.length >= 3) {
        if (!acronyms.has(acr)) acronyms.set(acr, new Set());
        acronyms.get(acr).add(key);
      }
    });
    return { institutions, acronyms };
  }

  function labelFor(index, keys, fallback) {
    if (fallback) return fallback;
    const counts = new Map();
    keys.forEach((key) => {
      const entry = index.institutions.get(key);
      if (entry) entry.counts.forEach((n, label) => counts.set(label, (counts.get(label) || 0) + n));
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  }

  function keysMatching(index, re) {
    return [...index.institutions.keys()].filter((key) => re.test(key));
  }

  /**
   * Resolve an organization phrase ("UIUC", "University of Illinois", "Google").
   * Returns null, { status: 'match', label, keys }, or { status: 'ambiguous', options: [{ label, keys }] }.
   */
  function resolveOrg(phrase, index) {
    const q = normalizeOrg(phrase);
    if (!q || q.length < 2) return null;
    const groups = [];
    const pushGroup = (label, keys) => {
      if (keys.length && !groups.some((g) => g.label === label)) groups.push({ label, keys });
    };
    const curated = CURATED[q] || CURATED[q.replace(/ /g, '')];
    if (curated) {
      curated.forEach((target) => pushGroup(target.label, keysMatching(index, target.re)));
    }
    if (!groups.length && index.institutions.has(q)) {
      pushGroup(labelFor(index, [q]), [q]);
    }
    if (!groups.length && /^[a-z]{2,6}$/.test(q) && index.acronyms.has(q)) {
      [...index.acronyms.get(q)].forEach((key) => pushGroup(labelFor(index, [key]), [key]));
    }
    if (!groups.length && q.length >= 4 && !STOP.has(q)) {
      // Whole-word containment, e.g. "university of illinois" or "georgia institute".
      const re = new RegExp(`(^| )${q.replace(/[^a-z0-9 ]/g, '')}( |$)`);
      const hits = [...index.institutions.keys()].filter((key) => re.test(key));
      // Merge hits that resolve to the same curated target label.
      if (hits.length && hits.length <= 12) hits.forEach((key) => pushGroup(labelFor(index, [key]), [key]));
    }
    if (!groups.length && q.length >= 8) {
      let best = null;
      index.institutions.forEach((_, key) => {
        const d = levenshtein(q, key);
        if (d <= 2 && (!best || d < best.d)) best = { key, d };
      });
      if (best) pushGroup(labelFor(index, [best.key]), [best.key]);
    }
    if (!groups.length) return null;
    if (groups.length === 1) return { status: 'match', label: groups[0].label, keys: groups[0].keys };
    return { status: 'ambiguous', options: groups };
  }

  const ORG_QUERY_PATTERNS = [
    /\b(?:people|persons|researchers|folks|authors|speakers|presenters|scholars|students|faculty|someone|anyone|anybody|colleagues|papers?|works?|talks?|sessions?|research)\s+(?:who\s+(?:are|is)\s+)?(?:from|at|of|affiliated with)\s+(.+)$/i,
    /\bwho(?:'s|\s+is|\s+are)?\s+(?:from|at|affiliated with)\s+(.+)$/i,
    /\b(?:meet|find|see)\s+(?:people|someone|anyone|folks)?\s*(?:from|at)\s+(.+)$/i,
    /^(?:from|affiliation|org|organization|organisation)\s*:?\s+(.+)$/i,
  ];

  function extractOrgPhrase(question) {
    const text = String(question || '').trim().replace(/[?.!]+$/, '');
    for (const re of ORG_QUERY_PATTERNS) {
      const match = text.match(re);
      if (match && match[1]) {
        return match[1]
          .replace(/\b(at|in)\s+cscw(\s*2026)?\b.*$/i, '')
          .replace(/\b(please|today|tomorrow|this week|here)\b.*$/i, '')
          .replace(/^(the)\s+/i, '')
          .trim();
      }
    }
    return '';
  }

  const api = { normalizeOrg, institutionOf, acronymOf, buildOrgIndex, resolveOrg, extractOrgPhrase, CURATED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.Cscw26OrgUtils = api;
}(typeof window !== 'undefined' ? window : null));
