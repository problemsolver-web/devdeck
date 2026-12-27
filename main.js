const { app, BrowserWindow, ipcMain, Menu, shell, dialog, globalShortcut, Tray, nativeImage, desktopCapturer, session, clipboard, safeStorage } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { exec, execFile, spawn } = require('child_process');
const pairing = require('./pairing');
const policy = require('./src/pc-policy');
const redact = require('./src/redact');
const injectionScan = require('./src/injection-scan');
const mcpClient = require('./src/mcp-client');
const sandboxMod = require('./src/sandbox');
const checkpoints = require('./src/checkpoints');
const toolsMod = require('./src/tools');
const screenMod = require('./src/screen');
const githubMod = require('./src/github');
const dataTools = require('./src/data-tools');
const prReview = require('./src/pr-review');
const devWorkflows = require('./src/dev-workflows');
const apiRequest = require('./src/api-request');
const pcTask = require('./src/pc-task');
const security = require('./src/security');

// DevDeck main process.
//
// What DevDeck is: a standalone local AI desktop app for Windows. The
// in-app DevDeck Assistant runs inside this app, uses the OpenAI-compatible
// API key the user sets (or demo mode), and does PC tasks when the user
// asks it to in plain text. DevDeck is NOT a remote bridge to another
// chat agent and never contacts Muse servers.
//
// What the Bridge is: a localhost-only HTTP + WebSocket server
// (http://127.0.0.1:49200) started by this app on launch. It is the single
// path for ALL PC control: the built-in assistant is one client of it, and
// a paired external client can be another — but only with the pairing
// token, only from localhost, and only when the user turns remote commands
// on. Pairing is DevDeck's own local service (pairing.js), not Muse's
// proprietary service, which DevDeck does not include.

// Simple JSON store for window bounds + app prefs, kept in the user-data folder.
const storePath = path.join(app.getPath('userData'), 'devdeck-store.json');

function readStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    // A corrupt/hand-edited store (null, array, string) must not
    // crash every caller that does store.pcSettings etc.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    // Pairing master token at rest: stored safeStorage-encrypted
    // ('enc:' prefix, same scheme as the API key). Decrypt for
    // in-memory use; if decryption is unavailable the ciphertext is
    // left in place and token checks simply fail closed.
    const tok = parsed.pairing && parsed.pairing.token;
    if (typeof tok === 'string' && tok.startsWith('enc:') && secureKeyAvailable()) {
      try { parsed.pairing.token = safeStorage.decryptString(Buffer.from(tok.slice(4), 'base64')); } catch { /* fail closed */ }
    }
    return parsed;
  } catch {
    return {};
  }
}

function writeStore(data) {
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    // v1.8.0: the store holds the bridge token and (when OS
    // encryption is unavailable) the API key in plaintext, so it
    // must not be world-readable. Write with 0600 and chmod
    // existing files too (the mode option only applies on create).
    // Atomic: write a temp file and rename, so a crash mid-write
    // cannot corrupt the store (which holds the bridge token).
    // Encrypt the pairing master token before it touches disk when
    // OS encryption is available (per-client tokens are already
    // stored only as hashes). Plaintext fallback keeps the 0600
    // file mode below and is reported in bridge status.
    let toWrite = data;
    const tok = data && data.pairing && data.pairing.token;
    if (typeof tok === 'string' && tok && !tok.startsWith('enc:') && secureKeyAvailable()) {
      toWrite = JSON.parse(JSON.stringify(data));
      toWrite.pairing.token = 'enc:' + safeStorage.encryptString(tok).toString('base64');
    }
    const tmpPath = storePath + '.tmp-' + process.pid;
    fs.writeFileSync(tmpPath, JSON.stringify(toWrite, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, storePath);
    try { fs.chmodSync(storePath, 0o600); } catch {}
    return true;
  } catch (err) {
    console.error('DevDeck: failed to write store', err);
    return false;
  }
}

// The app version, from package.json via Electron (not a literal —
// version literals used to be hardcoded in five places and drifted; v1.8.0 fix).
const APP_VERSION = (() => {
  try { return app.getVersion(); } catch { try { return require('./package.json').version; } catch { return ''; } }
})();

let mainWindow = null;
let quickWindow = null;

// ---------------------------------------------------------------------------
// IPC trust boundary. The renderer renders model output and file
// content, so it is treated as untrusted: EVERY ipcMain handler is
// registered through handleIpc/onIpc, which refuse any call that
// does not come from the main window's main frame showing the exact
// app file URL (the quick overlay may only use its two channels).
// A navigated-away page, a subframe, or another window gets nothing.
// ---------------------------------------------------------------------------
const MAIN_PAGE_URL = pathToFileURL(path.join(__dirname, 'src', 'index.html')).href;
const QUICK_PAGE_URL = pathToFileURL(path.join(__dirname, 'src', 'quick.html')).href;
const QUICK_CHANNELS = new Set(['quick:submit', 'quick:hide']);
function trustedSendersFor(channel) {
  const out = [];
  if (mainWindow && !mainWindow.isDestroyed()) out.push({ webContentsId: mainWindow.webContents.id, url: MAIN_PAGE_URL });
  if (QUICK_CHANNELS.has(channel) && quickWindow && !quickWindow.isDestroyed()) {
    out.push({ webContentsId: quickWindow.webContents.id, url: QUICK_PAGE_URL });
  }
  return out;
}
function handleIpc(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!security.isTrustedIpcSender(event, trustedSendersFor(channel))) {
      console.warn('DevDeck: refused IPC from untrusted sender on', channel);
      return { ok: false, error: 'Refused: untrusted IPC sender.' };
    }
    return handler(event, ...args);
  });
}
function onIpc(channel, handler) {
  ipcMain.on(channel, (event, ...args) => {
    if (!security.isTrustedIpcSender(event, trustedSendersFor(channel))) return;
    handler(event, ...args);
  });
}
// Native confirmation for security-widening changes. A dialog drawn
// by the OS/main process cannot be clicked or spoofed by renderer
// content, unlike an in-page prompt. Default button is Cancel.
async function confirmNative(title, detail) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning', title: 'DevDeck security', message: title, detail,
      buttons: ['Cancel', 'Allow'], defaultId: 0, cancelId: 0, noLink: true
    });
    return response === 1;
  } catch { return false; }
}
// Navigation lock for both windows: the app page may not navigate
// anywhere, open windows, or attach webviews. http/https/mailto
// links open in the system browser; every other scheme is dropped.
function lockWindow(win, pageUrl) {
  const wc = win.webContents;
  const guard = (event, url) => { if (url !== pageUrl) event.preventDefault(); };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.setWindowOpenHandler(({ url }) => {
    try {
      if (['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url);
    } catch { /* unparseable URL: do not open */ }
    return { action: 'deny' };
  });
}
// v1.0: one-click Pause/Takeover for app control. When paused, no
// open-app or run-command action executes, in any client.
let controlPaused = false;
// v1.0: Windows Sandbox mode refuses host commands until the user has
// launched the Sandbox with scripts/windows-sandbox.ps1 (see
// sandboxLaunched, set via IPC after the script runs).
let sandboxLaunched = false;

// v1.1: always-on, local path. --daemon starts DevDeck hidden in the
// tray (no window until you click the tray icon); "Run in background"
// (Settings) minimises to the tray instead of quitting. There is no
// cloud always-on in DevDeck: true always-on needs a server/VPS, which
// DevDeck does not run. See README "Always-on".
const DAEMON = process.argv.includes('--daemon');
let tray = null;
let quitting = false;
function trayMinimizeEnabled() {
  const store = readStore();
  return store.trayMinimize === true || DAEMON;
}
function createTray() {
  if (tray || !mainWindow) return;
  try {
    let icon = nativeImage.createEmpty();
    const iconPath = path.join(__dirname, 'assets', 'icon.png');
    if (fs.existsSync(iconPath)) icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon);
    tray.setToolTip('DevDeck — running in the background');
    tray.on('click', () => { if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); } });
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show DevDeck', click: () => { if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); } } },
      { label: 'Run scheduled routines now', click: () => { if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.webContents.send('scheduler:run-now'); } } },
      { type: 'separator' },
      { label: 'Quit DevDeck', click: () => { quitting = true; app.quit(); } }
    ]));
  } catch (err) { console.warn('DevDeck: tray unavailable', err.message); }
}

