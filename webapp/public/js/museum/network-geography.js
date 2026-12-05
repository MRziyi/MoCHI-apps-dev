import { normalizeAffiliation } from '../community/author-identity.js';
import { MIDWEST_MAP } from './midwest-map.js';

// Approximate campus-city coordinates, for regional orientation.
const CAMPUSES = [
  { key: 'uiuc', label: 'UIUC', city: 'Urbana–Champaign', lon: -88.23, lat: 40.11, color: '#d97722' },
  { key: 'northwestern', label: 'Northwestern', city: 'Evanston', lon: -87.68, lat: 42.05, color: '#9362c6' },
  { key: 'notre dame', label: 'Notre Dame', city: 'South Bend', lon: -86.24, lat: 41.70, color: '#279b83' },
  { key: 'chicago', label: 'UChicago', city: 'Chicago', lon: -87.60, lat: 41.79, color: '#c44f72' },
  { key: 'uic', label: 'UIC', city: 'Chicago', lon: -87.65, lat: 41.87, color: '#d05d46' },
  { key: 'michigan', label: 'Michigan', city: 'Ann Arbor', lon: -83.74, lat: 42.28, color: '#b39324' },
  { key: 'uw-madison', label: 'UW–Madison', city: 'Madison', lon: -89.40, lat: 43.07, color: '#cf557b' },
  { key: 'minnesota', label: 'Minnesota', city: 'Minneapolis', lon: -93.24, lat: 44.97, color: '#508db9' },
  { key: 'purdue', label: 'Purdue', city: 'West Lafayette', lon: -86.92, lat: 40.42, color: '#8d8055' },
  { key: 'indiana bloomington', label: 'Indiana University', city: 'Bloomington', lon: -86.53, lat: 39.17, color: '#b35b58' },
  { key: 'indiana indianapolis', label: 'IU Indianapolis', city: 'Indianapolis', lon: -86.18, lat: 39.77, color: '#a5659a' },
  { key: 'ohio state', label: 'Ohio State', city: 'Columbus', lon: -83.01, lat: 40.00, color: '#568f83' },
];
const campusByKey = new Map(CAMPUSES.map((campus) => [campus.key, campus]));

function organization(raw) {
  const key = normalizeAffiliation(raw);
  const campus = campusByKey.get(key);
  if (campus) return campus;
  const colors = ['#567dad', '#9d6caa', '#4c967f', '#bd7846', '#b5657f', '#7b8b4f'];
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return { key, label: raw, color: colors[hash % colors.length] };
}

/** Only single-institution papers establish an author's institution here.
 * Mixed affiliation lists are paper-level metadata and cannot identify individual authors.
 */
export function recordedInstitutions(corpus) {
  const authors = new Map();
  for (const paper of corpus) {
    const orgs = new Map((paper.affiliations || []).map((raw) => {
      const org = organization(raw);
      return [org.key, org];
    }).filter(([key]) => key));
    if (orgs.size !== 1) continue;
    const org = [...orgs.values()][0];
    for (const raw of paper.authors || []) {
      const name = raw.trim().replace(/\s+/g, ' ').toLowerCase();
      const previous = authors.get(name);
      const year = Number(paper.year) || 0;
      if (!previous || year > previous.year) authors.set(name, { year, orgs: new Map([[org.key, org]]) });
      else if (year === previous.year) previous.orgs.set(org.key, org);
    }
  }
  return new Map([...authors].map(([name, { orgs }]) => [
    name, orgs.size === 1 ? [...orgs.values()][0] : { key: '', label: 'Multiple institutions', color: '#7c8794' },
  ]));
}

export const unknownInstitution = { key: '', label: 'Institution unconfirmed', color: '#7c8794' };

export function projectCampus(lon, lat) {
  return [40 + (lon + 97.5) * 51, 40 + (49.5 - lat) * 59];
}

export function geographicNetwork(people, affiliations) {
  const groups = new Map();
  const nodes = [];
  const outside = [];
  people.forEach((person, index) => {
    const org = affiliations.get(person.id) || unknownInstitution;
    if (org.lon == null) {
      outside.push({ ...person, index, org });
      return;
    }
    if (!groups.has(org.key)) groups.set(org.key, { ...org, members: [] });
    groups.get(org.key).members.push({ ...person, index, org });
  });
  for (const group of groups.values()) {
    const [anchorX, anchorY] = projectCampus(group.lon, group.lat);
    group.x = anchorX;
    group.y = anchorY;
    group.members.forEach((person, i) => {
      const angle = i * 2.39996;
      const radius = 48 + 25 * Math.sqrt(i);
      nodes.push({ ...person, anchorX, anchorY, x: anchorX + Math.cos(angle) * radius, y: anchorY + Math.sin(angle) * radius });
    });
  }
  // Fixed bounded relaxation keeps 40 labels readable while retaining geographic anchors.
  for (let step = 0; step < 80; step++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) < 138 && Math.abs(dy) < 48) {
          const push = (48 - Math.abs(dy)) / 2 + .5;
          const direction = dy >= 0 ? 1 : -1;
          a.y -= push * direction;
          b.y += push * direction;
        }
      }
      a.x = Math.max(78, Math.min(884, a.x));
      a.y = Math.max(35, Math.min(710, a.y));
    }
  }
  outside.forEach((person, i) => nodes.push({ ...person, x: 114 + (i % 5) * 180, y: (groups.size ? 790 : 45) + Math.floor(i / 5) * 58 }));
  return { nodes, groups: [...groups.values()], outside: outside.length, height: (groups.size ? 760 : 20) + Math.ceil(outside.length / 5) * 58 };
}

export function regionalMapPaths() {
  return MIDWEST_MAP.map(({ kind, rings }) => ({
    kind,
    path: rings.map((ring) => ring.map(([lon, lat], i) => {
      const [x, y] = projectCampus(lon, lat);
      return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ') + 'Z').join(' '),
  }));
}
