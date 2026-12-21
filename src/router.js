// DevDeck smart model routing — src/router.js (v1.1.0).
//
// Picks a provider + model for each task and orders the fallback chain.
// The router never invents a provider: it only reorders the providers
// the user already configured (Demo, OpenAI-compatible, Ollama, Gemini, Custom).
//
//  - simple chat  -> the cheapest/fastest available model
//  - code / planning -> the user's configured (strong) provider + model
//  - private tasks (passwords, secrets, health, bank) -> Ollama on
//    this PC first, so private text never leaves the machine
//
// Fallback (when the primary provider errors): the chain is tried in
// order — OpenAI -> Ollama -> Demo — and the renderer says so in the
// chat, so a fallback is never silent.
//
// UMD: Node (require) and renderer (window.DevDeckRouter).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckRouter = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PROVIDER_LABELS = {
    demo: { cost: '$0', quality: 'Demo — canned replies, no real model', speed: 'Instant', note: 'No API key needed. Answers are scripted, not generated.' },
    openai: { cost: 'Pay per token (your key)', quality: 'Strong — frontier-class via your own API key', speed: 'Fast', note: 'Uses the model you set in Settings. Spend is metered and capped.' },
    ollama: { cost: '$0, runs on this PC', quality: 'Good — depends on the local model you pulled', speed: 'Varies with your hardware', note: 'Private by design: nothing leaves this PC.' },
    gemini: { cost: 'Pay per token (your key)', quality: 'Strong — Gemini via your own Google AI Studio key', speed: 'Fast', note: 'Uses the model you set in Settings. Spend is metered and capped.' },
    custom: { cost: 'Depends on your endpoint', quality: 'Depends on your endpoint', speed: 'Varies', note: 'Any OpenAI-compatible endpoint you point DevDeck at.' }
  };

  var PRIVATE_WORDS = ['password', 'api key', 'secret', 'token', 'private key', 'health', 'medical', 'bank', 'credit card', 'ssn', 'salary', 'diary', 'journal', 'personal'];
  var CODE_WORDS = ['code', 'function', 'bug', 'debug', 'script', 'compile', 'refactor', 'test', 'regex', 'sql', 'javascript', 'python', 'typescript', 'electron', 'api endpoint', 'fix this'];
  var PLANNING_WORDS = ['plan', 'research', 'compare', 'design', 'architect', 'strategy', 'roadmap', 'analyse', 'analyze', 'evaluate', 'brainstorm', 'outline', 'proposal'];
  var SIMPLE_WORDS = ['hello', 'hi', 'hey', 'thanks', 'thank you', 'good morning', 'good evening', 'how are you', 'what can you do', 'who are you'];

  function classifyTask(text) {
    var t = String(text || '').toLowerCase().trim();
    if (!t) return 'simple';
    for (var i = 0; i < PRIVATE_WORDS.length; i++) {
      if (t.indexOf(PRIVATE_WORDS[i]) >= 0) return 'private';
    }
    for (var j = 0; j < CODE_WORDS.length; j++) {
      if (t.indexOf(CODE_WORDS[j]) >= 0) return 'code';
    }
    for (var k = 0; k < PLANNING_WORDS.length; k++) {
      if (t.indexOf(PLANNING_WORDS[k]) >= 0) return 'planning';
    }
    if (t.length <= 40) {
      for (var m = 0; m < SIMPLE_WORDS.length; m++) {
        if (t.indexOf(SIMPLE_WORDS[m]) >= 0) return 'simple';
      }
      if (t.length <= 12) return 'simple';
    }
    return 'standard';
  }

  // Pick a model for a task type. The cheap model is only used for
  // simple chat on an OpenAI-compatible provider; coding/planning keep
  // the user's configured model.
  function pickModel(taskType, settings) {
    var s = settings || {};
    if ((taskType === 'simple' || s.mode === 'cheap') && (s.provider === 'openai' || s.provider === 'custom')) return 'gpt-4o-mini';
    if (s.provider === 'ollama') {
      // Only inherit the configured model when Ollama IS the
      // configured provider — a cloud model name (gpt-4o-mini)
      // is not an Ollama model and would just fail locally.
      return (s.configured === 'ollama' && s.model) || 'llama3.1';
    }
    return s.model || 'gpt-4o-mini';
  }

  // Build the provider fallback chain for a primary provider.
  // Always ends at Demo so a reply is always possible; Demo never fails.
  function fallbackChain(primary) {
    var chain = [primary || 'demo'];
    var rest = ['ollama', 'demo'];
    for (var i = 0; i < rest.length; i++) {
      if (chain.indexOf(rest[i]) < 0) chain.push(rest[i]);
    }
    return chain;
  }

  // Router modes (Settings > Provider):
  //  - auto: task-aware (default). Private -> Ollama, simple -> cheap model.
  //  - cheap: always the cheapest path (Demo when no key, else cheap model).
  //  - strong: always the user's configured provider + model.
  //  - local: always Ollama first (falls back to Demo if Ollama is down).
  function pick(options) {
    var opts = options || {};
    var text = opts.text || '';
    var settings = opts.settings || {};
    var mode = settings.routerMode || 'auto';
    var configured = settings.provider || 'demo';
    var taskType = classifyTask(text);
    var primary = configured;
    var reason = '';

    if (mode === 'local') {
      primary = 'ollama';
      reason = 'Local-first routing: Ollama on this PC. Falls back to Demo if Ollama is not running.';
    } else if (mode === 'cheap') {
      primary = configured === 'demo' ? 'demo' : configured;
      reason = 'Cheap routing: the cheapest available model for this task.';
    } else if (mode === 'strong') {
      primary = configured;
      reason = 'Strong routing: always your configured provider (' + configured + ').';
    } else {
      // auto
      if (taskType === 'private') {
        primary = 'ollama';
        reason = 'Private task — routed to Ollama on this PC so the text never leaves the machine.';
      } else if (taskType === 'simple') {
        reason = 'Simple chat — routed to the cheap/fast model.';
      } else if (taskType === 'code') {
        reason = 'Coding task — routed to your strongest configured provider.';
      } else if (taskType === 'planning') {
        reason = 'Planning/research — routed to your strongest configured provider.';
      } else {
        reason = 'Standard task — routed to your configured provider.';
      }
    }

    var model = pickModel(taskType, { provider: primary, model: settings.model, configured: configured, mode: mode });
    // Strong mode means exactly what the user configured — no cheap-model
    // override for simple chat.
    if (mode === 'strong') model = settings.model || 'gpt-4o-mini';
    var chain = fallbackChain(primary);
    // "cheap" mode prefers Demo first when the user has no key at all.
    if (mode === 'cheap' && configured === 'demo') chain = ['demo'];
    return { taskType: taskType, primary: primary, model: model, chain: chain, reason: reason, mode: mode };
  }

  function describeProvider(id) {
    return Object.prototype.hasOwnProperty.call(PROVIDER_LABELS, id) ? PROVIDER_LABELS[id] : { cost: '—', quality: '—', speed: '—', note: '' };
  }

  return {
    PROVIDER_LABELS: PROVIDER_LABELS,
    classifyTask: classifyTask,
    pickModel: pickModel,
    fallbackChain: fallbackChain,
    pick: pick,
    describeProvider: describeProvider
  };
});
