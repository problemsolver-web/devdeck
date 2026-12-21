# DevDeck developer workflows — 1.5.0 (Wave 1)

The eight daily developer workflows from `docs/DEV-FEATURES-PACK.md`
§2, as shipped in 1.5.0. Each entry names the user flow, the tools
that execute it, the approval gate, and the test that proves it.
Nothing here works by the model "just knowing" — a workflow is only
in this file if the tools, the gate, and the test all exist.

Wave 2 (picks 4, 8, 9, 11 — dependency audit, changelog/release
drafting as a write, issue triage writes, stash/push) is 1.5.1, not
here. What is deliberately NOT built is in the design doc §3.

## 1. PR code review — `review-pr`

User: "review PR #42 in owner/repo". Deck fetches the diff with
`review-pr` (new tool, `src/pr-review.js`): the diff is parsed into
per-file hunks with old/new line numbers, and the model reviews
against that structure. Findings are grouped by severity
(blocking / should-fix / nit); a finding only counts if it cites a
line the PR actually added (`validateFindings` in `src/pr-review.js`
checks that — a finding about untouched code is reported invalid,
never silently dropped or upgraded). Posting a review comment uses
the existing `github-comment-issue`: one approval per post, exact
comment text shown first. The review never approves or merges a PR —
no merge tool exists.

Needs: network + `GITHUB_TOKEN` env var for private repos (public
reads work without a token; posting always needs one).
Test: `tests/v1.5.test.js` — parseDiff on a fixture diff,
validateFindings grouping, assembleReview against a stub GitHub
server asserting exactly one GET and zero POSTs.

## 2. Test generation + run-until-green — built-in skill

User: "write tests for src/foo.js". No new tool — the flow is the
built-in skill "Generate tests (run until green)" (`src/renderer.js`
BUILTIN_SKILLS) assembling existing tools: `read-file` /
`search-code` for the target and its usages, `detectTestStyle`
(`src/dev-workflows.js`) for the project's framework (`node:test`,
jest, vitest, pytest, or a custom script — a wrapper script is
reported as its literal command, never guessed), `write-file`
(checkpoint first, approval required) for the test file, then
`run-tests`, and on failure `apply-patch` + re-run, up to 3
attempts. The loop is the 1.4.0 plan-then-execute mode reused:
plan (files to write) → execute → verify (`run-tests`) → retry.

Safety: touching source files needs a separate explicit instruction
("fix the code too") and its own approval. The loop never weakens
assertions to pass: `assertionsWeakened` (`src/dev-workflows.js`)
counts assertion calls before/after a test patch, and a patch that
lowers the count is refused — the loop reports "tests fail, here is
the output" instead of deleting assertions.
Test: `tests/v1.5.test.js` — style detection fixtures, the
assertion guard, and a fixture-repo end-to-end (generated tests go
green on good code, red on a deliberately broken implementation).

## 3. Error diagnosis + fix loop — `read-log`

