# DevDeck developer-features pack — design document

**Status:** design only, 2026-11-29. No code was changed for this document.
**Targets:** DevDeck 1.3.0 as the baseline; the pack is scoped for **1.5.0** (after 1.4.0, which is building in parallel: web_search backend, multi-turn mitigations, plan-then-execute, token diet round 2).
**Sources:** DevDeck 1.3.0 tool registry (`src/tools.js`, verified by reading it: 80 tools), `docs/ROADMAP.md`, competitor research 2026-11-28 (`research_notes/devdeck-competitor-research-20261128-1149/report.md`, "competitor report"), open-source comparison 2026-11-28 (`research_notes/devdeck-vs-opensource-ai-agents-20261128-1244/report.md`, "comparison report"). Rival capabilities below are cited from those reports only — nothing invented. Star counts and prices are late-Nov 2026 snapshots from the reports.

## Ground rules for this pack

1. **Everything runs through the real tool pipeline.** A feature is only "in the pack" if the design names the tools (existing or new) that execute it, the approval gate it passes through, and the test that proves it. There is no feature that works by the model "just knowing".
2. **No raw mouse/keyboard injection, ever.** DevDeck deliberately refuses it (comparison report §3, Open Interpreter verdict). GUI automation and teach-by-showing are therefore out of scope — see §3.
3. **Default-deny approvals and the spend cap are not negotiable.** Every new write/network action is approval-gated and cost-metered, same as the existing 24 approval-required tools.
4. **Honest about credentials and network.** Anything needing a token, a registry, or a Windows-only capability is marked as such in the spec. A feature that needs a service DevDeck cannot reach from the user's machine is designed as "draft locally, act only with approval + credential", never as a fake live connection.
5. **DevDeck is a desktop agent, not an editor.** It complements VS Code/Cursor (launch/open them, work on the files they edit); it does not clone an editor (competitor report §6, Cursor row).

---

## 1. Feature inventory — what rivals have vs DevDeck 1.3.0

Legend: **Have** = shipped and usable in 1.3.0; **Partial** = the pieces exist but the workflow is not assembled, or it works only in a limited form; **Missing** = no tool or workflow covers it.

