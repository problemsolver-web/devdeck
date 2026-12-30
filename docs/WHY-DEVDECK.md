# Why DevDeck — an honest comparison

Source: the competitor research in
`~/workspace/research_notes/devdeck-competitor-research-20261128-1149/report.md`
(researched 28 November 2026). Prices there are a November 2026 snapshot
from public web sources — recheck the vendor pricing page before quoting
any price. Where the report says a claim was **unverified / index-only**,
this file says so too. Do not quote a competitor's price or feature from
here without rechecking.

## The table

| | DevDeck 1.2.0 | Hermes Agent | Mausbot | Claude desktop | ChatGPT desktop |
|---|---|---|---|---|---|
| Windows-first | Yes — native Windows paths, PowerShell/cmd, no Git Bash, no WSL needed | No — Windows runs via Git Bash, needs antivirus exclusions for `uv.exe` (report §5) | Windows supported, but installer unsigned (report §3) | Windows supported; Cowork folder/VM friction on Windows (report §2) | Windows supported, but the worst bugs and 1.5 GB bloat hit Windows hardest (report §1) |
| Open source | Yes — MIT | Yes — MIT | Yes — Apache-2.0 | No — closed | No — closed |
| Free (app) | Yes — free, BYO provider key or demo/Ollama $0 | Yes — free, you pay only for models/tools | Yes — free app; optional Cloud from $19/mo per vendor guide (price conflict in report: secondary pages say $15/$49/$99 — **unverified**) | App free; Pro $17/mo annual / $20 monthly, Max $100, Ultra $200 (report §2, index) | App free; plans Free–$500/mo (report §1, index) |
| Multi-model / BYO provider | Yes — Demo, OpenAI-compatible, Ollama, custom template, plus smart routing (Auto/Cheap/Strong/Local-first) with OpenAI → Ollama → Demo fallback | Yes — OpenRouter, Anthropic, OpenAI, DeepSeek, Bedrock, Vertex, Ollama, etc. (report §5) | Via CLIs you already pay for (Claude, Codex, Grok, …) | Claude models only | OpenAI models only |
| PC control | Yes — 80 tools (files, git read+write, system, apps, web fetch, memory, routines, MCP, GitHub, checkpoints), via Bridge, with approval | Yes — 40+ tools, host/Docker/SSH sandboxes | Yes — host / local VM / cloud desktop | Yes — computer use, paid-only, beta (report §2) | Yes — computer use with per-app approval (report §1) |
| Safety defaults | Default-deny approvals, Plan mode, hard blocklist, checkpoints, audit log, curated skills only, no silent memory/skill writes, secret redaction, prompt-injection scanner, pairing brute-force lockout, no raw mouse/keyboard injection by design (v1.1) | **Weakest here:** its own SECURITY.md says "the only security boundary against an adversarial LLM is the operating system"; skills/memory written without approval by default; 45 CVEs found in NVD searches (report §5) | New bots start Full-access by default; analytics to PostHog on by default (report §3) | No sandbox for computer use; warns against banking/health apps (report §2) | Sandbox + approvals as separate controls (verified live in report) |
| Persona / delight | Deck persona, greetings, reactions, suggestion chips, celebrations, command palette, hotkey overlay, idea of the day | Terminal-first with a desktop skin; no persona system in the report | Chat-roster UX, praised for it | Quick Entry hotkey; no persona system in the report | Voice, memory, Projects; July 2026 redesign called "kind of a mess" (report §1) |
| Install | `npm install`, `npm start`, `npm run dist` → installer-ready NSIS (sign before distributing — see packaging/winget.yaml) | PowerShell installer, `curl \| bash` one-liner (report §5) | Electron installer, unsigned on Windows (report §3) | Download from vendor | Download from vendor; ~1.5 GB reported (report §1) |
| Telemetry | None in the app — off by default because there is no telemetry code | Not stated as off in the report | PostHog analytics on by default (report §3) | Privacy audit findings contested, not independently confirmed (report §2) | Not covered in the report |
| Always-on | Tray + `--daemon` + Scheduled Task (`--run-scheduled`); no cloud agent | Messaging gateway, always-on (report §5) | Cloud desktop option | Cloud computer (Cowork, paid) | Cloud computer (Atlas-era, discontinued 9 Aug 2026) |

## Gap-closure table — what 1.1.0 and 1.2.0 changed

The research ranked 15 priority features. 1.1.0 closes the ones an
agent system can control; 1.2.0 closes the next layer (git write,
a real GitHub integration, 80 tools, a reproducible benchmark).
"Leads" means DevDeck is ahead on the evidence in the research
report; "trails" is honest, not a roadmap promise.

