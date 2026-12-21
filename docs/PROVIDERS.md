# DevDeck Providers — plug in your own AI (1.8.0)

## The honest note first

**DevDeck does not include Muse AI itself — Muse has no public API for this.**

DevDeck provides the Muse-style desktop shell, the built-in assistant UI, PC control, the localhost bridge, and pairing. The *intelligence* is pluggable: you use the AI provider **you** have access to. Out of the box DevDeck ships with:

| Provider | Needs a key? | What it does |
|---|---|---|
| Demo (built in, default) | No | Smart canned replies, clearly labelled as demo. Works offline. |
| OpenAI-compatible | Yes — your own key | Calls `POST {baseUrl}/chat/completions` with your key, model, and base URL from Settings. Default base URL is `https://api.openai.com/v1`. Any OpenAI-compatible endpoint works. |
| Gemini (Google AI Studio) | Yes — your own key | Calls Gemini's OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`) with your own Google AI Studio key from Settings. Default model `gemini-3.8-flash`. Native tool calling works the same as the OpenAI-compatible provider. |
| Custom (template) | Depends on your code | A commented template in `src/providers/custom.js`. Edit it to call your own endpoint. |
| Ollama (local, v2) | No | Calls the Ollama OpenAI-compatible endpoint on localhost (`http://127.0.0.1:11434/v1/chat/completions`). Fully offline chat; nothing leaves your PC. |

Do not invent a Muse endpoint or paste a fake Muse key anywhere. If a provider you want does not exist yet, add it — that is the point of this system.

## How a developer adds a new provider in 3 steps

### Step 1 — Create the provider file

Copy `src/providers/custom.js` to a new file, e.g. `src/providers/my-provider.js`, and change the registration:

```js
(function () {
  window.DevDeckProviders.register({
    id: 'my-provider',                 // unique, lowercase, no spaces
    name: 'My Provider',               // shown in Settings > Provider
    description: 'Calls my own API.',
    needsKey: true,                    // true if it needs a key in Settings
    chat: async function (messages, options) {
      // messages: [{ role: 'user'|'assistant'|'system', content: '…' }]
      // options:  { apiKey, model, baseUrl, temperature, signal, onToken }
      var res = await fetch('https://my-api.example/v1/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + options.apiKey
        },
        body: JSON.stringify({
          model: options.model || 'my-model',
          messages: messages,
          temperature: options.temperature
        }),
        signal: options.signal
      });
      if (!res.ok) throw new Error('My provider failed (' + res.status + ').');
      var data = await res.json();
      return String(data.reply || '');
    }
  });
})();
```

Rules for `chat()`:

- Return the reply text (a `Promise<string>` is fine).
- Throw a normal `Error` with a plain-English message on failure — the UI shows it.
- If your API streams, call `options.onToken(chunk)` for each piece so the UI shows a typing effect. If it does not stream, just return the full text; the UI types it out for you.
- Respect `options.signal` (an `AbortSignal`) when you can.
- Never hardcode an API key in the file. Read it from `options.apiKey` (Settings, stored locally on the PC).

### Native tool calling (v1.3, optional)

When the agent loop (`src/agent-loop.js`) drives your provider, it
passes `options.tools` — an array of `{ id, name, description,
parameters }` in OpenAI function-definition shape. If your API
supports native function calling, send them as function
definitions (with `tool_choice: 'auto'`) and return
`{ text, toolCalls: [{ id, name, args }], usage: { promptTokens,
completionTokens } }` instead of a plain string, so the loop can
execute the calls and feed the results back. Without
`options.tools`, return the reply text exactly as before — the
loop never passes tools to a provider that does not advertise
them, and plain chat keeps working. The OpenAI-compatible and
Ollama providers implement this (see `src/providers/openai.js`);
the Demo provider does not (canned replies cannot call tools).

### Step 2 — Load the file

In `src/index.html`, add a script tag after `openai.js` and before `renderer.js`:

```html
<script src="providers/provider.js"></script>
<script src="providers/demo.js"></script>
<script src="providers/openai.js"></script>
<script src="providers/custom.js"></script>
<script src="providers/my-provider.js"></script>
<script src="renderer.js"></script>
```

### Step 3 — Pick it and test it

1. Restart DevDeck (`npm start`).
2. Open Settings > Provider and choose your provider.
3. If it needs a key, add your own key in Settings.
4. Send a chat message. If it fails, the error message tells you why — fix it in your provider file and restart.

That is all. No changes to `main.js`, `preload.js`, or `renderer.js` are needed to add a provider.

## Using the built-in providers

### Demo

Default. No setup. Every reply is a canned demo reply and says so. Use it to try the UI, PC tasks, and the bridge without any account.

### OpenAI-compatible

1. Settings > Provider > **OpenAI-compatible**.
2. Paste **your own** API key, choose a model (default `gpt-4o-mini`), and leave the base URL as `https://api.openai.com/v1` — or point it at any OpenAI-compatible endpoint you run.
3. Save and chat.

Your key is stored only on your PC (in DevDeck's local settings). It is never sent anywhere except to the base URL you typed, for your own chat requests.

### Ollama (local, v2)

1. Install Ollama and start it: `ollama serve`.
2. Pull a model, e.g. `ollama pull llama3.1` (any model Ollama supports works — put its name in Settings > Model).
3. Settings > Provider > **Ollama (local model)**. Save and chat.
4. If Ollama is not running, DevDeck says so plainly and tells you how to start it. The provider only uses the localhost base URL — if Settings has a non-localhost base URL, Ollama ignores it and uses `http://127.0.0.1:11434/v1`.

### Custom template

Ships unwired on purpose. Edit `src/providers/custom.js` (set `CUSTOM_ENDPOINT`, fill in the `fetch()` call), restart, and pick **Custom (template)** in Settings.

## Provider interface reference

Defined in `src/providers/provider.js`:

```js
window.DevDeckProviders.register(provider)   // add a provider
window.DevDeckProviders.get(id)             // get one by id (falls back to demo)
window.DevDeckProviders.list()              // all registered providers
window.DevDeckProviders.has(id)             // true if registered
```

Provider object:

```js
{
  id: 'my-provider',
  name: 'My Provider',
  description: '…',
  needsKey: true,
  chat: async (messages, options) => 'reply text'
}
```

## FAQ

**Can I use Muse AI as a provider?**
No — not through DevDeck. Muse has no public API for this, and DevDeck does not include Muse AI or connect to Muse servers. Use a provider you have access to, or build one following the steps above.

**Where do I put my API key?**
In DevDeck > Settings. Never in a source file, and never in a GitHub issue or pull request.

**My provider returns an empty reply / a 401 / a 404.**
Check, in order: the base URL in Settings, the model name, and whether the key is valid for that endpoint. The error message in chat usually names the problem.
