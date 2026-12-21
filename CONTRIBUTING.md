# Contributing to DevDeck

Thanks for helping make DevDeck better. DevDeck is an open-source AI desktop app for Windows — a Muse-style desktop shell with a built-in assistant, PC control, a localhost bridge, and a pluggable AI provider system.

## How to contribute

1. Fork the repo and create a branch from `main`:
   `git checkout -b my-feature`
2. Make your change. Keep it focused — one feature or fix per pull request.
3. Run the checks:
   - `node --check main.js && node --check preload.js && node --check pairing.js && node --check src/renderer.js`
   - `node -e "JSON.parse(require('fs').readFileSync('package.json','utf8')); console.log('package.json OK')"`
   - If you can, `npm install` and `npm start` on Windows and try the feature.
4. Update the docs if your change affects behaviour (README.md, docs/PROVIDERS.md, or bridge/README.md).
5. Open a pull request using the template in `.github/PULL_REQUEST_TEMPLATE.md`. Describe what changed, how you tested it, and any security implications.

## Ground rules

- **No fake integrations.** Do not add a Muse API endpoint, a Muse service URL, or a claim that DevDeck includes Muse AI. Muse has no public API for this. DevDeck is a framework: developers plug in the AI provider they have access to (see `docs/PROVIDERS.md`).
- **No secrets in code.** Never commit an API key, token, or credential. Keys belong in Settings, stored locally on the user's PC.
- **PC control stays safe.** Any new PC action must go through the single execution path in `main.js` (`executePcAction`), respect allowed folders and blocked paths, and ask the user first in the UI unless "Always allow for this session" is on. Destructive bridge commands must still ask unless "Auto-approve from paired agent" is on.
- **Bridge stays local.** The bridge binds `127.0.0.1` only — never `0.0.0.0`. Every bridge command needs the pairing token.
- **Keep the UI original.** DevDeck branding is original. Do not copy another product's name, logo, or exact UI copy.
- **Keep it Windows-first, cross-platform tolerant.** The app targets Windows, but it should still start (with PC features gracefully unavailable) on other platforms where possible.

## Reporting bugs

Use the issue template in `.github/ISSUE_TEMPLATE.md`. Include your Windows version, Node.js version, DevDeck version, steps to reproduce, and what you expected. Never paste an API key or pairing token into an issue.

## Code style

- Plain JavaScript, no build step for the app code. Keep files readable and commented where the "why" is not obvious.
- Providers live in `src/providers/` and follow the interface in `src/providers/provider.js`.
- Prefer small, reviewable pull requests over large ones.
