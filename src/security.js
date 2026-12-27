// DevDeck main-process security helpers — pure Node, unit-tested.
//
// Trust boundary: the renderer is treated as untrusted (it renders
// model output and file content). Every IPC handler in main.js goes
// through isTrustedIpcSender; every bridge request goes through
// isLocalBridgeRequest; settings changes that widen access are
// detected here so main.js can demand a native confirmation dialog
// the renderer cannot fake or click itself.
'use strict';

// event: Electron IpcMainEvent (or a plain-object stand-in in tests).
// trusted: [{ webContentsId, url }] — one entry per app window.
// A call is trusted only from that window's MAIN frame showing the
// exact app file URL. Subframes, navigated-away pages, other
// windows and missing frames are all refused.
function isTrustedIpcSender(event, trusted) {
  if (!event || !event.sender || !Array.isArray(trusted)) return false;
  const frame = event.senderFrame;
  if (!frame || typeof frame.url !== 'string') return false;
  // Main frame only: Electron's WebFrameMain.parent is null for the
  // top frame. If sender.mainFrame is available it must match too.
  if (frame.parent != null) return false;
  if (event.sender.mainFrame && frame !== event.sender.mainFrame) return false;
  return trusted.some((t) => t && t.webContentsId === event.sender.id && t.url === frame.url);
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
function hostHeaderOk(host, port) {
  const h = String(host || '').trim().toLowerCase();
  if (!h) return false;
  // Split host:port, tolerating bracketed IPv6.
  let name = h;
  let p = '';
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end < 0) return false;
    name = h.slice(0, end + 1);
    if (h.length > end + 1) {
      if (h[end + 1] !== ':') return false;
      p = h.slice(end + 2);
    }
  } else if (h.includes(':')) {
    const i = h.lastIndexOf(':');
    name = h.slice(0, i);
    p = h.slice(i + 1);
  }
  if (!LOCAL_HOSTS.has(name)) return false;
  if (p && port && p !== String(port)) return false;
  return true;
}

// Bridge request gate (DNS-rebinding + cross-origin defence). The
// bridge binds 127.0.0.1 only, but a hostile web page can still POST
// to it (simple requests need no CORS preflight) and a rebinding
// domain can resolve to 127.0.0.1. Reject: non-local Host, any
// Origin that is not a local http origin, and browser requests the
// browser itself labels cross-site.
function isLocalBridgeRequest(headers, port) {
  const h = headers || {};
  if (!hostHeaderOk(h.host, port)) return false;
  const origin = h.origin;
  if (origin != null && origin !== '') {
    let u;
    try { u = new URL(String(origin)); } catch { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (!LOCAL_HOSTS.has(u.hostname.toLowerCase())) return false;
  }
  if (String(h['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return false;
  return true;
}

const APPROVAL_RANK = { deny: 0, ask: 1, allow: 2 };
function addedItems(before, after) {
  const prev = new Set((Array.isArray(before) ? before : []).map((x) => String(x).toLowerCase()));
  return (Array.isArray(after) ? after : []).filter((x) => !prev.has(String(x).toLowerCase()));
}

// Human-readable list of ways `next` PC settings widen access over
// `current`. Empty array = no widening (safe to apply silently).
function pcSettingsWidening(current, next) {
  const cur = current || {};
  const nxt = next || {};
  const out = [];
  if (cur.allowShell === false && nxt.allowShell === true) out.push('Turn shell commands ON');
  const curA = cur.approvals || {};
  const nxtA = nxt.approvals || {};
  for (const cat of Object.keys(nxtA)) {
    const from = APPROVAL_RANK[curA[cat]] != null ? APPROVAL_RANK[curA[cat]] : 1;
    const to = APPROVAL_RANK[nxtA[cat]];
    if (to != null && to > from) out.push('Approval "' + cat + '": ' + (curA[cat] || 'ask') + ' -> ' + nxtA[cat]);
  }
  for (const f of addedItems(cur.allowedFolders, nxt.allowedFolders)) out.push('Add allowed folder: ' + f);
  for (const a of addedItems(cur.allowedApps, nxt.allowedApps)) out.push('Allow app: ' + a);
  if (cur.sandboxMode === 'windows-sandbox' && nxt.sandboxMode && nxt.sandboxMode !== 'windows-sandbox') {
    out.push('Sandbox mode: windows-sandbox -> ' + nxt.sandboxMode + ' (commands run on this PC)');
  }
  return out;
}

function bridgeSettingsWidening(current, next) {
  const cur = current || {};
  const nxt = next || {};
  const out = [];
  if (!cur.allowRemoteCommands && nxt.allowRemoteCommands) out.push('Allow remote commands from paired clients');
  if (!cur.autoApprovePaired && nxt.autoApprovePaired) out.push('Auto-approve PC actions from paired clients (no prompt)');
  return out;
}

// Provider base-URL validation for the main-process chat proxy. The
// API key is attached in main, so the destination is security
// critical: https everywhere except loopback http (local
// OpenAI-compatible servers / Ollama). Ollama is loopback-only.
// Embedded credentials and non-http(s) schemes are refused.
function validateProviderBaseUrl(providerId, baseUrl) {
  let u;
  try { u = new URL(String(baseUrl || '')); } catch { return { ok: false, error: 'Invalid provider base URL.' }; }
  if (u.username || u.password) return { ok: false, error: 'Provider base URL must not contain credentials.' };
  const local = LOCAL_HOSTS.has(u.hostname.toLowerCase());
  if (providerId === 'ollama') {
    if (!local) return { ok: false, error: 'Ollama base URL must be on this PC (127.0.0.1 / localhost).' };
  } else if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
    return { ok: false, error: 'Provider base URL must use https (http is allowed only for a local server on this PC), so your API key is never sent in clear text.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Provider base URL must be http(s).' };
  return { ok: true, url: u.toString().replace(/\/+$/, ''), origin: u.origin, local };
}

const DEFAULT_PROVIDER_ORIGINS = new Set([
  'https://api.openai.com',
  'https://generativelanguage.googleapis.com'
]);

module.exports = {
  isTrustedIpcSender,
  isLocalBridgeRequest,
  hostHeaderOk,
  pcSettingsWidening,
  bridgeSettingsWidening,
  addedItems,
  validateProviderBaseUrl,
  DEFAULT_PROVIDER_ORIGINS,
  LOCAL_HOSTS
};
