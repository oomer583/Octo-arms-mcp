'use strict';
// Private, script-free document. No third-party fonts, trackers, requests or
// ambient cookies. All user-supplied fields enter the page through esc().
const esc = value => String(value).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const css = `
  * { box-sizing:border-box }
  :root { color-scheme:dark; --ink:#080b12; --surface:#111621; --line:#2a303b;
    --accent:#ff632e; --muted:#abb5c5; --paper:#fffaf3; --mono:ui-monospace,'SFMono-Regular',Consolas,'Liberation Mono',monospace }
  body { margin:0; background:var(--ink); color:var(--paper);
    font:1.025rem/1.5 Inter,ui-sans-serif,system-ui,-apple-system,sans-serif; overflow-wrap:anywhere }
  main { width:min(100% - 2.5rem,48rem); margin:auto; padding:clamp(1.25rem,5vh,4rem) 0 3rem }
  header,.meta,.actions { display:flex; align-items:center; justify-content:space-between; gap:1rem }
  .meta { flex-wrap:wrap; gap:.5rem 1rem; margin-bottom:1.4rem }
  header { padding-bottom:1.5rem; border-bottom:1px solid var(--line); margin-bottom:2rem }
  .brand { display:flex; align-items:center; gap:.75rem; letter-spacing:-.035em; font-weight:700; font-size:1.2rem }
  .mark { height:1.1rem; width:1.1rem; margin-inline:.2rem; border:.34rem solid var(--accent); border-radius:3px; transform:rotate(45deg) }
  .micro,time,.key,summary { font: .875rem/1.5 var(--mono); color:var(--muted) }
  .label { text-transform:uppercase; color:var(--accent); letter-spacing:.08em; font:600 .85rem/1.5 var(--mono) }
  h1,h2,p { margin:0 }
  h1 { font-size:clamp(2.1rem,6vw,3.5rem); line-height:1.12; font-weight:650; letter-spacing:-.052em; margin:.4em 0 .3em }
  h2 { font-size:1rem; line-height:1.4; font-weight:600; margin:0 0 .6rem }
  p { color:#cad2df; margin-bottom:1.25rem; white-space:pre-wrap }
  p.warning { color:#ffba95; background:#241715; border-left:3px solid var(--accent); padding:1rem }
  section { min-width:0; margin-bottom:1.25rem }
  pre { padding:1rem 1.1rem; border-radius:1rem; border:1px solid var(--line); background:var(--surface);
    white-space:pre-wrap; word-break:break-word; overflow-wrap:anywhere; font: .96rem/1.55 var(--mono); margin:0; tab-size:2; unicode-bidi:plaintext }
  ol { display:flex; flex-wrap:wrap; gap:.6rem 1.5rem; margin:0; padding:0; list-style-position:inside }
  li::marker { color:var(--accent); font-family:var(--mono) }
  .pair { display:grid; grid-template-columns:1fr 1fr; gap:1rem }
  .pair section { display:flex; flex-direction:column }
  .pair pre { flex:1 }
  .output pre { color:#ffd1bb; border-color:#583124 }
  .key { display:block; word-break:break-all; padding:.25rem 0 }
  details { margin-bottom:1.25rem }
  summary { cursor:pointer; padding:.6rem 0 }
  .actions { padding-top:1.25rem; border-top:1px solid var(--line); margin-top:1rem }
  input,button { font:inherit; width:100%; border-radius:.85rem; color:var(--paper); padding:.8rem 1rem; border:1px solid #424b5e; background:var(--surface) }
  input { margin:.5rem 0 1rem; font:1rem/1.5 var(--mono) }
  label { display:block; font-weight:600 }
  button { cursor:pointer; font-weight:650; border-radius:2rem }
  .primary { color:var(--ink); background:var(--accent); border-color:var(--accent) }
  button:hover { filter:brightness(1.15) }
  :focus-visible { outline:3px solid var(--paper); outline-offset:4px }
  @media(max-width:36rem) { .pair { display:block } header { margin-bottom:1.35rem } }
`;

