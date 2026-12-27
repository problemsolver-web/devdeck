// DevDeck provider interface.
//
// DevDeck is an open-source desktop shell, bridge, and pairing service.
// It does NOT include Muse AI itself — Muse has no public API for this,
// so do not invent a Muse endpoint or key. Instead, DevDeck is a framework:
// developers plug in whatever AI provider they have access to.
//
// A provider is a plain object registered here:
//   {
//     id: 'my-provider',            // unique, lowercase, no spaces
//     name: 'My Provider',          // shown in Settings
//     description: '…',             // shown in Settings
//     needsKey: true,               // true if it needs an API key in Settings
//     chat: async (messages, options) => 'reply text'
//   }
//
// messages: [{ role: 'user' | 'assistant' | 'system', content: '…' }, …]
// options:  { apiKey, model, baseUrl, temperature, signal, onToken }
//   - onToken(chunk) is optional: call it with each piece of text as it
//     arrives so the UI can show a typing effect. If you do not stream,
//     just return the full text; the UI will type it out for you.
//   - signal is an AbortSignal; respect it when you can.
//   - Throw a normal Error with a plain-English message on failure;
//     the UI shows that message to the user.
//
// v1.3 native tool calling (optional): when options.tools is given —
// an array of { id, name, description, parameters } in OpenAI
// function-definition shape — send them as native function
// definitions and return { text, toolCalls: [{ id, name, args }],
// usage: { promptTokens, completionTokens } } instead of a plain
// string, so the native agent loop (src/agent-loop.js) can drive
// them. Without options.tools, return the reply text exactly as
// before. The Demo provider does not support tools (canned replies);
// the OpenAI-compatible and Ollama providers do.
//
// To add a provider, create a file in this folder (see custom.js for a
// commented template), register it with DevDeckProviders.register(...),
// and add a <script src="providers/your-file.js"> line in index.html
// before renderer.js. Full steps: docs/PROVIDERS.md.
(function () {
  var registry = Object.create(null);
  var order = [];

  function register(provider) {
    if (!provider || !provider.id || typeof provider.chat !== 'function') {
      throw new Error('DevDeck provider needs an id and a chat(messages, options) function.');
    }
    if (!registry[provider.id]) order.push(provider.id);
    registry[provider.id] = provider;
  }

  function get(id) {
    return registry[id] || registry.demo || null;
  }

  function list() {
    return order.map(function (id) { return registry[id]; });
  }

  function has(id) {
    return !!registry[id];
  }

  // Main-process chat proxy (desktop app): the API key stays in
  // main; the renderer sends only messages/model/baseUrl. Returns
  // the same shapes as chat(): plain string, or { text, toolCalls,
  // usage } when tools were given. Throws on failure.
  async function proxyChat(providerId, messages, options) {
    var opts = options || {};
    var res = await window.devdeck.provider.chat({
      providerId: providerId,
      messages: messages,
      model: opts.model,
      baseUrl: opts.baseUrl,
      temperature: opts.temperature,
      tools: opts.tools,
      toolChoice: opts.toolChoice
    });
    if (!res || !res.ok) throw new Error(res && res.error ? res.error : 'Provider request failed.');
    if (!res.hasTools) {
      if (!res.text) throw new Error('The provider returned an empty reply.');
      if (opts.onToken) {
        var words = res.text.split(/(?<=\s)/);
        for (var i = 0; i < words.length; i++) {
          opts.onToken(words[i]);
          await new Promise(function (r) { setTimeout(r, 8); });
        }
      }
      return res.text;
    }
    return { text: res.text || '', toolCalls: res.toolCalls || [], usage: res.usage || { promptTokens: 0, completionTokens: 0 } };
  }
  function canProxy() {
    return !!(window.devdeck && window.devdeck.provider && window.devdeck.provider.chat);
  }

  window.DevDeckProviders = {
    register: register,
    get: get,
    list: list,
    has: has,
    proxyChat: proxyChat,
    canProxy: canProxy
  };
})();
