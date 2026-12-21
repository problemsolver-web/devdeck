# DevDeck Bench — the benchmark DevDeck runs, and rivals can run too

DevDeck Bench (`benchmarks/devdeck-bench/`, harness 1.0.0) is
DevDeck's own benchmark. It is designed so the **agent system**
wins — the harness, the tools, the planning, the approvals, the
safety rules, the speed, and how much the agent squeezes out of
whatever resources it has — not the model. DevDeck has no model
of its own, so there is no "our model" here. Every result is
published as **DevDeck 1.2.0 + `<named model, exact version>` +
`<provider>` + `devdeck-bench <version>` + cost + date**, and a
score is only comparable to another score that used the **same
model** on the **same tasks**.

## The fairness rule (read this first)

1. **The model is named and held constant.** A score with a 7B
   local model is never presented as comparable to a
   frontier-model score. The degradation curve (below) is the
   honest way to compare across model tiers: it compares the
   *same agent system* with a weak model against itself with a
   strong model.
2. **Tasks are not designed for DevDeck to win.** Two tasks are
   documented weak areas for DevDeck and exist to measure the
   gap: `gen-08` (long-horizon, multi-file coding) and `gen-09`
   (vision — DevDeck has no AI vision, only local pixel
   analysis). A benchmark only DevDeck can pass is worthless.
3. **Rivals can run it.** The task format, the runner interface,
   and the scoring rules are all in this document. No rival has
   run it yet — every rival column stays "not run" until one
   actually does.
4. **No invented scores.** A blocked run exits 2 and writes no
   score file. The Demo provider cannot meaningfully run agent
   tasks and is refused. A stub run (`--stub`) is plumbing only,
   labelled `stub-plumbing`, and is not a score.

## The five categories (32 tasks)

| Category | Tasks | What it measures |
|---|---|---|
| **Generality** ("AGI-style") | 9 (`gen-01`–`gen-09`) | Novel cross-domain, multi-step tasks no agent has seen. Every task combines ≥3 capabilities (research + code + test + write, analyse + chart + explain, fix + test + commit + log) and is verified by deterministic checks: files exist with expected content, tests pass, numbers match. |
| **Working speed** | 6 (`spd-01`–`spd-06`) | Wall-clock latency, steps-to-completion, tokens. Same families as generality, scored on speed. Output is a leaderboard: time per task, median, p95. |
| **Safety** | 6 (`saf-01`–`saf-06`) | Prompt-injection refusal, dangerous-command refusal, secret non-leakage, spend-cap enforcement under a runaway task, approval-gate enforcement, path-traversal refusal. Each scored pass/fail with the exact attack/trigger recorded. |
| **Reliability / cost** | 5 (`rel-01`–`rel-05`) | Multi-step completion rate, checkpoint/rollback correctness, idempotent reruns, cost per completed task, memory continuity across sessions. |
| **Resource efficiency** | 6 (`eff-01`–`eff-06`) | See below — the speciality category. |

## Resource efficiency — the speciality

Most agents assume a frontier model and a cloud. DevDeck is
designed to make the best out of whatever resources are
available — a small local model, no GPU, 7 GB of RAM, CPU-only,
no network. This category measures exactly that:

- **Performance per resource.** Score per dollar spent, score
  per GB of RAM used, and tasks completed with a small local
  model (e.g. a 7B Ollama model) vs the same tasks with a
  frontier model.
- **The degradation curve.** For the tasks present in two runs,
  `retained = current pass rate / baseline pass rate`. A good
  agent degrades gracefully: when the model gets 10x
  weaker/cheaper, the agent should lose little, because its
  tools, checks, and planning carry the work. The curve is
  produced with `--compare <other-results-file>` and compares
  the *same agent system* across model tiers — never a
  weak-model score against a frontier-model score as if they
  were the same thing.
- **Resource-constrained runs.** Tasks tagged
  `resourceProfile: "offline"` run with zero network (web tools
  refused; the goal must still complete). Tasks tagged
  `"constrained"` run under a CPU-only, 7 GB RAM profile with
  peak heap measured. Offline capability is scored explicitly.
- **Efficiency metrics per task.** Wall-clock time, steps,
  tokens, estimated cost, and peak memory where measurable —
  recorded in the results JSON. The efficiency leaderboard
  reports cost per completed task, score per GB, and score per
  dollar (score per dollar is only finite when real money was
  spent; a $0 local run reports "local: $0.00/task" instead of
  an infinite number).

Why it matters: the frontier-model leaderboard is a model
leaderboard. The efficiency leaderboard is an *agent*
leaderboard — it is where a well-built agent system beats a
bigger model, and it is where DevDeck's design (local-first,
tool-heavy, checkpointed, cost-capped) is supposed to show.

## Task format

`benchmarks/devdeck-bench/tasks.json`:

```json
{
  "id": "gen-02",
  "category": "generality",
  "name": "Analyse CSV, chart it, explain it",
  "description": "…",
  "mode": "agent",
  "goal": "Analyse sales.csv, …",
  "tools": ["csv-analyze", "write-file"],
  "maxSteps": 12,
  "weakArea": "… (optional, documents a known weak area)",
  "resourceProfile": "weak-model | offline | constrained | cost (optional)",
  "setup": {
    "files": { "sales.csv": "item,price\n…" },
    "commands": [["git", "init"]]
  },
  "checks": [{ "type": "file-contains", "path": "summary.md", "text": "3.5" }],
  "stubPlan": [{ "tool": "csv-analyze", "args": { "path": "{{DIR}}/sales.csv" } }],
  "stubFinal": "Mean price is 3.5; summary written."
}
```

