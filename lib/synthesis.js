'use strict';

// The browser playground and the server use this exact finite program space.
// A pipeline chooses zero or one operation per phase. Order is part of the
// language, so the proof is an ordinary list of instructions a person can read.
(function () {
  const phases = [
    ['trim'], ['upper', 'lower'], ['unique'], ['sort'], ['checklist', 'bullets', 'number'],
  ];
  const programs = phases.reduce((ps, ops) =>
    ps.flatMap(p => [p, ...ops.map(op => [...p, op])]), [[]]).sort((a, b) => a.length - b.length);

  const operations = {
    trim: xs => xs.map(s => s.trim()).filter(Boolean),
    upper: xs => xs.map(s => s.toUpperCase()),
    lower: xs => xs.map(s => s.toLowerCase()),
    unique: xs => [...new Set(xs)],
    sort: xs => xs.sort(),
    checklist: xs => xs.map(s => '- [ ] ' + s),
    bullets: xs => xs.map(s => '• ' + s),
    number: xs => xs.map((s, i) => (i + 1) + '. ' + s),
  };

  function lines(value, limit = 4096) {
    if (typeof value !== 'string' || value.length > limit || value.includes('\0'))
      throw new Error('Expected plain text up to ' + limit + ' characters.');
    const xs = value.split(/\r\n?|\n/);
    if (xs.length > 128) throw new Error('Please use at most 128 lines.');
    return xs;
  }

  function validSteps(steps) {
    if (!Array.isArray(steps) || steps.length > phases.length ||
        !programs.some(p => p.length === steps.length && p.every((op, i) => op === steps[i])))
      throw new Error('Use steps from recipe_preview in their original order.');
    return [...steps];
  }

  function execute(steps, xs) {
    return steps.reduce((rows, op) => operations[op](rows), xs.slice()).join('\n');
  }

  function run(steps, input) {
    return execute(validSteps(steps), lines(input));
  }

  function infer(examples) {
    if (!Array.isArray(examples) || examples.length < 1 || examples.length > 4)
      throw new Error('Give 1–4 examples, each with input and output text.');
    const pairs = examples.map(ex => {
      const xs = lines(ex?.input, 1024);
      if (!xs.some(s => s.trim())) throw new Error('Use at least one non-empty input line.');
      return [xs, lines(ex?.output, 4096).join('\n')];
    });
    const matches = programs.filter(p => pairs.every(([xs, out]) => execute(p, xs) === out));
    // Choose a witness with the most distinct outcomes. Never optimise for one
    // hypothesis when the examples admit more than one explanation.
    let question = null;
    if (matches.length > 1) {
      for (const probe of ['Cable\nBattery\nBattery', '  Motor \nMotor\nwire', '  Zed \na\nA\na\nB', ' b \nA\nb\nA\na\n\n z']) {
        const groups = new Map();
        for (const p of matches) {
          const out = execute(p, lines(probe));
          groups.set(out, (groups.get(out) || 0) + 1);
        }
        if (groups.size > (question?.options.length || 1))
          question = { input: probe, options: [...groups].map(([output, count]) => ({ output, count })) };
      }
    }
    return {
      searched: programs.length,
      candidates: matches.map(p => [...p]),
      question,
    };
  }

  const api = { infer, run, validSteps, operations: Object.keys(operations) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.OctoSynthesis = api;
})();
