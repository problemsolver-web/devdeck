// DevDeck rivals harness — model client (benchmarks/rivals/lib/model.js).
//
// Calls a model through the SAME OpenAI-compatible endpoint DevDeck's
// own providers use (src/providers/openai.js and src/providers/ollama.js:
// POST {baseUrl}/chat/completions). The shipped providers only return
// text — they have no function-calling parameter — so this client is
// the harness's own thin caller, kept deliberately identical in shape
// to the provider request (same base URL, same auth header, same model
// field) so a score is "DevDeck's tool layer + this model", not a
// different stack. The missing native function-calling parameter in
// the shipped providers is recorded as a gap in benchmarks/rivals/README.md.
//
// Configuration is env-only; the key is never logged or written to a
// results file (see redactKey() and the usage records below).
'use strict';

const DEFAULT_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  // Gemini native API base (no /openai suffix — the harness uses the
  // native generateContent endpoint, because the credential surrogate
  // is only swapped by the egress when it arrives in the registered
  // x-goog-api-key header, which the OpenAI-compatible endpoint does
  // not accept. The product-side Gemini provider (src/providers/
  // gemini.js) uses the OpenAI-compatible endpoint instead, with the
  // user's own key from Settings — no surrogate involved there.
  gemini: 'https://generativelanguage.googleapis.com/v1beta'
};

const GEMINI_FALLBACK_MODEL = 'gemini-3-flash-preview';

function configFromEnv(env) {
  const e = env || process.env;
  const provider = String(e.DEVDECK_MODEL_PROVIDER || 'openai').toLowerCase();
  const model = String(e.DEVDECK_MODEL || (provider === 'ollama' ? 'llama3.1' : provider === 'gemini' ? 'gemini-3.8-flash' : 'gpt-4o-mini'));
  const apiKey = String(e.DEVDECK_MODEL_API_KEY || e.OPENAI_API_KEY || '');
  const baseUrl = String(e.DEVDECK_MODEL_BASE_URL || DEFAULT_BASE_URLS[provider] || DEFAULT_BASE_URLS.openai).replace(/\/+$/, '');
  const priceIn = Number(e.DEVDECK_PRICE_INPUT_PER_1M || 0) || null;
  const priceOut = Number(e.DEVDECK_PRICE_OUTPUT_PER_1M || 0) || null;
  // Gemini: the primary model is tried first; on 503 high-demand (or
  // 429) the harness falls back to gemini-3-flash-preview for that
  // call and records which model actually answered each task.
  const fallbackModel = provider === 'gemini'
    ? String(e.DEVDECK_MODEL_FALLBACK || GEMINI_FALLBACK_MODEL)
    : null;
  return { provider, model, apiKey, baseUrl, priceIn, priceOut, fallbackModel };
}

// Resolve a provider config that needs a runtime credential. Only the
// Gemini provider needs this: it fetches the authd surrogate for the
// registered Google AI Studio connection (in memory only — the value
// is never logged or written anywhere) and sets it as the API key
// with the registered x-goog-api-key placement. Every other provider
// is returned unchanged. Throws when the surrogate cannot be fetched;
// the runner then exits BLOCKED, never with a fake score.
async function resolveConfig(cfg) {
  if (!cfg || cfg.provider !== 'gemini') return cfg;
  if (cfg.apiKey) return cfg; // explicit key wins (tests, local runs)
  const surrogate = require('./surrogate');
  cfg.apiKey = await surrogate.fetchSurrogate('custom.google-ai-studio', 'access_token');
  cfg.apiKeyHeader = 'x-goog-api-key';
  return cfg;
}

function trackModelUsed(cfg, model) {
  if (!cfg) return;
  if (!cfg._modelsUsed) cfg._modelsUsed = new Set();
  if (model) cfg._modelsUsed.add(model);
}

function redactKey(text) {
  if (!text) return text;
  return String(text)
    .replace(/(sk-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]*/g, '$1…[redacted]')
    .replace(/hsurr:[A-Za-z0-9_-]+/g, 'hsurr:…[redacted]');
}

