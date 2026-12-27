# DevDeck changelog

All notable changes. Dates are release dates on the maintainer's
machine (Asia/Dhaka, 2026-11-28 for v1.0.0 work).


## [Unreleased]

- Security hardening (audit fixes, `tests/security-hardening.test.js`):
  IPC sender-frame validation on every handler (main window, main
  frame, exact app URL; quick overlay limited to its two channels),
  navigation/window-open/webview lock, web permissions denied by
  default; native OS confirmation for always-allow grants, PC/bridge
  access widening, MCP server register/execute, and first use of a
  new provider origin; API key, pairing code, and master token no
  longer enter the renderer (main-process provider proxy, native
  reveal/copy, status-only IPC, MCP secret args masked); CSP
  `connect-src 'none'`. Bridge: Host/Origin validation, pairing
  code 10-minute expiry + exponential lockout backoff, per-client
  tokens (hash-stored, individually revocable, `POST /api/revoke`),
  master token `safeStorage`-encrypted at rest, minimal `/health`,
  sensitive bridge reads prompt. CI: blocking runtime audit,
  gitleaks full-history scan, SHA-pinned actions, least-privilege
  permissions. Release: signing step fixed (job-level env + base64
  cert decode + verify), `SHA256SUMS.txt` after signing. Electron
  fuses (runAsNode/NODE_OPTIONS/inspect off) via afterPack. PR gate:
  CODEOWNERS for security-sensitive paths + security checklist in
  the PR template.

