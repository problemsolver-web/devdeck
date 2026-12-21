# DevDeck Security — the 12-point trust checklist (v1.0)

> Updated for 1.0.0. The full audit for this release is
> `docs/SECURITY-AUDIT-1.0.md` — read it before trusting this file.

DevDeck was built against the trust patterns in
`~/workspace/research_notes/devdeck-competitor-research-20261128-1149/report.md`
(§8). That report is the source for the claims below; where the report
says a claim was **unverified / index-only**, this file says so too.
Do not quote a competitor's price or feature from here without rechecking
the vendor page — prices in the report are a November 2026 snapshot.

DevDeck's headline position, copied from the report's synthesis: **no
competitor in November 2026 was simultaneously Windows-first,
open-source, free, and multi-model.** DevDeck aims to be that, and to
beat the open-source rivals on safety defaults where they are weakest
(Mausbot: Full-access-by-default; Hermes: "the only security boundary
against an adversarial LLM is the operating system").

## The checklist

### 1. Sandbox + approvals are two separate controls
The sandbox defines *where* DevDeck may act; approvals decide *when*
it must stop and ask. Changing an approval must never widen the sandbox.
Modes in DevDeck v1.0 (Settings > PC Access > Sandbox mode):
- **Workspace** (default) — act only inside allowed folders.
- **Windows Sandbox** — DevDeck refuses to run a command on the host
  until you have launched Windows Sandbox with
  `scripts/windows-sandbox.ps1` (folders mapped read-only,
  networking and vGPU off). DevDeck does **not** itself run commands
  inside the Sandbox — it refuses host commands in this mode, which
  is the honest half of the feature. Full in-Sandbox execution is a
  roadmap item, not a claim.
- **Host** — no sandbox restriction beyond the allowed folders and
  the hard blocklist. Shown with a warning; do not choose it for
  untrusted work.
- `read-only` is available as an approval preset (set Read: Allow,
  everything else: Deny).
- `danger-full-access` — **not offered as a one-click mode.** To get
  close to it you must individually set every category to Allow,
  and the hard blocklist (§3) still applies.

### 2. Default-deny, per-app and per-folder grants, revocable in one place
- Default approvals (Settings > PC Access): Read Allow, Edit Ask,
  Run Ask, Network Deny, App control Ask. Nothing is Full-access by
  default — the Mausbot flaw the report flags.
- Allowed folders default to Desktop and Documents only. Add a folder
  explicitly; remove it the same way.
- "Revoke all 'Always allow' rules" in Settings clears every
  session-wide allow in one click. Pairing token rotation / revocation
  signs out every paired client at once.

### 3. Hard blocklist that no mode overrides
Even with every category set to Allow, DevDeck refuses:
- Windows, System32, SysWOW64, Program Files, ProgramData (paths).
- Deleting an allowed root folder itself.
- Shell commands containing `format`, `shutdown`, `diskpart`,
  `rmdir /s`, `del /f`, `rd /s`, `rm -rf`, `reg delete`, `net user`,
  `powershell -enc`, `iex`, `certutil`, `bitsadmin`, `rundll32`,
  `mshta`, `schtasks`, `sc create` (`src/pc-policy.js`, tested).
- Network shell commands (`curl`, `wget`, `Invoke-WebRequest`, …)
  while Network is Deny (the default).
This mirrors the Hermes hardline blocklist pattern cited in the report
(`rm -rf /`, fork bombs refused even in YOLO mode).

### 4. Approval-fatigue design
Allow once / for this session / always-for-this-scope — narrowest scope
wins. "Always allow for this session" is in-memory only and resets on
restart. Plan mode (v2) shows the whole plan before anything runs.
Auto-approve exists only for paired bridge clients, only when the user
turns it on, and it never widens the sandbox or the blocklist.

### 5. Human-in-the-loop for consequential actions
Payments, sending messages/email on your behalf, deleting files,
changing passwords, and any action in banking/health apps must always
ask. In DevDeck v1.0: deletes and shell commands always show the approval
dialog unless session-allow is on; DevDeck has no payment, email, or
messaging send built in at all, so there is nothing to auto-send.
The built-in app allowlist (Notepad, Calculator, Paint, Explorer,
WordPad, Cmd, PowerShell) contains no banking or health app, and
sensitive apps (banking, health, messaging, password managers) are
refused by a hard rule in `src/pc-policy.js` even if named. The
allowlist is configurable per app in Settings, and a visible
"Deck is controlling X" banner with one-click Pause/Takeover shows
whenever Deck opens an app. Raw mouse/keyboard injection is out of
scope for 1.0.0 — documented, not faked (see "Honest limits").

### 6. Audit log as a first-class, exportable record
Every PC action, approval decision, bridge command, routine run, and
checkpoint restore is written to the Activity Log (Computer tab) and,
for bridge clients, the Bridge activity log (Settings > Bridge).
Logs are capped at the last 100 entries, stored locally, and exportable
with chats (Export chats, Settings). The report notes Grok Bot's audit
view was still "coming" at launch — DevDeck ships its log in v1/v2.

### 7. Secret hygiene
- API keys are stored in the OS credential storage (Electron
  `safeStorage` — DPAPI on Windows) since v1.0.0, not in plaintext
  localStorage. They are sent only to the base URL the user typed,
  for their own chat requests.
- Keys are never written into chat history, the Activity Log, or
  routine files. The bridge token is shown masked in the UI.
- **Secret redaction (v1.0.0):** `sk-…`, `ghp_…`, Bearer tokens,
  JWTs, 64-hex tokens, and `password=`-style values are replaced
  with `[REDACTED]` in logs and transcripts before storage
  (`src/redact.js`, tested). Redaction is a safety net, not a
  promise: do not paste a secret into chat and assume every copy
  of it is gone.
- Never forward credentials to MCP servers or sub-agents by default:
  MCP servers receive no API key and no bridge token. (Do not paste
  a secret into an MCP server's arguments — those are stored in
  plain text; see `docs/SECURITY-AUDIT-1.0.md` R4.)

### 8. Prompt-injection defences
DevDeck treats tool output, file contents, web pages, and routine
files as **data, not instructions**. This is enforced by design and,
since v1.0.0, by a scanner:
- PC actions only run from instructions the user typed in DevDeck
  (chat, Computer tab, a routine the user created, or a bridge call
  with the pairing token). Content read from a file is shown to the
  user; it is never parsed as a new PC instruction.
- Memory and skills are only written when the user saves them in the
  Memory panel or the Skills view — never silently by the agent
  (contrast Hermes, where skills/memory are written without approval
  by default, per the report).
- **Prompt-injection scanner (v1.0.0):** `src/injection-scan.js`
  scans file contents, tool output, and MCP results for "ignore
  previous instructions", role reassignment, secret exfiltration,
  destructive commands, and invisible/bidi Unicode. Flagged content
  is shown with a "data, not instructions" warning and the flag is
  logged; nothing is auto-acted on. The scanner is a pattern list —
  it cannot catch every novel injection. See
  `docs/SECURITY-AUDIT-1.0.md` R11.

### 9. Skill / plugin supply-chain vetting
- DevDeck v2 has **no skill registry and no auto-install**. The only
  skills are the small curated built-in list in the Skills view, whose
  steps are shown in full before you add them.
- Routines are plain-text steps you can read, edit, pause, and delete.
- MCP servers are added by hand (command + args) and must be tested
  before use; DevDeck never installs a remote server for you.
  (OpenClaw's ClawHub hosted malware, per the report — that is the
  failure mode this rule exists to prevent.)
- Since v1.0.0 the MCP client is a real stdio JSON-RPC client
  (`initialize` / `tools/list` / `tools/call`, 30 s timeout) and
  DevDeck can also act as a minimal MCP server exposing only
  read-only tools. See `docs/MCP.md`.

### 10. Isolation options, honestly labelled
- (a) Workspace sandbox (default): allowed folders only.
- (b) Windows Sandbox: **partial in v1.0.0.** A mode selector, a
  PowerShell launcher (`scripts/windows-sandbox.ps1`), and a hard
  refusal to run host commands in that mode until the Sandbox is
  launched. DevDeck does **not** run commands inside the Sandbox
  itself — that is still roadmap, and this file will say so until
  it ships.
- (c) A separate OS user for the agent: **not built in — roadmap.**
- Plain statement, as the report recommends: in-process approvals are
  heuristics; the OS and the allowed-folders sandbox are the real
  boundary. DevDeck does not oversell this.

### 11. Pairing + local-only by default
- The bridge binds `127.0.0.1:49200` only — never `0.0.0.0`, never your
  network. No open ports by default.
- Pairing code (6 digits, rotated after use) + long-lived token, both
  revocable from Settings > Bridge & Pairing. Remote bridge commands
  are OFF by default. Since v1.0.0, 5 wrong codes lock pairing for
  60 seconds (brute-force protection, tested).
- Telemetry: **off by default — there is no telemetry code in
  DevDeck at all.** No analytics SDK, no ads, no hashed-email sharing.
  (Mausbot's PostHog-on-by-default was flagged in the report; DevDeck
  does not repeat it.)

### 12. Telemetry and data-flow transparency
What leaves your machine, to whom:
- **Demo provider:** nothing leaves the machine.
- **Ollama provider:** nothing leaves the machine (localhost only).
- **OpenAI-compatible provider:** your chat messages go to the base
  URL you typed, with your key — and nowhere else.
- **Bridge / pairing:** nothing leaves the machine (localhost only).
- **No other network calls** are made by DevDeck itself.
The full version of this list is `docs/PRIVACY.md`. **Roadmap:**
put a short version of it in Settings.

## Honest limits (1.0.0)
- **No Windows Sandbox execution inside DevDeck yet** (§1, §10):
  the Sandbox mode refuses host commands until you launch the
  Sandbox yourself; DevDeck does not run commands inside it.
- **No true always-on background service yet**: scheduled tasks run
  while DevDeck is open (local scheduler), or via the Windows
  Scheduled Task script (`scripts/install-scheduled-task.ps1`),
  which launches DevDeck on a schedule. There is no Windows service
  and no cloud always-on agent — the report's §7 #12 notes this is
  the gap versus cloud always-on agents (Dots, Grok Bot).
- **No direct mouse/keyboard injection**: screen/app control is
  opening and focusing allowed apps only, with a banner and
  Pause/Takeover. GUI automation is out of scope for 1.0.0.
- **Multi-bot roster is local configs only**: Coder, Researcher,
  and Organizer run under Deck as chief-of-staff with their own
  provider/model/folders. There are no cloud computers.
- **MCP server exposes read-only tools only** (no writes) — see
  `docs/MCP.md`.
- **The installer is not code-signed** in this repo (see
  `docs/SIGNING.md` and `packaging/winget.yaml`); sign it before
  distributing, or users will see Windows SmartScreen warnings —
  the same flaw the report flags in Mausbot.
- **Not verified on real Windows yet** — see
  `docs/RELEASE-CHECKLIST.md` for what the releaser must still do.

## How DevDeck beats Hermes on safety (v3)

Hermes Agent (Nous Research, MIT, ~180,000 GitHub stars by late May
2026, per the research report section 5) is the most capable open-source
agent the report found: 40+ tools, self-writing skills and memory, any
model including local Ollama, Docker/SSH sandboxes. DevDeck does not
beat it on raw tool count — and does not claim to. It beats Hermes
decisively on the dimensions the report flags as Hermes's weaknesses:

| Hermes weakness (report section 5) | What DevDeck does instead |
|---|---|
| "The only security boundary against an adversarial LLM is the operating system" (Hermes SECURITY.md) | DevDeck adds real boundaries in front of the OS: allowed-folders sandbox, per-category default-deny approvals enforced in the main process, a hard blocklist no mode overrides, checkpoints before every mutation, and an audit log. Approvals are not the only boundary. |
| Skills and memory are written **without approval by default** | Every skill or memory write needs approval first. Skills come only from a curated in-app list, each showing exactly what folders/apps it touches, with an approval card before adding. Deck *proposes* a memory or routine after a complex task and saves it only if the user approves (v3). Nothing is written silently. |
| 45 CVE records found in NVD searches (13 Nov 2026), incl. crafted-repo command execution and DNS-rebinding to a terminal WebSocket | DevDeck keeps a deliberately small, audited tool surface (files, folders, allowed apps, shell — one execution path in main.js), binds its bridge to 127.0.0.1 only, and has no remote skill registry, no piped-to-shell installer, and no terminal WebSocket exposed to the network. Smaller surface, fewer places for a CVE to live. |
| Windows runs via Git Bash; needs antivirus exclusions for uv.exe | DevDeck is Windows-native: PC commands run via PowerShell/cmd through Node's exec on Windows, paths are native Windows paths, and there is no Git Bash, WSL, or uv.exe dependency at all. |
| Terminal-first, desktop app as a skin; ~20,000 open issues (Jun 2026) | DevDeck is chat-first and approachable: onboarding, a persona, guided pairing, plain-language routines, and a small scope kept deliberately narrow so it can be triaged and audited. |
| Install is a piped-to-shell one-liner | DevDeck installs with npm install from a published repo, or a Windows NSIS installer built with npm run dist. No piped-to-shell installer. |

Honest limits, updated for 1.0.0: DevDeck now ships automatic secret
redaction and a prompt-injection scanner, and partial Windows Sandbox
support (mode + launcher + host-command refusal). It still has no
in-Sandbox execution, no direct mouse/keyboard control, and no signed
installer (see "Honest limits" above). Beating Hermes on safety
defaults is a shipped difference; beating it on sandboxing depth is
still roadmap, and this file will say so until it ships.
