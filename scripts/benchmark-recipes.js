'use strict';

// Enumerate the language independently from synthesis.js. Use a separate
// evaluator for labels so a shared execution bug cannot make both sides pass.
const { infer, run } = require('../lib/synthesis');
const phases = [
  ['', 'trim'], ['', 'upper', 'lower'], ['', 'unique'], ['', 'sort'],
  ['', 'bullets', 'checklist', 'number'],
];
const targets = phases.reduce((all, choices) =>
  all.flatMap(seq => choices.map(step => step ? seq.concat(step) : seq)), [[]]);
const unseen = [
  '  Wheel \nCable\nwheel\nWheel\ncable\n\nKit\nKit',
  'Café\r\n café \r\nবট\r\nকিট\r\nবট\r\n',
  '  9 \n2\n10\n9\n\nα\nΑ',
];
function label(steps, input) {
  const has = op => steps.includes(op);
  const rows = [];
  for (let line of input.replace(/\r\n?/g, '\n').split('\n')) {
    if (has('trim')) {
      line = line.trim();
      if (!line) continue;
    }
    if (has('upper')) line = line.toUpperCase();
    if (has('lower')) line = line.toLowerCase();
    if (!has('unique') || !rows.includes(line)) rows.push(line);
  }
  if (has('sort')) rows.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  return rows.map((line, i) => {
    const prefix = has('bullets') ? '• ' : has('checklist') ? '- [ ] ' : has('number') ? (i + 1) + '. ' : '';
    return prefix + line;
  }).join('\n');
}

function benchmark() {
  const byExamples = [0, 0, 0, 0];
  const failures = [];
  let passed = 0;
  for (const target of targets) {
    const pairs = [];
    let input = 'Servo\nBattery\nServo', result;
    while (input && pairs.length < 4) {
      pairs.push({ input, output: label(target, input) });
      result = infer(pairs);
      input = result.question?.input;
    }
    const [selected] = result.candidates;
    if (result.candidates.length !== 1 || selected.join() !== target.join()) {
      failures.push({ target, remaining: result.candidates.length });
      continue;
    }
    byExamples[pairs.length - 1]++;
    for (const text of unseen) {
      if (run(selected, text) === label(target, text)) passed++;
      else failures.push({ target, text });
    }
  }
  return { rules: targets.length, byExamples, passed, total: targets.length * unseen.length, failures };
}
if (require.main === module) {
  const result = benchmark();
  console.log(JSON.stringify(result, null, 2));
  if (result.failures.length) process.exitCode = 1;
}
module.exports = { benchmark };
