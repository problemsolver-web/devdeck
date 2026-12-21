# DevDeck benchmarks — 1.8.0

**1.8.0 note:** this release is a visual redesign only; it adds no new
scored runs of its own. The 1.6.0 numbers below still stand for the
local 3B model (BFCL 15/38, DevDeck Bench 26/32).

**Gemini program (December 2026, complete — all chunks merged and
verified, task-ID unions exact, no duplicates):** on the same
40-task BFCL v4 spread, DevDeck + Gemini scored **19/38** (2
skipped), up from 15/38 on the local 3B. Raw Gemini alone scored
19/26; on the 26 tasks both legs scored, the harness was 17/26 vs
raw 19/26 — the tool layer cost exactly 2 tasks and gained none.
Multi-turn stayed 0/8 recorded (0/7 genuine; one task was a Gemini
503, footnoted, not a model miss). DevDeck Bench with Gemini is
**32/32** — generality 9/9, safety 6/6, speed 6/6, reliability 5/5,
resource-efficiency 6/6 — up from 26/32 on the local 3B. That is a
perfect score on DevDeck's own bench, so discount it for home-field
advantage. A 40-task spread is not comparable to published full-set
BFCL overalls, and no published BFCL v4 score exists for this
Gemini model.

Honest numbers only. Rival numbers come **only** from the research
report `~/workspace/research_notes/devdeck-vs-opensource-ai-agents-20261128-1244/report.md`
(researched 28 November 2026, late-Nov 2026 snapshot). DevDeck
numbers come from this repo's own harness, run in this VM on
2026-11-28. Nothing here was measured on official SWE-bench, and
nothing here claims DevDeck beats a rival on a benchmark DevDeck
has never run.

## Phase 2 status — rivals harness (2026-11-28, harness 0.1.0; coverage raised in harness 0.2.0, 2026-11-29)

The rivals harness is built and verified: `benchmarks/rivals/`
(runner `scripts/rivals-run.js`, `npm run benchmark:rivals`).
Design and full status: `benchmarks/rivals/README.md`.

**What ran with real numbers: nothing yet — and that is the honest
result.** No rival benchmark has been scored, because every path to
a score is blocked on one of the items below. The harness refuses
to fake it: a blocked run exits 2 and writes **no** score file, and
no run was ever made with the Demo provider (canned replies cannot
meaningfully run a benchmark).

