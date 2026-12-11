'use strict';
// Fire-and-forget: when a gated action is parked waiting for a human, tell that human on
// the existing webhook channel so approving it is a tap on the phone instead of a trip to
// a terminal. Reuses OCTO_ARMS_WEBHOOK_URL / OCTO_ARMS_WEBHOOK_TOKEN - the same config the
// webhook arm already uses - so there is no new account or secret to set up.
//
// This must never be able to block or fail the gated action itself: if the webhook isn't
// configured, is unreachable, or errors, we log it and move on. The human can still approve
// or deny through the POST /approve channel directly, or check back with approval_status.
//
// The clickable one-tap links are only built when OCTO_ARMS_PUBLIC_URL is set (the address
// this server is actually reachable at - e.g. https://octo-arms-mcp.onrender.com or a home
// server's own address). Without it we still notify, just without working links.

function buildUrls(id) {
  const base = (process.env.OCTO_ARMS_PUBLIC_URL || '').replace(/\/+$/, '');
  const secret = process.env.OCTO_ARMS_APPROVE_SECRET || '';
  if (!base || !secret) return {};
  const root = base + '/approve/' + secret + '/' + id;
  return { review_url: root, approve_url: root + '/yes', deny_url: root + '/no' };
}

// A plain-language note built from whatever the proposing arm gave us, so the body of the
// push notification itself is readable without opening the review link - for someone who
// is not going to read code, that notification body IS the review, not a pointer to one.
function buildNote(tool, args) {
  const lines = [tool + ' is waiting for approval.'];
  if (args && typeof args.description === 'string') lines.push('What it says it does: ' + args.description);
  if (args && Array.isArray(args.touches) && args.touches.length) {
    lines.push('What the code touches (static scan, text only):');
    for (const t of args.touches) lines.push('- ' + t);
  }
  if (args && Array.isArray(args.sandbox) && args.sandbox.length) {
    lines.push('What happened when it was actually run, isolated (sandbox test):');
    for (const t of args.sandbox) lines.push('- ' + t);
  }
  if (args && typeof args.usage_note === 'string' && args.usage_note.trim()) {
    lines.push('How the AI that wrote it says to use it (added to docs/arms-skill.md once approved): ' + args.usage_note.trim());
  }
  return lines.join('\n');
}

async function approvalNeeded(id, tool, summary, args) {
  const url = process.env.OCTO_ARMS_WEBHOOK_URL || '';
  if (!/^https?:\/\//.test(url)) return; // not configured - nothing to do, nothing to fail
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.OCTO_ARMS_WEBHOOK_TOKEN) headers.Authorization = 'Bearer ' + process.env.OCTO_ARMS_WEBHOOK_TOKEN;
  try {
    await fetch(url, {
      method: 'POST',
      headers,
      redirect: 'error',
      body: JSON.stringify({
        event: 'approval_needed',
        payload: { id, tool, summary, note: buildNote(tool, args), ...buildUrls(id) },
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error('Approval push notification failed (approve it directly instead): ' + e.message);
  }
}

module.exports = { approvalNeeded, buildUrls, buildNote };