- Open-source readiness: root `SECURITY.md` (private vulnerability
  reporting enabled on GitHub, supported versions, security model),
  `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), bug/feature issue
  templates with a private-security contact link, expanded
  `CONTRIBUTING.md` (setup, tests, good-first-issue funnel), and
  README status/security-model updates.
- Windows fix from the first release-workflow run (343/346 tests on
  Windows): `extractFileRefs` now parses Windows stack-trace paths
  (drive-letter colon, `~` in 8.3 short names like `RUNNER~1`)
  instead of matching from mid-path; the lint-run e2e test fixture
  is portable to Windows. Also removed `"sign": null` from the
  electron-builder config, which builder 26.18's schema rejects —
  the Windows installer build had never actually run before.
  Release workflow now passes `--publish never` (implicit tag
  publishing failed without GH_TOKEN after the installer built).
## [1.8.4] — 2026-12-21

Speed release: in function-calling mode the system prompt no longer
duplicates the tool list ("- id: description" for all 86 tools,
~7.5k chars / ~1.9k tokens per call, 23% of the measured ~8.3k-token
per-call payload) because the schemas are already sent natively.
JSON mode keeps the list. Explicit-args and irrelevance wording
unchanged. Regression tests in `tests/v1.8.4.test.js`.

## [1.8.3] — 2026-12-21

Bug-hunt release: systematic audit of providers, bridge/pairing,
routines, tools, settings persistence, approvals and error paths
(everything except the agent loop / PC-task parser fixed in
1.8.1/1.8.2). Each fix landed with a failing-first regression test
(`tests/v1.8.3.test.js`, 50 tests). Verified with `npm test`
(336 tests, all passing) and `npm run check`. No benchmark scoring
change, no README benchmark-number change, zero Gemini API calls.

- **Security boundaries:** a paired bridge client could spoof the
  `x-devdeck-client: assistant` header and bypass "Allow remote
  commands" — the assistant now uses IPC only and every HTTP caller
  is a bridge client. Generic `store:get`/`store:delete` no longer
  expose or delete the pairing token, secure key or scheduler
  state. MCP list/call/test only run servers configured in
  Settings (renderer-supplied commands are ignored) and refuse
  disabled servers. Ollama's localhost guard parses the URL
  hostname, so `localhost.evil.example` / `127.0.0.1@evil.example`
  can no longer send "local" chat off-PC. Denying an approval with
  "always allow" ticked no longer disables future approvals, and
  Settings revoke/toggle now sync main's in-memory flag.
  Token rotation/revocation disconnects authenticated WebSocket
  clients. Prototype-key bypasses (`constructor`, `__proto__`, …)
  closed across the app allowlist, provider registry, sandbox,
  router, persona, integrations and data tools. Refused-command
  and executable-extension lists cover trivial variants
  (`reg.exe delete`, `rmdir/s`, `evil.exe.`, `.psm1`, `.hta`, …).
  Sandbox mode refuses every code-executing action on the host,
  not just `run-command`. Clipboard read now asks first.
- **False success:** non-zero `run-command`/`run-tests` exits are
  failures with output preserved; HTTP error statuses fail
  web-fetch/check; settings, hotkey, secure-key, scheduler, MCP
  and memory saves report write failures instead of toasting
  success; a failed checkpoint snapshot is now warned about;
  zip-create writes to the checked path and refuses to overwrite;
  checkpoint restore goes through the approval path and snapshots
  the current file first.
- **Settings corruption:** store writes are atomic; corrupt store
  shapes (null/array/string, corrupt pairing fields) self-repair;
  invalid approval values fall back to safe defaults instead of
  behaving like Allow; per-category Ask is enforced for every
  category; explicit empty allowed-folders/apps are respected;
  the approvals UI loads from main (source of truth); temperature
  0 is preserved; corrupt chats/routines/MCP/log entries are
  filtered on load and localStorage quota failures warn once
  instead of wedging the composer.
- **Races/crashes:** MCP client waits for initialize, survives
  EPIPE and UTF-8 chunk splits, caps inbound floods; bridge body
  reader resolves on oversize/error/abort and rejects non-object
  JSON; `@Bot` mentions work outside the spend-cap branch;
  `sendMessage` always resets the composer; expired queued
  approvals are dropped; routines validate schedules, never
  overlap themselves, and `--run-scheduled` runs due routines
  sequentially to completion; agent-loop provider fallback never
  re-runs a task after tools already executed.
- **Data tools/providers:** patch/diff `---`/`+++` content lines,
  new-file hunks, `context: 0`, YAML duplicate keys and
  `__proto__` keys, diff of `constructor` lines, secret redaction
  (JSON/spaced assignments, URL userinfo, cookie headers, circular
  objects), GitHub owner/repo/number validation, API-request
  header scrubbing + cross-origin redirect stripping, malformed
  provider tool calls, Gemini streaming word-split, private/local
  routing no longer inheriting a cloud model name for Ollama.

## [1.8.2] — 2026-12-20

Agent-loop fixes from the multi-turn 0/8 + harness-cost diagnosis
(recorded BFCL result files; no benchmark scoring change). Verified
with `npm test` (286 tests, all passing) and `npm run check`.

- **Step budget:** `maxSteps` now budgets tool-calling rounds; the
  closing text reply is free. Before, a turn needing 4 sequential
  tool calls plus its closing reply needed 5 model calls and died
  at a 4-step cap even when every call was right (5 of 8 Gemini
  multi-turn tasks aborted exactly this way).
- **Transcript:** the final assistant answer is recorded in
  `messages`, so history carried into the next turn includes the
  turn-ending reply instead of ending at the last tool result.
- **Repeat breaker:** only consecutive identical calls are treated
  as repeats. An identical call after other work ran in between
  (ls after cd) now executes fresh and is recorded, instead of
  receiving the stale cached result.
- **Prompt:** the system prompt asks for every argument the request
  specifies or implies, including optional ones with defaults (the
  two BFCL tasks the harness lost vs raw Gemini were both omitted
  optional arguments).

## [1.8.1] — 2026-12-19

Bug-fix release from the first real-Windows test (portable 1.8.0 on
the maintainer's Windows 10 PC). No new tools, no benchmark change.
Verified with `npm test` (281 tests, all passing) and `npm run check`.

- **Parser:** "create a folder on Desktop called DevDeck Notes" (the
  UI's own suggestion chip) created a folder literally named "on
  Desktop called DevDeck Notes". Name/location extraction now handles
  every ordering (called/named, quoted, location-first) for folder,
  file, delete and read clauses. Parsing moved to `src/pc-task.js`
  (pure, unit-tested).
- **Proof of completion:** a multi-step task reported "Done" when a
  step had not run (approval timed out). The report headline now
  matches reality ("Partly done — 1 of 2 steps"), approval timeouts
  say so explicitly and close the dead dialog, routine logs/toasts
  record failures as failures, and main verifies every mutating
  action's effect on disk before reporting ok.
- **Approval dialog:** requests queue instead of overwriting a single
  resolver (a second request could make the first unanswerable), and
  activity/bridge log re-renders defer while the dialog is open so
  the DOM does not churn under the modal.

## [1.8.0] — 2026-12-01

The research-driven visual redesign — built FROM the flashy/immersive-UI
research report (`~/workspace/research_notes/flashy-immersive-ui-design-20261201-1618/report.md`),
after 1.7.0 was rejected for skipping the research step. No new tools
(still 86), no benchmark change — the 1.6.0 numbers still stand (BFCL
15/38 on the 40-task spread, DevDeck Bench 26/32). Verified with
`npm test` (239 tests, all passing), `npm run check`, and the own
benchmark (12/12); the new UI was recorded from the real app running
under Xvfb on Linux (`demo-gif-linux.gif` — a Linux run, not Windows).

- **Base — dark premium minimalism (Linear/Vercel lineage):** near-black
  #050A14 ground, opaque surfaces separated by 1px hairlines (white at
  low alpha, blue for the active surface), no decoration anywhere.
- **Flash — neo-brutalist accents + kinetic typography:** hard-shadow
  primary buttons (3px solid keyline, 5px 5px 0 offset shadow, press =
  translate into the shadow), flat #0650FE hero/idea tile, oversized
  display type, and the "Deck." wordmark plus the agent-status line
  breathing on the bundled variable font (weight 200–800 morphs only —
  no colour tricks). Brutalism is an accent system (buttons, idea tile,
  empty-state hero), not every surface.
- **Structure — bento grids:** the Tools view is a real bento — the tool
  registry is asymmetric tiles on one gap/radius system (the top tool is
  a flat-blue hero tile spanning two columns; the Run-a-tool panel is the
  tall side tile), and the Screen view's window list is tiled the same
  way. Panels keep the 6-column grid (hero span 4, side span 2).
- **Depth, sparingly — glass ONLY for transient overlays:** the command
  palette, modals, toasts and the floating toolbar frost over busy
  in-app content (chat transcript, code, screen preview) with a solid
  1px white inset specular edge, blur(12–24px) saturate(160%). Never
  glass on a flat background, never on the reading surface. New
  Settings option **Glass effects: Off / Subtle (default) / Frosted**,
  and the OS Reduce Transparency setting falls back to solid surfaces.
  Also a palette command to cycle it.
- **Motion tokens 80 / 180 / 260 / 400 / 550 ms**, ease-out entrances,
  ease-in exits, 50–100 ms stagger, transform/opacity only, and
  `prefers-reduced-motion` respected throughout. No infinite ambient
  loops. One 3D moment per view at most: pointer tilt (±10°) on the
  Screen view focus card, with a solid 1px white inset edge instead of
  any gradient glare.
- **Command palette restyled as a glass overlay** (it already existed)
  with four new commands: Open Tools tab, Open Screen tab, Switch
  theme, Cycle glass effects. Fixed a real defect the redesign
  exposed: the palette's own hint said "Esc to close" but Escape never
  closed it — it does now.
- **Still exactly 3 colours** (blue #0650FE, black #050A14, white;
  depth only from black/white alpha), **no gradients of any kind**
  (aurora/gradient-mesh and neumorphism were rejected by the research),
  no semantic status colours (icon + label + position only). Contrast
  checked: white-on-#0650FE 5.86:1 (AA pass), blue-on-#050A14 3.38:1
  (large graphics only, never body text), white-on-#050A14 19.81:1.

## [1.7.0] — 2026-12-01

The "Command Deck" visual redesign — the whole app shell restyled to
the DevDeck brand (blue #0650FE, black #050A14, white; solid colours
only, no gradients). No new tools (still 86), no benchmark change —
the 1.6.0 numbers still stand (BFCL 15/38 on the 40-task spread,
DevDeck Bench 26/32). Verified with `npm test` (239 tests, all
passing), `npm run check`, and the own benchmark (12/12); the new UI
was recorded from the real app running under Xvfb on Linux
(`demo-gif-linux.gif` — a Linux run, not Windows).

- **First-run onboarding is now a full-screen solid-blue takeover:**
  white type, the supplied DevDeck mark in a white chip, and a black
  primary button. The old centred dark card is gone.
- **Empty state is a brand moment:** the supplied mark above a giant
  "Deck." wordmark in Plus Jakarta Sans 800, then the question and the
  suggestion chips. (Also fixed a real layout bug the redesign
  exposed: the empty message list was splitting the column in half and
  clipping the empty state top and bottom — it is hidden while empty.)
- **Plus Jakarta Sans, bundled locally** (`src/fonts/`, one variable
  woff2, no external loads) across the whole app.
- **The supplied DevDeck mark** (`src/devdeck-mark.png`) replaces the
  letter-"D" placeholders in the title bar, sidebar, empty state, and
  onboarding. The old teal/indigo palette and every gradient are gone:
  solid blue primary actions, solid blue user bubbles, sharp 4/8/10px
  radii, segmented view tabs, blue focus rings and toggles.
- **Light theme** rebuilt on the same tokens (white, black alpha,
  blue accents) and checked by screenshot.
- **Confetti** is brand colours only (blue/white).
- **Window background** is now the brand black (#050A14) instead of
  the old slate navy.

## [1.6.0] — 2026-12-01

The Gemini provider. No new tools (still 86), no benchmark change —
the 1.5.0 numbers still stand (BFCL 15/38 on the 40-task spread,
DevDeck Bench 26/32); a Gemini benchmark program on the same spreads
is in progress and its numbers land when it finishes. Verified with
`npm test` (239 tests, all passing — 229 from 1.5.0 + 10 new),
`npm run check`, and the own benchmark (12/12).

- **Gemini provider (`src/providers/gemini.js`).** Google AI Studio
  (Gemini API) via the OpenAI-compatible endpoint
  (`https://generativelanguage.googleapis.com/v1beta/openai/`),
  default model `gemini-3.8-flash`, native tool calling on the v1.3
  contract. Bring-your-own-key: the provider throws if no key is
  set — the key is entered in Settings, stored only on the user's
  own PC in OS credential storage, and never ships in the code.
  Pick it in Settings; see `docs/PROVIDERS.md`.
