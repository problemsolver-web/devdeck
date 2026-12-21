# DevDeck rivals harness — benchmarks/rivals/

Run DevDeck against rival open-source agents on **their own**
benchmarks. Research report (Phase 1):
`~/workspace/research_notes/devdeck-all-agents-benchmarks-20261128-1748/report.md`
(§6 shortlist: GAIA, BFCL v4, τ-bench/τ²-bench, Aider polyglot,
Terminal-Bench 2.1 stretch).

## The fairness rule

Every DevDeck number is published as
**DevDeck 1.x + `<model, exact version>` + `<benchmark, exact
version>` + `<harness, exact version>` + cost + date**, and compared
only against a rival number that used the **same model** (or, failing
that, the same benchmark version with the model named and the gap
labelled model-confounded). A blocked run is recorded as blocked —
never as a 0% score. The Demo provider cannot meaningfully run any
benchmark (canned replies); no Demo run is ever presented as a score.

## What this harness is — and the gap it closed in 1.3.0

DevDeck 1.2.0 had **no model tool-calling loop**: the providers
(`src/providers/`) returned text only, and there was no `tool_calls`
handling anywhere in `src/` or `main.js` (verified 2026-11-28).
Tool execution lives in Electron's `main.js` and cannot be imported
in plain Node.

**1.3.0 closed that gap.** The loop is now the shipped native loop,
`src/agent-loop.js` (`DevDeckAgentLoop.runAgentLoop`), and
`lib/agent.js` is a thin harness adapter around it: it builds the
task's schemas and messages, supplies the model client as `chat`
and the DevDeck Executor / BFCL simulator as `execute`, and scores
the loop's steps. The shipped app uses the same loop
(`src/renderer.js` runs it for PC-like requests the regex parser
cannot handle). A score from harness **0.3.0** is therefore
"DevDeck's tool layer + this model + DevDeck's own shipped loop".
The providers gained native tool calling too: with
`options.tools`, `openai.js` / `ollama.js` send native function
definitions and return `{ text, toolCalls, usage }` instead of a
plain string (without tools, the return is a string as before).

So the harness supplies the execution mirror, and the loop is the
product's:

- `lib/agent.js` — harness adapter around the shipped loop
  (`src/agent-loop.js`). **Harness 0.2.0 added a real multi-turn
  loop** (`runMultiTurnTask`): per recorded turn, only that turn's
  function docs are shown (excluded functions removed from every
  turn, missed functions removed from their turn only), and each
  call is executed against the official BFCL simulator
  (`lib/multi_turn_driver.js` + `lib/multi_turn_exec.py`) with the
  result fed back, so later turns see the state earlier calls
  produced. Memory tasks seed the prerequisite conversation as
  history; web_search tasks execute a real (best-effort) search
  backend (`lib/web_search.js`). **Harness 0.3.0 fixed a real
  multi-turn bug found while investigating the 0/8 multi-turn
  score**: the 1.2.0 loop appended each turn's user messages to
  the history AFTER the assistant's replies to them, so later
  turns saw the conversation out of order. History is now carried
  forward in chronological order (the loop returns the full
  transcript; see `lib/agent.js`).
- `lib/model.js` — an OpenAI-compatible client using the SAME
  endpoint/auth/model DevDeck's own `openai.js` / `ollama.js`
  providers use, with native `tools` support. Two modes:
  `function-calling` (native tool_calls) and `json` (model replies
  with `{"tool": …}` / `{"final": …}`).
- `lib/executor.js` — executes a tool call through the REAL DevDeck
  modules: `tools.validateArgs`, `policy.checkAllowed` /
  `categoryForAction`, `injection-scan`, `redact`, `checkpoints`,
  `data-tools`. The file/git case bodies mirror `main.js`
  `runPcAction` faithfully (same allowlists, caps, error strings);
  the shipped app is the authority if the mirror ever diverges.
  Approvals: categories set to `ask` are auto-approved in benchmark
  mode (no human in the loop) and **every decision is recorded** in
  the result log; `deny` still refuses. `run-command` is never
  executed by the harness.
- `lib/scorers.js` — GAIA exact-match (faithful to the official
  grader), BFCL-style arg comparison (the OFFICIAL grade is
  `bfcl evaluate`), Aider test-suite pass, τ-bench deferred to the
  official tau2 checker.
- `lib/loaders.js` — task loaders. Each returns `ready` or `blocked`
  with the exact reason; a blocked loader is a fact about the
  machine, not a score.

## Usage