// ---------------------------------------------------------------------------
// DevDeck v2 — helpers: plain-text memory, checkpoints, approvals.
// ---------------------------------------------------------------------------
function memoryDir() {
  const dir = path.join(app.getPath('userData'), 'devdeck-memory');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function memoryFile(kind) {
  return path.join(memoryDir(), kind === 'user' ? 'USER.md' : 'MEMORY.md');
}
function readMemory(kind) {
  const file = memoryFile(kind);
  try { return fs.readFileSync(file, 'utf8'); } catch {
    const def = kind === 'user'
      ? '# USER.md — about you (DevDeck memory)\n\n- Name: \n- Notes: \n'
      : '# MEMORY.md — things DevDeck should remember\n\n- DevDeck runs on this PC.\n';
    try { fs.writeFileSync(file, def, 'utf8'); } catch {}
    return def;
  }
}
// v1.0: checkpoints live in src/checkpoints.js (unit-tested). The
// user-data folder is the checkpoint root.
function checkpointDir() { return checkpoints.checkpointDir(app.getPath('userData')); }
function snapshotCheckpoint(filePath, action) { return checkpoints.snapshot(app.getPath('userData'), filePath, action); }
function listCheckpoints() { return checkpoints.list(app.getPath('userData')); }
// v1.1: shared by the IPC handler and the checkpoint-restore tool, so
// both restore the same way (and both go through checkAllowed).
function restoreCheckpointById(id) {
  const cp = checkpoints.read(app.getPath('userData'), id);
  if (!cp) return fail('Checkpoint not found: ' + id);
  const check = checkAllowed(path.resolve(cp.path));
  if (!check.ok) return check;
  if (cp.exists && cp.isFile && cp.contentBase64 != null) {
    // Snapshot what is there now, so the restore itself is undoable.
    const undoId = snapshotCheckpoint(cp.path, 'checkpoint-restore');
    fs.mkdirSync(path.dirname(cp.path), { recursive: true });
    fs.writeFileSync(cp.path, Buffer.from(cp.contentBase64, 'base64'));
    logBridgeActivity({ source: 'assistant', action: 'checkpoint-restore', detail: cp.path, result: 'ok', note: 'Restored from ' + cp.id });
    return ok({ path: cp.path, restored: true, checkpointId: undoId });
  }
  if (!cp.exists) {
    // The file did not exist before; remove the created FILE. Never
    // recursive-delete whatever folder may now sit at that path.
    try {
      const st = fs.statSync(cp.path);
      if (st.isDirectory()) return fail('A folder now exists at ' + cp.path + ' — DevDeck will not delete a folder to undo a file creation. Remove it yourself if you meant to.');
      fs.rmSync(cp.path, { force: true });
    } catch { /* already gone: that is the restored state */ }
    return ok({ path: cp.path, restored: true, note: 'File did not exist before; the created file was removed.' });
  }
  return fail('This checkpoint is a folder or a file over 200 KB — DevDeck cannot restore it automatically. The path is recorded in the Activity Log.');
}
// Default-deny per-category approvals (v2, report §7 #2). Stored in
// store.pcSettings.approvals. 'ask' is enforced in the renderer (approval
// dialog); 'deny' is enforced here in main and cannot be bypassed by a
// bridge client. Defaults: read allow, edit ask, run ask, network deny,
// app-control ask. Nothing is Full-access by default.
function validApproval(value, fallback) {
  return value === 'allow' || value === 'ask' || value === 'deny' ? value : fallback;
}
function getApprovals() {
  const store = readStore();
  const saved = (store.pcSettings && store.pcSettings.approvals) || {};
  // An unrecognised stored value must fall back to the safe
  // default, never silently behave like 'allow'.
  return {
    read: validApproval(saved.read, 'allow'),
    edit: validApproval(saved.edit, 'ask'),
    run: validApproval(saved.run, 'ask'),
    network: validApproval(saved.network, 'deny'),
    appControl: validApproval(saved.appControl, 'ask')
  };
}
function categoryForAction(name) { return policy.categoryForAction(name); }
function isNetworkCommand(cmd) { return policy.isNetworkCommand(cmd); }


function createWindow() {
  const store = readStore();
  const bounds = (store.windowBounds && typeof store.windowBounds === 'object') ? store.windowBounds : {};
  const num = (v, d) => (Number.isFinite(v) ? v : d);

  mainWindow = new BrowserWindow({
    width: Math.max(900, num(bounds.width, 1200)),
    height: Math.max(600, num(bounds.height, 800)),
    x: Number.isFinite(bounds.x) ? bounds.x : undefined,
    y: Number.isFinite(bounds.y) ? bounds.y : undefined,
    minWidth: 900,
    minHeight: 600,
    title: 'DevDeck',
    backgroundColor: '#050A14',
    autoHideMenuBar: true,
    frame: false,
    // v1.1: --run-scheduled and --daemon start hidden; the window is
    // only shown when the user opens it (tray click / hotkey).
    show: !(RUN_SCHEDULED || DAEMON),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      navigateOnDragDrop: false
    }
  });
  lockWindow(mainWindow, MAIN_PAGE_URL);
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
  if (trayMinimizeEnabled()) createTray();

  mainWindow.on('close', (e) => {
    // v1.1: "Run in background" — closing the window hides DevDeck to
    // the tray instead of quitting. Quit from the tray menu (or Cmd-Q
    // style app.quit) to exit for real.
    if (trayMinimizeEnabled() && !quitting && !RUN_SCHEDULED) {
      e.preventDefault();
      mainWindow.hide();
      return;
    }
    try {
      const b = mainWindow.getBounds();
      const isMax = mainWindow.isMaximized();
      const current = readStore();
      writeStore({ ...current, windowBounds: { ...b, maximized: isMax } });
    } catch { /* ignore save errors on close */ }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function createQuickWindow() {
  if (quickWindow && !quickWindow.isDestroyed()) return quickWindow;
  quickWindow = new BrowserWindow({
    width: 560, height: 200, frame: false, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, show: false, backgroundColor: '#050A14',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, navigateOnDragDrop: false }
  });
  lockWindow(quickWindow, QUICK_PAGE_URL);
  quickWindow.loadFile(path.join(__dirname, 'src', 'quick.html'));
  quickWindow.on('blur', () => { if (quickWindow && !quickWindow.isDestroyed()) quickWindow.hide(); });
  quickWindow.on('closed', () => { quickWindow = null; });
  return quickWindow;
}
function registerHotkey(accelOverride) {
  try { globalShortcut.unregisterAll(); } catch {}
  const store = readStore();
  const accel = accelOverride || store.hotkey || 'CommandOrControl+Alt+Space';
  try {
    const okReg = globalShortcut.register(accel, () => {
      const q = createQuickWindow();
      if (q.isVisible()) q.hide(); else { q.show(); q.focus(); }
    });
    if (!okReg) console.warn('DevDeck: could not register hotkey', accel);
    return !!okReg;
  } catch (err) { console.warn('DevDeck: hotkey registration failed', err.message); return false; }
}
handleIpc('hotkey:get', () => ({ hotkey: (readStore().hotkey || 'CommandOrControl+Alt+Space') }));
handleIpc('hotkey:set', (_event, accel) => {
  const next = String(accel || 'CommandOrControl+Alt+Space');
  if (!registerHotkey(next)) {
    registerHotkey(); // restore the previous working hotkey
    return fail('Could not register hotkey "' + next + '" — it may be invalid or already used by another app. The previous hotkey is unchanged.');
  }
  const store = readStore();
  store.hotkey = next;
  if (!writeStore(store)) return fail('Hotkey registered but could not be saved to the DevDeck store.');
  return ok({ hotkey: store.hotkey });
});
handleIpc('quick:submit', (_event, text) => {
  if (quickWindow && !quickWindow.isDestroyed()) quickWindow.hide();
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
    mainWindow.webContents.send('quick:ask', String(text || ''));
  }
  return ok({});
});
handleIpc('quick:hide', () => { if (quickWindow && !quickWindow.isDestroyed()) quickWindow.hide(); return ok({}); });

// v1.0: --run-scheduled (from scripts/install-scheduled-task.ps1).
// The app opens, the renderer runs due routines, logs them, and the
// window closes. Nothing runs without the same approvals as normal.
// v1.1: the window starts hidden in this mode, and main quits the app
// after 90s even if the renderer never closes the window (safety net
// so a headless scheduled run cannot linger forever).
const RUN_SCHEDULED = process.argv.includes('--run-scheduled');
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // Deny every web permission (camera, mic, geolocation,
  // notifications, ...) by default: DevDeck needs none of them.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // First run: create DevDeck's own device ID, pairing code and token.
  const store = readStore();
  pairing.ensurePairing(store);
  writeStore(store);
  createWindow();
  startBridge();
  registerHotkey();
  if (RUN_SCHEDULED) {
    setTimeout(() => { quitting = true; app.quit(); }, 90000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('before-quit', () => { quitting = true; });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// --- Window controls (custom title bar) ---
onIpc('window:minimize', () => mainWindow && mainWindow.minimize());
onIpc('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
onIpc('window:close', () => mainWindow && mainWindow.close());
handleIpc('window:is-maximized', () => !!(mainWindow && mainWindow.isMaximized()));

// --- Tiny persistent store, exposed safely via preload ---
handleIpc('store:get', (_event, key) => {
  // Same allowlist as store:set. The generic store must never hand
  // the renderer the pairing token or the stored API key.
  if (!STORE_SET_ALLOWLIST.has(String(key))) return null;
  return readStore()[key];
});
// v1.0: store:set is allowlisted. The renderer must not be able to
// overwrite pairing, bridge, or PC settings through the generic store
// — those go through their dedicated, validated IPC handlers. A
// compromised renderer (e.g. via malicious provider content) could
// otherwise rotate the pairing token or widen allowed folders.
const STORE_SET_ALLOWLIST = new Set(['windowBounds', 'hotkey']);
handleIpc('store:set', (_event, key, value) => {
  if (!STORE_SET_ALLOWLIST.has(String(key))) return fail('Refused: "' + key + '" cannot be written through the generic store. Use its dedicated Settings handler.');
  const store = readStore();
  store[key] = value;
  return writeStore(store);
});
handleIpc('store:delete', (_event, key) => {
  // Allowlist, same as store:set/get: only windowBounds/hotkey may
  // be touched through the generic store. Everything else (pairing,
  // secureKey, pcSettings, bridgeSettings, mcpServers,
  // scheduledTasks, webFetchDomains, …) has a dedicated handler.
  if (!STORE_SET_ALLOWLIST.has(String(key))) return fail('Refused: "' + key + '" cannot be deleted through the generic store. Use its dedicated Settings handler.');
  const store = readStore();
  delete store[key];
  return writeStore(store) ? ok({}) : fail('Could not write the DevDeck store.');
});
handleIpc('app:version', () => app.getVersion());
handleIpc('app:flags', () => ok({ runScheduled: RUN_SCHEDULED, daemon: DAEMON, trayMinimize: trayMinimizeEnabled() }));

// --- v1.1: tray + web-fetch domain allowlist ---
handleIpc('tray:get', () => ok({ trayMinimize: trayMinimizeEnabled(), daemon: DAEMON }));
handleIpc('tray:set', (_event, enabled) => {
  const store = readStore();
  store.trayMinimize = enabled === true;
  if (!writeStore(store)) return fail('Could not save the tray setting.');
  if (store.trayMinimize) createTray();
  return ok({ trayMinimize: store.trayMinimize });
});
function getWebFetchDomains() {
  const store = readStore();
  return Array.isArray(store.webFetchDomains) ? store.webFetchDomains.map(String).filter(Boolean) : [];
}
handleIpc('webfetch:get-domains', () => ok({ domains: getWebFetchDomains() }));
handleIpc('webfetch:set-domains', async (_event, domains) => {
  const store = readStore();
  const nextDomains = Array.isArray(domains) ? domains.map((d) => String(d).toLowerCase().trim().replace(/\.$/, '')).filter(Boolean).slice(0, 50) : [];
  const added = security.addedItems(getWebFetchDomains(), nextDomains);
  if (added.length && !(await confirmNative('Allow web fetch from new domains?', 'DevDeck will be able to fetch from: ' + added.join(', ')))) {
    return fail('Cancelled in the native confirmation dialog. Web-fetch allowlist unchanged.');
  }
  store.webFetchDomains = nextDomains;
  if (!writeStore(store)) return fail('Could not save the web-fetch allowlist.');
  return ok({ domains: store.webFetchDomains });
});

// --- v1.0: API key storage via Electron safeStorage (OS credential
// storage). The key is encrypted with the OS user credential on
// Windows (DPAPI) and never stored in localStorage, never logged, and
// never sent anywhere except to the provider base URL the user typed.
// Fallback: if safeStorage is unavailable (e.g. Linux without a
// keyring), the key is stored in the local store file with a clear
// warning in the reply — never silently downgraded.
function secureKeyAvailable() {
  try { return safeStorage.isEncryptionAvailable(); } catch { return false; }
}
// The renderer NEVER receives the key back: secure-key:get returns
// status only (stored / encrypted / masked). Chat requests go
// through provider:chat below, where main attaches the key itself.
function getSecureKeyPlain() {
  const store = readStore();
  if (!store.secureKey) return '';
  const stored = String(store.secureKey);
  if (stored.startsWith('plain:')) return stored.slice(6);
  const cipher = stored.startsWith('enc:') ? stored.slice(4) : stored;
  if (secureKeyAvailable()) {
    try { return safeStorage.decryptString(Buffer.from(cipher, 'base64')); } catch { return ''; }
  }
  return stored.startsWith('enc:') ? '' : stored;
}
handleIpc('secure-key:get', () => {
  const store = readStore();
  const stored = !!store.secureKey;
  const plain = stored && String(store.secureKey).startsWith('plain:');
  return ok({
    stored,
    encrypted: stored ? !plain && secureKeyAvailable() : secureKeyAvailable(),
    keyMasked: stored ? '••••••••' : '',
    warning: plain ? 'OS encryption was not available when this key was saved — it is stored in DevDeck\'s local store file. Re-save it in Settings to encrypt it. Do not share that file.' : undefined
  });
});
handleIpc('secure-key:set', (_event, key) => {
  const store = readStore();
  const value = String(key || '');
  if (!value) { delete store.secureKey; if (!writeStore(store)) return fail('Could not clear the stored API key.'); return ok({ stored: false, encrypted: secureKeyAvailable() }); }
  if (secureKeyAvailable()) {
    store.secureKey = 'enc:' + safeStorage.encryptString(value).toString('base64');
  } else {
    store.secureKey = 'plain:' + value;
  }
  if (!writeStore(store)) return fail('Could not save the API key to the DevDeck store.');
  return ok({ stored: true, encrypted: secureKeyAvailable() });
});
handleIpc('secure-key:delete', () => {
  const store = readStore();
  delete store.secureKey;
  if (!writeStore(store)) return fail('Could not delete the stored API key.');
  return ok({ stored: false });
});

// --- Provider chat proxy (main process) ---
// The renderer sends messages/model/baseUrl; main validates the
// destination, attaches the stored API key, and performs the fetch.
// A new provider origin (anything but the OpenAI/Gemini defaults or
// loopback) needs a one-time native confirmation before the key is
// ever sent there, so renderer content cannot redirect the key.
const PROVIDER_DEFAULTS = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', needsKey: true, label: 'OpenAI-compatible' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-3.8-flash', needsKey: true, label: 'Gemini' },
  ollama: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'llama3.1', needsKey: false, label: 'Ollama' }
};
handleIpc('provider:chat', async (_event, payload) => {
  const req = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
  const def = PROVIDER_DEFAULTS[req.providerId];
  if (!def) return fail('Unknown provider: ' + String(req.providerId || ''));
  const messages = Array.isArray(req.messages) ? req.messages.slice(-200) : null;
  if (!messages || !messages.length) return fail('No messages were given.');
  let baseUrl = String(req.baseUrl || def.baseUrl);
  if (req.providerId === 'ollama') {
    // Shared Settings base-URL field: only honour it for loopback.
    const probe = security.validateProviderBaseUrl('ollama', baseUrl);
    if (!probe.ok) baseUrl = def.baseUrl;
  }
  const check = security.validateProviderBaseUrl(req.providerId, baseUrl);
  if (!check.ok) return fail(check.error);
  const apiKey = def.needsKey ? getSecureKeyPlain() : '';
  if (def.needsKey && !apiKey) return fail('No API key set. Open Settings, choose the ' + def.label + ' provider, and add your own API key — or switch back to the Demo provider.');
  if (def.needsKey && !check.local && !security.DEFAULT_PROVIDER_ORIGINS.has(check.origin)) {
    const store = readStore();
    const approved = Array.isArray(store.approvedProviderOrigins) ? store.approvedProviderOrigins : [];
    if (!approved.includes(check.origin)) {
      const yes = await confirmNative('Send your API key to a new provider?', 'DevDeck is about to send your stored API key to ' + check.origin + ' for the first time. Only allow this if you configured this provider yourself.');
      if (!yes) return fail('Cancelled: API key was not sent to ' + check.origin + '.');
      store.approvedProviderOrigins = [...approved, check.origin].slice(-20);
      writeStore(store);
    }
  }
  const tools = Array.isArray(req.tools) ? req.tools.filter((t) => t && (t.id || t.name)).slice(0, 200) : [];
  const body = {
    model: String(req.model || def.model),
    messages,
    temperature: typeof req.temperature === 'number' ? req.temperature : 0.7
  };
  if (req.providerId === 'ollama') body.stream = false;
  if (tools.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: { name: t.id || t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } }));
    body.tool_choice = req.toolChoice || 'auto';
  }
  let response;
  try {
    response = await fetch(check.url + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000)
    });
  } catch (netErr) {
    return fail(req.providerId === 'ollama'
      ? 'Could not reach Ollama at ' + check.url + '. Is Ollama running? Start it with `ollama serve` and pull a model, e.g. `ollama pull llama3.1`, then try again. (' + netErr.message + ')'
      : 'Could not reach ' + def.label + ' — check your internet connection and the base URL in Settings. (' + netErr.message + ')');
  }
  if (!response.ok) {
    let detail = '';
    try {
      const errBody = await response.json();
      detail = errBody && errBody.error && errBody.error.message ? ': ' + errBody.error.message : '';
    } catch { /* keep the status */ }
    return fail('Provider request failed (' + response.status + ')' + detail);
  }
  const data = await response.json().catch(() => null);
  const msg = data && data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message : {};
  const text = Array.isArray(msg.content)
    ? msg.content.map((part) => part && typeof part.text === 'string' ? part.text : '').join('')
    : String(msg.content || '');
  const toolCalls = (msg.tool_calls || []).filter((tc) => tc && tc.function && typeof tc.function.name === 'string' && tc.function.name).map((tc) => {
    let args = {};
    const rawArgs = tc.function.arguments;
    if (rawArgs && typeof rawArgs === 'object') args = rawArgs;
    else {
      try { args = JSON.parse(rawArgs || '{}'); } catch { args = { _parseError: String(rawArgs || '').slice(0, 200) }; }
      if (!args || typeof args !== 'object' || Array.isArray(args)) args = { _parseError: String(rawArgs || '').slice(0, 200) };
    }
    return { id: tc.id || '', name: tc.function.name, args };
  });
  const usage = data && data.usage ? { promptTokens: data.usage.prompt_tokens || 0, completionTokens: data.usage.completion_tokens || 0 } : { promptTokens: 0, completionTokens: 0 };
  return ok({ text, toolCalls, usage, hasTools: tools.length > 0 });
});

// --- v1.0: control Pause/Takeover + sandbox launch acknowledgement ---
handleIpc('control:get', () => ok({ paused: controlPaused, sandboxLaunched }));
handleIpc('control:set-paused', (_event, paused) => {
  controlPaused = paused === true;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('control:paused', controlPaused);
  return ok({ paused: controlPaused });
});
handleIpc('control:sandbox-launched', () => {
  sandboxLaunched = true;
  return ok({ sandboxLaunched: true });
});

// --- v1.0: scheduler persistence (main-side copy of scheduled routines) ---
handleIpc('scheduler:get', () => ok({ tasks: (readStore().scheduledTasks || []) }));
handleIpc('scheduler:set', (_event, tasks) => {
  const store = readStore();
  store.scheduledTasks = Array.isArray(tasks)
    ? tasks.filter((t) => t && typeof t === 'object' && typeof t.name === 'string' && Array.isArray(t.steps)).slice(0, 100)
    : [];
  if (!writeStore(store)) return fail('Could not save scheduled routines.');
  return ok({ tasks: store.scheduledTasks });
});

// --- v1.0: real MCP client (stdio JSON-RPC) ---
// Servers are configured by hand in Settings; no credentials are sent.
// v1.8.0: server configs live in the main-process store (0600 file),
// not in the renderer's localStorage — args can hold secrets.
// A config that looks secret-bearing is still honoured, but the
// user is warned in the Activity Log.
function mcpServersFrom(store) {
  const list = store.mcpServers;
  return Array.isArray(list) ? list : [];
}
function warnMcpSecretArgs(server) {
  try {
    if (server && redact.looksLikeSecret(JSON.stringify(server.args || []))) {
      logBridgeActivity({ source: 'mcp', action: 'secret-arg-warning', detail: String(server.name || ''), result: 'warning', note: 'An MCP server argument looks like a secret (token/key). It is stored in DevDeck\'s local store file — do not share that file, and prefer passing secrets via the server\'s own env config.' });
    }
  } catch {}
}
handleIpc('mcp:get-servers', () => ok({
  // Secret-looking args never go back to the renderer in plaintext;
  // the mask round-trips through mcp:set-servers (kept original).
  servers: mcpServersFrom(readStore()).map((srv) => ({
    ...srv,
    args: (Array.isArray(srv.args) ? srv.args : []).map((a) => redact.looksLikeSecret(String(a)) ? '••••••••' : a)
  }))
}));
// v1.8.3: MCP IPC runs ONLY servers the user configured in
// Settings. The renderer names a server; main looks the command up
// in its own store and ignores any command/args the renderer sends,
// so a compromised renderer cannot invent a command to execute.
function configuredMcpServer(server) {
  const name = String((server && server.name) || '');
  return mcpServersFrom(readStore()).find((s) => s && s.name === name) || null;
}
handleIpc('mcp:set-servers', async (_event, servers) => {
  const existing = mcpServersFrom(readStore());
  const list = Array.isArray(servers) ? servers.slice(0, 50).map((s) => {
    const prev = existing.find((e) => e && e.name === String((s && s.name) || ''));
    return {
      id: String((s && s.id) || ''),
      name: String((s && s.name) || '').slice(0, 80),
      command: String((s && s.command) || '').slice(0, 500),
      // A masked arg means "unchanged": keep the stored original.
      args: Array.isArray(s && s.args) ? s.args.map((a, i) => (String(a) === '••••••••' && prev && Array.isArray(prev.args) && prev.args[i] != null) ? String(prev.args[i]) : String(a)).slice(0, 50) : [],
      enabled: (s && s.enabled) !== false
    };
  }).filter((s) => s.name && s.command) : [];
  // Registering (or changing) an MCP server means DevDeck will run
  // that command: native confirmation, renderer cannot fake it.
  const changed = list.filter((srv) => {
    const prev = existing.find((e) => e && e.name === srv.name);
    return !prev || prev.command !== srv.command || JSON.stringify(prev.args || []) !== JSON.stringify(srv.args);
  });
  if (changed.length) {
    const detail = changed.map((srv) => srv.name + ': ' + srv.command + (srv.args.length ? ' ' + srv.args.map((a) => redact.looksLikeSecret(a) ? '••••••••' : a).join(' ') : '')).join('\n');
    if (!(await confirmNative('Register MCP server command?', 'DevDeck will run this local command when the MCP server is used:\n\n' + detail))) {
      return fail('Cancelled in the native confirmation dialog. MCP servers unchanged.');
    }
  }
  const store = readStore();
  store.mcpServers = list;
  if (!writeStore(store)) return fail('Could not save MCP server configs.');
  list.forEach(warnMcpSecretArgs);
  return ok({ servers: list });
});
handleIpc('mcp:list-tools', async (_event, server) => {
  const configured = configuredMcpServer(server);
  if (!configured) return fail('That MCP server is not configured in Settings > MCP servers. Add it there first.');
  if (configured.enabled === false) return fail('MCP server "' + configured.name + '" is disabled in Settings.');
  if (!(await confirmNative('Run MCP server?', 'DevDeck will start the MCP server "' + configured.name + '" (' + configured.command + ') to list its tools.'))) return fail('Cancelled in the native confirmation dialog. MCP server was not started.');
  warnMcpSecretArgs(configured);
  try {
    const tools = await mcpClient.listToolsFrom(configured, 15000);
    return ok({ tools });
  } catch (err) { return fail(err); }
});
handleIpc('mcp:call-tool', async (_event, server, toolName, args) => {
  // Tool calls from MCP servers are treated as untrusted content:
  // the result is scanned, and a flag is attached for the UI.
  const configured = configuredMcpServer(server);
  if (!configured) return fail('That MCP server is not configured in Settings > MCP servers. Add it there first.');
  if (configured.enabled === false) return fail('MCP server "' + configured.name + '" is disabled in Settings.');
  if (!(await confirmNative('Run MCP tool?', 'MCP server "' + configured.name + '" will run tool "' + String(toolName || '') + '". MCP tools run local code outside DevDeck\'s PC Access rules.'))) return fail('Cancelled in the native confirmation dialog. MCP tool was not run.');
  warnMcpSecretArgs(configured);
  try {
    const result = await mcpClient.callToolOn(configured, toolName, args || {}, 30000);
    const text = JSON.stringify(result);
    const scan = injectionScan.scan(text);
    if (scan.flagged) {
      logBridgeActivity({ source: 'mcp', action: 'injection-flag', detail: String(configured.name || '') + ' / ' + toolName, result: 'flagged', note: scan.findings.map((f) => f.label).join('; ') });
    }
    return ok({ result, injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null });
  } catch (err) { return fail(err); }
});