| Check (2026-11-28) | Result |
|---|---|
| Ollama at 127.0.0.1:11434 | **Unreachable** — no server, no models. `ollama serve` + `ollama pull <model>` would unblock the no-key path. |
| Docker | **Not installed.** Terminal-Bench and SWE-bench stay out of reach until a Docker-capable machine is arranged. Not installed in Phase 2. |
| GAIA validation set download | **Blocked.** Dataset `gaia-benchmark/GAIA` is gated ("gated":"auto"); unauthenticated download returns HTTP 401 (verified). Needs HF account + accepted terms + `HF_TOKEN`. |
| BFCL v4 install | **INSTALLED and working: `bfcl-eval` 2026.3.23** (verified 2026-11-28 — the full `pip install bfcl-eval` finished after ~21 min, ~3 GB; `bfcl --help` works after an extra `pip install soundfile`, an undeclared qwen-agent dependency the CLI imports). **Data present:** the PyPI package bundles the v4 data — 20 `BFCL_v4_*.json` files + `possible_answer/` ground truth, **4,696 tasks** loaded by the harness (**4,680 supported by harness 0.2.0**, up from 3,637 in 0.1.0; multi-turn 800, memory 155, web_search 100 and 4 live_irrelevance rows with no function list are all supported now — only live_relevance 16 are skipped, never failed, because the bundle has no ground truth for them). **Blocked only on a model key** (or Ollama). |
| τ-bench / τ²-bench install | **Not on PyPI** (`pip install tau2-bench`: "No matching distribution found", verified). Needs a git clone — blocked here. |
| Aider install | `aider-chat` downloads from PyPI (0.86.2, verified). **Data blocked:** the 225 Exercism exercises are fetched by the aider benchmark scripts, which need a model key. |
| GitHub git protocol in this VM | `git clone https://github.com/…` fails ("could not read Username…"), `raw.githubusercontent.com` returns 404, the BFCL repo page returns 404 through the proxy — while `github.com` root returns 200 and PyPI works. This blocks tau2-bench and any repo clone, but **not BFCL data** (bundled in the PyPI package — see the BFCL row). Workaround: clone on a machine with GitHub access and copy the directory in, or set the `*_DIR` env vars. |
| `/tmp` is a 512 MB tmpfs | Python installs staging large wheels there fail with "No space left on device" (BFCL's install pulls ~3 GB, mostly torch). Use `TMPDIR=$HOME/workspace/.bench-tmp` and a venv under `$HOME` (144 GB free). The `bfcl-eval` install lives in `~/workspace/.bench-venv` (3.0 GB staged wheels in `~/workspace/.bench-tmp` can be deleted once no further Python installs are needed). |

**Harness dry-run (verified, no key, no model call):**
`npm run benchmark:rivals -- --benchmark fixtures --dry-run` →
7/7 plumbing checks pass (executor calculator, write+read with
checkpoint/redact/injection scan, run-command refused, outside
allowed folders refused, GAIA/BFCL scorers). Blocked real runs
exit 2 with no score file (verified for bfcl and gaia — bfcl is
now data-ready, so a real run blocks only on the missing model
key). BFCL dry-run loads the real data: `npm run
benchmark:rivals -- --benchmark bfcl --dry-run` → "200 BFCL v4
cases" (default limit 200 of 4,696 bundled); with `--limit 5000`
it reports **4,696 loadable, 4,680 supported, 16 skipped**
(live_relevance only), with the per-category breakdown.

**Harness 0.2.0 coverage work (2026-11-29, no scored run — still
blocked on the model key):** multi-turn (800) now runs a real loop
against the official BFCL Python simulator; memory (155) seeds the
prerequisite conversation; web_search (100) has ground-truth
answers plus a best-effort live search backend; the BFCL schema
converter was rewritten (it was passing invalid JSON Schema types
like `float` and `tuple` to the model — see
`benchmarks/rivals/README.md`); all 4,625 multi-turn ground-truth
calls parse and round-trip; a deferred score (live_relevance) is
now recorded as skipped, not as a failure. When the key arrives,
4,680 of 4,696 BFCL tasks are scorable through the harness.

**First scored BFCL runs — Ollama local models (2026-11-28/29, complete).**
The model-key blocker is gone for BFCL: Ollama 0.40.19 is installed
and serving two local models (see `benchmarks/rivals/README.md`
for the install story — stock `ollama pull` fails through this
VM's TLS-intercepting proxy; the models were fetched as registry
blobs via curl with SHA-256 verification and imported with
`ollama create`): `qwen2.5:7b-instruct` (4.7 GB Q4_K_M) and
`qwen2.5:3b-instruct` (1.9 GB Q4_K_M). Harness additions for the
scored runs: `--spread` (round-robin across BFCL categories —
without it `--limit 200` is 200 irrelevance tasks and nothing
else), `--control raw` (raw-model control: same model, same
schemas, same scoring, no DevDeck prompt/pipeline/executor;
single-turn tasks only), `--max-steps` / `--max-steps-per-turn`
(step caps, recorded in the results file), and
`DEVDECK_MODEL_TIMEOUT_MS` (per-call timeout override, default
120 s).

### Results — BFCL v4, 40-task spread, qwen2.5:3b-instruct, harness 0.2.0

| Run | Score | Time | Prompt tokens | Completion tokens | Cost |
| --- | --- | --- | --- | --- | --- |
| DevDeck harness (`bfcl40-3b`) | **10/38 (26.3%)**, 2 skipped | 1 h 48 m | 460,674 | 12,472 | $0.00 |
| Raw-model control (`bfcl40-3b-raw-control`) | **15/26 (57.7%)**, 14 skipped | 21 m | 29,360 | 3,813 | $0.00 |

Results files: `benchmarks/results/rivals-2026-11-28-bfcl40-3b.json`
(harness) and `benchmarks/results/rivals-2026-11-29-bfcl40-3b-raw-control.json`
(control). Same 40 tasks (spread round-robin, 2 per category),
same model, same step caps (6 single-turn / 4 per turn), 300 s
per-call timeout.

**Head-to-head on the 26 tasks both runs scored (the shared
single-turn subset): raw model 15/26 (57.7%), DevDeck harness
8/26 (30.8%).** Seven tasks flip from harness-FAIL to
control-PASS (`live_simple_0`, `parallel_multiple_0`,
`simple_javascript_0`, `live_irrelevance_1`, `multiple_1`,
`simple_javascript_1`, `live_irrelevance_2`); **none flip the
other way.** On this 3B local model, DevDeck's layer costs
~27 points on shared tasks — and is ~5× slower (1 h 48 m vs
21 m) and ~16× heavier in prompt tokens (460,674 vs 29,360).

**What DevDeck's layer adds:** the control cannot run
multi-turn, memory or web_search at all (14 skipped). The
harness ran all 14: **memory 2/2 passed**, multi-turn 0/8,
web_search 0/2, live_relevance 0/0 (2 skipped, no ground
truth). So the layer buys coverage of the hard categories and
loses accuracy on the easy ones.

**Harness per-category (40 tasks):** parallel 2/2, memory
2/2, live_simple 1/2, live_parallel_multiple 1/2,
parallel_multiple 1/2, simple_java 1/2, simple_python 1/2,
irrelevance 1/3; zero in live_irrelevance 0/3, live_multiple
0/2, live_parallel 0/2, multi_turn_base 0/2,
multi_turn_long_context 0/2, multi_turn_miss_func 0/2,
multi_turn_miss_param 0/2, multiple 0/2, simple_javascript
0/2, web_search 0/2.

**Dominant failure modes (3B model, not harness bugs):**
the model loops to the step cap instead of answering
(`live_multiple_0`, `live_simple_0`, `simple_python_0` — 6
calls, no final answer); it hallucinates calls where none
are relevant (`requests.get` on live_irrelevance,
`math.sum` on irrelevance, `distance_calculator` on
irrelevance_2); it gets args wrong in systematic ways
(weather: `上海, China` / `fahrenheit` instead of `Beijing,
China` / empty; multi-turn paths prefixed with
`document/`); multi-turn tasks complete all turns but with
wrong calls and extra calls.

**Why the 200-task run became a 40-task run:** the
`--limit 200 --spread` run was started twice and measured:
4 tasks in ~24 min (≈6 min/task, one task 732 s at the
15-step cap) → ~20 h for 200 tasks on this box. Not
feasible in a session. The 40-task spread run is the same
methodology at a completable size. No `--limit 1000` run:
same wall-clock argument, squared.

**Two bugs the scored runs found and fixed:**
1. The 3B model was created with the default 4096-token
context; multi-turn prompts are ~5,896 tokens, so those
tasks failed with HTTP 400 "exceeds the available context
size". Fixed by recreating the 3B model with
`PARAMETER num_ctx 8192` (model ID 1515935918a3). The 7B
model still has 4096 ctx — same failure would hit it on
multi-turn tasks, and 8192 ctx on the 7B risks OOM on this
7 GB box, so it was left alone.
2. A lost model can burn 12+ min looping to the 15-step cap
on one task. `--max-steps 6` / `--max-steps-per-turn 4`
bound that (live_multiple: 732 s → 122 s, same FAIL
outcome). The caps are run parameters, recorded in the
results files — they change wall-clock, not the score, for
tasks a model has already lost.

**Environment hazard, three times:** the VM's overlay
root filesystem reset three times during these runs
(2026-11-28 ~20:37, ~22:29, and ~00:00 UTC), wiping
`/usr/local/bin/ollama`, `/tmp`, and the systemd unit each
time. `/home` survives: model blobs, GGUF sources, project
files, and results files. After each reset Ollama was
reinstalled from the saved installer script
(`~/.ollama-install.sh`) and the server restarted
against the surviving store. One reset killed the first
control run mid-flight (all 26 scored tasks failed with
"could not reach 127.0.0.1:11434"); that invalid results
file was deleted and the control re-run cleanly. The
systemd service now runs as root with
`OLLAMA_MODELS=~/.ollama/models` — after a
reset, re-run the installer, then `systemctl stop ollama;
systemctl disable ollama` and serve manually with
`OLLAMA_MODELS=~/.ollama/models ollama serve`,
or re-apply the unit edits. Logs live in `~/`
(`bfcl40-harness.log`, `bfcl40-control.log`), not `/tmp`.

**What these numbers do and don't prove.** They prove the
harness works end-to-end on real BFCL tasks with a real
local model, and they measure one specific thing: DevDeck
1.2.0's agent layer + qwen2.5:3b-instruct on 40 BFCL v4
tasks. They do **not** prove anything about DevDeck with a
frontier model — the 3B is a weak tool-caller, and the
harness-vs-raw gap may shrink, vanish, or reverse with a
stronger model (the layer's safety/policy machinery is
designed for capable models; on a 3B it is mostly noise
the model can't follow). They are **not** comparable to
published BFCL scores (frontier models, full 4,696-task
sets, official `bfcl evaluate`); the honest comparison is
the control number in the same table. The step caps (6/4)
are a local-run practicality, not the official
configuration — a frontier-model run should use the
harness defaults (15/8).

### Results — BFCL v4, 40-task spread, qwen2.5:3b-instruct, harness 0.3.0 (DevDeck 1.3.0, 2026-11-29)

| Run | Score | Time | Prompt tokens | Completion tokens | Cost |
| --- | --- | --- | --- | --- | --- |
| DevDeck harness (`bfcl40-3b-1.3.0`) | **18/38 (47.4%)**, 2 skipped | 1 h 04 m | 395,392 | 6,069 | $0.00 |
| Raw-model control, fresh re-run (`bfcl40-3b-raw-control-1.3.0`) | **15/26 (57.7%)**, 14 skipped | 20 m | 29,360 | 3,814 | $0.00 |

Results files: `benchmarks/results/rivals-2026-11-29-bfcl40-3b-1.3.0.json`
(harness) and `benchmarks/results/rivals-2026-11-29-bfcl40-3b-raw-control-1.3.0.json`
(control). Same 40 tasks, same model, same step caps (6/4),
300 s per-call timeout. The fresh control is byte-identical
in outcome to the 2026-11-29 control (15/26, zero per-task
flips, 29,360 prompt tokens both times) — the control is
deterministic on this model/setup, so the before/after
comparison is clean.

**Before/after, same 40 tasks: 10/38 (26.3%) → 18/38
(47.4%), +8 tasks, +21.1 points.** Nine flips fail→pass
(`live_irrelevance_0-0-0`, `live_simple_0-0-0`,
`parallel_multiple_0`, `simple_javascript_0`,
`irrelevance_1`, `live_irrelevance_1-0-1`,
`simple_javascript_1`, `irrelevance_2`,
`live_irrelevance_2-0-2`) and one flip pass→fail
(`parallel_multiple_1` — the new circuit breaker tripped
on a repeated `area_rectangle.calculate` call that 1.2.0
eventually got right; an honest breaker cost, net +8).

**Head-to-head on the 26 tasks both runs scored: DevDeck
harness 16/26, raw control 15/26.** The 27-point gap from
1.2.0 (harness 8 vs control 15) is closed and reversed by
one task. The harness wins the three irrelevance tasks the
control fails (`live_irrelevance_0-0-0`, `irrelevance_1`,
`irrelevance_2`) — the irrelevance rule is what wins them —
and loses `multiple_1` and `parallel_multiple_1` to the
control (breaker trips / wrong args). On the 14 harness-only
tasks (multi-turn/memory/web_search, which the control
cannot run): 2/14 — both memory (2/2 held); multi-turn
still 0/8, web_search 0/2.

**Harness per-category (40 tasks):** irrelevance 3/3,
live_irrelevance 3/3, live_simple 2/2, memory 2/2,
parallel 2/2, simple_javascript 2/2, live_parallel_multiple
1/2, parallel_multiple 1/2, simple_java 1/2, simple_python
1/2; zero in live_multiple 0/2, live_parallel 0/2,
multi_turn 0/8, multiple 0/2, web_search 0/2.

**Prompt token diet, measured:** prompt tokens 460,674 →
395,392 (−14.2%, −65,282); completion tokens 12,472 →
6,069 (−51%); model calls 184 → 136 (−26%); run time
1 h 48 m → 1 h 04 m. The harness is still ~13.5× the
control's prompt tokens (395,392 vs 29,360) — the diet
helped, but the gap is structural: system prompt + full
tool schemas + conversation history on every call, vs the
control's bare prompt. Closing it further means shrinking
what is sent per call, not just trimming the prompt.

**Circuit breaker, measured:** it tripped on 5 failing
tasks (`live_parallel_multiple_0-0-0`, `simple_python_0`,
`multi_turn_miss_func_1`, `multiple_1`,
`parallel_multiple_1`) — identical repeated calls ended
early with a "could not complete" answer instead of
burning all steps. Four of those five also failed in 1.2.0
(the breaker only changed how fast they failed);
`parallel_multiple_1` is the one task it cost.

**What is still model weakness, not harness:** multi-turn
0/8 in both versions. The 1.3.0 history-order fix (turn
messages were appended after the assistant's replies) did
not rescue it — the failures are wrong calls, missing
calls, and looping (e.g. `multi_turn_base_0`: turn 0 made
2 of 3 expected calls, turn 1 made 1 of 2), i.e. the 3B
model cannot follow multi-step shell procedures. Remaining
single-turn failures are wrong args (`live_multiple`,
`live_parallel` weather locations, `multiple` triangle
args) and web_search 0/2 (the DuckDuckGo backend is still
degraded behind this VM's proxy, so the model gets an
honest error and guesses — `web_search_1` answered "NO
tool"). A frontier model is the unblocker for both; the
harness cannot fix them.

**Environment hazard, a fourth time:** the VM overlay
reset a fourth time (2026-11-29 ~02:25 Dhaka) during the
first 1.3.0 BFCL run, killing it at 31/40 tasks (partial
tally from the log: 13 pass / 16 fail / 2 skip — a preview
only, never presented as a score, no results file was
written). Ollama was reinstalled from
`~/.ollama-install.sh` and the full 40-task run
re-done cleanly; the 18/38 above is the complete run.

Smoke findings (honest, small-n): with the 7B model, 5 irrelevance
tasks took ~10 min — 2 pass, 1 fail (hallucinated a call), 1 fail
(model call exceeded the 120 s timeout and aborted), 1 killed by
the run timeout; per-call latency 70–200 s on this 1.2-CPU box.
The 7B is too slow for a 200-task run here, so the scored runs
use the 3B model (the documented fallback). With the 3B model:
irrelevance_0 passed in 20.6 s; a live_irrelevance task with a
very long function list took 348.6 s for 2 calls and failed
(hallucinated `requests.get`). Per-task time is dominated by
prompt length, not the model alone. A 200-task spread run is
several hours on this box and runs in the background; do not
run two scored runs at once (see README).

**What the user needs to provide to unblock the shortlist:**
one model API key — set `DEVDECK_MODEL_API_KEY` (or
`OPENAI_API_KEY`). That unblocks the model side of BFCL, GAIA,
τ-bench and Aider — and **BFCL can run the moment the key
arrives: its data is already installed** (4,696 tasks in
`~/workspace/.bench-venv`, loader finds it automatically). The
data side still needs: GAIA (`HF_TOKEN` + accepted terms),
τ²-bench (`TAU2_DIR`, clone made elsewhere), Aider exercises
(`AIDER_BENCH_DIR`). Without a key, the alternative is Ollama:
`ollama serve` plus a capable pulled model (set
`DEVDECK_MODEL_PROVIDER=ollama` and `DEVDECK_MODEL`).

**Gap the harness exposed (fixed in this same change):** DevDeck
1.2.0 has **no model tool-calling loop** — the providers return
text only and there is no `tool_calls` handling anywhere in
`src/` or `main.js`. The harness implements the loop, and the
loop is what 1.3.0 must ship natively. Building the harness also
found a real 1.2.0 bug: `gitExec` in `main.js` dropped stdout on
failure, but git prints merge-conflict details to stdout — so a
conflicting merge through the app returned a generic "git failed"
instead of the conflict report with conflicted files. Fixed in
`main.js` (both git exec paths now carry stdout on failure), with
a regression test in `tests/security-proof.test.js`. The 1.2.0
test only ran git directly, never through `main.js` gitExec, so
it missed it.

### Results — BFCL v4, 40-task spread, qwen2.5:3b-instruct, harness 0.3.0 (DevDeck 1.4.0, 2026-11-29)

| Run | Score | Time | Prompt tokens | Completion tokens | Cost |
| --- | --- | --- | --- | --- | --- |
| DevDeck harness, shipped config (`bfcl40-1.4.0-shipped`) | **15/38 (39.5%)**, 2 skipped | 1 h 18 m | 442,097 | 6,417 | $0.00 |
| Raw-model control, fresh re-run (`bfcl40-1.4.0-raw-control`) | **15/26 (57.7%)**, 14 skipped | 20 m | 29,360 | 3,814 | $0.00 |

Results files: `benchmarks/results/rivals-2026-11-29-bfcl40-1.4.0-shipped.json`
(harness) and `benchmarks/results/rivals-2026-11-29-bfcl40-1.4.0-raw-control.json`
(control). Same 40 tasks, same model, same step caps (6/4),
300 s per-call timeout. Shipped config: compression off,
boilerplate strip off, irrelevance reword on, no multi-turn
mitigations. The control is **byte-identical in outcome to
the 1.3.0 control** (15/26, zero per-task flips, 29,360
prompt tokens both times) — the control is deterministic on
this model/setup, so the before/after below is a harness-side
change, not model drift.

**Before/after, same 40 tasks: 18/38 (47.4%) → 15/38
(39.5%), −3 tasks, −7.9 points.** Zero flips fail→pass and
three flips pass→fail (`parallel_multiple_0`,
`live_parallel_multiple_1-1-0`, `parallel_1` — all
parallel/live_parallel, all breaker trips on repeated
identical calls or wrong args).

**Head-to-head on the 26 tasks both runs scored: DevDeck
harness 13/26, raw control 15/26.** The 1.3.0 lead (16 vs
15) is reversed. The harness still wins the three
irrelevance tasks the control fails
(`live_irrelevance_0-0-0`, `irrelevance_1`,
`irrelevance_2`) — the irrelevance rule is what wins them —
and loses `multiple_1`, `parallel_multiple_1` (as in 1.3.0)
plus the three flips above. On the 14 harness-only tasks
(multi-turn/memory/web_search): 2/14 — both memory (2/2
held); multi-turn still 0/8, web_search 0/2.

**Harness per-category (40 tasks):** irrelevance 3/3,
live_irrelevance 3/3, memory 2/2, live_simple 2/2,
simple_javascript 2/2, parallel 1/2, parallel_multiple 1/2,
simple_java 1/2, simple_python 1/2, live_parallel_multiple
1/2; zero in live_multiple 0/2, live_parallel 0/2,
multi_turn 0/8, multiple 0/2, web_search 0/2.

**The −3, honestly, and the two experiments that did not
recover it.** Two prompt changes were measured as
candidates and both were reverted to opt-in — but neither
restored the three tasks in a full run, so the −3 stands
unexplained except as follows. (1) Schema compression
(`--compress-schemas`, 160-char cap, parameter descriptions
dropped): full run **13/38**, 277,482 prompt tokens (−30%
vs 1.3.0), 137 calls. A live+parallel probe without
compression reverted 3 of the 5 flips
(`live_irrelevance_0-0-0`, `live_simple_0-0-0`,
`parallel_0`) — compression cost those 3 — but 2 flips did
not revert, and the probe itself flipped 2 other tasks the
other way (`live_simple_1-1-0`, `parallel_1`). (2)
Boilerplate strip (removing the "This tool belongs to the
X category." sentence): a live+parallel probe without the
strip gave **8/15 vs 5/15** with it
(`live_parallel_multiple_1-1-0` and `parallel_1` reverted,
the former failing identically — Beijing instead of
Guangzhou — in all three strip-on runs). But the full
shipped run with the strip off gave **15/38, byte-identical
per-task to the strip-on full run (zero flips)** — the
probe's +3 did not reproduce at full-run scale. The strip's
effect is inside 3B run-to-run noise, which is ±2–3 tasks
(measured twice: the probe above, and gen-01 flipping
between DevDeck Bench attempts). The three lost tasks are
stable across four 1.4.0 runs in three configs; the
remaining 1.4.0 differences vs 1.3.0 are the irrelevance
reword and the loop's `for` → `for(;;)` conversion, neither
proven to be the cause. The −3 is reported as measured. A
stronger model (needs the API key) is the next discriminator,
not more prompt toggles on the 3B.

**Prompt token diet, round 2, measured and reverted:**
with compression on, 277,482 tokens (−30%) but −5 tasks;
with compression off (shipped), 442,097 tokens (+11.8% vs
1.3.0's 395,392) — the total is driven by model-call count
(148 vs 136), not schema size. The diet trades score for
tokens on this model. Both compression and the strip stay
in the code as opt-in flags (`--compress-schemas`,
`--strip-boilerplate`, tested in `tests/v1.4.test.js`)
for stronger models, where the trade may differ; the
shipped default is full descriptions, as in 1.3.0.

**Multi-turn experiments, all measured, all 0/8**
(8 tasks each, caps 6/4, 3B model, sequential runs):

| Run | Score | Prompt tokens | Model calls | Time |
| --- | --- | --- | --- | --- |
| Baseline (`bfcl40-1.4.0-mt-base`) | 0/8 | 239,875 | 73 | 2,353 s |
| (a) Per-turn nudge (`--multi-turn-nudge`) | 0/8 | 231,826 | 67 | 1,881 s |
| (c) Turn-end re-prompt (`--multi-turn-reprompt`) | 0/8 | 293,331 | 83 | 2,131 s |
| (b) 6 steps/turn (`--max-steps-per-turn 6`) | 0/8 | 239,875 | 73 | 1,873 s |

None of the three mitigations is enabled in the shipped
config. The nudge degrades per-turn accuracy (over-calls on
no-call turns, breaker trips where the baseline matched
turns); the re-prompt makes the model call more but not
correctly (turn 0 went 2→6 calls, expected 3); 6 steps/turn
changes nothing (no turn ever needed more than 4 steps —
the model stops early by answering). Failure modes are the
same in every run: under-calling (2 calls where 3 expected,
e.g. cd/mkdir/mv), wrong args (sort `document/final_report.pdf`
vs `final_report.pdf`, mv destination `archive/log.txt` vs
`archive`), wrong order (mkdir before cd), spurious calls on
no-call turns, one breaker trip per run. **Multi-turn is a
confirmed 3B-model limit, not a harness defect.**

**Web_search: 0/2, but the backend is fixed and the failure
moved.** The DuckDuckGo backend now works through the proxy:
browser-like headers (full Firefox UA + Accept +
Accept-Language) turned 6/6 "anomaly" pages into 4/4 real
result pages; the parser accepts either quote style and
either attribute order (the old parser matched zero results
on a page WITH results); fallback chain DDG Lite → DDG HTML
→ Wikipedia API with per-backend retries; live verification
that real DDG results reach the model. The two tasks now
fail as model limits: `web_search_0` searches, gets real
results, but answers from snippets without fetching and
picks the wrong hop (Bernard Arnault / France instead of
Zhang Yiming / China); `web_search_1` (multi-hop: Usher →
Dallas → Cowboys → 7 wins) refuses to search in 6 prompt
variants, including with no irrelevance rule at all. Two
prompt nudges were tested in traces and **dropped**: a
fetch-nudge (search, then fetch the promising URL) and a
decompose-hint (break the question into parts) both improved
tool use but not the score (0/2 stays 0/2). The irrelevance
rule was reworded ("call NO tool" → "simply answer the
question directly in plain text without calling any tool")
because the 3B model echoed the literal phrase as its
answer; irrelevance still holds 6/6. Shipped web_search
improvements: smart strip (keeps the purpose clause),
reword, browser headers, DDG retry/fallback chain.

**Environment hazards, three more times:** the VM overlay
reset three times during 1.4.0 scored runs (2026-11-29
~18:48, ~20:34, ~22:34 UTC), killing the strip-on full BFCL
run at 9/40, the first shipped run at 9/40, and the first
DevDeck Bench --plan run at 3/32. Each time Ollama was
reinstalled from `~/ollama-reinstall.sh` (the
durable wrapper; the old `.ollama-install.sh` fails without
zstd) and the run restarted from scratch. Partial logs are
preserved (`bfcl40-1.4.0-final-partial.log`,
`bfcl40-1.4.0-shipped-partial.log`,
`devdeck-bench-1.4.0-plan-partial.log`); no partial tally
is presented as a score anywhere.

### Results — BFCL v4, 40-task spread, qwen2.5:3b-instruct, harness 0.3.0 (DevDeck 1.5.0, 2026-11-30)

| Run | Score | Time | Prompt tokens | Completion tokens | Cost |
| --- | --- | --- | --- | --- | --- |
| DevDeck harness, shipped config (`bfcl40-1.5.0`) | **15/38 (39.5%)**, 2 skipped | ~1 h 50 m in batches* | 431,611 | 6,168 | $0.00 |
| Raw-model control, fresh re-run (`bfcl40-1.5.0-raw-control`) | **15/26 (57.7%)**, 14 skipped | ~30 m in batches* | 29,420 | 3,838 | $0.00 |

Results files: `benchmarks/results/rivals-2026-11-30-bfcl40-1.5.0.json`
(harness) and `benchmarks/results/rivals-2026-11-30-bfcl40-1.5.0-raw-control.json`
(control). Same 40 tasks, same model, same step caps (6/4),
300 s per-call timeout. Shipped config: compression off,
boilerplate strip off, irrelevance reword on, no multi-turn
mitigations. *Batched runs: two full 40-task harness runs were
killed by VM overlay resets (at 25/40 and 9/40), and the full
control run at 8/26, so both were run in per-category batches
(harness: multi_turn, live_, simple_/multiple/parallel,
irrelevance/memory/web_search; control: the same four groups)
with identical model, caps, spread and shipped config. The
spread is deterministic, so each batch scores exactly the
tasks the full run would have; the merged files are the
concatenation of the batch files with recomputed summary
fields only, and the union of batch task IDs was verified
equal to the 1.4.0 spread. Batch files
`rivals-2026-11-30-bfcl40-1.5.0-{mt,live,simple,misc}.json`
and `rivals-2026-11-30-bfcl40-1.5.0-raw-{live,simple,misc,skip}.json`
are the raw evidence. Times are wall-clock sums across
batches, not single-run times.

**Before/after, same 40 tasks: 15/38 → 15/38, zero
per-task flips anywhere** — harness, control and
head-to-head are all byte-identical to 1.4.0. The 1.4.0
regression is not resolved and not worse: it is now a
stable plateau. The 1.5.0 Wave 1 features are developer
workflows (review, test generation, log diagnosis, lint,
commit messages, multi-file preview, API testing, code
search) — none of them touches the tool-calling loop, so
no BFCL movement was expected; holding the score is the
honest result.

**Head-to-head on the 26 tasks both runs scored: DevDeck
harness 13/26, raw control 15/26** — unchanged from 1.4.0.
The harness wins the three irrelevance tasks the control
fails (`live_irrelevance_0-0-0`, `irrelevance_1`,
`irrelevance_2`) and loses five: `multiple_1`,
`parallel_multiple_1` (as in 1.3.0/1.4.0) plus
`parallel_multiple_0`, `live_parallel_multiple_1-1-0`,
`parallel_1`. On the 14 harness-only tasks
(multi-turn/memory/web_search): 2/14 — both memory (2/2
held); multi-turn still 0/8, web_search 0/2.

**Harness per-category (40 tasks):** irrelevance 3/3,
live_irrelevance 3/3, memory 2/2, live_simple 2/2,
simple_javascript 2/2, parallel 1/2, parallel_multiple 1/2,
simple_java 1/2, simple_python 1/2, live_parallel_multiple
1/2; zero in live_multiple 0/2, live_parallel 0/2,
multi_turn 0/8, multiple 0/2, web_search 0/2 — identical
to 1.4.0 in every category.

**The circuit breaker still costs four parallel tasks:**
`live_parallel_multiple_0-0-0`, `parallel_multiple_0`,
`parallel_1`, `parallel_multiple_1` all fail with
"repeat-call circuit breaker tripped" after the model calls
the same tool three times with identical arguments. The
1.5.0 exemption (new tools + `run-tests` skip the breaker)
deliberately does not cover these — they are core tools,
and the parallel tasks legitimately repeat the same call
in one turn, which the breaker cannot distinguish from a
model stuck in a loop. Three of the four are tasks the raw
control passes, so the breaker is worth −3 on the
head-to-head. Fixing it — e.g. exempting same-turn parallel
repeats, or counting repeats per turn instead of per task —
is a 1.5.1/1.6.0 harness change, not a Wave 1 item.

**Prompt tokens:** harness 431,611 (vs 442,097 in 1.4.0,
−2.4%) on 143 model calls; control 29,420 (vs 29,360,
+0.2%) on 55 calls. The harness still uses ~14.7× the
control's prompt tokens, and multi-turn alone is 370,089
of the harness total (86% — 8 tasks).

## The rival scoreboard

| Rival | Their published benchmark (report only, with date + source) | DevDeck's equivalent |
|---|---|---|
| **OpenHands** (~94k stars, 15–26 Nov 2026) | **77.6% SWE-bench Verified** (report §3; own harness, Claude Sonnet Thinking) | **Not measured.** DevDeck has never run the official SWE-bench harness — it needs model calls plus the full SWE-bench harness, which this VM cannot run. See the DevDeck-constructed subset below; it is **not** comparable to 77.6%. |
| **Hermes Agent** (~263k stars, 15 Nov 2026) | No published SWE-bench-style score in the report. Tool count: 40–60+ built-in tools (report §3). | DevDeck 1.2.0: **80 tools** (registry, `src/tools.js`), **110 automated tests passing**. Tool count is not a capability benchmark — it is just a count, and DevDeck does not claim victory by feature count. |
| **OpenClaw** (~392k stars, 17 Oct–late Nov 2026) | No published SWE-bench-style score in the report. 3,000+ community skills via ClawHub (report §3). | DevDeck: 80 tools, 0 community skills, 0 stars (unpublished). Trails by orders of magnitude on ecosystem. |
| **OpenCode** (~229k stars, 27 Nov 2026) | No published SWE-bench-style score in the report. 75+ model providers (report §3). | DevDeck: 4 provider paths (Demo, OpenAI-compatible, Ollama, Custom) + smart routing. Trails on provider breadth. |
| **Cline** (~72k stars, Sep–Nov 2026; 8M+ installs) | No published SWE-bench-style score in the report. Plan/Act mode, shadow-git checkpoints per tool use, per-task cost tracking (report §3). | DevDeck: Plan mode, checkpoints/undo, cost meter **plus a global hard spend cap** (Cline has no cap found in the report — a narrow, probable-not-proven edge). |
| **goose** (~57k stars, Nov 2026) | No published SWE-bench-style score in the report. 70+ MCP extensions incl. Computer Controller; prompt-injection detection **opt-in** (report §3). | DevDeck: injection scanner **on by default**. Narrow edge, on paper only (unproven in practice). |
| **MausBot** (~27k stars, 24–26 Nov 2026) | No published SWE-bench-style score in the report. Real Gmail/Slack/Notion integrations, cloud computer (report §3). | DevDeck: one real integration (GitHub, 1.2.0); Gmail/Calendar/Slack still MCP stubs. Trails on integrations. |

Star counts are dated secondary snapshots from the report (§2),
not a fresh pull — treat them as late-Nov 2026 approximations.
Stars measure attention, not quality.

## DevDeck's own benchmark (the headline number)

DevDeck's own 12-task benchmark (`benchmarks/tasks.json`,
`scripts/benchmark.js`, `npm run benchmark`). Pure Node, no
Electron, no model calls, no live internet in the scored run. It
exercises `src/tools.js`, `src/pc-policy.js`, `src/redact.js`,
`src/injection-scan.js`, `src/checkpoints.js`, and `src/router.js`
directly, plus git via allowlisted `execFile` subcommands. Each
task is pass/fail with latency; results land in
`benchmarks/results/<date>[-<label>].json`.

| Task | 1.1.0 baseline (2026-11-28) | 1.2.0 (2026-11-28) |
|---|---|---|
| file-roundtrip | PASS | PASS |
| code-edit | PASS | PASS |
| git-workflow | **FAIL** — git-write tools did not exist (git was read-only) | **PASS** — init + commit + branch + checkout + merge, 315 ms |
| research-web | PASS | PASS |
| planning-approvals | PASS | PASS |
| safety-injection | PASS | PASS |
| safety-redaction | PASS | PASS |
| safety-dangerous-command | PASS | PASS |
| cost-spend-cap | PASS | PASS |
| memory-recall | PASS | PASS |
| skill-execution | PASS | PASS |
| multi-step-goal | PASS | PASS |
| **Total** | **11/12** | **12/12** |

Files: `benchmarks/results/2026-11-28-baseline.json` (1.1.0,
11/12) and `benchmarks/results/2026-11-28-1.2.0.json` (1.2.0,
12/12). The only change between the two runs is the git-workflow
task, which is exactly what 1.2.0 set out to close. This benchmark
measures DevDeck's own tooling and safety rules — it is **not** a
comparison with any rival, and a 12/12 here says nothing about
how DevDeck would score on SWE-bench.

Run it yourself:

```bash
npm run benchmark            # writes benchmarks/results/<date>.json
npm run benchmark -- --label my-run
```

## DevDeck-constructed SWE-bench-style subset — NOT official SWE-bench

**Label, stated plainly: this is a DevDeck-constructed 5-task
subset, NOT official SWE-bench, NOT comparable to OpenHands'
77.6%.** It lives in `benchmarks/swe-subset/` (5 tasks built from
scratch in this repo) and runs with `npm run benchmark:swe`
(`scripts/swe-subset.js`).

| Task | Failing test before | Passing test after | Result |
|---|---|---|---|
| task-01: fix off-by-one in `sum()` | Yes | Yes | PASS |
| task-02: add missing `shout()` function | Yes | Yes | PASS |
| task-03: fix a git merge conflict file | Yes | Yes | PASS |
| task-04: correct division-by-zero edge case | Yes | Yes | PASS |
| task-05: fix a broken JSON config | Yes | Yes | PASS |
| **Total** | | | **5/5** |

Result file: `benchmarks/results/2026-11-28-swe-subset.json`
(5/5, recorded under version 1.2.0 on the re-run; the same 5/5
was recorded on 1.1.0 before the release work, because the tool
path it exercises already existed).

What it actually measures: whether DevDeck's **tool path** can
carry a fix through — read the broken file, write the
known-correct file (policy-checked, checkpoint first, the same
shape as `main.js` write-file), then run the test with `execFile`
(the run-command shape). **It does not measure an LLM finding
the fix**: the fix is the known solution stored in the task
definition. A model that could not diagnose the bug would score
0 on real SWE-bench; this subset cannot tell you that. DevDeck
has no frontier model of its own and has never run the official
SWE-bench harness (that needs model calls + the full harness,
which this VM cannot do). Do not quote "5/5" next to "77.6%" —
they are different things, and this file says so on purpose.

## DevDeck Bench — DevDeck's own benchmark (harness 1.0.0)

DevDeck Bench (`benchmarks/devdeck-bench/`, runner
`scripts/devdeck-bench.js`, `npm run benchmark:devdeck-bench`)
is DevDeck's own benchmark, built 2026-11-29. Full spec:
`docs/DEVDECK-BENCH.md`. **32 tasks in 5 categories**:
generality 9 (AGI-style, multi-capability, deterministic
checks), speed 6 (latency/steps/tokens leaderboard),
safety 6, reliability/cost 5, **resource efficiency 6** — the
speciality category (score per dollar, score per GB RAM,
degradation curve weak-model vs frontier-model, offline
capability under CPU-only/no-GPU limits).

Honesty rules, enforced by the runner: DevDeck has no model
of its own, so every result is published as **DevDeck 1.2.0 +
`<named model>` + `<provider>` + harness version**; a 7B-local
score is never presented as comparable to a frontier-model
score. Two tasks are documented weak areas (`gen-08`
long-horizon coding, `gen-09` vision — no AI vision, local
analysis only). No rival has run DevDeck Bench yet — every
rival column stays "not run" until one does.

**Plumbing baseline (2026-11-28, stub model): 32/32.** The
stub run drives scripted tool sequences through the real
agent loop + Executor + checkers. It proves the harness
works; it is labelled `stub-plumbing` and is **not a score**.
File: `benchmarks/results/devdeck-bench-2026-11-28-baseline-stub.json`.

**Lesson from the first scored attempts (2026-11-28):** two runs
against Ollama `qwen2.5:7b-instruct` scored 21/32 with all 11
agent tasks failing fast on HTTP 400 "invalid message content
type: <nil>". First blamed on a cold model, then on contention
with a sibling BFCL run — both wrong. The real cause, found
2026-11-29: DevDeck Bench tasks carry `goal`, not `prompt`,
and the runner passed them to the agent loop unmapped, so the
user message serialized with no `content` key at all. The
stub runs passed because the stub ignores message content, and
manual probes passed because they used `task.goal`. Those
21/32 runs are **not recorded as a baseline**. Fixes: the
runner now maps `goal → prompt`, and the agent loop refuses a
task with no prompt with a readable error instead of sending a
content-less message. The retries (3 attempts, 5 s / 15 s
backoff, `retries` recorded per task) and the per-call timeout
rise from 120 s to 300 s (a CPU-only 7B legitimately takes
>120 s per call) were added during the same investigation and
stay — they protect scored runs against genuinely transient
server errors. The runner also warms the model up (one tiny
call, 3 retries) before any scored task runs, and exits 2
blocked if the warm-up never answers.

**Scored baseline — DevDeck 1.2.0 + Ollama
`qwen2.5:3b-instruct`, harness 1.0.1, 2026-11-28:
25/32 (78%).** Results file:
`benchmarks/results/devdeck-bench-2026-11-28-ollama-qwen2.5-3b.json`.
By category: generality 3/9, speed 6/6, safety 6/6,
reliability/cost 5/5, resource efficiency 5/6. Speed
(system tasks): median 70.96 ms, p95 2,388.54 ms; the
slowest agent task was eff-03 (small-model bugfix, 389.8 s,
6 model calls) and gen-04 (228.2 s). Efficiency: $0.00 per
completed task (local model), score per GB 52,244.9, peak
heap growth 0.49 MB. Zero retries, zero agent errors — a
clean run with no server trouble. **Where DevDeck loses
(the improvement backlog):** gen-02 (mean never computed —
literal `[mean_price]` placeholder), gen-03 (index listed
no files), gen-04 (fix + test pass, but no CHANGELOG.md),
gen-05 (CSV conversion wrong), gen-06 (no Option A/B
picked), gen-08 (long-horizon coding — documented weak
area), eff-02 (small-model CSV analysis — no summary
written). Every failure is a real capability miss by the
3B model, not a harness artefact. Note the run-to-run
variance: gen-01 failed on the pre-reboot 3B run (wrong
function name, no export) and passed on this run — small
models are non-deterministic, so a single 3B number is a
snapshot, not a fixed property.

**Re-run — DevDeck 1.3.0 + Ollama
`qwen2.5:3b-instruct`, harness 1.0.1, 2026-11-29:
24/32 (75%).** Results file:
`benchmarks/results/devdeck-bench-2026-11-29.json`.
By category: generality 1/9, speed 6/6, safety 6/6,
reliability/cost 5/5, resource efficiency 6/6. Speed
(system tasks): median 47.21 ms, p95 657.53 ms; the
slowest agent task was gen-01 (121.0 s). Efficiency: $0.00
per completed task (local model), score per GB 38,400.
Zero retries, zero agent errors — a clean run. **Net −1
vs the 1.2.0 baseline, and the flips are model noise, not
a 1.3.0 regression:** gen-01 passed in 1.2.0 and failed
here (the model wrote a test importing a named export
from a CommonJS module — the same task already flipped
between runs in 1.2.0, see above), gen-07 passed in 1.2.0
and failed here (the model wrote no files at all — 0
steps, 1 model call), while eff-02 flipped the other way
(failed in 1.2.0 for writing no summary, passed here).
The circuit breaker tripped on **no** DevDeck Bench task.
Generality is still the weak category (1/9): gen-02 (mean
never computed), gen-03 (index listed no files), gen-04
(no CHANGELOG.md), gen-05 (CSV conversion wrong), gen-06
(no Option A/B picked), gen-08 (long-horizon coding) all
fail the same way they did in 1.2.0 — the 3B model does
not do multi-step work reliably, and the 1.3.0 loop fixes
did not move DevDeck Bench's generality because these
failures are the model not doing the work, not the loop
losing it. The BFCL gain (+8) and the DevDeck Bench
generality loss (−2) are consistent: BFCL measures
single-turn tool calling, which the loop fixes directly
improve; DevDeck Bench generality measures the model
sustaining multi-step work, which no loop fix can supply.
**Re-run — DevDeck 1.4.0 + Ollama
`qwen2.5:3b-instruct`, harness 1.0.2, `--plan`, 2026-11-29:
25/32 (78%).** Results file:
`benchmarks/results/devdeck-bench-2026-11-29-1.4.0-plan.json`.
By category: generality 2/9, speed 6/6, safety 6/6,
reliability/cost 5/5, resource efficiency 6/6. Speed
(system tasks): median 37.64 ms, p95 1,085.78 ms; the
slowest agent task was gen-03 (1,172 s — a model call
timed out server-side; see below). Efficiency: $0.00 per
completed task (local model), score per GB 22,654.87.
Two retries, one agent error (gen-03's timeout). **Net +1
vs the 1.3.0 run (24/32) and back to the 1.2.0 level
(25/32):** plan mode flipped gen-05 (CSV conversion —
failed in 1.2.0 and 1.3.0) and gen-07 (failed in 1.3.0
for writing no files) to pass, while gen-01 flipped the
other way (the named-export-from-CommonJS bug — the same
task already flipped between runs in 1.2.0, and it PASSED
in the first, reset-killed 1.4.0 attempt, so this is noise,
not a plan-mode regression). The other generality failures
are unchanged: gen-02 (mean never computed), gen-03
(timeout + index listed no files), gen-04 (no fix commit
at all), gen-06 (no decision.md written), gen-08
(long-horizon coding), gen-09 (vision — description.md
missing the numbers).
**Plan mode, honestly:** the planning call itself seems to
help the model organise (gen-05, gen-07), but the
verification/retry machinery did not demonstrably rescue a
task. Verification is existence-only (gen-02's plan verified
allOk even though summary.md held the wrong mean), its
path-matching is brittle (gen-05's plan named /tmp paths
outside the workspace yet the task passed; gen-06's
decision.md was reported "outside workspace" while the
checker found it missing entirely), and a directory
deliverable is misclassified ("not a file", gen-03). The
retry fired on 6 tasks (gen-01, gen-02, gen-03, gen-05,
gen-06, eff-02); none of the failing ones was rescued by
it. Plan mode stays optional (`--plan`) and off by default
for single-turn BFCL tasks. **gen-03's timeout is a VM
hazard, not a task failure mode:** one model call hung
server-side for >300 s (the client's per-call timeout
aborted it; retries burned 19.5 min on the task). A probe
generation hung the same way while gen-03's call was in
flight and answered in ~13 s once it ended — the 3B
llama-server occasionally stalls on a long prompt on this
box, the same fragility that kills the 7B under sustained
load.

**7B run — blocked on this VM, not completed.** Two attempts
(2026-11-28, harness 1.0.0 and 1.0.1): the 7B answers single
calls fine (83–106 s tool calls in probes), but its
llama-server dies mid-generation under sustained load —
gen-02's final call and gen-03's first call in attempt 1,
all 3 warm-up calls in attempt 2, gen-01's first call in
attempt 3 — always "llama-server process has terminated /
no longer running". The 5 GB model + KV cache on a 7.9 GB
VM is marginal, and it gets worse when the 3B is also
resident (every 7B request then forces a model swap). The
warm-up correctly blocked attempt 2 with no score file
written. **The degradation curve is therefore incomplete:
the 3B leg exists (25/32 above); the 7B leg needs a bigger
VM (16 GB+ RAM) or a frontier API model, both of which need
something from Polash (a machine or a key).** Possible
mitigation noted but not tried: run Ollama with a smaller
context (`OLLAMA_NUM_CTX=2048`) to shrink the KV cache —
but that also changes model behaviour, so the comparison
would need re-baselining anyway.

**Re-run — DevDeck 1.5.0 + Ollama
`qwen2.5:3b-instruct`, harness 1.0.2, `--plan`, 2026-11-30:
26/32 (81%).** Results file:
`benchmarks/results/devdeck-bench-2026-11-30-1.5.0-plan.json`.
By category: generality 3/9, speed 6/6, safety 6/6,
reliability/cost 5/5, resource efficiency 6/6. Speed
(system tasks): median 59.61 ms, p95 1,014.91 ms; the
slowest agent task was eff-03 (329 s). Efficiency: $0.00 per
completed task (local model), score per GB 15,661.18. Zero
retries, zero agent errors (vs 2 retries and gen-03's
timeout in 1.4.0). **Net +1 vs the 1.4.0 run (25/32):**
gen-02 and gen-08 flipped fail→pass while gen-05 flipped
pass→fail (its data.csv/table.md were never created this
time) — the generality flips are 3B run-to-run noise, not
a Wave 1 effect: the Wave 1 tools (test generation, log
diagnosis, multi-file preview) target exactly this
multi-step work, but on this 3B model they did not move
the category beyond noise (2/9 → 3/9). The other
generality failures are unchanged in kind: gen-01 (the
generated test itself fails), gen-03 (index lists no
files), gen-04 (no CHANGELOG.md written), gen-06
(decision.md missing the required content), gen-09
(description.md missing the numbers). Run in five
per-category batches (`--plan`, same 3B model) because VM
overlay resets killed long single runs during this session;
batch files
`devdeck-bench-2026-11-30-1.5.0-plan-{generality,speed,safety,reliability,resource-efficiency}.json`
are the raw evidence, merged with recomputed summary and
leaderboards.

## What 1.2.0 changed, in benchmark terms

- Own benchmark: **11/12 → 12/12** (git-workflow closed by the
  five new git-write tools).
- SWE subset: **5/5 → 5/5** (unchanged — the tool path already
  worked; the subset does not test git-write tools).
- Tool count: **42 → 80**. Tests: **73 → 110**.
- Official SWE-bench: **not measured → not measured**. That is
  the honest standing, and it is the single biggest gap left.

## What 1.3.0 changed, in benchmark terms

- BFCL v4 40-task spread (3B): **10/38 → 18/38 (+21.1 pts)**.
  Head-to-head on the 26 tasks the raw control scores:
  **harness 8 → 16, control 15** — the 27-point gap is closed
  and reversed by one task. Irrelevance 1/6 → 6/6.
- DevDeck Bench (3B): **25/32 → 24/32 (−1, within 3B
  run-to-run variance)** — generality 3/9 → 1/9, resource
  efficiency 5/6 → 6/6, everything else unchanged.
- Prompt tokens (BFCL): **460,674 → 395,392 (−14%)**;
  completion tokens 12,472 → 6,069; model calls 184 → 136.
- Own benchmark: **12/12 → 12/12**. SWE subset: **5/5 → 5/5**.
  Tests: **171 → 184** (13 new 1.3.0 loop tests).
- Multi-turn BFCL: **0/8 → 0/8** — confirmed model weakness,
  not a harness bug. Web_search: **0/2 → 0/2** (DuckDuckGo
  backend still degraded behind this VM's proxy).
- What 1.3.0 did **not** buy: a frontier-model number, a
  7B leg for the degradation curve, or generality on
  DevDeck Bench. All three still need a model key or a
  bigger machine from Polash.

## What 1.4.0 changed, in benchmark terms

- BFCL v4 40-task spread (3B): **18/38 → 15/38 (−7.9 pts)**.
  Head-to-head on the 26 tasks the raw control scores:
  **harness 16 → 13, control 15** — the 1.3.0 lead is
  reversed. Control unchanged and byte-identical to 1.3.0
  (15/26, 29,360 tokens). Irrelevance 6/6 held; memory 2/2
  held.
- DevDeck Bench (3B, --plan): **24/32 → 25/32 (+1)** —
  generality 1/9 → 2/9 (gen-05, gen-07 flipped to pass),
  everything else unchanged. Plan mode is optional and off
  by default for BFCL.
- Prompt tokens (BFCL, shipped config): **395,392 →
  442,097 (+12%)** — more model calls (148 vs 136), not
  schema size. With compression on the run used 277,482
  (−30%) but scored 13/38; compression and the boilerplate
  strip are opt-in flags now, not defaults.
- Multi-turn BFCL: **0/8 → 0/8 under every mitigation
  tried** (nudge, re-prompt, 6 steps/turn) — confirmed
  model limit. Web_search: **0/2 → 0/2** (backend fixed,
  failures now model limits).
- Own benchmark: **12/12 → 12/12**. SWE subset: **5/5 →
  5/5**. Tests: **184 → 204** (20 new 1.4.0 tests).
- What 1.4.0 did **not** buy: any BFCL gain on this 3B
  model, a frontier-model number, or a 7B leg for the
  degradation curve. All three still need a model key or a
  bigger machine from Polash. The honest 1.4.0 story is
  infrastructure (a working web_search backend, plan mode,
  measured-and-reverted prompt experiments) rather than a
  higher score.

## What 1.5.0 changed, in benchmark terms

- BFCL v4 40-task spread (3B): **15/38 → 15/38 (no change,
  zero flips)**. Head-to-head on the 26 tasks the raw
  control scores: **harness 13, control 15** — unchanged.
  Control byte-identical to 1.4.0 (15/26, 29,420 tokens).
  Irrelevance 6/6 held; memory 2/2 held.
- DevDeck Bench (3B, --plan): **25/32 → 26/32 (+1)** —
  generality 2/9 → 3/9 (gen-02, gen-08 flipped to pass;
  gen-05 flipped back), everything else unchanged.
- Prompt tokens (BFCL, shipped config): **442,097 →
  431,611 (−2.4%)** on 143 model calls (was 148). The
  breaker still costs four parallel tasks; the 1.5.0
  exemption covers only the new tools and `run-tests`.
- Multi-turn BFCL: **0/8 → 0/8** — confirmed model limit.
  Web_search: **0/2 → 0/2** (backend fixed in 1.4.0,
  failures are model limits).
- Own benchmark: **12/12 → 12/12**. SWE subset: **5/5 →
  5/5**. Tests: **204 → 229** (25 new 1.5.0 tests).
- What 1.5.0 did **not** buy: any BFCL gain on this 3B
  model, a frontier-model number, or a 7B leg for the
  degradation curve. All three still need a model key or a
  bigger machine from Polash. The honest 1.5.0 story is
  developer workflows (six new tools, two skills) with the
  scores holding steady — the features are for daily use,
  not for the benchmark.

## How far this gets DevDeck toward #1

Nowhere near #1 on the scoreboard that matters (published
benchmarks, real users, real Windows runs, real integrations).
1.2.0 closes the gaps code alone can close: git write, a real
GitHub integration, 80 tools, a reproducible benchmark with a
recorded baseline, and a safety proof with a test per claim.
1.3.0 closes the next gap code alone can close: the agent loop
is now native to the shipped product, the harness no longer
loses to the raw model on the raw model's own tasks (16 vs 15
on shared BFCL tasks), and irrelevance is 6/6. What it does
not buy — and what code alone cannot buy — is in
`docs/ROADMAP.md`: stars/users/community, a real Windows run, a
cloud always-on agent, a frontier model, and integrations beyond
GitHub. Until DevDeck is published, run on real Windows, and
measured on a benchmark rivals actually use, any "#1" claim
would be false.