// Returns { ok, configured, reason } — configured is false when no
// model can be reached without a key the user has not provided.
// This is a *pre-flight* check, not a score: a run that is not
// configured must exit as blocked, never as a 0% score.
async function preflight(cfg, fetchFn) {
  const fetchImpl = fetchFn || fetch;
  if (cfg.provider === 'ollama') {
    try {
      const res = await fetchImpl(cfg.baseUrl.replace(/\/v1$/, '') + '/api/tags', { method: 'GET', signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ok: false, configured: false, reason: 'Ollama answered ' + res.status + ' at ' + cfg.baseUrl + ' — is `ollama serve` running?' };
      const data = await res.json().catch(() => ({}));
      const models = (data.models || []).map((m) => m.name);
      if (!models.length) return { ok: false, configured: false, reason: 'Ollama is up but serves no models. Pull one first, e.g. `ollama pull llama3.1`.' };
      if (models.indexOf(cfg.model) < 0) return { ok: false, configured: false, reason: 'Ollama serves ' + models.join(', ') + ' but not the configured model "' + cfg.model + '". Set DEVDECK_MODEL to one of those, or pull the model.' };
      return { ok: true, configured: true, reason: 'Ollama serves ' + cfg.model, models };
    } catch (err) {
      return { ok: false, configured: false, reason: 'Ollama is not reachable at ' + cfg.baseUrl + ' (' + (err && err.message ? err.message : err) + '). Start it with `ollama serve`.' };
    }
  }
  if (!cfg.apiKey) {
    return { ok: false, configured: false, reason: 'No model API key. Set DEVDECK_MODEL_API_KEY (or OPENAI_API_KEY) — or run with an Ollama provider (DEVDECK_MODEL_PROVIDER=ollama). No key was spent and no score was recorded.' };
  }
  return { ok: true, configured: true, reason: 'API key present (' + cfg.provider + ', model ' + cfg.model + ')' };
}

// ---- Gemini native API (provider 'gemini') ----
// The OpenAI-compatible endpoint cannot be used with the credential
// surrogate: it requires `Authorization: Bearer <key>`, and the egress
// only swaps the surrogate when it arrives in the registered
// x-goog-api-key header (probed 2026-12-01: Bearer + surrogate -> 400
// "Please pass a valid API key"; x-goog-api-key + surrogate on the
// OpenAI endpoint -> 400 "Missing or invalid Authorization header").
// The native generateContent endpoint accepts x-goog-api-key, so the
// harness speaks native Gemini here. The conversion is mechanical:
// OpenAI-shaped messages -> generateContent contents, OpenAI function
// schemas -> functionDeclarations, functionCall parts -> toolCalls.
//
// thoughtSignature carry-through (probed 2026-12-01): Gemini 3
// functionCall parts carry a thoughtSignature, and the API REJECTS
// (400) a follow-up call whose history replays a functionCall without
// it — "Function call is missing a thought_signature". So the
// signature is carried on the toolCall object, preserved by the
// shipped loop's tool_calls entries (agent-loop.js keeps the optional
// thoughtSignature field), and sent back in toGeminiContents. Text
// parts carry no signature in these models' replies, so only
// functionCall parts need it. (An earlier probe seemed to show the
// signature was optional — that request had a trailing user message
// after the function content, which skips the check; the harness's
// real shape ends on the function content, where the check applies.)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let geminiCallCounter = 0;

// Gemini function declarations need every schema node to carry a
// `type`. Fill a missing type ('object' at the root, 'string' for a
// property) so a BFCL schema with a bare property never 400s.
function sanitizeFunctionParameters(params, isRoot) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    return { type: 'object', properties: {} };
  }
  const out = Object.assign({}, params);
  if (!out.type) out.type = isRoot ? 'object' : 'string';
  if (out.properties && typeof out.properties === 'object' && !Array.isArray(out.properties)) {
    const props = {};
    for (const k of Object.keys(out.properties)) props[k] = sanitizeFunctionParameters(out.properties[k], false);
    out.properties = props;
  }
  if (out.items && typeof out.items === 'object') out.items = Array.isArray(out.items) ? out.items.map((x)=>sanitizeFunctionParameters(x,false)) : sanitizeFunctionParameters(out.items, false);
  for (const k of ['anyOf','oneOf','allOf']) if (Array.isArray(out[k])) out[k]=out[k].map((x)=>sanitizeFunctionParameters(x,false));
  if (out.additionalProperties && typeof out.additionalProperties==='object') out.additionalProperties=sanitizeFunctionParameters(out.additionalProperties,false);
  if (out.required !== undefined && !Array.isArray(out.required)) out.required=[];
  return out;
}

