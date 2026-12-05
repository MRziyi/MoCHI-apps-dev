import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Generate fictional records at runtime for local verification.
export async function generateLocalDemo(directory) {
  const day = new Date().toISOString().slice(0, 10);
  const year = Number(day.slice(0, 4));
  const labels = ['Readable navigation', 'Quiet interfaces', 'Collaborative maps'];
  const people = Array.from({ length: 4 }, (_, index) => ({
    id: `demo-person-${index + 1}`, name: `Demo Researcher ${index + 1}`, aff: 'Example Interaction Lab',
  }));
  const sessions = labels.map((title, index) => ({
    id: `demo-session-${index + 1}`, t: title, ty: 'Papers', d: day,
    st: `${10 + index}:00`, en: `${10 + index}:45`, r: `Room ${index + 1}`, ch: [], i: [index],
  }));
  const items = sessions.map((session, index) => ({
    id: `demo-work-${index + 1}`, cid: String(index + 1), s: session.id, t: `${session.t} in a fictional study`,
    ty: 'Paper', st: session.st, en: session.en, kw: ['interaction design', 'accessibility'],
    a: [[index, 0], [index + 1, 0]],
  }));
  const programme = {
    format: 'mochi.program.v1', edition: 'independent', synthetic: true, source: { revision: 'Locally generated fictional programme' },
    conference: { id: 'demo', name: 'Fictional interaction design demo', shortName: 'Demo', timeZone: 'UTC' },
    days: [{ index: 0, iso: day, label: 'Demo day' }], people, affs: ['Example Interaction Lab'], sessions, items, floors: [],
    types: [{ n: 'Papers', c: '#235580' }],
  };
  const abstracts = { byCid: Object.fromEntries(items.map(item => [item.cid, 'A fictional example for testing programme search, paper details and author paths locally.'])) };
  const papers = items.map((item, index) => ({
    id: item.id, title: item.t, year: year - 4 + index, session: sessions[index].t,
    authors: item.a.map(([person]) => people[person].name),
    affiliations: item.a.map(() => programme.affs[0]),
    keywords: item.kw, abstract: abstracts.byCid[item.cid], theme: 'Interaction design', url: '',
  }));
  const years = Array.from({ length: 5 }, (_, index) => year - 4 + index);
  const floors = years.map((floorYear, index) => {
    const paper = papers[index];
    return {
      floor: index + 1, year: floorYear, city: 'Demo venue', subtitle: 'Fictional examples', isFuture: false,
      total: Number(Boolean(paper)), counts: { papers: Number(Boolean(paper)) },
      samples: { papers: paper ? [{ id: paper.id, t: paper.title, a: paper.authors.join(', '), k: 'Paper' }] : [] },
    };
  });
  const museum = {
    title: 'Fictional exhibition', subtitle: 'Generated locally', grandTotal: papers.length, totals: { papers: papers.length },
    categories: [{ key: 'papers', label: 'Papers', archRole: 'Research gallery', color: '#367e9e' }],
    floors, evolution: [{
      id: 'demo-stream', label: 'Interaction design', short: 'Interaction design', color: '#367e9e', angle: 0,
      summary: 'A fictional research topic.', byFloor: floors.map(floor => floor.counts.papers),
      samplesByFloor: floors.map(floor => floor.samples.papers),
      paperIds: Object.fromEntries(papers.map(paper => [paper.year, [paper.id]])),
    }],
  };
  const files = { 'program.json': programme, 'abstracts.json': abstracts, 'museum.json': museum, 'corpus.json': { papers } };
  await mkdir(directory, { recursive: true });
  await Promise.all(Object.entries(files).map(([name, value]) => writeFile(resolve(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const directory = resolve(process.argv[2] || '.data/demo');
  await generateLocalDemo(directory);
  console.log(`Generated fictional examples in ${directory}`);
}
