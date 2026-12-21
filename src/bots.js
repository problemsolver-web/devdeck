// DevDeck bot roster — src/bots.js (v1.0).
//
// Chief-of-staff topology, local only: Deck is the single human
// interface and delegates to named specialist bots. Each bot is a
// plain config (provider, model, folders, system prompt) — no cloud
// computers, no extra subscriptions. A bot never gets more access
// than Deck: the same allowed folders, approvals, and blocklist apply.
//
// Routing is keyword-based and explicit: the user picks a bot in the
// Bots view, or types "@Coder …" / "@Researcher …" / "@Organizer …"
// in chat. There is no hidden auto-delegation that could send a
// request to the wrong specialist.
//
// UMD: Node (require) and renderer (window.DevDeckBots).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckBots = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BOTS = [
    {
      id: 'coder', name: 'Coder', emoji: '💻',
      description: 'Writes, explains, and debugs code. Works in your allowed folders only.',
      provider: null, model: null,
      systemPrompt: 'You are Coder, DevDeck\'s specialist coding bot. Explain code in plain English first, then show the code. Prefer small, correct changes over big rewrites. Never run a shell command yourself — describe the command and let Deck ask for approval. If you do not know an API, say so.',
      keywords: ['code', 'debug', 'bug', 'function', 'javascript', 'python', 'electron', 'error', 'compile', 'test', 'refactor']
    },
    {
      id: 'researcher', name: 'Researcher', emoji: '🔎',
      description: 'Plans, summarises, and compares. Cites what it knows and says what it does not.',
      provider: null, model: null,
      systemPrompt: 'You are Researcher, DevDeck\'s specialist research bot. Give a short answer first, then the detail. Distinguish what you know from what you are guessing, and say so. Never invent a price, a date, or a source — say "I could not verify that" instead.',
      keywords: ['research', 'compare', 'plan', 'summar', 'explain', 'pros and cons', 'versus', 'vs ', 'best', 'which']
    },
    {
      id: 'organizer', name: 'Organizer', emoji: '🗂️',
      description: 'Tidies files, folders, notes, and routines. Always lists before it moves anything.',
      provider: null, model: null,
      systemPrompt: 'You are Organizer, DevDeck\'s specialist tidying bot. Always list what is there before proposing a change, and never delete anything without the user approving the exact list first. Prefer creating folders and moving files over deleting. Keep notes short and readable.',
      keywords: ['tidy', 'organise', 'organize', 'folder', 'file', 'notes', 'routine', 'schedule', 'clean up', 'sort']
    }
  ];

  function list() { return BOTS.map(function (b) { return { id: b.id, name: b.name, emoji: b.emoji, description: b.description }; }); }
  function get(id) { return BOTS.find(function (b) { return b.id === id; }) || null; }

  // "@Coder do X" -> { botId: 'coder', text: 'do X' }. Returns null when
  // no bot is addressed.
  function parseMention(text) {
    var m = String(text || '').match(/^\s*@(\w+)\b\s*([\s\S]*)$/);
    if (!m) return null;
    var bot = get(m[1].toLowerCase());
    if (!bot) return { botId: null, text: String(text || ''), unknown: m[1] };
    return { botId: bot.id, text: m[2] || '' };
  }

  // Suggest a bot for a message. Used only as a suggestion in the UI
  // ("Deck thinks Coder is a good fit — switch?"), never auto-routed.
  function suggest(text) {
    var lower = String(text || '').toLowerCase();
    var best = null; var bestScore = 0;
    BOTS.forEach(function (b) {
      var score = 0;
      b.keywords.forEach(function (k) { if (lower.indexOf(k) >= 0) score += 1; });
      if (score > bestScore) { bestScore = score; best = b; }
    });
    return bestScore > 0 ? best : null;
  }

  return { BOTS: BOTS, list: list, get: get, parseMention: parseMention, suggest: suggest };
});