- **10 new provider tests (`tests/gemini-provider.test.js`).**
  Covers the no-key throw, the default model and endpoint, tool
  calling shape, and key handling. Total: 229 → 239 tests.
- `npm run check` now also syntax-checks `src/providers/gemini.js`
  and `tests/gemini-provider.test.js` (they were missing from the
  list).

## [1.5.0] — 2026-11-30

The developer-features pack, Wave 1 (design: `docs/DEV-FEATURES-PACK.md`
§2/§4, picks 1, 2, 3, 5, 6, 7, 10, 12) — eight daily developer
workflows assembled from the safe execution primitives, adding six
new tools (80 → 86) plus two built-in skills. Verified with
`npm test` (229 tests, all passing — 204 from 1.4.0 + 25 new),
`npm run check`, the own benchmark (12/12) and the SWE-style
subset (5/5).

- **PR code review (`review-pr`, `src/pr-review.js`).** Fetches a
  PR diff and assembles it file-by-file with line numbers for the
  model to review; findings group by severity (blocking /
  should-fix / nit) and only count when they cite a line the PR
  actually added. Read-only; posting uses the existing
  `github-comment-issue` (one approval per post, exact text shown).
  Never approves or merges a PR — no merge tool is added.
- **Test generation + run-until-green (built-in skill).** No new
  tool: detects the project's test style (`node:test`, jest,
  vitest, pytest, custom), writes tests in that style
  (`write-file`, checkpoint + approval), runs `run-tests`, and
  iterates up to 3 attempts. Never weakens assertions to pass —
  `assertionsWeakened` refuses a test patch that deletes
  assertions. Touching source needs a separate explicit "fix the
  code too" instruction and its own approval.
- **Error diagnosis + fix loop (`read-log`, `src/data-tools.js`).**
  Tails a log file (default 100 lines, max 1000, ≤200 KB) and
  extracts file:line references from stack traces; the patch goes
  through `apply-patch` (checkpoint + approval) and is verified by
  `run-tests`, one retry, then it stops and reports. Log content
  is injection-scanned like any file read.