// Convert OpenAI-shaped messages to { systemInstruction, contents }.
// Consecutive same-role contents are merged (parallel tool results
// arrive as consecutive `tool` messages and belong in one `user`
// content with several functionResponse parts). Tool messages are
// matched to their function name via the assistant message's
// tool_calls that precede them.
function toGeminiContents(messages) {
  const systemParts = [];
  const contents = [];
  const idToName = new Map();
  let lastFnName = '';
  const push = (role, part) => {
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(part);
    else contents.push({ role, parts: [part] });
  };
  for (const m of messages || []) {
    if (m.role === 'system') {
      if (m.content != null && String(m.content) !== '') systemParts.push(String(m.content));
      continue;
    }
    if (m.role === 'user') {
      push('user', { text: String(m.content == null ? '' : m.content) });
      continue;
    }
    if (m.role === 'assistant') {
      if (m.content != null && String(m.content) !== '') push('model', { text: String(m.content) });
      for (const tc of (m.tool_calls || [])) {
        const fn = (tc && tc.function) || {};
        let args = {};
        try { args = JSON.parse(fn.arguments || '{}'); } catch (_) { args = {}; }
        if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
        const fnCall = { name: fn.name || '', args };
        // Carry the model's thoughtSignature back: the API rejects a
        // follow-up whose history replays a functionCall without it.
        // It lives on the PART (sibling of functionCall), not inside
        // the functionCall object — the API 400s otherwise.
        const sig = (tc && tc.thoughtSignature) || (fn && fn.thoughtSignature);
        const part = { functionCall: fnCall };
        if (sig) part.thoughtSignature = sig;
        push('model', part);
        if (tc.id && fn.name) idToName.set(tc.id, fn.name);
        if (fn.name) lastFnName = fn.name;
      }
      continue;
    }
    if (m.role === 'tool') {
      let response;
      try {
        const parsed = JSON.parse(String(m.content == null ? '' : m.content));
        response = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : { result: parsed };
      } catch (_) {
        response = { result: String(m.content == null ? '' : m.content) };
      }
      const name = idToName.get(m.tool_call_id) || lastFnName || 'unknown_tool';
      // generateContent accepts only 'user' and 'model' roles — a
      // 'function' role 400s ("Role 'function' is not supported").
      // Function results go back as a user content carrying a
      // functionResponse part (verified live 2026-12-02: both
      // web_search tasks in chunk 1 failed exactly this way).
      push('user', { functionResponse: { name, response } });
      continue;
    }
    push('user', { text: String(m.content == null ? '' : m.content) });
  }
  return {
    systemInstruction: systemParts.length ? { parts: systemParts.map((t) => ({ text: t })) } : undefined,
    contents
  };
}

