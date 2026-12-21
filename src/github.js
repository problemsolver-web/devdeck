// DevDeck GitHub integration — src/github.js (v1.2.0).
//
// A real GitHub REST API client using global fetch. No Electron
// dependency, so it is unit-testable in plain Node (tests run it
// against a local stub HTTP server — never api.github.com).
//
// Token: read ONLY from the environment (GITHUB_TOKEN, or
// DREAM_GITHUB_TOKEN as a fallback). Never hardcoded, never written
// to a file, never logged: error messages pass through
// src/redact.js, which replaces token-looking values with
// [REDACTED]. A missing token is a plain error telling the user to
// set GITHUB_TOKEN — DevDeck never invents a token.
//
// UMD: Node (require) and renderer (window.DevDeckGitHub).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckGitHub = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_BASE = 'https://api.github.com';
  // One shared version source (package.json), not a literal — the
  // the version literal here drifted five releases behind. In the renderer
  // (script tag, no require) this falls back to a bare 'DevDeck';
  // main.js passes the real version via createClient options.
  var USER_AGENT = 'DevDeck';
  try {
    if (typeof require === 'function') {
      var _v = require('../package.json').version;
      if (_v) USER_AGENT = 'DevDeck/' + _v;
    }
  } catch (_) { /* browser: keep the bare name */ }

  // Redact anything token-shaped from an error string. Kept local
  // (not a require of src/redact.js) so this module stays usable in
  // the renderer without a bundler; the patterns mirror redact.js.
  function redactError(message) {
    var s = String(message || '');
    s = s.replace(/gh[pousr]_[A-Za-z0-9_]{20,}/g, '[REDACTED]');
    s = s.replace(/github_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]');
    s = s.replace(/Bearer\s+[A-Za-z0-9._\-~+/=]{8,}/gi, 'Bearer [REDACTED]');
    return s;
  }

  function tokenFromEnv(env) {
    var e = env || (typeof process !== 'undefined' ? process.env : {});
    var t = (e && (e.GITHUB_TOKEN || e.DREAM_GITHUB_TOKEN)) || '';
    return String(t).trim();
  }

  function isValidOwnerRepo(value) {
    var v = String(value || '');
    return /^[A-Za-z0-9_.-]+$/.test(v) && v !== '.' && v !== '..' && v.indexOf('..') < 0;
  }

  // options: { token, baseUrl, fetchImpl, timeoutMs }
  // fetchImpl is injected by tests (a stub hitting a local server);
  // production passes nothing and global fetch is used.
  function createClient(options) {
    var opts = options || {};
    var baseUrl = String(opts.baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
    var token = opts.token != null ? String(opts.token) : tokenFromEnv();
    var fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    var timeoutMs = opts.timeoutMs || 15000;

    function request(method, path, body, wantDiff) {
      if (!fetchImpl) return Promise.reject(new Error('fetch is not available in this environment.'));
      if (!token) return Promise.reject(new Error('GitHub token is not set. Set the GITHUB_TOKEN environment variable (a fine-grained personal access token) before using GitHub tools. DevDeck never stores the token.'));
      var controller = null;
      var timer = null;
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        timer = setTimeout(function () { controller.abort(); }, timeoutMs);
      }
      var headers = {
        'Accept': wantDiff ? 'application/vnd.github.diff' : 'application/vnd.github+json',
        'Authorization': 'Bearer ' + token,
        'User-Agent': USER_AGENT,
        'X-GitHub-Api-Version': '2022-11-28'
      };
      var init = { method: method, headers: headers };
      if (controller) init.signal = controller.signal;
      if (body != null) { init.body = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
      return fetchImpl(baseUrl + path, init).then(function (resp) {
        if (timer) clearTimeout(timer);
        if (wantDiff) {
          if (!resp.ok) return resp.text().then(function (t) {
            throw new Error('GitHub API ' + resp.status + ' for ' + path + ': ' + redactError(t.slice(0, 300)));
          });
          return resp.text();
        }
        return resp.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (_) { /* non-JSON error body */ }
          if (!resp.ok) {
            var msg = (data && data.message) || text || ('HTTP ' + resp.status);
            throw new Error('GitHub API ' + resp.status + ' for ' + path + ': ' + redactError(String(msg).slice(0, 300)));
          }
          return data;
        });
      }).catch(function (err) {
        if (timer) clearTimeout(timer);
        if (err && err.name === 'AbortError') throw new Error('GitHub request timed out after ' + timeoutMs + 'ms.');
        throw new Error(redactError(err.message || String(err)));
      });
    }

    function needOwnerRepo(owner, repo) {
      if (!isValidOwnerRepo(owner)) throw new Error('Invalid GitHub owner: "' + owner + '". Use letters, digits, dot, underscore or hyphen.');
      if (!isValidOwnerRepo(repo)) throw new Error('Invalid GitHub repo: "' + repo + '". Use letters, digits, dot, underscore or hyphen.');
    }

    return {
      baseUrl: baseUrl,
      hasToken: function () { return !!token; },
      listRepos: function () {
        return request('GET', '/user/repos?per_page=50&sort=updated').then(function (repos) {
          return (repos || []).map(function (r) {
            return { name: r.name, full_name: r.full_name, private: !!r.private, description: r.description || '', html_url: r.html_url, updated_at: r.updated_at };
          });
        });
      },
      listIssues: function (owner, repo) {
        needOwnerRepo(owner, repo);
        return request('GET', '/repos/' + owner + '/' + repo + '/issues?state=open&per_page=30').then(function (issues) {
          return (issues || []).filter(function (i) { return !i.pull_request; }).map(function (i) {
            return { number: i.number, title: i.title, state: i.state, html_url: i.html_url, user: i.user && i.user.login, labels: (i.labels || []).map(function (l) { return l.name; }) };
          });
        });
      },
      listPRs: function (owner, repo) {
        needOwnerRepo(owner, repo);
        return request('GET', '/repos/' + owner + '/' + repo + '/pulls?state=open&per_page=30').then(function (prs) {
          return (prs || []).map(function (p) {
            return { number: p.number, title: p.title, state: p.state, html_url: p.html_url, user: p.user && p.user.login, head: p.head && p.head.ref, base: p.base && p.base.ref };
          });
        });
      },
      createIssue: function (owner, repo, title, body) {
        needOwnerRepo(owner, repo);
        if (!String(title || '').trim()) throw new Error('An issue needs a title.');
        if (String(title).length > 500) throw new Error('Issue title is too long (max 500 chars).');
        return request('POST', '/repos/' + owner + '/' + repo + '/issues', { title: String(title), body: String(body || '') }).then(function (i) {
          return { number: i.number, title: i.title, html_url: i.html_url, state: i.state };
        });
      },
      commentOnIssue: function (owner, repo, number, body) {
        needOwnerRepo(owner, repo);
        if (!/^[1-9]\d*$/.test(String(number))) throw new Error('Issue number must be a positive integer.');
        if (!String(body || '').trim()) throw new Error('A comment needs some text.');
        return request('POST', '/repos/' + owner + '/' + repo + '/issues/' + number + '/comments', { body: String(body) }).then(function (c) {
          return { id: c.id, html_url: c.html_url, body: c.body };
        });
      },
      getPRDiff: function (owner, repo, number) {
        needOwnerRepo(owner, repo);
        if (!/^[1-9]\d*$/.test(String(number))) throw new Error('PR number must be a positive integer.');
        return request('GET', '/repos/' + owner + '/' + repo + '/pulls/' + number, null, true).then(function (diff) {
          return { owner: owner, repo: repo, number: Number(number), diff: String(diff).slice(0, 200000) };
        });
      }
    };
  }

  return {
    DEFAULT_BASE: DEFAULT_BASE,
    createClient: createClient,
    tokenFromEnv: tokenFromEnv,
    isValidOwnerRepo: isValidOwnerRepo,
    redactError: redactError
  };
});
