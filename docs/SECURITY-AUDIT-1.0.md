# DevDeck security audit — 1.0.0

Audit date: **2026-11-28**. Auditor: the DevDeck maintainer (this
repo's author), by grep + manual review of every source file in the
repo. This is a **self-audit, not an independent third-party audit** —
say so if anyone asks. It was done on the Linux VM; Windows-only
behaviour (DPAPI, Windows Sandbox, Task Scheduler) was reviewed from
code and docs, not executed on Windows.

## Method

- Grepped the whole repo for: hardcoded secrets (`sk-`, `ghp_`,
  `password`, `token`, `api_key`, `AKIA`, `xoxb`), `eval(`,
  `Function(`, `exec(`, `spawn(`, `0.0.0.0`, `innerHTML`,
  `dangerouslySetInnerHTML`, `../`, `deserialize`, `JSON.parse`
  of untrusted input, and every `console.log` that could log a secret.
- Read `main.js` (the single PC-execution path), `pairing.js`,
  `preload.js`, `src/renderer.js`, `src/pc-policy.js`,
  `src/redact.js`, `src/injection-scan.js`, `src/mcp-client.js`,
  `src/mcp-server.js`, `src/bots.js`, `src/sandbox.js`,
  `src/checkpoints.js`, and `src/providers/*.js` end to end.
- Checked the bridge binding, CORS behaviour, and the CSP in
  `src/index.html`.
- Ran the test suite (`npm test`, 43 tests) and the headless smoke
  test as a cross-check, not as the audit itself.

## Findings fixed in 1.0.0

| # | Severity | Finding | Fix |
|---|---|---|---|
| A1 | **High** | API key stored in **plaintext localStorage** in the renderer (`settings.apiKey` persisted with `localStorage`). Any XSS or local file read could take it. | Keys now live in Electron `safeStorage` (DPAPI on Windows). `saveSettings` strips `apiKey` before writing localStorage; `loadSettings` deletes any key found there; a one-time migration moves a v0.3.0 key into `safeStorage`. |
| A2 | **High** | Pairing code had **no brute-force protection** — an attacker on localhost could try codes indefinitely. | After 5 wrong codes, pairing locks for 60 s (`PAIR_MAX_ATTEMPTS=5`, `PAIR_LOCK_MS=60000` in `pairing.js`). Lock resets on success; tested. |
| A3 | **High** | **Symlink escape**: allowed-folder checks used the literal path, so a symlink inside an allowed folder pointing outside (e.g. to `C:\Windows`) would pass the check. | `src/pc-policy.js` resolves symlinks to their real target (`resolveReal`, `fs.realpathSync`) before checking, and refuses if the target is outside. Tested with a real symlink. |
| A4 | **Medium** | Generic `store:set` IPC could **overwrite any persisted setting**, including pairing/bridge settings, from the renderer. | `store:set` is now allowlisted to `windowBounds` and `hotkey` only; anything else is refused. Verified the renderer never used `window.devdeck.store` anyway. |
| A5 | **Medium** | No **secret redaction**: secrets pasted into chat or returned by tools could be stored in the Activity Log / transcripts in full. | `src/redact.js` redacts keys, Bearer tokens, GitHub tokens, JWTs, 64-hex tokens, and `password=`-style values in `addActivity`, the bridge log, and transcript saves. Tested. |
| A6 | **Medium** | No **prompt-injection scanner**: file contents and tool output were shown to the user but nothing flagged injected instructions. | `src/injection-scan.js` scans read-file output, MCP results, and (via the same path) tool output for ignore-previous-instructions, role reassignment, exfiltration, destructive commands, and invisible/bidi Unicode. Flagged content gets a "data, not instructions" warning and the flag is logged. Tested. |
| A7 | **Medium** | **Windows-style blocked paths were not recognised on non-Windows hosts** — `C:\Windows` did not resolve as a Windows path on Linux, so the blocklist was untestable outside Windows. | `isBlockedWindowsStyle` in `src/pc-policy.js` checks backslash paths case-insensitively on any host OS, before `path.resolve`. This was found by a failing test and fixed in the policy, not by weakening the test. |
| A8 | **Low** | Dead duplicate `ALLOWED_APPS` table in `main.js` could drift from the canonical list. | Removed; the canonical list is `src/pc-policy.js`. |
| A9 | **Low** | Checkpoints were inline untested code in `main.js`. | Extracted to `src/checkpoints.js` (snapshot/list/read, 200 KB cap, ID sanitisation) with 4 tests. |
| A10 | **Low** | Renderer windows ran with Electron `sandbox: false`. | Both windows now run with `sandbox: true`. Verified live via Chrome DevTools Protocol: `window.devdeck` still works, page renders, Bots view and banner present. |

## Findings reviewed — no change needed, or residual risk accepted

| # | Severity | Finding | Assessment / residual risk |
|---|---|---|---|
| R1 | Medium | `run-command` uses `exec(cmd)` — a **shell**. A crafted command could chain (`&&`, `;`, `\|`) beyond the intended one. | Mitigated, not eliminated: commands run only after approval, from the allowed-folders cwd, with a 30 s timeout, and an expanded refused-command list (`rm -rf`, `reg delete`, `net user`, `powershell -enc`, `iex`, `certutil`, `bitsadmin`, `rundll32`, `mshta`, `schtasks`, `sc create`, `format`, `shutdown`, `diskpart`, …). The blocklist is a denylist — it cannot catch every dangerous command. **Residual risk: a user who approves a malicious command can still be harmed. The approval dialog shows the exact command; read it before approving.** |
| R2 | Medium | Bridge **WebSocket token is in the query string** (`ws://127.0.0.1:49200/?token=…`). Query strings can appear in logs. | Localhost only, and the token is redacted from DevDeck's own logs. Accepted for 1.0.0; a header-based WS auth is a future improvement. |
| R3 | Medium | **No rate limiting on the bridge** (localhost only). A local process could hammer `/api/pair` — mitigated by the new 5-attempt lockout (A2) — or flood the bridge. | Accepted: the bridge is localhost-only, and any local process already has the user's privileges. Do not expose the bridge to a network. |
| R4 | Medium | **MCP server configs store arguments in plain text** in local settings. A secret pasted into a server's arguments is stored unredacted and passed to the server process on start. | Documented in `docs/PRIVACY.md` and `docs/MCP.md`. Do not paste secrets into MCP args. A future version should warn in the UI when an argument looks like a secret. |
| R5 | Low | `innerHTML` is used in the renderer to render chat messages and lists. | Reviewed: every user/tool-derived string passes through `esc()` before being interpolated. No unescaped interpolation of user, file, or tool content was found. Re-verify on every renderer change — this is the most likely place for a future XSS to enter. |
| R6 | Low | **CSP** is `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src https: http:`. `connect-src http:` is broad, and `style-src 'unsafe-inline'` is needed by the current inline styles. | Accepted for 1.0.0: the app loads no remote scripts, and `connect-src` must allow the user's own OpenAI-compatible base URL and local Ollama. Tightening `style-src` (move styles to `styles.css`) is a future cleanup. |
| R7 | Low | **CORS**: the bridge does not set CORS headers. | No CORS headers are set at all, so a web page cannot read bridge responses cross-origin by default. This is the safe default; do not add permissive CORS later. |
| R8 | Low | Bridge **token is returned to the renderer** (in-memory) so the renderer can call the bridge. | Needed by design; it is held in memory only, never written to localStorage, and is masked in the UI. |
| R9 | Low | The **pairing code is 6 digits** (~1M possibilities) and is displayed in the UI. | Mitigated by rotation after use and the 5-attempt lockout (A2). The code is a local, human-typed pairing secret, not a remote credential — proportionate for localhost pairing. |
| R10 | Low | `safeStorage` **plaintext fallback**: if OS encryption is unavailable, the key is stored in a local file and a warning is shown. | The warning is shown in Settings; the fallback exists so the app still works on systems without a keychain. The warning must not be removed or hidden in a future version. |
| R11 | Low | **MCP `tools/call` results are scanned** for injection, but the scan is a pattern list — it cannot catch every novel injection. | Defence in depth, not a guarantee: the scanner flags known patterns, the result is shown to the user with a warning, and the call itself needed approval first. See `docs/SECURITY.md` §8. |
| R12 | Info | The **Electron shutdown FATAL** (`Failed to shutdown`, SIGTRAP) seen in the headless Linux smoke test is a headless-VM artifact, not an app error — the bridge and renderer both work before it. | Re-check on real Windows; if it reproduces there, file it as a bug, not a release blocker for the bridge. |

## What was NOT audited

- **Electron / Chromium / `ws` dependencies themselves** — no
  dependency vulnerability scan (`npm audit`) was run as part of
  this audit. Run `npm audit` and update dependencies before
  release; a vulnerable dependency is out of scope of this file.
- **The Windows installer** — it has never been built or signed;
  see `docs/RELEASE-CHECKLIST.md` and `docs/SIGNING.md`.
- **Windows Sandbox / Task Scheduler scripts** — reviewed as text
  (they are honest about their scope); never executed on Windows.
- **Real Windows behaviour** of DPAPI, the symlink check on NTFS,
  and the blocklist against real Windows paths. The policy is
  tested with injected Windows paths on Linux; on Windows it must
  be re-verified before release.

## Verdict

1.0.0 fixes the high-severity issues found in the v0.3.0 code
(plaintext key, pairing brute force, symlink escape) and adds the
redaction and injection-scanning defences the v2 security doc listed
as roadmap. The remaining risks are documented above, are mostly
inherent to a local agent that runs user-approved shell commands,
and are mitigated by approvals, the blocklist, and the allowed-folders
sandbox. **Do not present this as a third-party audit or a guarantee
of safety.** It is a self-audit by the author, and the "not audited"
list above is part of the verdict.
