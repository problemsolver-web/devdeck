// DevDeck rivals harness — dynamic-credential surrogate fetcher
// (benchmarks/rivals/lib/surrogate.js).
//
// The Google AI Studio key lives in Muse's secure storage and is NEVER
// readable — not by this file, not by the harness, not by DevDeck.
// What authd hands out is a SURROGATE (hsurr:...): Sentinel swaps it
// for the real credential on approved egress to a registered host
// (generativelanguage.googleapis.com), and only when it arrives in
// the registered placement (x-goog-api-key header).
//
// This module talks to authd over its Unix socket, keeps the surrogate
// in memory only, and never logs it, never writes it to a file, env
// var, or results file. If authd is unreachable, this throws — the
// runner then exits BLOCKED, never with a fake score.
'use strict';

const net = require('net');

function socketPath() {
  return process.env.JARVIS_AUTHD_SOCK || '/run/hatch/auth/authd.sock';
}

// Returns the surrogate string for one credential entry, e.g.
// fetchSurrogate('custom.google-ai-studio', 'access_token').
// The returned value is a surrogate, not a key — treat it as
// sensitive anyway: keep it in memory, never print it.
function fetchSurrogate(credentialName, entryName) {
  const name = credentialName || 'custom.google-ai-studio';
  const entry = entryName || 'access_token';
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ name });
    const head = 'POST /v1/credentials/surrogate HTTP/1.1\r\n' +
      'Host: authd.local\r\n' +
      'Content-Type: application/json\r\n' +
      'Content-Length: ' + Buffer.byteLength(body) + '\r\n' +
      'Connection: close\r\n\r\n';
    const conn = net.createConnection(socketPath());
    let raw = '';
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      try { conn.destroy(); } catch (_) { /* ignore */ }
      reject(err);
    };
    conn.setTimeout(5000);
    conn.on('connect', () => conn.write(head + body));
    conn.on('data', (c) => { raw += c.toString('utf8'); });
    conn.on('end', () => {
      if (done) return;
      done = true;
      try {
        const text = raw.split('\r\n\r\n').slice(1).join('\r\n\r\n');
        const payload = JSON.parse(text);
        const found = (payload.credentials || []).find((e) => e.name === entry);
        const surrogate = found && typeof found.surrogate === 'string' ? found.surrogate.trim() : '';
        if (!surrogate || surrogate.indexOf('hsurr:') !== 0) {
          reject(new Error('authd returned no surrogate for ' + name + ':' + entry));
          return;
        }
        resolve(surrogate);
      } catch (e) {
        reject(new Error('authd surrogate response was not usable (' + (e && e.message ? e.message : e) + ')'));
      }
    });
    conn.on('error', (e) => fail(new Error('could not reach authd (' + (e && e.message ? e.message : e) + ')')));
    conn.on('timeout', () => fail(new Error('authd timed out')));
  });
}

module.exports = { fetchSurrogate };
