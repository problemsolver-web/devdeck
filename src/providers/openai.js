// DevDeck OpenAI-compatible provider.
//
// Uses the key, model, and base URL from Settings and calls the standard
// Chat Completions endpoint:  POST {baseUrl}/chat/completions
// Default base URL is https://api.openai.com/v1. Any OpenAI-compatible
// endpoint works — just change the base URL in Settings.
//
// This provider never invents an endpoint. It only calls the base URL the
// user typed. There is no Muse API here: Muse has no public API for this,
// and DevDeck does not include Muse AI.
(function () {
  window.DevDeckProviders.register({
    id: 'openai',
    name: 'OpenAI-compatible',
    description: 'Uses your own API key, model, and base URL from Settings.',
    needsKey: true,
    chat: async function (messages, options) {
      var opts = options || {};
      // Desktop app: main holds the key and makes the request.
      // Direct fetch below is only for callers that pass their own
      // key explicitly (tests / embedding) — the DevDeck renderer
      // never has the key.
      if (!opts.apiKey && window.DevDeckProviders.canProxy()) {
        return window.DevDeckProviders.proxyChat('openai', messages, opts);
      }
      if (!opts.apiKey) {
        throw new Error('No API key set. Open Settings, choose the OpenAI-compatible provider, and add your own API key — or switch back to the Demo provider.');
      }
      var baseUrl = String(opts.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
      // v1.3: native tool calling. When options.tools is given (an
      // array of { id, name, description, parameters }), the tools
      // are sent as native function definitions and chat() returns
      // { text, toolCalls: [{ id, name, args }], usage } instead of
      // a plain string, so the native agent loop (src/agent-loop.js)
      // can drive them. Without tools, the return is a plain string
      // exactly as before (backward compatible).
      var tools = Array.isArray(opts.tools) ? opts.tools.filter(function (t) { return t && (t.id || t.name); }) : [];
      var body = {
        model: opts.model || 'gpt-4o-mini',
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
        throw new Error('Could not reach OpenAI — check your internet connection and the base URL in Settings. (' + (netErr && netErr.message ? netErr.message : netErr) + ')');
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
        // Type the reply out word by word for the same feel as demo mode.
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
