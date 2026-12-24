'use strict';

// A decision sheet for the authenticated review route. It is intentionally
// passive: the server alone issues nonces, checks authorisation and decides.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const states = {
  pending: ['Awaiting decision', 'Review this action', 'Nothing has run. Check what will happen before you decide.'],
  running: ['In progress', 'Action in progress', 'Approved, but not finished. Reopen the review to check the outcome.'],
  done: ['Completed', 'Action completed', 'The approval gate reports that the action finished.'],
  failed: ['Failed', 'Action failed', 'Execution reported an error. Inspect the result before deciding what to do next.'],
  denied: ['Denied', 'Action denied', 'The request was declined and will not run.'],
  expired: ['Expired', 'Review expired', 'The review window closed without approval. No action will run from this request.'],
  unknown: ['Unavailable', 'Receipt unavailable', 'This receipt could not be found. Its absence does not establish the outcome.'],
};

const actionNames = {
  recipe_propose: 'Install a recipe',
  recipe_remove: 'Remove a recipe',
  feature_propose: 'Install an arm',
  feature_remove: 'Remove an arm',
  toolbox_update: 'Update a tool',
  toolbox_rollback: 'Roll back a tool',
  webhook_send: 'Send a webhook event',
};

function asTime(value) {
  if (typeof value !== 'string') return 'Not recorded';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'Not recorded';
}

function jsonText(value) {
  try { return JSON.stringify(value, null, 2) ?? 'Not recorded'; }
  catch { return 'Unable to display request data.'; }
}

