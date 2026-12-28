# DevDeck roadmap — the #1 program

> Written for 1.2.0 and extended for 1.3.0 (November 2026). The
> tool and test counts below are from those versions. Since then:
> DevDeck is public on GitHub (December 2026) and the current
> release is 1.8.4, with 86 tools and 346 tests. See
> [CHANGELOG.md](../CHANGELOG.md).

DevDeck 1.2.0 is the "#1 program" release. This file says what
that program actually is: what 1.2.0 closes, what remains, and
what the next release must do. It is written to be read next to
`docs/BENCHMARKS.md` (the scoreboard) and
`docs/WHY-DEVDECK.md` (the honest comparison).

## Where DevDeck stands after 1.2.0

The Nov 2026 research report's verdict still holds: **DevDeck is
not better than all open-source AI agent projects on all aspects.**
1.2.0 does not change that verdict — it changes how far DevDeck
is from it, and it makes the distance measurable instead of
rhetorical.

| Measure | 1.1.0 | 1.2.0 |
|---|---|---|
| Tools | 42 | 80 |
| Tests passing | 73 | 110 |
| Git | read-only | full write (add/commit/branch/checkout/merge, conflicts never auto-resolved) |
| Real integrations | 0 (all stubs) | 1 (GitHub) |
| Own benchmark | none | 12 tasks, 12/12 (baseline 11/12 recorded first) |
| SWE-style subset | none | 5/5, labelled NOT official SWE-bench |
| Official SWE-bench | not measured | **not measured** |
| Safety proof | claims in docs | a named passing test per claim (`docs/SECURITY-PROOF.md`) |
| Screenshot | missing (placeholder) | real (headless Electron, onboarding view) |
| Stars / users | 0 / 0, unpublished | 0 / 0, unpublished |
| Real Windows run | never | never |
| Installer | unsigned | unsigned |

## What 1.2.0 closes

- **Git write.** The single biggest capability gap in DevDeck's
  own benchmark: the git-workflow task went from FAIL (tools did
  not exist) to PASS. Commit/merge checkpoint first; conflicts
  are reported, never auto-resolved.
- **A real integration.** GitHub is now a working REST client
  with a token from the environment only. Gmail, Calendar, and
  Slack are still MCP stubs — one real integration does not make
  an ecosystem, and this file does not pretend it does.
- **Tool count.** 42 → 80. That closes the count gap with Hermes
  (40–60+) and then some. A count is not a capability benchmark,
  and nobody on this project should quote "80 tools" as if it
  beat a rival's benchmark score.
- **Measurability.** Before 1.2.0 there was no benchmark at all,
  so "better" was an opinion. Now there is a 12-task benchmark
  with a recorded 1.1.0 baseline, a 5-task SWE-style subset with
  its limits labelled, and a scoreboard that uses only the
  research report's numbers. The headline result is honest:
  own benchmark 12/12, official SWE-bench not measured.
- **Safety proof.** Every safety claim now names its proving
  test. The 1.1.0 `source`-variable bug in the injection-flag
  logging path was found and fixed while building it — the proof
  work paid for itself.
- **A real screenshot.** `docs/screenshot.png` exists now and is
  a genuine capture, not a mock.

## What 1.3.0 closes

The BFCL verdict (2026-11-29: harness 10/38 vs raw-model control
15/26 on the same 26 shared tasks, qwen2.5:3b) showed DevDeck's
layer costing ~27 points with a 3B model. 1.3.0 answers it in code:

- **A native tool-calling loop.** The 1.2.0 gap the harness
  exposed — providers returned text only, no `tool_calls`
  anywhere in `src/` or `main.js` — is closed. `src/agent-loop.js`
  ships in the product (PC-like requests the regex parser cannot
  handle now run through it) and the harness adapter wraps the
  same shipped loop, so a BFCL score now measures the product's
  loop, not a benchmark-only one.
- **The loop failure modes.** Repeat-call circuit breaker (2nd
  identical call gets the cached result, 3rd stops the loop),
  same-tool streak nudge, irrelevance rule + unknown-tool guard,
  prompt token diet (truncated feedback + context compaction),
  and a real multi-turn history-order bug fix (turn user messages
  now precede the assistant's replies — 1.2.0 had them backwards,
  which likely contributed to the 0/8 multi-turn score).
- **Measurability, again.** The 1.3.0 BFCL re-run uses the same
  40 tasks, same model, same caps (6/4), plus a fresh raw control
  — the gap is re-measured, not assumed closed. Results in
  `docs/BENCHMARKS.md`. Tests: 110 → 184.

