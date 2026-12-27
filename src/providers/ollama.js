// DevDeck Ollama provider — local models, fully offline chat.
//
// Calls the Ollama OpenAI-compatible endpoint on localhost:
//   POST http://127.0.0.1:11434/v1/chat/completions
// Default model is set in Settings (try "llama3.1" or any model you have
// pulled with `ollama pull <model>`). No API key is needed — Ollama runs
// on this PC. If Ollama is not running, this provider fails with a
// plain-English error telling you to start it.
//
// This is the local-model path from the v2 research: Hermes / Raycast /
// Cline all offer Ollama as the privacy answer, and it is the only way
// DevDeck can honestly say "nothing leaves your machine" for chat.
// It does NOT claim offline voice — see README.md, "Voice".
(function () {
  window.DevDeckProviders.register({
    id: 'ollama',
    name: 'Ollama (local)',
    description: 'Runs a local model on this PC via Ollama. No key, no cloud.',
    needsKey: false,
    chat: async function (messages, options) {
      var opts = options || {};
      if (window.DevDeckProviders.canProxy()) {
        return window.DevDeckProviders.proxyChat('ollama', messages, opts);
      }
      var baseUrl = String(opts.baseUrl || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '');
      // The Settings base URL field is shared with the OpenAI provider, so
      // only use it here when it points at localhost; otherwise default.
      var ollamaHost = '';
      try { ollamaHost = new URL(baseUrl).hostname.toLowerCase(); } catch (e) { ollamaHost = ''; }
      if (ollamaHost !== '127.0.0.1' && ollamaHost !== 'localhost' && ollamaHost !== '::1') {
        baseUrl = 'http://127.0.0.1:11434/v1';
      }
      var model = opts.model || 'llama3.1';
      // v1.3: native tool calling — see openai.js for the contract.
      // With options.tools, returns { text, toolCalls, usage };
      // without tools, returns a plain string as before.
      var tools = Array.isArray(opts.tools) ? opts.tools.filter(function (t) { return t && (t.id || t.name); }) : [];
      var body = {
        model: model,
        messages: messages,
        temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.7,
        stream: false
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
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: opts.signal
        });
      } catch (err) {
        throw new Error('Could not reach Ollama at ' + baseUrl + '. Is Ollama running? Start it with `ollama serve` and pull a model, e.g. `ollama pull llama3.1`, then try again. (' + (err && err.message ? err.message : err) + ')');
      }
      if (!response.ok) {
        var detail = '';
        try {
          var errBody = await response.json();
          detail = errBody && errBody.error && errBody.error.message ? ': ' + errBody.error.message : '';
        } catch { /* keep status */ }
        throw new Error('Ollama request failed (' + response.status + ')' + detail + '. Check the model name in Settings — it must be a model you have pulled in Ollama.');
      }
      var data = await response.json();
      var msg = data && data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message : {};
      var text = Array.isArray(msg.content)
        ? msg.content.map(function (part) { return part && typeof part.text === 'string' ? part.text : ''; }).join('')
        : String(msg.content || '');
      if (!tools.length) {
        if (!text) throw new Error('Ollama returned an empty reply.');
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