User pastes a stack trace, or says "fix the error in logs/app.log"
(or "the last test run failed"). Deck reads the log with `read-log`
(new tool): the tail of a text file (default 100 lines, max 1000,
file ≤200 KB) plus `extractFileRefs` (`src/data-tools.js`), which
pulls file:line references out of the trace. It reads those files,
explains the cause in one paragraph, and proposes a patch via
`apply-patch` (checkpoint first, approval required). After applying,
it runs `run-tests` (or the project's failing command) to verify.
One retry with a corrected approach, then it stops and reports.

Safety: reading logs is low-risk — but logs are untrusted input,
so the content is injection-scanned like any file read and the
warning rides along with the result. The patch is approval-required
with the diff shown; the verify command runs only the project's own
test command.
Test: `tests/v1.5.test.js` — tail + ref extraction units, and a
fixture-repo end-to-end (log tail → refs → patch → tests green →
checkpoint restores the original file).

## 5. Lint / format — `lint-run`

User: "lint this" / "format the code". Deck detects the project's
linter/formatter from its config (`detectLinter`,
`src/dev-workflows.js`: ESLint, Prettier, Ruff, Black, flake8,
gofmt — priority ESLint > Ruff > flake8 > Prettier > Black > gofmt)
and runs it through `lint-run` (new tool): the binary named in the
project config, `--check`-style flags for lint, write flags only in
format mode, 60 s timeout. A linter that exits non-zero because it
found violations is a result, not a failure — the output comes back
with the exit code. If no linter is configured, Deck says so and
does not invent one or install one; if the binary is missing, the
error says so honestly.

Safety: format mode snapshots a checkpoint of up to 20 files the
linter may rewrite first, so the whole format can be undone. The
tool asks for approval in both modes: the same tool can rewrite
files in format mode, so the approval card shows the exact command
and mode (the run-tests precedent — code execution always asks).
This is a deliberate deviation from the design doc's "lint needs no
approval" line, recorded here and in the tool description.
Test: `tests/v1.5.test.js` — config detection fixtures, exact
command tables for every linter/mode, and an end-to-end run against
a fake `eslint` binary (non-zero exit is a result; a missing binary
is an honest ENOENT error).

## 6. Commit-message generation — built-in skill

User: "commit this" (or "what should I call this commit?"). No new
tool — the flow is the built-in skill "Draft a commit message"
assembling existing tools: `git-diff` (stat) and `git-log` (recent
subjects for style), `suggestCommitScope` / `suggestCommitType` /
`formatCommitMessage` (`src/dev-workflows.js`) for the draft, then
the existing `git-commit` (its own approval gate, message max 500
chars). The draft is a conventional-commit subject
(`feat: …`, `fix: …`, `docs: …`, …) under 100 chars, scope from
the touched folder; a subject over 100 chars is refused, not
silently truncated. The type suggestion cannot know feat vs fix
from paths alone — it returns `feat` as the documented default and
says so, so the model overrides it with `fix` when the change
fixes a bug. Drafting never stages or commits anything; the user
sees the exact message and approves it first.
Test: `tests/v1.5.test.js` — scope/type/format units, and a
fixture-repo end-to-end (staged change → draft → commit →
`git log` shows the exact approved message).

## 7. Multi-file edits with preview — `preview-changes`

User: "rename X to Y across the project" / any multi-file change.
Deck first runs in Plan mode: `preview-changes` (new tool,
`src/dev-workflows.js` `assemblePreview`) assembles the whole
change set as one preview — the unified diff per file — and
dry-runs each patch against the real file with the built-in
applier, so a patch whose context does not match is marked
invalid before anything is shown. The user approves the batch (or
individual files); Deck applies each file with `apply-patch`
(checkpoint per file, each approval-gated), runs `run-tests` to
verify, and reports per-file applied/failed. A failed patch stops
the batch and reports which files were already applied. A single
"undo this change" restores every checkpoint from the batch. This
is the 1.4.0 plan-then-execute mode applied to edits.
Test: `tests/v1.5.test.js` — preview validation on a 3-file
fixture, and a fixture-repo end-to-end (rename across 3 files,
verify all 3 changed, tests green, then undo and verify all 3
restored).

## 10. API testing with history — `api-request`

User: "GET https://api.example.com/users" / "POST to this endpoint
with this JSON". Deck sends the request through `api-request` (new
tool, `src/api-request.js`): method GET/POST/PUT/PATCH/DELETE,
URL on the user's web allowlist (same rule as `web-fetch` — no IP
literals, no localhost), body ≤100 KB, 30 s timeout, response
≤200 KB. An HTTP error status (404, 500…) is a legitimate API
answer and comes back as data with its status, not as a failure;
only a network failure throws. The request is saved to a local
history file (`.devdeck/api-history.json` in the first allowed
folder, newest last, capped at 50) so "run the last request again"
and "show my API history" work — the history file is plain JSON
the model reads with `read-file` and replays with `api-request`.

Safety: every request is approval-required (a GET too, because the
URL may carry sensitive query params). Auth headers
(`Authorization`, `Cookie`, `X-Api-Key`, …) are redacted from the
history file and from the log; token-shaped values in a recorded
body are scrubbed the same way. History is local only, never
synced.
Test: `tests/v1.5.test.js` — redaction units, the 50-entry cap,
and a stub-HTTP-server end-to-end (GET and POST round-trip, 404 as
data, replay from the recorded entry).

## 12. Code search upgrade — `search-code`

User: "where is `calculateTotal` defined?" / "find all TODOs in
src". Deck searches with `search-code` (new tool): a regex over
text files ≤100 KB, context lines (±3 by default, max 10),
file-type filters (e.g. only `.js`/`.py`), max 200 matches,
returning file + line + matching snippet. This replaces the
substring-only `search-content` for code (which stays for plain-text
notes). Semantic search is explicitly NOT in this release — it
needs an embeddings index and a local model, a separate project.

Safety: read-only, no approval. Regexes run per line with a
10-second wall-clock budget across the whole search; lines over
10,000 chars are skipped, not matched (a pathological pattern on
one giant line is the way a regex search hangs — the skip is
reported in the result). That bounds the damage; it does not prove
a pattern is safe.
Test: `tests/v1.5.test.js` — regex + context + line-number units,
long-line skip, and a fixture-repo end-to-end (definition + call
sites with correct lines, file-type filter, 200-match cap).

## The breaker exemption (1.5.0)

The 1.3.0 repeat-call circuit breaker trips on the 3rd identical
tool call. That is right for pure tools (a calculator answer does
not change), and it cost 1.4.0 three parallel BFCL tasks. But the
developer tools' results depend on mutable state: a test run after
a fix, a log tail after new output, a search after an edit, an API
replay. Caching those results would be stale and tripping on them
would kill the workflow, so `run-tests` and the six new tools skip
the breaker entirely (`REPEATABLE_TOOLS` in `src/agent-loop.js`):
every repeat executes fresh and is recorded as a step, and the
step cap is the backstop for a model that loops on them. Pure tools
keep the breaker. Tested in `tests/v1.5.test.js`: `run-tests` 3×
identical executes 3 times with no trip; `calculator` 3× identical
still trips.
