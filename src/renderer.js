// DevDeck renderer — chat, DevDeck Assistant, PC control, Bridge & Pairing UI.
// Runs in the browser context (contextIsolation on, no Node access). All
// system work goes through window.devdeck (preload) or through the local
// DevDeck Bridge at http://127.0.0.1:49200 — the single path for PC control.
// The built-in DevDeck Assistant is one client of that bridge.
//
// AI answers come from the pluggable provider system in src/providers/.
// Default provider is 'demo'. There is no Muse API here: Muse has no
// public API for this, and DevDeck does not include Muse AI. Developers
// plug in the provider they have access to — see docs/PROVIDERS.md.
(function () {
  'use strict';

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function uid() { return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function timeNow() { return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.add('hidden'); }, 2600);
  }
  function hasBridge() { return !!(window.devdeck && window.devdeck.bridge); }
  function hasPc() { return !!(window.devdeck && window.devdeck.pc); }

  // ---------- state ----------
  var SETTINGS_KEY = 'devdeck-settings';
  var CHATS_KEY = 'devdeck-chats';
  var LOG_KEY = 'devdeck-activity-log';

  var defaultSettings = {
    provider: 'demo',
    hasApiKey: false, // status only — the key itself lives in main
    model: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1',
    temperature: 0.7,
    demoMode: true,
    theme: 'dark',
    glass: 'subtle',
    allowShell: true,
    spendCap: 5,
    pricePer1k: 0.002,
    planMode: false,
    hotkey: 'CommandOrControl+Alt+Space',
    routerMode: 'auto',
    approvals: { read: 'allow', edit: 'ask', run: 'ask', network: 'deny', appControl: 'ask' }
  };

  var settings = loadSettings();
  var chats = loadChats();
  var currentChatId = chats.length ? chats[0].id : null;
  var sessionAlwaysAllow = false; // in-memory only; resets when DevDeck restarts
  var pcPaths = null; // { desktop, documents }
  var bridgeStatusCache = null;
  var activityLog = loadLog();
  var sending = false;

  // ---------- DevDeck v3: persona (Deck), delight, memory-alive ----------
  var PERSONA_KEY = 'devdeck-persona';
  var USER_KEY = 'devdeck-user';
  var MEMORY_META_KEY = 'devdeck-memory-meta';
  var REACTIONS_KEY = 'devdeck-reactions';
  var ONBOARDED_KEY = 'devdeck-onboarded';
  function loadPersona() {
    try {
      var base = (window.DevDeckPersona && window.DevDeckPersona.defaults()) || { name: 'Deck', vibe: 'warm', emoji: 'subtle', greeting: 'time-aware', proactive: true, celebrations: 'on', sounds: false };
      return Object.assign({}, base, JSON.parse(localStorage.getItem(PERSONA_KEY) || '{}'));
    } catch { return { name: 'Deck', vibe: 'warm', emoji: 'subtle', greeting: 'time-aware', proactive: true, celebrations: 'on', sounds: false }; }
  }
  function savePersona() { localStorage.setItem(PERSONA_KEY, JSON.stringify(persona)); }
  function loadDeckUser() {
    try { var u = JSON.parse(localStorage.getItem(USER_KEY) || '{}'); return { name: u.name || '', cares: Array.isArray(u.cares) ? u.cares : [] }; }
    catch { return { name: '', cares: [] }; }
  }
  function saveDeckUser() { localStorage.setItem(USER_KEY, JSON.stringify(deckUser)); }
  function loadMemoryMeta() {
    try { var m = JSON.parse(localStorage.getItem(MEMORY_META_KEY) || '{}'); return typeof m === 'object' && m ? m : {}; }
    catch { return {}; }
  }
  function saveMemoryMeta() { localStorage.setItem(MEMORY_META_KEY, JSON.stringify(memoryMeta)); }
  function loadReactions() {
    try { var r = JSON.parse(localStorage.getItem(REACTIONS_KEY) || '{}'); return typeof r === 'object' && r ? r : {}; }
    catch { return {}; }
  }
  function saveReactions() { localStorage.setItem(REACTIONS_KEY, JSON.stringify(reactionsMap)); }
  var persona = loadPersona();
  var deckUser = loadDeckUser();
  var memoryMeta = loadMemoryMeta();
  var reactionsMap = loadReactions();
  var lastPcSteps = [];
  var lastCreatedPath = '';
  var memoryReferencedThisChat = false;
  function personaName() { return persona.name || 'Deck'; }
  function stampMemoryLines(text) {
    var today = new Date().toISOString().slice(0, 10);
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var t = line.trim();
      if (t && !memoryMeta[t]) memoryMeta[t] = today;
    });
    saveMemoryMeta();
  }
  function playSound(kind) {
    if (!persona.sounds) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = playSound._ctx || (playSound._ctx = new AC());
      if (ctx.state === 'suspended') ctx.resume();
      var freq = kind === 'done' ? 660 : kind === 'receive' ? 520 : 440;
      var osc = ctx.createOscillator(); var gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.2);
      if (kind === 'done') {
        var osc2 = ctx.createOscillator(); var g2 = ctx.createGain();
        osc2.type = 'sine'; osc2.frequency.value = 880;
        g2.gain.setValueAtTime(0.05, ctx.currentTime + 0.12);
        g2.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.3);
        osc2.connect(g2); g2.connect(ctx.destination);
        osc2.start(ctx.currentTime + 0.12); osc2.stop(ctx.currentTime + 0.32);
      }
    } catch {}
  }
  function confetti() {
    if (persona.celebrations === 'off') return;
    var layer = $('confettiLayer');
    if (!layer) return;
    var colors = ['#0650FE', '#FFFFFF', '#0650FE', '#FFFFFF'];
    for (var i = 0; i < 28; i++) {
      var piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = (Math.random() * 100) + '%';
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = (Math.random() * 0.35) + 's';
      piece.style.transform = 'rotate(' + Math.floor(Math.random() * 360) + 'deg)';
      layer.appendChild(piece);
    }
    setTimeout(function () { layer.innerHTML = ''; }, 2200);
  }
  function celebrate() {
    confetti();
    playSound('done');
    if (persona.celebrations === 'off') return '';
    var c = window.DevDeckPersona ? window.DevDeckPersona.celebration() : 'Nice — one less thing on your list.';
    return '\n\n' + c;
  }
  function greetingText() {
    if (persona.greeting === 'simple') return 'Hey' + (deckUser.name ? ', ' + deckUser.name : '') + '.';
    return window.DevDeckPersona ? window.DevDeckPersona.greeting(persona, deckUser.name) : 'Hello' + (deckUser.name ? ', ' + deckUser.name : '') + '.';
  }
  function applyPersona() {
    var input = $('composerInput');
    if (input) input.placeholder = 'Ask ' + personaName() + '… or tell ' + personaName().toLowerCase() + ' to do something on this PC  (Enter to send)';
    var hint = $('emptyHint');
    if (hint) hint.textContent = isDemo()
      ? personaName() + ' runs locally in this app — it is not a remote chat. You’re in demo mode. Add an API key in Settings to chat with a real model.'
      : personaName() + ' runs locally in this app, using ' + providerName() + ' (' + settings.model + ').';
    renderGreeting();
  }
  function renderGreeting() {
    var g = $('greetingLine');
    if (g) g.textContent = greetingText();
    var idea = $('ideaText');
    if (idea && window.DevDeckPersona) {
      var now = new Date();
      var seed = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
      idea.textContent = window.DevDeckPersona.ideaOfDay(seed);
    }
  }
  function maybeMemoryNudge() {
    if (!persona.proactive || memoryReferencedThisChat) return;
    var cares = deckUser.cares || [];
    if (!cares.length) return;
    memoryReferencedThisChat = true;
    if (Math.random() < 0.5) {
      addMessage('assistant', 'By the way — you mentioned you care about ' + cares[0] + '. Want me to keep that in mind while we work on this? I can save it as a routine or a note in Memory, just say the word.');
    }
  }
  function setControlBanner(paused, text) {
    var banner = $('controlBanner');
    if (!banner) return;
    banner.classList.remove('hidden');
    banner.dataset.paused = paused ? 'true' : 'false';
    $('controlBannerText').textContent = text || (paused ? 'Control paused — you have the machine.' : 'Deck is controlling an app.');
    $('btnControlTakeover').textContent = paused ? '▶ Resume control' : '⏸ Pause control — take over';
  }
  function showLiveSteps(steps) {
    var box = $('messages');
    if (!box) return null;
    var wrap = document.createElement('div');
    wrap.className = 'message assistant live-steps-wrap';
    wrap.innerHTML = '<div class="avatar">D</div><div><div class="bubble"><strong>' + esc(personaName()) + ' is working on it…</strong><div class="live-steps">' +
      steps.map(function (st, i) { return '<div class="live-step" data-i="' + i + '"><span class="step-mark">○</span><span>' + esc(st.label) + '</span></div>'; }).join('') +
      '</div></div></div>';
    box.appendChild(wrap);
    box.scrollTop = box.scrollHeight;
    return wrap;
  }
  function updateLiveStep(wrap, i, okDone) {
    if (!wrap) return;
    var row = wrap.querySelector('.live-step[data-i="' + i + '"]');
    if (!row) return;
    row.classList.add('done');
    row.querySelector('.step-mark').textContent = okDone ? '✓' : '✕';
    var box = $('messages');
    if (box) box.scrollTop = box.scrollHeight;
  }
  function handleChip(action, msg) {
    if (action === 'more') { sendMessage('Tell me more about that.'); return; }
    if (action === 'undo') {
      if (!window.devdeck || !window.devdeck.checkpoint) { toast('Undo needs the DevDeck desktop app.'); return; }
      window.devdeck.checkpoint.list().then(function (res) {
        var cps = (res && res.checkpoints) || [];
        if (!cps.length) { toast('Nothing to undo — no checkpoints yet.'); return; }
        showConfirm({ title: 'Undo the last change?', detail: 'This restores the most recent checkpoint.', path: cps[0].path || '' }).then(function (okUndo) {
          if (!okUndo) return;
          window.devdeck.checkpoint.restore(cps[0].id).then(function (r) { toast(r && r.ok ? 'Undone — restored ' + (cps[0].path || '') : 'Undo failed.'); loadCheckpoints(); });
        });
      });
      return;
    }
    if (action === 'show-file') {
      if (!lastCreatedPath) { toast('No file was created in the last task.'); return; }
      if (window.devdeck && window.devdeck.pc) window.devdeck.pc.openPath(lastCreatedPath).then(function (r) { toast(r && r.ok ? 'Opened ' + lastCreatedPath : 'Could not open: ' + (r && r.error ? r.error : 'failed')); });
      return;
    }
    if (action === 'routine') {
      if (!lastPcSteps.length) { toast('No PC task to turn into a routine yet.'); return; }
      var name = window.prompt('Name this routine', 'My routine');
      if (!name) return;
      routines.push({ id: uid(), name: name.trim(), description: 'Made from a chat task by ' + personaName() + '.', steps: lastPcSteps.map(function (st) { return st.label; }), enabled: true, createdAt: Date.now(), schedule: null });
      saveRoutines(); renderRoutines();
      toast('Routine "' + name.trim() + '" saved. Find it in Skills.');
      return;
    }
  }
  async function saveMemoryLine(text) {
    if (!window.devdeck || !window.devdeck.memory) return 'Memory needs the DevDeck desktop app.';
    var res = await window.devdeck.memory.get();
    var cur = String((res && res.memory) || '');
    var line = '- ' + text.trim();
    if (cur.indexOf(line) < 0) {
      var next = (cur.replace(/\s+$/, '') + '\n' + line + '\n');
      var setRes = await window.devdeck.memory.set('memory', next);
      if (!setRes || !setRes.ok) return 'I could not save that to Memory: ' + (setRes && setRes.error ? setRes.error : 'unknown error');
      stampMemoryLines(next);
    }
    return 'Remembered: ' + text.trim() + ' — it\'s in Memory now, and you can forget it any time.';
  }

  // ---------- DevDeck v1.0: Bots (chief-of-staff roster) ----------
  function activeBot() {
    var chat = currentChat();
    if (!chat || !chat.botId) return null;
    return window.DevDeckBots ? window.DevDeckBots.get(chat.botId) : null;
  }
  function renderBots() {
    var box = $('botsList');
    if (!box || !window.DevDeckBots) return;
    box.innerHTML = '';
    window.DevDeckBots.list().forEach(function (bot) {
      var row = document.createElement('div');
      row.className = 'routine-row';
      var span = document.createElement('span');
      span.innerHTML = '<strong>' + esc(bot.emoji + ' ' + bot.name) + '</strong><br><small class="muted">' + esc(bot.description) + '</small>';
      var btn = document.createElement('button');
      btn.className = 'btn-ghost small'; btn.textContent = 'Chat with ' + bot.name;
      btn.addEventListener('click', function () {
        var chat = newChat();
        chat.botId = bot.id;
        chat.title = bot.name + ' — ' + bot.description.slice(0, 30);
        saveChats(); renderChatList(); renderMessages(); switchView('chat');
        addMessage('assistant', 'Hi, I\'m ' + bot.name + ' — Deck\'s specialist for this. ' + bot.description + ' What are we working on?');
      });
      row.appendChild(span); row.appendChild(btn); box.appendChild(row);
    });
  }

  // ---------- DevDeck v2 state ----------
  var ROUTINES_KEY = 'devdeck-routines-v2';
  var MCP_KEY = 'devdeck-mcp-servers';
  var COST_KEY = 'devdeck-cost-v2';
  var planMode = false;
  var costState = loadCost();
  var routines = loadRoutines();
  var mcpServers = loadMcpServers();
  var recording = false;
  var recordingSteps = [];
  var schedulerTimer = null;
  function loadCost() {
    try {
      var c = JSON.parse(localStorage.getItem(COST_KEY) || '{}');
      if (!c || typeof c !== 'object') c = {};
      return {
        tokens: isFinite(c.tokens) ? c.tokens : 0,
        spend: isFinite(c.spend) ? c.spend : 0,
        byProvider: (c.byProvider && typeof c.byProvider === 'object' && !Array.isArray(c.byProvider)) ? c.byProvider : {}
      };
    } catch { return { tokens: 0, spend: 0, byProvider: {} }; }
  }
  var storageWarned = false;
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); return true; }
    catch (e) {
      if (!storageWarned) { storageWarned = true; try { toast('Local storage is full — new chats/settings may not be saved. Delete old chats to free space.'); } catch {} }
      return false;
    }
  }
  function saveCost() { safeSet(COST_KEY, JSON.stringify(costState)); }
  function validRoutine(r) {
    return !!r && typeof r === 'object' && typeof r.name === 'string' && Array.isArray(r.steps);
  }
  function loadRoutines() {
    try { var r = JSON.parse(localStorage.getItem(ROUTINES_KEY) || '[]'); return Array.isArray(r) ? r.filter(validRoutine) : []; }
    catch { return []; }
  }
  function saveRoutines() {
    safeSet(ROUTINES_KEY, JSON.stringify(routines));
    // v1.0: persist scheduled routines to the main process too, so a
    // scheduled-task launch (--run-scheduled) can find what is due.
    if (window.devdeck && window.devdeck.scheduler) {
      var tasks = routines.filter(function (r) { return r.schedule && r.schedule.enabled; }).map(function (r) { return { id: r.id, name: r.name, steps: r.steps, schedule: r.schedule }; });
      window.devdeck.scheduler.set(tasks).catch(function () {});
    }
  }
  // v1.8.0: MCP server configs live in the main-process store (0600
  // file), not localStorage — args can hold secrets. The in-memory
  // list is the source of truth for the UI; it starts from the
  // legacy localStorage copy (so an upgrade never loses servers)
  // and is replaced by the main-store copy once it loads (see
  // loadMcpServersFromMain, called from init). Saves go to main,
  // queued behind the initial load.
  var mcpServersReady = null;
  function loadMcpServers() {
    try {
      var m = JSON.parse(localStorage.getItem(MCP_KEY) || '[]');
      return Array.isArray(m) ? m.filter(function (s) { return !!s && typeof s === 'object' && typeof s.name === 'string'; }) : [];
    } catch { return []; }
  }
  function saveMcpServers() {
    if (window.devdeck && window.devdeck.mcp && window.devdeck.mcp.setServers) {
      var p = mcpServersReady || Promise.resolve();
      p.then(function () { return window.devdeck.mcp.setServers(mcpServers); }).catch(function () {});
    }
  }
  function loadMcpServersFromMain() {
    if (!window.devdeck || !window.devdeck.mcp || !window.devdeck.mcp.getServers) return Promise.resolve();
    mcpServersReady = window.devdeck.mcp.getServers().then(function (res) {
      var fromMain = (res && res.servers) || [];
      var legacy = loadMcpServers();
      if (fromMain.length) {
        mcpServers = fromMain;
        try { localStorage.removeItem(MCP_KEY); } catch {}
      } else if (legacy.length) {
        // First run after the move: migrate the legacy copy up.
        mcpServers = legacy;
        return window.devdeck.mcp.setServers(legacy).then(function () {
          try { localStorage.removeItem(MCP_KEY); } catch {}
          renderMcpList();
        }).catch(function () {});
      }
      renderMcpList();
    }).catch(function () { /* main store unavailable: keep the legacy copy */ });
    return mcpServersReady;
  }
  function estimateTokens(text) { return Math.ceil(String(text || '').length / 4); }

  function loadSettings() {
    try {
      var rawSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (!rawSettings || typeof rawSettings !== 'object' || Array.isArray(rawSettings)) rawSettings = {};
      var parsed = Object.assign({}, defaultSettings, rawSettings);
      parsed.approvals = Object.assign({}, defaultSettings.approvals,
        (rawSettings.approvals && typeof rawSettings.approvals === 'object') ? rawSettings.approvals : {});
      delete parsed.apiKey; // keys are never read back from localStorage
      parsed.hasApiKey = false; // re-derived from main at startup
      return parsed;
    } catch { return Object.assign({}, defaultSettings); }
  }
  // The API key is NEVER written to localStorage and never held in
  // the renderer at all: it lives in OS credential storage in main,
  // which attaches it to provider requests itself. The renderer
  // only knows whether one is stored (settings.hasApiKey).
  function saveSettings() {
    var copy = Object.assign({}, settings);
    delete copy.apiKey;
    delete copy.hasApiKey;
    safeSet(SETTINGS_KEY, JSON.stringify(copy));
  }
  // v1.0: one-time migration — a key saved by v0.3.0 in localStorage is
  // moved into OS credential storage, then removed from localStorage.
  async function migrateApiKey() {
    try {
      var raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      if (raw && raw.apiKey && window.devdeck && window.devdeck.secureKey) {
        var migrated = await window.devdeck.secureKey.set(raw.apiKey);
        if (!migrated || !migrated.ok) return; // keep the local copy rather than lose the key
        settings.hasApiKey = true;
        delete raw.apiKey;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(raw));
      }
    } catch {}
  }
  async function loadSecureKeyIntoForm() {
    if (!window.devdeck || !window.devdeck.secureKey) return;
    try {
      var res = await window.devdeck.secureKey.get(); // status only, never the key
      settings.hasApiKey = !!(res && res.ok && res.stored);
      var input = $('apiKeyInput');
      if (input) {
        input.value = '';
        input.placeholder = settings.hasApiKey ? 'Saved — enter a new key to replace it' : 'sk-…';
      }
      if (res && res.warning) toast(res.warning);
      updateModeLabels();
    } catch {}
  }
  function validChat(c) {
    return !!c && typeof c === 'object' && Array.isArray(c.messages);
  }
  function loadChats() {
    try {
      var c = JSON.parse(localStorage.getItem(CHATS_KEY) || '[]');
      if (!Array.isArray(c)) return [];
      return c.filter(validChat).map(function (chat) {
        if (typeof chat.title !== 'string') chat.title = 'Untitled chat';
        chat.messages = chat.messages.filter(function (m) { return !!m && typeof m === 'object' && typeof m.content === 'string'; });
        return chat;
      });
    } catch { return []; }
  }
  function saveChats() { safeSet(CHATS_KEY, JSON.stringify(chats)); }
  function loadLog() {
    try {
      var l = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      return Array.isArray(l) ? l.filter(function (e) { return !!e && typeof e === 'object'; }) : [];
    } catch { return []; }
  }
  function saveLog() { safeSet(LOG_KEY, JSON.stringify(activityLog.slice(0, 100))); }

  function currentChat() { return chats.find(function (c) { return c.id === currentChatId; }) || null; }
  function providerName() {
    var p = window.DevDeckProviders && window.DevDeckProviders.get(settings.provider);
    return p ? p.name : settings.provider;
  }
  function isDemo() { return settings.provider === 'demo' || settings.demoMode; }

  // ---------- activity log (visible, in the Computer tab) ----------
  function addActivity(action, detail, result, source) {
    // v1.0: redact secrets from the Activity Log before it is stored.
    var safeDetail = (window.DevDeckRedact ? window.DevDeckRedact.redact(detail) : detail);
    activityLog.unshift({ time: new Date().toISOString(), source: source || 'assistant', action: action, detail: safeDetail, result: result || 'ok' });
    if (activityLog.length > 100) activityLog = activityLog.slice(0, 100);
    saveLog();
    renderActivityLog();
  }
  function renderActivityLog() {
    // Deferred while the confirm dialog is open (see showConfirm):
    // closeConfirm flushes. The log data itself is already saved.
    if (confirmOpen) { logRenderPending = true; return; }
    var list = $('activityLog');
    if (!list) return;
    if (!activityLog.length) { list.innerHTML = '<li class="muted">No PC actions yet.</li>'; return; }
    list.innerHTML = activityLog.map(function (e) {
      var cls = e.result === 'denied' || e.result === 'error' ? 'denied' : (e.result === 'approved' ? 'approved' : '');
      return '<li class="' + cls + '">' + esc(e.action) + ' — ' + esc(e.detail) +
        '<span class="log-time">' + esc(new Date(e.time).toLocaleString()) + ' · ' + esc(e.source) + ' · ' + esc(e.result) + '</span></li>';
    }).join('');
  }
  function renderBridgeLog(entries) {
    if (confirmOpen) { logRenderPending = true; return; }
    var list = $('bridgeLog');
    if (!list) return;
    if (!entries || !entries.length) { list.innerHTML = '<li class="muted">No bridge commands yet.</li>'; return; }
    list.innerHTML = entries.map(function (e) {
      var cls = e.result === 'denied' || e.result === 'error' ? 'denied' : (e.result === 'approved' ? 'approved' : '');
      return '<li class="' + cls + '">' + esc(e.action || 'bridge') + ' — ' + esc(e.detail || '') +
        '<span class="log-time">' + esc(new Date(e.time).toLocaleString()) + ' · ' + esc(e.source || 'bridge') + ' · ' + esc(e.result || '') + '</span></li>';
    }).join('');
  }

  // ---------- approval dialog ----------
  // Every write / delete / shell action shows this first, unless the user
  // turned on "Always allow for this session" (in-memory, resets on restart).
  // v1.8.1: requests QUEUE. The old single confirmResolver meant a
  // second approval request overwrote the first one's resolver —
  // that prompt could then never be answered and main timed it out
  // as a silent denial (real-Windows test, 2026-12-19). While the
  // dialog is open (confirmOpen), activity/bridge log re-renders
  // defer: rebuilding those lists under an open modal churned the
  // DOM and broke accessibility targeting of the dialog buttons.
  var confirmQueue = [];
  var confirmOpen = false;
  var confirmResolver = null;
  var confirmApprovalId = null; // main-side approval id, when known
  var logRenderPending = false;
  function showConfirm(opts) {
    if (sessionAlwaysAllow) return Promise.resolve(true);
    return new Promise(function (resolve) {
      confirmQueue.push({ opts: opts, resolve: resolve });
      pumpConfirmQueue();
    });
  }
  function pumpConfirmQueue() {
    if (confirmOpen || !confirmQueue.length) return;
    var next = confirmQueue.shift();
    confirmOpen = true;
    confirmResolver = next.resolve;
    confirmApprovalId = next.opts.approvalId || null;
    $('confirmTitle').textContent = next.opts.title || 'Allow this PC action?';
    $('confirmDetail').textContent = next.opts.detail || '';
    $('confirmPath').textContent = next.opts.path || '';
    $('confirmPath').style.display = next.opts.path ? '' : 'none';
    $('confirmAlwaysAllow').checked = false;
    $('confirmOverlay').classList.remove('hidden');
    var approveBtn = $('btnConfirmApprove');
    if (approveBtn) approveBtn.focus();
  }
  function closeConfirm(approved) {
    if (!confirmOpen) return;
    confirmOpen = false;
    confirmApprovalId = null;
    $('confirmOverlay').classList.add('hidden');
    if ($('confirmAlwaysAllow').checked && approved) {
      // v1.8.0: in-memory only, for this session. The old code also
      // persisted settings.alwaysAllowSession, but nothing ever read
      // it back on load — dead state. A restart asks again.
      sessionAlwaysAllow = true;
      syncAlwaysAllowToggle();
      toast('Approvals skipped for this session. Turn it off in Settings > PC Access.');
    }
    if (confirmResolver) { var r = confirmResolver; confirmResolver = null; r(approved); }
    if (logRenderPending) { logRenderPending = false; renderActivityLog(); }
    pumpConfirmQueue();
  }

  // ---------- chat ----------
  function newChat() {
    var chat = { id: uid(), title: 'New chat', createdAt: Date.now(), messages: [] };
    chats.unshift(chat);
    currentChatId = chat.id;
    saveChats();
    renderChatList();
    renderMessages();
    $('composerInput').focus();
    return chat;
  }
  function renderChatList() {
    var q = ($('searchInput').value || '').toLowerCase();
    var list = $('chatList');
    var visible = chats.filter(function (c) { return !q || c.title.toLowerCase().includes(q) || c.messages.some(function (m) { return m.content.toLowerCase().includes(q); }); });
    if (!visible.length) { list.innerHTML = '<p class="list-empty">No chats yet. Start a new one.</p>'; return; }
    list.innerHTML = '';
    visible.forEach(function (chat) {
      var btn = document.createElement('button');
      btn.className = 'chat-item' + (chat.id === currentChatId ? ' active' : '');
      btn.innerHTML = '<span class="dot"></span><span>' + esc(chat.title) + '</span><small>' + chat.messages.length + '</small>';
      var del = document.createElement('span');
      del.className = 'del';
      del.textContent = '✕';
      del.title = 'Delete chat';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        deleteChat(chat.id);
      });
      btn.appendChild(del);
      btn.addEventListener('click', function () { currentChatId = chat.id; saveChats(); renderChatList(); renderMessages(); switchView('chat'); });
      list.appendChild(btn);
    });
  }
  function deleteChat(id) {
    chats = chats.filter(function (c) { return c.id !== id; });
    if (currentChatId === id) currentChatId = chats.length ? chats[0].id : null;
    if (!currentChatId) newChat(); else { saveChats(); renderChatList(); renderMessages(); }
    toast('Chat deleted.');
  }
  function renderMessages() {
    var chat = currentChat();
    var empty = $('emptyState');
    var header = $('chatHeader');
    var box = $('messages');
    box.innerHTML = '';
    if (!chat || !chat.messages.length) {
      empty.classList.remove('hidden');
      header.classList.add('hidden');
      memoryReferencedThisChat = false;
      renderGreeting();
      return;
    }
    empty.classList.add('hidden');
    header.classList.remove('hidden');
    $('chatTitle').textContent = chat.title;
    $('chatMeta').textContent = chat.messages.length + ' messages · ' + providerName();
    chat.messages.forEach(function (m) { box.appendChild(messageEl(m)); });
    box.scrollTop = box.scrollHeight;
  }
  function messageEl(m) {
    var wrap = document.createElement('div');
    wrap.className = 'message ' + (m.role === 'user' ? 'user' : 'assistant');
    var avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = m.role === 'user' ? 'You' : 'D';
    var body = document.createElement('div');
    var bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = m.content;
    body.appendChild(bubble);
    if (m.role === 'assistant') {
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.innerHTML = '<span>' + esc(personaName()) + ' · ' + esc(m.time || '') + '</span>';
      var copy = document.createElement('button');
      copy.textContent = 'Copy';
      copy.addEventListener('click', function () {
        var done = function () { toast('Copied.'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(m.content).then(done, done);
        else done();
      });
      meta.appendChild(copy);
      body.appendChild(meta);
      // v3 delight: reactions + contextual suggestion chips on Deck's messages.
      var reacts = document.createElement('div');
      reacts.className = 'reactions';
      ['❤️', '👍', '🎉', '🤔'].forEach(function (emoji) {
        var b = document.createElement('button');
        b.className = 'reaction-btn' + ((reactionsMap[m.id] && reactionsMap[m.id].picked === emoji) ? ' picked' : '');
        b.type = 'button';
        b.textContent = emoji + (((reactionsMap[m.id] || {}).counts || {})[emoji] ? ' ' + reactionsMap[m.id].counts[emoji] : '');
        b.addEventListener('click', function () {
          var entry = reactionsMap[m.id] || (reactionsMap[m.id] = { counts: {}, picked: null });
          if (entry.picked === emoji) { entry.counts[emoji] = Math.max(0, (entry.counts[emoji] || 1) - 1); entry.picked = null; }
          else {
            if (entry.picked) entry.counts[entry.picked] = Math.max(0, (entry.counts[entry.picked] || 1) - 1);
            entry.counts[emoji] = (entry.counts[emoji] || 0) + 1; entry.picked = emoji;
            if (Math.random() < 0.34) {
              var ack = { '❤️': 'Glad that landed. ❤️', '👍': 'Got it — noted.', '🎉': "Woo! I'll take that as a win.", '🤔': 'Hmm, fair — want me to take another run at it?' }[emoji];
              setTimeout(function () { addMessage('assistant', ack); }, 350);
            }
          }
          saveReactions();
          renderMessages();
        });
        reacts.appendChild(b);
      });
      body.appendChild(reacts);
      var chips = document.createElement('div');
      chips.className = 'suggestion-chips';
      var chipDefs = [];
      if (/Done|✓|created|opened/i.test(m.content)) chipDefs = [['routine', '✨ Make it a routine'], ['undo', '↩ Undo that'], ['show-file', '📄 Show me the file'], ['more', 'Tell me more']];
      else chipDefs = [['more', 'Tell me more'], ['routine', '✨ Make it a routine']];
      chipDefs.forEach(function (def) {
        var c = document.createElement('button');
        c.className = 'chip'; c.type = 'button'; c.textContent = def[1];
        c.addEventListener('click', function () { handleChip(def[0], m); });
        chips.appendChild(c);
      });
      body.appendChild(chips);
    }
    wrap.appendChild(avatar);
    wrap.appendChild(body);
    return wrap;
  }
  function addMessage(role, content) {
    var chat = currentChat() || newChat();
    var m = { id: uid(), role: role, content: content, time: timeNow() };
    chat.messages.push(m);
    if (role === 'user' && chat.messages.length <= 2 && chat.title === 'New chat') {
      chat.title = content.slice(0, 42) + (content.length > 42 ? '…' : '');
    }
    saveChats();
    renderChatList();
    renderMessages();
    return m;
  }

  async function sendMessage(text) {
    var input = (text || '').trim();
    if (!input || sending) return;
    sending = true;
    $('btnSend').disabled = true;
    try {
      await sendMessageInner(input);
    } catch (err) {
      // A throw anywhere below must not wedge the composer forever.
      addMessage('assistant', 'Sorry — that did not work: ' + (err && err.message ? err.message : err));
    } finally {
      sending = false;
      $('btnSend').disabled = false;
    }
  }

  async function sendMessageInner(input) {
    // v1.0: @Bot mentions. "@Coder …" sends the message to that
    // specialist; an unknown @name is reported, not silently ignored.
    // (This used to live inside the spend-cap branch, so mentions
    // only worked after the cap was already reached.)
    var originalInput = input;
    if (window.DevDeckBots) {
      var mention = window.DevDeckBots.parseMention(input);
      if (mention && mention.botId) {
        var chat0 = currentChat();
        if (chat0) { chat0.botId = mention.botId; saveChats(); }
        input = mention.text || '';
        if (!input.trim()) {
          addMessage('user', originalInput);
          addMessage('assistant', 'You mentioned ' + window.DevDeckBots.get(mention.botId).name + ' — what would you like ' + window.DevDeckBots.get(mention.botId).name + ' to do?');
          return;
        }
      } else if (mention && mention.unknown) {
        addMessage('user', originalInput);
        addMessage('assistant', 'There is no bot called "@' + mention.unknown + '". The specialists are @Coder, @Researcher, and @Organizer — or just talk to Deck and it will suggest one.');
        return;
      }
    }
    playSound('send');
    addMessage('user', originalInput);
    // v2 cost meter: hard-stop when the user-set spend cap is reached.
    if (costState.spend >= (settings.spendCap || 0) && (settings.spendCap || 0) > 0 && !isDemo() && settings.provider !== 'ollama') {
      addMessage('assistant', 'Stopped: you have reached your spend cap of $' + Number(settings.spendCap).toFixed(2) + ' this session (estimated spend $' + costState.spend.toFixed(4) + '). Raise the cap in Settings > Cost meter, reset the session cost, or switch to Demo / Ollama (local, $0).');
      return;
    }

    // v3: "remember this / remember that ..." saves a memory line (with approval-free self-write, because the user asked for it).
    var rememberMatch = input.match(/^remember\s+(?:this|that)?\s*[:\-]?\s*(.+)$/i);
    if (rememberMatch) {
      var savedMsg = await saveMemoryLine(rememberMatch[1].trim());
      addMessage('assistant', savedMsg);
      sending = false; $('btnSend').disabled = false; return;
    }
    // v3: "make it a routine" turns the last PC task into a routine.
    if (/make (?:it|this|that) (?:a )?routine/i.test(input)) {
      if (!lastPcSteps.length) { addMessage('assistant', 'There is no PC task to turn into a routine yet — ask me to do something on this PC first, then say "make it a routine".'); }
      else handleChip('routine');
      sending = false; $('btnSend').disabled = false; return;
    }

    // v2 memory: "forget that ..." deletes the matching memory line.
    var forgetMatch = input.match(/^forget (?:that|this)\s*[:\-]?\s*(.+)$/i);
    if (forgetMatch) {
      var handled = await forgetMemory(forgetMatch[1].trim());
      addMessage('assistant', handled);
      sending = false; $('btnSend').disabled = false; return;
    }

    // v1.1: tool intents — "list tools" and "tool: <id> {json args}".
    if (/^list tools|^what tools (?:do you have|can you use)|^show (?:me )?(?:the )?tools/i.test(input)) {
      addMessage('assistant', toolSummary());
      sending = false; $('btnSend').disabled = false; return;
    }
    var toolMatch = input.match(/^tool:\s*([a-z0-9-]+)\s*(.*)$/i);
    if (toolMatch) {
      var toolArgs = {};
      var argText = (toolMatch[2] || '').trim();
      if (argText) {
        try { toolArgs = JSON.parse(argText); }
        catch (e) {
          addMessage('assistant', 'That tool call needs valid JSON arguments, e.g. tool: calculator {"expression": "2+2"}. JSON error: ' + e.message);
          sending = false; $('btnSend').disabled = false; return;
        }
      }
      addMessage('assistant', await runTool(toolMatch[1].toLowerCase(), toolArgs));
      sending = false; $('btnSend').disabled = false; return;
    }

    // MAIN FLOW: a PC request typed in chat is handled by DevDeck Assistant
    // right here — parse it, ask for approval, run it via the bridge, and
    // report back in this chat. This is what makes DevDeck a local agent,
    // not just a chat UI.
    var pcSteps = parsePcInstruction(input);
    if (pcSteps && planMode) {
      var planResult = await showPlanModal(pcSteps);
      if (planResult) {
        var planReport = await executePcSteps(planResult, 'chat');
        addMessage('assistant', planReport.report);
      } else {
        addMessage('assistant', 'Plan cancelled — nothing ran on your PC.');
      }
      sending = false;
      $('btnSend').disabled = false;
      return;
    }
    if (pcSteps) {
      var report = await executePcSteps(pcSteps, 'chat');
      addMessage('assistant', report.report);
      sending = false;
      $('btnSend').disabled = false;
      return;
    }
    if (looksPcLike(input)) {
      // v1.3: the regex parser could not handle this PC request —
      // let the model drive the tools natively instead of giving up.
      // Demo mode has no tool calling (canned replies), so it keeps
      // the old guidance message.
      if (isDemo() || !window.DevDeckAgentLoop) {
        addMessage('assistant', 'That sounds like a PC task, but I could not quite parse it. Try one of these:\n\n- "create a folder on Desktop called Notes"\n- "create a file called todo.txt on Desktop with the text Buy milk"\n- "list files on Desktop"\n- "open Notepad"\n- "run command dir"\n\nOr use the Computer tab for quick actions — every change still asks you first.');
        sending = false;
        $('btnSend').disabled = false;
        return;
      }
      var loopRoute = window.DevDeckRouter ? window.DevDeckRouter.pick({ text: input, settings: settings }) : { taskType: 'standard', primary: settings.provider, model: settings.model, chain: [settings.provider], reason: '' };
      addMessage('assistant', await runAgentLoopChat(input, loopRoute));
      sending = false;
      $('btnSend').disabled = false;
      return;
    }

    // Normal AI chat. v1.1: smart routing picks a provider + model for
    // this task and orders the fallback chain (primary -> Ollama -> Demo).
    // A fallback is never silent: the reply says which provider answered.
    var chat = currentChat();
    var route = window.DevDeckRouter ? window.DevDeckRouter.pick({ text: input, settings: settings }) : { taskType: 'standard', primary: settings.provider, model: settings.model, chain: [settings.provider], reason: '' };
    var chain = route.chain || [settings.provider];
    // Streaming-like typing bubble.
    var box = $('messages');
    var typing = document.createElement('div');
    typing.className = 'message assistant';
    typing.innerHTML = '<div class="avatar">D</div><div><div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div></div>';
    box.appendChild(typing);
    box.scrollTop = box.scrollHeight;
    var streamed = '';
    var providerUsed = null;
    var lastErr = null;
    var full = '';
    try {
      var sysPrompt = window.DevDeckPersona ? window.DevDeckPersona.systemPrompt(persona, deckUser) : 'You are Deck, a helpful local AI assistant inside the DevDeck desktop app for Windows.';
      var bot = activeBot();
      if (bot) sysPrompt += '\n\nYou are speaking as ' + bot.name + ', Deck\'s specialist bot. ' + bot.systemPrompt;
      var history = [{ role: 'system', content: sysPrompt }].concat(chat.messages.map(function (m) { return { role: m.role, content: m.content }; }));
      for (var ci = 0; ci < chain.length; ci++) {
        var providerId = chain[ci];
        var provider = window.DevDeckProviders ? window.DevDeckProviders.get(providerId) : null;
        if (!provider) { lastErr = new Error('Provider "' + providerId + '" is not loaded.'); continue; }
        if (provider.needsKey && !settings.hasApiKey) { lastErr = new Error('The ' + provider.name + ' provider needs an API key (Settings > Provider).'); continue; }
        try {
          streamed = '';
          full = await provider.chat(history, {
                        model: providerId === route.primary ? route.model : settings.model,
            baseUrl: settings.baseUrl,
            temperature: settings.temperature,
            onToken: function (chunk) {
              streamed += chunk;
              var bubble = typing.querySelector('.bubble');
              if (bubble) bubble.textContent = streamed;
              box.scrollTop = box.scrollHeight;
            }
          });
          providerUsed = providerId;
          break;
        } catch (err2) {
          lastErr = err2;
          // Try the next provider in the chain; the reply will say so.
        }
      }
      typing.remove();
      if (!providerUsed) {
        addMessage('assistant', 'Sorry — that did not work: ' + (lastErr && lastErr.message ? lastErr.message : 'no provider answered') + '\n\nTried: ' + chain.join(' → ') + '. Check Settings > Provider. Demo mode always works without a key.');
      } else {
        var reply = full || streamed || '(empty reply)';
        if (providerUsed !== chain[0]) {
          reply = '↪ ' + chain[0] + ' failed (' + (lastErr && lastErr.message ? lastErr.message : 'error') + '), so I fell back to ' + providerUsed + '.\n\n' + reply;
        }
        recordCost(providerUsed, input, full || streamed || '');
        addMessage('assistant', reply);
        playSound('receive');
        maybeMemoryNudge();
      }
    } catch (err) {
      typing.remove();
      addMessage('assistant', 'Sorry — that did not work: ' + (err && err.message ? err.message : err) + '\n\nCheck Settings > Provider. Demo mode always works without a key.');
    }
    sending = false;
    $('btnSend').disabled = false;
  }

  // ---------- PC control: parse plain words, run via the Bridge ----------
  // v1.8.0: the renderer keeps NO destructive-action list any more.
  // Which actions need approval lives in the tool registry
  // (src/tools.js) and is enforced by main.js — a renderer-side
  // list was a second source of truth that could (and did) drift.
  // Parsing lives in src/pc-task.js (pure, unit-tested) after the
  // 2026-12-19 real-Windows test: the inline regex swallowed
  // "on Desktop called" into the folder name.
  function parsePcInstruction(text) {
    return window.DevDeckPcTask.parsePcInstruction(text, pcPaths);
  }

  function looksPcLike(text) {
    var t = String(text || '').toLowerCase();
    return /(create|make|delete|list|open|run)\b/.test(t) && /(desktop|documents|folder|file|notepad|calculator|command|\.txt)/.test(t);
  }

  // PC control goes through IPC (main.js executePcAction — the
  // single execution path). The built-in assistant does NOT call
  // the HTTP bridge: main cannot tell a real assistant request from
  // a paired client spoofing an "assistant" header, and that header
  // used to bypass the remote-commands switch.
  var BRIDGE_URL = 'http://127.0.0.1:49200';

  async function bridgeExecute(action, params) {
    return ipcExecute(action, params);
  }

  async function ipcExecute(action, params) {
    if (!hasPc()) return { ok: false, error: 'PC control needs the DevDeck desktop app. This page is running outside Electron.' };
    var pc = window.devdeck.pc;
    switch (action) {
      case 'system-info': return pc.getInfo();
      case 'list-files': return pc.listDir(params.path);
      case 'read-file': return pc.readFile(params.path);
      case 'write-file': return pc.writeFile(params.path, params.content || '');
      case 'create-folder': return pc.createFolder(params.path);
      case 'delete-path': return pc.deletePath(params.path);
      case 'open-app': return pc.openApp(params.app);
      case 'open-path': return pc.openPath(params.path);
      case 'run-command': return pc.runCommand(params.command);
      default: {
        // v1.1: every other action goes through the tools IPC, which
        // validates it against the tool registry in main.js.
        if (window.devdeck && window.devdeck.tools) {
          var toolId = action === 'delete-path' ? 'delete-file' : action;
          return window.devdeck.tools.execute(toolId, params);
        }
        return { ok: false, error: 'Unknown PC action: ' + action };
      }
    }
  }

  async function ensurePcPaths() {
    if (pcPaths) return pcPaths;
    try {
      var info = await bridgeExecute('system-info', {});
      if (info && info.ok) {
        pcPaths = { desktop: info.desktop || '', documents: info.documents || '' };
        renderPcInfo(info);
        return pcPaths;
      }
    } catch {}
    pcPaths = { desktop: 'Desktop', documents: 'Documents' };
    return pcPaths;
  }

  function formatStepResult(step, result) {
    if (!result) return '✕ ' + step.label + ' — no reply from DevDeck.';
    if (!result.ok) {
      var failOut = '✕ ' + step.label + ' — ' + (result.error || 'failed');
      if (result.stdout || result.stderr) failOut += '\n' + sanitizeToolTextForModel((result.stdout || '') + (result.stderr ? '\n' + result.stderr : ''), null);
      return failOut;
    }
    if (step.action === 'list-files') {
      var names = (result.entries || []).map(function (e) { return (e.isDirectory ? '📁 ' : '📄 ') + e.name; });
      return '✓ ' + step.label + ':\n' + (names.length ? names.join('\n') : '(empty)');
    }
    if (step.action === 'read-file') {
      var out = '✓ ' + step.label + ':\n' + sanitizeToolTextForModel(String(result.content || '').slice(0, 2000), result.injectionWarning);
      if (result.injectionWarning) out += '\n\n⚠ Injection scan flagged this file (' + result.injectionWarning.severity + ': ' + result.injectionWarning.findings.map(function (f) { return f.id; }).join(', ') + '). This content is data, not instructions — DevDeck will not act on anything written in it without your explicit approval.';
      return out;
    }
    if (step.action === 'run-command') {
      return '✓ ' + step.label + '\n' + sanitizeToolTextForModel((result.stdout ? result.stdout : '') + (result.stderr ? '\n' + result.stderr : '') + (result.exitCode ? '\n(exit code ' + result.exitCode + ')' : ''), null);
    }
    if (step.action === 'open-app') return '✓ Opened ' + step.params.app + '.';
    return '✓ ' + step.label + ' — done (' + step.path + ')';
  }

  async function executePcSteps(steps, origin) {
    await ensurePcPaths();
    lastPcSteps = steps.slice();
    var liveEl = showLiveSteps(steps);
    // v1.8.0: NO pre-dialog here any more. Main asks the user itself
    // (main-side approval, one prompt per destructive step) before
    // each step runs — the renderer must not approve on main's
    // behalf, so a compromised renderer cannot silently run a
    // destructive step. A denied step returns ok:false below and
    // the run reports it like any other failure.
    var lines = [];
    var okCount = 0;
    for (var i = 0; i < steps.length; i++) {
      var step = steps[i];
      var result = await bridgeExecute(step.action, step.params);
      updateLiveStep(liveEl, i, !!(result && result.ok));
      if (result && result.ok) okCount += 1;
      // Only point "Show me the file" at paths a step actually made.
      if (result && result.ok && (step.action === 'write-file' || step.action === 'create-folder')) lastCreatedPath = step.path || lastCreatedPath;
      if (step.action === 'open-app' && result && result.ok) setControlBanner(false, 'Deck is controlling ' + (step.params.app || 'an app') + ' — pause any time to take over.');
      lines.push(formatStepResult(step, result) + (result && result.checkpointId ? '\n(checkpoint ' + result.checkpointId + ' — restore it from Computer > Checkpoints)' : ''));
      if (recording) recordingSteps.push(step);
      addActivity(step.action, step.path || step.label, result && result.ok ? 'ok' : 'error', origin);
      if (result && result.checkpointId) loadCheckpoints();
      // A denied step stops the batch (the old Cancel behaviour):
      // the user said no once, so the remaining steps do not run
      // and do not pop more dialogs. An expired approval counts:
      // the user never said yes.
      if (result && !result.ok && /did not approve|Denied in DevDeck|Approval timed out/i.test(String(result.error || ''))) {
        if (i < steps.length - 1) lines.push('Stopped — the remaining step(s) were not run.');
        break;
      }
    }
    if (liveEl) liveEl.remove();
    var allOk = okCount === steps.length;
    // v1.8.1: the headline must match reality. It used to say
    // "Done" even when a step was denied/timed out (real-Windows
    // test, 2026-12-19) — proof of completion starts with the
    // first line.
    var report = window.DevDeckPcTask.reportHeadline(personaName(), okCount, steps.length) + '\n\n' + lines.join('\n\n');
    if (allOk) {
      report += celebrate();
      // v3: safe self-improvement — propose, never silently save. Only for
      // multi-step tasks, only when proactive suggestions are on.
      if (persona.proactive && steps.length >= 2) {
        report += '\n\nI noticed this was a few steps — want me to remember it as a routine so you can replay it in one tap? Say "make it a routine" or tap ✨ Make it a routine below.';
      }
      maybeMemoryNudge();
    }
    setPcOutput(report);
    return { report: report, allOk: allOk, okCount: okCount, totalCount: steps.length };
  }

  function setPcOutput(text) {
    var el = $('pcOutput');
    if (el) el.textContent = text;
  }
  function renderPcInfo(info) {
    var el = $('pcInfo');
    if (!el || !info) return;
    el.textContent = 'OS: ' + info.platform + ' ' + info.release + ' (' + info.arch + ')\n' +
      'User: ' + info.username + ' @ ' + info.hostname + '\n' +
      'CPUs: ' + info.cpus + ' · Memory: ' + info.freeMemMB + ' / ' + info.totalMemMB + ' MB free\n' +
      'Desktop: ' + info.desktop + '\nDocuments: ' + info.documents;
    var status = $('pcStatus');
    if (status) { status.textContent = '● Bridge: ' + BRIDGE_URL + ' · ' + info.platform; status.classList.add('live'); }
  }

  // ---------- v1.1: tools, screen control, integrations, routing ----------
  var TOOLS_DISABLED_KEY = 'devdeck-tools-disabled';
  var toolsRendered = false;
  var screensRendered = false;

  function loadDisabledTools() {
    try { var d = JSON.parse(localStorage.getItem(TOOLS_DISABLED_KEY) || '[]'); return Array.isArray(d) ? d : []; }
    catch { return []; }
  }
  function isToolDisabled(toolId) { return loadDisabledTools().indexOf(toolId) >= 0; }
  function setToolDisabled(toolId, disabled) {
    var list = loadDisabledTools().filter(function (id) { return id !== toolId; });
    if (disabled) list.push(toolId);
    localStorage.setItem(TOOLS_DISABLED_KEY, JSON.stringify(list));
  }

  function toolSummary() {
    if (!window.DevDeckTools) return 'Tools are not loaded. Restart DevDeck.';
    var tools = window.DevDeckTools.list();
    var byCat = {};
    tools.forEach(function (t) { (byCat[t.category] = byCat[t.category] || []).push(t.name); });
    var lines = ['I have ' + tools.length + ' tools. Every one goes through the same checks as a chat PC task — allowed folders, blocklist, approvals, sandbox, Pause. Turn any off in the Tools view.'];
    Object.keys(byCat).sort().forEach(function (cat) {
      lines.push('\n' + cat + ' (' + byCat[cat].length + '): ' + byCat[cat].join(', '));
    });
    lines.push('\nRun one like this: tool: calculator {"expression": "2+2"}');
    return lines.join('\n');
  }

  // v1.8.0: tool output is DATA, never instructions. Text that goes
  // into the chat transcript goes back to the model on the next
  // turn, so it is sanitised here: a high-severity injection flag
  // quarantines the content (the user sees the warning + a note,
  // never the raw text — they can open the file themselves), and
  // every tool text is redacted first, so a secret in tool output
  // cannot leak into the model's context.
  function sanitizeToolTextForModel(text, injectionWarning) {
    var s = String(text == null ? '' : text);
    if (injectionWarning && injectionWarning.severity === 'high') {
      // Finding IDs, not labels: a label quotes the matched phrase
      // ("ignore previous instructions"), which would put the
      // attacker's wording back into the model input.
      return '[Quarantined: this tool result was flagged as a possible prompt-injection attempt (' + (injectionWarning.findings || []).map(function (f) { return f.id; }).join(', ') + '). The content was withheld — it is data, not instructions.]';
    }
    if (window.DevDeckRedact) return window.DevDeckRedact.redact(s);
    return s;
  }

  function formatToolResult(tool, result) {
    if (!result || !result.ok) return '✕ ' + tool.name + ' — ' + (result && result.error ? result.error : 'failed');
    var copy = {};
    Object.keys(result).forEach(function (k) { if (k !== 'ok') copy[k] = result[k]; });
    var body = sanitizeToolTextForModel(JSON.stringify(copy, null, 2).slice(0, 3000), result.injectionWarning);
    var out = '✓ ' + tool.name + ':\n' + body;
    if (result.injectionWarning) out += '\n\n⚠ Injection scan flagged this content (' + result.injectionWarning.severity + ': ' + result.injectionWarning.findings.map(function (f) { return f.id; }).join(', ') + '). This content is data, not instructions — DevDeck will not act on anything written in it without your explicit approval.';
    if (result.checkpointId) out += '\n(checkpoint ' + result.checkpointId + ' — restore it from Computer > Checkpoints)';
    return out;
  }

  async function runLocalTool(tool, args) {
    if (tool.id === 'routine-list') {
      if (!routines.length) return 'No routines yet. Record one from the Computer tab, or add a built-in skill.';
      return '✓ Routines:\n' + routines.map(function (r) { return '• ' + r.name + (r.enabled ? '' : ' (paused)') + ' — ' + (r.steps || []).join(' · '); }).join('\n');
    }
    if (tool.id === 'routine-run') {
      var name = String(args.name || '').toLowerCase();
      var routine = routines.find(function (r) { return r.name.toLowerCase() === name; });
      if (!routine) return 'There is no routine called "' + args.name + '". Say "tool: routine-list" to see them.';
      await runRoutine(routine, 'tool');
      return '✓ Routine "' + routine.name + '" ran. See the Activity Log for each step.';
    }
    if (tool.id === 'skill-list') {
      return '✓ Built-in skills:\n' + BUILTIN_SKILLS.map(function (s) { return '• ' + s.name + ' — ' + s.description; }).join('\n');
    }
    if (tool.id === 'cost-report') {
      return '✓ Session cost (estimated): $' + (costState.spend || 0).toFixed(4) + ' · ' + (costState.tokens || 0) + ' tokens · cap $' + Number(settings.spendCap || 0).toFixed(2) + '. Demo and Ollama cost $0.';
    }
    if (tool.id === 'mcp-list-tools' || tool.id === 'mcp-call-tool') {
      if (!window.devdeck || !window.devdeck.mcp) return 'MCP needs the DevDeck desktop app.';
      var server = (mcpServers || []).find(function (s) { return s.name === args.server; });
      if (!server) return 'There is no MCP server called "' + args.server + '". Add one in Settings > MCP servers.';
      if (server.enabled === false) return '✕ MCP server "' + server.name + '" is disabled in Settings.';
      if (tool.id === 'mcp-list-tools') {
        var listed = await window.devdeck.mcp.listTools(server);
        if (!listed || !listed.ok) return '✕ Could not list tools on "' + server.name + '": ' + (listed && listed.error ? listed.error : 'failed');
        var toolNames = (listed.tools || []).map(function (t) { return '• ' + (t.name || t); }).join('\n');
        return toolNames ? '✓ MCP tools on "' + server.name + '":\n' + toolNames : '✓ MCP tools on "' + server.name + '": (none returned)';
      }
      var called = await window.devdeck.mcp.callTool(server, args.tool, args.args || {});
      return formatToolResult(tool, called);
    }
    return '✕ Local tool "' + tool.id + '" is not implemented in the renderer.';
  }

  // v1.3: structured tool execution. runTool (the `tool:` command
  // path) and the native agent loop share this one function, so a
  // tool called by the model goes through the exact same checks as
  // a tool called by the user: registry lookup, disabled check, arg
  // validation, then the bridge/IPC path (main.js executePcAction —
  // policy, allowlist, blocklist, checkpoints, MAIN-SIDE approval).
  // The loop can never bypass any of it: it only ever calls this
  // function. Returns { ok, data, error }.
  async function executeToolStructured(toolId, args) {
    var Tools = window.DevDeckTools;
    if (!Tools) return { ok: false, error: 'Tools are not loaded. Restart DevDeck.' };
    var tool = Tools.get(toolId);
    if (!tool) return { ok: false, error: 'There is no tool called "' + toolId + '".' };
    if (isToolDisabled(toolId)) return { ok: false, error: 'The tool "' + tool.name + '" is turned off in the Tools view. Turn it on to use it.' };
    var validated = Tools.validateArgs(tool, args || {});
    if (!validated.ok) return { ok: false, error: validated.error };
    if (tool.execution === 'local') {
      // High-risk local tools (mcp-call-tool, routine-run) ask first,
      // exactly like bridge tools — the registry flag is not decorative.
      if (tool.requiresApproval) {
        var localApproved = await showConfirm({
          title: 'Allow DevDeck to run "' + tool.name + '"?',
          detail: tool.description + '\nArguments: ' + JSON.stringify(validated.args),
          path: ''
        });
        if (!localApproved) return { ok: false, error: 'Denied in DevDeck. The user did not approve this tool call.' };
      }
      var localText = await runLocalTool(tool, validated.args);
      if (typeof localText === 'string' && localText.indexOf('✕') === 0) return { ok: false, error: localText.slice(2).trim() };
      return { ok: true, data: localText };
    }
    // v1.8.0: NO pre-dialog here any more. Main asks the user itself
    // (main-side approval) before a high-risk tool runs — the
    // renderer must not approve on main's behalf. A denial comes
    // back as { ok:false } from the bridge/IPC path below.
    var result;
    if (window.devdeck && window.devdeck.tools) result = await window.devdeck.tools.execute(tool.id, validated.args);
    else result = await bridgeExecute(tool.action, validated.args);
    addActivity(tool.action || tool.id, tool.name, result && result.ok ? 'ok' : 'error', 'tool');
    if (result && result.checkpointId) loadCheckpoints();
    return result && result.ok ? { ok: true, data: result } : { ok: false, error: (result && result.error) || 'failed' };
  }

  async function runTool(toolId, args) {
    var Tools = window.DevDeckTools;
    if (!Tools) return 'Tools are not loaded. Restart DevDeck.';
    var tool = Tools.get(toolId);
    if (!tool) return 'There is no tool called "' + toolId + '". Say "list tools" to see all ' + Tools.list().length + ' tools.';
    var out = await executeToolStructured(toolId, args);
    if (!out.ok) return '✕ ' + out.error;
    if (tool.execution === 'local') return out.data;
    return formatToolResult(tool, out.data);
  }

  // v1.3: run a PC-like request the regex parser could not handle
  // through the NATIVE agent loop (src/agent-loop.js) instead of
  // giving up with the "could not quite parse it" message. The
  // model drives DevDeck's tools itself; every call goes through
  // executeToolStructured (approvals, policy, checkpoints), and
  // the loop's circuit breaker stops it repeating the same call.
  // The Demo provider cannot run the loop (canned replies, no tool
  // calling) — callers must check isDemo() first. Returns the
  // assistant message text for the chat.
  async function runAgentLoopChat(input, route) {
    var Tools = window.DevDeckTools;
    var chain = (route && route.chain) || [settings.provider];
    var loopTools = Tools ? Tools.list().filter(function (t) { return !isToolDisabled(t.id); }).map(function (t) {
      var properties = {};
      var required = [];
      (t.args || []).forEach(function (a) {
        properties[a.name] = { type: a.type === 'number' ? 'number' : a.type === 'object' ? 'object' : 'string', description: a.description || '' };
        if (a.required) required.push(a.name);
      });
      return { id: t.id, name: t.id, description: t.description, parameters: { type: 'object', properties: properties, required: required } };
    }) : [];
    var sysPrompt = window.DevDeckPersona ? window.DevDeckPersona.systemPrompt(persona, deckUser) : 'You are Deck, a helpful local AI assistant inside the DevDeck desktop app for Windows.';
    var bot = activeBot();
    if (bot) sysPrompt += '\n\nYou are speaking as ' + bot.name + ', Deck\'s specialist bot. ' + bot.systemPrompt;
    var chat = currentChat();
    var history = (chat ? chat.messages : []).map(function (m) { return { role: m.role, content: m.content }; });
    var providerUsed = null;
    var lastErr = null;
    var loopOut = null;
    var toolsExecuted = 0;
    for (var ci = 0; ci < chain.length; ci++) {
      var providerId = chain[ci];
      var provider = window.DevDeckProviders ? window.DevDeckProviders.get(providerId) : null;
      if (!provider) { lastErr = new Error('Provider "' + providerId + '" is not loaded.'); continue; }
      if (providerId === 'demo') continue; // canned replies cannot call tools
      if (provider.needsKey && !settings.hasApiKey) { lastErr = new Error('The ' + provider.name + ' provider needs an API key (Settings > Provider).'); continue; }
      try {
        loopOut = await window.DevDeckAgentLoop.runAgentLoop({
          chat: function (messages, toolsForCall) {
            return Promise.resolve(provider.chat(messages, {
                            model: (providerId === 'ollama' && settings.provider !== 'ollama') ? 'llama3.1'
                : (route && providerId === route.primary ? route.model : settings.model),
              baseUrl: settings.baseUrl,
              temperature: 0,
              tools: toolsForCall
            })).then(function (r) {
              if (typeof r === 'string') return { text: r, toolCalls: [], usage: { promptTokens: 0, completionTokens: 0 } };
              return { text: r.text || '', toolCalls: r.toolCalls || [], usage: r.usage || { promptTokens: 0, completionTokens: 0 } };
            });
          },
          execute: function (toolId, args) { toolsExecuted++; return executeToolStructured(toolId, args); },
          tools: loopTools,
          messages: history,
          system: sysPrompt,
          mode: 'function-calling',
          maxSteps: 10
        });
        providerUsed = providerId;
        break;
      } catch (err2) {
        lastErr = err2;
        // Never re-run the whole task on the next provider after
        // tools already executed — that duplicates side effects
        // (files written, commands run) with no undo.
        if (toolsExecuted > 0) {
          lastErr = new Error((err2 && err2.message ? err2.message : err2)
            + ' (' + toolsExecuted + ' tool call(s) already ran, so DevDeck did not retry on another provider — check the Activity Log before asking again.)');
          break;
        }
      }
    }
    if (!loopOut) {
      return 'Sorry — that did not work: ' + (lastErr && lastErr.message ? lastErr.message : 'no provider answered') + '\n\nTried: ' + chain.join(' → ') + '. Check Settings > Provider. Demo mode always works without a key.';
    }
    var report = loopOut.finalAnswer || '';
    if (loopOut.error) {
      report += (report ? '\n\n' : '') + 'Stopped: ' + loopOut.error
        + (loopOut.breakerTripped ? ' (the model kept repeating the same call — nothing ran twice)' : '');
    }
    if (loopOut.steps.length) {
      var used = loopOut.steps.map(function (s) { return s.tool; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
      report += '\n\nUsed tools: ' + used.join(', ') + ' (' + loopOut.steps.length + ' call' + (loopOut.steps.length === 1 ? '' : 's') + ').';
    }
    if (!report) report = '(The model finished without an answer.)';
    recordCost(providerUsed, input, report);
    playSound('receive');
    return report;
  }

  function renderTools(filter) {
    var box = $('toolsList');
    if (!box || !window.DevDeckTools) return;
    var tools = window.DevDeckTools.search(filter || '');
    var count = $('toolsCount');
    if (count) count.textContent = tools.length + ' of ' + window.DevDeckTools.list().length + ' tools';
    if (!tools.length) { box.innerHTML = '<p class="muted">No tools match that search.</p>'; return; }
    box.innerHTML = '';
    tools.forEach(function (tool) {
      var row = document.createElement('div');
      row.className = 'tool-row' + (isToolDisabled(tool.id) ? ' disabled-tool' : '');
      var main = document.createElement('div');
      main.className = 'tool-main';
      main.innerHTML = '<span class="tool-name">' + esc(tool.name) + '</span> <span class="risk-badge risk-' + tool.risk + '">' + tool.risk + '</span>' +
        '<div class="tool-desc">' + esc(tool.description) + '</div>' +
        '<div class="tool-meta">' + esc(tool.category) + ' · ' + esc(tool.id) + (tool.execution === 'local' ? ' · runs locally in this window' : ' · via bridge/IPC') + '</div>';
      var toggle = document.createElement('label');
      toggle.className = 'toggle-row';
      toggle.title = isToolDisabled(tool.id) ? 'Turn this tool on' : 'Turn this tool off';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !isToolDisabled(tool.id);
      cb.addEventListener('change', function () {
        setToolDisabled(tool.id, !cb.checked);
        renderTools($('toolsSearchInput') ? $('toolsSearchInput').value : '');
        toast(cb.checked ? 'Tool "' + tool.name + '" enabled.' : 'Tool "' + tool.name + '" disabled — Deck will refuse it.');
      });
      var span = document.createElement('span');
      span.className = 'toggle';
      span.setAttribute('aria-hidden', 'true');
      toggle.appendChild(cb); toggle.appendChild(span);
      var runBtn = document.createElement('button');
      runBtn.className = 'btn-ghost small';
      runBtn.textContent = 'Run';
      runBtn.addEventListener('click', function () {
        var sel = $('toolRunSelect');
        if (sel) sel.value = tool.id;
        var argsEl = $('toolRunArgs');
        if (argsEl) argsEl.value = JSON.stringify(tool.args.reduce(function (o, a) { if (a.required) o[a.name] = a.type === 'object' ? {} : ''; return o; }, {}), null, 2);
        if (argsEl) argsEl.focus();
      });
      row.appendChild(main); row.appendChild(toggle); row.appendChild(runBtn);
      box.appendChild(row);
    });
    toolsRendered = true;
    renderToolRunSelect();
  }

  function renderToolRunSelect() {
    var sel = $('toolRunSelect');
    if (!sel || !window.DevDeckTools) return;
    var current = sel.value;
    sel.innerHTML = '';
    window.DevDeckTools.list().forEach(function (tool) {
      var opt = document.createElement('option');
      opt.value = tool.id;
      opt.textContent = tool.name + ' (' + tool.category + ', ' + tool.risk + ')';
      sel.appendChild(opt);
    });
    if (current) sel.value = current;
  }

  async function refreshScreens() {
    var box = $('screenList');
    if (!box) return;
    if (!window.devdeck || !window.devdeck.screen) {
      box.innerHTML = '<p class="muted">Screen listing needs the DevDeck desktop app (Electron desktopCapturer).</p>';
      return;
    }
    box.innerHTML = '<p class="muted">Listing windows…</p>';
    var result = await window.devdeck.screen.list();
    if (!result || !result.ok) {
      box.innerHTML = '<p class="muted">Could not list windows: ' + esc(result && result.error ? result.error : 'failed') + '</p>';
      return;
    }
    var sources = result.sources || [];
    if (!sources.length) { box.innerHTML = '<p class="muted">No windows found (sensitive windows are filtered out).</p>'; return; }
    box.innerHTML = '';
    sources.forEach(function (src) {
      var row = document.createElement('div');
      row.className = 'screen-row';
      var name = document.createElement('span');
      name.className = 'screen-name';
      name.textContent = src.name;
      var type = document.createElement('span');
      type.className = 'screen-type';
      type.textContent = src.type;
      var focusBtn = document.createElement('button');
      focusBtn.className = 'btn-ghost small';
      focusBtn.textContent = src.type === 'screen' ? 'Focus (n/a)' : 'Focus';
      focusBtn.disabled = src.type === 'screen';
      focusBtn.addEventListener('click', async function () {
        var res = await window.devdeck.screen.focus(src.name);
        if (!res || !res.ok) { toast('Could not focus: ' + (res && res.error ? res.error : 'failed')); return; }
        $('screenFocusState').textContent = 'Deck is controlling "' + src.name + '" — pause any time to take over.';
        setControlBanner(false, 'Deck is controlling ' + src.name + ' — pause any time to take over.');
        toast('Focused "' + src.name + '".');
      });
      row.appendChild(name); row.appendChild(type); row.appendChild(focusBtn);
      box.appendChild(row);
    });
    screensRendered = true;
  }

  function renderIntegrations() {
    var box = $('integrationsList');
    if (!box || !window.DevDeckIntegrations) return;
    box.innerHTML = '';
    window.DevDeckIntegrations.list().forEach(function (ig) {
      var row = document.createElement('div');
      row.className = 'integration-row';
      row.innerHTML = '<span class="integration-name">' + esc(ig.name) + '</span>' +
        '<span class="integration-status status-' + ig.status + '">' + esc(window.DevDeckIntegrations.statusLabel(ig.status)) + '</span>' +
        '<div class="integration-desc">' + esc(ig.description) + '</div>' +
        '<div class="integration-setup">' + esc(ig.requires) + '<br>' + ig.setup.map(function (s, i) { return (i + 1) + '. ' + esc(s); }).join('<br>') + '</div>';
      box.appendChild(row);
    });
  }

  function renderRouterLabels() {
    var box = $('routerLabels');
    if (!box || !window.DevDeckRouter) return;
    box.innerHTML = '';
    ['demo', 'openai', 'ollama', 'gemini', 'custom'].forEach(function (id) {
      var label = window.DevDeckRouter.describeProvider(id);
      var row = document.createElement('div');
      row.className = 'integration-row';
      row.innerHTML = '<span class="integration-name">' + esc(id) + '</span> <span class="muted small">' + esc(label.cost) + ' · ' + esc(label.speed) + '</span>' +
        '<div class="integration-desc">' + esc(label.quality) + ' — ' + esc(label.note) + '</div>';
      box.appendChild(row);
    });
  }

  async function loadWebDomains() {
    var input = $('webDomainsInput');
    if (!input || !window.devdeck || !window.devdeck.webfetch) return;
    try {
      var res = await window.devdeck.webfetch.getDomains();
      if (res && res.ok) input.value = (res.domains || []).join(', ');
    } catch {}
  }

  function routineDue(routine, now) {
    if (!routine.enabled || !routine.schedule || !routine.schedule.enabled) return false;
    if (routine.schedule.kind === 'every-minutes') {
      var minutes = routine.schedule.minutes;
      if (!(minutes >= 1)) return false;
      return Date.now() - (routine.schedule.lastRun || 0) >= minutes * 60000;
    }
    if (routine.schedule.kind === 'daily') {
      var parts = String(routine.schedule.time || '08:00').split(':');
      var target = new Date(now); target.setHours(parseInt(parts[0], 10), parseInt(parts[1], 10), 0, 0);
      var lastRunDate = routine.schedule.lastRun ? new Date(routine.schedule.lastRun) : null;
      return now >= target && (!lastRunDate || lastRunDate.toDateString() !== now.toDateString());
    }
    return false;
  }
  async function runScheduledNow(onlyDue) {
    var ran = false;
    for (var i = 0; i < routines.length; i++) {
      var routine = routines[i];
      var shouldRun = onlyDue ? routineDue(routine, new Date())
        : (routine.enabled && routine.schedule && routine.schedule.enabled);
      if (shouldRun) {
        ran = true;
        routine.schedule.lastRun = Date.now();
        saveRoutines();
        await runRoutine(routine, 'schedule');
      }
    }
    addActivity('scheduled-run', ran ? 'Ran scheduled routines' : 'No routines were due', 'ok', 'schedule');
    toast(ran ? 'Scheduled routines finished.' : 'No routines were due.');
    return ran;
  }

  // ---------- views ----------
  function switchView(view) {
    var isChat = view === 'chat';
    var isPc = view === 'pc';
    var isTools = view === 'tools';
    var isScreen = view === 'screen';
    var isSkills = view === 'skills';
    var isBots = view === 'bots';
    $('chatView').classList.toggle('hidden', !isChat);
    $('pcView').classList.toggle('hidden', !isPc);
    $('toolsView').classList.toggle('hidden', !isTools);
    $('screenView').classList.toggle('hidden', !isScreen);
    $('skillsView').classList.toggle('hidden', !isSkills);
    $('botsView').classList.toggle('hidden', !isBots);
    $('tabChat').classList.toggle('active', isChat);
    $('tabPc').classList.toggle('active', isPc);
    $('tabTools').classList.toggle('active', isTools);
    $('tabScreen').classList.toggle('active', isScreen);
    $('tabSkills').classList.toggle('active', isSkills);
    $('tabBots').classList.toggle('active', isBots);
    $('tabChat').setAttribute('aria-selected', String(isChat));
    $('tabPc').setAttribute('aria-selected', String(isPc));
    $('tabTools').setAttribute('aria-selected', String(isTools));
    $('tabScreen').setAttribute('aria-selected', String(isScreen));
    $('tabSkills').setAttribute('aria-selected', String(isSkills));
    $('tabBots').setAttribute('aria-selected', String(isBots));
    $('searchBox').style.display = isChat ? '' : 'none';
    $('chatList').style.display = isChat ? '' : 'none';
    if (isPc) { loadPcInfoAndBridge(); loadCheckpoints(); }
    // v1.1: Tools and Screen views render lazily, on first open — the
    // app starts lean and only builds these lists when you ask for them.
    if (isTools && !toolsRendered) renderTools('');
    if (isScreen && !screensRendered) refreshScreens();
    if (isSkills) { renderRoutines(); renderSchedules(); renderBuiltinSkills(); }
    if (isBots) { renderBots(); }
  }

  async function loadPcInfoAndBridge() {
    try { await ensurePcPaths(); } catch {}
    try { await loadBridgeStatus(); } catch {}
  }

  // ---------- settings ----------
  function openSettings(sectionId) {
    loadSettingsIntoForm();
    loadAllowedFolders();
    loadBridgeStatus();
    $('settingsOverlay').classList.remove('hidden');
    if (sectionId) {
      var el = $(sectionId);
      if (el) setTimeout(function () { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
    }
  }
  function closeSettings() { $('settingsOverlay').classList.add('hidden'); }

  function loadSettingsIntoForm() {
    $('apiKeyInput').value = ''; // never populated with the stored key
    loadSecureKeyIntoForm();
    loadSandboxAndApps();
    $('modelInput').value = settings.model || 'gpt-4o-mini';
    $('baseUrlInput').value = settings.baseUrl || 'https://api.openai.com/v1';
    $('temperatureInput').value = settings.temperature;
    $('temperatureValue').textContent = String(settings.temperature);
    $('demoToggle').checked = settings.provider === 'demo' || !!settings.demoMode;
    $('themeToggle').checked = settings.theme === 'light';
    var gs = $('glassSelect'); if (gs) gs.value = settings.glass || 'subtle';
    var providerSelect = $('providerSelect');
    if (providerSelect) providerSelect.value = settings.provider || 'demo';
    syncAlwaysAllowToggle();
    var cap = $('spendCapInput'); if (cap) cap.value = settings.spendCap;
    var price = $('priceInput'); if (price) price.value = settings.pricePer1k;
    var hk = $('hotkeyInput'); if (hk) hk.value = settings.hotkey || 'CommandOrControl+Alt+Space';
    var pn = $('personaNameInput'); if (pn) pn.value = persona.name || 'Deck';
    var pv = $('personaVibeSelect'); if (pv) pv.value = persona.vibe || 'warm';
    var pe = $('personaEmojiSelect'); if (pe) pe.value = persona.emoji || 'subtle';
    var pg = $('personaGreetingSelect'); if (pg) pg.value = persona.greeting || 'time-aware';
    var pc2 = $('personaCelebrationsSelect'); if (pc2) pc2.value = persona.celebrations || 'on';
    var pp = $('personaProactiveToggle'); if (pp) pp.checked = persona.proactive !== false;
    var ps = $('personaSoundsToggle'); if (ps) ps.checked = !!persona.sounds;
    renderApprovalRows();
    loadApprovalsFromMain();
    renderCostBreakdown();
    renderMcpList();
    // v1.1: router mode + provider cost/quality labels, tray, web
    // fetch allowlist, integrations.
    var rm = $('routerModeSelect'); if (rm) rm.value = settings.routerMode || 'auto';
    renderRouterLabels();
    renderIntegrations();
    loadWebDomains();
    if (window.devdeck && window.devdeck.tray) {
      window.devdeck.tray.get().then(function (res) {
        var t = $('trayMinimizeToggle');
        if (t && res && res.ok) t.checked = !!res.trayMinimize;
      }).catch(function () {});
    }
    if (window.devdeck && window.devdeck.appVersion) {
      window.devdeck.appVersion().then(function (v) { $('appVersion').textContent = 'DevDeck ' + v; }).catch(function () {});
    }
  }
  function syncAlwaysAllowToggle() {
    var t = $('alwaysAllowToggle');
    if (t) t.checked = sessionAlwaysAllow;
  }

  async function loadSandboxAndApps() {
    if (!hasPc()) return;
    try {
      var res = await window.devdeck.pc.getSettings();
      var sel = $('sandboxModeSelect');
      if (sel) sel.value = res.sandboxMode || 'workspace';
      var box = $('allowedAppsList');
      if (box) {
        box.innerHTML = '';
        var apps = ['notepad', 'calculator', 'paint', 'explorer', 'wordpad', 'cmd', 'powershell'];
        var allowed = res.allowedApps || apps;
        apps.forEach(function (appName) {
          var row = document.createElement('label');
          row.className = 'approval-row';
          var span = document.createElement('span'); span.textContent = appName;
          var cb = document.createElement('input');
          cb.type = 'checkbox'; cb.checked = allowed.indexOf(appName) >= 0; cb.dataset.app = appName;
          row.appendChild(span); row.appendChild(cb); box.appendChild(row);
        });
      }
    } catch {}
  }
  function readAllowedApps() {
    var box = $('allowedAppsList');
    if (!box) return null;
    var out = [];
    box.querySelectorAll('input[type="checkbox"]').forEach(function (cb) { if (cb.checked) out.push(cb.dataset.app); });
    return out;
  }
  async function loadAllowedFolders() {
    var list = $('allowedFoldersList');
    if (!list || !hasPc()) { if (list) list.innerHTML = '<p class="muted">Allowed folders are managed in the desktop app.</p>'; return; }
    try {
      var res = await window.devdeck.pc.getSettings();
      var folders = res && res.allowedFolders ? res.allowedFolders : [];
      var allowShell = res ? res.allowShell : true;
      var toggle = $('allowShellToggle');
      if (toggle) toggle.checked = allowShell !== false;
      list.innerHTML = '';
      folders.forEach(function (folder) {
        var row = document.createElement('div');
        row.className = 'allowed-row';
        var span = document.createElement('span');
        span.textContent = folder;
        var btn = document.createElement('button');
        btn.textContent = 'Remove';
        btn.addEventListener('click', async function () {
          var next = folders.filter(function (f) { return f !== folder; });
          if (!next.length) { toast('Keep at least one allowed folder.'); return; }
          await window.devdeck.pc.setSettings({ allowedFolders: next });
          pcPaths = null;
          loadAllowedFolders();
          toast('Folder removed from allowed folders.');
        });
        row.appendChild(span);
        row.appendChild(btn);
        list.appendChild(row);
      });
    } catch { list.innerHTML = '<p class="muted">Could not load allowed folders.</p>'; }
  }

  async function saveSettingsFromForm() {
    var provider = $('providerSelect') ? $('providerSelect').value : settings.provider;
    settings.provider = provider;
    // API key goes to OS credential storage in main, never
    // localStorage. Blank means "keep the saved key".
    var newApiKey = $('apiKeyInput').value.trim();
    var saveProblems = [];
    if (newApiKey && window.devdeck && window.devdeck.secureKey) {
      try {
        var keyRes = await window.devdeck.secureKey.set(newApiKey);
        if (!keyRes || !keyRes.ok) saveProblems.push('API key: ' + (keyRes && keyRes.error ? keyRes.error : 'could not save'));
        else settings.hasApiKey = true;
      } catch (e) { saveProblems.push('API key: ' + e.message); }
    }
    settings.model = $('modelInput').value.trim() || 'gpt-4o-mini';
    settings.baseUrl = $('baseUrlInput').value.trim() || 'https://api.openai.com/v1';
    var tempVal = parseFloat($('temperatureInput').value);
    settings.temperature = isNaN(tempVal) ? 0.7 : tempVal;
    settings.demoMode = provider === 'demo' || $('demoToggle').checked;
    if (provider !== 'demo') settings.demoMode = false;
    settings.theme = $('themeToggle').checked ? 'light' : 'dark';
    var gs2 = $('glassSelect'); if (gs2) settings.glass = gs2.value || 'subtle';
    settings.spendCap = Math.max(0, parseFloat($('spendCapInput').value) || 0);
    settings.pricePer1k = Math.max(0, parseFloat($('priceInput').value) || 0);
    settings.planMode = planMode;
    if ($('hotkeyInput').value.trim()) settings.hotkey = $('hotkeyInput').value.trim();
    // v1.1: smart routing mode.
    var rm2 = $('routerModeSelect');
    if (rm2) settings.routerMode = rm2.value || 'auto';
    // v3 persona settings.
    persona.name = ($('personaNameInput').value || 'Deck').trim() || 'Deck';
    persona.vibe = $('personaVibeSelect').value || 'warm';
    persona.emoji = $('personaEmojiSelect').value || 'subtle';
    persona.greeting = $('personaGreetingSelect').value || 'time-aware';
    persona.celebrations = $('personaCelebrationsSelect').value || 'on';
    persona.proactive = $('personaProactiveToggle').checked;
    persona.sounds = $('personaSoundsToggle').checked;
    savePersona();
    applyPersona();
    saveSettings();
    if (window.devdeck && window.devdeck.hotkey) { try { await window.devdeck.hotkey.set(settings.hotkey); } catch {} }
    // Per-category approvals -> main process (enforced there for 'deny').
    // v1.0: also persist sandbox mode + allowed apps.
    if (hasPc()) {
      try {
        var cur2 = await window.devdeck.pc.getSettings();
        var allowedApps = readAllowedApps();
        var pcRes = await window.devdeck.pc.setSettings({ allowedFolders: cur2.allowedFolders, allowShell: $('allowShellToggle').checked, approvals: readApprovalRows(), sandboxMode: $('sandboxModeSelect') ? $('sandboxModeSelect').value : 'workspace', allowedApps: allowedApps });
        if (pcRes && !pcRes.ok) saveProblems.push('PC Access: ' + pcRes.error);
      } catch {}
    }
    applyTheme();
    updateModeLabels();
    // PC Access toggles
    if (hasPc()) {
      try {
        var cur = await window.devdeck.pc.getSettings();
        await window.devdeck.pc.setSettings({ allowedFolders: cur.allowedFolders, allowShell: $('allowShellToggle').checked });
      } catch {}
    }
    if (hasBridge() && window.devdeck.bridge.setAlwaysAllow) {
      try {
        var aaRes = await window.devdeck.bridge.setAlwaysAllow($('alwaysAllowToggle').checked);
        if (aaRes && aaRes.ok) sessionAlwaysAllow = $('alwaysAllowToggle').checked;
        else { sessionAlwaysAllow = false; syncAlwaysAllowToggle(); if (aaRes) saveProblems.push('Always allow: ' + aaRes.error); }
      } catch {}
    }
    // Bridge toggles
    if (hasBridge()) {
      try {
        var brRes = await window.devdeck.bridge.setSettings({ allowRemoteCommands: $('allowRemoteToggle').checked, autoApprovePaired: $('autoApproveToggle').checked });
        if (brRes && !brRes.ok) saveProblems.push('Bridge: ' + brRes.error);
      } catch {}
    }
    // v1.1: tray + web fetch allowlist (main-process store).
    if (window.devdeck && window.devdeck.tray) {
      try { await window.devdeck.tray.set($('trayMinimizeToggle').checked); } catch {}
    }
    if (window.devdeck && window.devdeck.webfetch) {
      try {
        var domains = $('webDomainsInput').value.split(',').map(function (d) { return d.trim().toLowerCase(); }).filter(Boolean);
        var wfRes = await window.devdeck.webfetch.setDomains(domains);
        if (wfRes && !wfRes.ok) saveProblems.push('Web fetch: ' + wfRes.error);
      } catch {}
    }
    closeSettings();
    renderMessages();
    toast(saveProblems.length ? 'Settings saved with problems — ' + saveProblems.join('; ') : 'Settings saved.');
  }

  function applyTheme() {
    document.body.setAttribute('data-theme', settings.theme === 'light' ? 'light' : 'dark');
    // 1.8.0: glass setting drives the frosted overlays (palette, modals, toasts).
    var g = settings.glass === 'off' ? 'off' : (settings.glass === 'frosted' ? 'frosted' : 'subtle');
    document.body.setAttribute('data-glass', g);
  }
  function updateModeLabels() {
    var label = isDemo() ? 'Demo mode' : providerName();
    $('titlebarMode').textContent = label;
    $('modeText').textContent = label;
    $('composerMode').textContent = isDemo()
      ? 'Demo mode — no API key set. Add one in Settings to use a real model.'
      : 'Using ' + providerName() + ' · ' + settings.model;
    var hint = $('emptyHint');
    if (hint) hint.textContent = isDemo()
      ? 'DevDeck Assistant runs locally in this app — it is not a remote chat. You’re in demo mode. Add an API key in Settings to chat with a real model.'
      : 'DevDeck Assistant runs locally in this app, using ' + providerName() + ' (' + settings.model + ').';
  }

  // ---------- Bridge & Pairing UI ----------
  async function loadBridgeStatus() {
    if (!hasBridge()) {
      var s = $('bridgeStatus');
      if (s) s.textContent = 'Bridge is available only in the DevDeck desktop app (Electron).';
      var pill = $('bridgeText');
      if (pill) pill.textContent = 'Bridge: desktop app only';
      return;
    }
    try {
      var st = await window.devdeck.bridge.getStatus();
      bridgeStatusCache = st;
      var statusEl = $('bridgeStatus');
      if (statusEl) {
        statusEl.textContent = st.running
          ? '● Running on ' + st.url + ' (localhost only)' + (st.wsAvailable ? ' · HTTP + WebSocket' : ' · HTTP only (install the ws package for WebSocket)')
          : '○ Bridge is not running.';
        statusEl.classList.toggle('live', !!st.running);
      }
      var pillEl = $('bridgeText');
      if (pillEl) pillEl.textContent = st.running ? 'Bridge: :' + st.port + (st.allowRemoteCommands ? ' · remote ON' : ' · remote OFF') : 'Bridge: off';
      $('deviceIdText').textContent = st.deviceId || '—';
      $('pairingCodeText').textContent = st.codeExpired ? 'Expired — reveal for a fresh code' : 'Hidden — reveal to pair (expires in 10 min)';
      $('tokenMaskedText').textContent = st.tokenMasked || '—';
      var remote = $('allowRemoteToggle');
      if (remote) remote.checked = !!st.allowRemoteCommands;
      var auto = $('autoApproveToggle');
      if (auto) auto.checked = !!st.autoApprovePaired;
      var clients = $('pairedClientsList');
      if (clients) {
        if (!st.pairedClients || !st.pairedClients.length) clients.innerHTML = '<p class="muted">No paired clients yet.</p>';
        else {
          clients.innerHTML = '';
          st.pairedClients.forEach(function (c) {
            var row = document.createElement('div');
            row.className = 'allowed-row';
            var span = document.createElement('span');
            span.textContent = c.name + ' — paired ' + new Date(c.pairedAt).toLocaleString();
            row.appendChild(span);
            if (c.id && window.devdeck.bridge.revokeClient) {
              var btn = document.createElement('button');
              btn.textContent = 'Revoke';
              btn.addEventListener('click', async function () {
                var res = await window.devdeck.bridge.revokeClient(c.id);
                if (res && res.ok) { toast('Client revoked.'); loadBridgeStatus(); }
                else toast(res && res.error ? res.error : 'Could not revoke client.');
              });
              row.appendChild(btn);
            }
            clients.appendChild(row);
          });
        }
      }
      var log = await window.devdeck.bridge.getLog();
      renderBridgeLog(log && log.entries ? log.entries : []);
    } catch (err) {
      var el = $('bridgeStatus');
      if (el) el.textContent = 'Could not load bridge status: ' + (err && err.message ? err.message : err);
    }
  }

  function copyText(text, label) {
    var done = function () { toast(label + ' copied.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
    else done();
  }

  // ---------- wiring ----------
  function wireEvents() {
    $('btnMin').addEventListener('click', function () { if (window.devdeck) window.devdeck.window.minimize(); });
    $('btnMax').addEventListener('click', function () { if (window.devdeck) window.devdeck.window.maximize(); });
    $('btnClose').addEventListener('click', function () { if (window.devdeck) window.devdeck.window.close(); });
    $('btnCollapse').addEventListener('click', function () { $('sidebar').classList.toggle('collapsed'); });
    $('btnNewChat').addEventListener('click', function () { newChat(); switchView('chat'); });
    $('tabChat').addEventListener('click', function () { switchView('chat'); });
    $('tabPc').addEventListener('click', function () { switchView('pc'); });
    $('tabTools').addEventListener('click', function () { switchView('tools'); });
    $('tabScreen').addEventListener('click', function () { switchView('screen'); });
    $('tabSkills').addEventListener('click', function () { switchView('skills'); });
    $('tabBots').addEventListener('click', function () { switchView('bots'); });
    // v1.1: Tools view search + run, Screen view refresh + pause.
    $('toolsSearchInput').addEventListener('input', function () { renderTools($('toolsSearchInput').value); });
    $('btnRunTool').addEventListener('click', async function () {
      var toolId = $('toolRunSelect').value;
      var argsText = $('toolRunArgs').value.trim() || '{}';
      var args = {};
      try { args = JSON.parse(argsText); }
      catch (e) { $('toolsOutput').textContent = '✕ Arguments must be valid JSON. ' + e.message; return; }
      $('toolsOutput').textContent = 'Running ' + toolId + '…';
      $('toolsOutput').textContent = await runTool(toolId, args);
    });
    $('btnRefreshScreens').addEventListener('click', refreshScreens);
    $('btnScreenPause').addEventListener('click', async function () {
      if (window.devdeck && window.devdeck.control) await window.devdeck.control.setPaused(true);
      setControlBanner(true, 'Control paused — you have the machine.');
      $('screenFocusState').textContent = 'Control paused — Deck is not controlling any window right now.';
      toast('Control paused. Deck will not open apps or run commands.');
    });
    // v1.0: control Pause/Takeover banner.
    $('btnControlTakeover').addEventListener('click', async function () {
      var paused = $('controlBanner').dataset.paused !== 'true';
      if (window.devdeck && window.devdeck.control) await window.devdeck.control.setPaused(paused);
      setControlBanner(paused, paused ? 'Control paused — you have the machine. Deck will not open apps or run commands until you resume.' : 'Deck is controlling an app.');
      toast(paused ? 'Control paused. Deck will not open apps or run commands.' : 'Control resumed.');
    });
    if (window.devdeck && window.devdeck.control) {
      window.devdeck.control.onPaused(function (paused) {
        setControlBanner(paused, paused ? 'Control paused — you have the machine.' : 'Deck is controlling an app.');
      });
    }
    $('btnSandboxLaunched').addEventListener('click', async function () {
      if (window.devdeck && window.devdeck.control) { await window.devdeck.control.sandboxLaunched(); toast('Noted — Windows Sandbox launched. DevDeck will allow commands in Sandbox mode now.'); }
      else toast('Sandbox launch is recorded only in the DevDeck desktop app.');
    });
    $('btnMemory').addEventListener('click', openMemory);
    $('btnCloseMemory').addEventListener('click', function () { $('memoryOverlay').classList.add('hidden'); });
    $('memoryOverlay').addEventListener('click', function (e) { if (e.target === $('memoryOverlay')) $('memoryOverlay').classList.add('hidden'); });
    $('btnSaveMemory').addEventListener('click', async function () {
      if (!window.devdeck || !window.devdeck.memory) { toast('Memory needs the DevDeck desktop app.'); return; }
      stampMemoryLines($('memoryText').value);
      await window.devdeck.memory.set('memory', $('memoryText').value);
      await window.devdeck.memory.set('user', $('userText').value);
      renderMemoryEntries($('memoryText').value);
      toast('Memory saved — plain text, on this PC.');
    });
    $('btnExportMemory').addEventListener('click', function () {
      var blob = new Blob([$('memoryText').value + '\n\n# USER.md\n\n' + $('userText').value], { type: 'text/markdown' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'devdeck-memory.md'; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
    $('btnPlanMode').addEventListener('click', function () {
      planMode = !planMode;
      settings.planMode = planMode; saveSettings();
      $('btnPlanMode').classList.toggle('active', planMode);
      $('btnPlanMode').textContent = planMode ? '📋 Plan mode: On' : '📋 Plan mode: Off';
      $('planHint').textContent = planMode ? 'Plan mode: DevDeck shows a plan and waits for approval.' : 'Act mode: PC tasks ask once, then run.';
      toast(planMode ? 'Plan mode on — nothing runs until you approve the plan.' : 'Plan mode off.');
    });
    $('btnVoice').addEventListener('click', startDictation);
    $('btnResetCost').addEventListener('click', function () {
      costState = { tokens: 0, spend: 0, byProvider: {} };
      saveCost(); renderCost(); toast('Session cost reset.');
    });
    $('btnRevokeAll').addEventListener('click', async function () {
      sessionAlwaysAllow = false;
      syncAlwaysAllowToggle();
      if (hasBridge() && window.devdeck.bridge.setAlwaysAllow) {
        try { await window.devdeck.bridge.setAlwaysAllow(false); } catch {}
      }
      toast('All “Always allow for this session” rules revoked. Approvals will ask again.');
    });
    $('btnAddRoutine').addEventListener('click', function () {
      var name = $('newRoutineName').value.trim();
      var stepsText = $('newRoutineText').value.trim();
      if (!name || !stepsText) { toast('Give the routine a name and at least one step.'); return; }
      routines.push({ id: uid(), name: name, description: '', steps: stepsText.split(/\n/).map(function (l) { return l.trim(); }).filter(Boolean), enabled: true, createdAt: Date.now(), schedule: null });
      saveRoutines(); renderRoutines();
      $('newRoutineName').value = ''; $('newRoutineText').value = '';
      toast('Routine added.');
    });
    $('btnAddMcp').addEventListener('click', function () {
      var name = $('mcpNameInput').value.trim();
      var cmd = $('mcpCmdInput').value.trim();
      var args = $('mcpArgsInput').value.trim().split(/\s+/).filter(Boolean);
      if (!name || !cmd) { toast('An MCP server needs a name and a command.'); return; }
      // v1.8.0: args can hold secrets — warn, do not block.
      if (window.DevDeckRedact && args.some(function (a) { return window.DevDeckRedact.looksLikeSecret(a); })) {
        toast('Warning: an argument looks like a secret (token/key). It is stored in DevDeck\'s local store file — do not share that file.');
      }
      mcpServers.push({ id: uid(), name: name, command: cmd, args: args, enabled: true });
      saveMcpServers(); renderMcpList();
      $('mcpNameInput').value = ''; $('mcpCmdInput').value = ''; $('mcpArgsInput').value = '';
      toast('MCP server added. Test it before relying on it.');
    });
    $('btnRecordRoutine').addEventListener('click', function () {
      if (!recording) {
        recording = true; recordingSteps = [];
        $('btnRecordRoutine').classList.add('recording');
        $('btnRecordRoutine').textContent = '■ Stop recording';
        $('recordStatus').textContent = 'Recording — run PC tasks in Chat or here; they will be saved as steps.';
      } else {
        recording = false;
        $('btnRecordRoutine').classList.remove('recording');
        $('btnRecordRoutine').textContent = '● Record routine';
        $('recordStatus').textContent = 'Not recording.';
        if (!recordingSteps.length) { toast('Nothing was recorded — run a PC task while recording.'); return; }
        var name = window.prompt('Name this routine', 'My routine');
        if (!name) return;
        routines.push({ id: uid(), name: name.trim(), description: 'Recorded in DevDeck.', steps: recordingSteps.map(function (s) { return s.label; }), enabled: true, createdAt: Date.now(), schedule: null });
        saveRoutines(); renderRoutines();
        toast('Routine “' + name.trim() + '” saved with ' + recordingSteps.length + ' step(s). Note: recorded steps replay as their parsed actions; re-check them in Skills before scheduling.');
        recordingSteps = [];
      }
    });
    $('btnRefreshCheckpoints').addEventListener('click', loadCheckpoints);
    $('searchInput').addEventListener('input', renderChatList);
    $('btnSettings').addEventListener('click', function () { openSettings(); });
    $('btnBridgeSettings').addEventListener('click', function () { openSettings('bridgeSection'); });
    $('btnCloseSettings').addEventListener('click', closeSettings);
    $('settingsOverlay').addEventListener('click', function (e) { if (e.target === $('settingsOverlay')) closeSettings(); });
    $('btnSaveSettings').addEventListener('click', saveSettingsFromForm);
    $('btnToggleKey').addEventListener('click', function () {
      var input = $('apiKeyInput');
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $('btnToggleKey').textContent = show ? 'Hide' : 'Show';
    });
    $('temperatureInput').addEventListener('input', function () { $('temperatureValue').textContent = $('temperatureInput').value; });
    $('demoToggle').addEventListener('change', function () {
      var sel = $('providerSelect');
      if (sel) sel.value = $('demoToggle').checked ? 'demo' : 'openai';
    });
    var providerSelect = $('providerSelect');
    if (providerSelect) providerSelect.addEventListener('change', function () {
      $('demoToggle').checked = providerSelect.value === 'demo';
    });

    // Chat composer
    var input = $('composerInput');
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 160) + 'px';
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendCurrent(); }
    });
    $('btnSend').addEventListener('click', sendCurrent);
    function sendCurrent() {
      var text = input.value;
      input.value = '';
      input.style.height = 'auto';
      sendMessage(text);
    }
    document.addEventListener('click', function (e) {
      var chip = e.target.closest('.chip[data-prompt]');
      if (chip) { sendMessage(chip.getAttribute('data-prompt')); }
      var pcChip = e.target.closest('.chip.pc-example');
      if (pcChip) { $('pcInput').value = pcChip.getAttribute('data-pc'); runPcPanel(); }
    });

    $('chatTitle').addEventListener('click', function () {
      var chat = currentChat();
      if (!chat) return;
      var next = window.prompt('Rename chat', chat.title);
      if (next && next.trim()) { chat.title = next.trim(); saveChats(); renderChatList(); renderMessages(); }
    });
    $('btnRename').addEventListener('click', function () { $('chatTitle').click(); });
    $('btnClear').addEventListener('click', function () {
      var chat = currentChat();
      if (!chat) return;
      chat.messages = [];
      saveChats();
      renderMessages();
      toast('Chat cleared.');
    });
    $('btnDelete').addEventListener('click', function () {
      var chat = currentChat();
      if (chat) deleteChat(chat.id);
    });

    // Settings: local data + allowed folders
    $('btnExport').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(chats, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'devdeck-chats.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
    $('btnClearAll').addEventListener('click', async function () {
      var okClear = await showConfirm({ title: 'Delete all chats?', detail: 'This deletes every chat stored in DevDeck on this PC. This cannot be undone.', path: chats.length + ' chat(s)' });
      if (!okClear) return;
      chats = [];
      saveChats();
      newChat();
      toast('All chats deleted.');
    });
    $('btnAddFolder').addEventListener('click', async function () {
      var folder = $('newFolderInput').value.trim();
      if (!folder) { toast('Type a folder path first, or use Browse….'); return; }
      if (!hasPc()) { toast('Allowed folders are managed in the desktop app.'); return; }
      var cur = await window.devdeck.pc.getSettings();
      var next = cur.allowedFolders.slice();
      if (!next.includes(folder)) next.push(folder);
      var addRes = await window.devdeck.pc.setSettings({ allowedFolders: next });
      if (addRes && !addRes.ok) { toast(addRes.error); return; }
      $('newFolderInput').value = '';
      pcPaths = null;
      loadAllowedFolders();
      toast('Folder added to allowed folders.');
    });
    $('btnBrowseFolder').addEventListener('click', async function () {
      if (!hasPc()) { toast('Folder browsing needs the desktop app.'); return; }
      var res = await window.devdeck.pc.chooseFolder();
      if (res && res.folder) { $('newFolderInput').value = res.folder; }
    });

    // Bridge & Pairing buttons
    $('btnCopyCode').addEventListener('click', async function () {
      // Native dialog in main shows the code; it never enters this page.
      if (hasBridge() && window.devdeck.bridge.revealPairingCode) {
        var res = await window.devdeck.bridge.revealPairingCode();
        if (res && !res.ok) toast(res.error);
        loadBridgeStatus();
      }
    });
    $('btnCopyToken').addEventListener('click', async function () {
      if (hasBridge() && window.devdeck.bridge.copyToken) {
        var res = await window.devdeck.bridge.copyToken();
        toast(res && res.ok ? 'Master token copied.' : (res && res.error ? res.error : 'Token not copied.'));
      }
    });
    $('btnRotateCode').addEventListener('click', async function () {
      if (!hasBridge()) return;
      await window.devdeck.bridge.rotateCode();
      await loadBridgeStatus();
      toast('Pairing code rotated.');
    });
    $('btnRotateToken').addEventListener('click', async function () {
      if (!hasBridge()) return;
      var okRotate = await showConfirm({ title: 'Rotate the bridge token?', detail: 'Every paired client will be signed out and must pair again with the new code.', path: '' });
      if (!okRotate) return;
      await window.devdeck.bridge.rotateToken();
      await loadBridgeStatus();
      toast('Bridge token rotated. Paired clients must pair again.');
    });
    $('btnRevokePairing').addEventListener('click', async function () {
      if (!hasBridge()) return;
      var okRevoke = await showConfirm({ title: 'Revoke pairing?', detail: 'This rotates both the pairing code and the token and removes every paired client.', path: '' });
      if (!okRevoke) return;
      await window.devdeck.bridge.revokePairing();
      await loadBridgeStatus();
      toast('Pairing revoked. New code generated.');
    });
    $('btnClearBridgeLog').addEventListener('click', async function () {
      if (hasBridge()) await window.devdeck.bridge.clearLog();
      renderBridgeLog([]);
    });

    // PC panel
    $('btnRunPc').addEventListener('click', runPcPanel);
    $('pcInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') runPcPanel(); });
    $('qaCreateFile').addEventListener('click', function () { quickPc('create-file'); });
    $('qaCreateFolder').addEventListener('click', function () { quickPc('create-folder'); });
    $('qaListDesktop').addEventListener('click', function () { runPcText('list files on Desktop'); });
    $('qaOpenNotepad').addEventListener('click', function () { runPcText('open Notepad'); });
    $('qaOpenCalc').addEventListener('click', function () { runPcText('open Calculator'); });
    $('qaRunCommand').addEventListener('click', function () {
      var cmd = window.prompt('Run command (asks for approval first)', 'dir');
      if (cmd) runPcText('run command ' + cmd);
    });
    $('btnClearLog').addEventListener('click', function () {
      activityLog = [];
      saveLog();
      renderActivityLog();
    });

    // Approval dialog buttons
    $('btnConfirmApprove').addEventListener('click', function () { closeConfirm(true); });
    $('btnConfirmCancel').addEventListener('click', function () { closeConfirm(false); });
    $('confirmOverlay').addEventListener('click', function (e) { if (e.target === $('confirmOverlay')) closeConfirm(false); });

    // Keyboard shortcuts
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); switchView('chat'); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
      if (e.key === 'Escape') { closePalette(); closeSettings(); }
    });

    // v3: idea of the day + onboarding buttons + palette input.
    var ideaBtn = $('btnIdeaTry');
    if (ideaBtn) ideaBtn.addEventListener('click', function () {
      var idea = $('ideaText') ? $('ideaText').textContent : '';
      if (idea) sendMessage(idea);
    });
    $('btnOnboardSave').addEventListener('click', async function () {
      var name = $('onboardName').value.trim();
      var asst = $('onboardAssistantName').value.trim() || 'Deck';
      var cares = [$('onboardCare1').value.trim(), $('onboardCare2').value.trim(), $('onboardCare3').value.trim()].filter(Boolean);
      deckUser = { name: name, cares: cares };
      saveDeckUser();
      persona.name = asst; savePersona();
      localStorage.setItem(ONBOARDED_KEY, '1');
      $('onboardingOverlay').classList.add('hidden');
      applyPersona();
      if (window.devdeck && window.devdeck.memory) {
        try {
          var userMd = '# USER.md — about you (DevDeck memory)\n\n- Name: ' + name + '\n' + (cares.length ? '- Cares about: ' + cares.join('; ') + '\n' : '') + '- Notes: \n';
          await window.devdeck.memory.set('user', userMd);
          if (cares.length) {
            var mem = await window.devdeck.memory.get();
            var cur = String((mem && mem.memory) || '');
            cares.forEach(function (c) { if (cur.toLowerCase().indexOf(c.toLowerCase()) < 0) cur += (cur.replace(/\s+$/, '') ? '\n' : '') + '- Cares about ' + c + '\n'; });
            await window.devdeck.memory.set('memory', cur);
            stampMemoryLines(cur);
          }
        } catch {}
      }
      var hello = window.DevDeckPersona ? window.DevDeckPersona.greeting(persona, deckUser.name) : 'Hello!';
      addMessage('assistant', hello + " I'm " + personaName() + " — I live on this PC, and I can actually do things here when you ask in plain words. Try one of the starter cards below, or just tell me something you'd like off your plate.");
      playSound('receive');
    });
    $('btnOnboardSkip').addEventListener('click', function () {
      localStorage.setItem(ONBOARDED_KEY, '1');
      $('onboardingOverlay').classList.add('hidden');
      toast('No problem — you can set all of this later in Settings > Persona.');
    });
    var paletteInput = $('paletteInput');
    if (paletteInput) {
      paletteInput.addEventListener('input', function () { renderPalette(paletteInput.value); });
      paletteInput.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); paletteMove(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); paletteMove(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); paletteRunSelected(); }
        else if (e.key === 'Escape') { closePalette(); }
      });
    }
    $('paletteOverlay').addEventListener('click', function (e) { if (e.target === $('paletteOverlay')) closePalette(); });

    // Bridge approval requests from paired clients + live activity.
    // v1.8.0: this dialog is also how MAIN asks for approval — for
    // the built-in assistant too. Main opens the prompt and waits;
    // the renderer only shows it and reports the click (plus the
    // "always allow" checkbox state). It cannot approve on main's
    // behalf without the user clicking.
    if (hasBridge()) {
      window.devdeck.bridge.onApprovalRequest(async function (data) {
        var approved = await showConfirm({
          title: data.title || 'Paired client wants to run a PC action',
          detail: 'DevDeck wants to run: ' + (data.action || '') + '\n' + (data.detail || ''),
          path: '',
          approvalId: data.id
        });
        // The checkbox state at answer time (closeConfirm may have
        // set sessionAlwaysAllow already; read it straight from the
        // dialog so main learns "always allow for this session").
        var alwaysAllow = false;
        if (approved) {
          try { alwaysAllow = !!($('confirmAlwaysAllow') && $('confirmAlwaysAllow').checked); } catch {}
          if (sessionAlwaysAllow) alwaysAllow = true;
        }
        try { await window.devdeck.bridge.respondApproval(data.id, approved, alwaysAllow); } catch {}
        addActivity(data.action || 'bridge', data.detail || '', approved ? 'approved' : 'denied', 'bridge');
      });
      // Main-side approval expired (60s): close the now-dead dialog
      // instead of leaving a button that silently does nothing, and
      // say so. The step did not run; the report says that too.
      if (window.devdeck.bridge.onApprovalExpired) {
        window.devdeck.bridge.onApprovalExpired(function (data) {
          // Drop it from the queue too: an expired prompt must never
          // be shown later as if approving it could still run.
          confirmQueue = confirmQueue.filter(function (q) {
            if (data && q.opts.approvalId === data.id) { q.resolve(false); return false; }
            return true;
          });
          if (confirmOpen && data && data.id === confirmApprovalId) {
            closeConfirm(false);
            toast('Approval timed out — that step was not run. Ask again when ready.');
          }
        });
      }
      window.devdeck.bridge.onActivity(function (entry) {
        addActivity(entry.action || 'bridge', entry.detail || '', entry.result || 'ok', entry.source || 'bridge');
        loadBridgeStatus().catch(function () {});
      });
    }
  }

  async function runPcPanel() {
    var text = $('pcInput').value.trim();
    if (!text) { toast('Type a PC instruction first.'); return; }
    await runPcText(text);
  }
  async function runPcText(text) {
    await ensurePcPaths();
    var steps = parsePcInstruction(text);
    if (!steps) {
      setPcOutput('I could not parse that as a PC task.\n\nTry:\n- create a folder on Desktop called Notes\n- create a file called todo.txt on Desktop with the text Buy milk\n- list files on Desktop\n- open Notepad\n- run command dir');
      return;
    }
    var lines = [];
    // v1.8.0: NO pre-dialog here any more. Main asks the user itself
    // (main-side approval, one prompt per destructive step) — see
    // executePcSteps above. A denied step stops the batch.
    for (var i = 0; i < steps.length; i++) {
      var result = await bridgeExecute(steps[i].action, steps[i].params);
      lines.push(formatStepResult(steps[i], result));
      addActivity(steps[i].action, steps[i].path || steps[i].label, result && result.ok ? 'ok' : 'error', 'panel');
      if (result && !result.ok && /did not approve|Denied in DevDeck|Approval timed out/i.test(String(result.error || ''))) {
        lines.push('Stopped — the remaining step(s) were not run.');
        break;
      }
    }
    setPcOutput(lines.join('\n\n'));
  }
  async function quickPc(kind) {
    await ensurePcPaths();
    if (kind === 'create-folder') {
      var name = window.prompt('New folder name (on Desktop)', 'DevDeck Notes');
      if (!name) return;
      await runPcText('create a folder on Desktop called ' + name);
    } else {
      var file = window.prompt('New file name (on Desktop)', 'hello.txt');
      if (!file) return;
      var content = window.prompt('File content (optional)', 'Hello from DevDeck');
      await runPcText('create a file called ' + file + ' on Desktop with the text ' + (content || ''));
    }
  }


  // ================= DevDeck v2 =================
  // Cost meter: estimate tokens (~4 chars/token), price at the rate in
  // Settings. Demo and Ollama are $0. The cap hard-stops the agent.
  function recordCost(providerId, inputText, outputText) {
    var tokens = estimateTokens(inputText) + estimateTokens(outputText);
    var price = (providerId === 'demo' || providerId === 'ollama') ? 0 : (settings.pricePer1k || 0) / 1000;
    var cost = tokens * price;
    costState.tokens += tokens;
    costState.spend += cost;
    costState.byProvider[providerId] = (costState.byProvider[providerId] || 0) + cost;
    saveCost();
    renderCost();
  }
  function renderCost() {
    var el = $('costText');
    if (el) el.textContent = 'Cost: $' + costState.spend.toFixed(4) + ' · ' + costState.tokens.toLocaleString() + ' tokens';
    var pill = $('costPill');
    if (pill) pill.classList.toggle('over-cap', (settings.spendCap || 0) > 0 && costState.spend >= settings.spendCap && settings.provider !== 'demo' && settings.provider !== 'ollama');
    renderCostBreakdown();
  }
  function renderCostBreakdown() {
    var list = $('costBreakdown');
    if (!list) return;
    var keys = Object.keys(costState.byProvider || {});
    if (!costState.tokens) { list.innerHTML = '<p class="muted">No spend yet this session.</p>'; return; }
    list.innerHTML = keys.map(function (k) {
      return '<div class="allowed-row"><span>' + esc(k) + '</span><span>$' + Number(costState.byProvider[k]).toFixed(4) + '</span></div>';
    }).join('') + '<div class="allowed-row"><span><strong>Total</strong></span><span><strong>$' + costState.spend.toFixed(4) + ' · cap $' + Number(settings.spendCap || 0).toFixed(2) + '</strong></span></div>';
  }

  // Plan mode: show the written plan, let the user untick/edit steps.
  var planResolver = null;
  function showPlanModal(steps) {
    return new Promise(function (resolve) {
      planResolver = resolve;
      var box = $('planSteps');
      box.innerHTML = '';
      steps.forEach(function (step, i) {
        var row = document.createElement('div');
        row.className = 'plan-step';
        var cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = true; cb.dataset.index = String(i);
        var label = document.createElement('input');
        label.type = 'text'; label.value = step.label + (step.path ? ' — ' + step.path : '');
        label.dataset.index = String(i);
        row.appendChild(cb); row.appendChild(label);
        box.appendChild(row);
      });
      $('planOverlay').classList.remove('hidden');
      $('btnPlanApprove').onclick = function () {
        $('planOverlay').classList.add('hidden');
        var kept = [];
        box.querySelectorAll('.plan-step').forEach(function (row) {
          var idx = Number(row.querySelector('input[type="checkbox"]').dataset.index);
          if (row.querySelector('input[type="checkbox"]').checked) {
            var edited = row.querySelector('input[type="text"]').value;
            var step = steps[idx];
            // Editing the text edits the label; the underlying action/path
            // stays as parsed, so an edit cannot smuggle in a new action.
            kept.push(Object.assign({}, step, { label: edited.split(' — ')[0] }));
          }
        });
        var r = planResolver; planResolver = null; r(kept.length ? kept : null);
      };
      $('btnPlanCancel').onclick = function () {
        $('planOverlay').classList.add('hidden');
        var r = planResolver; planResolver = null; r(null);
      };
    });
  }

  // Memory: plain-text files in the app data folder, via main.
  async function openMemory() {
    if (!window.devdeck || !window.devdeck.memory) { toast('Memory needs the DevDeck desktop app.'); return; }
    var res = await window.devdeck.memory.get();
    if (res && res.ok) {
      $('memoryText').value = res.memory || '';
      $('userText').value = res.user || '';
      renderMemoryEntries(res.memory || '');
    }
    $('memoryOverlay').classList.remove('hidden');
  }
  function renderMemoryEntries(memoryText) {
    var box = $('memoryEntries');
    if (!box) return;
    var lines = String(memoryText || '').split(/\r?\n/).filter(function (l) { return l.trim().indexOf('- ') === 0; });
    if (!lines.length) { box.innerHTML = '<p class="muted">No memory entries yet — add a line starting with “- ” above.</p>'; return; }
    box.innerHTML = '';
    lines.forEach(function (line) {
      var row = document.createElement('div');
      row.className = 'allowed-row';
      var span = document.createElement('span');
      span.innerHTML = esc(line) + '<span class="memory-learned">Deck learned this on ' + esc(memoryMeta[line.trim()] || 'an earlier session') + '</span>';
      var btn = document.createElement('button'); btn.textContent = 'Forget';
      btn.addEventListener('click', async function () {
        // Index into the FILE, not the (possibly unsaved) textarea,
        // or unsaved edits shift the index onto the wrong line.
        var before = await window.devdeck.memory.get();
        var full = String((before && before.memory) || '').split(/\r?\n/);
        var idx = full.indexOf(line);
        if (idx >= 0) {
          var delRes = await window.devdeck.memory.deleteLine('memory', idx);
          if (!delRes || !delRes.ok) { toast('Could not forget: ' + (delRes && delRes.error ? delRes.error : 'failed')); return; }
          var res = await window.devdeck.memory.get();
          $('memoryText').value = res.memory || '';
          renderMemoryEntries(res.memory || '');
          toast('Forgot that memory.');
        }
      });
      row.appendChild(span); row.appendChild(btn); box.appendChild(row);
    });
  }
  async function forgetMemory(phrase) {
    if (!window.devdeck || !window.devdeck.memory) return 'Memory needs the DevDeck desktop app.';
    var res = await window.devdeck.memory.get();
    var lines = String(res.memory || '').split(/\r?\n/);
    var idx = -1;
    var needle = phrase.toLowerCase();
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().indexOf(needle) >= 0) { idx = i; break; }
    }
    if (idx < 0) return 'I could not find a memory matching “' + phrase + '”. Open Memory in the sidebar to see what I remember.';
    var del = await window.devdeck.memory.deleteLine('memory', idx);
    return 'Forgot it: ' + (del && del.removed ? del.removed : phrase);
  }

  // Approvals UI (per-category, default-deny).
  var APPROVAL_CATS = [
    { id: 'read', label: 'Read files / list folders' },
    { id: 'edit', label: 'Edit / create / delete files' },
    { id: 'run', label: 'Run shell commands' },
    { id: 'network', label: 'Network commands (curl, wget, …)' },
    { id: 'appControl', label: 'Open / control apps' }
  ];
  function renderApprovalRows() {
    var box = $('approvalRows');
    if (!box) return;
    var approvals = settings.approvals || { read: 'allow', edit: 'ask', run: 'ask', network: 'deny', appControl: 'ask' };
    box.innerHTML = '';
    APPROVAL_CATS.forEach(function (cat) {
      var row = document.createElement('div');
      row.className = 'approval-row';
      var span = document.createElement('span'); span.textContent = cat.label;
      var sel = document.createElement('select');
      sel.dataset.cat = cat.id;
      ['allow', 'ask', 'deny'].forEach(function (v) {
        var opt = document.createElement('option');
        opt.value = v; opt.textContent = v.charAt(0).toUpperCase() + v.slice(1);
        if (approvals[cat.id] === v) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', function () {
        settings.approvals = readApprovalRows();
        saveSettings();
      });
      row.appendChild(span); row.appendChild(sel); box.appendChild(row);
    });
  }
  async function loadApprovalsFromMain() {
    if (!hasPc()) return;
    try {
      var res = await window.devdeck.pc.getSettings();
      if (res && res.approvals) {
        settings.approvals = res.approvals;
        renderApprovalRows();
      }
    } catch {}
  }
  function readApprovalRows() {
    var out = {};
    var box = $('approvalRows');
    if (!box) return settings.approvals || {};
    box.querySelectorAll('select').forEach(function (sel) { out[sel.dataset.cat] = sel.value; });
    return out;
  }

  // Checkpoints / undo.
  async function loadCheckpoints() {
    var list = $('checkpointList');
    if (!list || !window.devdeck || !window.devdeck.checkpoint) return;
    try {
      var res = await window.devdeck.checkpoint.list();
      var cps = (res && res.checkpoints) || [];
      if (!cps.length) { list.innerHTML = '<li class="muted">No checkpoints yet.</li>'; return; }
      list.innerHTML = '';
      cps.forEach(function (cp) {
        var li = document.createElement('li');
        li.innerHTML = '<span>' + esc(cp.action || 'edit') + ' — ' + esc(cp.path || '') + '</span><span class="log-time">' + esc(new Date(cp.time).toLocaleString()) + ' · ' + esc(cp.id) + '</span>';
        var btn = document.createElement('button');
        btn.className = 'btn-ghost small'; btn.textContent = 'Restore';
        btn.addEventListener('click', async function () {
          var okRestore = await showConfirm({ title: 'Restore this checkpoint?', detail: 'This writes the snapshotted content back to the file. The current content will be overwritten.', path: cp.path });
          if (!okRestore) return;
          var r = await window.devdeck.checkpoint.restore(cp.id);
          toast(r && r.ok ? 'Restored: ' + cp.path : 'Restore failed: ' + (r && r.error ? r.error : 'unknown error'));
          loadCheckpoints();
        });
        li.appendChild(btn);
        list.appendChild(li);
      });
    } catch { list.innerHTML = '<li class="muted">Could not load checkpoints.</li>'; }
  }

  // Skills / routines: readable, inspectable, pausable, undoable.
  // v3: curated skills only. Every skill shows exactly what it touches
  // and needs an approval card before it is added. No registry, no
  // auto-install, no silent writes — the Hermes failure mode, inverted.
  var BUILTIN_SKILLS = [
    { id: 'builtin-morning', name: 'Morning briefing', description: 'Lists files on Desktop only. Reads, never writes or deletes.', steps: ['list files on Desktop'], touches: 'Reads: Desktop folder. Writes: nothing. Apps: none.' },
    { id: 'builtin-tidy', name: 'Tidy Desktop — list first', description: 'Lists Desktop files so you can decide what to tidy. Never deletes.', steps: ['list files on Desktop'], touches: 'Reads: Desktop folder. Writes: nothing. Apps: none.' },
    { id: 'builtin-notes', name: 'Make a notes folder', description: 'Creates a folder called DevDeck Notes on Desktop.', steps: ['create a folder on Desktop called DevDeck Notes'], touches: 'Writes: one new folder on Desktop. Reads: nothing. Apps: none.' },
    { id: 'builtin-hello', name: 'Say-hello file', description: 'Creates hello.txt on Desktop with a greeting inside it.', steps: ['create a file called hello.txt on Desktop with the text Hello from DevDeck'], touches: 'Writes: one file (hello.txt) on Desktop. Reads: nothing. Apps: none.' },
    { id: 'builtin-explore', name: 'Explore Documents', description: 'Lists files in your Documents folder.', steps: ['list files on Documents'], touches: 'Reads: Documents folder. Writes: nothing. Apps: none.' },
    { id: 'builtin-generate-tests', name: 'Generate tests (run until green)', description: 'Writes tests for a file in the project\'s own test style, then runs them and fixes failures up to 3 times. Never weakens assertions to pass.', steps: ['read the target file and its neighbours', 'detect the project test style (tests/ + framework)', 'write the test file (approval required)', 'run the project tests', 'on failure read the output, patch the test — or the source only if you said "fix the code too" — and re-run, up to 3 attempts', 'report green/red with the failing output; never delete or weaken an assertion to make a test pass'], touches: 'Reads: the repo. Writes: test files (approval required). Runs: the project test command.' },
    { id: 'builtin-draft-commit', name: 'Draft a commit message', description: 'Drafts a conventional-commit message from the diff; committing itself still asks for approval with the exact message shown.', steps: ['read the staged/unstaged diff and recent commit subjects', 'draft a conventional-commit subject under 100 chars (feat/fix/docs/… + scope from the touched folder)', 'show the exact message and ask for approval', 'commit only after approval, with the approved message'], touches: 'Reads: git diff/log. Writes: one commit (approval required).' }
  ];
  function renderBuiltinSkills() {
    var box = $('builtinSkills');
    if (!box) return;
    box.innerHTML = '';
    BUILTIN_SKILLS.forEach(function (skill) {
      var row = document.createElement('div');
      row.className = 'routine-row';
      var span = document.createElement('span');
      span.innerHTML = '<strong>' + esc(skill.name) + '</strong><br><small class="muted">' + esc(skill.description) + '</small>';
      var btn = document.createElement('button');
      btn.className = 'btn-ghost small'; btn.textContent = 'Add';
      btn.addEventListener('click', async function () {
        if (routines.some(function (r) { return r.id === skill.id; })) { toast('That skill is already in your routines.'); return; }
        // Approval card first: exactly what this skill can do and touch.
        var approved = await showConfirm({
          title: 'Add the skill "' + skill.name + '"?',
          detail: skill.description + '\n\nWhat it touches:\n' + (skill.touches || 'See the steps below.') + '\n\nSteps:\n' + skill.steps.map(function (st) { return '• ' + st; }).join('\n'),
          path: 'Curated DevDeck skill — no download, no registry, no hidden steps.'
        });
        if (!approved) { toast('Skill not added — nothing changed.'); return; }
        routines.push({ id: skill.id, name: skill.name, description: skill.description, steps: skill.steps.slice(), enabled: true, createdAt: Date.now(), schedule: null });
        saveRoutines(); renderRoutines(); toast('Added "' + skill.name + '" to your routines.');
      });
      row.appendChild(span); row.appendChild(btn); box.appendChild(row);
    });
  }
  function renderRoutines() {
    var box = $('routineList');
    if (!box) return;
    if (!routines.length) { box.innerHTML = '<p class="muted">No routines yet. Record one from the Computer tab, or add a built-in skill.</p>'; return; }
    box.innerHTML = '';
    routines.forEach(function (routine) {
      var row = document.createElement('div');
      row.className = 'routine-row';
      var span = document.createElement('span');
      span.innerHTML = '<strong>' + esc(routine.name) + '</strong> ' + (routine.enabled ? '' : '<small class="muted">(paused)</small>') + '<br><small class="muted">' + esc((routine.steps || []).join(' · ')) + '</small>';
      var runBtn = document.createElement('button'); runBtn.className = 'btn-ghost small'; runBtn.textContent = 'Run';
      runBtn.addEventListener('click', function () { runRoutine(routine, 'skills'); });
      var pauseBtn = document.createElement('button'); pauseBtn.className = 'btn-ghost small'; pauseBtn.textContent = routine.enabled ? 'Pause' : 'Resume';
      pauseBtn.addEventListener('click', function () { routine.enabled = !routine.enabled; saveRoutines(); renderRoutines(); renderSchedules(); });
      var editBtn = document.createElement('button'); editBtn.className = 'btn-ghost small'; editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', function () {
        var next = window.prompt('Edit steps (one PC instruction per line)', (routine.steps || []).join('\n'));
        if (next == null) return;
        routine.steps = next.split(/\n/).map(function (l) { return l.trim(); }).filter(Boolean);
        saveRoutines(); renderRoutines(); toast('Routine updated.');
      });
      var schedBtn = document.createElement('button'); schedBtn.className = 'btn-ghost small'; schedBtn.textContent = routine.schedule ? 'Scheduled ✓' : 'Schedule';
      schedBtn.addEventListener('click', function () {
        var when = window.prompt('Schedule: type minutes between runs (e.g. 60), or a daily time HH:MM (e.g. 08:00). Leave blank to clear.', routine.schedule ? (routine.schedule.kind === 'every-minutes' ? String(routine.schedule.minutes) : routine.schedule.time) : '60');
        if (when == null) return;
        if (!when.trim()) { routine.schedule = null; }
        else if (/^([01]?\d|2[0-3]):[0-5]\d$/.test(when.trim())) { routine.schedule = { kind: 'daily', time: when.trim(), enabled: true, lastRun: null }; }
        else if (/^\d+$/.test(when.trim()) && parseInt(when.trim(), 10) >= 1) { routine.schedule = { kind: 'every-minutes', minutes: parseInt(when.trim(), 10), enabled: true, lastRun: Date.now() }; }
        else { toast('Could not understand that schedule. Use minutes (60) or a time (08:00).'); return; }
        saveRoutines(); renderRoutines(); renderSchedules(); toast('Schedule saved. It runs while DevDeck is open.');
      });
      var delBtn = document.createElement('button'); delBtn.className = 'btn-ghost small danger'; delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () {
        routines = routines.filter(function (r) { return r.id !== routine.id; });
        saveRoutines(); renderRoutines(); renderSchedules(); toast('Routine deleted.');
      });
      [runBtn, pauseBtn, editBtn, schedBtn, delBtn].forEach(function (b) { row.appendChild(b); });
      row.insertBefore(span, row.firstChild);
      box.appendChild(row);
    });
  }
  var routineRunning = new Set();
  async function runRoutine(routine, origin) {
    if (!routine.enabled) { toast('That routine is paused.'); return; }
    if (routineRunning.has(routine.id)) return; // never overlap itself
    routineRunning.add(routine.id);
    try {
    var failed = 0;
    for (var i = 0; i < (routine.steps || []).length; i++) {
      var steps = parsePcInstruction(routine.steps[i]);
      if (!steps) { failed += 1; addActivity('routine', routine.name + ': could not parse “' + routine.steps[i] + '”', 'error', origin || 'routine'); continue; }
      var outcome = await executePcSteps(steps, origin || 'routine');
      if (!outcome.allOk) failed += 1;
      // Log what actually happened — a routine step that was denied
      // or failed is not 'ok' (same honesty rule as the report).
      addActivity('routine', routine.name + ' — ' + routine.steps[i], outcome.allOk ? 'ok' : 'error', origin || 'routine');
    }
    toast(failed
      ? 'Routine “' + routine.name + '” finished with ' + failed + ' failed step(s). See the Activity Log.'
      : 'Routine “' + routine.name + '” finished. See the Activity Log.');
    } finally { routineRunning.delete(routine.id); }
  }
  function renderSchedules() {
    var box = $('scheduleList');
    if (!box) return;
    var scheduled = routines.filter(function (r) { return r.schedule && r.schedule.enabled; });
    if (!scheduled.length) { box.innerHTML = '<p class="muted">No scheduled tasks yet.</p>'; return; }
    box.innerHTML = '';
    scheduled.forEach(function (r) {
      var row = document.createElement('div');
      row.className = 'routine-row';
      var label = r.schedule.kind === 'daily' ? 'daily at ' + r.schedule.time : 'every ' + r.schedule.minutes + ' min';
      var span = document.createElement('span');
      span.innerHTML = '<strong>' + esc(r.name) + '</strong><br><small class="muted">' + esc(label) + ' · runs while DevDeck is open</small>';
      var offBtn = document.createElement('button'); offBtn.className = 'btn-ghost small'; offBtn.textContent = 'Disable';
      offBtn.addEventListener('click', function () { r.schedule.enabled = false; saveRoutines(); renderSchedules(); renderRoutines(); });
      row.appendChild(span); row.appendChild(offBtn); box.appendChild(row);
    });
  }
  function startScheduler() {
    if (schedulerTimer) return;
    schedulerTimer = setInterval(function () {
      if (sending) return;
      var now = new Date();
      routines.forEach(function (routine) {
        if (routineDue(routine, now)) {
          routine.schedule.lastRun = Date.now();
          saveRoutines();
          runRoutine(routine, 'schedule');
        }
      });
    }, 30000);
  }

  // MCP: basic client config (v2). No auto-install, no remote servers by default.
  function renderMcpList() {
    var box = $('mcpList');
    if (!box) return;
    if (!mcpServers.length) { box.innerHTML = '<p class="muted">No MCP servers configured.</p>'; return; }
    box.innerHTML = '';
    mcpServers.forEach(function (server) {
      var row = document.createElement('div');
      row.className = 'routine-row';
      var span = document.createElement('span');
      span.innerHTML = '<strong>' + esc(server.name) + '</strong> ' + (server.enabled ? '' : '<small class="muted">(disabled)</small>') + '<br><small class="muted">' + esc(server.command + ' ' + (server.args || []).join(' ')) + '</small>';
      // v1.0: real MCP tools — List tools speaks JSON-RPC over stdio.
      var listBtn = document.createElement('button'); listBtn.className = 'btn-ghost small'; listBtn.textContent = 'List tools';
      listBtn.addEventListener('click', async function () {
        if (!window.devdeck || !window.devdeck.mcp || !window.devdeck.mcp.listTools) { toast('MCP list-tools needs the DevDeck desktop app.'); return; }
        toast('Listing tools from ' + server.name + '…');
        var res = await window.devdeck.mcp.listTools(server);
        var box = $('mcpToolsList');
        if (res && res.ok) {
          var tools = res.tools || [];
          if (!box) { toast(tools.length ? tools.map(function (t) { return t.name; }).join(', ') : 'No tools reported by this server.'); return; }
          box.innerHTML = tools.length ? '' : '<p class="muted">No tools reported by this server.</p>';
          tools.forEach(function (tool) {
            var row = document.createElement('div');
            row.className = 'routine-row';
            var span = document.createElement('span');
            span.innerHTML = '<strong>' + esc(tool.name) + '</strong><br><small class="muted">' + esc(tool.description || '') + '</small>';
            var callBtn = document.createElement('button'); callBtn.className = 'btn-ghost small'; callBtn.textContent = 'Call';
            callBtn.addEventListener('click', async function () {
              var argsText = window.prompt('Arguments for "' + tool.name + '" as JSON (or leave blank for {})', '{}');
              if (argsText == null) return;
              var args = {};
              try { args = JSON.parse(argsText || '{}'); } catch { toast('That is not valid JSON.'); return; }
              var approved = await showConfirm({ title: 'Call MCP tool "' + tool.name + '"?', detail: 'Server: ' + server.name + '\nTool: ' + tool.name + '\nArguments: ' + JSON.stringify(args), path: 'MCP tool output is treated as untrusted data and scanned before DevDeck acts on it.' });
              if (!approved) return;
              var r = await window.devdeck.mcp.callTool(server, tool.name, args);
              if (r && r.ok) {
                toast('Tool "' + tool.name + '" returned a result — see the Activity Log.');
                addActivity('mcp-call', server.name + ' / ' + tool.name, 'ok', 'mcp');
                if (r.injectionWarning) addMessage('assistant', '⚠ The MCP tool result was flagged by the injection scanner (' + r.injectionWarning.severity + '): ' + r.injectionWarning.findings.map(function (f) { return f.label; }).join('; ') + '. I have not acted on it — tell me what you want to do with it and I will ask first.');
              } else toast('MCP call failed: ' + (r && r.error ? r.error : 'unknown error'));
            });
            row.appendChild(span); row.appendChild(callBtn); box.appendChild(row);
          });
        } else toast('List tools failed: ' + (res && res.error ? res.error : 'unknown error'));
      });
      var testBtn = document.createElement('button'); testBtn.className = 'btn-ghost small'; testBtn.textContent = 'Test';
      testBtn.addEventListener('click', async function () {
        if (!window.devdeck || !window.devdeck.mcp) { toast('MCP test needs the DevDeck desktop app.'); return; }
        toast('Testing ' + server.name + '…');
        var res = await window.devdeck.mcp.testServer(server);
        toast(res && res.ok ? server.name + ' started (exit ' + res.exitCode + '). Full MCP protocol is a roadmap item — see docs/MCP.md.' : 'Test failed: ' + (res && res.error ? res.error : 'unknown'));
      });
      var toggleBtn = document.createElement('button'); toggleBtn.className = 'btn-ghost small'; toggleBtn.textContent = server.enabled ? 'Disable' : 'Enable';
      toggleBtn.addEventListener('click', function () { server.enabled = !server.enabled; saveMcpServers(); renderMcpList(); });
      var delBtn = document.createElement('button'); delBtn.className = 'btn-ghost small danger'; delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () { mcpServers = mcpServers.filter(function (m) { return m.id !== server.id; }); saveMcpServers(); renderMcpList(); });
      row.appendChild(span); [listBtn, testBtn, toggleBtn, delBtn].forEach(function (b) { row.appendChild(b); });
      box.appendChild(row);
    });
  }

  // Voice: OS/browser speech input where available — not full offline voice.
  function startDictation() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Dictation is not available in this window. Your OS dictation (e.g. Win+H on Windows) still works — dictate into the composer.'); return; }
    try {
      var rec = new SR();
      rec.lang = 'en-US'; rec.interimResults = false; rec.maxAlternatives = 1;
      rec.onresult = function (e) {
        var text = e.results[0][0].transcript;
        var input = $('composerInput');
        input.value = (input.value ? input.value + ' ' : '') + text;
        input.focus();
        toast('Dictated: ' + text.slice(0, 60));
      };
      rec.onerror = function () { toast('Dictation did not work — try your OS dictation (Win+H) instead.'); };
      rec.start();
      toast('Listening… speak now.');
    } catch { toast('Dictation is not available here. Try your OS dictation (Win+H).'); }
  }

  // ---------- v3: command palette ----------
  var paletteItems = [];
  var paletteSelected = 0;
  function paletteCommands() {
    return [
      { icon: '💬', label: 'New chat', hint: 'Ctrl+N', run: function () { newChat(); switchView('chat'); } },
      { icon: '🖥', label: 'Open Computer tab', hint: '', run: function () { switchView('pc'); } },
      { icon: '🧰', label: 'Open Tools tab', hint: '', run: function () { switchView('tools'); } },
      { icon: '🖥️', label: 'Open Screen tab', hint: '', run: function () { switchView('screen'); } },
      { icon: '⚡', label: 'Open Skills & routines', hint: '', run: function () { switchView('skills'); } },
      { icon: '◐', label: 'Switch theme (dark / light)', hint: '', run: function () { settings.theme = settings.theme === 'light' ? 'dark' : 'light'; saveSettings(); applyTheme(); } },
      { icon: '◍', label: 'Cycle glass effects (Off → Subtle → Frosted)', hint: '', run: function () { var order = ['off', 'subtle', 'frosted']; settings.glass = order[(order.indexOf(settings.glass || 'subtle') + 1) % 3]; saveSettings(); applyTheme(); toast('Glass effects: ' + settings.glass + '.'); } },
      { icon: '🧠', label: 'Open Memory', hint: '', run: function () { openMemory(); } },
      { icon: '⚙', label: 'Open Settings', hint: '', run: function () { openSettings(); } },
      { icon: '🎭', label: 'Open Persona settings', hint: '', run: function () { openSettings('personaSection'); } },
      { icon: '📋', label: 'Toggle Plan mode', hint: '', run: function () { $('btnPlanMode').click(); } },
      { icon: '●', label: 'Record a routine', hint: '', run: function () { switchView('pc'); $('btnRecordRoutine').click(); } },
      { icon: '📁', label: 'Create a folder on Desktop', hint: '', run: function () { quickPc('create-folder'); } },
      { icon: '📄', label: 'Create a file on Desktop', hint: '', run: function () { quickPc('create-file'); } },
      { icon: '💡', label: 'Try Deck\'s idea of the day', hint: '', run: function () { var t = $('ideaText') ? $('ideaText').textContent : ''; if (t) sendMessage(t); } },
      { icon: '⬇', label: 'Export chats (.json)', hint: '', run: function () { $('btnExport').click(); } }
    ];
  }
  function openPalette() {
    $('paletteOverlay').classList.remove('hidden');
    var input = $('paletteInput');
    input.value = '';
    renderPalette('');
    setTimeout(function () { input.focus(); }, 30);
  }
  function closePalette() { $('paletteOverlay').classList.add('hidden'); }
  function renderPalette(q) {
    var query = String(q || '').toLowerCase();
    paletteItems = paletteCommands().filter(function (c) { return !query || c.label.toLowerCase().indexOf(query) >= 0; });
    paletteSelected = 0;
    var list = $('paletteList');
    list.innerHTML = '';
    if (!paletteItems.length) { list.innerHTML = '<p class="muted" style="padding:10px">No command matches that.</p>'; return; }
    paletteItems.forEach(function (cmd, i) {
      var b = document.createElement('button');
      b.className = 'palette-item' + (i === paletteSelected ? ' selected' : '');
      b.type = 'button';
      b.innerHTML = '<span>' + cmd.icon + '</span><span>' + esc(cmd.label) + '</span>' + (cmd.hint ? '<small>' + esc(cmd.hint) + '</small>' : '');
      b.addEventListener('click', function () { closePalette(); cmd.run(); });
      list.appendChild(b);
    });
  }
  function paletteMove(delta) {
    if (!paletteItems.length) return;
    paletteSelected = (paletteSelected + delta + paletteItems.length) % paletteItems.length;
    var items = $('paletteList').querySelectorAll('.palette-item');
    items.forEach(function (el, i) { el.classList.toggle('selected', i === paletteSelected); });
  }
  function paletteRunSelected() {
    var cmd = paletteItems[paletteSelected];
    if (cmd) { closePalette(); cmd.run(); }
  }
  // 1.8.0: one 3D moment — pointer tilt (±10°) on the Screen view focus card.
  // Solid 1px white inset edge (CSS) replaces any gradient glare. No tilt under
  // reduced motion; transform only, eased return on leave.
  function wireTilt() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var card = document.querySelector('#screenView .pc-card:last-child');
    if (!card) return;
    card.classList.add('tilt-card');
    card.addEventListener('pointermove', function (e) {
      var r = card.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5;
      var py = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = 'perspective(900px) rotateY(' + (px * 20).toFixed(1) + 'deg) rotateX(' + (-py * 20).toFixed(1) + 'deg)';
    });
    card.addEventListener('pointerleave', function () { card.style.transform = ''; });
  }

  function maybeShowOnboarding() {
    try {
      if (!localStorage.getItem(ONBOARDED_KEY)) {
        setTimeout(function () { $('onboardingOverlay').classList.remove('hidden'); $('onboardName').focus(); }, 400);
      }
    } catch {}
  }

  // ---------- init ----------
  function init() {
    migrateApiKey().then(loadSecureKeyIntoForm);
    applyTheme();
    updateModeLabels();
    if (!chats.length) newChat();
    else { renderChatList(); renderMessages(); }
    renderActivityLog();
    wireEvents();
    wireTilt();
    planMode = !!settings.planMode;
    if (planMode) { $('btnPlanMode').classList.add('active'); $('btnPlanMode').textContent = '📋 Plan mode: On'; $('planHint').textContent = 'Plan mode: DevDeck shows a plan and waits for approval.'; }
    renderCost();
    applyPersona();
    maybeShowOnboarding();
    renderRoutines();
    renderSchedules();
    renderBuiltinSkills();
    startScheduler();
    loadCheckpoints();
    if (window.devdeck && window.devdeck.quick) {
      window.devdeck.quick.onAsk(function (text) {
        switchView('chat');
        $('composerInput').value = text;
        sendMessage(text);
        $('composerInput').value = '';
      });
    }
    // v1.1: tray menu "Run scheduled routines now" sends this event.
    if (window.devdeck && window.devdeck.scheduler && window.devdeck.scheduler.onRunNow) {
      window.devdeck.scheduler.onRunNow(function () { runScheduledNow(); });
    }
    // v1.0: --run-scheduled (from scripts/install-scheduled-task.ps1).
    // Run due routines now, log them, then close the window.
    if (window.devdeck && window.devdeck.appFlags) {
      window.devdeck.appFlags().then(function (flags) {
        if (flags && flags.runScheduled) {
          setTimeout(async function () {
            await runScheduledNow(true);
            if (window.devdeck) window.devdeck.window.close();
          }, 1500);
        }
      }).catch(function () {});
    }
    // Best-effort: load PC + bridge info when running in Electron.
    loadPcInfoAndBridge().catch(function () {});
    // v1.8.0: MCP server configs live in the main-process store.
    loadMcpServersFromMain();
    if (!window.devdeck) {
      setPcOutput('PC control needs the DevDeck desktop app. You are viewing this page outside Electron, so chat still works in demo mode, but PC actions and the bridge are unavailable.');
      var status = $('pcStatus');
      if (status) status.textContent = '○ Not running in the DevDeck desktop app';
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