- **Lint / format (`lint-run`, `src/dev-workflows.js`).** Runs the
  project's own linter/formatter — ESLint, Prettier, Ruff, Black,
  flake8, gofmt — detected from its config, 60 s timeout. A
  non-zero exit from found violations is a result, not a failure.
  Format mode checkpoints up to 20 files first. The tool asks for
  approval in both modes (same tool can rewrite files; the card
  shows the exact command) — a deliberate deviation from the
  design doc's "lint needs no approval" line, documented in
  `docs/DEV-WORKFLOWS.md`. DevDeck never installs a linter.
- **Commit-message generation (built-in skill).** Drafts a
  conventional-commit subject (≤100 chars, scope from the touched
  folder) from the diff and recent subjects; the exact message is
  shown and approved before the existing `git-commit` runs.
  Drafting never stages or commits.
- **Multi-file edits with preview (`preview-changes`).** Assembles
  the whole change set as one preview and dry-runs each patch
  against the real file, so a patch whose context does not match
  is marked invalid before anything is shown. Applying uses
  `apply-patch` per file (checkpoint + approval each); one undo
  restores every checkpoint from the batch.
- **API testing with history (`api-request`, `src/api-request.js`).**
  GET/POST/PUT/PATCH/DELETE to an allowlisted domain (same rule as
  `web-fetch`), body ≤100 KB, 30 s timeout, response ≤200 KB. An
  HTTP error status is an API answer, not a failure. History lives
  in `.devdeck/api-history.json` in the first allowed folder
  (newest last, cap 50) with auth headers redacted and
  token-shaped body values scrubbed; read it with `read-file` to
  replay a request.
- **Code search upgrade (`search-code`).** Regex search with
  context lines (±3, max 10) and file-type filters, max 200
  matches, file + line + snippet. Read-only. Lines over 10,000
  chars are skipped and a 10 s wall-clock budget bounds the whole
  search, so a pathological pattern cannot hang the agent.
  Semantic search is explicitly deferred (design doc §3).
- **Circuit-breaker exemption (rule c).** The 1.3.0 repeat-call
  breaker trips on the 3rd identical call — right for pure tools,
  wrong for tools whose results depend on mutable state. `run-tests`
  and the six new tools skip the breaker (`REPEATABLE_TOOLS` in
  `src/agent-loop.js`): every repeat executes fresh and is
  recorded, the step cap is the backstop. Pure tools (calculator,
  …) still trip — tested both ways in `tests/v1.5.test.js`.
- **Bug fix found by the 1.5.0 tests:** `applySimplePatch` gained
  a phantom context line from a patch's trailing newline, so a
  patch whose hunk did not end at end-of-file failed to apply.
  Fixed in `src/data-tools.js` (trailing empty element dropped),
  with a regression test.
- **Benchmarks (same 40-task BFCL spread + raw control, same 3B
  model, same 6/4 caps; DevDeck Bench with `--plan`):** BFCL
  harness **15/38 (39.5%)**, 2 skipped — byte-identical per-task
  to 1.4.0 (zero flips); raw control **15/26 (57.7%)**, 14 skipped,
  also byte-identical to 1.4.0. Head-to-head on the 26 shared
  tasks: harness 13 vs control 15 (unchanged). DevDeck Bench
  **25/32 → 26/32** with `--plan` (generality 2/9 → 3/9). The
  1.5.0 features are developer workflows, not tool-calling
  changes, so no BFCL movement was expected; the score holding
  steady is the honest result. Full numbers in
  `docs/BENCHMARKS.md`.

## [1.4.0] — 2026-11-29

The 1.3.0 follow-up: web_search backend, multi-turn mitigations,
plan-then-execute mode, and a second prompt-token diet — all
measured on the same BFCL 40-task spread and DevDeck Bench with
the same 3B model. The honest headline is a regression, not a
gain: BFCL **18/38 → 15/38** (raw control unchanged at 15/26,
byte-identical), DevDeck Bench **24/32 → 25/32** with `--plan`.
Verified with `npm test` (204 tests, all passing — 184 from
1.3.0 + 20 new), `npm run check`, the own benchmark (12/12)
and the SWE-style subset (5/5).

- **Web_search backend, fixed for real
  (`benchmarks/rivals/lib/web_search.js`).** DuckDuckGo Lite
  now sends browser-like headers (full Firefox UA + Accept +
  Accept-Language) — 6/6 "anomaly" pages became 4/4 real
  result pages in live tests. Both DDG parsers accept either
  quote style and either attribute order (the old parser
  matched zero results on a page WITH results — single-quoted
  attributes). Fallback chain DDG Lite → DDG HTML → Wikipedia
  API, with per-backend retries on "no parseable results".
  Failures stay honest errors, never invented results.
  Web_search still scores 0/2: the failures are now model
  limits (multi-hop join; refusal to search), not a broken
  backend — real DDG results demonstrably reach the model.
- **Irrelevance rule reworded (`src/agent-loop.js`).** The
  old wording's literal phrase "call NO tool" was echoed
  verbatim by the 3B model as its answer (web_search_1). The
  rule now says "simply answer the question directly in plain
  text without calling any tool". Irrelevance still holds 6/6.
- **Plan-then-execute mode (`src/agent-loop.js`, `--plan` in
  the DevDeck Bench runner).** With `planMode` the model
  writes a short plan first (steps + expected deliverable per
  step); after each step the deliverable is verified to exist
  and a failed verification retries the step once with an
  extended budget. Off by default so single-turn BFCL tasks
  are unaffected. DevDeck Bench generality 1/9 → 2/9
  (gen-05, gen-07 flipped to pass). Verification is
  existence-only and its path-matching is brittle (see
  `docs/BENCHMARKS.md`); it did not demonstrably rescue a
  failing task.
