// Runs before the page paints so there is no flash of the wrong theme.
// After sign-in the user's saved theme (stored on the server) takes over.
(function () {
  var t = null;
  try { t = localStorage.getItem('gofind.theme'); } catch (e) { /* storage blocked */ }
  if (t !== 'light' && t !== 'dark') {
    t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', t);
})();
