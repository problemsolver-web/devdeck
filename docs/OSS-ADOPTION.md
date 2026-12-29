# OSS adoption log

Policy: mechanisms from top OSS agents are **reimplemented**, never
copied, unless a dependency is adopted under MIT/Apache-2.0/BSD with
attribution. GPL/AGPL/FSL/proprietary projects are ideas-only.
Full research: 2026-12-29 adoption report (stars/licenses verified
via GitHub API that day).

## 2026-12-29 wave (DevDeck 1.8.5)

| Mechanism | Inspired by | License of source | How adopted |
|---|---|---|---|
| Doom-loop window detection (A-B-A-B oscillation, warn at 3rd identical call in 6, trip at 4th) | OpenCode (MIT, 237k★) | MIT | Reimplemented in `src/agent-loop.js`, tests `tests/v1.8.5.test.js` |
| Tool-arg repair (stringified number/boolean/JSON coerced to schema type, logged) | Cline (Apache-2.0), OpenCode | Apache-2.0/MIT | Reimplemented; never invents missing required args |
| Compaction digest (first-line + size instead of blind truncation) | Goose (Apache-2.0), OpenCode prune-then-summarize | Apache-2.0/MIT | Reimplemented in `compactMessages` |

Already present before this wave: repeat-call breaker, streak
nudge, context compaction, plan mode, Gemini thoughtSignature
carry-through + merged functionResponse in the benchmark harness.

## Rejected / deferred

- Claude Code (proprietary), Crush (FSL-1.1), Zed core (GPL),
  AutoGPT platform (Polyform): ideas only, no code/prompts.
- Wholesale fork of any top agent: shape/license/maintenance mismatch.
- Next candidates: graceful max-steps summary landing (OpenCode),
  approval as durable interrupt/resume (LangGraph semantics, MIT),
  bounded frozen memory (Hermes, MIT), per-model prompts.
  Verify shipped Gemini OpenAI-compat thought-signature handling
  (`extra_content`) with a captured trace before changing it.
