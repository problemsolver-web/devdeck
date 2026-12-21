// DevDeck screen control policy — src/screen.js (v1.1.0).
//
// v1.1.0 safe screen control, v2:
//   - list windows and screens (names only — no screenshots, no
//     capture) via Electron desktopCapturer, with approval
//   - focus a window ONLY when it belongs to an allowed app
//   - a "Deck is controlling X" banner with Pause (renderer)
//
// Deliberate limit, documented in README/WHY-DEVDECK: DevDeck does NOT
// inject raw mouse/keyboard input. Computer-use agents do; DevDeck
// refuses to, because injected input cannot be audited and can act
// outside the approval system. Roadmap note in docs/WHY-DEVDECK.md.
//
// Pure policy helpers (UMD) so they are unit-tested without Electron.
// The desktopCapturer call itself lives in main.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckScreen = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Window titles that must never appear in the screen list or be
  // focused: sensitive apps (password managers, banking) and DevDeck
  // itself (focusing yourself is pointless).
  var SENSITIVE_TITLE_WORDS = ['1password', 'lastpass', 'bitwarden', 'keepass', 'bank', 'password', 'devdeck'];

  function isSensitiveWindow(title) {
    var t = String(title || '').toLowerCase();
    return SENSITIVE_TITLE_WORDS.some(function (w) { return t.indexOf(w) >= 0; });
  }

  // Filter a desktopCapturer source list for display. Drops sensitive
  // windows, empty titles, and DevDeck itself. Keeps { id, name, type }.
  function filterSources(sources) {
    return (sources || []).filter(function (s) {
      var name = String((s && s.name) || '').trim();
      if (!name) return false;
      if (isSensitiveWindow(name)) return false;
      return true;
    }).map(function (s) {
      return { id: String(s.id), name: String(s.name), type: s.type === 'screen' ? 'screen' : 'window' };
    });
  }

  // Decide whether a listed window may be focused, given the allowed
  // app list (lower-case app names, e.g. ['notepad', 'calculator']).
  // A window is focusable when its title mentions an allowed app.
  // Screens are never focusable; sensitive windows are never focusable.
  function focusTargetFor(source, allowedApps) {
    if (!source) return { ok: false, reason: 'No window was given.' };
    if (source.type === 'screen') return { ok: false, reason: 'DevDeck lists screens but does not focus them — a screen is not an app window.' };
    if (isSensitiveWindow(source.name)) return { ok: false, reason: 'That window belongs to a sensitive app, so DevDeck will not focus it.' };
    var title = String(source.name || '').toLowerCase();
    var apps = (allowedApps || []).map(function (a) { return String(a).toLowerCase(); }).filter(Boolean);
    var match = apps.find(function (app) { return title.indexOf(app) >= 0; });
    if (!match) return { ok: false, reason: 'DevDeck can only focus windows of allowed apps (' + (apps.length ? apps.join(', ') : 'none allowed') + '). Add the app in Settings > PC Access.' };
    return { ok: true, app: match };
  }

  return { SENSITIVE_TITLE_WORDS: SENSITIVE_TITLE_WORDS, isSensitiveWindow: isSensitiveWindow, filterSources: filterSources, focusTargetFor: focusTargetFor };
});
