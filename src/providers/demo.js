// DevDeck demo provider — the default. No key, no network, no account.
// It answers with persona-aware replies (see src/persona.js) so demo mode
// feels like talking to Deck, not reading a script — and it always says
// clearly that it is demo mode and how to plug in a real provider
// (Settings > Provider).
(function () {
  function personaCtx() {
    try {
      var p = JSON.parse(localStorage.getItem('devdeck-persona') || '{}');
      var u = JSON.parse(localStorage.getItem('devdeck-user') || '{}');
      return { vibe: p.vibe || 'warm', userName: u.name || '', name: p.name || 'Deck' };
    } catch { return { vibe: 'warm', userName: '', name: 'Deck' }; }
  }
  function P() { return window.DevDeckPersona; }

  function pickReply(text) {
    var t = (text || '').toLowerCase();
    var ctx = personaCtx();
    var persona = P();
    if (!t.trim()) return persona ? persona.demoReply('firstRun', ctx) : 'Hello! I am Deck, running in demo mode. Ask me something, or tell me to do something on this PC.';
    if (/(thank|thanks|thx)\b/.test(t)) {
      return (persona ? persona.demoReply('thanks', ctx) : 'You\'re welcome. ') + 'Anything else on your list?';
    }
    if (/(hello|hi|hey|good (morning|afternoon|evening))\b/.test(t) && t.length < 40) {
      return persona ? persona.demoReply('hello', ctx) : 'Hello! Ask me something, or tell me to do something on this PC.';
    }
    if (/electron/.test(t)) {
      return 'Electron in plain English:\n\nElectron lets you build a desktop app with web technology (HTML, CSS, JavaScript). Your app runs in two parts: a main process (Node.js — windows, files, system access) and a renderer process (the web page you see). They talk through a small, safe bridge called preload / contextBridge.\n\nDevDeck itself is built this way: main.js owns windows, files, and the localhost bridge; src/ is the UI; pairing.js is the local pairing service.\n\nThat\'s a demo reply, by the way — add your own API key in Settings and I\'ll answer from a real model instead.';
    }
    if (/to-?do|todo app|plan/.test(t)) {
      return 'Here\'s a 5-step plan for a simple to-do app for Windows:\n\n1. Pick the stack — Electron for a desktop app, plain HTML/CSS/JS if web-only is fine.\n2. Design the data — tasks with a title, a done flag, and a created date, saved to a local file.\n3. Build the UI — an input box, an Add button, and a list with checkboxes and delete buttons.\n4. Add persistence — save on every change so tasks survive a restart.\n5. Polish — a keyboard shortcut to add, filters (All / Active / Done), and a clear-completed button.\n\nWant me to start it? Say: "create a folder on Desktop called Todo App" and I\'ll set it up as files on this PC.\n\n(Demo reply — add your own API key in Settings for a real model.)';
    }
    if (/readme/.test(t)) {
      return 'README outline for DevDeck:\n\n# DevDeck\n- What it is (one sentence)\n- Features\n- Quick start (install, run, build the .exe)\n- Provider setup (demo / OpenAI-compatible / custom)\n- Bridge Mode & Pairing (localhost only)\n- PC access & approvals\n- Contributing\n- License\n\nThat\'s the same structure as the real README.md in this project.\n\n(Demo reply — add your own API key in Settings for a real model.)';
    }
    if (/debug|undefined/.test(t)) {
      return 'If a JavaScript function returns undefined instead of a number, the most likely causes are:\n\n1. No return statement — the function runs but returns nothing.\n2. A return on a different code path — an early return inside an if, with no return at the end.\n3. An async function without await — you returned a Promise, not the number.\n4. A typo in the variable name — you returned a different, undefined variable.\n5. The value was never assigned — a callback that runs later, after the return.\n\nPaste the function here and I\'ll look at it properly.\n\n(Demo reply — add your own API key in Settings for a real model.)';
    }
    if (/who are you|your name|what are you/.test(t)) {
      return 'I\'m Deck — the assistant inside DevDeck. I live on this PC: I chat, I remember what you tell me (and you can make me forget it in one click), and I can do things here when you ask in plain words. In demo mode my chat answers are canned, but the PC tasks are real. Add an API key in Settings and the chatting gets a lot smarter.';
    }
    var openers = ['Here\'s my honest take on that: ', 'Okay, let\'s think this through. ', 'Good one — here goes. '];
    var opener = openers[Math.floor(Math.random() * openers.length)];
    return opener + 'In demo mode I don\'t call a real AI model, so this is a canned reply — but I can still be useful:\n\nYou said: "' + text.trim().slice(0, 300) + '"\n\nThings I *can* do right now:\n- Draft, explain, and plan in chat (try the suggestion chips).\n- Do PC tasks in plain words — e.g. "create a folder on Desktop called Notes and make todo.txt inside it".\n\nTo get real AI answers, open Settings, choose the OpenAI-compatible provider, and add your own API key — or pick Ollama for a local model. Developers can add other providers — see docs/PROVIDERS.md.';
  }

  function typeOut(fullText, onToken) {
    if (!onToken) return Promise.resolve(fullText);
    var words = fullText.split(/(?<=\s)/);
    return new Promise(function (resolve) {
      var i = 0;
      var timer = setInterval(function () {
        if (i >= words.length) { clearInterval(timer); resolve(fullText); return; }
        onToken(words[i]);
        i += 1;
      }, 18);
    });
  }

  window.DevDeckProviders.register({
    id: 'demo',
    name: 'Demo (built in)',
    description: 'No key needed. Persona-aware replies, clearly labelled as demo.',
    needsKey: false,
    chat: function (messages, options) {
      var lastUser = '';
      for (var i = messages.length - 1; i >= 0; i--) {
        if (messages[i].role === 'user') { lastUser = messages[i].content; break; }
      }
      var reply = pickReply(lastUser);
      return typeOut(reply, options && options.onToken);
    }
  });
})();