- **Schema compression and boilerplate strip, measured and
  reverted to opt-in.** `compressSchemas()` (160-char cap,
  parameter descriptions dropped) cut BFCL prompt tokens
  395,392 → 277,482 (−30%) but cost 5 tasks (13/38); a
  no-compression probe reverted 3 of the flips. The
  boilerplate strip looked like it cost 3 more tasks on a
  live+parallel probe (8/15 vs 5/15) but the full shipped
  run with the strip off was byte-identical per-task to the
  strip-on run (15/38 both) — inside 3B run-to-run noise.
  Both are opt-in flags now (`--compress-schemas`,
  `--strip-boilerplate`); the shipped default is full
  descriptions, as in 1.3.0.
- **Multi-turn mitigations, measured and dropped.** Per-turn
  nudge, turn-end re-prompt, and 6 steps/turn were each run
  over the 8 multi-turn tasks: **0/8 in all four runs**
  (baseline, nudge, re-prompt, steps6). The flags stay in the
  runner for stronger models; none is enabled by default.
  Multi-turn is a confirmed 3B-model limit.
- **Safety unchanged.** Default-deny approvals, spend cap,
  redaction, injection scan all intact; the 15 tests in
  `tests/security-proof.test.js` still pass within the suite.

## [1.3.0] — 2026-11-29

The improvement loop after the BFCL verdict (1.2.0 + qwen2.5:3b:
harness 10/38 vs raw-model control 15/26 — DevDeck's layer cost
~27 points on shared tasks). It ships the native tool-calling
loop and fixes the failure modes the verdict exposed, then
re-measures on the same 40 tasks. Verified with `npm test` (184
tests, all passing — 171 from 1.2.0 + 13 new), `npm run check`,
the own benchmark (12/12) and the SWE-style subset (5/5).

- **Native tool-calling loop (`src/agent-loop.js`).** Providers
  now return structured `tool_calls` when `options.tools` is given
  (OpenAI-compatible and Ollama; plain string without tools, as
  before), and the app runs model → tool → model natively: PC-like
  requests the regex parser cannot handle now go through the loop
  instead of the "could not quite parse it" message. The rivals
  harness (`benchmarks/rivals/lib/agent.js`) is now a thin adapter
  around the same shipped loop. Every tool call still goes through
  the existing execution path (arg validation, approvals, policy,
  checkpoints) — the loop never executes a tool itself.
- **Repeat-call circuit breaker.** A 2nd identical call gets the
  cached result instead of re-executing; a 3rd stops the loop with
  `repeat-call circuit breaker tripped`. Cached repeats are not
  recorded as steps (nothing ran twice).
- **Same-tool streak nudge** at 3 consecutive calls (warning only).
- **Irrelevance handling.** The system prompt now says calling no
  tool is a valid answer, and a call naming a tool outside the
  offered list is never executed.
- **Prompt token diet.** Tool results fed back are truncated
  (4,000 chars) and old tool results compact past 12,000 chars of
  conversation. Full results stay in the step records.
- **Multi-turn history-order fix.** Turn user messages now precede
  the assistant's replies to them in later turns (1.2.0 had them
  backwards).
- **Harness 0.3.0.** BFCL re-run on the same 40-task spread, same
  model, same caps (6/4), plus a fresh raw control — results in
  `docs/BENCHMARKS.md`.

## [1.2.0] — 2026-11-28

The "#1 program" release: it closes the gaps code alone can close
— git write, a real GitHub integration, 80 tools, a reproducible
benchmark with a recorded baseline, a rival scoreboard, and a safety
proof with a test per claim. Verified in this repo with `npm test`
(110 tests, all passing), `node --check` on every JS file, the own
benchmark (12/12), the DevDeck-constructed SWE-style subset (5/5),
and a real headless Electron screenshot. Not verified on real
Windows — see `docs/RELEASE-CHECKLIST.md`.

### Benchmarks (headline)

- **Own benchmark: 11/12 → 12/12.** `benchmarks/tasks.json` +
  `scripts/benchmark.js` (`npm run benchmark`): 12 deterministic
  tasks against the pure modules (tools, policy, redaction,
  injection scanner, checkpoints, router) plus git via allowlisted
  `execFile`. The 1.1.0 baseline
  (`benchmarks/results/2026-11-28-baseline.json`, 11/12) was
  recorded on unchanged 1.1.0 code first; the only failing task
  was git-workflow, because git-write tools did not exist. 1.2.0
  (`benchmarks/results/2026-11-28-1.2.0.json`) passes all 12.
- **DevDeck-constructed SWE-style subset: 5/5.**
  `benchmarks/swe-subset/` + `scripts/swe-subset.js`
  (`npm run benchmark:swe`): five small tasks built from scratch
  (off-by-one, missing function, merge conflict, calculator edge
  case, broken JSON), each failing before its fix and passing
  after. Labelled CLEARLY in `docs/BENCHMARKS.md` as NOT official
  SWE-bench and NOT comparable to OpenHands' 77.6% — it measures
  DevDeck's tool path carrying a known fix through, not an LLM
  finding the fix.
- **Rival scoreboard** (`docs/BENCHMARKS.md`): only numbers from
  the Nov 2026 research report (OpenHands 77.6% SWE-bench
  Verified; stars: OpenClaw ~392k, Hermes ~263k, OpenCode ~229k,
  OpenHands ~94k, Cline ~72k, goose ~57k, MausBot ~27k, late Nov
  2026). DevDeck's official SWE-bench score: **not measured** —
  it needs model calls + the full harness, which this VM cannot
  run.

### Added

