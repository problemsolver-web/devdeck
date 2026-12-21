// DevDeck custom provider — TEMPLATE for developers.
//
// How to add your own AI in 3 steps (full guide: docs/PROVIDERS.md):
//   1. Copy this file to src/providers/my-provider.js and change the id,
//      name, and description below.
//   2. Edit the chat() function to call your provider's API with fetch().
//      You get: messages, and options { apiKey, model, baseUrl,
//      temperature, signal, onToken }. Return the reply text.
//   3. Add <script src="providers/my-provider.js"></script> in
//      src/index.html, after openai.js and before renderer.js — then pick
//      it in Settings > Provider.
//
// This template ships as-is and deliberately does nothing useful until
// you edit it: it explains that to the user instead of pretending to
// answer. Do NOT point it at a fake endpoint, and do NOT put a real API
// key in this file — keys belong in Settings, stored locally on the PC.
(function () {
  // EDIT ME: your provider's endpoint, e.g. 'https://my-api.example/v1/chat'.
  // Leave it empty until you have a real endpoint of your own.
  var CUSTOM_ENDPOINT = '';

  window.DevDeckProviders.register({
    id: 'custom',
    name: 'Custom (template)',
    description: 'Template for developers. Edit src/providers/custom.js to wire in your own provider.',
    needsKey: false,
    chat: async function (messages, options) {
      if (!CUSTOM_ENDPOINT) {
        throw new Error(
          'The Custom provider is a template and is not wired up yet.\n\n' +
          'To use it, edit src/providers/custom.js: set CUSTOM_ENDPOINT to your own API endpoint, ' +
          'fill in the fetch() call in chat(), add your API key in Settings if your endpoint needs one, ' +
          'and restart DevDeck. See docs/PROVIDERS.md for the 3-step guide.'
        );
      }
      // Example shape — adapt the request/response to your API:
      var response = await fetch(CUSTOM_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: messages, model: (options && options.model) || 'custom' }),
        signal: options && options.signal
      });
      if (!response.ok) throw new Error('Custom provider request failed (' + response.status + ').');
      var data = await response.json();
      var reply = String((data && (data.reply || data.text || data.content)) || '');
      if (!reply.trim()) throw new Error('Custom provider returned an empty reply.');
      return reply;
    }
  });
})();
