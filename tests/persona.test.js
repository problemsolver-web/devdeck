// DevDeck tests — persona (src/persona.js).
// node:test, no framework. Run: npm test

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
require('../src/persona');
const persona = window.DevDeckPersona;

test('persona: defaults returns expected initial configuration', () => {
  const d = persona.defaults();
  assert.equal(d.name, 'Deck');
  assert.equal(d.vibe, 'warm');
  assert.equal(d.emoji, 'subtle');
  assert.equal(d.greeting, 'time-aware');
  assert.equal(d.proactive, true);
  assert.equal(d.celebrations, 'on');
  assert.equal(d.sounds, false);
});

test('persona: preset resolves known vibes and falls back to warm for unknown or prototype keys', () => {
  assert.equal(persona.preset('sharp').id, 'sharp');
  assert.equal(persona.preset('playful').id, 'playful');
  assert.equal(persona.preset('calm').id, 'calm');
  assert.equal(persona.preset('non-existent').id, 'warm');
  assert.equal(persona.preset(undefined).id, 'warm');
  assert.equal(persona.preset('constructor').id, 'warm');
  assert.equal(persona.preset('toString').id, 'warm');
});

test('persona: pick returns deterministic items with seed and empty string for empty input', () => {
  assert.equal(persona.pick([]), '');
  assert.equal(persona.pick(null), '');
  assert.equal(persona.pick(['a', 'b', 'c'], 0), 'a');
  assert.equal(persona.pick(['a', 'b', 'c'], 1), 'b');
  assert.equal(persona.pick(['a', 'b', 'c'], -2), 'c');
  assert.equal(persona.pick(['a', 'b', 'c'], 4), 'b');
});

test('persona: systemPrompt includes name, user info, emoji and celebration branches', () => {
  const full = persona.systemPrompt(
    { vibe: 'sharp', name: 'Jarvis', emoji: 'none', celebrations: 'off' },
    { name: 'Elena', cares: ['TypeScript', 'accessibility'] }
  );
  assert.ok(full.includes(persona.PRESETS.sharp.system));
  assert.ok(full.includes('Your name is Jarvis.'));
  assert.ok(full.includes("The user's name is Elena."));
  assert.ok(full.includes('Things they care about: TypeScript; accessibility.'));
  assert.ok(full.includes('Do not use emoji.'));
  assert.ok(full.includes('Do not celebrate completions; just report them plainly.'));

  const minimal = persona.systemPrompt({ vibe: 'calm', emoji: 'subtle', celebrations: 'on' }, {});
  assert.ok(minimal.includes('Your name is Deck.'));
  assert.ok(minimal.includes('Emoji is fine, but sparingly'));
  assert.ok(!minimal.includes("The user's name is"));
  assert.ok(!minimal.includes('Things they care about:'));
  assert.ok(!minimal.includes('Do not celebrate completions'));
});

test('persona: greeting respects time-of-day boundaries and userName', () => {
  const base = { vibe: 'sharp' };
  const atHour = (h) => new Date(2026, 0, 1, h, 30, 0);

  assert.ok(persona.greeting(base, 'Alex', atHour(0)).startsWith('Burning the midnight oil, Alex'));
  assert.ok(persona.greeting(base, '', atHour(4)).startsWith('Burning the midnight oil'));
  assert.ok(persona.greeting(base, 'Alex', atHour(5)).startsWith('Good morning, Alex'));
  assert.ok(persona.greeting(base, '', atHour(11)).startsWith('Good morning'));
  assert.ok(persona.greeting(base, 'Alex', atHour(12)).startsWith('Good afternoon, Alex'));
  assert.ok(persona.greeting(base, '', atHour(16)).startsWith('Good afternoon'));
  assert.ok(persona.greeting(base, 'Alex', atHour(17)).startsWith('Good evening, Alex'));
  assert.ok(persona.greeting(base, '', atHour(20)).startsWith('Good evening'));
  assert.ok(persona.greeting(base, 'Alex', atHour(21)).startsWith('Good night, night owl, Alex'));
  assert.ok(persona.greeting(base, '', atHour(23)).startsWith('Good night, night owl'));
});

test('persona: ideaOfDay and celebration are deterministic with a seed', () => {
  assert.equal(persona.ideaOfDay(0), persona.ideaOfDay(0));
  assert.equal(persona.ideaOfDay(3), persona.ideaOfDay(11));
  assert.equal(persona.ideaOfDay(-2), persona.ideaOfDay(2));
  assert.equal(typeof persona.ideaOfDay(), 'string');
  assert.ok(persona.ideaOfDay().length > 0);

  assert.equal(persona.celebration(1), persona.celebration(1));
  assert.equal(persona.celebration(0), persona.celebration(5));
  assert.equal(persona.celebration(-3), persona.celebration(3));
});

test('persona: demoReply returns valid responses for all kinds and falls back on unknown kind', () => {
  const ctx = { vibe: 'playful', userName: 'Sam' };
  const hello = persona.demoReply('hello', ctx);
  assert.equal(typeof hello, 'string');
  assert.ok(hello.length > 0);

  assert.ok(persona.PRESETS.playful.thanks.includes(persona.demoReply('thanks', ctx)));
  assert.ok(persona.PRESETS.playful.done.includes(persona.demoReply('done', ctx)));
  assert.ok(persona.PRESETS.playful.error.includes(persona.demoReply('error', ctx)));

  const firstRun = persona.demoReply('firstRun');
  assert.ok(firstRun.includes('Deck'));

  const noKey = persona.demoReply('noKey');
  assert.ok(noKey.includes('Settings'));

  const fallback = persona.demoReply('unknown-kind', { vibe: 'warm' });
  assert.equal(typeof fallback, 'string');
  assert.ok(fallback.length > 0);
});