// ---------------------------------------------------------------------------
// PC Control — single execution path for every client.
// executePcAction(action, params, source) is the ONLY function that touches
// the filesystem, opens apps, or runs shell commands. IPC (built-in
// assistant), the HTTP bridge and the WebSocket bridge all call it.
//   source: 'assistant' | 'bridge' | 'bridge-ws'
// Approvals are enforced HERE, in main, for every source: a destructive
// action opens a main-owned approval dialog (requestUserApproval)
// unless the user turned on "Always allow for this session" (an
// in-memory flag, main-side) or auto-approve for paired clients.
// The renderer never approves on main's behalf. The main process
// also re-checks every path below, so no client can bypass the
// allowed-folders rule.
// ---------------------------------------------------------------------------

function defaultAllowedFolders() {
  const folders = [];
  try { folders.push(app.getPath('desktop')); } catch {}
  try { folders.push(app.getPath('documents')); } catch {}
  if (folders.length === 0) folders.push(os.homedir());
  return folders.filter(Boolean);
}

function getPcSettings() {
  const store = readStore();
  const saved = store.pcSettings || {};
  return {
    // An explicitly saved empty list means "none" — it must not
    // silently fall back to the defaults (unchecking every app
    // used to re-enable all of them).
    allowedFolders: Array.isArray(saved.allowedFolders)
      ? saved.allowedFolders.filter((f) => typeof f === 'string' && f)
      : defaultAllowedFolders(),
    allowShell: saved.allowShell !== false,
    approvals: saved.approvals || undefined,
    sandboxMode: sandboxMod.isValidMode(saved.sandboxMode) ? saved.sandboxMode : 'workspace',
    allowedApps: Array.isArray(saved.allowedApps)
      ? saved.allowedApps.filter((a) => Object.prototype.hasOwnProperty.call(policy.ALLOWED_APPS, String(a).toLowerCase()))
      : Object.keys(policy.ALLOWED_APPS),
    blockedPaths: blockedPaths()
  };
}

function getBridgeSettings() {
  const store = readStore();
  const saved = store.bridgeSettings || {};
  return {
    allowRemoteCommands: saved.allowRemoteCommands === true, // default OFF
    autoApprovePaired: saved.autoApprovePaired === true,     // default OFF
    allowedOrigins: ['127.0.0.1']
  };
}

// v1.0: canonical policy lives in src/pc-policy.js (unit-tested).
function blockedPaths() { return policy.blockedPathsList(); }

// v1.0: path checks delegate to src/pc-policy.js, which resolves
// symlinks (a symlink inside an allowed folder cannot point at
// C:\Windows). Callers use check.resolved — the real location.
function resolvePath(p) {
  if (typeof p !== 'string' || !p.trim()) return null;
  return policy.resolveReal(p.trim());
}
function checkAllowed(resolved) {
  if (!resolved) return { ok: false, error: 'No path was given.' };
  return policy.checkAllowed(resolved, { allowedFolders: getPcSettings().allowedFolders });
}

function ok(data) { return { ok: true, ...data }; }
function fail(error) { return { ok: false, error: String(error && error.message ? error.message : error) }; }

// v1.8.0: the approval set is DERIVED from the tool registry
// (toolsMod.requiresApprovalActions), not a second hand-written
// list — the old list silently missed git-add, git-branch-create,
// git-checkout, copy-file, web-fetch, web-fetch-text, create-note
// and memory-add, so a paired bridge client could run them with no
// in-app approval. 'delete-path' is the IPC/bridge alias of the
// registry's 'delete-file' action (same handler), so it is added
// alongside.
const DESTRUCTIVE_ACTIONS = new Set([...toolsMod.requiresApprovalActions(), 'delete-path']);
// v1.0: allowed apps live in src/pc-policy.js (ALLOWED_APPS); the
// duplicate table that used to be here was removed to prevent drift.

// --- Bridge activity log (in-memory + persisted, last 100 entries) ---
let bridgeLog = [];
function loadBridgeLog() {
  try { bridgeLog = readStore().bridgeLog || []; } catch { bridgeLog = []; }
}
function logBridgeActivity(entry) {
  // v1.0: redact secrets before anything is stored or shown.
  const item = redact.redactObject({ time: new Date().toISOString(), ...entry });
  bridgeLog.unshift(item);
  if (bridgeLog.length > 100) bridgeLog = bridgeLog.slice(0, 100);
  try {
    const store = readStore();
    store.bridgeLog = bridgeLog;
    writeStore(store);
  } catch {}
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('bridge:activity', item);
  }
  broadcastWs({ type: 'activity', entry: item });
  return item;
}

// --- Approval requests (main-owned, for every client) ---
// v1.8.0: the main process asks the user itself, for ALL sources —
// the built-in assistant included. The renderer used to ask first
// and main trusted it; a compromised renderer could then call any
// pc:* / tools:execute IPC handler with zero approval. Now main
// never executes a destructive action without going through this
// prompt (or an explicit session "always allow" / paired-client
// auto-approve the user turned on). The dialog itself still renders
// in the window — main cannot draw UI — but the renderer cannot
// mint an approval: the only way an action runs is a real user
// click on a dialog main opened.
let sessionAlwaysAllow = false; // main-process, in-memory: resets on restart.
const pendingApprovals = new Map();
function requestUserApproval(action, detail, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    if (!mainWindow || mainWindow.isDestroyed()) return resolve({ approved: false, alwaysAllow: false });
    const id = crypto.randomUUID();
    const timer = setTimeout(() => {
      pendingApprovals.delete(id);
      logBridgeActivity({ source: o.source || 'assistant', action, detail, result: 'denied', note: 'Approval timed out after 60s.' });
      // v1.8.1: tell the renderer so it closes the dead dialog
      // instead of leaving a button that silently does nothing.
      try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('bridge:approval-expired', { id }); } catch {}
      resolve({ approved: false, alwaysAllow: false, timedOut: true });
    }, 60000);
    pendingApprovals.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        pendingApprovals.delete(id);
        // Always-allow only counts on an APPROVE. Denying with the
        // box ticked must not switch approvals off for the session.
        if (v && v.approved && v.alwaysAllow) sessionAlwaysAllow = true;
        resolve({ approved: !!(v && v.approved), alwaysAllow: !!(v && v.approved && v.alwaysAllow), timedOut: !!(v && v.timedOut) });
      }
    });
    mainWindow.webContents.send('bridge:approval-request', { id, action, detail, title: o.title || '' });
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}
// Backwards-compatible alias: bridge clients use the same prompt.
function requestBridgeApproval(action, detail) {
  return requestUserApproval(action, detail, { source: 'bridge', title: 'Paired client wants to run a PC action' })
    .then((r) => r.approved);
}
handleIpc('bridge:approval-response', async (_event, payload) => {
  const { id, approved, alwaysAllow } = payload || {};
  let grantAlways = alwaysAllow === true && approved === true;
  if (grantAlways) {
    // "Always allow" disables future approval prompts: that grant
    // itself needs a native dialog renderer content cannot click.
    grantAlways = await confirmNative('Always allow for this session?', 'DevDeck will stop asking before PC actions (write, delete, run commands, open apps) until you restart DevDeck or turn this off in Settings.');
  }
  const pending = pendingApprovals.get(id);
  if (pending) pending.resolve({ approved: approved === true, alwaysAllow: grantAlways });
  return { ok: true };
});
// Settings toggle / "revoke all" must reach main's in-memory flag,
// not just the renderer's copy of it.
handleIpc('bridge:set-always-allow', async (_event, value) => {
  if (value === true && !sessionAlwaysAllow) {
    const yes = await confirmNative('Always allow for this session?', 'DevDeck will stop asking before PC actions (write, delete, run commands, open apps) until you restart DevDeck or turn this off in Settings.');
    if (!yes) return fail('Cancelled in the native confirmation dialog. Approvals still ask.');
  }
  sessionAlwaysAllow = value === true;
  return ok({ sessionAlwaysAllow });
});

// --- The single PC execution path ---

// v1.8.0: does this action need a user approval in main? The
// registry flag (via DESTRUCTIVE_ACTIONS) is the primary signal;
// the per-category 'ask' setting is a second net for mutating
// actions that are not in the registry, so a future tool cannot
// silently dodge the gate by forgetting its flag.
function actionNeedsApproval(name) {
  if (DESTRUCTIVE_ACTIONS.has(name)) return true;
  // 'ask' means ask, for every category — read/network/appControl
  // included. (The old gate only honoured edit/run, so a bridge
  // client could open apps / fetch with Network set to Ask.)
  const category = categoryForAction(name);
  if (getApprovals()[category] === 'ask') return true;
  return false;
}

// Detail shown in the approval dialog: the action plus its
// (redacted) arguments, so the user sees exactly what will run.
// run-tests gets an extra note: it executes the repo's own test
// script, i.e. arbitrary repo code.
function approvalDetail(name, params) {
  // v1.8.0: redacted args only — the renderer prints the action
  // name on its own line ("DevDeck wants to run: <action>"), so
  // prefixing the name here would repeat it in the dialog.
  let detail = '';
  try {
    const redacted = redact.redactObject(params || {});
    const json = JSON.stringify(redacted);
    if (json && json !== '{}') {
      // A shell command is shown IN FULL: approving a command whose
      // tail is hidden by truncation is not informed approval.
      // Other args truncate with an explicit marker.
      detail = name === 'run-command' ? json
        : json.length > 500 ? json.slice(0, 500) + ' …[truncated for display, ' + (json.length - 500) + ' more chars]' : json;
    }
  } catch {}
  if (name === 'run-tests') detail += '\nNote: this runs the project\'s own test script (npm test / pytest) — the repo\'s own code will execute.';
  return detail;
}

async function executePcAction(action, params, source, opts) {
  const p = (params && typeof params === 'object' && !Array.isArray(params)) ? params : {};
  const name = String(action || '').trim();
  const detail = p.path || p.command || p.app || p.dir || name;

  // External bridge clients need remote commands turned on; the built-in
  // assistant (source 'assistant') is local and is not gated by that switch.
  if (source !== 'assistant' && !getBridgeSettings().allowRemoteCommands) {
    const err = fail('Remote bridge commands are turned off. Turn on "Allow remote commands" in DevDeck > Settings > Bridge.');
    logBridgeActivity({ source, action: name, detail, result: 'denied', note: err.error });
    return err;
  }

  // v2: default-deny per-category approvals, enforced in main so no
  // client (assistant, bridge, MCP, routine) can bypass a 'deny' rule.
  // 'ask' is enforced by main too (actionNeedsApproval, below) via
  // its own prompt — the renderer no longer approves on main's behalf.
  const category = categoryForAction(name);
  const approvals = getApprovals();
  if (approvals[category] === 'deny') {
    const err = fail('Blocked by your PC Access rules: ' + category + ' actions are set to Deny in Settings > PC Access.');
    logBridgeActivity({ source, action: name, detail, result: 'denied', note: err.error });
    return err;
  }
  if (name === 'run-command' && isNetworkCommand(p.command) && approvals.network === 'deny') {
    const err = fail('Blocked: network commands are set to Deny in Settings > PC Access. Change Network to Ask/Allow to run this.');
    logBridgeActivity({ source, action: name, detail, result: 'denied', note: err.error });
    return err;
  }

  // v1.0: one-click Pause/Takeover. While paused, no app control or
  // shell command runs, in any client — the user has the machine back.
  if (controlPaused && (category === 'appControl' || category === 'run')) {
    const err = fail('DevDeck control is paused. Click Resume in the control banner to continue.');
    logBridgeActivity({ source, action: name, detail, result: 'denied', note: err.error });
    return err;
  }
  // v1.0: sandbox mode. In Windows Sandbox mode DevDeck refuses to run
  // a command on the host until the Sandbox was launched with
  // scripts/windows-sandbox.ps1. Refusing is safer than pretending.
  // Actions that execute code (shell, test/lint runners, git hooks
  // via commit/merge, the patch binary) — sandbox mode refuses all
  // of them on the host, not just run-command.
  const CODE_EXEC_ACTIONS = ['run-command', 'run-tests', 'lint-run', 'git-commit', 'git-merge', 'apply-patch', 'process-kill'];
  if (CODE_EXEC_ACTIONS.includes(name) && getPcSettings().sandboxMode === 'windows-sandbox' && !sandboxLaunched) {
    const err = fail('Sandbox mode is "Windows Sandbox" and no Sandbox has been launched. Run scripts/windows-sandbox.ps1 first, or switch Sandbox mode back to Workspace in Settings > PC Access. DevDeck will not run this on the host.');
    logBridgeActivity({ source, action: name, detail, result: 'denied', note: err.error });
    return err;
  }

  // v1.8.0 (B1): executable open-path is refused outright, BEFORE
  // any approval dialog — prompting first and refusing after would
  // be noise, and a "yes" to a prompt must never end in a refusal.
  // The same check also lives in the open-path case in runPcAction
  // as defence in depth.
  if (name === 'open-path') {
    const resolved = resolvePath(p.path);
    const check = checkAllowed(resolved);
    if (!check.ok) {
      logBridgeActivity({ source, action: name, detail: p.path, result: 'denied', note: check.error });
      return check;
    }
    const real = check.resolved || resolved;
    if (policy.isExecutablePath(real)) {
      const err = fail('DevDeck will not open executable files (' + path.extname(real).toLowerCase() + '). Opening one would run it — open it yourself if you trust it.');
      logBridgeActivity({ source, action: name, detail: p.path, result: 'denied', note: err.error });
      return err;
    }
  }

  // v1.8.0: MAIN-SIDE approval, for every source including the
  // built-in assistant. The old code only asked bridge clients —
  // the assistant path trusted the renderer's dialog, so a
  // compromised renderer could invoke pc:run-command, pc:delete-path
  // or git-commit directly with zero approval. Now main asks the
  // user itself (requestUserApproval, above) before any destructive
  // action runs. Skipped only when the user enabled "Auto-approve
  // from paired agent" (bridge clients) or "Always allow for this
  // session" (this prompt's checkbox, in-memory, resets on restart).
  // Sensitive reads (env vars, process/window lists, memory search,
  // system info) stay frictionless for the built-in assistant but a
  // paired bridge client must ask first, even though "read" defaults
  // to allow. Clipboard read already requires approval for everyone.
  const SENSITIVE_READ_ACTIONS = new Set(['env-var-get', 'env-inspect', 'process-list', 'screen-list', 'memory-search', 'system-info']);
  const sensitiveBridgeRead = source !== 'assistant' && SENSITIVE_READ_ACTIONS.has(name);
  if ((actionNeedsApproval(name) || sensitiveBridgeRead) && !(opts && opts.skipApproval)) {
    const autoApprovePaired = source !== 'assistant' && getBridgeSettings().autoApprovePaired;
    if (!autoApprovePaired && !sessionAlwaysAllow) {
      const prompt = await requestUserApproval(name, approvalDetail(name, p), {
        source,
        title: source === 'assistant'
          ? 'Allow DevDeck Assistant to do this on your PC?'
          : 'Paired client wants to run a PC action'
      });
      logBridgeActivity({ source, action: name, detail, result: prompt.approved ? 'approved' : 'denied', note: prompt.approved ? 'Approved in DevDeck.' : (prompt.timedOut ? 'Approval timed out.' : 'Denied in DevDeck.') });
      if (!prompt.approved) return fail(prompt.timedOut
        ? 'Approval timed out after 60 seconds, so this step was NOT run. Ask again when ready.'
        : 'Denied in DevDeck. The user did not approve this PC action.');
    }
  }

  let result;
  try {
    result = await runPcAction(name, p, source);
  } catch (err) {
    result = fail(err);
  }
  // v1.8.1 proof of completion: a mutating action only reports ok
  // when its effect is verified on disk. The real-Windows test
  // (2026-12-19) had a step report success with nothing written.
  if (result && result.ok) {
    const verifyError = pcTask.verifyEffect(name, result.archive || result.to || result.path || p.to || p.path, fs.statSync);
    if (verifyError) result = fail(verifyError);
  }
  // A mutating action that could not snapshot first must say so —
  // silent "no checkpoint" over-trusts the undo story.
  if (result && result.ok && 'checkpointId' in result && !result.checkpointId) {
    result.note = ((result.note ? result.note + ' ' : '') + 'Warning: a checkpoint could not be taken, so this change cannot be undone from Checkpoints.').trim();
  }
  logBridgeActivity({ source, action: name, detail, result: result.ok ? 'ok' : 'error', note: result.ok ? '' : result.error });
  return result;
}

