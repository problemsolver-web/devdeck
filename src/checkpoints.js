// DevDeck checkpoints — src/checkpoints.js (v1.0).
//
// A checkpoint is a snapshot of a file taken BEFORE DevDeck mutates
// or deletes it, so the change can be undone. Snapshots are capped
// at 200 KB per file (larger files are recorded without content, and
// restore refuses them with a plain message — see main.js).
//
// Pure Node, no Electron dependency, so it is unit-testable.
// The checkpoint directory is passed in by the caller (main.js uses
// the app user-data folder).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 200000;

function checkpointDir(userDataDir) {
  const dir = path.join(userDataDir, 'checkpoints');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function snapshot(userDataDir, filePath, action) {
  try {
    const id = 'cp-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
    const exists = fs.existsSync(filePath);
    let content = null;
    if (exists && fs.statSync(filePath).isFile() && fs.statSync(filePath).size <= MAX_BYTES) {
      content = fs.readFileSync(filePath).toString('base64');
    }
    const cp = {
      id, time: new Date().toISOString(), action: action || 'edit',
      path: filePath, exists,
      isFile: exists ? fs.statSync(filePath).isFile() : false,
      contentBase64: content
    };
    fs.writeFileSync(path.join(checkpointDir(userDataDir), id + '.json'), JSON.stringify(cp), { encoding: 'utf8', mode: 0o600 });
    return id;
  } catch (_) { return null; }
}

function list(userDataDir) {
  try {
    return fs.readdirSync(checkpointDir(userDataDir))
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          const c = JSON.parse(fs.readFileSync(path.join(checkpointDir(userDataDir), f), 'utf8'));
          return { id: c.id, time: c.time, action: c.action, path: c.path, exists: c.exists };
        } catch (_) { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.time).localeCompare(String(a.time)))
      .slice(0, 50);
  } catch (_) { return []; }
}

function read(userDataDir, id) {
  const safeId = String(id || '').replace(/[^A-Za-z0-9-]/g, '');
  const file = path.join(checkpointDir(userDataDir), safeId + '.json');
  if (!fs.existsSync(file)) return null;
  try {
    const cp = JSON.parse(fs.readFileSync(file, 'utf8'));
    return cp && typeof cp === 'object' && typeof cp.path === 'string' ? cp : null;
  } catch (_) { return null; }
}

module.exports = { snapshot, list, read, MAX_BYTES, checkpointDir };