- **Real GitHub integration** (`src/github.js`, six tools):
  `github-list-repos`, `github-list-issues`, `github-list-prs`,
  `github-create-issue`, `github-comment-issue`, `github-pr-diff`
  against the real GitHub REST API (PR diffs via the
  `application/vnd.github.diff` media type). Token from the
  `GITHUB_TOKEN` (or `DREAM_GITHUB_TOKEN`) environment variable
  only — never hardcoded, never stored, never logged (errors pass
  through a redactor). Reads need Network allowed; writes need
  approval. Tests run against a local stub HTTP server and assert
  the Authorization header and the exact paths — api.github.com is
  never hit in tests. GitHub in `src/integrations.js` is now
  `built-in`; Gmail/Calendar/Slack stay honest MCP stubs.
- **Full git write** (five tools): `git-add`, `git-commit`,
  `git-branch-create`, `git-checkout`, `git-merge` — fixed
  allowlisted subcommands via `execFile`, no shell, no
  user-supplied subcommand strings. Branch names validated
  (`/^[A-Za-z0-9._\/-]+$/`, no leading `-`/`/`, no `..`);
  commit messages non-empty, max 500 chars. Commit and merge
  snapshot the working tree (checkpoints) and record HEAD first.
  A merge conflict returns `ok:false` with the conflicted files
  listed — DevDeck never auto-resolves a conflict.
  `docs/TOOLS.md` no longer says git is read-only.
- **Tools 42 → 80** (38 new, `src/tools.js`, `docs/TOOLS.md`
  regenerated from the registry by `scripts/gen-tools-doc.js`):
  web-fetch-text, json-parse, json-query, yaml-parse (tiny parser
  — anchors/block scalars refused, not mis-parsed), csv-analyze,
  image-info (PNG/JPEG header bytes), hash-file (SHA-256),
  base64-encode/decode, url-encode/decode, uuid-generate,
  random-password (crypto), process-kill (allowlisted names only),
  env-inspect (names only), env-var-get (value only for a safe
  allowlist, else `[REDACTED]`), uptime, memory-usage, cpu-usage,
  file-watch-info (honestly reports there is no live file
  watcher), clipboard-read (Windows-only, honest error elsewhere),
  run-tests (npm test / pytest, 60 s timeout, pass/fail counts),
  diff-files, zip-create (`.zip` when the zip binary exists, else
  `.tar.gz` via tar, format named in the result), apply-patch
  (`patch` binary when present, else a small built-in applier,
  checkpoint first), timer-set / list-timers (in-memory only).
  Every new tool has a registry entry, a `main.js` execution case
  through the single path, and a test.
- **Safety proof** (`docs/SECURITY-PROOF.md`): for each claim
  (default-deny, spend cap, redaction, injection scanner,
  checkpoint-before-mutation, dangerous-command refusal, blocked
  paths, symlink escape, sensitive-app refusal, merge conflicts,
  GitHub token handling, git-write validation, process-kill
  allowlist, pairing lockout) the exact test file + test name
  that proves it and the command to run it. 14 new proof tests in
  `tests/security-proof.test.js`.
- **Real screenshot**: `docs/screenshot.png` is now a real capture
  — headless Electron under `xvfb-run`, `src/index.html` via
  Chrome DevTools Protocol (1200×800, onboarding view). No
  screenshot was faked.
- **Docs**: `docs/BENCHMARKS.md` (scoreboard + own benchmark +
  SWE subset with its label), `docs/ROADMAP.md` (the #1 program:
  what 1.2.0 closes, what remains, 1.3.0 scope),
  `docs/RELEASE-CHECKLIST.md` rewritten for 1.2.0,
  `packaging/winget.yaml` updated to 1.2.0 (username and SHA-256
  still explicit TODOs — the username was not invented).
- **Tests**: 73 → 110 (`tests/v1.2.test.js`, 23 new;
  `tests/security-proof.test.js`, 14 new).

### Fixed

- **1.1.0 bug: reading a flagged file crashed the read.**
  `runPcAction`'s `read-file` and `web-fetch` cases logged
  injection flags with a `source` variable that did not exist in
  that scope, so reading a file whose content tripped the scanner
  threw a `ReferenceError` instead of returning the file. `source`
  is now threaded through
  (`executePcAction` → `runPcAction(name, p, source)`), with a
  regression test in `tests/security-proof.test.js`.
- **SWE-subset test files no longer pollute `npm test`.** The
  subset's `test.js` templates were picked up by `node --test`
  and failed standalone; they are now `check.js` templates copied
  into a scratch dir as `test.js` by the harness.
- **`diffLines` trailing-newline edge**: a trailing newline no
  longer counts as an extra empty line.

### Honest limits (unchanged in kind, narrower in scope)

- No frontier model of its own; no cloud computer fleet; no real
  Windows testing yet; installer unsigned; no raw mouse/keyboard
  injection by design. Official SWE-bench not measured. GitHub is
  the only real third-party integration; Gmail/Calendar/Slack are
  still MCP stubs. DevDeck is still unpublished: 0 stars, 0 users.
  See `docs/ROADMAP.md` for what would actually get it to #1.

## [1.1.0] — 2026-11-28

Closes the gaps an agent system can control: tools, routing,
integrations, screen control, and always-on. Verified in this repo
with `npm test` (73 tests, all passing), `node --check` on every JS
file, and a renderer-ID check (all 179 IDs used by the renderer exist
in `src/index.html`). Not verified on real Windows — see
`docs/RELEASE-CHECKLIST.md`.

### Added