function parseGeminiResponse(data) {
  const cand = (data && data.candidates && data.candidates[0]) || null;
  if (!cand) {
    const block = data && data.promptFeedback && data.promptFeedback.blockReason;
    throw new Error('Gemini returned no candidates' + (block ? ' (blocked: ' + block + ')' : ''));
  }
  if (cand.finishReason === 'SAFETY') {
    throw new Error('Gemini stopped for safety reasons');
  }
  const parts = (cand.content && cand.content.parts) || [];
  let text = '';
  const toolCalls = [];
  for (const p of parts) {
    if (typeof p.text === 'string') text += p.text;
    if (p.functionCall) {
      const call = {
        id: (p.functionCall.id && String(p.functionCall.id)) || ('call_' + (++geminiCallCounter)),
        name: p.functionCall.name || '',
        args: (p.functionCall.args && typeof p.functionCall.args === 'object' && !Array.isArray(p.functionCall.args)) ? p.functionCall.args : {}
      };
      // Keep the thoughtSignature so the next call can replay this
      // functionCall in history (the API requires it there).
      if (p.thoughtSignature) call.thoughtSignature = p.thoughtSignature;
      toolCalls.push(call);
    }
  }
  const usage = data.usageMetadata
    ? { promptTokens: data.usageMetadata.promptTokenCount || 0, completionTokens: data.usageMetadata.candidatesTokenCount || 0 }
    : { promptTokens: 0, completionTokens: 0 };
  return { text, toolCalls, usage };
}

// One native generateContent call with 503/429 fallback: the primary
// model is tried (up to 2 attempts with backoff), then the fallback
// model the same way. Returns the same shape as chat() plus
// modelUsed. Cost is null: the harness has no Gemini price table
// and never invents one.
async function chatGemini(cfg, messages, tools, options, fetchFn) {
  const fetchImpl = fetchFn || fetch;
  const opts = options || {};
  const timeoutMs = Number(opts.timeoutMs || process.env.DEVDECK_MODEL_TIMEOUT_MS || 300000) || 300000;
  const converted = toGeminiContents(messages);
  if (!converted.contents.length) throw new Error('Gemini: no user content to send');
  const body = {
    contents: converted.contents,
    generationConfig: { temperature: typeof opts.temperature === 'number' ? opts.temperature : 0 }
  };
  if (converted.systemInstruction) body.systemInstruction = converted.systemInstruction;
  if (tools && tools.length) {
    body.tools = [{
      functionDeclarations: tools.map((t) => ({
        name: t.id,
        description: t.description || '',
        parameters: sanitizeFunctionParameters(t.parameters || { type: 'object', properties: {} }, true)
      }))
    }];
  }
  const modelsToTry = [cfg.model];
  if (cfg.fallbackModel && cfg.fallbackModel !== cfg.model) modelsToTry.push(cfg.fallbackModel);
  let lastErr = null;
  for (let mi = 0; mi < modelsToTry.length; mi++) {
    const model = modelsToTry[mi];
    const isLastModel = mi === modelsToTry.length - 1;
    // The primary gets one attempt per call (a 503 means "try the
    // fallback now", not "wait and retry the same overloaded model");
    // the last model gets one retry, so a both-down call still ends
    // instead of looping.
    const attempts = isLastModel ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const isLastAttempt = isLastModel && attempt === attempts - 1;
      let res;
      try {
        res = await fetchImpl(cfg.baseUrl.replace(/\/+$/, '') + '/models/' + encodeURIComponent(model) + ':generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
          body: JSON.stringify(body),
          signal: opts.signal || AbortSignal.timeout(timeoutMs)
        });
      } catch (err) {
        lastErr = new Error('Gemini request failed: could not reach ' + cfg.baseUrl + ' (' + (err && err.message ? err.message : err) + ')');
        if (!isLastAttempt) await sleep(5000);
        continue;
      }
      if (res.status === 503 || res.status === 429) {
        let detail = '';
        try {
          const errBody = await res.json();
          detail = errBody && errBody.error && errBody.error.message ? ': ' + redactKey(errBody.error.message) : '';
        } catch (_) { /* keep status only */ }
        lastErr = new Error('Gemini ' + model + ' returned ' + res.status + detail);
        if (!isLastAttempt) await sleep(attempt === 0 ? 5000 : 15000);
        continue;
      }
      if (!res.ok) {
        let detail = '';
        try {
          const errBody = await res.json();
          detail = errBody && errBody.error && errBody.error.message ? ': ' + redactKey(errBody.error.message) : '';
        } catch (_) { /* keep status only */ }
        throw new Error('Gemini request failed (' + res.status + ')' + detail);
      }
      const data = await res.json();
      const out = parseGeminiResponse(data);
      trackModelUsed(cfg, model);
      return { text: out.text, toolCalls: out.toolCalls, usage: out.usage, costUsd: null, modelUsed: model };
    }
  }
  throw lastErr || new Error('Gemini request failed');
}

