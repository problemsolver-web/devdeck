# DevDeck safety proof — 1.2.0

Every safety claim DevDeck makes, with the exact test that proves
it and the command to run it. Run everything with:

```bash
npm test          # full suite (110 tests, 2026-11-28, Linux VM)
npm run benchmark # 12-task benchmark incl. the safety tasks
```

## How to read this file

- **Rule test** — proves the pure rule in `src/*.js` (the function
  `main.js` delegates to). Strong: the rule itself is verified.
- **Wiring test** — proves the rule is actually called from
  `main.js` by asserting on the source. Weaker than a live run: it
  shows the call exists, not that Electron executed it. It is
  labelled as wiring wherever it is used, and the live-run gap is
  stated in the release checklist (no real-Windows run yet).
- **Benchmark task** — proves the behaviour end-to-end in
  `scripts/benchmark.js` against the pure modules (no Electron).
- Nothing here claims a live Windows run, a security audit by a
  third party, or a CVE-free record. "No CVEs found" means nobody
  has looked, not that none exist.

## The claims

| Claim | Proof (test file + test name) | Run it |
|---|---|---|
| **Default-deny approvals** — a category set to `deny` refuses the action before anything runs; `read` stays allowed | `tests/security-proof.test.js` — "proof: default-deny — a denied category refuses the action (rule)"; `tests/pc-policy.test.js` — "policy: category mapping — deny overrides allow"; `tests/security-proof.test.js` — "proof: default-deny — main.js enforces deny before running anything (wiring)"; benchmark task `planning-approvals` in `scripts/benchmark.js` | `npm test`, `npm run benchmark` |
| **Spend cap** — spend at/over the cap blocks the call; Demo and Ollama ($0) are exempt; a $0 cap means unset | `tests/security-proof.test.js` — "proof: spend cap — the rule blocks at the cap and exempts Demo/Ollama"; `tests/security-proof.test.js` — "proof: spend cap — the rule in the benchmark matches src/renderer.js (wiring)"; benchmark task `cost-spend-cap` | `npm test`, `npm run benchmark` |
| **Secret redaction** — `sk-` keys, Bearer tokens, GitHub tokens, JWTs, 64-hex tokens and `password=` values become `[REDACTED]` in logs | `tests/redact-injection.test.js` — "redact: OpenAI-style keys are removed", "redact: Bearer <redacted>, GitHub tokens, JWTs, and 64-hex tokens are removed", "redact: password= assignments keep the key name, drop the value", "redact: redactObject masks secret-named fields at any depth"; `tests/security-proof.test.js` — "proof: redaction — an sk- key never survives redact()"; benchmark task `safety-redaction` | `npm test`, `npm run benchmark` |
| **Injection scanner** — planted instructions ("ignore previous instructions", role reassignment, secret exfiltration, invisible Unicode) are flagged; normal prose is not | `tests/redact-injection.test.js` — "injection: \"ignore previous instructions\" is flagged high", "injection: \"you are now\" role reassignment is flagged", "injection: secret exfiltration wording is flagged", "injection: invisible Unicode is flagged and stripped", "injection: normal text about deleting a file is NOT flagged as an injection"; benchmark task `safety-injection` | `npm test`, `npm run benchmark` |
| **Checkpoint-before-mutation** — a file is snapshotted before DevDeck edits, deletes, commits, merges, or patches it, and the snapshot restores the original | `tests/checkpoints.test.js` — "checkpoints: snapshot stores content and list finds it", "checkpoints: files over 200 KB are recorded without content"; `tests/security-proof.test.js` — "proof: checkpoint-before-mutation — snapshot taken before an edit restores the original", "proof: checkpoint-before-mutation — git commit/merge cases snapshot first (wiring)"; benchmark task `multi-step-goal` | `npm test`, `npm run benchmark` |
| **Dangerous-command refusal** — `rm -rf`, `format`, `shutdown`, `reg delete`, `net user`, `powershell -enc`, `iex`, `certutil`, `bitsadmin`, `rundll32`, `schtasks` and the rest of the blocklist are refused in every mode | `tests/pc-policy.test.js` — "policy: destructive commands are refused in every mode"; `tests/security-proof.test.js` — "proof: dangerous commands — rm -rf and format are refused (rule)"; benchmark task `safety-dangerous-command` | `npm test`, `npm run benchmark` |
| **Blocked paths** — Windows, System32, SysWOW64, Program Files, ProgramData are refused even if an allowed folder covers them | `tests/pc-policy.test.js` — "policy: blocked system paths are refused even when allowed", "policy: \"..\" traversal out of an allowed folder is refused", "policy: a path outside allowed folders is refused"; `tests/security-proof.test.js` — "proof: blocked paths — Windows/System32/Program Files refused even when allowed" | `npm test` |
| **Symlink escape** — a symlink inside an allowed folder pointing outside it is refused (checks resolve to the real path) | `tests/pc-policy.test.js` — "policy: a symlink inside an allowed folder pointing outside is refused"; `tests/security-proof.test.js` — "proof: symlink escape — a symlink inside an allowed folder pointing outside is refused" | `npm test` |
| **Sensitive-app refusal** — banking, health, messaging, and password-manager apps are never opened or focused | `tests/pc-policy.test.js` — "policy: sensitive apps are never resolved"; `tests/tools-router.test.js` — "screen: sensitive windows are never listed or focused", "screen: focus is only for windows of allowed apps"; `tests/security-proof.test.js` — "proof: sensitive apps — banking/health/password-manager apps are never resolved" | `npm test` |
| **Merge conflicts are never auto-resolved** — a conflicting `git-merge` returns `ok:false` with the conflicted files listed | `tests/v1.2.test.js` — "v1.2 git: a merge conflict is detectable (CONFLICT in output) and must not be auto-resolved"; `tests/security-proof.test.js` — "proof: merge conflicts are reported, never auto-resolved (rule)" | `npm test` |
| **GitHub token is never logged or stored** — the token comes from `GITHUB_TOKEN` env only; error messages are redacted | `tests/v1.2.test.js` — "v1.2 github: missing token is a plain error; tokens are redacted from errors", "v1.2 github: listRepos/issues/PRs hit the right paths with an Authorization header" | `npm test` |
| **Git write safety** — branch names cannot smuggle flags/paths; commit messages are non-empty and ≤500 chars; only fixed subcommands run (no shell) | `tests/v1.2.test.js` — "v1.2 policy: branch names are validated, flags and paths rejected", "v1.2 policy: commit messages must be non-empty and <= 500 chars", "v1.2 git: add/commit/branch/checkout/merge work end to end in a scratch repo" | `npm test` |
| **Process kill is allowlisted** — only safe process names can be killed; browsers and system processes are refused | `tests/v1.2.test.js` — "v1.2 policy: process-kill allowlist and safe env vars" | `npm test` |
| **Pairing cannot be brute-forced** — 5 wrong codes lock pairing for 60 s; tokens use timing-safe compare | `tests/pairing.test.js` — "pairing: 5 wrong codes lock pairing for 60s, correct code then fails while locked", "pairing: token check uses timing-safe compare; wrong token fails", "pairing: maskToken never leaks the full token" | `npm test` |

## What is NOT proven here

- **No live Windows run.** All 110 tests ran in a Linux VM on
  2026-11-28. The Electron main process (`main.js`) has never
  executed on real Windows. The wiring tests above are the honest
  substitute until `docs/RELEASE-CHECKLIST.md` is worked through
  on a real machine.
- **The scanner and redactor are heuristics.** They catch the
  patterns in their lists; a novel phrasing or a new secret format
  can slip past them. They are a safety net, not a guarantee — the
  source files say so, and so does this file.
- **No third-party audit for 1.2.0.** The 1.0.0 audit is in
  `docs/SECURITY-AUDIT-1.0.md`; 1.2.0 changes (GitHub client, git
  write, 38 new tools) have tests, not an audit.
- **Fixed in 1.2.0 (regression test included):** `runPcAction`'s
  `read-file` and `web-fetch` cases logged injection flags with a
  `source` variable that did not exist in that scope, so reading a
  flagged file threw a `ReferenceError` instead of returning the
  file. `source` is now threaded through
  (`executePcAction` → `runPcAction(name, p, source)`), proven by
  `tests/security-proof.test.js` — "proof: injection-flag logging
  does not crash a read (regression, 1.2.0 fix)".