```bash
# No key needed — validates plumbing only, no model call:
npm run benchmark:rivals -- --benchmark fixtures --dry-run
npm run benchmark:rivals -- --benchmark bfcl --dry-run

# Real run (needs a key or Ollama — see below):
npm run benchmark:rivals -- --benchmark bfcl --limit 200
npm run benchmark:rivals -- --benchmark gaia --limit 165 --mode json
npm run benchmark:rivals -- --benchmark aider --limit 225
npm run benchmark:rivals -- --benchmark tau --limit 50

# --spread: round-robin across BFCL categories. WITHOUT it, --limit 200
# takes the first 200 rows in file order — all irrelevance tasks and
# nothing else. With it, the 200 cover all 19 categories (~10 each).
npm run benchmark:rivals -- --benchmark bfcl --limit 200 --spread

# Raw-model control — same model, same schemas, same scoring, but NO
# DevDeck prompt, pipeline, or executor (neutral system prompt only).
# Single-turn tasks only; multi-turn/memory/web_search are skipped,
# not failed. Compare its score over the same single-turn subset:
npm run benchmark:rivals -- --benchmark bfcl --limit 200 --spread --control raw

# --max-steps N / --max-steps-per-turn N: step caps (defaults 15 / 8).
# On slow local CPU models a lost model can burn 12+ min looping to
# the 15-step cap on ONE task (observed: live_multiple_0, 732 s,
# 15 calls, still no answer). Capping bounds wall-clock time; BFCL
# tasks are designed for 1–3 calls, so a model that has not answered
# after the cap is lost, not cut short. The caps used are recorded
# in the results file. A frontier-model run should use the defaults.
npm run benchmark:rivals -- --benchmark bfcl --limit 40 --spread --max-steps 6 --max-steps-per-turn 4
```

Results: `benchmarks/results/rivals-<date>.json` (or
`rivals-<date>-<label>.json` with `--label`). Exit codes: 0 = all
pass, 1 = some fail, 2 = blocked (no model configured or no data —
no score file is written).

## Local models via Ollama (unblocked 2026-11-28)

Ollama 0.40.19 is installed (`ollama.com/install.sh`, HTTPS,
verified against the official site; `zstd` was installed first
via apt). The stock `ollama pull` does NOT work in this VM: its
Go client fails the TLS handshake through the TLS-intercepting
egress proxy (`tls: first record does not look like a TLS
handshake`, verified with two models). The workaround that
works: fetch the model layer blob with `curl` (which honours
the proxy + `SSL_CERT_FILE` CA bundle), verify its SHA-256
against the registry manifest, then `ollama create <name> -f
Modelfile` with `FROM <local .gguf path>` and the ChatML
template. Models installed this way (2026-11-28):

- `qwen2.5:7b-instruct` — 4.7 GB Q4_K_M, SHA-256 verified.
- `qwen2.5:3b-instruct` — 1.9 GB Q4_K_M, SHA-256 verified.

Root `/` is only 7.5 GB, so Ollama's model store was moved:
`OLLAMA_MODELS=~/.ollama/models` (132 GB free there).
The GGUF sources are kept at `~/workspace/.ollama-models/`.
**Context size:** the 3B model was recreated with
`PARAMETER num_ctx 8192` (default 4096 fails multi-turn BFCL
prompts, ~5,896 tokens, with HTTP 400). The 7B still has 4096
ctx — 8192 on the 7B risks OOM on this 7 GB box.

**Overlay resets (2026-11-28/29, three times):** the VM's root
filesystem reset wipes `/usr/local/bin/ollama`, `/tmp`, and the
systemd unit. `/home` survives (model store, GGUFs, installer
script at `~/.ollama-install.sh`). After a reset:
re-run the installer script, then `systemctl stop ollama;
systemctl disable ollama` (the unit serves the default empty
store) and start the server manually with
`OLLAMA_MODELS=~/.ollama/models ollama serve`.
The OS replay restores `zstd` automatically. Logs for scored
runs live in `~/`, not `/tmp`, so they survive.

**First scored runs (2026-11-28/29):** BFCL v4, 40-task spread,
`qwen2.5:3b-instruct`, caps 6/4 — DevDeck harness **10/38
(26.3%)**, raw-model control **15/26 (57.7%)**; on the 26 tasks
both scored, harness 8/26 vs control 15/26 — the DevDeck layer
cost ~27 points on shared single-turn tasks with this 3B model,
while adding multi-turn/memory/web_search coverage the control
cannot run (memory 2/2, multi-turn 0/8, web_search 0/2). Full
breakdown in `docs/BENCHMARKS.md`. Results:
`benchmarks/results/rivals-2026-11-28-bfcl40-3b.json` and
`benchmarks/results/rivals-2026-11-29-bfcl40-3b-raw-control.json`.
A 200-task run was measured at ~6 min/task (~20 h) — not
feasible on this box; 40 tasks is the completable size.

