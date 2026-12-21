# DevDeck integrations — v1.2.0

A pluggable integration system. It is **not** a fake Composio: DevDeck
does not pretend to connect to services it has no connection to, and it
does not broker tokens. There are three kinds of integration:

| Status | Meaning |
|---|---|
| **Works now** | Built in. Works on this PC with no account, no token, no third-party service. |
| **Needs your MCP server** | DevDeck documents the exact setup. You install the MCP server yourself, with your own credentials. DevDeck never sees or stores those credentials. |
| **Not built yet** | A roadmap idea, labelled honestly. |

The registry lives in `src/integrations.js`; this file and the
Settings > Integrations list are generated from it.

## Works now (no account, no token)

### Local Files
Read, write, search, and organise files inside your allowed folders —
the same tools as the Tools view (`list-files`, `folder-tree`,
`search-files`, `search-content`, `read-file`, `write-file`,
`append-file`, `create-folder`, `delete-file`, `rename-file`,
`copy-file`, `move-file`, `file-info`, `create-note`).
Setup: allow a folder in Settings > PC Access. That's it.

### Local Git
Git for repos inside allowed folders: `git-status`, `git-log`,
`git-diff`, `git-branch` (read-only) plus, since 1.2.0, `git-add`,
`git-commit`, `git-branch-create`, `git-checkout`, `git-merge`.
Only those fixed subcommands run, via `execFile` with no shell.
Branch names are validated; commit messages are non-empty and max
500 chars; commit and merge snapshot the working tree (checkpoints)
and record HEAD first; a merge conflict is reported, never
auto-resolved. There is no clone, push, or pull.
Setup: install git on Windows and point DevDeck at a folder that is a
git repo. Write tools ask for approval first (Edit category).

### Web (fetch)
Fetch pages from domains you allow, or check whether a URL is up
(`web-fetch`, `web-check`, `web-fetch-text`). Content is
injection-scanned before Deck acts on it.
Setup: add domains in Settings > Web fetch allowlist, e.g.
`example.com`. The allowlist starts empty, so fetching is off until
you allow a domain.

### GitHub (built-in, since 1.2.0)
A real GitHub REST API client (`src/github.js`): `github-list-repos`,
`github-list-issues`, `github-list-prs`, `github-create-issue`,
`github-comment-issue`, `github-pr-diff`. Reads need Network allowed
in Settings > PC Access (Network is Deny by default); writes ask for
approval first.
Setup:
1. Create a fine-grained personal access token on GitHub
   (read-only scopes for reads; `issues:write` only if you want to
   create issues or comment).
2. Set it as the `GITHUB_TOKEN` environment variable before starting
   DevDeck (or `DREAM_GITHUB_TOKEN`). Do not paste the token into
   DevDeck settings or chat — DevDeck reads it from the environment
   only, never stores it, and redacts it from error messages.
3. Delete the token on GitHub if you ever remove it.
The old via-MCP path still works if you prefer it — see docs/MCP.md.

## Needs your MCP server (your credentials, your server)

These are **documented stubs**. DevDeck ships no connection to these
services and stores no credentials for them. The setup steps in
Settings > Integrations are the same as below.

### Gmail (via MCP)
Read and draft mail through a Gmail MCP server you run yourself.
1. Get a Gmail MCP server (for example, an open-source gmail-mcp
   package) and run it with **your** Google credentials, following
   that project's own setup — do not paste a Google password or OAuth
   secret into DevDeck.
2. In DevDeck, Settings > MCP servers, add it: name `gmail`,
   command `npx`, args as that project documents.
3. Test it with "List MCP tools" before asking Deck to use it.
   Revoke access in Google if you ever remove it.

### Google Calendar (via MCP)
Read events and propose new ones through a Calendar MCP server you
run yourself. Same pattern as Gmail: your server, your Google
credentials, test with "List MCP tools" first.

### Slack (via MCP)
Read channels and post through a Slack MCP server you run yourself,
with a Slack app token you create. Same pattern: your server, your
token, do not paste the token into DevDeck, test with "List MCP
tools" first, revoke in Slack if you remove it.

## Not built yet

### Outlook mail (idea)
Planned: mail through a Microsoft Graph MCP server. Not built in
1.2.0 — listed so the roadmap is honest. The same MCP pattern as
Gmail will apply when it is: your own server, your own credentials,
no token broker.

## Writing your own integration

An integration is an entry in `src/integrations.js` plus the tools it
uses (from `src/tools.js`) or an MCP server config. If it needs a
third-party service, it must be a `mcp` stub with exact setup steps
and the "do not paste secrets" warning — never a fake built-in that
claims to work out of the box. See `docs/MCP.md` for how MCP servers
are configured and tested.