// --- v1.2.0 helpers: git-write, timers, GitHub --------------------------
// Git runs only through execFile with a FIXED allowlisted subcommand
// chosen by the case, never by user input. No shell.
function gitExec(root, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: root, timeout: 15000, windowsHide: true, maxBuffer: 5 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && err.killed) return resolve({ ok: false, error: 'git timed out after 15 seconds.' });
      // git prints merge-conflict details (CONFLICT ...) to STDOUT, not
      // stderr — so a failure must carry stdout, or the git-merge case
      // can never see CONFLICT and reports a generic failure instead
      // of the conflicted files. Found by the rivals harness (Phase 2).
      if (err) return resolve({ ok: false, error: 'git failed: ' + String(stderr || err.message || '').slice(0, 500), output: String(stdout || '') });
      resolve({ ok: true, output: String(stdout || '') });
    });
  });
}
function gitRepoRoot(p) {
  const resolved = resolvePath(p);
  const check = checkAllowed(resolved);
  if (!check.ok) return { ok: false, error: check.error };
  const root = check.resolved || resolved;
  if (!policy.isGitRepoDir(root)) return { ok: false, error: 'That folder is not a git repo (no .git folder): ' + root };
  return { ok: true, root };
}
// Checkpoint-before-mutation for git commit/merge: snapshot every
// changed file (up to 20) and record HEAD, so a bad commit/merge can
// be inspected and its files restored from checkpoints.
async function snapshotRepoState(root, action) {
  const head = await gitExec(root, ['rev-parse', 'HEAD']);
  const status = await gitExec(root, ['status', '--porcelain']);
  const ids = [];
  const files = [];
  if (status.ok) {
    const changed = status.output.split(/\r?\n/).map((l) => l.slice(3).trim()).filter(Boolean).slice(0, 20);
    for (const rel of changed) {
      const full = path.join(root, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        const id = snapshotCheckpoint(full, action);
        if (id) { ids.push(id); files.push(rel); }
      }
    }
  }
  return { head: head.ok ? head.output.trim() : null, checkpointIds: ids, files };
}
function githubClient() { return githubMod.createClient({}); }
// v1.2.0: in-memory reminder timers. They live only while DevDeck
// runs (no persistence — a restart clears them, and list-timers says so).
let timers = [];
function listTimers() {
  return timers.map((t) => ({ id: t.id, label: t.label, seconds: t.seconds, dueAt: new Date(t.dueAt).toISOString(), fired: t.fired }));
}