- **40+ tools** (`src/tools.js`, Tools view, `docs/TOOLS.md`): 42
  tools in 9 categories — file search (name/content), read/write/
  append, folder tree, git status/log/diff/branch (read-only,
  allowlisted subcommands, no shell), calculator (a parser, not
  `eval`), date/time, system info, process list, disk usage, open
  app, screen/window list, web fetch (domain allowlist, off by
  default), notes/memory search, routine run, MCP tools, checkpoints.
  Every tool runs through the single `executePcAction` path — allowed
  folders, blocklist, per-category approvals, sandbox, and Pause all
  apply; no tool bypasses them. Tools can be enabled/disabled in the
  Tools view, and run from Chat with `tool: <id> {json}` or "list
  tools". Bridge: `GET /api/tools`, `POST /api/tool-execute`.
- **Smart model routing** (`src/router.js`): per-task provider +
  model picker — simple chat uses the cheap model, coding/planning
  use the configured provider, private tasks (passwords, secrets,
  health, bank) go to Ollama on this PC so the text never leaves the
  machine. Modes in Settings > Provider: Auto, Cheap, Strong,
  Local-first. Fallback chain OpenAI → Ollama → Demo, and the reply
  says when a fallback happened. Cost/quality labels per provider in
  Settings. 13 new tests cover classification, picking, and fallback.
- **Integrations framework** (`src/integrations.js`,
  `docs/INTEGRATIONS.md`): pluggable, local-first. Three built-in
  integrations work now with no account and no token broker: Local
  Files, Local Git, Web (fetch). Gmail / Calendar / GitHub / Slack
  are documented MCP stubs with exact setup steps and a "do not
  paste secrets into MCP args" warning — no fake connections, no
  invented endpoints.
- **Safe screen control, v2** (Screen view, `src/screen.js`): list
  windows and screens via `desktopCapturer` (names only — no
  screenshots, no capture), focus a window only when it belongs to
  an allowed app, "Deck is controlling X" banner with Pause.
  Sensitive windows (password managers, banking) are never listed
  or focused. **Still no raw mouse/keyboard injection** — a
  deliberate safety limit, documented in README and
  `docs/WHY-DEVDECK.md`.
- **Always-on, better**: `--daemon` flag (starts hidden in the
  tray), "Run in background" tray option in Settings (minimise to
  tray, restore, run scheduled routines from the tray menu),
  `--run-scheduled` now starts hidden with a 90 s quit safety net.
  Documented honestly: true cloud always-on still needs a
  server/VPS; DevDeck's local path is tray + Scheduled Task.
- **Performance**: Tools and Screen views render lazily, on first
  open — startup stays lean. Performance note added to README.
- **Tests**: 43 → 73 tests (`tests/tools-router.test.js`, 30 new),
  covering the tool registry, calculator, domain allowlist, router
  fallback, integrations registry, screen allowlist, and the new
  policy categories.
- **Docs**: `docs/TOOLS.md` (generated from the registry),
  `docs/INTEGRATIONS.md`, and an honest gap-closure table in
  `docs/WHY-DEVDECK.md`.

### Changed

- Version 1.0.0 → 1.1.0. New sidebar tabs: Tools, Screen.
- `DESTRUCTIVE_ACTIONS` now also covers append/rename/move and
  checkpoint restore, so bridge clients are asked for those too.
- Bridge gains routes for every new tool action (`/api/folder-tree`,
  `/api/search-files`, `/api/git-status`, `/api/screen-list`,
  `/api/web-fetch`, …) plus `/api/tools` and `/api/tool-execute`.
- `docs/WHY-DEVDECK.md` no longer says DevDeck loses on raw tool
  count — it now leads there (42 tools), and lists where it still
  trails honestly.

### Honest limits (unchanged from 1.0.0)

- No frontier model of its own; no cloud computer fleet; no real
  Windows testing yet; installer unsigned; no raw mouse/keyboard
  injection by design.

## [1.0.0] — 2026-11-28

The first production-ready release. Everything below was verified in
this repo with `npm test` (43 tests, all passing), `node --check` on
every JS file, and a headless smoke test (bridge health + rejected
pairing). It was **not** verified on real Windows — see
`docs/RELEASE-CHECKLIST.md` for what the releaser must still do.

### Added

- **Secret redaction** (`src/redact.js`): API keys, Bearer tokens,
  GitHub tokens, JWTs, 64-hex tokens, and `password=`/`api_key=`/
  `token=` values are replaced with `[REDACTED]` in the Activity Log,
  bridge log, and chat transcripts before storage or display.
- **Prompt-injection scanner** (`src/injection-scan.js`): file
  contents, tool output, and MCP tool results are scanned for
  "ignore previous instructions", role reassignment, secret
  exfiltration, destructive commands, and invisible/bidi Unicode.
  Flagged content is shown with a "data, not instructions" warning
  and the flag is logged; nothing is auto-acted on.
- **Full MCP client** (`src/mcp-client.js`): real stdio JSON-RPC —
  `initialize`, `tools/list`, `tools/call`, 30 s timeout, no
  credentials sent. Settings > MCP servers can now list and call
  tools (each call needs approval first). See `docs/MCP.md`.
- **DevDeck as an MCP server** (`src/mcp-server.js`): a minimal stdio
  MCP server exposing only `system-info` and `list-files`. Writes are
  deliberately not exposed. Optional `DEVDECK_MCP_TOKEN` auth.
- **Multi-bot roster** (`src/bots.js`): Coder, Researcher, and
  Organizer as local configs under Deck as chief-of-staff. Mention
  `@Coder` / `@Researcher` / `@Organizer` in chat to route; unknown
  mentions are reported, never silently routed. No cloud computers.
- **Safe screen/app control**: per-app allowlist in Settings,
  a visible "Deck is controlling X" banner with one-click
  Pause/Takeover, and a hard refusal of banking/health/messaging/
  password-manager apps. Raw mouse/keyboard injection is out of
  scope for 1.0.0 (documented, not faked).
