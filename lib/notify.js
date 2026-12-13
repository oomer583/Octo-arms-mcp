'use strict';
// Notifications are a heads-up only. Even a configured third-party relay gets
// neither the review contents nor a credential that can authorize a decision.
function publicOrigin() {
  try {
    const url = new URL(process.env.OCTO_ARMS_PUBLIC_URL);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return;
    if (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url.origin;
  } catch { /* optional */ }
}

function buildUrls(id) {
  const base = publicOrigin();
  return base ? { review_url: base + '/review/' + id } : {};
}

function buildNote(tool, id) {
  return tool + ' is waiting for approval. Request ' + id + '.';
}

async function post(channel, url, body, token) {
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(url, {
      method: 'POST', headers, redirect: 'error', body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (response.body) await response.body.cancel();
    if (!response.ok) throw new Error('Delivery failed');
  } catch {
    // A request error can include the URL and bot credential. Never log it.
    console.error(channel + ' approval notification failed. Review the request directly.');
  }
}

async function approvalNeeded(id, tool) {
  const note = buildNote(tool, id);
  const urls = buildUrls(id);
  const text = note + (urls.review_url ? '\nReview: ' + urls.review_url : ' Open /review on your Octo-Arms server.');
  const requests = [];
  const webhook = process.env.OCTO_ARMS_WEBHOOK_URL;
  if (/^https?:\/\//.test(webhook || '')) {
    requests.push(post('Webhook', webhook, {
      event: 'approval_needed', payload: { id, tool, summary: tool + ' • ' + id, note, ...urls },
    }, process.env.OCTO_ARMS_WEBHOOK_TOKEN));
  }
  const discord = process.env.OCTO_ARMS_DISCORD_WEBHOOK_URL;
  if (/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(discord || '')) {
    requests.push(post('Discord', discord, {
      content: text, allowed_mentions: { parse: [] }, flags: 4, // suppress link previews
    }));
  }
  const token = process.env.OCTO_ARMS_TELEGRAM_BOT_TOKEN;
  const chat = process.env.OCTO_ARMS_TELEGRAM_CHAT_ID;
  if (token && chat) {
    requests.push(post('Telegram', 'https://api.telegram.org/bot' + token + '/sendMessage', {
      chat_id: chat, text, disable_web_page_preview: true,
    }));
  }
  await Promise.all(requests);
}

module.exports = { approvalNeeded, buildUrls, buildNote, publicOrigin };
