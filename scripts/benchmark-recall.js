'use strict';

// Small, hand-labeled regression fixture. No connection to a user's memory or to a model.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rows = [
  ['project', 'Robotics fair', 'Show our sensor prototype in the hall.'],
  ['decision', 'Use the side entrance', 'The main gate has steps.'],
  ['event', 'Meet at 8:15', 'Bring the display board.'],
  ['project', 'Garden irrigation', 'Water the planters twice a week.'],
  ['decision', 'Use rain barrels', 'Save tap water for dry weeks.'],
  ['note', 'Café orders', 'Keep one vegetarian option.'],
  ['event', 'किताबों का मेला', 'रविवार सुबह।'],
  ['note', 'অসমীয়া পাঠ', 'গল্প পঢ়া।'],
  ['idea', 'Science fair posters', 'Try high contrast graphics.'],
  ['event', 'Club rehearsal', 'Record a practice run.', ['club']],
  ['note', 'Club signup', 'Reserve a desk.', ['club']],
  ['decision', 'Club budget', 'Print in black and white.', ['club']],
  ['note', 'Volunteer shifts', 'Club members collect a seedling after the shift.'],
  ['note', 'Shared devices', 'Charge overnight.', ['loaner']],
  ['project', 'Translation guide', 'Prepare a glossary.'],
  ['event', 'Library opening', 'Check out the new room.'],
];
const fixture = {
  counter: rows.length,
  nodes: Object.fromEntries(rows.map(([type, title, summary, tags = []], i) => {
    const id = 'm' + (i + 1);
    return [id, { id, type, title, summary, tags, date: '2026-12-07', created: '2026-12-07T12:00:00Z' }];
  })),
  links: [
    { from: 'm2', to: 'm1', relation: 'access plan for' },
    { from: 'm1', to: 'm3', relation: 'starts with' },
    { from: 'm5', to: 'm4', relation: 'supplies' },
  ],
};
// Each row specifies one ID we hope to see, including a prefix search where the
// older tool has an advantage. The two no-answer checks are scored separately.
const cases = [
  ['robotics fair', 'm1'], ['robotics', 'm2'], ['robotcis', 'm3'], ['irrigation', 'm5'],
  ['irrigaton', 'm4'], ['cafe', 'm6'], ['किताबों', 'm7'], ['অসমীয়া', 'm8'],
  ['fair posters', 'm9'], ['club seedling', 'm13'], ['loaner', 'm14'], ['tran', 'm15'],
  ['libary', 'm16'], ['rehearsal', 'm10'], ['club signup', 'm11'], ['budget', 'm12'],
  ['snowboard', null], ['orbits', null],
];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-recall-benchmark-'));
try {
  process.env.OCTO_ARMS_MEMORY_FILE = path.join(dir, 'memory.json');
  fs.writeFileSync(process.env.OCTO_ARMS_MEMORY_FILE, JSON.stringify(fixture));
  const { tools } = require('../arms/memory');
  const call = (name, args) => tools.find(t => t.name === name).handler(args);
  const ids = text => Array.from(text.matchAll(/\b(m\d+) \[/g), m => m[1]);
  const observations = cases.map(([query, target]) => {
    const search = ids(call('memory_search', { query, limit: 3 }));
    // The existing two-call approach follows the first hit and reads its neighbors.
    const opened = search.length ? ids(call('memory_get', { id: search[0] })) : [];
    const searchGet = [...new Set([...opened, ...search])].slice(0, 3);
    const ranked = expand => JSON.parse(call('memory_recall', { query, limit: 3, expand })).results.map(n => n.id);
    return { query, target, search, searchGet, direct: ranked(false), recall: ranked(true) };
  });
  const answerable = observations.filter(o => o.target);
  const absent = observations.filter(o => !o.target);
  const metrics = ['search', 'searchGet', 'direct', 'recall'].map(method => ({
    method,
    hitsAt3: answerable.filter(o => o[method].includes(o.target)).length,
    answerable: answerable.length,
    correctEmpty: absent.filter(o => !o[method].length).length,
    absent: absent.length,
  }));
  if (process.argv.includes('--json')) console.log(JSON.stringify({ metrics, observations }, null, 2));
  else {
    console.log('Synthetic regression set · 16 school notes · first three distinct IDs');
    console.table(metrics);
    console.table(observations.map(o => Object.fromEntries(Object.entries(o).map(([k, v]) =>
      [k, Array.isArray(v) ? v.join(' ') : v]))));
    console.log('searchGet opens the first search hit. direct disables graph expansion. These are synthetic examples.');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
