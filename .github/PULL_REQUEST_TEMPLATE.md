## Summary

<!-- What does this change do, and why? Link the issue it addresses.
     PRs without a linked issue or with scope beyond their issue may
     be closed without review. -->

## How I tested it

<!-- Commands run and what you observed. For example: npm test,
     npm run check, a PC task in chat, a bridge curl call. -->

## Security implications

<!-- Does this touch PC control, the bridge, pairing, IPC, approvals,
     or credentials? If so, how is it still safe? (Allowed folders,
     approvals, localhost-only, token auth, sender validation.) -->

## Reviewer security checklist (maintainer completes before merge)

Every PR — including Dependabot and other bots — is treated as
hostile until proven otherwise. No merge without every box checked:

- [ ] Full diff read line-by-line (not just the summary); scope matches the linked issue, nothing extra.
- [ ] No secrets, tokens, or credentials in the diff or commit history; gitleaks check green.
- [ ] Dependency/lockfile changes audited: every new/changed package justified, no new install scripts, no binary blobs, integrity hashes present.
- [ ] Hidden-behaviour check: no obfuscated/minified code, no new network calls, no new env/file access, no telemetry.
- [ ] CI/workflow changes (if any) reviewed separately: actions SHA-pinned, permissions least-privilege, no `pull_request_target` with untrusted checkout.
- [ ] Bug/regression check: full test suite + CI + CodeQL + audit checks green on the exact head commit.
- [ ] Security-sensitive paths (see CODEOWNERS) got owner review.

## Author checklist

- [ ] I did not add a Muse API endpoint, Muse service URL, or any claim that DevDeck includes Muse AI.
- [ ] I did not commit any API key, token, or credential.
- [ ] New PC actions go through `executePcAction` in `main.js` and respect allowed folders / blocked paths.
- [ ] New IPC handlers are registered via `handleIpc` (sender-validated) and expose the minimum surface in `preload.js`.
- [ ] Docs updated if behaviour changed (README.md, `docs/PROVIDERS.md`, or `bridge/README.md`).