**1.3.0 loop fixes (2026-11-29) — the verdict above is what they
answer.** The shipped native loop (`src/agent-loop.js`, harness
0.3.0) adds, each with a regression test in `tests/v1.3.test.js`:
(1) a repeat-call circuit breaker — a 2nd identical call gets the
cached result instead of re-executing, a 3rd stops the loop with
`repeat-call circuit breaker tripped` (the 1.2.0 failure mode was
15 tasks looping to the step cap on identical repeats);
(2) a same-tool streak nudge at 3 consecutive calls (warning only
— legitimate tasks repeat a tool with different args);
(3) an irrelevance rule in the system prompt plus a guard that
never executes a call naming a tool outside the offered list;
(4) a prompt token diet — tool results fed back are truncated
(default 4,000 chars) and old tool results compact when the
conversation passes 12,000 chars; (5) a multi-turn history-order
fix (turn user messages now precede the assistant's replies to
them — 1.2.0 had them backwards, which likely contributed to the
0/8 multi-turn score). The 1.3.0 re-run (same 40 tasks, same
model, same caps 6/4, plus a fresh raw control) is recorded in
`docs/BENCHMARKS.md` when it lands.

CPU reality (2026-11-28, measured): this VM has ~1.2 usable
CPU cores for inference. A 7B call on a long BFCL prompt takes
70–200 s and can exceed the harness's 120 s per-call timeout
(`DEVDECK_MODEL_TIMEOUT_MS` overrides it, default 120000); a
3B call takes ~20 s on a short prompt and ~175 s on a
very-long-prompt task. A 200-task spread run is therefore
several hours on this box — run it in the background, and do
NOT run two scored runs at once: two models swap in/out of
7 GB RAM and kill each other's servers, and two runs on the
same model halve each other's speed.

## What each benchmark needs

| Benchmark | Model | Data | Status in this VM (2026-11-28) |
|---|---|---|---|
| BFCL v4 | `DEVDECK_MODEL_API_KEY` or Ollama | bundled in the `bfcl-eval` PyPI package (20 `BFCL_v4_*.json` files + `possible_answer/` ground truth; 4,696 tasks, **4,680 supported by harness 0.2.0** — multi-turn 800, memory 155, web_search 100 and 4 live_irrelevance rows with no function list are all supported now; only live_relevance 16 are skipped, never failed, because the bundle has no ground truth for them) | **READY — data present.** Install: `pip install bfcl-eval` (~3 GB, mostly torch) + `pip install soundfile` (undeclared qwen-agent dep the `bfcl` CLI needs). **Blocked only on a model key** (or Ollama). |
| GAIA (HAL validation, 165) | key or Ollama | gated HF dataset | **Blocked on data.** Unauthenticated download returns HTTP 401 (verified). Needs HF account + accepted terms + `HF_TOKEN`. |
| τ-bench / τ²-bench | key (agent + user-simulator) | `TAU2_DIR` checkout | **Blocked on data.** Not on PyPI (`pip install tau2-bench`: no matching distribution, verified). Needs a git clone — blocked here. |
| Aider polyglot (225) | key | `AIDER_BENCH_DIR` (exercises.json) | **Blocked on data.** `aider-chat` installs from PyPI (verified), but the 225 Exercism exercises are fetched by the aider benchmark scripts, which need a key. |
| Terminal-Bench 2.1 | key | Docker + ~100 GB | **Not runnable here.** No Docker installed; Phase 2 does not install it. |

Model env vars (see `config.json`): `DEVDECK_MODEL_PROVIDER`
(openai|ollama), `DEVDECK_MODEL`, `DEVDECK_MODEL_API_KEY` (or
`OPENAI_API_KEY`), `DEVDECK_MODEL_BASE_URL`,
`DEVDECK_PRICE_INPUT_PER_1M` / `DEVDECK_PRICE_OUTPUT_PER_1M`
(optional — cost is `null` unless prices are supplied; DevDeck's
router has no per-model price table, so the harness never invents a
price). The key is never logged or written to a results file.

## What is blocked, and on what exactly (2026-11-28)

1. **No model API key on file.** The single gating item for the
   whole shortlist. Provide one `DEVDECK_MODEL_API_KEY` and BFCL
   can run immediately (its data is already here — see below).
   GAIA / τ-bench / Aider still need their data too.
2. **No capable local model.** Ollama is not reachable at
   127.0.0.1:11434 (verified). `ollama serve` + `ollama pull
   llama3.1` (or a stronger local model) would unblock the
   no-key path.
3. **GitHub git protocol blocked in this VM.** `git clone
   https://github.com/…` fails ("could not read Username…"),
   `raw.githubusercontent.com` returns 404, the BFCL repo page
   returns 404 through the proxy — while `github.com` root returns
   200 and PyPI works. This blocks tau2-bench and any repo clone.
   Workaround: clone on a machine with GitHub access and copy the
   directory in, or set the `*_DIR` env vars. (It does NOT block
   BFCL: the data is bundled in the PyPI package — see below.)
