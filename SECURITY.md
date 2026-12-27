# Security policy — DevDeck

DevDeck is a Windows desktop app that can act on the user's PC from
plain-text requests: files, folders, apps, and (when enabled) shell
commands, driven by a bring-your-own-key AI provider. That makes its
security boundary the product, not an afterthought. This policy says
how to report a problem and what the current design does and does not
guarantee. The detailed design record is
[docs/SECURITY.md](docs/SECURITY.md) (12-point trust checklist),
[docs/SECURITY-PROOF.md](docs/SECURITY-PROOF.md) (each safety claim
with the test that proves it), and
[docs/SECURITY-AUDIT-1.0.md](docs/SECURITY-AUDIT-1.0.md).

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

1. Preferred: use GitHub private vulnerability reporting on this
   repository — **Security tab → Report a vulnerability**
   (enabled for `problemsolver-web/devdeck`).
2. Or email **devdeck67@gmail.com** with the subject
   `DevDeck security report`.

Include: what you found, what an attacker could do with it, steps to
reproduce (minimal), and the DevDeck version, Windows version, and
provider in use. Never include a real API key, pairing token, or
personal data in a report — redact them; a report that needs a live
secret to reproduce can be described with a dummy value.

You will get an acknowledgement, a fix or mitigation plan, and an
agreed disclosure date before anything is published. Target: a fix
or mitigation within 30 days for serious issues. If you have not
heard back within 14 days, open a public issue saying only that you
sent a security report and have had no reply (no details).

## Supported versions

| Version | Supported |
|---|---|
| 1.8.x (latest release) | Yes — security fixes land here |
| < 1.8 | No — upgrade to the latest release |

DevDeck is maintained by a single maintainer; only the latest
release line receives security fixes.

## Security model (implemented today)

- **Approvals before action.** Every file write, folder creation,
  delete, and shell command shows an approval dialog with the exact
  path/command first, unless the user enabled "Always allow for this
  session" (in-memory only, resets on restart). Plan mode shows the
  whole plan before anything runs.
- **Default-deny, per-category policy.** Read / Edit / Run / Network /
  App control rules are enforced in the main process; a bridge client
  or routine cannot bypass a Deny. One-click "Revoke all" clears
  session allows.
- **Allowed folders + hard blocklist.** PC actions are confined to
  user-allowed folders (default Desktop and Documents). Windows,
  System32, SysWOW64, Program Files, and ProgramData are always
  blocked, even if added. Destructive shell commands (`format`,
  `shutdown`, `diskpart`, registry deletion, encoded PowerShell, …)
  are refused outright, and network shell commands are refused while
  Network is Deny.
- **Checkpoints before mutation.** Files are snapshotted before edit
  or delete and can be restored; deletes are never silent and an
  allowed root folder itself is never deleted.
- **IPC trust boundary.** The renderer renders model output and
  file content, so it is treated as untrusted: every IPC handler
  validates the sender (main window, main frame, exact app file
  URL), navigation/window-open/webviews are locked down, and all
  web permissions are denied by default. Security-widening changes
  (always-allow, wider PC/bridge access, MCP server registration
  and execution, sending the API key to a new provider origin)
  require a native OS confirmation dialog that page content cannot
  click or spoof.
- **Localhost-only bridge with pairing.** The bridge binds
  `127.0.0.1:49200` only, never `0.0.0.0`, and rejects non-local
  `Host` headers and cross-origin requests (DNS-rebinding defence).
  Every `/api/*` call needs a token; pairing uses a 6-digit code
  that expires after 10 minutes, rotates after use, and locks out
  with exponential backoff (60s → 5m → 15m) after 5 wrong codes.
  Each paired client gets its **own** token, stored only as a
  SHA-256 hash and individually revocable (Settings UI or
  `POST /api/revoke`); the master token is stored
  `safeStorage`-encrypted at rest and never handed to clients.
  Remote bridge commands are off by default, destructive bridge
  commands still prompt unless the user explicitly enabled
  auto-approve, and sensitive reads (env vars, process/window
  lists, memory search) from paired clients prompt too.
  `/health` returns only `{"ok":true}`.
- **Keys stay in the main process.** API keys are bring-your-own,
  stored in OS credential storage (Electron `safeStorage`, DPAPI
  on Windows), and are never sent to the renderer — chat requests
  go through a main-process proxy that validates the destination
  (https, or loopback http; new origins need native confirmation)
  and attaches the key itself. The pairing code and master token
  likewise never enter the renderer (native reveal/copy only).
  No key ships in this repo.
- **Supply chain.** CI runs the full test suite, a blocking
  runtime-dependency audit (`npm audit --omit=dev`), and gitleaks
  secret scanning over full history; all GitHub Actions are
  SHA-pinned with least-privilege permissions. Release artifacts
  ship with `SHA256SUMS.txt` generated after signing. Electron
  fuses disable run-as-Node, `NODE_OPTIONS`, and CLI inspect in
  packaged builds. Every PR — bots included — passes a documented
  security review checklist before merge (see
  `.github/PULL_REQUEST_TEMPLATE.md` and `.github/CODEOWNERS`).
- **Secret redaction + prompt-injection scanning.** API keys, bearer
  tokens, GitHub tokens, JWTs, and password values are redacted in
  logs/transcripts before storage. File contents, tool output, and
  MCP results are scanned for injected instructions and invisible
  Unicode, and flagged content is treated as data, not instructions.
- **MCP with approval.** MCP tool calls need approval, only servers
  configured in Settings can run, and DevDeck-as-MCP-server exposes
  read-only tools only.
- **Sensitive-app refusal.** App control is an allowlist (Notepad,
  Calculator, Paint, Explorer, …) with a visible control banner and
  pause/takeover; banking, health, messaging, and password-manager
  apps are hard-refused. There is no raw mouse/keyboard injection —
  a deliberate limit, because injected input cannot be audited.
- **Sandbox modes.** Workspace (default), Windows Sandbox (DevDeck
  refuses host code-executing actions in this mode and ships a
  launcher script with read-only folders and networking off), or
  Host (with warning). Honest limit: DevDeck does not yet execute
  commands *inside* Windows Sandbox itself.
- **Audit trail.** Every PC/bridge action is written to a visible
  Activity Log.

## Known limits (honest list)

- The Windows installer is **not code-signed yet** — see
  [docs/SIGNING.md](docs/SIGNING.md). Verify what you run.
- No independent security audit has been performed; audits so far
  are the project's own (see docs/SECURITY-AUDIT-1.0.md and the
  changelog's security-fix entries).
- Approvals only help if the user reads them. "Always allow" and
  bridge auto-approve trade safety for convenience and are off /
  session-scoped by default for that reason.
- A malicious or compromised AI provider sees whatever chat content
  the user sends it. Local models via Ollama keep chat on the PC.

## Defensive-security work

Reports and pull requests that strengthen the boundary above —
approval bypasses, path escapes, pairing/bridge auth issues,
redaction or injection-scanner gaps, unsafe defaults — are the most
valuable contributions this project can receive. Please follow the
private reporting route above for anything exploitable, and see
[CONTRIBUTING.md](CONTRIBUTING.md) for the ground rules.
