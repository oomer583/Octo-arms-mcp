'use strict';
// Removes things that should not leave the machine before text is returned to a model.
// Best effort, not a guarantee: always read logs yourself before sharing them publicly.
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

const stripAnsi = (s) => String(s).replace(ANSI, '');

function redact(text) {
  let t = stripAnsi(text);
  // A header often has a scheme and a credential. Mask the rest of that line,
  // not just its first word, including for quoted JSON-style header names.
  t = t.replace(/(\b(?:proxy-)?authorization["']?[ \t]*[:=][ \t]*)[^\r\n]*/gi, '$1<redacted>');
  t = t.replace(/\b(password|passwd|secret|token|api[_-]?key|anahtar|authorization)(\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1$2<redacted>');
  t = t.replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi, 'Bearer <redacted>');
  t = t.replace(/\b(?:sk-|ghp_|gho_|github_pat_|xox[bp]-|AIza)[A-Za-z0-9_-]{10,}/g, '<redacted-key>');
  t = t.replace(/\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi, '<mac>');
  t = t.replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '<email>');
  t = t.replace(/\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>');
  t = t.replace(/([A-Za-z]:[\\/]Users[\\/])[^\\/\s'"]+/gi, '$1<user>');
  t = t.replace(/(\/(?:home|Users)\/)[^\/\s'"]+/g, '$1<user>');
  t = t.replace(/\b[A-Za-z0-9+\/_=-]{40,}\b/g, '<redacted-long>');
  return t;
}

module.exports = { redact, stripAnsi };