- **Sandbox mode selector** (Settings > PC Access): Workspace
  (default), Windows Sandbox, or Host (with warning). In Windows
  Sandbox mode, DevDeck refuses to run a command on the host until
  the Sandbox has been launched. `scripts/windows-sandbox.ps1`
  generates and launches a Windows Sandbox config (folders mapped
  read-only, networking and vGPU off).
- **Background service path**: `scripts/install-scheduled-task.ps1`
  creates a Windows Scheduled Task that launches DevDeck with
  `--run-scheduled`; DevDeck then runs due routines, logs, and exits.
  The in-app scheduler persists routines and runs them while DevDeck
  is open. True always-on is documented as requiring the scheduled
  task, not just the app window.
- **API keys in OS credential storage**: keys are now stored with
  Electron `safeStorage` (DPAPI on Windows) instead of plaintext
  localStorage. A one-time migration moves an existing v0.3.0 key.
- **Pairing brute-force lockout**: 5 wrong pairing codes lock
  pairing for 60 seconds (`pairing.js`).
- **Symlink-safe path checks** (`src/pc-policy.js`): allowed-folder
  checks resolve symlinks to their real target; a symlink inside an
  allowed folder pointing outside is refused. Windows-style blocked
  paths are recognised on any host OS.
- **Expanded hard blocklist**: `rm -rf`, `reg delete`, `net user`,
  `powershell -enc`, `iex`, `certutil`, `bitsadmin`, `rundll32`,
  `mshta`, `schtasks`, `sc create`, and more are refused outright.
- **Checkpoints as a tested module** (`src/checkpoints.js`): snapshot
  / list / restore, 200 KB cap, ID sanitisation.
- **Automated tests** (`tests/`, `npm test`): 43 tests covering
  pairing, PC policy, redaction, injection scanning, MCP client and
  server, bots, sandbox config, and checkpoints.
- **CI** (`.github/workflows/ci.yml`): install, `node --check`,
  `npm test`, headless smoke test. A release workflow placeholder
  (`.github/workflows/release.yml`) that does nothing until signing
  secrets exist.
- **Release docs**: `docs/RELEASE-CHECKLIST.md`,
  `docs/PRIVACY.md`, `docs/SIGNING.md`,
  `docs/SECURITY-AUDIT-1.0.md`, and this changelog.
- **Renderer sandbox**: both windows now run with Electron
  `sandbox: true` (verified: preload bridge still works, verified
  via Chrome DevTools Protocol in the headless smoke test).

### Changed

- Version 0.3.0 → 1.0.0. `packaging/winget.yaml` completed for
  1.0.0 (publisher and SHA-256 still marked TODO — see
  `docs/SIGNING.md`).
- `docs/MCP.md` rewritten for the real client and server; the old
  "roadmap only" wording is gone.
- `docs/SECURITY.md` updated: redaction, scanner, MCP, sandbox mode,
  and the background-service path are now shipped, not roadmap. The
  remaining honest limits are listed in §"Honest limits (1.0.0)".

### Fixed

- API key no longer readable in plaintext from localStorage.
- Pairing code could be brute-forced without limit — now locked
  after 5 wrong attempts.
- Symlinks could escape the allowed-folders sandbox.
- `store:set` IPC could overwrite any persisted setting, including
  pairing/bridge settings — now allowlisted to `windowBounds` and
  `hotkey` only.
- Dead duplicate `ALLOWED_APPS` table in `main.js` removed (the
  canonical list is in `src/pc-policy.js`).

## [0.3.0] — 2026-11-28

- Persona like Muse, named **Deck**: presets (Warm/Sharp/Playful/
  Calm), system-prompt template, greetings, idea of the day,
  celebrations, demo replies (`src/persona.js`).
- Settings > Persona (name, vibe, emoji, greeting style, proactive
  suggestions, celebrations, UI sounds off by default).
- First-run onboarding overlay (name, assistant name, three things
  you care about → `USER.md`).
- "Deck remembers…" memory panel, reactions, suggestion chips,
  confetti celebrations, command palette (`Ctrl+K`), live PC-task
  steps, time-aware greeting.
- `docs/PERSONA.md`, `docs/WHY-DEVDECK.md` (honest comparison;
  states DevDeck does *not* beat Hermes on raw tool count).

## [0.2.0] — 2026-11-28

Applied the competitor research:

- Plan mode / dry-run; default-deny per-category approvals (Read
  Allow, Edit Ask, Run Ask, Network Deny, App control Ask).
- Cost meter + spend cap (hard-stop, ~4 chars/token).
- Plain-text local memory (`MEMORY.md` / `USER.md`).
- Global hotkey `Ctrl+Alt+Space` + quick overlay.
- Skills / routines, checkpoints / undo, scheduled tasks (local
  scheduler, runs only while DevDeck is open).
- MCP config (add/test server only), Ollama provider
  (`http://127.0.0.1:11434`), teach-by-showing (Record routine).
- `docs/SECURITY.md`, `packaging/winget.yaml` draft.

## [0.1.0] — 2026-11-28

- First working Electron app: dark theme, chat with history,
  Settings (provider, key, model, base URL), demo mode.
- PC control through one execution path (`executePcAction`): files,
  folders, delete, open allowed apps, shell commands — only inside
  allowed folders, with approval dialogs and an Activity Log.
- Bridge Mode: localhost HTTP + WebSocket at
  `http://127.0.0.1:49200`, token auth, pairing (6-digit code,
  rotated after use, token, revoke).
- Provider system: Demo, OpenAI-compatible, Custom.
- GitHub-ready: README, MIT license, CONTRIBUTING, issue/PR
  templates, `.gitignore`, `docs/PROVIDERS.md`, `bridge/README.md`.
