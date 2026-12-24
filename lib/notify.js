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

// The original, generic channel: POST an arbitrary JSON payload to any URL - an n8n
// workflow, a custom relay, anything that can receive a webhook and route it onward.
// Kept exactly as it was, for anyone who already has that set up (or wants a channel
// this module doesn't know about yet).
async function sendGenericWebhook(id, tool, summary, note, urls) {
  const url = process.env.OCTO_ARMS_WEBHOOK_URL || '';
  if (!/^https?:\/\//.test(url)) return; // not configured - nothing to do, nothing to fail
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.OCTO_ARMS_WEBHOOK_TOKEN) headers.Authorization = 'Bearer ' + process.env.OCTO_ARMS_WEBHOOK_TOKEN;
  try {
    await fetch(url, {
      method: 'POST',
      headers,
      redirect: 'error',
      body: JSON.stringify({ event: 'approval_needed', payload: { id, tool, summary, note, ...urls } }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error('Approval push notification (generic webhook) failed (approve it directly instead): ' + e.message);
  }
}

// Direct, no-relay channels: Octo-Arms itself (already running, already reachable) posts
// straight to Discord's or Telegram's own API. No n8n, no separate script, no second
// process to host anywhere - just two environment variables. Either, both, or neither can
// be set; this never replaces the generic webhook above, it's additive.
const confirmationMode = () => process.env.OCTO_ARMS_APPROVAL_LINK_MODE === 'confirm';
const MAX_DISCORD = 1900; // Discord's hard cap is 2000 chars; leave a margin
const MAX_TELEGRAM = 3900; // Telegram's hard cap is 4096 chars; leave a margin
const truncate = (s, max) => (s.length > max ? s.slice(0, max) + '\n… (truncated)' : s);

// Deny/approve links get wrapped in <...> - this is not cosmetic. Discord's client
// auto-prefetches links to build a preview, which can silently trigger a one-tap
// decision before a human ever taps it (this bit Octo-Arms for real once - see README).
// <...> suppresses that embed/prefetch. review_url is read-only, so it's left bare.
function discordContent(note, urls) {
  let content = note;
  if (urls.review_url) content += '\n\nReview: ' + urls.review_url;
  if (urls.approve_url) content += (confirmationMode() ? '\nReview to approve: <' : '\nApprove: <') + urls.approve_url + '>';
  if (urls.deny_url) content += (confirmationMode() ? '\nReview to deny: <' : '\nDeny: <') + urls.deny_url + '>';
  return truncate(content, MAX_DISCORD);
}

async function sendDiscord(note, urls) {
  const url = process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL || '';
  if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({ content: discordContent(note, urls) }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error('Discord notification failed (approve it directly instead): ' + e.message);
  }
}

// Telegram's own servers fetch a link preview for anything in the message text unless
// disable_web_page_preview is set - the same silent-prefetch risk as Discord's client,
// just on Telegram's side instead. Disabled unconditionally, for the same reason.
async function sendTelegram(note, urls) {
  const token = process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN || '';
  const chatId = process.env.OCTO_ARMS_TELEGRAM_CHAT_ID || '';
  if (!token || !chatId) return;
  let text = note;
  if (urls.review_url) text += '\n\nReview: ' + urls.review_url;
  if (urls.approve_url) text += (confirmationMode() ? '\nReview to approve: ' : '\nApprove: ') + urls.approve_url;
  if (urls.deny_url) text += (confirmationMode() ? '\nReview to deny: ' : '\nDeny: ') + urls.deny_url;
  try {
    await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({ chat_id: chatId, text: truncate(text, MAX_TELEGRAM), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    console.error('Telegram notification failed (approve it directly instead): ' + e.message);
  }
}

async function approvalNeeded(id, tool, summary, args) {
  const urls = buildUrls(id);
  const confirm = confirmationMode() && !!urls.review_url;
  const note = buildNote(tool, args) + (confirm ? '\nOpening a link only opens review; submit a decision on the review page.' : '');
  // All three channels run independently; one failing (or not being configured) never
  // stops another. None of these can ever throw - each already catches its own errors.
  await Promise.all([
    sendGenericWebhook(id, tool, summary, note, urls),
    sendDiscord(note, urls),
    sendTelegram(note, urls),
  ]);
}

module.exports = { approvalNeeded, buildUrls, buildNote };
