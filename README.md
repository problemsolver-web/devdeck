# DevDeck

![DevDeck](https://img.shields.io/badge/DevDeck-1.8.4-0650FE)
![Platform](https://img.shields.io/badge/platform-Windows-blue)
![Electron](https://img.shields.io/badge/Electron-45-blueviolet)
[![CI](https://github.com/problemsolver-web/devdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/problemsolver-web/devdeck/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

> **DevDeck is an open-source AI desktop app for Windows** — a clean, Muse-style desktop shell with a built-in assistant that does things on your PC when you ask it to in plain words.

![DevDeck screenshot](docs/screenshot.png)

**Status:** 1.8.4, public open source (MIT) since December 2026, maintained by a single maintainer. The Windows installer is not code-signed yet and a clean-machine Windows install test is still on the checklist — see [Honest status and roadmap](#honest-status-and-roadmap). Contributions are welcome: start with [CONTRIBUTING.md](CONTRIBUTING.md) and the `good first issue` label.

---

## The honest note first

**DevDeck does not include Muse AI itself — Muse has no public API for this.**

DevDeck provides the desktop shell, the built-in assistant UI, PC control, the localhost bridge, and pairing. The *intelligence* is pluggable: developers use **their own AI** through the provider system (see [Provider setup](#provider-setup) and [docs/PROVIDERS.md](docs/PROVIDERS.md)). Do not look for a Muse API endpoint in this repo — there is not one, and there should not be.

---

## How DevDeck works

DevDeck is a **standalone local agent on Windows**:

1. You install and run DevDeck on your Windows PC.
2. Inside DevDeck, **DevDeck Assistant** chats with you. It answers using the AI provider you chose in Settings (Demo by default, or your own OpenAI-compatible key, or a custom provider you add).
3. When you ask it to do something on the PC in plain text — e.g. *"create a folder on Desktop called Notes and make todo.txt inside it"* — it parses the request, **asks you to approve it**, then runs it and reports back in the chat.
4. All PC control goes through one path: the **DevDeck Bridge**, a localhost server at `http://127.0.0.1:49200`. The built-in assistant is one client of that bridge; a paired client can be another (see [Bridge Mode](#bridge-mode)).

DevDeck is **not** a remote bridge to another chat agent, and it never contacts Muse servers. The motivation is simple: Mac users have a desktop app that lets an AI assistant work on their Mac; Windows users did not have an equivalent. DevDeck is that Windows equivalent — built as open source, with its own local pairing service.

## Features

- **Chat** — multi-chat history, search (`Ctrl+K`), rename / clear / delete, copy replies, `Ctrl+N` for a new chat, Enter to send.
- **DevDeck Assistant in chat** — type a PC task in plain words in the main chat and it runs it (with approval) and reports back there. The Computer tab is the same engine with quick actions.
- **PC control** — create folders/files, list/read/write files, open apps (Notepad, Calculator, Paint, Explorer, …), run shell commands — only inside folders you allow.
- **Approvals & safety** — every write, delete, or shell command shows an approval dialog first (unless you enable "Always allow for this session", which resets on restart). Every PC action is written to a visible Activity Log.
- **Pluggable AI providers** — Demo (built in), OpenAI-compatible (your own key), Gemini (your own Google AI Studio key, v1.6), Ollama (local models), and a Custom template. Add your own in 3 steps — see [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **Bridge Mode** — localhost HTTP + WebSocket API for PC actions, token auth, pairing, activity log. See [bridge/README.md](bridge/README.md).
- **Plan mode (v2)** — before any PC action, DevDeck shows a written plan with the exact files/commands/apps it will touch. Approve, edit, or cancel — nothing runs until you approve. Toggle it in the composer.
- **Default-deny approvals (v2)** — per-category rules (Read / Edit / Run / Network / App control) per Settings > PC Access, with one-click Revoke all. Deny is enforced in the main process and cannot be bypassed by a bridge client or routine.
- **Cost meter (v2)** — live token estimate, estimated $ per task, per-provider spend, and a user-set spend cap that hard-stops the agent. Shown in the sidebar.
- **Plain-text local memory (v2)** — `MEMORY.md` / `USER.md` in the app data folder, editable in-app, per-memory delete, “forget that …” in chat, export.
- **Global hotkey + quick overlay (v2)** — `Ctrl+Alt+Space` (configurable) opens a compact quick-entry window without opening the full app.
- **Skills & routines (v2)** — plain-language routines stored as readable files, with Pause / Edit / Undo, plus a small curated built-in skills list. No unvetted registry.
- **Checkpoints / undo (v2)** — DevDeck snapshots a file before editing or deleting it; restore it from Computer > Checkpoints or the Activity Log.
- **Scheduled tasks (v2)** — run a routine every N minutes or daily at a time, while DevDeck is open (local scheduler).
- **Full MCP client (v1.0)** — real stdio JSON-RPC (`initialize` / `tools/list` / `tools/call`, 30 s timeout, no credentials sent). List and call a server's tools from Settings > MCP servers, with approval before each call and injection scanning on results. See [docs/MCP.md](docs/MCP.md).
- **DevDeck as an MCP server (v1.0)** — minimal stdio server (`node src/mcp-server.js`) exposing only read-only `system-info` and `list-files`. Writes are deliberately not exposed.
- **Secret redaction (v1.0)** — API keys, Bearer tokens, GitHub tokens, JWTs, and `password=` values are replaced with `[REDACTED]` in logs and transcripts before storage.
- **Prompt-injection scanner (v1.0)** — file contents, tool output, and MCP results are scanned for injected instructions and invisible Unicode; flagged content gets a "data, not instructions" warning and the flag is logged.
- **Multi-bot roster (v1.0)** — Coder, Researcher, and Organizer as local configs under Deck as chief-of-staff. Mention `@Coder`, `@Researcher`, or `@Organizer` in chat. No cloud computers.
- **Safe screen/app control (v1.0)** — per-app allowlist, a visible "Deck is controlling X" banner with one-click Pause/Takeover, and a hard refusal of banking/health/messaging/password-manager apps. Raw mouse/keyboard injection is out of scope for 1.0.0.
- **Sandbox mode selector (v1.0)** — Workspace (default), Windows Sandbox, or Host (with warning). In Windows Sandbox mode DevDeck refuses host commands until you launch the Sandbox with `scripts/windows-sandbox.ps1` (folders read-only, networking off).
- **Background service path (v1.0)** — `scripts/install-scheduled-task.ps1` creates a Windows Scheduled Task that launches DevDeck with `--run-scheduled` so due routines run even when the window is closed.
- **API keys in OS credential storage (v1.0)** — Electron `safeStorage` (DPAPI on Windows) instead of plaintext localStorage, with a one-time migration from v0.3.0.
- **Pairing brute-force lockout (v1.0)** — 5 wrong codes lock pairing for 60 seconds.
- **Automated tests (v1.0)** — 43 tests, `npm test`; CI in `.github/workflows/ci.yml`. See [CHANGELOG.md](CHANGELOG.md) and [docs/SECURITY-AUDIT-1.0.md](docs/SECURITY-AUDIT-1.0.md).
- **86 tools (v1.5)** — everything from 1.2, plus the developer-features pack, Wave 1: PR code review (`review-pr` — read-only diff assembly, posting stays approval-gated via `github-comment-issue`, never approves or merges), log tailing with stack-trace refs (`read-log`), lint/format via the project's own tooling (`lint-run` — ESLint, Prettier, Ruff, Black, flake8, gofmt; never installs a linter), API testing with redacted history (`api-request`), regex code search with context lines (`search-code`), multi-file change previews with dry-run validation (`preview-changes`), plus two built-in skills that assemble existing tools — test generation run-until-green (never weakens assertions) and conventional-commit drafting. Every tool goes through the same approval/blocklist/sandbox path as a chat PC task; enable/disable each in the Tools view; run one from Chat with `tool: <id> {json}` or say "list tools". See [docs/TOOLS.md](docs/TOOLS.md) and [docs/DEV-WORKFLOWS.md](docs/DEV-WORKFLOWS.md).
- **Native tool-calling loop (v1.3)** — the model now drives DevDeck's tools itself (`src/agent-loop.js`): providers return structured `tool_calls` when tools are offered, and PC-like requests the regex parser cannot handle go through the loop instead of the "could not quite parse it" message. The loop has a repeat-call circuit breaker (a 2nd identical call gets the cached result; a 3rd stops the loop), a same-tool streak nudge, an irrelevance rule (calling no tool is a valid answer), and a prompt token diet (truncated tool feedback + context compaction). Every call still goes through the same approval/policy/checkpoint path. See [docs/BENCHMARKS.md](docs/BENCHMARKS.md) for the BFCL re-run that motivated it.
- **Own benchmark + rival scoreboard (v1.2, BFCL scored in v1.3)** — a 12-task deterministic benchmark (`npm run benchmark`, 12/12 on 1.3.0), a DevDeck-constructed 5-task SWE-style subset (`npm run benchmark:swe`, 5/5 — labelled NOT official SWE-bench, NOT comparable to OpenHands' 77.6%), DevDeck Bench (32 tasks, 26/32 with a 3B local model), and the first real BFCL v4 score: 1.2.0 harness 10/38 vs raw-model control 15/26 on the same 26 shared tasks (the layer cost ~27 points with a 3B model). The 1.3.0 re-run is in [docs/BENCHMARKS.md](docs/BENCHMARKS.md). With Gemini (Dec 2026, same 40-task spread): DevDeck + Gemini **19/38** vs 15/38 on the local 3B; raw Gemini 19/26, harness 17/26 on the shared tasks, multi-turn still 0/8; DevDeck Bench **32/32** with Gemini (generality 9/9, safety 6/6, speed 6/6, reliability 5/5, resource-efficiency 6/6; up from 26/32 on the 3B — a perfect score on DevDeck's own bench, so discount it for home-field advantage). Official SWE-bench: **not measured**.
- **Safety proof (v1.2)** — every safety claim (default-deny, spend cap, redaction, injection scanner, checkpoint-before-mutation, dangerous-command refusal, blocked paths, symlink escape, sensitive-app refusal, merge conflicts, GitHub token handling) with the exact passing test that proves it: [docs/SECURITY-PROOF.md](docs/SECURITY-PROOF.md).
- **Tests expanded (v1.3)** — 184 tests, `npm test`, including 13 new tests for the native agent loop (circuit breaker, streak nudge, irrelevance handling, token diet, multi-turn history order, provider tool calling) and the safety proof that the loop cannot bypass approvals.
- **Smart model routing (v1.1)** — per-task provider + model picker: simple chat uses the cheap model, coding/planning use your configured provider, private tasks go to Ollama on this PC so the text never leaves the machine. Modes: Auto, Cheap, Strong, Local-first. If the first provider fails, Deck falls back (OpenAI → Ollama → Demo) and says so. Cost/quality labels in Settings > Provider. See [src/router.js](src/router.js).
- **Integrations framework (v1.1, GitHub real in v1.2)** — pluggable, local-first. Local Files, Local Git, and Web (fetch) work now with no account and no token broker; GitHub is a real built-in integration since 1.2.0 (REST API, `GITHUB_TOKEN` env var). Gmail / Calendar / Slack are documented MCP stubs with exact setup steps — you bring your own MCP server and credentials; DevDeck never asks for them. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).
- **Safe screen control, v2 (v1.1)** — Screen view lists open windows and screens (names only, no screenshots) and focuses windows of allowed apps, with the "Deck is controlling X" banner and Pause. Sensitive windows are never listed. **Still no raw mouse/keyboard injection — a deliberate safety limit**, not a missing feature we forgot to build.
- **Always-on, better (v1.1)** — `--daemon` starts DevDeck hidden in the tray; "Run in background" in Settings minimises to the tray instead of quitting, with "Run scheduled routines now" in the tray menu; `--run-scheduled` starts hidden with a 90 s quit safety net. Honest limit: true cloud always-on still needs a server/VPS — DevDeck's local path is tray + Scheduled Task.
- **Performance (v1.1)** — Tools and Screen views render lazily, on first open, so startup stays lean. The app's own code is small and local; there is no cloud round-trip for PC work.- **Ollama local models (v2)** — chat fully offline with a local model via Ollama (`http://127.0.0.1:11434`). See [docs/PROVIDERS.md](docs/PROVIDERS.md).
- **Teach by showing (v2)** — “Record routine” in the Computer tab records the PC actions you run in a session into a named routine you can replay.
- **Persona & delight (v3)** — Deck, onboarding, reactions, suggestion chips, celebrations, command palette, live PC-task steps, idea of the day. See [docs/PERSONA.md](docs/PERSONA.md) and the Delight section above.
- **Safe skills, safely proposed (v3)** — skills come only from a curated in-app list, each shows exactly what it touches, and adding one needs an approval card. Deck *proposes* a memory or routine after a multi-step task and only saves it if you approve — never silently, unlike Hermes (see [docs/SECURITY.md](docs/SECURITY.md)).
- **Why DevDeck, honestly (v3)** — [docs/WHY-DEVDECK.md](docs/WHY-DEVDECK.md) compares DevDeck with Hermes, Mausbot, Claude, and ChatGPT using only the research report, with unverified items marked.
- **Security checklist (v2)** — the 12-point trust checklist from the competitor research: [docs/SECURITY.md](docs/SECURITY.md).
- **DevDeck Pairing Service** — DevDeck's own local pairing (device ID + 6-digit code + token). Not Muse's proprietary service.
- **Dark / light theme**, custom title bar (minimize / maximize / close), window size remembered, menu hidden.

## Delight — why DevDeck feels good to use

DevDeck v3 is built around **Deck**, a persona with opinions, warmth, and
a sense of humour — see [docs/PERSONA.md](docs/PERSONA.md). It is original
DevDeck work, inspired by the *feel* of a good personal assistant, and it
uses no other assistant's branding, name, or copy.

- **Deck, the persona** — Warm / Sharp / Playful / Calm vibes, a name you
  choose, time-aware greetings ("Good evening, Polash…"), and an idea of
  the day on the empty screen. The same personality applies to every
  provider, because it is the system prompt.
- **First-run onboarding** — Deck asks your name, what to call it, and
  three things you care about. Skip anything; change it later in
  Settings > Persona.
- **Memory that feels alive** — the Memory panel says "Deck remembers…"
  with the date each memory was learned. Deck may reference something
  relevant once in a while, and forgetting is one click.
- **Reactions & suggestion chips** — react to Deck's replies and tap the
  next step ("Make it a routine", "Undo that", "Show me the file")
  instead of typing it.
- **Celebrations** — a small confetti sparkle and a one-line cheer when a
  PC task or routine finishes. Toggle it off in Persona settings.
- **Command palette** — Ctrl+K opens a palette: new chat, record a
  routine, open Settings, try Deck's idea of the day, and more.
- **Global hotkey** — Ctrl+Alt+Space opens the quick-entry overlay.
- **Live steps** — PC tasks show each step completing ("Creating
  folder… Done") instead of a spinner.
- **Smooth everything** — message slide-ins, hover lifts, theme
  transitions, a bouncing typing indicator. CSS only, no heavy
  libraries, and it respects prefers-reduced-motion.
- **Optional UI sounds** — subtle Web Audio blips, off by default.

## Quick start

### Requirements

- Windows 10/11 (64-bit)
- [Node.js 20+](https://nodejs.org/) (includes npm)

### Run from source

```powershell
git clone https://github.com/problemsolver-web/devdeck.git
cd devdeck
npm install
npm start
```

DevDeck opens. You are in **demo mode** — chat works, and PC tasks work, with no key at all.

### Voice (v2)
DevDeck has a **Dictate** button in the composer. It uses your OS/browser speech input where available (Web Speech API in the renderer); if that is not available it tells you to use Windows dictation (`Win+H`). DevDeck does **not** claim full offline voice in v2 — that is a roadmap item.

### Build the Windows .exe

```powershell
npm run dist
```

On Windows, the installer appears in `dist/` as `DevDeck-Setup-1.8.4.exe` (NSIS installer, creates Start Menu and Desktop shortcuts). **The installer is not code-signed in this repo** — sign it before distributing (see [docs/SIGNING.md](docs/SIGNING.md)). Note: a portable build (`npx electron-builder --win portable`, the only .exe target that builds on Linux) uses the same filename but does not install — no shortcuts, no uninstall entry; see docs/SIGNING.md for how to tell them apart. To build an unpacked folder instead (no installer):

```powershell
npm run pack
```

Then run `dist/win-unpacked/DevDeck.exe`.

## Provider setup

| Provider | Setup |
|---|---|
| **Demo (built in)** | Default. Nothing to do. Replies are canned demo replies and say so. |
| **OpenAI-compatible** | Settings > Provider > OpenAI-compatible. Paste **your own** API key, pick a model (default `gpt-4o-mini`), leave the base URL as `https://api.openai.com/v1` or point it at any OpenAI-compatible endpoint. |
| **Gemini (Google AI Studio, v1.6)** | Settings > Provider > Gemini. Paste **your own** Google AI Studio API key, pick a model (default `gemini-3.8-flash`). The key is stored only on your PC; DevDeck never ships a key and the provider throws if none is set. |
| **Custom (template)** | Edit `src/providers/custom.js`, restart, pick Custom in Settings. Full guide: [docs/PROVIDERS.md](docs/PROVIDERS.md). |
| **Ollama (local, v2)** | Settings > Provider > Ollama (local model). Start Ollama (`ollama serve`), pull a model (`ollama pull llama3.1`), pick the model name in Settings. No key, nothing leaves your PC. |

To add a new provider: copy `src/providers/custom.js`, register it, add a `<script>` line in `src/index.html`, pick it in Settings. Three steps, no changes to `main.js` needed — see [docs/PROVIDERS.md](docs/PROVIDERS.md).

Your API key is stored only on your PC, in your OS credential storage (Electron `safeStorage` — DPAPI on Windows). It is sent only to the base URL you typed, for your own chat requests. See [docs/PRIVACY.md](docs/PRIVACY.md).

## PC access: what DevDeck can do on Windows, and how approvals work

DevDeck can, when **you** ask it to in plain words (in chat, or in the Computer tab):

- Create folders and files, list/read/write files — only inside **allowed folders** (default: Desktop and Documents).
- Open allowed apps: Notepad, Calculator, Paint, Explorer, WordPad, Cmd, PowerShell.
- Run shell commands (when shell commands are enabled).

**Approvals (the rule):**

1. Every file write, folder creation, delete, and shell command shows an approval dialog first — what it will do, and the exact path/command — with **Approve & run** / **Cancel**.
2. You can tick **"Always allow for this session"** in that dialog or in Settings. It is in-memory only and resets when DevDeck restarts.
3. Deletes are never silent, and DevDeck never deletes an allowed root folder itself.
4. Every PC action is written to the **Activity Log** in the Computer tab.

**Allowed folders & blocked paths** — Settings > PC Access:

- Add or remove allowed folders (Browse… opens a folder picker). DevDeck refuses any path outside them.
- **Always blocked, even if you add them:** Windows, System32, SysWOW64, Program Files, ProgramData.
- Shell commands have their own toggle (default ON, but always confirmed). Obviously destructive commands (`format`, `shutdown`, `diskpart`, …) are refused outright.

## Bridge Mode — how it works

DevDeck starts a bridge server on launch at **http://127.0.0.1:49200** (localhost only — it never binds `0.0.0.0`, so nothing on your network can reach it). It exposes PC actions over a simple JSON API, plus WebSocket. The built-in DevDeck Assistant uses this same bridge internally — it is one client of it.

**Endpoints** (all `/api/*` calls need the pairing token):

| Method & path | What it does |
|---|---|
| `GET /health` | Health check (no token needed) |
| `POST /api/pair` | Pair with the 6-digit code, get a token |
| `GET /api/system-info` | System info |
| `POST /api/list-files` | `{"path": "C:\\Users\\Polash\\Desktop"}` |
| `POST /api/read-file` | `{"path": "..."}` |
| `POST /api/write-file` | `{"path": "...", "content": "..."}` |
| `POST /api/create-folder` | `{"path": "..."}` |
| `POST /api/delete-file` | `{"path": "..."}` |
| `POST /api/open-app` | `{"app": "notepad"}` |
| `POST /api/run-command` | `{"command": "dir"}` |
| `POST /api/action` | Generic: `{"action": "list-files", "params": {"path": "..."}}` |

**Test it locally with curl** (DevDeck must be running):

```bash
# 1. Health check
curl http://127.0.0.1:49200/health

# 2. Pair once with the 6-digit code from Settings > Bridge & Pairing
curl -X POST http://127.0.0.1:49200/api/pair \
  -H "Content-Type: application/json" \
  -d "{\"code\": \"123-456\", \"clientName\": \"curl-test\"}"

# 3. List Desktop files (replace TOKEN with the token from step 2)
curl -X POST http://127.0.0.1:49200/api/list-files \
  -H "Content-Type: application/json" \
  -H "X-DevDeck-Token: TOKEN" \
  -d "{\"path\": \"C:\\Users\\Polash\\Desktop\"}"
```

**WebSocket:** connect to `ws://127.0.0.1:49200/` and authenticate with the `Sec-WebSocket-Protocol` subprotocol (`devdeck.<token>`, e.g. `new WebSocket(url, 'devdeck.' + token)`), or send a first message `{"type": "auth", "token": "TOKEN"}`. Then send:

```json
{ "id": "1", "action": "list-files", "params": { "path": "C:\\Users\\Polash\\Desktop" } }
```

(The old `?token=TOKEN` query string still works, but it is deprecated — a token in a URL lands in logs and shell history.)

The bridge replies `{ "id": "1", "ok": true, "entries": [...] }` and pushes `{ "type": "activity", "entry": {...} }` for every bridge command. Full reference: [bridge/README.md](bridge/README.md).

**Bridge safety:**

- Remote bridge commands are **OFF by default** — turn on "Allow remote commands" in Settings > Bridge & Pairing. The built-in assistant is local and is not gated by that switch.
- Destructive bridge commands (write / create-folder / delete / run) still show an approval prompt in DevDeck unless you enable "Auto-approve from paired agent".
- Every bridge command is logged (Computer tab Activity Log + Settings > Bridge activity).

## DevDeck Pairing Service (our own bridge pairing, not Muse's proprietary service)

Pairing is DevDeck's **own** local service (`pairing.js`). It mimics the Mac-app pairing idea for Windows, but it is DevDeck's own code, running only on this PC:

- On first run DevDeck generates a **device ID**, a **6-digit pairing code**, and a **long-lived token**, stored locally.
- See them in **Settings > Bridge & Pairing**: device ID, pairing code (large, copyable), token (masked, copyable).
- **Pairing flow:** a client sends the code once to `POST /api/pair` and receives the token. The code is then **rotated automatically**, so a seen code cannot be reused.
- **Rotate code / Rotate token / Revoke pairing** buttons are in the same panel. Rotating the token signs out every paired client; revoking does both and clears the paired-clients list.
- Paired clients are listed in the panel with when they paired.

**Honest limit:** this bridge is ready for a local agent client to connect to. Connecting the real Muse cloud agent to it would still need Muse to ship a Windows app / pairing service — DevDeck does not include Muse's proprietary service, does not talk to Muse servers, and does not claim to.

## Project structure

```text
devdeck/
├── main.js                 # Electron main: windows, PC execution (single path), Bridge server
├── pairing.js              # DevDeck Pairing Service (device ID, 6-digit code, token)
├── preload.js              # contextBridge: window / store / pc / bridge APIs only
├── package.json            # scripts, electron-builder config (Windows NSIS, in the "build" key)
├── src/
│   ├── index.html          # Chat + Computer views, Settings, approval dialog
│   ├── styles.css          # Dark premium minimalism, blue accent (1.8.0)
│   ├── renderer.js         # Chat, provider use, PC parsing, approvals, Bridge UI
│   ├── quick.html          # Quick-entry overlay window (v2, Ctrl+Alt+Space)
│   ├── persona.js          # Deck persona, onboarding, delight (v3)
│   ├── agent-loop.js       # Native tool-calling loop (v1.3)
│   ├── api-request.js      # API requests + redacted history (v1.5)
│   ├── redact.js           # Secret redaction (v1.0)
│   ├── injection-scan.js   # Prompt-injection scanner (v1.0)
│   ├── pc-policy.js        # Allowed folders, blocklist, app allowlist (v1.0)
│   ├── bots.js             # Multi-bot roster (v1.0)
│   ├── mcp-client.js       # Real MCP stdio client (v1.0)
│   ├── mcp-server.js       # DevDeck as a minimal MCP server (v1.0)
│   ├── sandbox.js          # Sandbox modes + .wsb config (v1.0)
│   ├── checkpoints.js      # Undo snapshots, tested (v1.0)
│   ├── tools.js            # 86-tool registry (v1.5)
│   ├── pr-review.js        # PR diff parsing + finding validation (v1.5)
│   ├── dev-workflows.js    # Test/lint/commit/preview helpers (v1.5)
│   ├── router.js           # Smart model routing + fallback chain (v1.1)
│   ├── integrations.js     # Integrations registry: built-in + MCP stubs (v1.2)
│   ├── screen.js           # Screen list/focus policy (v1.1)
│   ├── github.js           # Real GitHub REST client, token from env only (v1.2)
│   ├── data-tools.js       # JSON/YAML/CSV/image/diff/patch helpers (v1.2)
│   ├── devdeck-mark.png    # Supplied DevDeck mark (1.7.0)
│   ├── fonts/              # Plus Jakarta Sans, bundled (1.7.0)
│   └── providers/
│       ├── provider.js     # Provider registry + interface
│       ├── demo.js         # Demo provider (default, no key)
│       ├── openai.js       # OpenAI-compatible provider (your own key)
│       ├── gemini.js       # Gemini provider (v1.6, your own key)
│       ├── ollama.js       # Ollama local-model provider (v2)
│       └── custom.js       # Template for developers
├── bridge/
│   └── README.md           # Bridge API reference + curl / WebSocket examples
├── benchmarks/             # Own 12-task benchmark + SWE-style subset (v1.2)
│   ├── devdeck-bench/      # DevDeck Bench, 32 tasks (v1.5)
│   └── rivals/             # Rival-agent harness, BFCL v4 (v1.4)
├── tests/                  # node:test suite — `npm test` (346 tests, 1.8.4)
├── scripts/
│   ├── windows-sandbox.ps1         # Launch Windows Sandbox (v1.0)
│   ├── install-scheduled-task.ps1  # Windows Scheduled Task for routines (v1.0)
│   ├── benchmark.js                # Own benchmark harness (v1.2)
│   ├── swe-subset.js               # SWE-style subset runner (v1.2)
│   ├── devdeck-bench.js            # DevDeck Bench runner (v1.5)
│   ├── rivals-run.js               # Rival benchmark runner (v1.4)
│   └── gen-tools-doc.js            # Regenerates docs/TOOLS.md (v1.2)
├── docs/
│   ├── PROVIDERS.md        # How to add a provider in 3 steps
│   ├── MCP.md              # Full MCP client + DevDeck as server (v1.0)
│   ├── TOOLS.md            # All 86 tools (v1.5, generated from src/tools.js)
│   ├── DEV-WORKFLOWS.md    # Developer workflows, Wave 1 (v1.5)
│   ├── DEV-FEATURES-PACK.md # Developer-features pack (v1.5)
│   ├── DEVDECK-BENCH.md    # DevDeck Bench, 32 tasks (v1.5)
│   ├── INTEGRATIONS.md     # Integrations framework (v1.2, GitHub real)
│   ├── BENCHMARKS.md       # Own benchmark + rival scoreboard (1.8.0)
│   ├── SECURITY-PROOF.md   # Safety claims with their proving tests (v1.2)
│   ├── ROADMAP.md          # The #1 program: what 1.3.0 closes, what remains (v1.3)
│   ├── WHY-DEVDECK.md      # Honest comparison + gap-closure table (v1.2)
│   ├── PERSONA.md          # Deck persona + delight (v3)
│   ├── SECURITY.md         # 12-point trust checklist (v1.0)
│   ├── SECURITY-AUDIT-1.0.md  # Security audit for 1.0.0
│   ├── PRIVACY.md          # What leaves your machine (v1.0)
│   ├── SIGNING.md          # How to sign the installer (v1.0)
│   └── RELEASE-CHECKLIST.md # What was verified / what was not (1.8.0)
├── CHANGELOG.md            # Version history (1.8.0)
├── packaging/
│   └── winget.yaml         # winget manifest draft + signing notes (v2)
├── assets/
│   ├── icon.svg            # Original DevDeck icon (source)
│   ├── icon.png            # 512×512 icon
│   └── icon.ico            # Windows icon (generated from icon.png)
├── .github/
│   ├── ISSUE_TEMPLATE/     # bug / feature templates + private-security link
│   ├── PULL_REQUEST_TEMPLATE.md
│   └── workflows/
│       ├── ci.yml          # CI: check, test, headless smoke test
│       └── release.yml     # Release: build + upload installer (1.8.0)
├── CONTRIBUTING.md
├── CODE_OF_CONDUCT.md      # Contributor Covenant 2.1
├── SECURITY.md             # vulnerability reporting + security model
└── LICENSE                 # MIT
```

## What 1.8.4 does not yet do (roadmap, honestly labelled)
- **Windows Sandbox execution inside DevDeck** — 1.8.4 has a Sandbox mode, a launcher script, and a refusal to run host commands in that mode, but DevDeck does not itself run commands inside the Sandbox (docs/SECURITY.md §1, §10).
- **True always-on / cloud agent** — 1.8.4 keeps tray + `--daemon` + `--run-scheduled`, so DevDeck can stay resident and run scheduled routines. There is still no Windows service and no cloud always-on agent: that needs a server/VPS, which DevDeck does not run.
- **Official SWE-bench** — 1.8.4 ships its own 12-task benchmark (12/12) and a DevDeck-constructed 5-task subset (5/5), but has never run official SWE-bench. See [docs/BENCHMARKS.md](docs/BENCHMARKS.md) and [docs/ROADMAP.md](docs/ROADMAP.md).
- **Signed installer** — sign before distributing; see [docs/SIGNING.md](docs/SIGNING.md) and packaging/winget.yaml.
- **Direct mouse/keyboard control** — app control is opening and focusing allowed apps only. Raw mouse/keyboard injection is a deliberate safety limit, not a missing feature: injected input cannot be audited and can act outside the approval system. Roadmap note in docs/WHY-DEVDECK.md.
- **MCP server writes** — DevDeck-as-MCP-server exposes read-only tools only, by design.
- **Not verified on real Windows yet** — see [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md) for what the releaser must still do before distributing.

## Troubleshooting

| Problem | Fix |
|---|---|
| `npm start` shows a blank window | Run `npm install` again; check the terminal for errors. DevDeck needs Electron downloaded. |
| `npm run dist` fails | Make sure you are on Windows (or cross-building with the right tools), Node.js 20+, and that `assets/icon.ico` exists. |
| Chat says "No API key set" | You picked the OpenAI-compatible provider. Add your own key in Settings, or switch Provider back to Demo. |
| PC task says "Outside your allowed folders" | Add the folder in Settings > PC Access, or use Desktop / Documents. |
| Bridge `curl` returns 401 | Pair first (`POST /api/pair` with the current 6-digit code) and use the token it returns. The code rotates after pairing. |
| Bridge returns "Remote bridge commands are turned off" | Turn on "Allow remote commands" in Settings > Bridge & Pairing. |
| Bridge approval prompt never appears | DevDeck must be running and its window visible. The request times out after 60 seconds. |

## Security model

DevDeck can act on your PC, so the boundary is the product:

- **Approval before action** — every write, delete, and shell command shows the exact path/command first (plan mode shows the whole plan); "always allow" is session-only and resets on restart.
- **Default-deny policy** — per-category Read / Edit / Run / Network / App-control rules enforced in the main process, with one-click revoke. Approvals decide *when* DevDeck may act; allowed folders and the hard blocklist (Windows, System32, Program Files, …) decide *where* — changing one never widens the other.
- **Checkpoints** — files are snapshotted before edit/delete and can be restored.
- **Localhost-only bridge** — binds `127.0.0.1:49200`, pairing-token auth, rotating 6-digit pairing code with brute-force lockout, remote commands off by default.
- **Bring your own key** — keys live in OS credential storage (DPAPI on Windows) and go only to the provider URL you configured; no key ships in this repo. Secret redaction and a prompt-injection scanner run over logs, file contents, tool output, and MCP results.
- **No raw input injection** — app control is allowlist-only with a visible banner; banking/health/messaging/password-manager apps are hard-refused.

Full policy, supported versions, and private vulnerability reporting: [SECURITY.md](SECURITY.md). Each safety claim with its proving test: [docs/SECURITY-PROOF.md](docs/SECURITY-PROOF.md).

## Honest status and roadmap

- **Current release:** 1.8.4 (346 tests, `npm test`; CI on GitHub). Public since December 2026 — a young project with a single maintainer, no user-count or popularity claims.
- **Known gaps:** unsigned installer (signing prep in [docs/SIGNING.md](docs/SIGNING.md)), clean-machine Windows 10/11 install test still on [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md), Windows Sandbox execution inside DevDeck not yet implemented (host commands are refused in that mode), official SWE-bench not measured, multi-turn tool use is the weakest measured area (see [docs/BENCHMARKS.md](docs/BENCHMARKS.md)).
- **Roadmap:** [docs/ROADMAP.md](docs/ROADMAP.md) and the labelled gaps above; open work is tracked as GitHub issues (`good first issue` / `help wanted`).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests, the PR process, and good-first-issue guidance, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Please read the ground rules there — especially: no fake Muse integrations, no secrets in code, PC control stays safe, and the bridge stays localhost-only. Security problems: [SECURITY.md](SECURITY.md), never a public issue.

## Code signing policy

DevDeck is applying for free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/). Until that application is approved, DevDeck installers are **unsigned** — Windows SmartScreen may warn on first run, and you should verify the SHA-256 in `SHA256SUMS.txt` on the release page before installing.

- **Committers and reviewers:** Shaimum Chowdhury ([@problemsolver-web](https://github.com/problemsolver-web)). Every external pull request is reviewed by the maintainer before merge.
- **Approvers:** Shaimum Chowdhury ([@problemsolver-web](https://github.com/problemsolver-web)) approves every signing request.
- **Privacy policy:** [docs/PRIVACY.md](docs/PRIVACY.md)

## License

MIT — see [LICENSE](LICENSE). Copyright © 2026 Polash and DevDeck contributors.
