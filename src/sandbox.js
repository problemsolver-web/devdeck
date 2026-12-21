// DevDeck sandbox modes — src/sandbox.js (v1.0).
//
// Three modes, honestly labelled. The sandbox defines WHERE DevDeck
// may act; approvals decide WHEN it must ask. Changing a mode never
// widens the allowed folders or the hard blocklist.
//
//  - "workspace" (default): act only inside allowed folders, on the
//    host. This is the shipped, tested mode.
//  - "windows-sandbox": run untrusted work inside Windows Sandbox.
//    DevDeck does NOT run commands inside Windows Sandbox itself in
//    1.0.0 — instead, scripts/windows-sandbox.ps1 launches a Sandbox
//    with a DevDeck config, and DevDeck refuses to run a command in
//    this mode until the user has launched it that way. That is a
//    deliberate, documented limit: pretending to sandbox a command
//    while actually running it on the host would be worse than
//    refusing. See docs/SECURITY.md.
//  - "host": same scope as workspace, but the user explicitly
//    acknowledges they want host execution with no extra isolation.
//    The scope is identical; the label is the warning. Host mode
//    still respects allowed folders, approvals, and the blocklist.
//
// Node only.
const path = require('path');

const MODES = {
  workspace: {
    id: 'workspace', label: 'Workspace sandbox (default)',
    description: 'Act only inside allowed folders on this PC. No extra VM. This is the tested mode.'
  },
  'windows-sandbox': {
    id: 'windows-sandbox', label: 'Windows Sandbox (optional, manual)',
    description: 'Untrusted work runs in Windows Sandbox, launched with scripts/windows-sandbox.ps1. DevDeck refuses to run commands in this mode until the Sandbox is launched that way — it will not silently run them on the host.'
  },
  host: {
    id: 'host', label: 'Host (no extra isolation)',
    description: 'Same allowed folders and approvals as Workspace, but you explicitly accept host execution with no extra isolation. Still blocked: system paths, destructive commands, sensitive apps.'
  }
};

function isValidMode(mode) { return Object.prototype.hasOwnProperty.call(MODES, mode); }
function defaultMode() { return 'workspace'; }
function describe(mode) { return isValidMode(mode) ? MODES[mode] : MODES.workspace; }

// Generate a Windows Sandbox (.wsb) config for DevDeck. The config maps
// the user's allowed folders read-only into the Sandbox and starts
// DevDeck's unpacked build there if present. Returns the .wsb XML text;
// the caller writes it to disk. No command is executed here.
function windowsSandboxConfig(options) {
  const opts = options || {};
  const folders = Array.isArray(opts.allowedFolders) ? opts.allowedFolders : [];
  const mapped = folders.map((f) => '  <MappedFolder>\n    <HostFolder>' + escapeXml(f) + '</HostFolder>\n    <ReadOnly>true</ReadOnly>\n  </MappedFolder>').join('\n');
  const logon = opts.startupCommand ? '  <LogonCommand>\n    <Command>' + escapeXml(opts.startupCommand) + '</Command>\n  </LogonCommand>\n' : '';
  return '<Configuration>\n' +
    '  <VGpu>Disable</VGpu>\n' +
    '  <Networking>Disable</Networking>\n' +
    '  <MappedFolders>\n' + (mapped ? mapped + '\n' : '') + '  </MappedFolders>\n' +
    logon +
    '</Configuration>\n';
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Where the .wsb file lives by default (next to the repo, on Windows).
function defaultWsbPath(userDataDir) {
  return path.join(userDataDir || '', 'DevDeck-Sandbox.wsb');
}

module.exports = { MODES, isValidMode, defaultMode, describe, windowsSandboxConfig, escapeXml, defaultWsbPath };
