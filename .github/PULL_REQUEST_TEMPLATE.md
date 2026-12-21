## Summary

<!-- What does this change do, and why? -->

## How I tested it

<!-- Commands run and what you observed. For example: node --check, npm start on Windows, a PC task in chat, a bridge curl call. -->

## Security implications

<!-- Does this touch PC control, the bridge, pairing, or credentials? If so, how is it still safe? (Allowed folders, approvals, localhost-only, token auth.) -->

## Checklist

- [ ] I did not add a Muse API endpoint, Muse service URL, or any claim that DevDeck includes Muse AI.
- [ ] I did not commit any API key, token, or credential.
- [ ] New PC actions go through `executePcAction` in `main.js` and respect allowed folders / blocked paths.
- [ ] Docs updated if behaviour changed (README.md, `docs/PROVIDERS.md`, or `bridge/README.md`).