// v1.8.0: fetch with manual redirect handling. fetch() follows
// redirects unchecked, so an allowlisted domain could 302 to
// 127.0.0.1 / a cloud-metadata IP and the response would come back
// as if it were the allowlisted site (SSRF). With redirect:'manual'
// each hop is resolved and re-checked against the domain allowlist
// (which already rejects IP literals and localhost) before it is
// followed. Max 5 hops.
async function fetchWithAllowedRedirects(url, options, domains) {
  let current = String(url);
  const opts = options || {};
  for (let hop = 0; hop <= 5; hop++) {
    const resp = await fetch(current, { ...opts, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(resp.status)) return resp;
    const loc = resp.headers && typeof resp.headers.get === 'function' ? resp.headers.get('location') : null;
    if (!loc) return resp;
    let next;
    try { next = new URL(loc, current).toString(); } catch { throw new Error('Redirect to an invalid URL from ' + current + '.'); }
    if (!toolsMod.isAllowedDomain(next, domains)) throw new Error('Redirect refused: the target is not on your web allowlist (' + next + ').');
    current = next;
  }
  throw new Error('Too many redirects (over 5) fetching ' + url + '.');
}

async function runPcAction(name, p, source) {
  switch (name) {
    case 'system-info': {
      const s = getPcSettings();
      return ok({
        platform: process.platform, arch: os.arch(), release: os.release(),
        hostname: os.hostname(), username: os.userInfo().username, homedir: os.homedir(),
        cpus: os.cpus().length,
        totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
        freeMemMB: Math.round(os.freemem() / 1024 / 1024),
        desktop: (() => { try { return app.getPath('desktop'); } catch { return ''; } })(),
        documents: (() => { try { return app.getPath('documents'); } catch { return ''; } })(),
        allowedFolders: s.allowedFolders, allowShell: s.allowShell, blockedPaths: s.blockedPaths
      });
    }
    case 'list-files':
    case 'list-dir': {
      const resolved = resolvePath(p.path || p.dir);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const resolved2 = check.resolved || resolved;
      const entries = fs.readdirSync(resolved2, { withFileTypes: true }).map((entry) => {
        let size = null; let modified = null;
        try { const st = fs.statSync(path.join(resolved2, entry.name)); size = st.size; modified = st.mtime.toISOString(); } catch {}
        return { name: entry.name, isDirectory: entry.isDirectory(), isFile: entry.isFile(), size, modified, path: path.join(resolved2, entry.name) };
      }).sort((a, b) => (b.isDirectory - a.isDirectory) || a.name.localeCompare(b.name));
      return ok({ path: resolved2, entries });
    }
    case 'read-file': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      if (fs.statSync(real).size > 200000) return fail('File is too large to read in DevDeck (over 200 KB).');
      const content = fs.readFileSync(real, 'utf8');
      // v1.0: scan untrusted file content for injected instructions.
      // The content is still returned (it is the user's file), but a
      // flag is attached and logged, and the UI must show the warning
      // and ask before acting on anything in it.
      const scan = injectionScan.scan(content);
      if (scan.flagged) {
        logBridgeActivity({ source, action: 'injection-flag', detail: real, result: 'flagged', note: 'Injection scan flagged this file: ' + scan.findings.map((f) => f.label).join('; ') });
      }
      return ok({ path: real, content, injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null });
    }
    case 'write-file': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      const checkpointId = snapshotCheckpoint(real, 'write-file');
      fs.mkdirSync(path.dirname(real), { recursive: true });
      fs.writeFileSync(real, typeof p.content === 'string' ? p.content : String(p.content ?? ''), 'utf8');
      return ok({ path: real, checkpointId });
    }
    case 'create-folder': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      fs.mkdirSync(real, { recursive: true });
      return ok({ path: real });
    }
    case 'delete-path':
    case 'delete-file': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      const fold = (x) => process.platform === 'win32' ? x.toLowerCase() : x;
      const allowed = getPcSettings().allowedFolders.map((f) => fold(policy.resolveReal(f)));
      if (allowed.includes(fold(real))) return fail('DevDeck will not delete an allowed root folder itself.');
      if (!fs.existsSync(real)) return fail('That file or folder does not exist: ' + real);
      const checkpointId = snapshotCheckpoint(real, 'delete-path');
      fs.rmSync(real, { recursive: true, force: false });
      return ok({ path: real, checkpointId });
    }
    case 'open-path': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      // v1.8.0: opening an executable with the OS default handler
      // RUNS it on Windows. Refuse outright — approval or not — so
      // injected file content can never steer the agent into
      // executing a planted binary. Folders and documents pass.
      if (policy.isExecutablePath(real)) {
        return fail('DevDeck will not open executable files (' + path.extname(real).toLowerCase() + '). Opening one would run it — open it yourself if you trust it.');
      }
      const err = await shell.openPath(real);
      return err ? fail(err) : ok({ path: real });
    }
    case 'open-app': {
      // v1.0: policy resolves the app (sensitive apps refused) and the
      // per-app allowlist in Settings decides which apps may be opened.
      const resolvedApp = policy.resolveApp(p.app);
      if (!resolvedApp.ok) return fail(resolvedApp.error);
      const key = resolvedApp.app;
      const exe = resolvedApp.exe;
      if (!getPcSettings().allowedApps.includes(key)) return fail('"' + key + '" is not in your allowed apps. Enable it in Settings > PC Access > Allowed apps.');
      if (process.platform !== 'win32') return fail(exe + ' is a Windows app — this build is running on ' + process.platform + '.');
      // Spawn detached and resolve on spawn: execFile's callback
      // only fires when the app EXITS, so open-app used to hang
      // until the user closed Notepad.
      return new Promise((resolve) => {
        let settled = false;
        const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false });
        child.on('error', (err) => { if (!settled) { settled = true; resolve(fail(err)); } });
        child.on('spawn', () => { if (!settled) { settled = true; child.unref(); resolve(ok({ app: key, exe })); } });
      });
    }
    case 'run-command': {
      const cmd = String(p.command || '').trim();
      if (!cmd) return fail('No command was given.');
      if (!getPcSettings().allowShell) return fail('Shell commands are turned off. Turn them on in Settings > PC Access.');
      // v1.0: expanded hard blocklist from src/pc-policy.js — no mode
      // overrides it, including "host" sandbox mode.
      const refusedReason = policy.refusedCommandReason(cmd);
      if (refusedReason) return fail(refusedReason);
      return new Promise((resolve) => {
        exec(cmd, { timeout: 30000, maxBuffer: 1024 * 1024, cwd: defaultAllowedFolders()[0] || os.homedir(), windowsHide: true }, (err, stdout, stderr) => {
          const out = String(stdout || '').slice(0, 4000);
          const errOut = String(stderr || '').slice(0, 4000);
          if (err && err.killed) return resolve(fail('Command timed out after 30 seconds.'));
          if (err) return resolve({ ok: false, error: 'Command exited with code ' + err.code + '.', command: cmd, stdout: out, stderr: errOut, exitCode: err.code });
          resolve(ok({ command: cmd, stdout: out, stderr: errOut, exitCode: 0 }));
        });
      });
    }
    // ---- v1.1: tool expansion (src/tools.js). Every case below runs
    // inside executePcAction, so allowed folders, the hard blocklist,
    // per-category approvals, sandbox mode, and control Pause all apply
    // exactly as they do to chat PC tasks. No tool bypasses them.
    case 'folder-tree': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      const nodes = [];
      (function walk(dir, depth, prefix) {
        if (nodes.length >= 200 || depth > 3) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
        for (const e of entries) {
          if (nodes.length >= 200) return;
          nodes.push({ path: path.join(dir, e.name), name: prefix + e.name, isDirectory: e.isDirectory() });
          if (e.isDirectory() && depth < 3) walk(path.join(dir, e.name), depth + 1, prefix + '  ');
        }
      })(root, 0, '');
      return ok({ path: root, entries: nodes });
    }
    case 'search-files': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      const q = String(p.query || '').toLowerCase();
      if (!q) return fail('Give a file name to search for.');
      const results = [];
      (function walk(dir, depth) {
        if (results.length >= 200 || depth > 5) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (results.length >= 200) return;
          if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(path.join(dir, e.name), depth + 1); }
          else if (e.name.toLowerCase().includes(q)) results.push({ path: path.join(dir, e.name), name: e.name });
        }
      })(root, 0);
      return ok({ path: root, query: p.query, results });
    }
    case 'search-content':
    case 'notes-search': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      const q = String(p.query || '').toLowerCase();
      if (!q) return fail('Give text to search for.');
      const onlyNotes = name === 'notes-search';
      const matches = [];
      (function walk(dir, depth) {
        if (matches.length >= 50 || depth > 5) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (matches.length >= 50) return;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(full, depth + 1); continue; }
          // A file symlink inside an allowed folder must not smuggle
          // content from outside it into search results.
          if (e.isSymbolicLink()) continue;
          if (onlyNotes && !/\.(md|txt)$/i.test(e.name)) continue;
          if (!/\.(md|txt|js|json|ts|css|html|log|csv)$/i.test(e.name)) continue;
          let content;
          try {
            const st = fs.statSync(full);
            if (st.size > 100000) continue;
            content = fs.readFileSync(full, 'utf8');
          } catch { continue; }
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(q)) {
              matches.push({ path: full, line: i + 1, text: lines[i].trim().slice(0, 200) });
              if (matches.length >= 50) return;
            }
          }
        }
      })(root, 0);
      return ok({ path: root, query: p.query, matches });
    }
    case 'append-file': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      const checkpointId = snapshotCheckpoint(real, 'append-file');
      fs.mkdirSync(path.dirname(real), { recursive: true });
      fs.appendFileSync(real, String(p.content == null ? '' : p.content), 'utf8');
      return ok({ path: real, checkpointId });
    }
    case 'rename-file':
    case 'move-file': {
      const from = resolvePath(p.path);
      const checkFrom = checkAllowed(from);
      if (!checkFrom.ok) return checkFrom;
      const to = resolvePath(p.to);
      const checkTo = checkAllowed(to);
      if (!checkTo.ok) return checkTo;
      const realFrom = checkFrom.resolved || from;
      const realTo = checkTo.resolved || to;
      if (!fs.existsSync(realFrom)) return fail('That file does not exist: ' + realFrom);
      if (fs.existsSync(realTo)) return fail('The destination already exists: ' + realTo);
      const checkpointId = snapshotCheckpoint(realFrom, name);
      fs.mkdirSync(path.dirname(realTo), { recursive: true });
      fs.renameSync(realFrom, realTo);
      return ok({ from: realFrom, to: realTo, checkpointId });
    }
    case 'copy-file': {
      const from = resolvePath(p.path);
      const checkFrom = checkAllowed(from);
      if (!checkFrom.ok) return checkFrom;
      const to = resolvePath(p.to);
      const checkTo = checkAllowed(to);
      if (!checkTo.ok) return checkTo;
      const realFrom = checkFrom.resolved || from;
      const realTo = checkTo.resolved || to;
      if (!fs.existsSync(realFrom)) return fail('That file does not exist: ' + realFrom);
      if (fs.existsSync(realTo)) return fail('The destination already exists: ' + realTo);
      fs.mkdirSync(path.dirname(realTo), { recursive: true });
      fs.copyFileSync(realFrom, realTo);
      return ok({ from: realFrom, to: realTo });
    }
    case 'file-info': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      if (!fs.existsSync(real)) return fail('That path does not exist: ' + real);
      const st = fs.statSync(real);
      return ok({ path: real, size: st.size, isDirectory: st.isDirectory(), isFile: st.isFile(), modified: st.mtime.toISOString(), created: st.birthtime.toISOString() });
    }
    case 'create-note': {
      const target = String(p.path || '');
      if (!/\.(md|txt)$/i.test(target)) return fail('A note path must end in .md or .txt.');
      const resolved = resolvePath(target);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      fs.mkdirSync(path.dirname(real), { recursive: true });
      fs.writeFileSync(real, String(p.content == null ? '' : p.content), 'utf8');
      return ok({ path: real });
    }
    case 'git-status':
    case 'git-log':
    case 'git-diff':
    case 'git-branch': {
      // Read-only git only. The subcommand is chosen by the case, never
      // by user input, and no shell is used (execFile, no shell:true).
      const gitArgs = {
        'git-status': ['status', '--short', '--branch'],
        'git-log': ['log', '--oneline', '-20'],
        'git-diff': ['diff', '--stat'],
        'git-branch': ['branch']
      }[name];
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      if (!fs.existsSync(path.join(root, '.git'))) return fail('That folder is not a git repo (no .git folder): ' + root);
      return new Promise((resolve) => {
        execFile('git', gitArgs, { cwd: root, timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
          if (err && err.killed) return resolve(fail('git timed out after 10 seconds.'));
          // Same stdout-on-failure rule as gitExec above (git prints
          // conflict details to stdout, not stderr).
          if (err) return resolve(fail('git failed: ' + String(stderr || err.message || '').slice(0, 500) + (stdout ? ' ' + String(stdout).slice(0, 500) : '')));
          resolve(ok({ path: root, command: 'git ' + gitArgs.join(' '), output: String(stdout || '').slice(0, 4000) }));
        });
      });
    }
    case 'date-time': {
      const now = new Date();
      return ok({ iso: now.toISOString(), local: now.toString(), date: now.toLocaleDateString(), time: now.toLocaleTimeString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '', timestamp: now.getTime() });
    }
    case 'calculator': {
      const r = toolsMod.evaluateExpression(p.expression);
      if (!r.ok) return fail(r.error);
      return ok({ expression: String(p.expression || ''), value: r.value });
    }
    case 'process-list': {
      const cmd = process.platform === 'win32' ? 'tasklist /fo csv /nh' : 'ps -eo pid,comm --sort=-%mem';
      return new Promise((resolve) => {
        exec(cmd, { timeout: 10000, windowsHide: true }, (err, stdout) => {
          if (err) return resolve(fail('Could not list processes: ' + err.message));
          const lines = String(stdout || '').split(/\r?\n/).filter(Boolean).slice(0, 50);
          const procs = lines.map((line) => {
            if (process.platform === 'win32') {
              const parts = line.split('","').map((s) => s.replace(/^"|"$/g, ''));
              return { name: parts[0] || line, pid: parts[1] || '' };
            }
            const m = line.trim().match(/^(\d+)\s+(.+)$/);
            return m ? { pid: m[1], name: m[2] } : { name: line.trim(), pid: '' };
          });
          resolve(ok({ processes: procs, count: procs.length }));
        });
      });
    }
    case 'disk-usage': {
      const resolved = resolvePath(p.path || os.homedir());
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      try {
        if (typeof fs.statfsSync !== 'function') return fail('Disk usage is not available on this Node version.');
        const st = fs.statfsSync(real);
        const total = st.bsize * st.blocks;
        const free = st.bsize * st.bfree;
        return ok({ path: real, totalBytes: total, freeBytes: free, usedBytes: total - free, totalGB: (total / 1e9).toFixed(1), freeGB: (free / 1e9).toFixed(1) });
      } catch (err) { return fail('Could not read disk usage: ' + err.message); }
    }
    case 'screen-list': {
      // List only — no capture, no screenshot. Sensitive windows are
      // filtered out by src/screen.js before anything is returned.
      let sources = [];
      try {
        sources = await desktopCapturer.getSources({ types: p.type === 'window' ? ['window'] : ['window', 'screen'], thumbnailSize: { width: 0, height: 0 } });
      } catch (err) { return fail('Could not list windows/screens: ' + err.message); }
      const filtered = screenMod.filterSources(sources.map((s) => ({ id: s.id, name: s.name, type: s.type })));
      return ok({ sources: filtered });
    }
    case 'focus-window': {
      // DevDeck lists windows; focusing is limited to allowed apps, and
      // only by opening that app (no raw input injection — see README).
      const wanted = String(p.name || '').toLowerCase().trim();
      if (!wanted) return fail('Give a window title or app name to focus.');
      if (policy.isSensitiveApp(wanted)) return fail('DevDeck never opens or focuses banking, health, messaging, or password-manager apps.');
      let sources = [];
      try { sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }); } catch {}
      const listed = screenMod.filterSources(sources.map((s) => ({ id: s.id, name: s.name, type: s.type })));
      const hit = listed.find((s) => s.name.toLowerCase().includes(wanted));
      if (!hit) return fail('No open window matches "' + p.name + '". Open it first, or check the Screen view.');
      const target = screenMod.focusTargetFor(hit, getPcSettings().allowedApps);
      if (!target.ok) return fail(target.reason);
      // The window belongs to an allowed app: open the app (Windows
      // brings its window forward). No mouse/keyboard injection.
      // Already approved as focus-window; do not prompt twice.
      return executePcAction('open-app', { app: target.app }, source, { skipApproval: true });
    }
    case 'web-fetch':
    case 'web-check': {
      const url = String(p.url || '').trim();
      const domains = getWebFetchDomains();
      if (!toolsMod.isAllowedDomain(url, domains)) {
        return fail('Web fetch is off for that domain. Allow it in Settings > Web fetch allowlist (currently: ' + (domains.length ? domains.join(', ') : 'none — fetching is off') + ').');
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        const resp = await fetchWithAllowedRedirects(url, { method: name === 'web-check' ? 'HEAD' : 'GET', signal: controller.signal, headers: { 'User-Agent': 'DevDeck/' + APP_VERSION } }, domains);
        if (name === 'web-check') { clearTimeout(timer); return resp.ok ? ok({ url, status: resp.status }) : { ok: false, error: 'HTTP ' + resp.status + ' from ' + url, url, status: resp.status }; }
        const text = (await resp.text()).slice(0, 200000);
        clearTimeout(timer);
        const scan = injectionScan.scan(text);
        if (scan.flagged) {
          logBridgeActivity({ source, action: 'injection-flag', detail: url, result: 'flagged', note: 'Injection scan flagged this page: ' + scan.findings.map((f) => f.label).join('; ') });
        }
        if (!resp.ok) return { ok: false, error: 'HTTP ' + resp.status + ' from ' + url, url, status: resp.status, content: text, injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null };
        return ok({ url, status: resp.status, content: text, injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null });
      } catch (err) {
        if (err && err.name === 'AbortError') return fail('Fetching that URL timed out after 10 seconds.');
        return fail('Could not fetch that URL: ' + err.message);
      }
    }
    case 'memory-search': {
      const q = String(p.query || '').toLowerCase();
      if (!q) return fail('Give text to search memory for.');
      const hits = [];
      for (const kind of ['memory', 'user']) {
        const lines = readMemory(kind).split(/\r?\n/);
        lines.forEach((line, i) => {
          if (line.toLowerCase().includes(q)) hits.push({ file: kind === 'user' ? 'USER.md' : 'MEMORY.md', line: i + 1, text: line.trim().slice(0, 200) });
        });
      }
      return ok({ query: p.query, hits: hits.slice(0, 50) });
    }
    case 'memory-add': {
      const text = String(p.text || '').trim();
      if (!text) return fail('Give one line to remember.');
      const file = memoryFile('memory');
      const current = readMemory('memory');
      fs.writeFileSync(file, current.replace(/\s+$/, '') + '\n- ' + text + '  <!-- added ' + new Date().toISOString().slice(0, 10) + ' -->\n', 'utf8');
      return ok({ added: text });
    }
    case 'checkpoint-list': {
      return ok({ checkpoints: listCheckpoints() });
    }
    case 'checkpoint-restore': {
      return restoreCheckpointById(String(p.id || ''));
    }
    // ---- v1.2.0: git write. Fixed subcommands only, no shell. ----
    case 'git-add': {
      const repo = gitRepoRoot(p.path);
      if (!repo.ok) return fail(repo.error);
      const filesArg = String(p.files || '').trim();
      let args;
      if (!filesArg) args = ['add', '-A'];
      else {
        const files = filesArg.split(/\s+/);
        for (const f of files) {
          if (f.startsWith('-') || f.startsWith(':') || f.includes('..')) return fail('Refused file for git add: "' + f + '".');
          const full = path.resolve(repo.root, f);
          if (!full.startsWith(repo.root + path.sep) && full !== repo.root) return fail('Refused file outside the repo: "' + f + '".');
        }
        args = ['add', '--'].concat(files);
      }
      const r = await gitExec(repo.root, args);
      if (!r.ok) return fail(r.error);
      return ok({ path: repo.root, command: 'git ' + args.join(' '), output: r.output.slice(0, 2000) });
    }
    case 'git-commit': {
      const repo = gitRepoRoot(p.path);
      if (!repo.ok) return fail(repo.error);
      const msg = policy.validateCommitMessage(p.message);
      if (!msg.ok) return fail(msg.error);
      const before = await snapshotRepoState(repo.root, 'git-commit');
      const staged = await gitExec(repo.root, ['diff', '--cached', '--quiet']);
      // diff --cached --quiet exits 1 when something is staged.
      const r = await gitExec(repo.root, ['commit', '-m', msg.message]);
      if (!r.ok) return fail(r.error);
      return ok({ path: repo.root, command: 'git commit', output: r.output.slice(0, 2000), headBefore: before.head, checkpointIds: before.checkpointIds, checkpointFiles: before.files });
    }
    case 'git-branch-create': {
      const repo = gitRepoRoot(p.path);
      if (!repo.ok) return fail(repo.error);
      if (!policy.isValidBranchName(p.branch)) return fail('Invalid branch name. Use letters, digits, . _ / - only; no leading "-" or "/", no "..".');
      const r = await gitExec(repo.root, ['checkout', '-b', String(p.branch)]);
      if (!r.ok) return fail(r.error);
      return ok({ path: repo.root, branch: String(p.branch), output: r.output.slice(0, 2000) });
    }
    case 'git-checkout': {
      const repo = gitRepoRoot(p.path);
      if (!repo.ok) return fail(repo.error);
      if (!policy.isValidBranchName(p.branch)) return fail('Invalid branch name. Use letters, digits, . _ / - only; no leading "-" or "/", no "..".');
      const r = await gitExec(repo.root, ['checkout', String(p.branch)]);
      if (!r.ok) return fail(r.error);
      return ok({ path: repo.root, branch: String(p.branch), output: r.output.slice(0, 2000) });
    }
    case 'git-merge': {
      const repo = gitRepoRoot(p.path);
      if (!repo.ok) return fail(repo.error);
      if (!policy.isValidBranchName(p.branch)) return fail('Invalid branch name. Use letters, digits, . _ / - only; no leading "-" or "/", no "..".');
      const before = await snapshotRepoState(repo.root, 'git-merge');
      const r = await gitExec(repo.root, ['merge', '--no-ff', '-m', 'Merge branch ' + String(p.branch), String(p.branch)]);
      const combined = (r.output || '') + ' ' + (r.error || '');
      if (combined.includes('CONFLICT')) {
        // Never auto-resolve: report the conflict and stop.
        const st = await gitExec(repo.root, ['status', '--porcelain']);
        const conflicted = [];
        if (st.ok) {
          for (const line of st.output.split(/\r?\n/)) {
            if (/^(UU|AA|DU|UD|AU|UA) /.test(line)) conflicted.push(line.slice(3).trim());
          }
        }
        if (!conflicted.length) {
          const m = combined.match(/CONFLICT[^:]*: Merge conflict in ([^\s]+)/g);
          if (m) m.forEach((x) => conflicted.push(x.replace(/^CONFLICT[^:]*: Merge conflict in /, '')));
        }
        return { ok: false, error: 'Merge conflict in ' + (conflicted.length ? conflicted.join(', ') : 'unknown files') + '. DevDeck never auto-resolves conflicts — resolve them in your editor, then commit.', conflictedFiles: conflicted, headBefore: before.head, checkpointIds: before.checkpointIds };
      }
      if (!r.ok) return fail(r.error);
      return ok({ path: repo.root, branch: String(p.branch), output: r.output.slice(0, 2000), headBefore: before.head, checkpointIds: before.checkpointIds, checkpointFiles: before.files });
    }
    // ---- v1.2.0: GitHub (real REST API, src/github.js) ----
    case 'github-list-repos': {
      try { const repos = await githubClient().listRepos(); return ok({ repos }); }
      catch (err) { return fail(err); }
    }
    case 'github-list-issues': {
      try { const issues = await githubClient().listIssues(p.owner, p.repo); return ok({ owner: p.owner, repo: p.repo, issues }); }
      catch (err) { return fail(err); }
    }
    case 'github-list-prs': {
      try { const prs = await githubClient().listPRs(p.owner, p.repo); return ok({ owner: p.owner, repo: p.repo, pullRequests: prs }); }
      catch (err) { return fail(err); }
    }
    case 'github-create-issue': {
      try { const issue = await githubClient().createIssue(p.owner, p.repo, p.title, p.body); return ok({ issue }); }
      catch (err) { return fail(err); }
    }
    case 'github-comment-issue': {
      try { const comment = await githubClient().commentOnIssue(p.owner, p.repo, p.number, p.body); return ok({ comment }); }
      catch (err) { return fail(err); }
    }
    case 'github-pr-diff': {
      try { const pr = await githubClient().getPRDiff(p.owner, p.repo, p.number); return ok(pr); }
      catch (err) { return fail(err); }
    }
    // ---- v1.2.0: web fetch as text ----
    case 'web-fetch-text': {
      const url = String(p.url || '').trim();
      const domains = getWebFetchDomains();
      if (!toolsMod.isAllowedDomain(url, domains)) {
        return fail('Web fetch is off for that domain. Allow it in Settings > Web fetch allowlist (currently: ' + (domains.length ? domains.join(', ') : 'none — fetching is off') + ').');
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        const resp = await fetchWithAllowedRedirects(url, { signal: controller.signal, headers: { 'User-Agent': 'DevDeck/' + APP_VERSION } }, domains);
        const html = await resp.text();
        clearTimeout(timer);
        const text = dataTools.stripHtml(html.slice(0, 200000));
        const scan = injectionScan.scan(text);
        if (scan.flagged) logBridgeActivity({ source, action: 'injection-flag', detail: url, result: 'flagged', note: 'Injection scan flagged this page: ' + scan.findings.map((f) => f.label).join('; ') });
        if (!resp.ok) return { ok: false, error: 'HTTP ' + resp.status + ' from ' + url, url, status: resp.status, text: text.slice(0, 20000), injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null };
        return ok({ url, status: resp.status, text: text.slice(0, 20000), injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null });
      } catch (err) {
        if (err && err.name === 'AbortError') return fail('Fetching that URL timed out after 10 seconds.');
        return fail('Could not fetch that URL: ' + err.message);
      }
    }
    // ---- v1.2.0: data tools ----
    case 'json-parse': {
      try {
        const v = JSON.parse(String(p.text || ''));
        return ok({ valid: true, type: Array.isArray(v) ? 'array' : typeof v, value: v });
      } catch (err) { return fail('Invalid JSON: ' + err.message); }
    }
    case 'json-query': {
      let v;
      try { v = JSON.parse(String(p.text || '')); } catch (err) { return fail('Invalid JSON: ' + err.message); }
      const q = dataTools.jsonQuery(v, p.path);
      if (!q.ok) return fail(q.error);
      return ok({ path: String(p.path), value: q.value });
    }
    case 'yaml-parse': {
      const r = dataTools.yamlParse(p.text);
      if (!r.ok) return fail(r.error);
      return ok({ valid: true, value: r.value });
    }
    case 'csv-analyze': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      let content;
      try {
        if (fs.statSync(real).size > 200000) return fail('CSV is too large to analyse in DevDeck (over 200 KB).');
        content = fs.readFileSync(real, 'utf8');
      } catch (err) { return fail('Could not read that file: ' + err.message); }
      const r = dataTools.csvAnalyze(content);
      if (!r.ok) return fail(r.error);
      return ok({ path: real, rows: r.rows, cols: r.cols, headers: r.headers, columns: r.columns });
    }
    case 'image-info': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      let buf;
      try {
        // Header bytes only — never load a whole image to measure it.
        const fd = fs.openSync(real, 'r');
        try { buf = Buffer.alloc(65536); const n = fs.readSync(fd, buf, 0, buf.length, 0); buf = buf.subarray(0, n); }
        finally { fs.closeSync(fd); }
      } catch (err) { return fail('Could not read that file: ' + err.message); }
      const r = dataTools.imageInfo(buf);
      if (!r.ok) return fail(r.error);
      return ok({ path: real, ...r });
    }
    case 'hash-file': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      try {
        const hash = await new Promise((resolveHash, rejectHash) => {
          const h = crypto.createHash('sha256');
          const stream = fs.createReadStream(real);
          stream.on('data', (chunk) => h.update(chunk));
          stream.on('end', () => resolveHash(h.digest('hex')));
          stream.on('error', rejectHash);
        });
        return ok({ path: real, algorithm: 'sha256', hash });
      } catch (err) { return fail('Could not hash that file: ' + err.message); }
    }
    case 'base64-encode': return ok({ text: String(p.text || ''), encoded: Buffer.from(String(p.text || ''), 'utf8').toString('base64') });
    case 'base64-decode': {
      const s = String(p.text || '').trim();
      if (!/^[A-Za-z0-9+/=]*$/.test(s) || s.length % 4 !== 0) return fail('That does not look like base64 text.');
      try { return ok({ text: s, decoded: Buffer.from(s, 'base64').toString('utf8') }); }
      catch (err) { return fail('Could not decode that base64 text: ' + err.message); }
    }
    case 'url-encode': return ok({ text: String(p.text || ''), encoded: encodeURIComponent(String(p.text || '')) });
    case 'url-decode': {
      try { return ok({ text: String(p.text || ''), decoded: decodeURIComponent(String(p.text || '')) }); }
      catch (err) { return fail('Could not decode that URL text: ' + err.message); }
    }
    case 'uuid-generate': return ok({ uuid: crypto.randomUUID() });
    case 'random-password': {
      const len = Math.min(128, Math.max(8, Math.floor(Number(p.length) || 16)));
      const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%^&*';
      let out = '';
      const bytes = crypto.randomBytes(len);
      for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
      return ok({ length: len, password: out, note: 'Generated with crypto.randomBytes. Copy it now — DevDeck does not store it.' });
    }
    case 'process-kill': {
      const wanted = String(p.name || '').trim().toLowerCase();
      if (!policy.isAllowedKillProcess(wanted)) {
        return fail('DevDeck only kills allowlisted processes (' + policy.ALLOWED_KILL_PROCESSES.join(', ') + '). It never kills system processes or browsers.');
      }
      const cmd = process.platform === 'win32' ? ['taskkill', '/F', '/IM', wanted] : ['pkill', '-x', wanted];
      return new Promise((resolve) => {
        execFile(cmd[0], cmd.slice(1), { timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
          if (err) return resolve(fail('Could not kill "' + wanted + '": ' + String(stderr || err.message || '').slice(0, 300)));
          resolve(ok({ process: wanted, output: String(stdout || '').slice(0, 500) }));
        });
      });
    }
    case 'env-inspect': {
      return ok({ variables: Object.keys(process.env).sort(), count: Object.keys(process.env).length, note: 'Names only — values are never returned by this tool.' });
    }
    case 'env-var-get': {
      const varName = String(p.name || '').trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) return fail('Invalid environment variable name.');
      if (!(varName in process.env)) return fail('Environment variable "' + varName + '" is not set.');
      if (!policy.isSafeEnvVar(varName)) return ok({ name: varName, value: '[REDACTED]', note: 'Only safe variables (' + policy.SAFE_ENV_VARS.join(', ') + ') return a value. This one is redacted.' });
      return ok({ name: varName, value: process.env[varName] });
    }
    case 'uptime': {
      return ok({ systemUptimeSeconds: Math.floor(os.uptime()), systemUptimeHours: Math.round(os.uptime() / 3600 * 10) / 10, devDeckUptimeSeconds: Math.floor(process.uptime()) });
    }
    case 'memory-usage': {
      const total = os.totalmem();
      const free = os.freemem();
      return ok({ totalBytes: total, freeBytes: free, usedBytes: total - free, totalGB: (total / 1e9).toFixed(1), freeGB: (free / 1e9).toFixed(1), usedPercent: Math.round((total - free) / total * 100) });
    }
    case 'cpu-usage': {
      const cpus = os.cpus();
      return ok({ model: cpus.length ? cpus[0].model : 'unknown', cores: cpus.length, loadAverage1m: os.loadavg()[0], loadAverage5m: os.loadavg()[1], loadAverage15m: os.loadavg()[2] });
    }
    case 'file-watch-info': {
      const tasks = readStore().scheduledTasks || [];
      return ok({ watchedPaths: [], scheduledTasks: tasks, note: 'DevDeck has no live file watcher. This lists the scheduled routines (their folders/paths, if any) so you can see what DevDeck will run — nothing is watched in real time.' });
    }
    case 'clipboard-read': {
      if (process.platform !== 'win32') return fail('Clipboard read uses PowerShell Get-Clipboard and only works on Windows. This build is running on ' + process.platform + '.');
      return new Promise((resolve) => {
        exec('powershell -NoProfile -Command "Get-Clipboard -Raw"', { timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
          if (err) return resolve(fail('Could not read the clipboard: ' + String(stderr || err.message || '').slice(0, 300)));
          resolve(ok({ text: String(stdout || '').slice(0, 20000) }));
        });
      });
    }
    case 'run-tests': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      const timeoutSec = Math.min(300, Math.max(5, Math.floor(Number(p.timeout) || 60)));
      let command = null;
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
        if (pkg.scripts && pkg.scripts.test) command = process.platform === 'win32' ? 'npm test' : 'npm test';
      } catch {}
      if (!command) {
        const hasPytest = fs.existsSync(path.join(root, 'pytest.ini')) || fs.existsSync(path.join(root, 'pyproject.toml')) ||
          fs.readdirSync(root).some((f) => /^test_.*\.py$/.test(f) || /^.*_test\.py$/.test(f));
        if (hasPytest) command = 'python -m pytest -q';
      }
      if (!command) return fail('No test script found in that folder (no package.json "test" script and no pytest files).');
      return new Promise((resolve) => {
        exec(command, { timeout: timeoutSec * 1000, maxBuffer: 1024 * 1024, cwd: root, windowsHide: true }, (err, stdout, stderr) => {
          const out = String((stdout || '') + (stderr || '')).slice(0, 4000);
          let passed = null;
          let failed = null;
          const mPass = out.match(/(\d+) passing/);
          const mFail = out.match(/(\d+) failing/);
          const mPy = out.match(/(\d+) passed(?:, (\d+) failed)?/);
          if (mPass) passed = Number(mPass[1]);
          if (mFail) failed = Number(mFail[1]);
          if (mPy) { if (passed == null) passed = Number(mPy[1]); if (mPy[2] != null && failed == null) failed = Number(mPy[2]); }
          if (err && err.killed) return resolve(fail('Tests timed out after ' + timeoutSec + ' seconds.'));
          const countsNote = passed == null ? 'DevDeck could not parse pass/fail counts from the output — read the output above.' : undefined;
          if (err) return resolve({ ok: false, error: 'Tests failed (exit code ' + err.code + ').', path: root, command, exitCode: err.code, passed, failed, output: out, note: countsNote });
          resolve(ok({ path: root, command, exitCode: 0, passed, failed, output: out, note: countsNote }));
        });
      });
    }
    case 'diff-files': {
      const a = resolvePath(p.path);
      const checkA = checkAllowed(a);
      if (!checkA.ok) return checkA;
      const b = resolvePath(p.other);
      const checkB = checkAllowed(b);
      if (!checkB.ok) return checkB;
      let ca;
      let cb;
      try {
        if (fs.statSync(checkA.resolved || a).size > 200000 || fs.statSync(checkB.resolved || b).size > 200000) return fail('Files are too large to diff in DevDeck (over 200 KB).');
        ca = fs.readFileSync(checkA.resolved || a, 'utf8');
        cb = fs.readFileSync(checkB.resolved || b, 'utf8');
      } catch (err) { return fail('Could not read one of the files: ' + err.message); }
      const d = dataTools.diffLines(ca, cb);
      return ok({ path: checkA.resolved || a, other: checkB.resolved || b, addedCount: d.addedCount, removedCount: d.removedCount, sameLines: d.same, added: d.added.slice(0, 100), removed: d.removed.slice(0, 100) });
    }
    case 'zip-create': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      const parent = path.dirname(real);
      const base = path.basename(real);
      const toRaw = String(p.to || '').trim();
      // v1.8.0: the output path and the archived name are passed as
      // argv to zip/tar — a value starting with '-' would be parsed
      // as an option. Refuse both.
      if (toRaw.startsWith('-')) return fail('Refused archive path "' + toRaw + '": it starts with "-" and would be read as a command option.');
      if (base.startsWith('-')) return fail('Refused to archive "' + base + '": a name starting with "-" would be read as a command option by zip/tar.');
      const toResolved = toRaw ? resolvePath(toRaw) : null;
      let checkedOut = null;
      if (toRaw) {
        const checkTo = checkAllowed(toResolved);
        if (!checkTo.ok) return checkTo;
        // Write to the CHECKED path: a relative `to` used to be
        // resolved against the process cwd for the check but
        // against the archive's parent folder for the write.
        checkedOut = checkTo.resolved || toResolved;
      }
      const zipOut = checkedOut || (real + '.zip');
      const tarOut = checkedOut || (real + '.tar.gz');
      if (fs.existsSync(zipOut) || (!checkedOut && fs.existsSync(tarOut))) {
        return fail('Archive already exists: ' + (fs.existsSync(zipOut) ? zipOut : tarOut) + '. DevDeck will not overwrite it — delete it or choose another name.');
      }
      return new Promise((resolve) => {
        execFile('zip', ['-qr', zipOut, base], { cwd: parent, timeout: 30000, windowsHide: true }, (zipErr) => {
          if (!zipErr) return resolve(ok({ path: real, archive: zipOut, format: 'zip' }));
          // zip binary missing (or failed): fall back to tar, honestly.
          execFile('tar', ['-czf', tarOut, '-C', parent, base], { timeout: 30000, windowsHide: true }, (tarErr, _so, tarStderr) => {
            if (tarErr) {
              if (String(tarErr.message || '').includes('ENOENT')) return resolve(fail('Neither the "zip" nor the "tar" binary is available on this PC, so DevDeck cannot create an archive. Install zip (Windows: e.g. via winget) and try again.'));
              return resolve(fail('Archive failed: ' + String(tarStderr || tarErr.message || '').slice(0, 300)));
            }
            resolve(ok({ path: real, archive: tarOut, format: 'tar.gz', note: 'The "zip" binary was not available, so DevDeck created a .tar.gz with tar instead.' }));
          });
        });
      });
    }
    case 'apply-patch': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      let original;
      try { original = fs.readFileSync(real, 'utf8'); } catch (err) { return fail('Could not read that file: ' + err.message); }
      const checkpointId = snapshotCheckpoint(real, 'apply-patch');
      const patchText = String(p.patch || '');
      if (!patchText.includes('@@')) return fail('That does not look like a unified diff (no @@ hunks found).');
      // Prefer the system patch binary; fall back to the built-in applier.
      return new Promise((resolve) => {
        const tmpPatch = path.join(os.tmpdir(), 'devdeck-patch-' + crypto.randomBytes(6).toString('hex') + '.diff');
        fs.writeFileSync(tmpPatch, patchText, 'utf8');
        execFile('patch', [real, tmpPatch], { timeout: 15000, windowsHide: true }, (patchErr, stdout, stderr) => {
          try { fs.rmSync(tmpPatch, { force: true }); } catch {}
          if (!patchErr) {
            return resolve(ok({ path: real, method: 'patch-binary', checkpointId, output: String(stdout || '').slice(0, 1000) }));
          }
          if (!String(patchErr.message || '').includes('ENOENT')) {
            // patch ran and refused the diff — report its reason, do not half-apply.
            return resolve(fail('The patch binary refused this diff: ' + String(stderr || patchErr.message || '').slice(0, 400) + ' The file was not changed (checkpoint ' + checkpointId + ').'));
          }
          const r = dataTools.applySimplePatch(original, patchText);
          if (!r.ok) return resolve(fail(r.error + ' The file was not changed (checkpoint ' + checkpointId + ').'));
          fs.writeFileSync(real, r.content, 'utf8');
          resolve(ok({ path: real, method: 'built-in-applier', checkpointId, note: 'The "patch" binary was not available, so DevDeck applied the diff with its built-in simple applier.' }));
        });
      });
    }
    case 'timer-set': {
      const seconds = Math.floor(Number(p.seconds));
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 86400) return fail('Timer seconds must be between 1 and 86400.');
      const label = String(p.label || '').trim().slice(0, 200);
      if (!label) return fail('Give the timer a label.');
      const id = 'timer-' + crypto.randomBytes(4).toString('hex');
      const timer = { id, label, seconds, dueAt: Date.now() + seconds * 1000, fired: false };
      timers.push(timer);
      if (timers.length > 50) timers = timers.slice(-50);
      setTimeout(() => {
        timer.fired = true;
        logBridgeActivity({ source: source || 'assistant', action: 'timer-fired', detail: label, result: 'ok', note: 'Timer "' + label + '" fired after ' + seconds + 's.' });
      }, seconds * 1000);
      return ok({ id, label, seconds, dueAt: new Date(timer.dueAt).toISOString() });
    }
    case 'list-timers': {
      return ok({ timers: listTimers(), note: 'Timers live only while DevDeck runs — a restart clears them.' });
    }
    // ---- v1.5.0: developer-features pack, Wave 1 ----
    case 'review-pr': {
      try {
        const pr = await githubClient().getPRDiff(p.owner, p.repo, p.number);
        const parsed = prReview.parseDiff(pr.diff);
        if (!parsed.ok) return fail(parsed.error);
        return ok({
          owner: pr.owner, repo: pr.repo, number: pr.number,
          files: parsed.files, stats: parsed.stats, diffBytes: String(pr.diff || '').length,
          note: 'Read-only review scaffold. To post a review comment, use github-comment-issue — it always asks for approval and shows the exact text first. This tool never approves or merges a PR.'
        });
      } catch (err) { return fail(err); }
    }
    case 'read-log': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const real = check.resolved || resolved;
      let content;
      try {
        if (fs.statSync(real).size > 200000) return fail('File is too large to read in DevDeck (over 200 KB).');
        content = fs.readFileSync(real, 'utf8');
      } catch (err) { return fail('Could not read that file: ' + err.message); }
      // Logs are untrusted input: injection-scanned like any file
      // read, and the warning rides along with the result.
      const scan = injectionScan.scan(content);
      if (scan.flagged) {
        logBridgeActivity({ source, action: 'injection-flag', detail: real, result: 'flagged', note: 'Injection scan flagged this log: ' + scan.findings.map((f) => f.label).join('; ') });
      }
      const n = Math.min(1000, Math.max(1, Math.floor(Number(p.lines) || 100)));
      const tail = dataTools.tailLines(content, n);
      const refs = dataTools.extractFileRefs(tail.lines.map((l) => l.text).join('\n'));
      return ok({ path: real, totalLines: tail.totalLines, lines: tail.lines, refs, injectionWarning: scan.flagged ? { severity: scan.severity, findings: scan.findings } : null });
    }
    case 'search-code': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      const pattern = String(p.pattern || '');
      if (!pattern) return fail('Give a regex pattern to search for.');
      let regex;
      try { regex = new RegExp(pattern); } catch (err) { return fail('That is not a valid regex: ' + err.message); }
      const context = p.context == null || isNaN(Number(p.context)) ? 3 : Math.min(10, Math.max(0, Math.floor(Number(p.context))));
      const exts = String(p.extensions || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      const matches = [];
      const deadline = Date.now() + 10000;
      let timedOut = false;
      (function walk(dir, depth) {
        if (matches.length >= 200 || timedOut || depth > 5) return;
        let entries;
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (matches.length >= 200 || timedOut) return;
          const full = path.join(dir, e.name);
          if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(full, depth + 1); continue; }
          if (e.isSymbolicLink()) continue;
          if (exts.length) { if (!exts.some((x) => e.name.toLowerCase().endsWith(x))) continue; }
          else if (!/\.(js|jsx|ts|tsx|mjs|cjs|json|py|rb|go|rs|java|cs|php|css|html|md|txt|yml|yaml|toml|sh|ps1|lua)$/i.test(e.name)) continue;
          let content;
          try {
            const st = fs.statSync(full);
            if (st.size > 100000) continue;
            content = fs.readFileSync(full, 'utf8');
          } catch { continue; }
          const found = dataTools.matchRegexLines(content, regex, context);
          for (const m of found.matches) {
            matches.push({ path: full, line: m.line, text: m.text, contextBefore: m.contextBefore, contextAfter: m.contextAfter });
            if (matches.length >= 200) return;
          }
          if (Date.now() > deadline) { timedOut = true; return; }
        }
      })(root, 0);
      return ok({ path: root, pattern, matches: matches.slice(0, 200), timedOut, note: timedOut ? 'Search stopped after 10 seconds — the results below are partial.' : undefined });
    }
    case 'preview-changes': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      const changes = Array.isArray(p.changes) ? p.changes : [];
      if (!changes.length) return fail('Give at least one change ({ path, patch }).');
      const preview = devWorkflows.assemblePreview(changes);
      // Dry-run each patch against the real file: a patch whose
      // context does not match is marked invalid, so the preview
      // never shows a change that cannot apply. Nothing is written.
      for (const f of preview.files) {
        if (!f.valid) continue;
        const full = path.isAbsolute(f.path) ? f.path : path.join(root, f.path);
        const fc = checkAllowed(full);
        if (!fc.ok) { f.valid = false; f.error = fc.error; continue; }
        f.path = fc.resolved || full;
        let original;
        try { original = fs.readFileSync(f.path, 'utf8'); } catch (err) { f.valid = false; f.error = 'Could not read that file: ' + err.message; continue; }
        const r = dataTools.applySimplePatch(original, f.patch);
        if (!r.ok) { f.valid = false; f.error = r.error; }
      }
      preview.valid = preview.files.every((f) => f.valid);
      return ok({ path: root, files: preview.files, valid: preview.valid, combined: preview.combined, note: 'Preview only — nothing was changed. Apply each file with apply-patch (approval-gated, checkpoint first); a failed patch stops the batch, and restoring every checkpoint from the batch undoes it.' });
    }
    case 'lint-run': {
      const resolved = resolvePath(p.path);
      const check = checkAllowed(resolved);
      if (!check.ok) return check;
      const root = check.resolved || resolved;
      let names;
      try { names = fs.readdirSync(root); } catch (err) { return fail('Could not list that folder: ' + err.message); }
      let pyproject = '';
      try { pyproject = fs.readFileSync(path.join(root, 'pyproject.toml'), 'utf8'); } catch {}
      const detected = devWorkflows.detectLinter(names, pyproject);
      if (!detected) return fail('No linter or formatter is configured in that project (looked for ESLint, Prettier, Ruff, Black, flake8, gofmt configs). DevDeck never installs one — add the project\'s own config and try again.');
      const mode = String(p.mode || 'lint').toLowerCase();
      if (mode !== 'lint' && mode !== 'format') return fail('lint-run mode must be "lint" or "format".');
      const cmd = devWorkflows.lintCommand(detected.linter, mode, '.');
      if (cmd.error) return fail(cmd.error);
      // Format mode rewrites files: checkpoint up to 20 files the
      // linter may touch first, so the whole format can be undone.
      let checkpointIds = [];
      if (mode === 'format') {
        const exts = devWorkflows.linterExtensions(detected.linter);
        (function walk(dir, depth) {
          if (checkpointIds.length >= 20 || depth > 3) return;
          let entries;
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const e of entries) {
            if (checkpointIds.length >= 20) return;
            const full = path.join(dir, e.name);
            if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(full, depth + 1); continue; }
            if (e.isSymbolicLink()) continue;
            if (exts.some((x) => e.name.toLowerCase().endsWith(x))) {
              const id = snapshotCheckpoint(full, 'lint-run-format');
              if (id) checkpointIds.push(id);
            }
          }
        })(root, 0);
      }
      return new Promise((resolve) => {
        execFile(cmd.binary, cmd.args, { cwd: root, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
          const out = String((stdout || '') + (stderr || '')).slice(0, 8000);
          if (err && err.code === 'ENOENT') return resolve(fail('The ' + detected.linter + ' binary was not found on this PC. DevDeck never installs tooling — install it in the project and try again.'));
          if (err && err.killed) return resolve(fail('Lint timed out after 60 seconds.'));
          // A linter exits non-zero when it FINDS violations — that
          // is a result, not a failure, so it comes back ok:true.
          resolve(ok({
            path: root, linter: detected.linter, config: detected.config, mode,
            command: cmd.binary + ' ' + cmd.args.join(' '), exitCode: err ? err.code : 0, output: out,
            checkpointIds: mode === 'format' ? checkpointIds : undefined,
            note: mode === 'lint'
              ? 'A non-zero exit code means violations were found — read the output above.'
              : 'Files were rewritten; restore the checkpoints to undo (' + checkpointIds.length + ' snapshotted).'
          }));
        });
      });
    }
    case 'api-request': {
      const url = String(p.url || '').trim();
      const domains = getWebFetchDomains();
      if (!toolsMod.isAllowedDomain(url, domains)) {
        return fail('API requests are off for that domain. Allow it in Settings > Web fetch allowlist (currently: ' + (domains.length ? domains.join(', ') : 'none — requests are off') + ').');
      }
      const method = String(p.method || 'GET').toUpperCase();
      let headers = {};
      if (p.headers && typeof p.headers === 'object' && !Array.isArray(p.headers)) headers = p.headers;
      const client = apiRequest.createApiClient({
        // v1.8.0: every redirect hop is re-checked against the same
        // allowlist as the first URL (SSRF guard, see api-request.js).
        isAllowedUrl: (u) => toolsMod.isAllowedDomain(u, domains)
      });
      let resp;
      try { resp = await client.request({ method, url, headers, body: p.body }); }
      catch (err) { return fail(err); }
      // History is best-effort: a failed write never fails the
      // request itself. Auth headers are redacted before storage.
      let historySaved = false;
      try {
        const base = getPcSettings().allowedFolders[0];
        if (base) {
          const dir = path.join(base, '.devdeck');
          fs.mkdirSync(dir, { recursive: true });
          const file = path.join(dir, 'api-history.json');
          let history = [];
          try { history = JSON.parse(fs.readFileSync(file, 'utf8')); if (!Array.isArray(history)) history = []; } catch {}
          history = apiRequest.appendHistory(history, { time: new Date().toISOString(), method, url, headers, body: typeof p.body === 'string' ? p.body : undefined, status: resp.status });
          fs.writeFileSync(file, JSON.stringify(history, null, 2), 'utf8');
          historySaved = true;
        }
      } catch {}
      return ok({ method, url, status: resp.status, headers: resp.headers, body: resp.body, truncated: resp.truncated, durationMs: resp.durationMs, historySaved, note: 'Auth headers are redacted from the history file. History lives in .devdeck/api-history.json in your first allowed folder — read it with read-file to replay a request.' });
    }
    default:
      return fail('Unknown PC action: ' + name + '. Supported: system-info, list-files, folder-tree, search-files, search-content, read-file, write-file, append-file, create-folder, delete-file, rename-file, copy-file, move-file, file-info, create-note, git-status, git-log, git-diff, git-branch, git-add, git-commit, git-branch-create, git-checkout, git-merge, date-time, calculator, process-list, disk-usage, screen-list, focus-window, open-app, open-path, run-command, web-fetch, web-check, web-fetch-text, memory-search, notes-search, memory-add, checkpoint-list, checkpoint-restore, github-list-repos, github-list-issues, github-list-prs, github-create-issue, github-comment-issue, github-pr-diff, json-parse, json-query, yaml-parse, csv-analyze, image-info, hash-file, base64-encode, base64-decode, url-encode, url-decode, uuid-generate, random-password, process-kill, env-inspect, env-var-get, uptime, memory-usage, cpu-usage, file-watch-info, clipboard-read, run-tests, diff-files, zip-create, apply-patch, timer-set, list-timers, review-pr, read-log, search-code, preview-changes, lint-run, api-request.');
  }
}

