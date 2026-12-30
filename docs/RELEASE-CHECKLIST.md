# DevDeck 1.8.0 — release checklist

> Record of 1.8.0 (2026-12-02). Its numbers belong to that version.
> The current release is 1.8.4: 346 tests and Electron 45 (see
> [CHANGELOG.md](../CHANGELOG.md) and `package.json`).

This is the honest record of what was verified, what was **not**
verified, and what the releaser must do before anyone distributes
DevDeck 1.8.0. Do not tick a box you have not actually done.

## Verified in this repo (2026-12-02, Linux VM)

- [x] `npm test` — **239 tests, 239 passing, 0 failing**
  (pairing, PC policy, redaction, injection scanner, MCP client +
  server, bots, sandbox config, checkpoints, tools/router/
  integrations/screen, GitHub client against a local stub server,
  git-write validation + real git workflow in a scratch repo,
  data tools, security proof, agent loop, Gemini provider,
  rivals harness, DevDeck Bench).
- [x] `node --check` passes on every JS file (`npm run check`):
  `main.js`, `pairing.js`, `preload.js`, `src/renderer.js`,
  `src/persona.js`, `src/redact.js`, `src/injection-scan.js`,
  `src/pc-policy.js`, `src/bots.js`, `src/mcp-client.js`,
  `src/mcp-server.js`, `src/sandbox.js`, `src/checkpoints.js`,
  `src/tools.js`, `src/router.js`, `src/integrations.js`,
  `src/screen.js`, `src/github.js`, `src/data-tools.js`,
  `src/agent-loop.js`, `src/pr-review.js`, `src/dev-workflows.js`,
  `src/api-request.js`, `src/providers/*.js` (provider, demo,
  openai, ollama, custom, gemini), `scripts/*.js`,
  `benchmarks/rivals/lib/*.js`, `benchmarks/devdeck-bench/lib/*.js`,
  `tests/*.test.js`, and the five SWE-subset `check.js` files.
- [x] Own benchmark (`npm run benchmark`): **12/12 on 1.8.0**.
  Results: `benchmarks/results/2026-12-01.json`.
- [x] DevDeck-constructed SWE-style subset (`npm run benchmark:swe`):
  **5/5**, each task failing before its fix and passing after.
  Labelled in `docs/BENCHMARKS.md` as NOT official SWE-bench and
  NOT comparable to OpenHands' 77.6%. Results:
  `benchmarks/results/2026-12-01-swe-subset.json`.
- [x] 1.8.0 is a visual redesign only — no new tools (still 86),
  no benchmark change. The 1.6.0 numbers still stand (BFCL 15/38
  on the 40-task spread, DevDeck Bench 26/32); see
  `docs/BENCHMARKS.md` and `CHANGELOG.md`.
- [x] Safety proof: `docs/SECURITY-PROOF.md` — every claim
  (default-deny, spend cap, redaction, injection scanner,
  checkpoint-before-mutation, dangerous-command refusal, blocked
  paths, symlink escape, sensitive-app refusal, merge conflicts,
  GitHub token handling, git-write validation, process-kill
  allowlist, pairing lockout) has a named passing test.
- [x] No hardcoded secrets found by grep (`sk-`, tokens, keys,
  passwords) outside redaction-pattern regexes in `src/redact.js`
  and the token-redaction helper in `src/github.js`. GitHub token
  comes from the `GITHUB_TOKEN` environment variable only.
- [x] No `eval` / `Function(` / dynamic code execution in the app.
  The calculator is a small parser, not `eval`.
- [x] Bridge binds `127.0.0.1:49200` only; no `0.0.0.0` anywhere
  except a comment stating it never binds it.
- [x] `npm install` from a clean checkout works on this VM
  (devDependencies: Electron 33, electron-builder 25). Last
  verified for 1.2.0; `npm ci` in this repo still succeeds on
  1.8.0 (it runs as part of `npm test` verification and CI).
- [x] Fixed in 1.8.0: the command palette's hint said "Esc to
  close" but Escape never closed it — it does now. (Also fixed
  in 1.7.0: the empty message list split the column in half and
  clipped the empty state; it is hidden while empty.)

## NOT verified — must be done on real Windows before distributing

- [ ] **Build on real Windows**: `npm install`, `npm start`,
  `npm run dist` on Windows 10 and Windows 11 (x64). The installer
  has never been built or run on Windows yet — Electron was only
  verified on this Linux VM.
