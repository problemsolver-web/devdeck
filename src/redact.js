// DevDeck secret redaction — src/redact.js (v1.0).
//
// Purpose: strip secret-looking values from anything DevDeck *logs*,
// displays in an Activity Log, or sends to a tool/MCP server, BEFORE it
// is stored. Chat history itself is the user's own words and is NOT
// rewritten — the user can see and delete their own chats. Logs are
// different: they are copied, exported, and shown in panels, so secrets
// must never land in them.
//
// Patterns are deliberately broad (false positives are safe here — a
// redacted log line is still readable). This is a safety net, not a
// guarantee: never paste a secret into chat and assume it is safe.
// Keys are stored via Electron safeStorage (main.js secure-key IPC),
// never in localStorage.
//
// UMD: works in Node (require) and in the renderer (window.DevDeckRedact).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckRedact = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var REPLACEMENT = '[REDACTED]';

  // Ordered patterns. Each is applied to the whole string.
  // (Documentation of what redact() applies — keep in sync.)
  var PATTERNS = [
    // Bearer / Basic auth headers.
    [/Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/gi, 'Bearer ' + REPLACEMENT],
    [/Basic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic ' + REPLACEMENT],
    // OpenAI / generic sk- keys.
    /\bsk-[A-Za-z0-9_-]{8,}\b/g,
    // Google API keys (AIza + 35 chars).
    /\bAIza[0-9A-Za-z_-]{35}\b/g,
    // GitHub tokens.
    /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    // Anthropic, xAI, generic api keys.
    /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g,
    /\bxai-[A-Za-z0-9_-]{8,}\b/g,
    // AWS access key id.
    /\bAKIA[0-9A-Z]{16}\b/g,
    // JWTs (three base64url segments).
    /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    // 64-hex bridge / pairing tokens (DevDeck tokens are 64 hex chars).
    /\b[0-9a-f]{64}\b/gi,
    // Long hex strings that look like tokens (32+ hex chars, word-boundary).
    /\b[0-9a-f]{40,}\b/gi,
    // password= / api_key= / token= assignments in logs/URLs.
    /((?:password|passwd|pwd|api[_-]?key|apikey|secret|token|auth)[=:]\s*)(["']?)[^\s"'&;,]{4,}/gi,
    // Private keys.
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g
  ];

  // The assignment pattern above uses a capture group; the replacement
  // must keep the key name. Handle it separately from the simple ones.
  function redact(value) {
    if (value == null) return value;
    var s = String(value);
    if (!s) return s;
    // Private keys first (multi-line).
    s = s.replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, '-----BEGIN PRIVATE KEY----- ' + REPLACEMENT + ' -----END PRIVATE KEY-----');
    s = s.replace(/Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/gi, 'Bearer ' + REPLACEMENT);
    s = s.replace(/Basic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic ' + REPLACEMENT);
    s = s.replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, REPLACEMENT);
    s = s.replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, REPLACEMENT);
    s = s.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, REPLACEMENT);
    s = s.replace(/\bsk-ant-[A-Za-z0-9_-]{8,}\b/g, REPLACEMENT);
    s = s.replace(/\bxai-[A-Za-z0-9_-]{8,}\b/g, REPLACEMENT);
    s = s.replace(/\bAKIA[0-9A-Z]{16}\b/g, REPLACEMENT);
    s = s.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REPLACEMENT);
    s = s.replace(/\b[0-9a-f]{64}\b/gi, REPLACEMENT);
    // Long hex strings that look like tokens (40+ hex chars). This
    // pattern was listed in PATTERNS but never applied — v1.8.0 fix.
    s = s.replace(/\b[0-9a-f]{40,}\b/gi, REPLACEMENT);
    // Google API keys (AIza + 35 chars) — not covered by any pattern above.
    s = s.replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, REPLACEMENT);
    s = s.replace(/((?:password|passwd|pwd|api[_-]?key|apikey|secret|token|auth)[=:]\s*)(["']?)[^\s"'&;,]{4,}/gi, function (_m, prefix, quote) { return prefix + quote + REPLACEMENT; });
    // JSON / spaced assignments: {"password": "…"}, password = …
    s = s.replace(/((?:password|passwd|pwd|api[_-]?key|apikey|secret|token|auth)["']?\s*[=:]\s*)(["']?)[^\s"'&;,}]{4,}/gi, function (_m, prefix, quote) { return prefix + quote + REPLACEMENT; });
    // URL userinfo: scheme://user:pass@host
    s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/@:]+:)[^\s\/@]+(@)/gi, '$1' + REPLACEMENT + '$2');
    // Cookie / Set-Cookie headers.
    s = s.replace(/((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, '$1' + REPLACEMENT);
    return s;
  }

  function redactObject(obj, seen) {
    if (obj == null) return obj;
    if (typeof obj === 'string') return redact(obj);
    var seenSet = seen || new Set();
    if (typeof obj === 'object') {
      if (seenSet.has(obj)) return '[Circular]';
      seenSet.add(obj);
    }
    if (Array.isArray(obj)) return obj.map(function (v) { return redactObject(v, seenSet); });
    if (typeof obj === 'object') {
      var out = {};
      Object.keys(obj).forEach(function (k) {
        var lk = k.toLowerCase();
        if (/(api[_-]?key|apikey|password|passwd|secret|token|auth|credential)/.test(lk)) {
          out[k] = REPLACEMENT;
        } else {
          out[k] = redactObject(obj[k], seenSet);
        }
      });
      return out;
    }
    return obj;
  }

  // Returns true if the string looks like it contains a secret.
  function looksLikeSecret(value) {
    var s = String(value || '');
    if (!s) return false;
    return /sk-[A-Za-z0-9_-]{8,}/.test(s) ||
      /gh[pousr]_[A-Za-z0-9_]{20,}/.test(s) ||
      /AIza[0-9A-Za-z_-]{35}/.test(s) ||
      /Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/i.test(s) ||
      /\b[0-9a-f]{64}\b/i.test(s) ||
      /-----BEGIN .*PRIVATE KEY-----/.test(s);
  }

  return { redact: redact, redactObject: redactObject, looksLikeSecret: looksLikeSecret, REPLACEMENT: REPLACEMENT };
});