| Gap (from the research) | 1.0.0 | 1.1.0 | 1.2.0 | Verdict |
|---|---|---|---|---|
| Tool count (Hermes: 40+) | 8 PC actions | 42 tools, 9 categories | 80 tools, 9 categories | **Leads** — 80 vs 40+ (count only; see "What DevDeck does not claim") |
| Default-deny approvals | Yes | Yes, extended to new tools | Yes, extended to git-write + GitHub tools | **Leads** |
| Plan / dry-run mode | Yes | Yes | Yes | **Leads** |
| Cost meter + spend cap | Yes | Yes, + per-provider labels + routing | Yes | **Leads** |
| Plain-text local memory | Yes | Yes, + memory search/add tools | Yes | **Leads** |
| Global hotkey | Yes | Yes | Yes | **Leads** |
| Inspectable skills/routines | Yes | Yes, + Tools view | Yes, + timers | **Leads** |
| Teach-by-showing | Yes | Yes | Yes | **Leads** |
| Multi-bot roster | Yes | Yes | Yes | **Tied** — Mausbot/ChatGPT have rosters too |
| MCP + ACP | MCP client/server | MCP client/server + integrations framework | MCP client/server + GitHub built-in | **Leads** on MCP; ACP not implemented |
| Checkpoints / undo | Yes | Yes, + checkpoint tools | Yes, + checkpoint-before-commit/merge/patch | **Leads** |
| Scheduled background tasks | Local scheduler + Scheduled Task | + tray, `--daemon`, `--run-scheduled` safety net | Yes | **Leads** locally; **trails** on cloud always-on |
| Safe screen/app control | Open/focus allowed apps | + window/screen list, focus policy, banner | Yes | **Leads** on safety; **trails** on raw mouse/keyboard control (deliberate — see below) |
| Lean signed Windows distribution | Unsigned, lean | Unsigned, lean | Unsigned, lean | **Tied** — installer still unsigned |
| Voice + local-model path | Ollama provider | + local-first routing, private tasks stay local | Yes | **Leads** on the local-model path |
| Git write (was read-only) | Read-only | Read-only | add/commit/branch/checkout/merge, checkpoint first, conflicts never auto-resolved | **Leads** on git-write safety; **trails** on proven git workflow (Aider/Cline ship it to real users) |
| Real integrations (was stubs only) | Stubs | Stubs | **GitHub is real** (REST API, `GITHUB_TOKEN` env); Gmail/Calendar/Slack still MCP stubs | **Trails** — one real integration vs MausBot/OpenClaw's many |
| Own benchmark + scoreboard | None | None | 12-task benchmark (11/12 → 12/12) + rival scoreboard; official SWE-bench **not measured** | **Trails** — OpenHands publishes 77.6% SWE-bench Verified; DevDeck has no equivalent |

## Where DevDeck still trails — honestly

- **No frontier model of its own.** DevDeck is a shell + agent, not a
  model lab. It can only be as smart as the provider the user plugs
  in. No agent system can close this gap; it would take a model lab.
- **No cloud computer fleet.** ChatGPT/Claude run computers in the
  cloud; DevDeck runs on the user's own PC (tray + Scheduled Task).
  That is a design choice as much as a limit — the PC stays the
  user's — but it means no "always-on in the cloud" agent.
- **No raw mouse/keyboard injection.** Computer-use agents move the
  mouse and type. DevDeck refuses to, deliberately: injected input
  cannot be audited and can act outside the approval system. If a
  future version ever adds it, it would need a separate, explicit
  opt-in with its own approval surface — it is not on the 1.2.0
  roadmap.
- **100k+ user scale.** Hermes (~263k stars), OpenClaw (~392k),
  OpenCode (~229k), OpenHands (~94k), Cline (~72k), goose (~57k),
  and MausBot (~27k) — all late Nov 2026, from the Nov 2026
  research report — have far more users, which means more bug
  reports, more integrations, and more community skills. DevDeck
  is a young open-source project, public since December 2026.
- **Real Windows testing.** 1.2.0 was verified on a Linux VM
  (`node --check`, 110 tests, 12/12 own benchmark, headless
  Electron screenshot of the onboarding screen). The
  release workflow has since built the installer on a Windows
  runner, but it has not been tested on a clean Windows machine,
  and it is unsigned.
  See `docs/RELEASE-CHECKLIST.md`.
- **Published benchmarks.** OpenHands publishes 77.6% SWE-bench
  Verified. DevDeck has never run official SWE-bench; its own
  12-task benchmark (12/12) and its DevDeck-constructed 5-task
  subset (5/5) are not comparable to it. See
  `docs/BENCHMARKS.md`.

## What DevDeck does not claim

- **It does not beat Hermes on raw tool count — it now leads on it.**
  1.0.0 had 8 PC actions; 1.2.0 ships 80 tools. A tool count is
  not a capability benchmark, and Hermes still leads on
  Docker/SSH sandboxes and its messaging gateway, which DevDeck
  does not have.
- **It does not include Muse AI, ChatGPT, Claude, or Grok.** The
  intelligence is pluggable; developers use their own provider.
- **It is not "better than all AI agents in all aspects."** The table
  above is the honest version: DevDeck leads in its niche
  (Windows-first, open-source, free, multi-model, safety-by-default,
  transparency, lean Windows-native, tool count, delight) and trails
  on its own frontier model, cloud always-on, raw computer use, and
  scale. Anyone claiming "better in all aspects" is not quoting this
  file.
- **It is not yet a Windows Sandbox executor.** Those are roadmap
  items, honestly labelled in the README and docs/SECURITY.md.
  (1.2.0 *does* ship a full MCP protocol client and
  DevDeck-as-MCP-server — see docs/MCP.md — plus a Sandbox mode, a
  Sandbox launcher, a Scheduled Task script for routines, a real
  GitHub integration, and git-write tools.)
- Prices and star counts change. The research is dated 28 November
  2026; treat every number above as a snapshot, not a live quote.
  Star counts in this file are from the Nov 2026 research report:
  OpenClaw ~392k, Hermes ~263k, OpenCode ~229k, OpenHands ~94k,
  Cline ~72k, goose ~57k, MausBot ~27k (late Nov 2026).
