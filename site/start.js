// Before the page's modules, and apart from them (a file of theirs that does not load stops them all):
// what to say when the map has not started after a few seconds (#nostart, style.css): no WebGL2, a file
// that did not come, or still loading.
(() => {
  const text = { gl: 'The map cannot start: this browser has no WebGL2.', file: 'Part of the page did not load. Reload to try again.', slow: 'Still loading: a slow connection, or a file that has not come. Reload if it stays like this.' };
  let why = document.createElement('canvas').getContext('webgl2') ? 'slow' : 'gl';
  const say = () => { const el = document.getElementById('nostart'); if (el) el.textContent = text[why]; };
  addEventListener('error', (e) => { if (why === 'slow' && e.target?.tagName === 'SCRIPT') { why = 'file'; say(); } }, true); // a module missing: told on the script that asked for it
  addEventListener('DOMContentLoaded', say);
})();