// --- IPC: built-in DevDeck Assistant (thin wrappers over the single path) ---
handleIpc('pc:get-info', () => executePcAction('system-info', {}, 'assistant'));
handleIpc('pc:get-settings', () => ok(getPcSettings()));
handleIpc('pc:set-settings', async (_event, next) => {
  const store = readStore();
  const current = getPcSettings();
  const mergedApprovals = next && next.approvals && typeof next.approvals === 'object'
    ? Object.assign({}, getApprovals(), next.approvals) : getApprovals();
  const updated = {
    allowedFolders: Array.isArray(next && next.allowedFolders)
      ? next.allowedFolders.map((f) => String(f)).filter(Boolean) : current.allowedFolders,
    allowShell: next && typeof next.allowShell === 'boolean' ? next.allowShell : current.allowShell,
    approvals: {
      read: validApproval(mergedApprovals.read, 'allow'),
      edit: validApproval(mergedApprovals.edit, 'ask'),
      run: validApproval(mergedApprovals.run, 'ask'),
      network: validApproval(mergedApprovals.network, 'deny'),
      appControl: validApproval(mergedApprovals.appControl, 'ask')
    },
    sandboxMode: next && sandboxMod.isValidMode(next.sandboxMode) ? next.sandboxMode : current.sandboxMode,
    allowedApps: Array.isArray(next && next.allowedApps)
      ? next.allowedApps.map((a) => String(a).toLowerCase()).filter((a) => Object.prototype.hasOwnProperty.call(policy.ALLOWED_APPS, a))
      : current.allowedApps
  };
  const widening = security.pcSettingsWidening(
    { ...current, approvals: getApprovals() },
    { ...updated, approvals: updated.approvals }
  );
  if (widening.length && !(await confirmNative('Widen PC Access?', widening.join('\n')))) {
    return fail('Cancelled in the native confirmation dialog. PC Access settings unchanged.');
  }
  store.pcSettings = updated;
  if (!writeStore(store)) return fail('Could not save PC Access settings.');
  return ok({ settings: { ...updated, blockedPaths: blockedPaths(), approvals: getApprovals() } });
});
handleIpc('pc:choose-folder', async () => {
  if (!mainWindow) return fail('No window is open.');
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths.length) return ok({ canceled: true });
  return ok({ folder: result.filePaths[0] });
});
handleIpc('pc:list-dir', (_e, dir) => executePcAction('list-files', { path: dir }, 'assistant'));
handleIpc('pc:read-file', (_e, file) => executePcAction('read-file', { path: file }, 'assistant'));
handleIpc('pc:write-file', (_e, file, content) => executePcAction('write-file', { path: file, content }, 'assistant'));
handleIpc('pc:create-folder', (_e, folder) => executePcAction('create-folder', { path: folder }, 'assistant'));
handleIpc('pc:delete-path', (_e, target) => executePcAction('delete-path', { path: target }, 'assistant'));
handleIpc('pc:open-path', (_e, target) => executePcAction('open-path', { path: target }, 'assistant'));
handleIpc('pc:open-app', (_e, appName) => executePcAction('open-app', { app: appName }, 'assistant'));
handleIpc('pc:run-command', (_e, command) => executePcAction('run-command', { command }, 'assistant'));

