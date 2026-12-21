// DevDeck PC-task parsing + proof-of-completion helpers — src/pc-task.js.
//
// Extracted from renderer.js after the first real-Windows test
// (2026-12-19) found three bugs there: the folder-name parser
// swallowed "on Desktop called" into the name, a multi-step task
// reported "Done" when a step had not run, and nothing verified a
// step's effect on disk before claiming success. Pure functions
// only, so Node tests can cover them; the renderer and main.js
// supply the DOM / fs sides.
//
// UMD: Node (require) and renderer (window.DevDeckPcTask).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckPcTask = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var APP_NAMES = { notepad: 'notepad', calculator: 'calculator', calc: 'calculator', paint: 'paint', explorer: 'explorer', wordpad: 'wordpad', cmd: 'cmd', powershell: 'powershell' };

  function cleanName(s) {
    return String(s || '').trim().replace(/^["']|["']$/g, '').replace(/[\\/:*?"<>|]+/g, '').trim();
  }
  function locationFolder(pcPaths, word) {
    if (!pcPaths) return 'Desktop';
    return String(word || '').toLowerCase() === 'documents' ? pcPaths.documents : pcPaths.desktop;
  }
  function joinPc(folder, name) {
    var sep = folder.indexOf('/') >= 0 && folder.indexOf('\\') < 0 ? '/' : '\\';
    return folder.endsWith(sep) ? folder + name : folder + sep + name;
  }

  // Pull { name, location } out of the tail of a create/delete/read
  // clause. Every ordering people actually type must work:
  //   called X on Desktop | on Desktop called X | X on Desktop |
  //   "quoted X" in Documents | named X | X
  // The old single regex assumed name-then-location, so the UI's own
  // suggestion chip ("create a folder on Desktop called DevDeck
  // Notes") created a folder literally named "on Desktop called
  // DevDeck Notes".
  function nameAndLocation(tail) {
    var s = String(tail || '').trim();
    var m;
    // Location first, then called/named X.
    m = s.match(/^(?:on|in|at|from)\s+(?:the\s+)?(desktop|documents)\s+(?:called|named)\s+["']?(.+?)["']?\s*$/i);
    if (m) return { name: cleanName(m[2]), location: m[1] };
    // called/named X, optional trailing location.
    m = s.match(/^(?:called|named)\s+["']?(.+?)["']?(?:\s+(?:on|in|at)\s+(?:the\s+)?(desktop|documents))?\s*$/i);
    if (m) return { name: cleanName(m[1]), location: m[2] || null };
    // Quoted name, optional trailing location.
    m = s.match(/^["']([^"']+)["'](?:\s+(?:on|in|at)\s+(?:the\s+)?(desktop|documents))?\s*$/i);
    if (m) return { name: cleanName(m[1]), location: m[2] || null };
    // Bare X, optional trailing location. The location must be a
    // separate final phrase so a name containing "Desktop" survives
    // only when quoted/called — same limit as before.
    m = s.match(/^(.+?)(?:\s+(?:on|in|at)\s+(?:the\s+)?(desktop|documents))?\s*$/i);
    if (m && cleanName(m[1])) return { name: cleanName(m[1]), location: m[2] || null };
    return null;
  }

  // Parse one instruction into steps, or null when it is not a PC task.
  // Supports combined instructions: "create a folder on Desktop called
  // DevDeck Notes and make a todo.txt inside it".
  function parsePcInstruction(text, pcPaths) {
    var raw = String(text || '').trim();
    if (!raw) return null;
    var lower = raw.toLowerCase();
    var clauses = raw.split(/\s+and\s+(?=(?:make|create|add|delete|open|list|run)\b)/i);
    var steps = [];
    var lastFolder = null;

    for (var ci = 0; ci < clauses.length; ci++) {
      var clause = clauses[ci].trim();
      var m;

      // create a folder …
      m = clause.match(/^create\s+(?:a\s+)?folder\s+(.+)$/i);
      if (m) {
        var f = nameAndLocation(m[1]);
        if (!f || !f.name) return null;
        var folderPath = joinPc(locationFolder(pcPaths, f.location), f.name);
        lastFolder = folderPath;
        steps.push({ kind: 'create-folder', action: 'create-folder', label: 'Create folder "' + f.name + '"', params: { path: folderPath }, path: folderPath });
        continue;
      }
      // create a file … [inside <folder>] [with the text …]
      m = clause.match(/^create\s+(?:a\s+)?file\s+(.+)$/i);
      if (m) {
        var rest = m[1];
        var content = '';
        var wm = rest.match(/\s+with\s+(?:the\s+)?(?:text|content)\s*[: ]\s*(.+)$/i);
        if (wm) { content = wm[1].trim(); rest = rest.slice(0, wm.index).trim(); }
        var insideName = null;
        var im = rest.match(/\s+inside\s+(?:the\s+)?(.+)$/i);
        if (im && !/^it\b/i.test(im[1])) { insideName = cleanName(im[1]); rest = rest.slice(0, im.index).trim(); }
        else if (im) { rest = rest.slice(0, im.index).trim(); }
        var file = nameAndLocation(rest);
        if (!file || !file.name) return null;
        var fileFolder = insideName
          ? joinPc(locationFolder(pcPaths, file.location), insideName)
          : (lastFolder && /inside/i.test(clause) ? lastFolder : locationFolder(pcPaths, file.location));
        var filePath = joinPc(fileFolder, file.name);
        steps.push({ kind: 'write-file', action: 'write-file', label: 'Create file "' + file.name + '"', params: { path: filePath, content: content }, path: filePath });
        continue;
      }
      // make [a file] [called] X inside it / inside the folder
      m = clause.match(/^make\s+(?:a\s+)?(?:file\s+)?(?:called\s+|named\s+)?["']?([\w.\- ]+?)["']?(?:\s+inside\s+(?:it|the\s+folder|the\s+(.+?)))?\s*$/i);
      if (m && lastFolder) {
        var name2 = cleanName(m[1]);
        var path2 = joinPc(lastFolder, name2);
        steps.push({ kind: 'write-file', action: 'write-file', label: 'Create file "' + name2 + '" inside the new folder', params: { path: path2, content: '' }, path: path2 });
        continue;
      }
      // list files on Desktop / Documents
      m = clause.match(/list\s+(?:all\s+)?(?:the\s+)?(?:files|folders|contents)?\s*(?:on|in|of)?\s*(?:the\s+)?(desktop|documents)/i);
      if (m) {
        var dir = locationFolder(pcPaths, m[1]);
        steps.push({ kind: 'list-files', action: 'list-files', label: 'List files in ' + (m[1] || 'Desktop'), params: { path: dir }, path: dir });
        continue;
      }
      // open Notepad / Calculator / …
      m = clause.match(/open\s+(notepad|calculator|calc|paint|explorer|wordpad|cmd|powershell)\b/i);
      if (m) {
        var appKey = APP_NAMES[m[1].toLowerCase()];
        steps.push({ kind: 'open-app', action: 'open-app', label: 'Open ' + appKey, params: { app: appKey }, path: appKey });
        continue;
      }
      // run command <cmd>
      m = clause.match(/run\s+(?:command\s+)?(.+)$/i);
      if (m && m[1].trim()) {
        steps.push({ kind: 'run-command', action: 'run-command', label: 'Run command: ' + m[1].trim(), params: { command: m[1].trim() }, path: m[1].trim() });
        continue;
      }
      // delete the file/folder …
      m = clause.match(/^delete\s+(?:the\s+)?(?:file|folder)?\s+(.+)$/i);
      if (m) {
        var d = nameAndLocation(m[1].replace(/\s+from\s+(?:the\s+)?(desktop|documents)\s*$/i, ' on $1'));
        if (!d || !d.name) return null;
        var delPath = joinPc(locationFolder(pcPaths, d.location), d.name);
        steps.push({ kind: 'delete-path', action: 'delete-path', label: 'Delete "' + d.name + '"', params: { path: delPath }, path: delPath });
        continue;
      }
      // read file …
      m = clause.match(/^read\s+(?:the\s+)?(?:file\s+)?(.+)$/i);
      if (m) {
        var r = nameAndLocation(m[1].replace(/\s+from\s+(?:the\s+)?(desktop|documents)\s*$/i, ' on $1'));
        if (!r || !r.name) return null;
        var readPath = joinPc(locationFolder(pcPaths, r.location), r.name);
        steps.push({ kind: 'read-file', action: 'read-file', label: 'Read file "' + r.name + '"', params: { path: readPath }, path: readPath });
        continue;
      }
      // A clause we cannot parse means the whole instruction is not a
      // clean PC task — return null so chat answers normally.
      return null;
    }
    if (!steps.length) return null;
    // Plain chat like "create a plan" must NOT match — it did not,
    // above. A task with no location/app/command context is chat.
    if (lower.indexOf('desktop') < 0 && lower.indexOf('documents') < 0 && !/open\s+(notepad|calculator|calc|paint|explorer|wordpad|cmd|powershell)/.test(lower) && !/^run\s/.test(lower) && !/inside\s+it/.test(lower)) return null;
    return steps;
  }

  // Honest headline for a step batch. "Done" is only for all-ok;
  // a partial run says so in the first line, not just in a ✕ below.
  function reportHeadline(persona, okCount, totalCount) {
    if (okCount === totalCount) return 'Done — here is what ' + persona + ' did on this PC:';
    if (okCount === 0) return 'That did not work — no steps completed. Here is what happened:';
    return 'Partly done — ' + okCount + ' of ' + totalCount + ' steps completed. Here is what happened:';
  }

  // Proof of completion: after a mutating action, check the effect
  // is really on disk before anyone reports success. `stat` is
  // fs.statSync-shaped (throws when missing); main.js passes fs.
  // Returns null when verified (or nothing to verify), else an
  // error string. Actions without a checkable path effect pass.
  function verifyEffect(action, targetPath, stat) {
    var want = {
      'write-file': 'file', 'append-file': 'file', 'create-note': 'file',
      'apply-patch': 'file', 'zip-create': 'file',
      'create-folder': 'directory',
      'delete-path': 'absent', 'delete-file': 'absent',
      'rename-file': 'present', 'move-file': 'present', 'copy-file': 'present'
    }[action];
    if (!want || !targetPath) return null;
    var st = null;
    try { st = stat(targetPath); } catch { st = null; }
    if (want === 'absent') {
      return st ? 'DevDeck tried to delete ' + targetPath + ' but it is still there. Nothing was reported as done.' : null;
    }
    if (!st) return 'DevDeck ran ' + action + ' but ' + targetPath + ' is not on disk afterwards, so it is NOT done.';
    if (want === 'file' && !st.isFile()) return 'DevDeck ran ' + action + ' but ' + targetPath + ' is not a file afterwards, so it is NOT done.';
    if (want === 'directory' && !st.isDirectory()) return 'DevDeck ran ' + action + ' but ' + targetPath + ' is not a folder afterwards, so it is NOT done.';
    return null;
  }

  return {
    APP_NAMES: APP_NAMES,
    cleanName: cleanName,
    joinPc: joinPc,
    locationFolder: locationFolder,
    nameAndLocation: nameAndLocation,
    parsePcInstruction: parsePcInstruction,
    reportHeadline: reportHeadline,
    verifyEffect: verifyEffect
  };
});