## What remains — things code alone cannot buy

These are structural, not feature gaps. No release that only
writes code can close them:

- **Stars / users / community.** DevDeck has been public since
  December 2026 and is still a young project with one maintainer.
  Rivals have 27k–392k stars (late Nov 2026) and daily releases.
  The only fix is earning trust over time.
  There is no shortcut: a release that claims community it does
  not have is lying.
- **A real Windows run.** At 1.2.0, 110 tests and a headless
  screenshot ran in a Linux VM. The release workflow has since run
  the tests and built the installer on a Windows runner, but nobody
  has installed it on a clean Windows machine. Until `docs/RELEASE-CHECKLIST.md` is worked through on
  a real Windows 10/11 machine, every Windows claim is
  "verified on Linux, believed on Windows".
- **Cloud always-on.** Tray + `--daemon` + Scheduled Task is a
  local answer. Rivals run gateways and clouds. A cloud agent
  needs a server, an ops story, and a funding model — not a
  feature flag.
- **A frontier model.** DevDeck is a shell + agent, not a model
  lab. It can only be as smart as the provider the user plugs in.
  No agent system can close this gap; it would take a model lab.
- **Real integrations beyond GitHub.** One real integration
  (GitHub) vs MausBot's Gmail/Slack/Notion, OpenClaw's
  Gmail/Calendar/Drive, n8n's 1,500+. Each further integration is
  real work (OAuth, scopes, error handling, tests) — and each one
  that is faked instead of built damages trust more than it helps.
- **A published benchmark score rivals actually use.** The own
  benchmark (12/12) and the constructed subset (5/5) are useful
  regression tools. They are not SWE-bench. Running official
  SWE-bench Verified needs model calls (a frontier model via the
  user's key) plus the full harness, and a result that can be
  reproduced by someone else. Until that exists, DevDeck's coding
  ability is unproven against OpenHands' 77.6%.
- **Raw computer use.** Deliberately refused (no mouse/keyboard
  injection — injected input cannot be audited). This is a safety
  lead and a capability trail at the same time. It stays refused
  unless a future version adds it as a separate, explicit opt-in
  with its own approval surface.

## What would actually get DevDeck to #1

In order, and none of them is "add more tools":

1. **Publish it.** Public repo, real README, MIT licence and a
   release tag: done in December 2026 (`v1.8.4`). Still open:
   winget manifest submitted.
2. **Run it on real Windows and say so.** Build the installer,
   clean-machine install test, sign it, fill in the SHA-256.
   Replace `<username>` with the real username — done 2026-11-29:
   `problemsolver-web`, confirmed from Polash's GitHub profile.
3. **Measure coding ability on a real benchmark.** Run official
   SWE-bench Verified (or a documented subset of it, run with
   the real harness) with a named model, and publish the number
   — even if it is low. A low honest number beats a high
   unmeasured claim.
4. **Earn users.** The safety-by-default story (default-deny,
   spend cap, redaction, injection scanner as defaults) is
   DevDeck's genuine edge — the research report says so. It only
   becomes a lead when real users run it, find bugs, and stay.
5. **Add a second real integration.** Gmail via MCP's real path
   (a documented, working Gmail MCP setup) or a second built-in
   integration, with the same token discipline as GitHub.

## Next release — 1.3.0 (planned scope)

- **Second real integration:** Gmail via the MCP real path —
  document and test a working Gmail MCP server setup end to end
  (your own server, your own credentials), or a second built-in
  integration if a clean REST path exists. No fake connections.
- **Windows installer signing prep:** signing docs followed on a
  real Windows machine, `InstallerSha256` filled in,
  `winget validate` passing, `problemsolver-web` in place of `<username>`.
- **Publish to GitHub:** public repo, `v1.2.0` tag (or `v1.3.0`
  if 1.2.0 was never tagged), winget manifest submitted.
  This is the release where DevDeck stops being 0 stars — or
  learns, honestly, why it stays there.
- **SWE-bench attempt:** run the official SWE-bench Verified
  harness (or a documented real-harness subset) with a named
  model and publish the number in `docs/BENCHMARKS.md`, however
  low. If the harness cannot run in the available environment,
  record exactly why instead of substituting another number.
- **Keep the proof honest:** every new claim in 1.3.0 gets a
  test in `docs/SECURITY-PROOF.md` before it gets a bullet in
  the changelog.
