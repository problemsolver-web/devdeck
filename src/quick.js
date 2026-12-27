// DevDeck quick overlay — external script so quick.html can run a
// strict CSP (script-src 'self', no inline script).
(function () {
  var input = document.getElementById('quickInput');
  function submit() {
    var text = input.value.trim();
    if (!text) { if (window.devdeck) window.devdeck.quick.hide(); return; }
    if (window.devdeck) window.devdeck.quick.submit(text);
  }
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') submit();
    if (e.key === 'Escape' && window.devdeck) window.devdeck.quick.hide();
  });
  input.focus();
})();
