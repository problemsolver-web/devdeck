// DevDeck Gemini provider — Google AI Studio (Gemini API).
//
// Calls Gemini's OpenAI-compatible endpoint:
//   POST {baseUrl}/chat/completions
// Default base URL is https://generativelanguage.googleapis.com/v1beta/openai/
// and the default model is gemini-3.8-flash. The API key is YOUR OWN
// Google AI Studio key, entered in Settings and stored locally on
// this PC — DevDeck never ships a key and never sends it anywhere
// except Google's API. (The benchmark harness uses a different path:
// the native Gemini endpoint with a runtime surrogate — see
// benchmarks/rivals/lib/model.js — because the surrogate is only
// swapped by the egress in the x-goog-api-key header, which the
// OpenAI-compatible endpoint does not accept.)
//
// Native tool calling (v1.3 contract, same as openai.js): when
// options.tools is given, the tools are sent as native function
// definitions and chat() returns { text, toolCalls, usage }.
(function () {
  window.DevDeckProviders.register({
    id: 'gemini',
    name: 'Gemini (Google AI Studio)',
    description: 'Uses your own Google AI Studio API key with Gemini models (gemini-3.8-flash by default).',
    needsKey: true,
    chat: async function (messages, options) {
      var opts = options || {};
      // Desktop app: main holds the key and makes the request.
      // Direct fetch below is only for callers that pass their own
      // key explicitly (tests / embedding) — the DevDeck renderer
      // never has the key.
      if (!opts.apiKey && window.DevDeckProviders.canProxy()) {
        return window.DevDeckProviders.proxyChat('gemini', messages, opts);
      }
      if (!opts.apiKey) {
        throw new Error('No API key set. Open Settings, choose the Gemini provider, and add your own Google AI Studio API key — or switch back to the Demo provider.');
      }
      var baseUrl = String(opts.baseUrl || 'https://generativelanguage.googleapis.com/v1beta/openai/').replace(/\/+$/, '');
      var tools = Array.isArray(opts.tools) ? opts.tools.filter(function (t) { return t && (t.id || t.name); }) : [];
      var body = {
        model: opts.model || 'gemini-3.8-flash',
        messages: messages,
        temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.7
      };
      if (tools.length) {
        body.tools = tools.map(function (t) {
          return { type: 'function', function: { name: t.id || t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } };
        });
        body.tool_choice = opts.toolChoice || 'auto';
      }
      var response;
      try {
        response = await fetch(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + opts.apiKey
        },
        body: JSON.stringify(body),
        signal: opts.signal
      });
      } catch (netErr) {
        if (netErr && netErr.name === 'AbortError') throw netErr;
        throw new Error('Could not reach Gemini — check your internet connection and the base URL in Settings. (' + (netErr && netErr.message ? netErr.message : netErr) + ')');
      }
      if (!response.ok) {
        var detail = '';
        try {
          var errBody = await response.json();
          detail = errBody && errBody.error && errBody.error.message ? ': ' + errBody.error.message : '';
        } catch { /* keep the status text */ }
        throw new Error('Provider request failed (' + response.status + ')' + detail);
      }
      var data = await response.json();
      var msg = data && data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message : {};
      var text = Array.isArray(msg.content)
        ? msg.content.map(function (part) { return part && typeof part.text === 'string' ? part.text : ''; }).join('')
        : String(msg.content || '');
      if (!tools.length) {
        if (!text) throw new Error('The provider returned an empty reply.');
        if (opts.onToken) {
          var words = text.split(/(?<=\s)/);
          for (var i = 0; i < words.length; i++) {
            opts.onToken(words[i]);
            await new Promise(function (r) { setTimeout(r, 8); });
          }
        }
        return text;
      }
      var toolCalls = (msg.tool_calls || []).filter(function (tc) {
        return tc && tc.function && typeof tc.function.name === 'string' && tc.function.name;
      }).map(function (tc) {
        var args = {};
        var rawArgs = tc.function.arguments;
        if (rawArgs && typeof rawArgs === 'object') args = rawArgs;
        else {
          try { args = JSON.parse(rawArgs || '{}'); } catch (e) { args = { _parseError: String(rawArgs || '').slice(0, 200) }; }
          if (!args || typeof args !== 'object' || Array.isArray(args)) args = { _parseError: String(rawArgs || '').slice(0, 200) };
        }
        return { id: tc.id || '', name: tc.function.name, args: args };
      });
      var usage = data && data.usage ? { promptTokens: data.usage.prompt_tokens || 0, completionTokens: data.usage.completion_tokens || 0 } : { promptTokens: 0, completionTokens: 0 };
      return { text: text, toolCalls: toolCalls, usage: usage };
    }
  });
})();
