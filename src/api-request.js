// DevDeck API testing — src/api-request.js (v1.5.0).
//
// Pick 10 of the developer-features pack: send an HTTP request and
// keep a local history so "run the last request again" works. The
// domain must be on the user's web allowlist (same rule as
// web-fetch, enforced by the caller in main.js); every request is
// approval-required (registry) and cost-metered like any tool.
//
//   createApiClient({ fetchImpl, timeoutMs }) — request() sends one
//     request (GET/POST/PUT/PATCH/DELETE, body ≤100 KB, 30 s
//     timeout, response ≤200 KB). An HTTP error status (404, 500…)
//     is a legitimate API answer and comes back as data with its
//     status, not as a failure; only a network failure throws.
//   redactHeaders(headers) — Authorization, Cookie, API keys and
//     friends become '[REDACTED]'. History and logs only ever see
//     the redacted copy; the live request still sends the real ones.
//   scrubSecrets(text) — token-shaped values in a recorded body
//     are replaced before the body is stored.
//   appendHistory(history, entry) — newest last, capped at 50,
//     entry stored redacted. History is a plain array; the caller
//     owns the file (.devdeck/api-history.json in the first
//     allowed folder).
//
// UMD: Node (require) and renderer (window.DevDeckApiRequest).
// fetchImpl is injected by tests (a stub hitting a local server);
// production passes nothing and global fetch is used.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckApiRequest = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  var MAX_BODY_BYTES = 100000;
  var MAX_RESPONSE_BYTES = 200000;
  var HISTORY_MAX = 50;

  var SENSITIVE_HEADERS = ['authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token', 'proxy-authorization', 'x-access-token'];

  function redactHeaders(headers) {
    var out = {};
    var h = headers || {};
    Object.keys(h).forEach(function (k) {
      var lk = String(k).toLowerCase();
      var sensitive = SENSITIVE_HEADERS.indexOf(lk) >= 0 || /(api[-_]?key|auth|token|secret|password|cookie|credential)/.test(lk);
      out[k] = sensitive ? '[REDACTED]' : h[k];
    });
    return out;
  }

  // Token-shaped values in recorded text are replaced. Same
  // patterns as src/github.js redactError — kept local so this
  // module stays usable in the renderer without a bundler.
  function scrubSecrets(text) {
    var s = String(text || '');
    s = s.replace(/gh[pousr]_[A-Za-z0-9_]{20,}/g, '[REDACTED]');
    s = s.replace(/github_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]');
    s = s.replace(/sk-[A-Za-z0-9]{20,}/g, '[REDACTED]');
    s = s.replace(/Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/gi, 'Bearer [REDACTED]');
    s = s.replace(/((?:password|passwd|pwd|api[_-]?key|apikey|secret|token|auth)["']?\s*[=:]\s*)(["']?)[^\s"'&;,}]{4,}/gi, function (_m, prefix, quote) { return prefix + quote + '[REDACTED]'; });
    s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/@:]+:)[^\s\/@]+(@)/gi, '$1[REDACTED]$2');
    return s;
  }

  function createApiClient(options) {
    var opts = options || {};
    var fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    var timeoutMs = opts.timeoutMs || 30000;
    // v1.8.0: redirect guard. fetch() follows redirects unchecked,
    // so an allowlisted domain could 302 to 127.0.0.1 / an internal
    // host and the response would come back as if it were the
    // allowlisted site (SSRF). When the caller passes isAllowedUrl
    // (main.js passes the web allowlist check), each hop is
    // re-validated before it is followed (max 5). With no validator
    // the client does NOT follow redirects at all — a 3xx comes back
    // as the answer, so a caller can never be redirected somewhere
    // it did not check.
    var isAllowedUrl = typeof opts.isAllowedUrl === 'function' ? opts.isAllowedUrl : null;

    function getHeader(resp, name) {
      try {
        if (resp.headers && typeof resp.headers.get === 'function') return resp.headers.get(name);
        if (resp.headers) {
          var v = resp.headers[name] || resp.headers[name.toLowerCase()];
          return v == null ? null : String(v);
        }
      } catch (_) { /* best-effort */ }
      return null;
    }

    function request(req) {
      var r = req || {};
      var method = String(r.method || 'GET').toUpperCase();
      if (METHODS.indexOf(method) < 0) return Promise.reject(new Error('Method must be one of: ' + METHODS.join(', ') + ' — got "' + method + '".'));
      var url = String(r.url || '').trim();
      if (!url) return Promise.reject(new Error('Give a URL to request.'));
      var body = r.body == null ? null : String(r.body);
      if (body != null && body.length > MAX_BODY_BYTES) return Promise.reject(new Error('Request body is over 100 KB.'));
      if (!fetchImpl) return Promise.reject(new Error('fetch is not available in this environment.'));
      var controller = null;
      var timer = null;
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        timer = setTimeout(function () { controller.abort(); }, timeoutMs);
      }
      var headers = {};
      var given = r.headers || {};
      Object.keys(given).forEach(function (k) { headers[k] = String(given[k]); });
      var started = Date.now();

      function doFetch(currentUrl, currentMethod, currentBody, hops) {
        var init = { method: currentMethod, headers: headers, redirect: 'manual' };
        if (controller) init.signal = controller.signal;
        if (currentBody != null) init.body = currentBody;
        return fetchImpl(currentUrl, init).then(function (resp) {
          var status = resp.status;
          if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && isAllowedUrl) {
            var loc = getHeader(resp, 'location');
            if (loc) {
              if (hops >= 5) throw new Error('Too many redirects (over 5) requesting ' + url + '.');
              var next;
              try { next = new URL(loc, currentUrl).toString(); } catch (e) { throw new Error('Redirect to an invalid URL from ' + currentUrl + '.'); }
              if (!isAllowedUrl(next)) throw new Error('Redirect refused: the target is not on your web allowlist (' + next + ').');
              // 303 always becomes a GET with no body; the rest keep
              // their method (307/308 must, by spec).
              var nextMethod = status === 303 ? 'GET' : currentMethod;
              // Never forward credentials to a different origin.
              try {
                if (new URL(next).origin !== new URL(currentUrl).origin) {
                  Object.keys(headers).forEach(function (k) {
                    if (/(api[-_]?key|auth|token|secret|password|cookie|credential)/i.test(k)) delete headers[k];
                  });
                }
              } catch (_) { /* origin parse is best-effort; allowlist already checked */ }
              return doFetch(next, nextMethod, status === 303 ? null : currentBody, hops + 1);
            }
          }
          return finish(resp, currentUrl, currentMethod);
        });
      }

      function finish(resp, finalUrl, finalMethod) {
        var respHeaders = {};
        try {
          if (resp.headers && typeof resp.headers.forEach === 'function') {
            resp.headers.forEach(function (v, k) { respHeaders[k] = v; });
          } else if (resp.headers) {
            Object.keys(resp.headers).forEach(function (k) { respHeaders[k] = resp.headers[k]; });
          }
        } catch (_) { /* headers are best-effort */ }
        return resp.text().then(function (text) {
          var truncated = text.length > MAX_RESPONSE_BYTES;
          return {
            ok: true, method: finalMethod, url: finalUrl, status: resp.status,
            headers: redactHeaders(respHeaders),
            body: text.slice(0, MAX_RESPONSE_BYTES), truncated: truncated,
            sizeBytes: text.length, durationMs: Date.now() - started
          };
        });
      }

      return doFetch(url, method, body, 0).then(function (out) {
        if (timer) clearTimeout(timer);
        return out;
      }).catch(function (err) {
        if (timer) clearTimeout(timer);
        if (err && err.name === 'AbortError') throw new Error('Request timed out after ' + timeoutMs + 'ms.');
        throw new Error('Request failed: ' + (err && err.message ? err.message : String(err)));
      });
    }

    return { request: request };
  }

  // Append one recorded request to the history (newest last, cap
  // 50). The stored entry is redacted: auth headers replaced and
  // token-shaped body values scrubbed. Returns the new array.
  function appendHistory(history, entry) {
    var list = Array.isArray(history) ? history.slice() : [];
    var e = entry || {};
    list.push({
      time: e.time || new Date().toISOString(),
      method: String(e.method || 'GET').toUpperCase(),
      url: scrubSecrets(String(e.url || '')),
      headers: redactHeaders(e.headers || {}),
      body: e.body == null ? null : scrubSecrets(String(e.body)).slice(0, MAX_BODY_BYTES),
      status: e.status == null ? null : Number(e.status)
    });
    if (list.length > HISTORY_MAX) list = list.slice(list.length - HISTORY_MAX);
    return list;
  }

  return {
    METHODS: METHODS,
    MAX_BODY_BYTES: MAX_BODY_BYTES,
    MAX_RESPONSE_BYTES: MAX_RESPONSE_BYTES,
    HISTORY_MAX: HISTORY_MAX,
    redactHeaders: redactHeaders,
    scrubSecrets: scrubSecrets,
    createApiClient: createApiClient,
    appendHistory: appendHistory
  };
});