4. **GAIA gated.** Needs a Hugging Face account that accepted the
   GAIA terms + `HF_TOKEN`.
5. **No Docker.** Terminal-Bench and SWE-bench stay out of reach
   until a Docker-capable machine is arranged. Not installed as
   part of Phase 2.
6. **`/tmp` is a 512 MB tmpfs.** Python package installs that stage
   large wheels there fail with "No space left on device" (BFCL's
   install pulls ~3 GB, mostly torch). Use
   `TMPDIR=$HOME/workspace/.bench-tmp` and a venv under `$HOME`
   (144 GB free) — that is how the `bfcl-eval` install was done.

### Correction (2026-11-28, after the first Phase 2 report): BFCL data is NOT blocked

The first Phase 2 report said BFCL data was blocked because it
"lives in the GitHub repo". That was wrong. The `bfcl-eval`
2026.3.23 PyPI package **bundles the v4 data**: 20
`BFCL_v4_*.json` files (JSONL) + `possible_answer/` ground truth,
**4,696 tasks**, verified by loading them through the harness
loader (`loaders.load('bfcl', 5000)` → 4,696 tasks, every one with
a prompt). The full install took ~21 minutes and ~3 GB
(`~/workspace/.bench-venv`, `bfcl --help` works after an extra
`pip install soundfile` — an undeclared qwen-agent dependency
the CLI imports). The loader reads the bundled data directly and
also accepts `BFCL_DATA_DIR`. What the bundled data does NOT
cover: live_relevance (16 tasks) has no ground-truth file at all —
those load as unsupported/skipped (never failed), and the official
`bfcl evaluate` grades them. Supported by harness 0.2.0:
**4,680 tasks** (was 3,637 in 0.1.0). The change: multi-turn (800)
now runs a real loop against the official BFCL Python simulator
(state persists across turns in one process; `excluded_function`
removed from every turn, `missed_function` removed from its turn
only — its keys are 1-based turn numbers, verified against the
ground truth); memory (155) seeds the whole prerequisite
conversation chain for the scenario before the scored question and
is scored by contains-match against the acceptable answers;
web_search (100) has ground-truth answers in the bundle and a
best-effort live search backend (DuckDuckGo Lite + URL fetch —
which this VM's proxy blocks, so here it degrades to
recorded-with-an-honest-error, never invented results); the 4
live_irrelevance rows with no function list are supported as
genuine no-call tasks. The report's 5,088-case figure
for v4 differs from the bundled 4,696 — the difference is not
explained by the package and is recorded here rather than
papered over.

### Harness 0.2.0 also fixed (verified against the bundled data)

- **Schema conversion was silently wrong.** `bfclParamsToJsonSchema`
  passed Python type names straight through: `float` (1,627
  occurrences), `tuple` (66), `any` (196), `HashMap`, `String`,
  `ArrayList`, `long`, `Array`, `double`, `Boolean` are not valid
  JSON Schema types, nested dict properties (647) and array item
  types (1,055) were dropped. The converter now maps every observed
  name (`float`→`number`, `tuple`→`array`, `any`→no type, …),
  recurses into nested objects/arrays, and keeps enums, defaults
  and formats. Verified by a test that converts every parameter in
  the bundle. This is the code path that determines BFCL accuracy,
  so it had to be right before any scored run.
- **Ground-truth call strings parse.** All 4,625 multi-turn
  ground-truth calls parse and round-trip (parse → resolve
  positional args via the function doc → format → parse). The
  parser is quote-aware; a naive comma split corrupts arguments
  that contain commas inside strings.
- **A deferred score was recorded as a failure.** `scoreTask` used
  `task.expected || {}`, which turned a null ground truth
  (live_relevance) into an empty object that the scorer read as
  "call nothing" — a pass or fail either way, never a deferral.
  The runner now records deferred scores as skipped.

## Targets (from the research report — do not edit without a source)

- GAIA HAL validation: **74.55%** (HAL Generalist Agent + Claude
  Sonnet 4.5, 12 Mar 2026).
- BFCL v4: **match** the raw model's own score (Claude Opus 4.5 FC
  77.47%, board 12 Apr 2026) — DevDeck cannot "beat" BFCL; matching
  the model proves the tool layer does not degrade it.
- τ²-bench overall: **87.9%** (Qwen3.5-397B-A17B, Feb–Mar 2026).
- Aider polyglot: **88.0%** (GPT-5 high, 23 Aug 2025) — honest
  comparison is DevDeck + Model X vs the same model in Aider's
  scaffold.
- Terminal-Bench 2.1: rival band goose 54.3% / OpenHands 51.9% /
  OpenCode 51.7% (TB 2.0).
