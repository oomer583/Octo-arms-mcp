'use strict';
// Browser confirmation is additional proof of review, not an authentication secret.
// The route is authenticated separately and gate.decide still owns the state transition.
const crypto = require('node:crypto');
const key = crypto.randomBytes(32);

function confirmationToken(id, receipt, approvalSecret) {
  if (!receipt || receipt.state !== 'pending' || !receipt.createdAt || !receipt.expires) return undefined;
  return crypto.createHmac('sha256', key)
    .update(JSON.stringify([id, receipt.createdAt, receipt.expires, approvalSecret])).digest('hex');
}

function validConfirmationToken(value, id, receipt, approvalSecret) {
  const expected = confirmationToken(id, receipt, approvalSecret);
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && !!expected &&
    crypto.timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(expected, 'hex'));
}

function parseConfirmation(body) {
  if (Buffer.byteLength(body, 'utf8') > 4096) return null;
  const fields = new URLSearchParams(body);
  const decisions = fields.getAll('decision');
  const nonces = fields.getAll('nonce');
  if ([...fields.keys()].length !== 2 || decisions.length !== 1 || nonces.length !== 1 ||
      (decisions[0] !== 'yes' && decisions[0] !== 'no')) return null;
  return { decision: decisions[0], nonce: nonces[0] };
}

function sameOriginReview(req, publicUrl, confirmedForm = false) {
  // Missing browser metadata is allowed for non-browser API clients. Explicit
  // browser metadata must indicate a same-origin form submission.
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== 'string') return false;
  // A real form navigation under Referrer-Policy: no-referrer serializes
  // its Origin as null (Fetch Standard, append a request Origin header,
  // step 4). Only the token-authenticated form route may accept that value
  // and only with explicit same-origin Fetch Metadata. The JSON API does
  // not use this exception.
  if (origin === 'null') return confirmedForm && site === 'same-origin';
  try {
    // Deployments behind HTTPS termination should configure OCTO_ARMS_PUBLIC_URL.
    const publicOrigin = publicUrl ? new URL(publicUrl).origin :
      new URL((req.socket.encrypted ? 'https://' : 'http://') + req.headers.host).origin;
    return origin === publicOrigin && publicOrigin !== 'null';
  } catch { return false; }
}

function wantsHtml(req) {
  // Keep no-Accept and wildcard-only clients on the original text API.
  return String(req.headers.accept || '').split(',').some(type => {
    const [mime, ...parameters] = type.trim().toLowerCase().split(';');
    return mime.trim() === 'text/html' && !parameters.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  });
}

module.exports = { confirmationToken, validConfirmationToken, parseConfirmation, sameOriginReview, wantsHtml };