// One chat-completions call with optional native function calling.
// Returns { text, toolCalls: [{ id, name, args }], usage: { promptTokens, completionTokens }, costUsd }.
// costUsd is null unless per-1M-token prices were supplied via env —
// DevDeck's router has no per-model price table, so the harness never
// invents a price.
async function chat(cfg, messages, tools, options, fetchFn) {
  if (cfg && cfg.provider === 'gemini') return chatGemini(cfg, messages, tools, options, fetchFn);
  trackModelUsed(cfg, cfg && cfg.model);
  const fetchImpl = fetchFn || fetch;
  const opts = options || {};
  const body = {
    model: cfg.model,
    messages,
    temperature: typeof opts.temperature === 'number' ? opts.temperature : 0
  };
  if (tools && tools.length) {
    body.tools = tools.map((t) => ({ type: 'function', function: { name: t.id, description: t.description, parameters: t.parameters } }));
    body.tool_choice = opts.toolChoice || 'auto';
  }
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
  // Per-call timeout: 120s default. Local CPU models can legitimately
  // need longer (a 7B model took >120s on long BFCL prompts in this
  // VM and the call aborted as a spurious failure), so it is
  // overridable via DEVDECK_MODEL_TIMEOUT_MS — recorded in the run,
  // never hidden. A timeout is still a failure, just a slower one.
  const timeoutMs = Number(opts.timeoutMs || process.env.DEVDECK_MODEL_TIMEOUT_MS || 300000) || 300000; // 5 min: a CPU-only 7B legitimately takes >120 s per call, and a shared Ollama queues (observed 2026-11-29)
  let res;
  try {
    res = await fetchImpl(cfg.baseUrl + '/chat/completions', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: opts.signal || AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    throw new Error('Model request failed: could not reach ' + cfg.baseUrl + ' (' + (err && err.message ? err.message : err) + ')');
  }
  if (!res.ok) {
    let detail = '';
    try {
      const errBody = await res.json();
      detail = errBody && errBody.error && errBody.error.message ? ': ' + redactKey(errBody.error.message) : '';
    } catch { /* keep status */ }
    throw new Error('Model request failed (' + res.status + ')' + detail);
  }
  const data = await res.json();
  const choice = data && data.choices && data.choices[0];
  const msg = choice && choice.message ? choice.message : {};
  const toolCalls = (msg.tool_calls || []).map((tc) => {
    let args = {};
    try { args = JSON.parse(tc.function.arguments || '{}'); } catch { args = { _parseError: String(tc.function.arguments || '').slice(0, 200) }; }
    return { id: tc.id || '', name: tc.function.name, args };
  });
  const usage = data && data.usage ? {
    promptTokens: data.usage.prompt_tokens || 0,
    completionTokens: data.usage.completion_tokens || 0
  } : { promptTokens: 0, completionTokens: 0 };
  let costUsd = null;
  if (cfg.priceIn != null && cfg.priceOut != null) {
    costUsd = (usage.promptTokens / 1e6) * cfg.priceIn + (usage.completionTokens / 1e6) * cfg.priceOut;
  }
  return { text: String(msg.content || ''), toolCalls, usage, costUsd };
}

module.exports = { configFromEnv, preflight, chat, redactKey, DEFAULT_BASE_URLS, resolveConfig, toGeminiContents, sanitizeFunctionParameters, parseGeminiResponse, GEMINI_FALLBACK_MODEL };
