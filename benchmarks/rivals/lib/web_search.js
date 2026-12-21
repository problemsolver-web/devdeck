// DevDeck rivals harness — live web search for BFCL web_search tasks.
//
// BFCL's WebSearchAPI functions (search_engine_query, fetch_url_content)
// need a real search backend. This module provides one, best-effort,
// as a FALLBACK CHAIN (1.4.0):
//
//   1. DuckDuckGo Lite (https://lite.duckduckgo.com/lite/?q=…)
//   2. DuckDuckGo HTML (https://html.duckduckgo.com/html/?q=…)
//   3. Wikipedia search API (https://en.wikipedia.org/w/api.php?…
//      action=query&list=search) — encyclopaedic results only, but
//      real titles/URLs/snippets, and it works through networks
//      that block the DuckDuckGo front ends.
//
// The chain exists because no single backend is reliable through
// this VM's egress proxy: the proxy intermittently answers
// DuckDuckGo with an "anomaly" page, and — found 2026-11-29 while
// investigating the 0/2 web_search score — the live Lite page uses
// SINGLE-QUOTED attributes (class='result-link'), which the old
// parser (double quotes only) silently matched zero times, so a
// page WITH results was reported as "no parseable results". Both
// parsers now accept either quote style, and DDG redirect links
// (//duckduckgo.com/l/?uddg=<urlencoded target>) are decoded to
// the real target URL.
//
// Both search() and fetchUrl() are honest about failure: if every
// backend fails, the caller gets { ok: false, error, attempts } and
// the agent loop feeds the model a note saying so — the call is
// still recorded for scoring. Nothing is invented: an empty result
// set is reported as empty, never filled in from the model's
// parametric knowledge.
//
// fetchFn is injectable for tests (pass a stub). Default is global
// fetch with a 20s timeout.
'use strict';

// 2026-11-29 root cause for the 0/2 web_search score: DuckDuckGo
// answers its Lite/HTML front ends with HTTP 202 "anomaly" unless
// the request carries BROWSER-LIKE headers. A bare User-Agent
// (the old code sent only 'Mozilla/5.0 ... DevDeck-benchmark/1.4.0')
// got the anomaly page on 6/6 Node fetches, so the chain always
// fell through to the Wikipedia API — whose keyword search cannot
// answer a two-hop current-affairs question. Adding a full Firefox
// User-Agent plus Accept and Accept-Language headers: 4/4 Node
// fetches returned real results (10-11 links each). The headers
// are sent on every fetch in this module (search + fetchUrl).
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.5'
};

function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');
}

// DuckDuckGo result links are redirect links:
//   //duckduckgo.com/l/?uddg=<urlencoded target>&rut=…
// Decode the uddg parameter to the real target URL; pass anything
// else through unchanged.
function decodeDdgLink(href) {
  const h = decodeEntities(href || '');
  const m = h.match(/[?&]uddg=([^&]+)/);
  if (m) {
    try { return decodeURIComponent(m[1]); } catch (e) { return h; }
  }
  return h;
}