| Developer feature | DevDeck 1.3.0 | Best rival(s) with it (per the reports) |
|---|---|---|
| Code review of a PR/diff | **Partial** — `github-pr-diff` fetches a PR as a unified diff (≤200 KB), `read-file`/`diff-files` exist, but there is no review workflow: no findings, no inline comments, no post-to-PR step | Codex (PR review, competitor report §1); Cursor Bugbot (competitor report §6); OpenHands reviews/edits across 6 git providers (comparison report §3) |
| PR creation | **Missing** — `github-create-issue` and `github-comment-issue` exist; there is no `github-create-pr` | OpenHands opens PRs (comparison report §3); Cline/OpenCode work on real repos (comparison report §3) |
| Issue triage (label, prioritise, draft reply) | **Partial** — `github-list-issues` lists open issues; no labelling, no prioritisation, no close/reply workflow | MausBot Gmail/Slack/Notion triage via Composio (competitor report §3); OpenHands Slack/Jira/Linear triggers (comparison report §3) |
| Test generation | **Missing** — `run-tests` runs a project's tests (npm test or pytest, 60 s default, max 300 s) but nothing generates tests | OpenHands plans/edits/runs tests (comparison report §3); Cursor generates tests in-editor (competitor report §6) |
| Test running | **Have** — `run-tests`, approval-required, returns pass/fail counts | OpenHands, Cline, Aider all run tests (comparison report §3) |
| Debugging: stack-trace analysis | **Partial** — `read-file` + `search-content` let the model read a log/trace and the code it points at, but there is no log-tailing tool and no diagnose→fix loop | OpenHands debugs in its edit/test loop (comparison report §3); Cursor Bugbot finds/fixes bugs (competitor report §6) |
| Debugging: log tailing | **Missing** — `file-watch-info` explicitly says DevDeck has no live file watcher; no tail/follow tool exists | Hermes has terminal + log access via its 40–60+ tools (comparison report §3); OpenClaw shell tools (comparison report §3) |
| Dependency audit + updates | **Missing** — no tool reads a lockfile/manifest for outdated or vulnerable deps; `run-command` could run `npm audit` but only as an unprompted shell string, not a designed workflow | Hermes 40–60+ tools incl. terminal (comparison report §3); OpenHands runs project commands in Docker (comparison report §3) |
| Refactoring (rename, extract, move across files) | **Partial** — `search-content` finds usages, `write-file`/`apply-patch` edit, `checkpoint-*` restores; no rename-symbol or cross-file refactor workflow, no preview of the whole change set | Cursor/Windsurf refactor in-editor (competitor report §6); Aider edits across files with auto-commits (comparison report §3) |
| Code search (text/regex) | **Partial** — `search-content` greps text files (≤100 KB each) and `search-files` matches names; no regex, no context lines, no file-type filter | Hermes SQLite FTS memory search (comparison report §3); OpenCode/Cline editor search (comparison report §3) |
| Code search (semantic) | **Missing** — no embeddings, no vector index, no symbol index | None of the cited rivals ships local semantic code search as a headline feature; Pieces offers on-device memory/context capture (competitor report §6) — a different thing |
| Docs generation (README, API docs) | **Partial** — model + `read-file`/`write-file` can draft docs, but there is no docs workflow, no doc-coverage check, no "update docs when code changed" step | Claude Cowork produces Excel/PowerPoint/docs output (competitor report §2); ChatGPT Work produces docs/decks (competitor report §1) |
| Changelog / release notes | **Missing** — `git-log` lists the last 20 commits; nothing turns them into a changelog entry or release notes | OpenHands release/PR workflows (comparison report §3); standard in CI-driven rivals, not a cited differentiator for any single rival |
| CI status + failure triage | **Missing** — no CI tool at all (no GitHub Actions checks read, no failure-log fetch) | OpenHands Cloud + CI triggers (comparison report §3); MausBot GitHub triggers via routines (competitor report §3) |
| Docker / container ops | **Missing** — no Docker tool; `run-command` cannot be trusted with `docker` as an unprompted shell string and Docker Desktop is not verifiable in this Linux VM | OpenHands Docker sandbox by default, cap-drop ALL (comparison report §3); Hermes Docker/SSH/Modal/Daytona backends (comparison report §3); Agent Zero full Linux desktop in Docker (comparison report §3) |
| Lint / format | **Missing** — no lint/format tool; `run-command` could run a linter only as an unprompted shell string, with no detection of the project's own config | Cursor/Windsurf run project linters in-editor (competitor report §6); Aider runs project tooling (comparison report §3) |
| Environment setup (deps install, env files) | **Partial** — `env-inspect` lists variable *names* only, `env-var-get` returns values only for a small safe allowlist (else redacted); no install-deps tool, no `.env` scaffolding | Hermes terminal backends install deps (comparison report §3); OpenHands sets up project envs in Docker (comparison report §3) |
| API testing (requests + history) | **Partial** — `web-fetch`/`web-fetch-text` fetch a URL as text (domain allowlist, off by default) and `web-check` HEADs a URL; no methods/headers/body, no request history | Hermes browser + shell tools can curl (comparison report §3); OpenClaw browser tool (comparison report §3) |
| Database querying | **Missing** — no DB tool, no driver, no connection handling | None of the cited rivals lists local DB querying as a headline developer feature; n8n has 1,500+ integrations incl. databases (comparison report §2) |
| Secret scanning | **Partial** — secret *redaction* is built in (redacts from logs/transcripts) and `env-var-get` redacts non-allowlisted values; there is no scan-a-repo-for-secrets tool and no claim of detection coverage | Hermes redacts 35+ token prefixes for display (competitor report §8) — display-only, same limitation |
| Branch / stash workflows | **Partial** — `git-branch`, `git-branch-create`, `git-checkout`, `git-merge` exist; no stash, no push, no cherry-pick, no rebase | Aider is git-native with auto-commits (comparison report §3); Cline/OpenCode use git worktrees (competitor report §6) |
| Commit-message generation | **Missing** — `git-commit` takes a message (max 500 chars) but nothing drafts it from the diff | Aider auto-commits with generated messages (comparison report §3) |
| Snippet / boilerplate scaffolding | **Partial** — `create-note` and `write-file` can create any file, and routines/skills can store templates; no scaffold command, no project templates | Hermes self-improving skills write `SKILL.md` procedures (comparison report §3); OpenClaw 3,000+ community skills (comparison report §3) |
| Multi-file edits with preview | **Partial** — Plan mode shows a plan before acting and `apply-patch` edits one file per call with a checkpoint; there is no unified preview of a whole multi-file change set and no batch apply/undo | Cline checkpoints in a shadow git repo after every tool use, with Compare/Restore (comparison report §3); Windsurf plan-before-edit + git-worktree isolation (competitor report §6) |
| Editor integration (open in VS Code/Cursor) | **Partial** — `open-app` opens an allowed app and `open-path` opens a file with its default app; no "open this file at this line in VS Code" flow | Cline *is* the editor agent; Cursor *is* the editor (competitor report §6) — DevDeck complements, does not compete here |
| Scheduled dev routines (nightly tests, morning digest) | **Have** — scheduled tasks + routines + timers; `--daemon`/tray keeps them alive locally | Hermes cron with continuity, OpenClaw cron, goose recipes, MausBot automations (comparison report §3) |
| Multi-agent delegation (coder + reviewer bots) | **Partial** — multi-bot roster exists; no reviewer/coder handoff workflow, no chief-of-staff delegation | MausBot team + Chief of Staff; Paperclip org chart; CrewAI crews; Hermes subagents (comparison report §3) |
| MCP client + server | **Have** — `mcp-list-tools`/`mcp-call-tool`, MCP client + read-only MCP server | OpenClaw/OpenHands/Hermes full MCP both directions (comparison report §4) — DevDeck's server is read-only, narrower |
| Cost / spend control on dev work | **Have** — cost meter + hard global spend cap (`cost-report`); the one area the comparison report calls a genuine (narrow) DevDeck lead | Cline per-task cost tracking, no cap found; OpenHands max cost/task; Paperclip per-agent budgets (comparison report §4) |