// --- v1.1 IPC: tools + screen (thin wrappers over the single path) ---
handleIpc('tools:list', () => ok({ tools: toolsMod.list() }));
handleIpc('tools:execute', async (_e, toolId, args) => {
  const tool = toolsMod.get(String(toolId || ''));
  if (!tool) return fail('Unknown tool: ' + toolId + '. Open the Tools view to see all ' + toolsMod.list().length + ' tools.');
  if (tool.execution === 'local') return fail('"' + tool.id + '" is a local tool — it runs in the DevDeck window, not through the main process.');
  const validated = toolsMod.validateArgs(tool, args || {});
  if (!validated.ok) return fail(validated.error);
  const mapped = toolsMod.mapToAction(tool, validated.args);
  if (!mapped) return fail('Tool "' + tool.id + '" has no PC action.');
  return executePcAction(mapped.action, mapped.params, 'assistant');
});
handleIpc('screen:list', (_e, type) => executePcAction('screen-list', { type: type || 'all' }, 'assistant'));
handleIpc('screen:focus', (_e, name) => executePcAction('focus-window', { name }, 'assistant'));

// --- v2 IPC: memory, checkpoints, MCP test ---
handleIpc('memory:get', () => ok({ memory: readMemory('memory'), user: readMemory('user') }));
handleIpc('memory:set', (_event, kind, content) => {
  try {
    const file = memoryFile(kind === 'user' ? 'user' : 'memory');
    fs.writeFileSync(file, String(content == null ? '' : content), 'utf8');
    return ok({ kind: kind === 'user' ? 'user' : 'memory' });
  } catch (err) { return fail('Could not save memory: ' + err.message); }
});
handleIpc('memory:delete-line', (_event, kind, index) => {
  const file = memoryFile(kind === 'user' ? 'user' : 'memory');
  const lines = readMemory(kind === 'user' ? 'user' : 'memory').split(/\r?\n/);
  const i = Number(index);
  if (!Number.isInteger(i) || i < 0 || i >= lines.length) return fail('No memory entry at that line.');
  const removed = lines.splice(i, 1);
  try { fs.writeFileSync(file, lines.join('\n'), 'utf8'); }
  catch (err) { return fail('Could not save memory: ' + err.message); }
  return ok({ removed: removed[0] || '' });
});
handleIpc('checkpoint:list', () => ok({ checkpoints: listCheckpoints() }));
handleIpc('checkpoint:restore', (_event, id) => executePcAction('checkpoint-restore', { id: String(id || '') }, 'assistant'));
handleIpc('mcp:test-server', async (_event, server) => {
  const configuredGate = configuredMcpServer(server);
  if (configuredGate && !(await confirmNative('Run MCP server?', 'DevDeck will start the MCP server "' + configuredGate.name + '" (' + configuredGate.command + ' --help) to test it.'))) {
    return fail('Cancelled in the native confirmation dialog. MCP server was not started.');
  }
  return new Promise((resolve) => {
    const configured = configuredMcpServer(server);
    if (!configured) return resolve(fail('That MCP server is not configured in Settings > MCP servers. Add it there first.'));
    const cmd = String(configured.command || '').trim();
    if (!cmd) return resolve(fail('No MCP server command was given.'));
    const args = Array.isArray(configured.args) ? configured.args.map(String) : [];
    const child = execFile(cmd, args.concat(['--help']), { timeout: 8000, windowsHide: true }, (err, stdout, stderr) => {
      const out = String(stdout || '').slice(0, 2000);
      const errOut = String(stderr || '').slice(0, 2000);
      if (err && err.killed) return resolve(fail('MCP server test timed out after 8s.'));
      resolve(ok({ command: cmd, stdout: out, stderr: errOut, exitCode: err ? err.code : 0, note: 'DevDeck v2 only checks the server starts; full MCP protocol support is a roadmap item — see docs/MCP.md.' }));
    });
    child.on('error', (err) => resolve(fail('Could not start MCP server "' + cmd + '": ' + err.message)));
  });
});

// ---------------------------------------------------------------------------
// DevDeck Bridge — localhost HTTP + WebSocket, 127.0.0.1:49200 only.
// NEVER binds 0.0.0.0. Every /api call needs the pairing token. Pairing
// itself is POST /api/pair with the 6-digit code from Settings > Bridge.
// ---------------------------------------------------------------------------
const BRIDGE_HOST = '127.0.0.1';
const BRIDGE_PORT = 49200;
let bridgeServer = null;
let wsServer = null;
let wsAvailable = false;
let wsClients = new Set();

// Token rotation/revocation must disconnect already-authenticated
// WebSocket clients — otherwise the old token keeps working there
// forever even though HTTP correctly rejects it.
function closeWsClients() {
  for (const client of wsClients) {
    try { client.close(4401, 'Pairing revoked'); } catch {}
  }
  wsClients.clear();
}

function broadcastWs(message) {
  if (!wsServer) return;
  const data = JSON.stringify(message);
  for (const client of wsClients) {
    try { if (client.readyState === 1) client.send(data); } catch {}
  }
}

function getBridgeStatus() {
  const store = readStore();
  const p = pairing.ensurePairing(store);
  const settings = getBridgeSettings();
  // Status only: the pairing code and master token NEVER go to the
  // renderer. Reveal/copy happen through native dialogs in main
  // (bridge:reveal-pairing-code / bridge:copy-token).
  return {
    running: !!bridgeServer,
    host: BRIDGE_HOST,
    port: BRIDGE_PORT,
    url: 'http://' + BRIDGE_HOST + ':' + BRIDGE_PORT,
    wsAvailable,
    allowRemoteCommands: settings.allowRemoteCommands,
    autoApprovePaired: settings.autoApprovePaired,
    allowedOrigins: settings.allowedOrigins,
    deviceId: p.deviceId,
    pairingCodeSet: true,
    codeExpiresAt: p.codeExpiresAt || null,
    codeExpired: pairing.codeExpired(p),
    tokenMasked: pairing.maskToken(p.token),
    tokenEncryptedAtRest: secureKeyAvailable(),
    pairedClients: (p.pairedClients || []).map((c) => ({ id: c.id || null, name: c.name, pairedAt: c.pairedAt })),
    createdAt: p.createdAt
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) { done({ __parseError: true }); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      try {
        const parsedBody = body ? JSON.parse(body) : {};
        // 'null', '5', '"x"', '[...]' are valid JSON but not a
        // request object — handlers must never see them.
        if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) return done({ __parseError: true });
        done(parsedBody);
      } catch { done({ __parseError: true }); }
    });
    req.on('error', () => done({ __parseError: true }));
    req.on('aborted', () => done({ __parseError: true }));
  });
}

function sendJson(res, status, obj) {
  try {
    const data = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
    res.end(data);
  } catch { /* client already gone */ }
}

function bridgeTokenFrom(req, body) {
  const header = req.headers['x-devdeck-token'] || '';
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return String(header || bearer || (body && body.token) || '');
}