// Parse DuckDuckGo Lite result links. The live page uses
// single-quoted attributes (class='result-link'), and the href may
// come before or after the class — both orders are accepted:
//   <a ... class='result-link' href='URL'>title</a>
//   <a ... href='URL' class='result-link'>title</a>
//   … <td class='result-snippet'>snippet</td>
function parseLiteResults(html) {
  const out = [];
  const re = /<a\b[^>]*?(?:class=["']result-link["'][^>]*?href=["']([^"']+)["']|href=["']([^"']+)["'][^>]*?class=["']result-link["'])[^>]*>([\s\S]*?)<\/a>[\s\S]*?<td[^>]*class=["']result-snippet["'][^>]*>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    out.push({
      title: stripTags(decodeEntities(m[3])),
      url: decodeDdgLink(m[1] || m[2]),
      snippet: stripTags(decodeEntities(m[4]))
    });
  }
  return out;
}

// Parse DuckDuckGo HTML results: a result__a anchor (title + link)
// followed by a result__snippet anchor (snippet text + same link).
// Attribute order varies, so both orders are accepted.
function parseHtmlResults(html) {
  const out = [];
  const re = /<a\b[^>]*?(?:class=["']result__a["'][^>]*?href=["']([^"']+)["']|href=["']([^"']+)["'][^>]*?class=["']result__a["'])[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a\b[^>]*?class=["']result__snippet["'][^>]*?href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    out.push({
      title: stripTags(decodeEntities(m[3])),
      url: decodeDdgLink(m[1] || m[2]),
      snippet: stripTags(decodeEntities(m[5]))
    });
  }
  return out;
}

// Parse a Wikipedia search API response (JSON) into the same
// { title, url, snippet } shape.
function parseWikipediaResults(json) {
  const out = [];
  const list = (json && json.query && json.query.search) || [];
  for (const r of list) {
    out.push({
      title: r.title,
      url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(r.title).replace(/ /g, '_')),
      snippet: stripTags(r.snippet || '')
    });
  }
  return out;
}

async function fetchText(url, fetchFn, timeoutMs) {
  const fetchImpl = fetchFn || fetch;
  const res = await fetchImpl(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(timeoutMs || 20000)
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

// One backend attempt: { backend, results } on success, or
// { backend, error } on failure. Exported for tests.
async function tryBackend(backend, keywords, max, fetchFn) {
  try {
    if (backend === 'ddg-lite') {
      const html = await fetchText('https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(String(keywords || '')), fetchFn);
      const results = parseLiteResults(html).slice(0, max);
      if (!results.length) return { backend, error: 'no parseable results' };
      return { backend, results };
    }
    if (backend === 'ddg-html') {
      const html = await fetchText('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(String(keywords || '')), fetchFn);
      const results = parseHtmlResults(html).slice(0, max);
      if (!results.length) return { backend, error: 'no parseable results' };
      return { backend, results };
    }
    if (backend === 'wikipedia') {
      const text = await fetchText('https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + encodeURIComponent(String(keywords || '')) + '&format=json&srlimit=' + max, fetchFn);
      let json;
      try { json = JSON.parse(text); } catch (e) { return { backend, error: 'invalid JSON from Wikipedia API' }; }
      const results = parseWikipediaResults(json).slice(0, max);
      if (!results.length) return { backend, error: 'no parseable results' };
      return { backend, results };
    }
    return { backend, error: 'unknown backend ' + backend };
  } catch (err) {
    return { backend, error: (err && err.message ? err.message : String(err)) };
  }
}

const BACKENDS = ['ddg-lite', 'ddg-html', 'wikipedia'];

// The DuckDuckGo front ends are intermittent behind this VM's
// proxy: 2026-11-29, five consecutive lite fetches returned real
// results twice and the "anomaly" page three times. A "no
// parseable results" answer is therefore retried (up to 3 attempts
// per DDG backend) before the chain moves on — a real page often
// appears on the second or third try. Network/HTTP errors are not
// retried: retrying a refused connection only burns time.
async function tryBackendWithRetries(backend, keywords, max, fetchFn, retryDelayMs) {
  const tries = backend === 'wikipedia' ? 1 : 3;
  let last = null;
  let used = 0;
  for (let i = 0; i < tries; i++) {
    last = await tryBackend(backend, keywords, max, fetchFn);
    used = i + 1;
    if (last.results) return Object.assign({}, last, { tries: used });
    if (last.error !== 'no parseable results') break;
    if (i + 1 < tries) await new Promise((r) => setTimeout(r, retryDelayMs == null ? 1000 : retryDelayMs));
  }
  return Object.assign({}, last, { tries: used });
}

// Search with a fallback chain. Returns { ok: true, results,
// backend } from the first backend that returns parseable results,
// or { ok: false, error, attempts: [{ backend, error, tries }] }
// when every backend fails. Never invents results.
async function search(keywords, maxResults, fetchFn, opts) {
  const max = Math.max(1, Math.min(20, Number(maxResults) || 10));
  const retryDelayMs = opts && opts.retryDelayMs;
  const attempts = [];
  for (const backend of BACKENDS) {
    const out = await tryBackendWithRetries(backend, keywords, max, fetchFn, retryDelayMs);
    if (out.results) return { ok: true, results: out.results, backend: out.backend };
    attempts.push({ backend: out.backend, error: out.error, tries: out.tries || 1 });
  }
  return { ok: false, error: 'all search backends failed: ' + attempts.map((a) => a.backend + ' (' + a.error + ')').join('; '), attempts };
}

async function fetchUrl(url, fetchFn) {
  const fetchImpl = fetchFn || fetch;
  let res;
  try {
    res = await fetchImpl(String(url), { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  } catch (err) {
    return { ok: false, error: 'fetch failed: ' + (err && err.message ? err.message : err) };
  }
  if (!res.ok) return { ok: false, error: 'fetch answered HTTP ' + res.status };
  const text = await res.text();
  const plain = stripTags(text).slice(0, 20000);
  if (!plain) return { ok: false, error: 'fetched page had no readable text' };
  return { ok: true, text: plain, url: String(url) };
}

module.exports = { search, fetchUrl, parseLiteResults, parseHtmlResults, parseWikipediaResults, decodeDdgLink, tryBackend, BACKENDS, stripTags };