### What the inventory says

DevDeck 1.3.0 is strong on **safe execution primitives** (git write with checkpoints, approvals, redaction, injection scan, run-tests, apply-patch, checkpoints/undo) and thin on **developer workflows assembled from those primitives**. The gap is not tools — it is the dozen daily workflows (review, test-gen, fix-loop, commit, triage, release) that rivals ship as one command and DevDeck currently requires the user to orchestrate by hand. The pack below assembles those workflows from the primitives that already exist, adding a small number of new tools only where a primitive is genuinely missing.

---

## 2. The prioritised pack for DevDeck 1.5.0 — top 12

Ranking logic: (a) daily-use frequency for a working developer, (b) buildable honestly and safely on Windows with DevDeck's real pipeline (no raw input, default-deny approvals, spend cap), (c) where rivals are weaker or charge for it — Cline/OpenHands prove the workflows but are editor/cloud-first; DevDeck's edge is doing them locally, on any repo, with the safe defaults on.

### 1. PR code review — `review-pr`
**Spec.** User: "review PR #42 in owner/repo" (or "review this diff"). Deck fetches the diff with the existing `github-pr-diff`, reads the changed files with `read-file`, and returns findings grouped by severity (blocking / should-fix / nit), each citing file + line. New tool `review-pr` (bridge, medium risk, no approval to *read*; posting is separate). Posting review comments uses the existing `github-comment-issue` and always asks for approval, one approval per post, with the exact comment text shown first. No auto-posting, ever.
**Tools:** existing `github-pr-diff`, `read-file`, `diff-files`, `github-comment-issue`; new `review-pr` (read-only analysis; the model does the reviewing, the tool assembles diff + files).
**Needs:** network + `GITHUB_TOKEN` env var for private repos (public repos work without a token for reads; posting always needs a token).
**Safety/approval:** read-only review needs no approval; posting a comment is high-risk, approval-required, exact text shown. The review never approves or merges a PR — no merge tool is added in 1.5.0.
**Testing:** unit — review assembles the right files for a fixture diff and groups findings by severity; end-to-end — run against a real fixture repo (local, no network) with a known-bad diff and check the blocking finding is raised and nothing is posted without approval.

