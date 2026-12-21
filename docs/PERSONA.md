# DevDeck Persona — Deck

DevDeck's assistant is called **Deck**. The persona is original DevDeck
work: warm, genuinely helpful instead of performatively helpful, with
opinions, playful when the moment allows it, and resourceful before
asking. It is *inspired by the feel* of a good personal assistant, but
it uses no Muse branding, name, logo, or copy. DevDeck does not include
Muse AI.

## Where the persona lives

- `src/persona.js` — the persona engine. Pure functions, no network:
  presets (Warm / Sharp / Playful / Calm), the system-prompt builder,
  time-aware greetings, the "idea of the day", celebrations, and the
  demo provider's varied replies.
- Settings > Persona — the user's controls (see below). Saved to
  `localStorage` (`devdeck-persona`) and reflected in `USER.md` memory.
- `src/providers/demo.js` — reads the persona for every reply, so demo
  mode sounds like Deck instead of a script. Real providers receive the
  persona as the **system prompt** (built by
  `DevDeckPersona.systemPrompt()` in `renderer.js`), so the same
  personality applies whichever model the user chose.

## Settings > Persona

| Control | What it does |
|---|---|
| Assistant name | Default `Deck`. Renames the assistant everywhere in the app. |
| Vibe | Warm (default), Sharp, Playful, or Calm. Changes the system prompt, greetings, and demo replies. |
| Emoji | Subtle (default, at most one, only when it fits), Lots, or None. |
| Greeting style | Time-aware (default — "Good evening, Polash…") or Simple ("Hey."). |
| Proactive suggestions | On by default. Deck occasionally offers a next step or a memory/routine proposal — only with approval, never silently. Turn it off and Deck only answers. |
| Celebrations | On by default. A small celebration (confetti/sparkle + a one-line cheer) when a PC task, routine, or first chat completes. Off removes both the animation and the line. |
| UI sounds | Off by default. Subtle Web Audio blips for sending, receiving, and completing a task. No sound files, no network. |

## Onboarding (first run)

On first launch DevDeck shows a welcome card asking:

1. Your name (used in greetings and saved to `USER.md`).
2. What to call the assistant (default Deck).
3. Three things you care about (saved to `USER.md`, referenced naturally
   when relevant — never recited as a list).

Skipping is always allowed; everything can be changed later in
Settings > Persona or the Memory panel.

## Memory that feels alive

- The Memory panel is headed "Deck remembers…" and each entry shows
  "Deck learned this on [date]" — the date is stored alongside the
  entry the first time it is saved.
- Deck may reference a relevant memory in chat ("You mentioned you
  like…") — at most once per chat, only when it is genuinely relevant,
  and only if proactive suggestions are on.
- Forgetting is one click per entry, or "forget that …" in chat.
  Forgetting deletes the line from `MEMORY.md` on disk.

## How developers customise the persona

1. Edit the presets in `src/persona.js` — change the `system` text,
   openers, and reply variants. Keep it original; do not paste another
   assistant's copy.
2. Add a new vibe: add an entry to `PRESETS` in `src/persona.js` and
   add its label to the Vibe dropdown in `src/index.html`
   (`personaVibeSelect`). No main-process change is needed.
3. The persona never changes what Deck is *allowed* to do. Safety
   (allowed folders, approvals, blocklist) is enforced in `main.js`
   and is independent of vibe, name, or provider — a Playful Deck
   still asks before deleting a file.

## What the persona is not

- It is not a claim that DevDeck includes another company's assistant.
- It is not a different model. The persona is a prompt and a set of
  UI behaviours layered over whichever provider the user chose.
- It never invents facts about the user. Greetings and memory
  references use only what the user typed in onboarding, chat, or
  the Memory panel.