- [ ] **Clean-machine install test**: install
  `dist\DevDeck-Setup-1.8.0.exe` on a fresh Windows 10 VM and a
  fresh Windows 11 VM (no Node.js, no DevDeck). Confirm the app
  launches, demo chat works, and a PC task (create a folder on
  Desktop) works with approval.
- [ ] **Interactive delight pass**: click through onboarding,
  reactions, confetti, command palette, Bots view, sandbox-mode
  selector, MCP tools list, Tools view (86 tools), and the control
  banner in a real GUI. These were verified structurally (IDs
  exist, preload works), not by clicking.
- [ ] **GitHub integration on Windows**: set `GITHUB_TOKEN` in
  the environment, list repos/issues, create an issue, and confirm
  the token never appears in the Activity Log or any file.
- [ ] **Git write tools on Windows**: `git-add`, `git-commit`,
  `git-branch-create`, `git-checkout`, `git-merge` against a real
  repo on Windows (the tests ran git on Linux only), including a
  real merge conflict — confirm DevDeck reports it and does not
  auto-resolve it.
- [ ] **Windows Sandbox mode**: run `scripts\windows-sandbox.ps1`
  on a Windows Pro machine with Sandbox enabled; confirm the
  `.wsb` launches, folders map read-only, and DevDeck refuses host
  commands in that mode until the Sandbox is launched.
- [ ] **Scheduled task**: run `scripts\install-scheduled-task.ps1`
  on Windows; confirm the task appears in Task Scheduler, launches
  DevDeck with `--run-scheduled`, runs a due routine, and exits.
- [ ] **DPAPI key storage**: confirm the API key survives a restart
  on real Windows via `safeStorage` (DPAPI), and that the one-time
  migration from v0.3.0 localStorage works.
- [ ] **MCP against a real server**: the MCP client was tested
  against a fake stdio server in `tests/`; test it against a real
  MCP server (e.g. the filesystem server) on Windows.
- [ ] **Sign the installer**: see `docs/SIGNING.md`. The installer
  is **not signed** in this repo.
- [x] **Replace `<username>`**: in `package.json` (`repository`,
  `bugs`, `homepage`), `packaging/winget.yaml`, and the README
  clone URL, with the real GitHub username/org. Done 2026-11-29:
  `problemsolver-web`, confirmed from Polash's GitHub profile.
- [x] **Add a real screenshot** at `docs/screenshot.png` — taken
  2026-12-02 in this VM: headless Electron under Xvfb (display
  :99), `src/index.html` captured via Chrome DevTools Protocol
  (`Page.captureScreenshot`) after skipping first-run onboarding
  with the real Skip button. It shows the real 1.8.0 app: the
  "Deck." empty state with the supplied mark, the idea-of-the-day
  tile, suggestion chips, the Chat / Computer / Tools / Screen /
  Skills / Bots sidebar, Demo mode, and the Bridge status. A
  Windows screenshot of the main chat would still be nicer for
  the README — consider replacing it after the clean-machine
  install test.
- [ ] **Fill in `InstallerSha256`** in `packaging/winget.yaml` from
  the signed build, and run `winget validate`.
- [ ] **Version badge**: verify the README badge matches
  `package.json` (1.8.0 — already updated in this repo).
- [ ] **Tag the release**: `git tag v1.8.0` and push the tag only
  after the items above are done.

## Screenshot (2026-12-02, Linux VM)

Done — see the ticked item above. `docs/screenshot.png` is a real
capture (127,305 bytes, 1200×800) from a headless Electron run in
this VM. No screenshot was faked. It replaces the 2026-11-28
capture, which predated the 1.7.0 / 1.8.0 redesigns.

## What the releaser must never do

- Never distribute an unsigned `.exe` as if it were a signed
  release, and never ask users to "just click through SmartScreen".
- Never commit a `.pfx`, `.p12`, or certificate password
  (`.gitignore` now excludes them — check before every commit).
- Never claim DevDeck is "the best in history", "#1", or "a
  thousand times better" than anything — those were directions,
  not measured facts. The honest comparison is
  `docs/WHY-DEVDECK.md` and the scoreboard is
  `docs/BENCHMARKS.md` (official SWE-bench: not measured).