function page(title, id, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${esc(title)} · Octo-Arms</title><style>${css}</style></head>
    <body><main><header><span class="brand"><span class="mark" aria-hidden="true"></span>Octo-Arms</span>
    <span class="micro">${id ? '#' + esc(id) : 'Private review'}</span></header>${body}</main></body></html>`;
}

function loginPage(id = '', error = '') {
  return page('Review request', id, `
    <div class="label">Human approval</div><h1>Review request</h1>
    <p>Check the server address before entering your approval secret. Keep it out of chat.</p>
    ${error ? `<p role="alert" class="warning">${esc(error)}</p>` : ''}
    <form method="post" action="/review${id ? '/' + esc(id) : ''}">
      ${id ? '' : '<label for="id">Request ID</label><input id="id" name="id" pattern="[0-9a-f]{8}" autocapitalize="off" spellcheck="false" required>'}
      <label for="secret">Approval secret</label>
      <input type="password" id="secret" name="secret" autocomplete="current-password" required>
      <div class="actions"><button type="submit" class="primary">Open review</button></div>
    </form>`);
}

function block(title, value, cls = '') {
  if (value === undefined) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return `<section class="${cls}"><h2>${esc(title)}</h2><pre>${esc(text)}</pre></section>`;
}

function recipeSteps(steps) {
  const labels = {
    trim: 'Trim and skip blank lines', upper: 'Uppercase', lower: 'Lowercase',
    unique: 'Remove duplicates', sort: 'Sort lines', checklist: 'Make a checklist',
    number: 'Number lines', bullets: 'Add bullets',
  };
  const items = steps.map(step => '<li>' + esc(labels[step] || step) + '</li>');
  return '<section><h2>Steps</h2><ol>' + items.join('') + '</ol></section>';
}

function reviewPage(id, detail, token) {
  const { tool, args, state, expires } = detail;
  if (state !== 'pending' || !token) return outcomePage(id, detail);
  const { name, description, code, sha256, touches, usage_note, review, steps, example, output } = args;
  const titles = {
    recipe_propose: 'Install ' + name + '?', recipe_remove: 'Remove ' + name + '?',
    feature_propose: 'Install ' + name + '?', feature_remove: 'Remove ' + name + '?',
    webhook_send: 'Send ' + args.event + '?', toolbox_update: 'Update ' + args.tool + '?',
    toolbox_rollback: 'Roll back ' + args.tool + '?',
  };
  const title = Object.hasOwn(titles, tool) ? titles[tool] : 'Review request';
  let content;
  switch (tool) {
    case 'recipe_propose':
      content = '<p>Only the tool name and these steps will be saved.</p>' +
        recipeSteps(steps) + `<div class="pair">${block('Example input', example)}${block('Preview output', output, 'output')}</div>`;
      break;
    case 'recipe_remove':
      content = '<p>This removes the saved recipe and its tool from this server.</p>' + recipeSteps(steps);
      break;
    case 'feature_remove':
      content = '<p>This removes the JavaScript file and its tools from this server.</p>';
      break;
    case 'feature_propose':
      content = `<p class="warning">${esc(review || 'Approval runs this JavaScript with server permissions. Only approve code you trust.')}</p>` +
        block('Static checks', touches?.join('\n')) + block('Proposed source', code) + block('Usage note', usage_note);
      break;
    case 'webhook_send':
      content = block('Webhook target', args.target) + block('Event', args.event) + block('Payload', args.payload);
      break;
    default:
      content = block('Request details', args);
  }
  // Show all fields for recipes, including any extensions the compact view omits.
  if (tool === 'recipe_propose') {
    content += `<details><summary>Full request</summary><pre>${esc(JSON.stringify(args, null, 2))}</pre></details>`;
  }
  if (sha256) content += `<section><h2>SHA-256</h2><code class="key">${esc(sha256)}</code></section>`;
  return page('Review request', id, `
    <div class="meta"><span class="label">Review request</span>
    <time datetime="${esc(expires)}">Expires ${esc(expires.replace('T', ' ').slice(0, 19))} UTC</time></div>
    <div class="micro">${esc(tool)}</div><h1>${esc(title)}</h1>
    ${description && tool !== 'webhook_send' ? `<p>${esc(description)}</p>` : ''}
    ${content}
    <p class="micro">Approve only if the request matches what you asked for.</p>
    <form class="actions" method="post" action="/review/${esc(id)}">
      <input type="hidden" name="token" value="${esc(token)}">
      <button type="submit" name="action" value="deny">Deny</button>
      <button type="submit" class="primary" name="action" value="approve">Approve</button>
    </form>`);
}

function outcomePage(id, out) {
  const titles = { done: 'Approved', failed: 'Action failed', denied: 'Denied', expired: 'Expired', running: 'In progress' };
  const title = Object.hasOwn(titles, out.state) ? titles[out.state] : 'Review unavailable';
  return page(title, id, `
    <div class="label">Request status</div><h1>${esc(title)}</h1>
    ${out.result || out.error ? block('Result', out.result || out.error) : ''}
    <p>You can close this page.</p>`);
}

module.exports = { loginPage, reviewPage, outcomePage };
