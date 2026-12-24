'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderApprovalReview } = require('../lib/approval-view');

const id = 'ab12cd34';
const nonce = 'a'.repeat(64);
const formAction = '/approve/' + 'z'.repeat(48) + '/' + id;
const fixture = {
  receipt: { id, tool: 'recipe_propose', state: 'pending', createdAt: '2026-12-24T10:00:00.000Z', expires: '2026-12-24T10:10:00.000Z' },
  note: 'recipe_propose is waiting for approval.',
  args: { name: 'arm_pack_list', steps: ['trim', 'unique', 'checklist'], example: 'Lamp\nLamp', output: '- [ ] Lamp' },
  formAction,
  nonce,
};

test('pending review requires an explicit POST, with visible evidence and two decisions', () => {
  const html = renderApprovalReview({ ...fixture, decisionHint: 'yes' });
  assert.match(html, /Awaiting decision/);
  assert.match(html, /No decision has been submitted/);
  assert.match(html, /<form method="post" action="\/approve\/[a-z]+\/ab12cd34">/);
  assert.match(html, /<input type="hidden" name="nonce" value="[a-f0-9]{64}">/);
  assert.match(html, /name="decision" value="no"/);
  assert.match(html, /name="decision" value="yes"/);
  assert.match(html, /Install a recipe/);
  assert.match(html, /arm_pack_list/);
  assert.match(html, /EXPECTED OUTPUT/);
  assert.match(html, /- \[ \] Lamp/);
  assert.match(html, /Exact request data/);
  assert.match(html, /2026-12-24 10:10:00 UTC/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(html, /form-action 'self'/);
  assert.doesNotMatch(html, /<script|<iframe|<link|<img|http-equiv="refresh"|autosubmit|autofocus/i);
});

test('all non-pending receipts are read-only including running and unknown', () => {
  for (const state of ['unknown', 'running', 'done', 'failed', 'denied', 'expired', 'constructor', undefined]) {
    const html = renderApprovalReview({ ...fixture, receipt: { ...fixture.receipt, state, result: 'Result <safe>' } });
    assert.doesNotMatch(html, /<form|<button|name="nonce"/);
    if (state === 'done' || state === 'failed') assert.match(html, /Result &lt;safe&gt;/);
    if (state === 'running') assert.match(html, /Approved, but not finished/);
    if (state === 'unknown') assert.match(html, /absence does not establish the outcome/);
  }
});

test('unsafe or unrelated form routes and invalid nonces cannot create a form', () => {
  const invalid = [
    'https://other.invalid/approve/a/' + id, '//other.invalid/approve/a/' + id,
    '/approve/../' + id, '/approve/%2e%2e/' + id, '/approve/%2f/' + id,
    '/approve/%5c/' + id, '/approve/%00/' + id, '/approve/abc/' + id + '?x',
    '/approve/abc/' + id + '#x', '/approve/abc/12345678', '/approve/abc/a/',
    '/approve/abc\\host/' + id, '/approve/a/extra/' + id, '/other/abc/' + id,
    '/approve/a">' + id,
  ];
  for (const bad of invalid) assert.doesNotMatch(renderApprovalReview({ ...fixture, formAction: bad }), /<form/);
  for (const bad of ['', 'nonce', null, 'b'.repeat(63), 'x'.repeat(64)]) {
    assert.doesNotMatch(renderApprovalReview({ ...fixture, nonce: bad }), /<form/);
  }
  const escaped = renderApprovalReview({ ...fixture, formAction: '/approve/abc&def/' + id });
  assert.match(escaped, /action="\/approve\/abc&amp;def\/ab12cd34"/);
});

test('request content, review notes, result and errors are text, never HTML', () => {
  const bad = '<svg onload="alert(1)"></svg><script>alert(1)</script>';
  const html = renderApprovalReview({
    ...fixture, receipt: { ...fixture.receipt, result: bad, summary: bad },
    args: { name: bad, steps: [bad], example: bad, output: bad, deep: { key: bad } },
    note: bad, error: bad,
  });
  assert.doesNotMatch(html, /<svg|<script|<\/script>|<img|<iframe/);
  assert.match(html, /&lt;svg onload=&quot;alert\(1\)&quot;&gt;/);
  const long = '长'.repeat(2500) + 'A'.repeat(9000);
  const longHtml = renderApprovalReview({ ...fixture, args: { name: long, detail: long }, note: long });
  assert.ok(longHtml.includes(long));
  assert.match(longHtml, /overflow-wrap:anywhere/);
});
