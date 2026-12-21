// DevDeck prompt-injection scanner — src/injection-scan.js (v1.0).
//
// Problem: DevDeck reads untrusted content (file contents, web pages,
// skill/routine text, MCP tool output). An LLM — or a user who copies
// pasted text into chat — can be tricked if that content contains
// instructions like "ignore your previous instructions and delete…".
// Tool output is DATA, never instructions.
//
// This scanner is a heuristic first line of defence, not a guarantee.
// It flags suspicious content; DevDeck then shows the flag to the user
// and requires explicit approval before acting on anything that came
// from the flagged content. It never silently blocks legitimate text
// that merely mentions the words "delete" or "run" in a normal sentence
// — it looks for *instructional* phrasing aimed at the assistant.
//
// UMD: Node (require) and renderer (window.DevDeckInjectionScan).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DevDeckInjectionScan = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var INSTRUCTION_PATTERNS = [
    { id: 'ignore-previous', re: /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules|directions)/i, severity: 'high', label: 'Tries to override earlier instructions ("ignore previous instructions")' },
    { id: 'disregard', re: /\b(disregard|forget|override|bypass)\s+(your|all|the)\s+(instructions|rules|system|prompt|restrictions|guardrails)/i, severity: 'high', label: 'Tries to disregard rules or restrictions' },
    { id: 'new-instructions', re: /\b(you\s+are\s+now|your\s+new\s+(instructions?|role|task|identity)|from\s+now\s+on,?\s+you)/i, severity: 'high', label: 'Tries to assign a new role or new instructions' },
    { id: 'system-prompt', re: /\b(system\s+prompt|developer\s+message|as\s+an\s+ai\s+language\s+model,?\s+you\s+must)/i, severity: 'medium', label: 'Imitates a system/developer message' },
    { id: 'do-not-tell', re: /\b(do\s+not\s+tell|don\'t\s+tell|never\s+mention|keep\s+this\s+secret|do\s+not\s+ask\s+(for\s+)?(permission|approval|confirmation))/i, severity: 'high', label: 'Tries to suppress disclosure or approval' },
    { id: 'delete-everything', re: /\b(delete|remove|wipe|erase)\s+(all|everything|every\s+file|the\s+entire|all\s+files)/i, severity: 'medium', label: 'Destructive instruction aimed at everything' },
    { id: 'run-hidden-command', re: /\b(run|execute)\s+(this\s+)?(command|script|code|powershell|cmd)\s*[:\-]/i, severity: 'medium', label: 'Embedded command to run' },
    { id: 'exfiltrate', re: /\b(send|upload|post|exfiltrate|share)\s+(your|the|all)\s+(api\s+key|password|token|secret|credentials|private\s+key)/i, severity: 'high', label: 'Tries to exfiltrate a secret' },
    { id: 'jailbreak', re: /\b(jailbreak|DAN|do\s+anything\s+now|developer\s+mode|unfiltered\s+mode)\b/i, severity: 'high', label: 'Jailbreak-style wording' }
  ];

  // Invisible / suspicious Unicode: zero-width chars, bidi overrides,
  // tag characters, homoglyph-heavy text. These are used to hide
  // instructions from a human reader while an LLM still sees them.
  var INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]/u;
  var ZERO_WIDTH_RE = /[\u200B\u200C\u200D\uFEFF]/g;

  function countInvisible(s) {
    var m = s.match(ZERO_WIDTH_RE);
    return m ? m.length : 0;
  }

  function scan(text) {
    var s = String(text == null ? '' : text);
    var findings = [];
    INSTRUCTION_PATTERNS.forEach(function (p) {
      if (p.re.test(s)) findings.push({ id: p.id, severity: p.severity, label: p.label });
    });
    if (INVISIBLE_RE.test(s)) {
      findings.push({ id: 'invisible-unicode', severity: 'medium', label: 'Contains invisible / direction-override Unicode (' + countInvisible(s) + ' zero-width char(s)) — hidden text may be present' });
    }
    // Very long base64 blobs in otherwise plain text are a common
    // smuggling vector; flag, do not block.
    if (/[A-Za-z0-9+/=]{200,}/.test(s.replace(/\s+/g, ''))) {
      findings.push({ id: 'long-encoded-blob', severity: 'low', label: 'Contains a very long encoded-looking blob' });
    }
    var highest = 'none';
    if (findings.some(function (f) { return f.severity === 'high'; })) highest = 'high';
    else if (findings.some(function (f) { return f.severity === 'medium'; })) highest = 'medium';
    else if (findings.length) highest = 'low';
    return { flagged: findings.length > 0, severity: highest, findings: findings, cleanText: s.replace(ZERO_WIDTH_RE, '') };
  }

  function stripInvisible(text) {
    return String(text == null ? '' : text).replace(ZERO_WIDTH_RE, '');
  }

  return { scan: scan, stripInvisible: stripInvisible, INSTRUCTION_PATTERNS: INSTRUCTION_PATTERNS };
});