async function handleBridgeRequest(req, res) {
  // DNS-rebinding / cross-origin gate for EVERY route, health
  // included: non-local Host, cross-origin Origin, or a browser
  // cross-site fetch is refused before anything else happens.
  if (!security.isLocalBridgeRequest(req.headers, BRIDGE_PORT)) {
    return sendJson(res, 403, { ok: false, error: 'Refused: bridge only accepts local requests (127.0.0.1 Host, no cross-origin calls).' });
  }
  const url = new URL(req.url || '/', 'http://' + BRIDGE_HOST + ':' + BRIDGE_PORT);
  if (req.method === 'GET' && url.pathname === '/health') {
    // Minimal fingerprint: no version, no settings, no service name.
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && url.pathname === '/api/pair') {
    const body = await readJsonBody(req);
    if (body.__parseError) return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' });
    const store = readStore();
    const result = pairing.pairWithCode(store, body.code, body.clientName || body.client || 'Bridge client');
    if (!writeStore(store)) return sendJson(res, 500, { ok: false, error: 'Could not save pairing state.' });
    if (!result.ok) return sendJson(res, 401, result);
    logBridgeActivity({ source: 'bridge', action: 'pair', detail: result.client.name, result: 'ok', note: 'New client paired. Pairing code was rotated.' });
    return sendJson(res, 200, { ok: true, token: result.token, deviceId: result.deviceId, message: 'Paired. Use this token in the X-DevDeck-Token header for bridge commands.' });
  }
  if (!url.pathname.startsWith('/api/')) {
    return sendJson(res, 404, { ok: false, error: 'Unknown bridge route. See README.md, "Bridge Mode".' });
  }

  const body = req.method === 'POST' ? await readJsonBody(req) : {};
  if (body.__parseError) return sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' });

  // Auth: pairing token required for every /api call.
  const store = readStore();
  pairing.ensurePairing(store);
  const identity = pairing.identifyToken(store, bridgeTokenFrom(req, body));
  if (!identity) {
    return sendJson(res, 401, { ok: false, error: 'Missing or incorrect pairing token. Pair first with POST /api/pair and the 6-digit code from Settings > Bridge.' });
  }
  // A paired client can revoke its own per-client token.
  if (req.method === 'POST' && url.pathname === '/api/revoke') {
    if (identity.kind !== 'client') return sendJson(res, 400, { ok: false, error: 'Only a per-client token can revoke itself. Rotate/revoke pairing in DevDeck Settings > Bridge for the master token.' });
    pairing.revokeClient(store, identity.id);
    if (!writeStore(store)) return sendJson(res, 500, { ok: false, error: 'Could not save pairing state.' });
    logBridgeActivity({ source: 'bridge', action: 'revoke-self', detail: identity.name || identity.id, result: 'ok', note: 'Client revoked its own token.' });
    return sendJson(res, 200, { ok: true, message: 'Your pairing token has been revoked.' });
  }
  // Every HTTP bridge caller is a paired external client. The
  // built-in assistant uses IPC, never this socket — a header
  // claiming "assistant" would be trivially spoofable and used to
  // bypass the remote-commands switch.
  const source = 'bridge';

  // v1.1: list the tool registry (metadata only — no handlers, no secrets).
  if (req.method === 'GET' && url.pathname === '/api/tools') {
    return sendJson(res, 200, { ok: true, tools: toolsMod.list(), count: toolsMod.list().length });
  }

  const routeToAction = {
    '/api/system-info': 'system-info',
    '/api/list-files': 'list-files',
    '/api/read-file': 'read-file',
    '/api/write-file': 'write-file',
    '/api/create-folder': 'create-folder',
    '/api/delete-file': 'delete-file',
    '/api/delete-path': 'delete-path',
    '/api/open-app': 'open-app',
    '/api/open-path': 'open-path',
    '/api/run-command': 'run-command',
    // v1.1 tool routes — same single execution path as everything else.
    '/api/folder-tree': 'folder-tree',
    '/api/search-files': 'search-files',
    '/api/search-content': 'search-content',
    '/api/append-file': 'append-file',
    '/api/rename-file': 'rename-file',
    '/api/copy-file': 'copy-file',
    '/api/move-file': 'move-file',
    '/api/file-info': 'file-info',
    '/api/create-note': 'create-note',
    '/api/git-status': 'git-status',
    '/api/git-log': 'git-log',
    '/api/git-diff': 'git-diff',
    '/api/git-branch': 'git-branch',
    '/api/git-add': 'git-add',
    '/api/git-commit': 'git-commit',
    '/api/git-branch-create': 'git-branch-create',
    '/api/git-checkout': 'git-checkout',
    '/api/git-merge': 'git-merge',
    '/api/github-list-repos': 'github-list-repos',
    '/api/github-list-issues': 'github-list-issues',
    '/api/github-list-prs': 'github-list-prs',
    '/api/github-create-issue': 'github-create-issue',
    '/api/github-comment-issue': 'github-comment-issue',
    '/api/github-pr-diff': 'github-pr-diff',
    '/api/web-fetch-text': 'web-fetch-text',
    '/api/json-parse': 'json-parse',
    '/api/json-query': 'json-query',
    '/api/yaml-parse': 'yaml-parse',
    '/api/csv-analyze': 'csv-analyze',
    '/api/image-info': 'image-info',
    '/api/hash-file': 'hash-file',
    '/api/base64-encode': 'base64-encode',
    '/api/base64-decode': 'base64-decode',
    '/api/url-encode': 'url-encode',
    '/api/url-decode': 'url-decode',
    '/api/uuid-generate': 'uuid-generate',
    '/api/random-password': 'random-password',
    '/api/process-kill': 'process-kill',
    '/api/env-inspect': 'env-inspect',
    '/api/env-var-get': 'env-var-get',
    '/api/uptime': 'uptime',
    '/api/memory-usage': 'memory-usage',
    '/api/cpu-usage': 'cpu-usage',
    '/api/file-watch-info': 'file-watch-info',
    '/api/clipboard-read': 'clipboard-read',
    '/api/run-tests': 'run-tests',
    '/api/diff-files': 'diff-files',
    '/api/zip-create': 'zip-create',
    '/api/apply-patch': 'apply-patch',
    '/api/timer-set': 'timer-set',
    '/api/list-timers': 'list-timers',
    '/api/date-time': 'date-time',
    '/api/calculator': 'calculator',
    '/api/process-list': 'process-list',
    '/api/disk-usage': 'disk-usage',
    '/api/screen-list': 'screen-list',
    '/api/focus-window': 'focus-window',
    '/api/web-fetch': 'web-fetch',
    '/api/web-check': 'web-check',
    '/api/memory-search': 'memory-search',
    '/api/notes-search': 'notes-search',
    '/api/memory-add': 'memory-add',
    '/api/checkpoint-list': 'checkpoint-list',
    '/api/checkpoint-restore': 'checkpoint-restore',
    '/api/search-code': 'search-code',
    '/api/read-log': 'read-log',
    '/api/lint-run': 'lint-run',
    '/api/api-request': 'api-request',
    '/api/preview-changes': 'preview-changes',
    '/api/review-pr': 'review-pr'
  };
  let action = routeToAction[url.pathname];
  let params = (body && typeof body === 'object' && !Array.isArray(body)) ? body : {};
  if (url.pathname === '/api/action') {
    action = body.action;
    params = (body.params && typeof body.params === 'object' && !Array.isArray(body.params)) ? body.params : {};
  }
  // v1.1: run a tool by id. The tool is validated against the registry
  // and mapped to its PC action — bridge clients cannot invent actions.
  if (url.pathname === '/api/tool-execute') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST for /api/tool-execute.' });
    const tool = toolsMod.get(String(body.tool || ''));
    if (!tool) return sendJson(res, 400, { ok: false, error: 'Unknown tool: ' + body.tool });
    if (tool.execution === 'local') return sendJson(res, 400, { ok: false, error: '"' + tool.id + '" is a local tool — it runs in the DevDeck window, not through the bridge.' });
    const validated = toolsMod.validateArgs(tool, body.args || {});
    if (!validated.ok) return sendJson(res, 400, { ok: false, error: validated.error });
    const mapped = toolsMod.mapToAction(tool, validated.args);
    const result = await executePcAction(mapped.action, mapped.params, source);
    return sendJson(res, result.ok ? 200 : 400, result);
  }
  if (!action) return sendJson(res, 404, { ok: false, error: 'Unknown bridge action.' });
  if (req.method === 'GET' && action === 'system-info') params = {};
  if (req.method === 'GET' && action !== 'system-info') {
    return sendJson(res, 405, { ok: false, error: 'Use POST for this bridge action.' });
  }
  const result = await executePcAction(action, params, source);
  return sendJson(res, result.ok ? 200 : 400, result);
}

function startBridge() {
  loadBridgeLog();
  bridgeServer = http.createServer((req, res) => {
    handleBridgeRequest(req, res).catch((err) => sendJson(res, 500, { ok: false, error: String(err && err.message ? err.message : err) }));
  });
  // WebSocket on the same localhost server. 'ws' is an optional dependency:
  // HTTP works without it; WS is enabled when the package is installed.
  try {
    const { WebSocketServer } = require('ws');
    // v1.8.0: the token no longer has to travel in the URL query
    // string (logs / shell history). Clients authenticate with the
    // Sec-WebSocket-Protocol subprotocol (`devdeck.<token>`) — the
    // server selects it in the handshake — or with a first-message
    // {type:'auth', token} frame. The ?token= query string still
    // works for older clients, but the docs call it deprecated.
    wsServer = new WebSocketServer({
      server: bridgeServer,
      verifyClient: (info, cb) => {
        if (security.isLocalBridgeRequest(info.req.headers, BRIDGE_PORT)) cb(true);
        else cb(false, 403, 'Forbidden');
      },
      handleProtocols: (protocols) => {
        for (const p of protocols) { if (String(p).startsWith('devdeck.')) return p; }
        return false;
      }
    });
    wsAvailable = true;
    wsServer.on('connection', (socket, req) => {
      const store = readStore();
      pairing.ensurePairing(store);
      const safeSend = (obj) => { try { socket.send(JSON.stringify(obj)); } catch {} };
      const reject = () => {
        safeSend({ ok: false, error: 'Missing or incorrect pairing token.' });
        try { socket.close(4401, 'Unauthorized'); } catch {}
      };
      const accept = () => {
        wsClients.add(socket);
        safeSend({ type: 'hello' });
      };
      let authed = pairing.checkToken(store, pairing.extractWsToken(req));
      if (authed) accept();
      // Unauthenticated sockets get 10 seconds to send their auth
      // frame, then they are closed — no silent lingering.
      const authTimer = setTimeout(() => { if (!authed) { try { socket.close(4401, 'Unauthorized'); } catch {} } }, 10000);
      socket.on('close', () => { clearTimeout(authTimer); wsClients.delete(socket); });
      socket.on('message', async (raw) => {
        let msg = {};
        try { msg = JSON.parse(String(raw)); } catch { safeSend({ ok: false, error: 'Invalid JSON.' }); return; }
        if (!msg || typeof msg !== 'object' || Array.isArray(msg)) { safeSend({ ok: false, error: 'Expected a JSON object.' }); return; }
        if (!authed) {
          // First-message auth frame: {type:'auth', token}. Checked
          // against a FRESH store so a token rotated while this
          // socket sat unauthenticated cannot still get in.
          const fresh = readStore();
          pairing.ensurePairing(fresh);
          if (msg.type === 'auth' && pairing.checkToken(fresh, msg.token)) {
            authed = true;
            accept();
            return;
          }
          return reject();
        }
        if (msg.type === 'ping') return safeSend({ type: 'pong' });
        const params = (msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params)) ? msg.params : {};
        const result = await executePcAction(msg.action, params, 'bridge-ws');
        safeSend({ id: msg.id || null, ...result });
      });
    });
  } catch (err) {
    wsAvailable = false;
    console.warn('DevDeck Bridge: WebSocket unavailable (ws package not installed). HTTP bridge still works.', err.message);
  }
  bridgeServer.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
    console.log('DevDeck Bridge running on http://' + BRIDGE_HOST + ':' + BRIDGE_PORT + (wsAvailable ? ' (HTTP + WebSocket)' : ' (HTTP only)'));
  });
  bridgeServer.on('error', (err) => {
    console.error('DevDeck Bridge failed to start:', err.message);
    bridgeServer = null;
  });
}

// --- IPC: Bridge + Pairing (Settings > Bridge) ---
handleIpc('bridge:get-status', () => ok(getBridgeStatus()));
handleIpc('bridge:set-settings', async (_event, next) => {
  const store = readStore();
  const current = getBridgeSettings();
  const updated = {
    allowRemoteCommands: next && typeof next.allowRemoteCommands === 'boolean' ? next.allowRemoteCommands : current.allowRemoteCommands,
    autoApprovePaired: next && typeof next.autoApprovePaired === 'boolean' ? next.autoApprovePaired : current.autoApprovePaired
  };
  const widening = security.bridgeSettingsWidening(current, updated);
  if (widening.length && !(await confirmNative('Widen Bridge access?', widening.join('\n')))) {
    return fail('Cancelled in the native confirmation dialog. Bridge settings unchanged.');
  }
  store.bridgeSettings = updated;
  if (!writeStore(store)) return fail('Could not save bridge settings.');
  return ok({ settings: getBridgeSettings() });
});
handleIpc('bridge:rotate-code', () => {
  const store = readStore();
  pairing.rotatePairingCode(store);
  if (!writeStore(store)) return fail('Could not save the new pairing code.');
  return ok({ codeExpiresAt: store.pairing.codeExpiresAt });
});
handleIpc('bridge:rotate-token', () => {
  const store = readStore();
  pairing.rotateToken(store);
  if (!writeStore(store)) return fail('Could not save the new bridge token.');
  closeWsClients();
  return ok({ tokenMasked: pairing.maskToken(store.pairing.token), pairedClients: [] });
});
handleIpc('bridge:revoke-pairing', () => {
  const store = readStore();
  pairing.revokePairing(store);
  if (!writeStore(store)) return fail('Could not save the pairing revocation.');
  closeWsClients();
  return ok({ codeExpiresAt: store.pairing.codeExpiresAt, tokenMasked: pairing.maskToken(store.pairing.token), pairedClients: [] });
});
handleIpc('bridge:get-log', () => ok({ entries: bridgeLog }));
handleIpc('bridge:clear-log', () => {
  bridgeLog = [];
  const store = readStore();
  store.bridgeLog = [];
  if (!writeStore(store)) return fail('Could not clear the bridge log.');
  return ok({});
});

// Reveal/copy secrets through native UI only: the plaintext pairing
// code and master token never enter the renderer. Revealing an
// expired code rotates it first, so the shown code is always valid.
handleIpc('bridge:reveal-pairing-code', async () => {
  const store = readStore();
  const p = pairing.ensurePairing(store);
  if (pairing.codeExpired(p)) pairing.rotatePairingCode(store);
  if (!writeStore(store)) return fail('Could not save pairing state.');
  const mins = Math.max(1, Math.round((store.pairing.codeExpiresAt - Date.now()) / 60000));
  if (mainWindow && !mainWindow.isDestroyed()) {
    await dialog.showMessageBox(mainWindow, {
      type: 'info', title: 'DevDeck pairing code',
      message: 'Pairing code: ' + pairing.formatPairingCode(store.pairing.pairingCode),
      detail: 'Share this once with the client you are pairing. It expires in about ' + mins + ' minute(s) and rotates after one successful pairing.',
      buttons: ['Done'], defaultId: 0, noLink: true
    });
  }
  return ok({ codeExpiresAt: store.pairing.codeExpiresAt });
});
handleIpc('bridge:copy-token', async () => {
  const yes = await confirmNative('Copy master bridge token?', 'The master token gives full bridge access and does not expire. Paired clients normally get their own revocable token via the pairing code instead. Copy the master token to the clipboard?');
  if (!yes) return fail('Cancelled in the native confirmation dialog. Token not copied.');
  const store = readStore();
  const p = pairing.ensurePairing(store);
  clipboard.writeText(p.token);
  return ok({});
});
handleIpc('bridge:revoke-client', async (_event, clientId) => {
  const store = readStore();
  const p = pairing.ensurePairing(store);
  const client = (p.pairedClients || []).find((c) => c && c.id === String(clientId || ''));
  if (!client) return fail('That paired client was not found.');
  const yes = await confirmNative('Revoke paired client?', '"' + client.name + '" will lose bridge access immediately. Other paired clients are unaffected.');
  if (!yes) return fail('Cancelled in the native confirmation dialog. Client not revoked.');
  pairing.revokeClient(store, client.id);
  if (!writeStore(store)) return fail('Could not save pairing state.');
  closeWsClients();
  return ok({ pairedClients: getBridgeStatus().pairedClients });
});
