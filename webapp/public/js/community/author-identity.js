/**
 * Author identity for Community and Fun facts: who is "the same person"?
 *
 * The CHI corpus (data.js) lists authors by name only, plus an affiliation list
 * per PAPER (not per author: 87% of papers list fewer affiliations than authors,
 * and the list is not aligned with the author order). So a person can never be
 * matched to one exact affiliation. Everything here runs on the device, uses only
 * the corpus itself, and has no server or AI step.
 *
 * Rule (see docs/author-identity.md for the limits):
 *   Two papers with the same normalized name are by ONE person when
 *     (a) their normalized affiliation sets share an organization, or
 *     (b) they share a co-author (same normalized co-author name), or
 *     (c) either paper has no usable affiliation list (not enough evidence to split).
 *   The relation is transitive (a connected component of papers is one person),
 *   so someone who moves from A to B stays one person as long as one paper links
 *   the two periods. Otherwise the name is split into separate people.
 *
 * This errs towards MERGING: a paper's affiliation list includes co-authors'
 * organizations, so two same-name people who each worked with someone from one
 * big university stay merged. The number of splits is therefore a lower bound.
 */

export const nameKey = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[‘’`]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();

// ---------- Affiliation normalization ----------

const UC_CAMPUS = {
  berkeley: 'berkeley', ucb: 'berkeley', irvine: 'irvine', uci: 'irvine', 'san diego': 'san diego', ucsd: 'san diego',
  'los angeles': 'los angeles', ucla: 'los angeles', 'santa cruz': 'santa cruz', ucsc: 'santa cruz', davis: 'davis', ucd: 'davis',
  'santa barbara': 'santa barbara', ucsb: 'santa barbara', 'san francisco': 'san francisco', ucsf: 'san francisco',
  merced: 'merced', riverside: 'riverside', ucr: 'riverside',
};

// Ordered: first match wins. Patterns run on the cleaned lowercase string.
const ALIASES = [
  ['uiuc', /\buiuc\b|\buniversity of illinois\b[^a-z]*(at )?urbana|\burbana[ -]?champaign\b/],
  ['uic', /\buniversity of illinois\b[^a-z]*(at )?chicago|\buic\b/],
  ['cmu', /\bcarnegie mellon\b|\bcmu\b/],
  ['mit', /\bmassachusetts institute of technology\b|\bmit\b|\bcsail\b/],
  ['uw', /\buniversity of washington\b|^uw( seattle)?$|\buw bothell\b|\buw tacoma\b/],
  ['uw-milwaukee', /\buniversity of wisconsin\b[^a-z]*milwaukee/],
  ['uw-madison', /\buniversity of wisconsin\b(?![^a-z]*(milwaukee|green bay|eau claire|la crosse|stout))|\buw[ -]madison\b/],
  ['hkust', /\bhong kong university of science and technology\b|\bhkust\b/],
  ['cornell', /\bcornell\b/],
  ['google', /\bgoogle\b|\bdeepmind\b/],
  ['microsoft', /\bmicrosoft\b/],
  ['meta', /^meta\b|\bmeta (platforms|reality labs|ai)\b|\bfacebook\b/],
  ['ucl', /\buniversity college london\b|^ucl$/],
  ['lmu', /\bludwig[ -]maximilian|\blmu\b/],
  ['tum', /\btechnical university of munich\b|\btechnische universitat munchen\b|^tum$/],
  ['eth', /^eth\b|\beth zurich\b|\bswiss federal institute of technology\b/],
  ['kaist', /\bkaist\b|\bkorea advanced institute\b/],
  ['nus', /\bnational university of singapore\b|^nus\b/],
  ['ubc', /\buniversity of british columbia\b|^ubc$/],
  ['sfu', /\bsimon fraser\b/],
  ['toronto', /\buniversity of toronto\b|^utoronto/],
  ['gatech', /\bgeorgia (institute of technology|tech)\b/],
  ['delft', /\bdelft university of technology\b|\btu delft\b/],
  ['tokyo', /\buniversity of tokyo\b|^utokyo/],
  ['michigan', /\buniversity of michigan\b(?![^a-z]*(flint|dearborn))|^umich\b/],
  ['umbc', /\bmaryland\b[^a-z]*baltimore county|\bumbc\b/],
  ['maryland', /\buniversity of maryland\b(?![^a-z]*baltimore)|^umd$/],
  ['ut-austin', /\buniversity of texas( at| in)? austin\b|\but austin\b/],
  ['upenn', /\buniversity of pennsylvania\b|^upenn\b/],
  ['pennstate', /\bpennsylvania state\b|\bpenn state\b/],
  ['unc', /\buniversity of north carolina\b|\bunc chapel hill\b/],
  ['umass-amherst', /\buniversity of massachusetts\b[^a-z]*(at )?amherst|\bumass amherst\b/],
  ['northwestern', /^northwestern( university)?$/],
  ['brown', /^brown( university)?$/],
];

function clean(raw) {
  let s = String(raw || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/&/g, ' and ').replace(/[*†‡§¶#]/g, ' ');
  s = s.replace(/unviersity|univeristy|universtiy|universtity|universiy|universitiy/g, 'university');
  s = s.replace(/\bu\.? of\b/g, 'university of').replace(/\buniv\.?\b/g, 'university').replace(/\binst\.?\b/g, 'institute');
  s = s.replace(/[–—‐]/g, '-');
  s = s.replace(/[, ]+(inc|llc|ltd|corp|co|gmbh|ag|limited|corporation|ggmbh)\b\.?/g, ' ').replace(/\b(inc|llc|ltd|corp|gmbh)\b\.?/g, ' ');
  s = s.replace(/\s+/g, ' ').trim().replace(/^[,;. ]+|[,;. ]+$/g, '');
  return s;
}

const MARKER = /univers|college|institut|polytechn|hochschule|akadem|ecole|politecnic|tecnolog|research|laborator|\blabs?\b|\binc\b|\bcorp|gmbh|\bltd\b|\bllc\b|\bcompany\b|hospital|school of medicine/;
const GENERIC_UNIT = /^(department|dept|school|faculty|division|college|group|program|programme|section)\b/;
const FILLER = new Set(['the', 'university', 'universitat', 'universität', 'universidad', 'universite', 'université', 'universiteit',
  'universita', 'of', 'at', 'in', 'de', 'di', 'der', 'und', 'and', 'inc', 'llc', 'ltd', 'corp', 'co', 'gmbh', 'ag', 'a']);

/** Canonical organization key for one raw affiliation string, or '' when too generic to use. */
export function normalizeAffiliation(raw) {
  let s = clean(raw);
  if (!s) return '';
  const plain = s.replace(/[,;()]/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const uc = plain.match(/\buniversity of california\b\s*(?:at |in )?([a-z ]+)?|^uc ([a-z]+(?: [a-z]+)?)$/);
  if (uc) {
    const campus = (uc[1] || uc[2] || '').trim();
    const hit = Object.keys(UC_CAMPUS).find((k) => campus === k || campus.startsWith(k + ' '));
    return 'uc:' + (hit ? UC_CAMPUS[hit] : (campus || 'system'));
  }
  for (const [key, re] of ALIASES) if (re.test(plain)) return key;
  // Pick the segment that names the institution ("School of X, University of Y" -> University of Y).
  let seg = s.replace(/\([^)]*\)/g, ' ').split(/[,;/]| - /).map((x) => x.trim()).filter(Boolean);
  if (!seg.length) seg = [plain];
  let pick;
  const withUni = seg.filter((x) => /univers|college of|polytechn|hochschule/.test(x) && !GENERIC_UNIT.test(x));
  const withMark = seg.filter((x) => MARKER.test(x) && !GENERIC_UNIT.test(x));
  if (withUni.length) pick = withUni[withUni.length - 1];
  else if (withMark.length) pick = withMark[0];
  else if (seg.length === 1 && GENERIC_UNIT.test(seg[0])) return '';
  else pick = seg.length > 1 ? seg[seg.length - 1] : seg[0];
  // "University of X, City" with a short place: keep the place so campuses stay apart.
  const first = seg[0];
  if (pick === first && /^(the )?university of [a-z ]+$/.test(first) && seg[1] && seg.length === 2 && seg[1].split(' ').length <= 3 && !MARKER.test(seg[1])) {
    pick = first + ' ' + seg[1];
  }
  const toks = pick.replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((t) => t && !FILLER.has(t));
  const key = toks.join(' ');
  return key.length >= 2 ? key : '';
}

// ---------- Clustering ----------

class DSU {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(x) { while (this.p[x] !== x) { this.p[x] = this.p[this.p[x]]; x = this.p[x]; } return x; }
  union(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.p[Math.max(a, b)] = Math.min(a, b); }
}

/**
 * Split every normalized name into people.
 * @param papers corpus papers ({ authors[], affiliations[]? })
 * @param opts.useCoauthors  rule (b); default true (set false to measure rule (a) alone)
 * @returns { personAt, persons, stats }
 *   personAt[i][pos]  person key of author `pos` on paper `i`
 *   persons           Map(key -> { key, nameKey, papers[], orgs: Map(orgKey -> weight), siblings })
 *   orgLabel          Map(orgKey -> readable label)
 */
export function resolveAuthors(papers, { useCoauthors = true } = {}) {
  const orgs = new Array(papers.length);
  const labelCount = new Map(); // orgKey -> Map(raw -> n)
  papers.forEach((p, i) => {
    const set = new Set();
    for (const raw of p.affiliations || []) {
      const k = normalizeAffiliation(raw);
      if (!k) continue;
      set.add(k);
      let m = labelCount.get(k);
      if (!m) labelCount.set(k, (m = new Map()));
      const shown = String(raw).replace(/\s+/g, ' ').replace(/[*†‡§¶]+/g, '').trim().replace(/[,;]+$/, '');
      m.set(shown, (m.get(shown) || 0) + 1);
    }
    orgs[i] = set;
  });
  const orgLabel = new Map();
  for (const [k, m] of labelCount) {
    orgLabel.set(k, [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0]);
  }

  const byName = new Map(); // nameKey -> [paper idx]
  papers.forEach((p, i) => {
    const seen = new Set();
    for (const a of p.authors || []) {
      const k = nameKey(a);
      if (seen.has(k)) continue;
      seen.add(k);
      let l = byName.get(k);
      if (!l) byName.set(k, (l = []));
      l.push(i);
    }
  });

  const personOfNamePaper = new Map(); // nameKey -> Map(paper idx -> person key)
  const persons = new Map();
  const stats = { names: byName.size, collidingNames: 0, extraPeople: 0, linkedByCoauthorOnly: 0 };
  for (const [nk, list] of byName) {
    const dsu = new DSU(list.length);
    const org1 = new Map();
    const co1 = new Map();
    const noInfo = [];
    list.forEach((pi, li) => {
      if (!orgs[pi].size) noInfo.push(li);
      for (const o of orgs[pi]) { if (org1.has(o)) dsu.union(li, org1.get(o)); else org1.set(o, li); }
    });
    const orgRoots = list.map((_, li) => dsu.find(li));
    if (useCoauthors) {
      list.forEach((pi, li) => {
        for (const a of papers[pi].authors) {
          const ck = nameKey(a);
          if (ck === nk) continue;
          if (co1.has(ck)) dsu.union(li, co1.get(ck)); else co1.set(ck, li);
        }
      });
    }
    for (const li of noInfo) for (let j = 0; j < list.length; j++) dsu.union(li, j);
    const clusters = new Map();
    list.forEach((pi, li) => {
      const r = dsu.find(li);
      if (!clusters.has(r)) clusters.set(r, []);
      clusters.get(r).push(pi);
    });
    const groups = [...clusters.values()].sort((a, b) => b.length - a.length || a[0] - b[0]);
    if (groups.length > 1) { stats.collidingNames += 1; stats.extraPeople += groups.length - 1; }
    // diagnostics: merged groups that only the co-author rule joined
    if (useCoauthors) {
      const orgGroups = new Set(orgRoots).size;
      if (orgGroups > groups.length) stats.linkedByCoauthorOnly += orgGroups - groups.length;
    }
    const map = new Map();
    personOfNamePaper.set(nk, map);
    groups.forEach((g, gi) => {
      const key = gi === 0 ? nk : `${nk}#${gi + 1}`;
      const weights = new Map();
      for (const pi of g) {
        const n = orgs[pi].size;
        for (const o of orgs[pi]) weights.set(o, (weights.get(o) || 0) + 1 / n);
        map.set(pi, key);
      }
      persons.set(key, { key, nameKey: nk, papers: g.slice().sort((a, b) => a - b), orgs: weights, siblings: groups.length - 1 });
    });
  }
  const personAt = papers.map((p, i) => p.authors.map((a) => personOfNamePaper.get(nameKey(a)).get(i)));
  return { personAt, persons, orgLabel, orgs, stats };
}

/** Top organizations for a person, most probable first: [{ key, label, weight }]. */
export function topOrgs(identity, personKey, max = 2) {
  const p = identity.persons.get(personKey);
  if (!p) return [];
  return [...p.orgs.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0])).slice(0, max)
    .map(([key, weight]) => ({ key, label: identity.orgLabel.get(key) || key, weight }));
}
