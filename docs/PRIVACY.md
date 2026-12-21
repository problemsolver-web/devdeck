# DevDeck privacy — what leaves your machine (1.0.0)

Short version: **almost nothing, and only where you told it to.**
DevDeck has no telemetry, no analytics SDK, no ads, and no account.
There is no DevDeck cloud. Everything below is the complete list of
network traffic DevDeck itself makes.

## What leaves your machine, to whom

| Destination | When | What is sent |
|---|---|---|
| **Nowhere** (Demo provider) | Default | Nothing. Demo replies are generated locally. |
| **Ollama, `http://127.0.0.1:11434`** | Only if you pick the Ollama provider | Your chat messages, to your own local Ollama server. Nothing leaves the machine. |
| **The base URL you typed** (OpenAI-compatible provider) | Only if you pick that provider and send a chat | Your chat messages, with your API key, to that endpoint only. Default is `https://api.openai.com/v1`; you can point it at any OpenAI-compatible endpoint. DevDeck sends nothing to any other address. |
| **A local MCP server you added** | Only when you call one of its tools | The tool name and the arguments you approved. No API key, no bridge token, no pairing token is ever sent to an MCP server. |
| **Nowhere** (Bridge / pairing) | Always | The bridge binds `127.0.0.1:49200` only. Nothing on your network — let alone the internet — can reach it, and DevDeck makes no outbound bridge calls. |

**No other network calls are made by DevDeck itself.** It does not
check for updates, does not phone home, and does not send crash
reports. (Electron itself makes no network calls in this app beyond
what the providers above do.)

## What is stored on your machine, and where

- **API key** — in your operating system's credential storage via
  Electron `safeStorage` (DPAPI on Windows, Keychain on macOS,
  libsecret on Linux). It is **not** stored in plaintext localStorage
  any more (v1.0.0; a one-time migration moves a v0.3.0 key). If OS
  encryption is unavailable, DevDeck falls back to a local file and
  warns you in Settings — check the warning, do not ignore it.
- **Pairing token and code** — in `devdeck-store.json` in the app
  data folder, on this PC only. The token is shown masked in the UI.
- **Chats, memory, routines, skills, checkpoints** — plain-text
  local files in the app data folder (`%APPDATA%\DevDeck` on
  Windows). Memory (`MEMORY.md` / `USER.md`) is editable in-app and
  deletable per item.
- **Activity Log / bridge log** — local files, last 100 entries,
  exportable with chats. Secrets in log entries are redacted to
  `[REDACTED]` before storage (v1.0.0, `src/redact.js`).
- **MCP server configs** — local settings, plain text, on this PC.
  Do not paste a secret into a server's arguments; it will be stored
  in plain text and DevDeck will not redact it there. (This is a
  known gap — see `docs/SECURITY-AUDIT-1.0.md`.)

## What DevDeck does NOT do

- No telemetry, no analytics, no hashed-email sharing, no ads.
- No account, no sign-in, no cloud sync of chats or memory.
- No remote skill registry, no auto-install of anything.
- No sending your files anywhere. File reads/writes happen on your
  disk only, inside folders you allowed.

## Deleting your data

- **Chats / memory / routines**: delete in-app (per item, or
  Clear all in Settings).
- **Pairing**: Settings > Bridge & Pairing > Revoke pairing (rotates
  code and token, clears paired clients).
- **API key**: Settings > Provider > clear the key field and save,
  or delete it from your OS credential store.
- **Everything**: quit DevDeck and delete the app data folder
  (`%APPDATA%\DevDeck` on Windows). Uninstalling the app does not
  delete the data folder — delete it yourself if you want it gone.