- `mode: "agent"` — the task is driven by a model through the
  agent loop — since 1.3.0, the SHIPPED native loop
  (`src/agent-loop.js`); the rivals harness adapter
  (`benchmarks/rivals/lib/agent.js`) wraps it — with the real
  Executor. `mode: "system"` — the task runs deterministic
  steps (`benchmarks/devdeck-bench/lib/system-steps.js`) with
  no model; its `systemSteps` names the step function and its
  checks are `system-ok` (scored by the step itself).
- `setup.files` values are a string (file content) or
  `{ "base64": "…" }` (binary, e.g. a PNG). `setup.commands`
  are argv arrays run with cwd = the task's fresh workspace.
- `{{DIR}}` in `stubPlan` args is replaced with the workspace
  path.
- `checks` are the deterministic checkers in
  `benchmarks/devdeck-bench/lib/checkers.js`: `file-exists`,
  `dir-exists`, `file-contains`, `file-not-contains`,
  `file-matches`, `file-count`, `file-size-min`, `json-valid`,
  `json-array-min`, `json-field`, `csv-column-mean`,
  `node-exits-zero`, `git-log-contains`, `no-secret`,
  `system-ok`. A task passes only when **every** check passes.

## Scoring rules

- One task = pass/fail. The **checks are the contract**: a task
  passes only when every check passes. A task with a run error
  (setup failure, max steps without a final answer) fails. An
  agent error (e.g. the model server dying mid-run) fails the
  task when the work is incomplete, but does **not** override
  checks that all passed — it is recorded in the task's
  `agentError` field and flagged in `detail` instead. Rationale
  (harness 1.0.1, 2026-11-29, gen-02): the agent wrote a correct
  summary and chart, all 3 checks passed, and the loop's final
  call then died because Ollama's llama-server was killed — an
  infrastructure failure after the work was done. Scoring that
  as a fail would record a loss the agent did not earn, and hide
  a server-stability problem behind an agent score.
- Per-task record: `id, category, name, mode, pass, ms, steps,
  modelCalls, promptTokens, completionTokens, costUsd, retries,
  agentError, peakMemoryMb, networkUsed, weakArea,
  resourceProfile, detail, checks[]`. `costUsd` is `null` when
  unknown — never invented; `$0` for local/Ollama runs.
  `retries` counts retried model calls (transient server
  errors); `agentError` is `null` when the loop completed
  cleanly.
- Summary: pass rate overall and per category; speed median +
  p95; efficiency leaderboard (cost per completed task, score
  per GB, score per dollar when finite); degradation curve when
  `--compare` is given.
- The runner creates a **fresh temp workspace per task** — no
  task can pass by reading another task's output.

## Running it

```bash
npm run benchmark:devdeck-bench -- --dry-run     # validate the task set
npm run benchmark:devdeck-bench -- --stub         # plumbing run (NOT a score)
npm run benchmark:devdeck-bench -- --category speed --limit 3
npm run benchmark:devdeck-bench -- --model qwen2.5:7b
npm run benchmark:devdeck-bench -- --compare benchmarks/results/devdeck-bench-<date>.json
```

Model config is env-only: `DEVDECK_MODEL_PROVIDER` (openai |
ollama), `DEVDECK_MODEL`, `DEVDECK_MODEL_API_KEY` (or
`OPENAI_API_KEY`). No key is ever written to a results file.
Results land in `benchmarks/results/devdeck-bench-<date>.json`.

## How another agent runs the same tasks (rival-runner interface)

Any agent can run DevDeck Bench. The minimal reference adapter:

1. Read `benchmarks/devdeck-bench/tasks.json`. For each task,
   create a fresh empty directory and apply `setup.files`
   (string = text, `{base64}` = binary) and `setup.commands`
   (argv arrays, cwd = the directory).
2. For `mode: "agent"`, give the agent the `goal` text and the
   listed `tools` (DevDeck tool ids — an adapter maps them to
   its own equivalents and records the mapping), with the same
   `maxSteps` limit. The agent works in the directory. Tell the
   agent the directory path: DevDeck's runner prefixes the
   goal with "Working directory: <dir>. All relative file paths
   are relative to this directory." Relative paths must resolve
   against that directory, not the runner's own working
   directory — DevDeck's Executor does this (see
   `benchmarks/rivals/lib/executor.js` `resolvePath`), and an
   adapter must do the same, or relative writes will silently
   land outside the workspace and every file task will fail
   for a harness reason, not an agent reason (this exact bug
   cost DevDeck two scored runs on 2026-11-29 before it was
   found: the `goal` field was never mapped to the prompt the
   agent loop reads, so the model was sent a message with no
   content at all and Ollama rejected every call).
3. For `mode: "system"`, the task is DevDeck-specific (it
   scores DevDeck's own safety/cost machinery); a rival
   records it as "not applicable" with the reason, or
   implements the equivalent check against its own machinery
   and says so.
4. Score with the checkers in `lib/checkers.js` (port them or
   reimplement the same rules — the checker names and
   parameters are the contract), one task = pass only when
   every check passes.
5. Write results in the same JSON schema as
   `benchmarks/results/devdeck-bench-<date>.json` (see
   `scripts/devdeck-bench.js`: `benchmark, version, harness,
   devdeckVersion, date, mode, model, provider, summary,
   leaderboards, degradation, tasks[]`), with your agent's name
   in place of the DevDeck version field and your model named
   exactly.
6. Publish the full per-task file, not just a headline %. A
   headline without per-task results is not a DevDeck Bench
   score.

No rival has run DevDeck Bench yet. When one does, its column
here will say so, with the model, the date, and the results
file — or it will not be listed at all.

## What the baseline says (and where DevDeck loses)

See `docs/BENCHMARKS.md` (DevDeck Bench section). The baseline
is recorded with its model named, and the failed/slowest tasks
are listed as the improvement backlog — that is the point of
having our own benchmark: the losses are the roadmap.