// Never accept an external URL, route traversal, URL control characters or an
// unrelated same-origin path. The route itself verifies the secret and nonce.
function validAction(value, id) {
  if (typeof value !== 'string' || typeof id !== 'string') return false;
  const match = /^\/approve\/([A-Za-z0-9._~!$&'()*+,;=:@%-]+)\/([a-f0-9]{8})\/?$/.exec(value);
  if (!match || match[2] !== id) return false;
  try {
    const segment = decodeURIComponent(match[1]);
    return segment !== '.' && segment !== '..' && !/[\/\\?#\x00-\x20\x7f]/.test(segment);
  } catch { return false; }
}

function renderApprovalReview({ receipt = {}, note, args, formAction, nonce, decisionHint, error } = {}) {
  const esc = escapeHtml;
  const state = Object.hasOwn(states, receipt.state) ? receipt.state : 'unknown';
  const [status, title, description] = states[state];
  const pending = state === 'pending';
  const known = state !== 'unknown';
  const canSubmit = pending && validAction(formAction, receipt.id) && typeof nonce === 'string' && /^[a-f0-9]{64}$/i.test(nonce);
  const values = args && typeof args === 'object' ? args : {};
  const tool = known && typeof receipt.tool === 'string' ? receipt.tool : '';
  const action = Object.hasOwn(actionNames, tool) ? actionNames[tool] : 'Requested action';
  const subject = typeof values.name === 'string' ? values.name
    : typeof values.tool === 'string' ? values.tool
    : typeof values.event === 'string' ? values.event : '';
  const context = typeof note === 'string' && note.trim() && note.trim() !== tool + ' is waiting for approval.'
    ? note : '';
  const recipe = tool === 'recipe_propose' && Array.isArray(values.steps);
  const recipePreview = recipe && typeof values.example === 'string' && typeof values.output === 'string';
  const raw = jsonText(args);
  const hasResult = known && receipt.result !== undefined && receipt.result !== null;
  const close = ['done', 'failed', 'denied', 'expired'].includes(state);
  const timeRow = (label, time, active) =>
    '<li class="event' + (active ? ' active' : '') + '"><span class="track" aria-hidden="true"></span><div><span>' +
    esc(label) + '</span><small>' + esc(asTime(time)) + '</small></div></li>';

  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; form-action \'self\'; base-uri \'none\'; script-src \'none\'">' +
    '<title>' + esc(title) + ' · Octo-Arms</title><style>' + CSS + '</style></head>' +
    '<body><main class="sheet"><header class="masthead"><span class="wordmark">OCTO<span class="wordmark-slash">/</span>ARMS</span>' +
    '<span class="eyebrow">HUMAN REVIEW</span></header>' +
    '<section class="hero"><div class="status"><i aria-hidden="true"></i>' + esc(status) + '</div>' +
    '<h1>' + esc(title) + '</h1><p class="intro">' + esc(description) + '</p></section>' +
    (error ? '<p class="notice" role="alert">' + esc(error) + '</p>' : '') +
    (pending && (decisionHint === 'yes' || decisionHint === 'no') ?
      '<p class="notice">You opened the ' + (decisionHint === 'yes' ? 'approve' : 'deny') +
      ' shortcut. No decision has been submitted.</p>' : '') +
    (known ? '<div class="review"><section class="request" aria-labelledby="request-title">' +
      '<span class="eyebrow">01 / REQUEST</span><h2 id="request-title">' + esc(action) + '</h2>' +
      (subject ? '<p class="subject">' + esc(subject) + '</p>' : '') +
      (typeof values.target === 'string' ? '<p class="annotation">Target: ' + esc(values.target) + '</p>' : '') +
      (recipe ? '<div class="steps" aria-label="Recipe operations">' +
        values.steps.map(step => '<span>' + esc(step) + '</span>').join('<b aria-hidden="true">→</b>') + '</div>' : '') +
      (recipePreview ? '<div class="preview"><figure><figcaption>EXAMPLE INPUT</figcaption><pre>' + esc(values.example) +
        '</pre></figure><figure><figcaption>EXPECTED OUTPUT</figcaption><pre>' + esc(values.output) + '</pre></figure></div>' : '') +
      (context ? '<div class="note"><h3>Review notes</h3><pre>' + esc(context) + '</pre></div>' :
        (!recipe && receipt.summary ? '<pre class="note">' + esc(receipt.summary) + '</pre>' : '')) +
      '<details class="evidence"><summary>Exact request data <span aria-hidden="true">+</span></summary><pre>' + esc(raw) +
      '</pre></details>' +
      (hasResult ? '<div class="result"><h3>Execution result</h3><pre>' + esc(receipt.result) + '</pre></div>' : '') +
      '</section><aside class="receipt" aria-label="Receipt"><span class="eyebrow">02 / RECEIPT</span>' +
      '<dl><dt>Tool</dt><dd>' + esc(tool || 'Not recorded') + '</dd><dt>Request ID</dt><dd class="code">' +
      esc(receipt.id || 'Not recorded') + '</dd></dl><ol class="timeline">' +
      timeRow('Requested', receipt.createdAt, true) +
      (receipt.startedAt ? timeRow('Execution started', receipt.startedAt, true) : '') +
      (close ? timeRow(status, receipt.endedAt, true) :
        timeRow(pending ? 'Review deadline' : 'Review deadline (passed or pending)', receipt.expires, false)) +
      '</ol></aside></div>' : '') +
    (canSubmit ? '<section class="decision" aria-labelledby="decision-title"><div><span class="eyebrow">03 / YOUR DECISION</span>' +
      '<h2 id="decision-title">Ready to decide?</h2><p>Approval releases this action for execution. Denial leaves it unexecuted.</p></div>' +
      '<form method="post" action="' + esc(formAction) + '"><input type="hidden" name="nonce" value="' + esc(nonce) + '">' +
      '<button type="submit" name="decision" value="no" class="deny">Deny</button>' +
      '<button type="submit" name="decision" value="yes" class="approve">Approve <span aria-hidden="true">→</span></button></form></section>' :
      '<p class="closed">' + (pending ? 'Decision controls are unavailable. Reopen the authenticated review to continue.' :
        known ? 'Decision controls are closed for this receipt.' : 'No decision can be made from this receipt.') + '</p>') +
    '<footer>Octo-Arms <span>·</span> Human decisions are separate from model requests.</footer></main></body></html>';
}

const CSS = `
:root{color-scheme:dark;background:#101010;color:#f4f4f3;font:15px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-synthesis:none}
*{box-sizing:border-box}body{margin:0}button,summary{font:inherit}button{cursor:pointer}h1,h2,h3,p,figure,dl,dd,ol{margin:0}
.sheet{width:min(100%,910px);padding:32px clamp(16px,4.2vw,42px) 26px;margin:auto}
.masthead,.decision,.status,.steps,.evidence summary{display:flex;align-items:center}
.masthead{justify-content:space-between;gap:8px;border-bottom:1px solid #363636;padding-bottom:19px}
.wordmark{font-size:13px;letter-spacing:.11em;font-weight:750;white-space:nowrap}
.wordmark-slash{color:#a9a9a9;margin:0 2px}
.eyebrow,figcaption{color:#b6b6b6;font-size:10px;font-weight:650;letter-spacing:.13em}
.hero{padding:45px 0 34px}.status{width:fit-content;max-width:100%;gap:8px;border:1px solid #444;border-radius:999px;background:#1c1c1c;padding:5px 11px;color:#ddd;font-size:12px;font-weight:600}
.status i{width:7px;height:7px;flex:none;border-radius:50%;background:#e4e4e4}
h1{font-size:clamp(30px,5vw,48px);line-height:1.09;letter-spacing:-.04em;font-weight:650;margin:17px 0 9px;overflow-wrap:anywhere}
.intro{font-size:15px;color:#c3c3c3;max-width:65ch}.notice{border:1px solid #535353;border-left:3px solid #aaa;border-radius:9px;margin-bottom:14px;background:#202020;padding:12px 15px;color:#ebebeb;overflow-wrap:anywhere;white-space:pre-wrap}
.review{display:grid;grid-template-columns:minmax(0,1fr) minmax(210px,31%);gap:0;border:1px solid #353535;background:#171717;border-radius:14px;overflow:hidden}
.request,.receipt{min-width:0;padding:clamp(16px,3vw,28px)}
.receipt{border-left:1px solid #353535;background:#141414}
h2{font-size:22px;line-height:1.2;letter-spacing:-.025em;font-weight:630;margin:12px 0 7px;overflow-wrap:anywhere}
.subject{font:13px/1.6 ui-monospace,SFMono-Regular,Consolas,monospace;color:#e2e2e2;overflow-wrap:anywhere}
.annotation{color:#b6b6b6;margin-top:7px;font-size:13px;overflow-wrap:anywhere}
.steps{gap:7px;flex-wrap:wrap;margin:19px 0}
.steps span{padding:4px 9px;border:1px solid #414141;border-radius:6px;font:12px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;max-width:100%;overflow-wrap:anywhere}
.steps b{color:#b9b9b9;font-size:12px;font-weight:400}
.preview{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin:19px 0}
.preview figure{min-width:0;padding:14px;background:#101010;border:1px solid #353535;border-radius:10px}
figcaption{font-size:9px;letter-spacing:.1em;margin-bottom:9px}
pre{font:12px/1.7 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;tab-size:2;color:#e2e2e2;margin:0;max-width:100%}
.note,.result{margin:16px 0;overflow-wrap:anywhere}
h3{font-size:13px;font-weight:650;margin-bottom:8px}
.result{border:1px solid #444;border-radius:10px;padding:14px}
.evidence{border:1px solid #414141;border-radius:10px;margin-top:18px;overflow:hidden}
.evidence summary{justify-content:space-between;cursor:pointer;gap:6px;padding:13px 14px;font-size:13px;font-weight:600;list-style:none;min-height:44px}
.evidence summary::-webkit-details-marker{display:none}.evidence summary span{font-size:18px;color:#c2c2c2;line-height:1}
.evidence[open] summary{border-bottom:1px solid #414141}.evidence[open] summary span{transform:rotate(45deg)}
.evidence pre{padding:14px;background:#101010}
.receipt dl{margin:17px 0 22px;display:grid;gap:7px}.receipt dt{color:#aaa;font-size:12px}.receipt dd{font-size:13px;color:#e3e3e3;margin:-3px 0 5px;overflow-wrap:anywhere}
.code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.timeline{padding:0;list-style:none}.event{position:relative;min-width:0;display:grid;grid-template-columns:11px minmax(0,1fr);column-gap:9px;padding:0 0 20px}
.event:last-child{padding-bottom:0}.track{position:relative;width:9px;height:9px;border:1px solid #a2a2a2;border-radius:100%;margin-top:5px}
.event.active .track{background:#ededed;border-color:#ededed}.event:not(:last-child)::after{position:absolute;content:"";width:1px;left:4px;top:17px;bottom:3px;background:#4d4d4d}
.event span:not(.track){font-size:12px;font-weight:650;color:#ddd;display:block;overflow-wrap:anywhere}
.event small{display:block;font-size:11px;color:#b7b7b7;margin-top:3px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.decision{margin-top:27px;gap:24px;padding:22px 0;border-top:1px solid #353535;justify-content:space-between;align-items:flex-end}
.decision h2{font-size:19px;margin:7px 0}.decision p{color:#bcbcbc;font-size:13px;max-width:37ch}
form{display:grid;grid-template-columns:minmax(86px,auto) minmax(130px,auto);gap:9px;flex-shrink:0}
button{min-height:48px;padding:10px 20px;border:1px solid #555;color:#fff;border-radius:10px;font-weight:650;font-size:14px;white-space:nowrap}
.deny{background:#1b1b1b}.approve{background:#f2f2f0;border-color:#f2f2f0;color:#101010}
.approve span{margin-left:8px}button:hover,.evidence summary:hover{outline:1px solid #a6a6a6;outline-offset:-2px}
button:focus-visible,summary:focus-visible{outline:3px solid #eee;outline-offset:3px}
.closed{margin:22px 0;padding:14px;border:1px solid #383838;border-radius:10px;background:#181818;color:#c4c4c4;font-size:13px}
footer{color:#a4a4a4;font-size:11px;padding:8px 0 0}footer span{padding:0 4px}
@media(max-width:680px){
.sheet{padding-top:22px}.masthead{padding-bottom:16px}.hero{padding:34px 0 25px}
.review{grid-template-columns:minmax(0,1fr)}.receipt{border-left:0;border-top:1px solid #353535}
.receipt dl{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.receipt dt{grid-row:1}.receipt dd{grid-row:2}
.decision{display:block;margin-top:22px;padding:16px 0 20px}.decision form{margin-top:18px;grid-template-columns:1fr 1fr}
}
@media(max-width:360px){.preview{grid-template-columns:minmax(0,1fr)}.sheet{padding-inline:12px}.masthead .eyebrow{font-size:9px;letter-spacing:.07em}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto}}
`;

module.exports = { renderApprovalReview };