### 2. Test generation + run-until-green — `generate-tests`
**Spec.** User: "write tests for src/foo.js". Deck reads the target file and its neighbours (`read-file`, `search-content` for usages), drafts tests in the project's existing test style (detects `tests/` + framework from `package.json`/pytest config), writes them with `write-file` (checkpoint first, approval required), then runs them with the existing `run-tests` and iterates: on failure, reads the failure output, patches the test (or, only if the user said "fix the code too", the source) with `apply-patch`, re-runs, up to 3 attempts, then reports green/red with the failing output. The loop is the 1.4.0 plan-then-execute mode reused: plan (files to write) → execute → verify (`run-tests`) → retry once per step.
**Tools:** existing `read-file`, `search-content`, `write-file`, `run-tests`, `apply-patch`, `checkpoint-*`; no new tool needed — this is an agent-loop workflow, not a new primitive. (A thin `generate-tests` routine/skill entry documents the flow for the model.)
**Needs:** none beyond the repo itself. Test running uses the project's own runner; a 60 s default timeout (max 300 s) already exists on `run-tests`.
**Safety/approval:** writing test files is approval-required (existing `write-file` gate); touching source files needs a separate explicit user instruction ("fix the code too") and its own approval. Never edits tests to make them pass by weakening assertions — the loop reports "tests fail, here is the output" instead of deleting assertions.
**Testing:** unit — generated test file matches the project's existing style fixture; end-to-end — on a fixture repo with a known function, generate tests, run them, confirm green, and confirm a deliberately broken implementation is caught (tests go red).

