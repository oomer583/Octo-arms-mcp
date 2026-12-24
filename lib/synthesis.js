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

  // A no-match answer can mean one impossible example, or good examples that
  // cannot describe one rule. Keep these proofs finite: <= 4 examples means
  // only 16 subsets. Return 1-based positions, never caller-supplied content.
  function diagnose(n, fits) {
    const all = (1 << n) - 1;
    const numbers = mask => Array.from({ length: n }, (_, i) => i + 1)
      .filter(k => mask & (1 << (k - 1)));
    const masks = programs.map((_, p) => {
      let mask = 0;
      for (let e = 0; e < n; e++) if (fits(p, e)) mask |= 1 << e;
      return mask;
    });
    // support[S] counts rules consistent with every example in S.
    const support = Array.from({ length: all + 1 }, (_, subset) =>
      masks.filter(mask => (mask & subset) === subset).length);
    const conflicts = [], repairs = [];
    let fewest = n + 1;
    for (let subset = 1; subset <= all; subset++) {
      const ids = numbers(subset);
      // Monotonicity: if every one-item deletion fits, all proper subsets fit.
      if (!support[subset] && ids.every(k => support[subset ^ (1 << (k - 1))]))
        conflicts.push({ exampleNumbers: ids, kind: ids.length === 1 ? 'unsupported_example' : 'inconsistent_examples' });
      const rest = all ^ subset;
      if (!support[rest] || ids.length > fewest) continue;
      if (ids.length < fewest) { repairs.length = 0; fewest = ids.length; }
      repairs.push({ revisit: ids, rulesMatchingRest: rest ? support[rest] : null });
    }
    return { conflicts, repairs };
  }

  function infer(examples) {
    if (!Array.isArray(examples) || examples.length < 1 || examples.length > 4)
      throw new Error('Give 1–4 examples, each with input and output text.');
    const pairs = examples.map(ex => {
      const xs = lines(ex?.input, 1024);
      if (!xs.some(s => s.trim())) throw new Error('Use at least one non-empty input line.');
      return [xs, lines(ex?.output, 4096).join('\n')];
    });
    // Successful previews still short-circuit. A failed preview fills only the
    // missing entries for its explanation; no (program, example) is run twice.
    const evidence = programs.map(() => []);
    const fits = (p, e) => (evidence[p][e] ??=
      execute(programs[p], pairs[e][0]) === pairs[e][1]);
    const matches = programs.filter((_, p) => pairs.every((_, e) => fits(p, e)));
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
      ...(matches.length ? {} : { diagnosis: diagnose(pairs.length, fits) }),
    };
  }

  const api = { infer, run, validSteps, operations: Object.keys(operations) };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.OctoSynthesis = api;
})();
