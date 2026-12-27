# Contributing to DevDeck

Thanks for helping make DevDeck better. DevDeck is an open-source AI
desktop app for Windows — a Muse-style desktop shell with a built-in
assistant, PC control, a localhost bridge, and a pluggable AI provider
system. It is maintained by a single maintainer (Polash); small,
focused, well-tested pull requests are the fastest way in.

By participating you agree to the
[Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through
[SECURITY.md](SECURITY.md) (private reporting), never a public issue.

## New here? Start with a good first issue

Look for issues labelled
[`good first issue`](https://github.com/problemsolver-web/devdeck/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
— each one states its scope and acceptance criteria. Issues labelled
`help wanted` are larger or need a Windows machine / specific
expertise. Comment on the issue before starting so work is not
duplicated; if nobody has replied within a week, a polite ping is
fine. No permission is needed to open an issue or a pull request.

Good first contributions that are always welcome: documentation
fixes, tests for untested modules, accessibility fixes in the
renderer, and provider/integration work that follows the existing
interfaces.

## Development setup

Requirements: Windows 10/11 (64-bit) for the full app; the test suite
also runs on Linux. Node.js 20+ (includes npm).

```powershell
git clone https://github.com/problemsolver-web/devdeck.git
cd devdeck
npm install
npm start        # opens DevDeck in demo mode — no API key needed
```

Demo mode needs no key: chat works with canned replies and PC tasks
work with approvals. To try a real model, add your own provider key
in Settings (see [docs/PROVIDERS.md](docs/PROVIDERS.md)); never put a
key in code, tests, or an issue.

## Tests and checks

Run these before opening a pull request; CI runs the same checks
(`.github/workflows/ci.yml`: syntax check, unit tests, headless
Electron smoke test with a rejected-pairing check):

```powershell
npm run check    # node --check on every JS file in the repo
npm test         # node:test suite in tests/
```

- Add or update tests for the behaviour you change. Security claims
  need a proving test — see [docs/SECURITY-PROOF.md](docs/SECURITY-PROOF.md).
- If you can, run `npm start` on Windows and try the feature by hand;
  say in the PR what you actually ran. "Not tested on Windows" is an
  acceptable, honest answer — an untested claim is not.
- Update the docs if behaviour changes (README.md,
  docs/PROVIDERS.md, bridge/README.md) and add a CHANGELOG.md entry
  under `[Unreleased]` if one exists, otherwise at the top.

## Pull request process

1. Fork the repo and branch from `main`: `git checkout -b my-fix`.
2. Keep the change focused — one feature or fix per pull request.
   Prefer small, reviewable PRs over large ones.
3. For design-level changes (new PC actions, approval/policy changes,
   bridge/pairing changes, new providers), open an issue first and
   describe the security implications before writing code.
4. Open the PR using `.github/PULL_REQUEST_TEMPLATE.md`: what
   changed, how you tested it, and the security implications.
5. The maintainer reviews and merges. Silence is not approval; if a
   PR sits for two weeks, ping it once.

### PR security gate (enforced)

Every PR — including Dependabot and other bots — is treated as
hostile until proven otherwise. The `protect-main` branch ruleset
enforces: changes land via PR, 1 approving review, code-owner
review for security-sensitive paths (`.github/CODEOWNERS`), review
threads resolved, and required status checks green on the head
commit (`test`, `audit`, `secrets`/gitleaks, `CodeQL`). Before
merging, the maintainer completes the security checklist in the PR
template: line-by-line diff review, secret scan, dependency and
lockfile audit (new deps, install scripts, and binary blobs are red
flags), hidden-behaviour check (obfuscated code, new network/env/
file access, workflow changes), and scope check against the linked
issue. When in doubt, the PR is held, not merged to be polite or
fast. The repository admin retains a ruleset bypass so the solo
maintainer's direct-push workflow is not locked out; the bypass is
for the maintainer's own verified commits, never a shortcut around
reviewing someone else's PR.

## Ground rules

- **No fake integrations.** Do not add a Muse API endpoint, a Muse
  service URL, or a claim that DevDeck includes Muse AI. Muse has no
  public API for this. DevDeck is a framework: developers plug in the
  AI provider they have access to (see `docs/PROVIDERS.md`).
- **No secrets in code.** Never commit an API key, token, or
  credential. Keys belong in Settings, stored locally on the user's
  PC in OS credential storage.
- **PC control stays safe.** Any new PC action must go through the
  single execution path in `main.js` (`executePcAction`), respect
  allowed folders and blocked paths, and ask the user first in the UI
  unless "Always allow for this session" is on. Destructive bridge
  commands must still ask unless "Auto-approve from paired agent" is
  on. See [SECURITY.md](SECURITY.md).
- **Bridge stays local.** The bridge binds `127.0.0.1` only — never
  `0.0.0.0`. Every bridge command needs the pairing token.
- **Keep the UI original.** DevDeck branding is original. Do not copy
  another product's name, logo, or exact UI copy.
- **Keep it Windows-first, cross-platform tolerant.** The app targets
  Windows, but it should still start (with PC features gracefully
  unavailable) on other platforms where possible.
- **No claims without evidence.** Benchmarks, security properties,
  and platform support are stated only as measured. Honest
  limitations belong in the README/CHANGELOG, not hidden.

## Reporting bugs

Use the bug-report issue template. Include your Windows version,
Node.js version, DevDeck version, provider in use, steps to
reproduce, and what you expected. Never paste an API key or pairing
token into an issue.

## Code style

- Plain JavaScript, no build step for the app code. Keep files
  readable and commented where the "why" is not obvious.
- Providers live in `src/providers/` and follow the interface in
  `src/providers/provider.js`.
- Contributions are MIT licensed, like the project (see LICENSE).