### 3. Error diagnosis + fix loop — `fix-error`
**Spec.** User pastes a stack trace, or says "fix the error in logs/app.log" (or "the last test run failed"). Deck reads the log/trace (new `read-log` tool: read the tail of a text file, N lines, plus a `search-content` pass for the error string), extracts file + line references, reads those files, explains the cause in one paragraph, and proposes a patch via `apply-patch` (checkpoint first, approval required). After applying, it runs `run-tests` (or the project's failing command) to verify. One retry with a corrected approach, then it stops and reports. This is the single most daily-used developer workflow in the pack and the one OpenHands/Cursor prove constantly.
**Tools:** new `read-log` (bridge, low risk, read-only: tail N lines of a text file ≤200 KB, no follow mode in 1.5.0); existing `search-content`, `read-file`, `apply-patch`, `run-tests`, `checkpoint-*`.
**Needs:** none beyond the repo/log file. No network.
**Safety/approval:** reading logs is low-risk (log content is injection-scanned like any file read — logs are untrusted input); the patch is approval-required with the diff shown; the verify command runs only the project's own test command.
**Testing:** unit — `read-log` returns the last N lines of a fixture log and extracts file:line references; end-to-end — fixture repo with a known failing test, run the loop, confirm the patch lands, tests go green, and the checkpoint restores the original file.

### 4. Dependency audit — `audit-deps`
**Spec.** User: "audit dependencies" (or "are my deps out of date?"). Deck reads `package.json` / `requirements.txt` / `pyproject.toml` (`read-file`), runs the ecosystem's own audit command through a new allowlisted tool (`npm audit --json` / `pip-audit` if installed — never `npm install`, never auto-update), and reports: outdated packages, known vulnerabilities with severity, and which updates are patch/minor/major. Updates are a separate, approval-required step ("update lodash to 4.17.22") and never run as part of the audit. If the audit command is not installed, Deck says so and reports the manifest contents only.
**Tools:** new `audit-deps` (bridge, medium risk, read-only: allowlisted audit commands only, 60 s timeout, output truncated); existing `read-file`.
**Needs:** network access to the registry for audit data (npm audit calls the registry); no credential. Works offline only as a manifest listing.
**Safety/approval:** read-only, no approval to audit; updating a dependency is high-risk and approval-required, one package at a time, with the lockfile diff shown. Never runs `npm install`/`pip install` without an explicit user instruction.
**Testing:** unit — audit parses a fixture `npm audit --json` output into the severity table; end-to-end — fixture repo with a known-vulnerable pinned dep, confirm it is reported and nothing is installed or changed.

### 5. Lint / format via the project's own tooling — `lint-run`
**Spec.** User: "lint this" / "format the code". Deck detects the project's linter/formatter from its config (`eslint`, `prettier`, `ruff`, `black`, `flake8`, `gofmt` — config files found with `search-files`), runs it through a new allowlisted tool, and reports violations. Formatting (which rewrites files) is a separate approval-required step with the diff shown; linting (read-only report) needs no approval. If no linter is configured, Deck says so and does not invent one or install one.
**Tools:** new `lint-run` (bridge, medium risk for lint, high risk for format: allowlisted commands only — the binary named in the project config, `--check`-style flags for lint, write flags only under the format approval; 60 s timeout).
**Needs:** none beyond the repo; the linter must already be installed in the project (Deck never installs tooling in 1.5.0).
**Safety/approval:** lint is a read-only report; format rewrites files, so it snapshots a checkpoint first and asks for approval with the file list. Never installs a linter, never reformats files the user did not name.
**Testing:** unit — config detection picks the right linter for fixture repos (ESLint, Ruff, none); end-to-end — fixture repo with a lint violation, confirm it is reported; format run confirms the file changes and the checkpoint restores them.

### 6. Commit-message generation — `draft-commit`
**Spec.** User: "commit this" (or "what should I call this commit?"). Deck runs `git-diff` (stat) and reads the staged/unstaged diff, then drafts a conventional-commit message (`feat: …`, `fix: …`, `docs: …`, `refactor: …`, scope from the touched folder) under 100 chars for the subject, with an optional body. The user sees the exact message and approves it; only then does the existing `git-commit` run (its own approval gate, message max 500 chars). Drafting never stages or commits anything.
**Tools:** existing `git-diff`, `git-status`, `git-log` (for style: the repo's recent subjects), `git-commit`; no new tool — a routine/skill entry documents the flow.
**Needs:** none. Local git only.
**Safety/approval:** drafting is read-only; committing is already high-risk and approval-required, and the exact message is shown in the approval card. Never amends, never force-pushes (there is no force-push tool).
**Testing:** unit — message drafting follows conventional-commit format on fixture diffs; end-to-end — fixture repo with a staged change, draft, approve, commit, confirm `git-log` shows the exact approved message.

### 7. Multi-file edits with preview — `preview-changes`
**Spec.** User: "rename X to Y across the project" / "move this function to a new module" / any multi-file change. Deck first runs in Plan mode (existing): it lists every file it will touch and the exact unified diff per file — the whole change set shown as one preview, not one file at a time. The user approves the batch (or individual files); Deck then applies each file with `apply-patch` (checkpoint per file), runs `run-tests` to verify, and reports per-file applied/failed. A single "undo this change" restores every checkpoint from the batch. This is the 1.4.0 plan-then-execute mode applied to edits, and the closest DevDeck gets to Cline's per-action Compare/Restore without cloning an editor.
**Tools:** existing `search-content`, `read-file`, `apply-patch`, `checkpoint-*`, `run-tests`, Plan mode; new `preview-changes` (local, medium risk: assembles and renders the multi-file diff preview; applies nothing itself).
**Needs:** none. Local files only.
**Safety/approval:** the preview is read-only; applying the batch is high-risk and approval-required, with the full diff shown before approval; each file is checkpointed before its patch, and a failed patch stops the batch and reports which files were already applied. Never auto-resolves a conflict (same rule as `git-merge`).
**Testing:** unit — preview renders a 3-file fixture change set with correct diffs; end-to-end — fixture repo rename across 3 files, approve, verify all 3 changed, tests green, then undo and verify all 3 restored.

### 8. Changelog + release-notes drafting — `draft-release`
**Spec.** User: "draft the changelog for v1.5.0" / "release notes since v1.4.0". Deck reads `git-log` since the last tag (or since a date the user names), groups commits by type (feat/fix/docs, from conventional-commit subjects where present), and drafts a CHANGELOG entry plus GitHub release notes. Writing the draft to `CHANGELOG.md` is approval-required; creating the GitHub release is a separate step that needs a token and its own approval, and is out of 1.5.0's first wave (see §4 — draft lands first, release creation follows).
**Tools:** existing `git-log`, `git-diff`, `read-file`, `write-file`/`append-file`; no new tool.
**Needs:** none for the draft (local git). Creating a GitHub release needs `GITHUB_TOKEN` — deferred to the second wave.
**Safety/approval:** drafting is read-only; writing to CHANGELOG.md is approval-required with the text shown. Never tags a release and never publishes without approval.
**Testing:** unit — grouping of a fixture commit log into feat/fix/docs sections; end-to-end — fixture repo with a tag and later commits, draft the entry, confirm it lists exactly those commits and nothing invented.

### 9. Issue triage — `triage-issues`
**Spec.** User: "triage the open issues in owner/repo". Deck lists open issues with the existing `github-list-issues`, reads each issue body, and proposes a label + priority + one-line summary per issue, plus a draft reply where an answer is obvious. Nothing is applied automatically: the user approves the triage table, and only then does Deck apply labels (new tool `github-label-issue`) and post draft replies (`github-comment-issue`, existing, approval per post). Closing an issue is never automatic — closing is proposed, the user confirms each one.
**Tools:** existing `github-list-issues`, `github-comment-issue`; new `github-label-issue` (bridge, high risk, approval-required: add/remove one label, validated against the repo's label list).
**Needs:** network + `GITHUB_TOKEN` env var (reads work on public repos without a token; labelling/commenting need one).
**Safety/approval:** triage (reading + proposing) needs no approval; every label change and every posted reply is approval-required with the exact text shown. Never closes an issue without an explicit per-issue confirmation.
**Testing:** unit — label validation refuses a label that does not exist in the repo; end-to-end — against a fixture repo (or the GitHub API stub server used by the 1.2.0 GitHub tests), confirm labels apply only after approval and nothing is posted unapproved.

### 10. API testing with history — `api-request`
**Spec.** User: "GET https://api.example.com/users" / "POST to this endpoint with this JSON". Deck sends the request through a new tool (method, URL, headers, body), shows status + headers + body (truncated), and saves the request to a local history file (`.devdeck/api-history.json` inside an allowed folder) so "run the last request again" and "show my API history" work. Auth headers are redacted from the history file and from the log (same redactor as secrets); the domain must be on the user's web allowlist (same rule as `web-fetch`).
**Tools:** new `api-request` (bridge, high risk, approval-required: method GET/POST/PUT/PATCH/DELETE, URL on the allowlist, body ≤100 KB, 30 s timeout, response ≤200 KB); existing `web-check` for a quick up-check.
**Needs:** network; the domain must already be on the user's allowlist (no new allowlist bypass). No credential unless the user supplies a header — which is then redacted from history.
**Safety/approval:** every request is approval-required (it is a network write for non-GET methods; GET also asks, because the URL may carry sensitive query params — consistent with `web-fetch` being approval-required). History is local only, auth redacted, never synced.
**Testing:** unit — redaction strips `Authorization` headers from history; allowlist refusal for an off-list domain; end-to-end — against a local stub HTTP server (same pattern as the 1.2.0 GitHub stub tests), GET and POST round-trip and history replays the last request.

### 11. Branch / stash / push workflows — `git-stash`, `git-push`
**Spec.** User: "stash this" / "pop the stash" / "push this branch". Two new tools complete the git set. `git-stash` (medium risk, approval-required): `git stash push` with an optional message, `git stash list`, `git stash pop` (refuses to pop if it would conflict — reports the conflict like `git-merge` does). `git-push` (high risk, approval-required): pushes the current branch to `origin` only, never force-pushes (no `--force` flag exists in the tool), and reports the remote URL it pushed to. No rebase, no cherry-pick in 1.5.0 (see §3).
**Tools:** new `git-stash` and `git-push` (bridge; fixed allowlisted subcommands only, same pattern as the 1.2.0 git-write tools; checkpoint-before-mutation for stash pop).
**Needs:** push needs network + the repo's existing git remote credentials (DevDeck never stores credentials; it uses whatever git already has configured). Stash is local-only.
**Safety/approval:** both approval-required; stash pop snapshots a checkpoint first; push never force-pushes and never pushes a branch the user did not name. A push to a remote the user has not used before is refused until the user confirms the remote URL.
**Testing:** unit — argument validation refuses `--force` and refuses a stash pop on a dirty tree without a checkpoint; end-to-end — fixture repo, stash a change, confirm the tree is clean, pop it, confirm the change returns; push against a local bare repo as the "remote".

### 12. Code search upgrade — `search-code`
**Spec.** User: "where is `calculateTotal` defined?" / "find all TODOs in src". Deck searches with regex, context lines (±3), and file-type filters (e.g. only `.js`/`.py`), returning file + line + matching snippet. This replaces the current substring-only `search-content` for code (which stays for plain-text notes). Semantic search is explicitly **not** in this pick — it needs an embeddings index and a local model, which is a separate project (see §3).
**Tools:** new `search-code` (bridge, low risk, read-only: regex over text files ≤100 KB, max 200 matches, context lines included); existing `search-content`/`search-files` unchanged.
**Needs:** none. Local files only.
**Safety/approval:** read-only, no approval. Regexes are run with a timeout so a pathological pattern cannot hang the agent; the pattern is shown in the result.
**Testing:** unit — regex + file-type filter + context lines on fixture files; end-to-end — fixture repo, find a symbol's definition and all its call sites, confirm line numbers are correct.

---

## 3. What NOT to build (yet)

Each item is a deliberate no, with the reason. "Yet" means the door is open when the blocker clears — it does not mean "never".

- **Raw mouse/keyboard injection and GUI automation (clicking, typing, screen scraping to drive apps).** Deliberate refusal, not a missing feature: injected input cannot be audited, and it is the capability that makes every rival's computer-use story unsafe (comparison report §3, Open Interpreter/Agent Zero verdicts). DevDeck's screen control stays open/focus/list.
- **Teach-by-showing / record-a-workflow.** Grok Bot's signature feature (competitor report §4), but it requires recording clicks and keystrokes — the same input-capture the refusal above covers. Revisit only if a safe, auditable recording mechanism exists.
- **Auto-merge, auto-resolve conflicts, force-push, rebase, cherry-pick.** Same rule as `git-merge`: conflicts are reported, never auto-resolved. A wrong auto-merge corrupts a repo silently; the user resolves, Deck assists.
- **Auto-posting reviews, comments, or issue closures without approval.** The review/triage workflows draft; the human posts. (Grok Bot's Vault-card-without-asking failure is the cautionary tale, competitor report §8.)
- **Secret scanning as a guarantee.** A pattern-based scan can be built, but it cannot promise detection — that promise would be false. DevDeck already redacts secrets; a scan tool would be labelled heuristic-only. Prefer running `gitleaks` via the project's own tooling instead of shipping a weaker in-house scanner.
- **Semantic code search (embeddings / vector index).** Needs a local embeddings model (Ollama can serve one) plus an index that stays in sync with the repo. Real work, real RAM cost on a Windows laptop, and unproven value over the regex search in pick 12. Design it after pick 12 ships and developers ask for it by name.
- **Docker / container ops.** Needs Docker Desktop on Windows; it cannot be built or tested in this Linux VM, and `docker` through the generic `run-command` is not a designed workflow. Revisit after the real-Windows checklist is done.
- **Live database querying.** Needs a driver per database, a connection string with credentials, and a guard against destructive queries. Credential handling plus `DROP TABLE` risk is the wrong combination for a 1.5.0 that is supposed to be shippable. Revisit with a read-only, allowlisted-query design.
- **CI status + failure triage.** Needs per-provider tokens (GitHub Actions checks API is reachable with the existing `GITHUB_TOKEN`, but the workflow — poll, fetch logs, map a failure to a file — is a second feature, not a free extension of pick 9). Candidate for 1.5.1, not 1.5.0.
- **In-editor integration (a VS Code/Cursor extension).** A different product surface with its own release, signing, and marketplace story. DevDeck launches and opens files in the user's editor; it does not become one.
- **Cloud always-on agent fleet.** Needs a server, an ops story, and a funding model (ROADMAP.md, "what remains"). Tray + `--daemon` + scheduled tasks is the local answer for 1.5.0.
- **Auto-updating dependencies.** Audit (pick 4) reports; updates are one package at a time, approved, with the lockfile diff shown. Silent bulk updates break builds and hide supply-chain changes.
- **Executing untrusted code (downloaded scripts, repo post-install hooks) without a sandbox decision.** The sandbox story is still "workspace-scoped + blocklist"; running arbitrary repo code needs the Windows Sandbox work from the competitor report's §8 checklist, which is not in this pack.

---

## 4. Suggested 1.5.0 scope split — what lands first vs what waits

**Wave 1 — 1.5.0 (shippable, local-first, no new credential pattern): 8 features.**
Picks 1, 2, 3, 5, 6, 7, 10, 12. Rationale: every one of these works on a local repo with no new token, no new network service, and no Windows-only capability. They are also the highest daily-use frequency (fix-loop, test-gen, commit, lint, review, multi-file preview, API test, code search). Each is a workflow assembled mostly from tools that already exist, so the new-code surface is small: six new tools (`review-pr`, `read-log`, `lint-run`, `api-request`, `search-code`, `preview-changes` — of which `preview-changes` is a preview renderer, not an executor) plus routine/skill entries for the no-new-tool workflows. Ship gate: all 8 measured on the fixture-repo end-to-end scenarios in §2, `npm test` green, safety-proof tests still passing, docs updated.

**Wave 2 — 1.5.1 (GitHub-write + registry features, needs the token/registry story tight): 4 features.**
Picks 4, 8, 9, 11. Rationale: these need network services (npm registry, GitHub API writes) and the existing `GITHUB_TOKEN`-from-env discipline extended to two new write tools (`github-label-issue`, `git-push`). They are lower daily frequency (audit, release notes, triage, push) and each one touches something outside the user's machine, so they deserve their own release with their own approval-surface review. Drafting (changelog text, triage table) can land in wave 1 as read-only; the write actions wait for wave 2.

**Explicitly after 1.5.0 (design later, not in this pack):** semantic code search, Docker ops, CI failure triage, live DB querying (read-only design), docs generation as a first-class workflow (model + `write-file` already does a draft; the workflow — doc coverage, "update docs when code changed" — is a 1.6.0 candidate), and the GitHub release-creation step of pick 8.

### What "done" looks like for 1.5.0

- 8 wave-1 workflows live, each with a unit test and a fixture-repo end-to-end scenario, all passing.
- `npm test` green; the 15 security-proof tests still passing inside the suite; no safety behaviour changed.
- DevDeck Bench re-run with the same 3B model, recorded in `docs/BENCHMARKS.md` — the generality score is the number to watch, since picks 2, 3, and 7 target exactly the multi-step work it measures.
- No feature in the release notes claims a capability the tests do not prove, and no rival capability is claimed without the citation in §1.
