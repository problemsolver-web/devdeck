// DevDeck preload — v2 additions: memory, checkpoints, MCP test, hotkey,
// quick overlay. Only the small, explicit API below is exposed.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('devdeck', {
  platform: process.platform,

  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized')
  },

  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
    delete: (key) => ipcRenderer.invoke('store:delete', key)
  },

  appVersion: () => ipcRenderer.invoke('app:version'),

  // PC Control — every call is checked again in main.js (allowed folders
  // only, blocked system paths refused, per-category approvals enforced).
  pc: {
    getInfo: () => ipcRenderer.invoke('pc:get-info'),
    getSettings: () => ipcRenderer.invoke('pc:get-settings'),
    setSettings: (settings) => ipcRenderer.invoke('pc:set-settings', settings),
    chooseFolder: () => ipcRenderer.invoke('pc:choose-folder'),
    listDir: (dirPath) => ipcRenderer.invoke('pc:list-dir', dirPath),
    readFile: (filePath) => ipcRenderer.invoke('pc:read-file', filePath),
    writeFile: (filePath, content) => ipcRenderer.invoke('pc:write-file', filePath, content),
    createFolder: (folderPath) => ipcRenderer.invoke('pc:create-folder', folderPath),
    deletePath: (targetPath) => ipcRenderer.invoke('pc:delete-path', targetPath),
    openPath: (targetPath) => ipcRenderer.invoke('pc:open-path', targetPath),
    openApp: (appName) => ipcRenderer.invoke('pc:open-app', appName),
    runCommand: (command) => ipcRenderer.invoke('pc:run-command', command)
  },

  // DevDeck Bridge + DevDeck Pairing Service (local, 127.0.0.1 only).
  bridge: {
    getStatus: () => ipcRenderer.invoke('bridge:get-status'),
    setSettings: (settings) => ipcRenderer.invoke('bridge:set-settings', settings),
    rotateCode: () => ipcRenderer.invoke('bridge:rotate-code'),
    revealPairingCode: () => ipcRenderer.invoke('bridge:reveal-pairing-code'),
    copyToken: () => ipcRenderer.invoke('bridge:copy-token'),
    revokeClient: (id) => ipcRenderer.invoke('bridge:revoke-client', id),
    rotateToken: () => ipcRenderer.invoke('bridge:rotate-token'),
    revokePairing: () => ipcRenderer.invoke('bridge:revoke-pairing'),
    getLog: () => ipcRenderer.invoke('bridge:get-log'),
    clearLog: () => ipcRenderer.invoke('bridge:clear-log'),
    respondApproval: (id, approved, alwaysAllow) => ipcRenderer.invoke('bridge:approval-response', { id, approved, alwaysAllow }),
    setAlwaysAllow: (value) => ipcRenderer.invoke('bridge:set-always-allow', value),
    onApprovalRequest: (cb) => ipcRenderer.on('bridge:approval-request', (_e, data) => cb(data)),
    onApprovalExpired: (cb) => ipcRenderer.on('bridge:approval-expired', (_e, data) => cb(data)),
    onActivity: (cb) => ipcRenderer.on('bridge:activity', (_e, entry) => cb(entry))
  },

  // v2: plain-text local memory (MEMORY.md / USER.md in the app data folder).
  memory: {
    get: () => ipcRenderer.invoke('memory:get'),
    set: (kind, content) => ipcRenderer.invoke('memory:set', kind, content),
    deleteLine: (kind, index) => ipcRenderer.invoke('memory:delete-line', kind, index)
  },

  // v2: checkpoints / undo — snapshots taken before each edit/delete.
  checkpoint: {
    list: () => ipcRenderer.invoke('checkpoint:list'),
    restore: (id) => ipcRenderer.invoke('checkpoint:restore', id)
  },

  // v2: MCP client config — test that a local server command starts.
  // v1.0: list-tools / call-tool speak real MCP JSON-RPC over stdio.
  // v1.8.0: server configs live in the main-process store (0600 file),
  // not in the renderer's localStorage — args can hold secrets.
  mcp: {
    getServers: () => ipcRenderer.invoke('mcp:get-servers'),
    setServers: (servers) => ipcRenderer.invoke('mcp:set-servers', servers),
    testServer: (server) => ipcRenderer.invoke('mcp:test-server', server),
    listTools: (server) => ipcRenderer.invoke('mcp:list-tools', server),
    callTool: (server, toolName, args) => ipcRenderer.invoke('mcp:call-tool', server, toolName, args)
  },

  // v1.1: tools registry + safe screen control + tray + web-fetch allowlist.
  tools: {
    list: () => ipcRenderer.invoke('tools:list'),
    execute: (toolId, args) => ipcRenderer.invoke('tools:execute', toolId, args)
  },
  screen: {
    list: (type) => ipcRenderer.invoke('screen:list', type),
    focus: (name) => ipcRenderer.invoke('screen:focus', name)
  },
  tray: {
    get: () => ipcRenderer.invoke('tray:get'),
    set: (enabled) => ipcRenderer.invoke('tray:set', enabled)
  },
  webfetch: {
    getDomains: () => ipcRenderer.invoke('webfetch:get-domains'),
    setDomains: (domains) => ipcRenderer.invoke('webfetch:set-domains', domains)
  },

  // API key in OS credential storage (safeStorage). The renderer
  // only ever sees status ({ stored, encrypted, keyMasked }); chat
  // goes through provider.chat and main attaches the key itself.
  secureKey: {
    get: () => ipcRenderer.invoke('secure-key:get'),
    set: (key) => ipcRenderer.invoke('secure-key:set', key),
    delete: () => ipcRenderer.invoke('secure-key:delete')
  },

  // v1.0: control Pause/Takeover, scheduler persistence, launch flags.
  control: {
    get: () => ipcRenderer.invoke('control:get'),
    setPaused: (paused) => ipcRenderer.invoke('control:set-paused', paused),
    sandboxLaunched: () => ipcRenderer.invoke('control:sandbox-launched'),
    onPaused: (cb) => ipcRenderer.on('control:paused', (_e, paused) => cb(paused))
  },
  scheduler: {
    get: () => ipcRenderer.invoke('scheduler:get'),
    set: (tasks) => ipcRenderer.invoke('scheduler:set', tasks),
    // v1.1: tray menu "Run scheduled routines now" sends this.
    onRunNow: (cb) => ipcRenderer.on('scheduler:run-now', () => cb())
  },
  appFlags: () => ipcRenderer.invoke('app:flags'),

  // Provider chat proxy: main validates the destination and
  // attaches the stored API key; it never enters the renderer.
  provider: {
    chat: (payload) => ipcRenderer.invoke('provider:chat', payload)
  },

  // v2: global hotkey + quick overlay window.
  hotkey: {
    get: () => ipcRenderer.invoke('hotkey:get'),
    set: (accel) => ipcRenderer.invoke('hotkey:set', accel)
  },
  quick: {
    submit: (text) => ipcRenderer.invoke('quick:submit', text),
    hide: () => ipcRenderer.invoke('quick:hide'),
    onAsk: (cb) => ipcRenderer.on('quick:ask', (_e, text) => cb(text))
  }
});
