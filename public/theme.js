/* global document, matchMedia */
// Follows the system: light or dark, and the high-contrast variant when asked for.
// Loaded as a blocking file in <head> (not inline) so the page paints in the right theme
// and the Content-Security-Policy can forbid inline scripts.
(function () {
  var scheme = matchMedia('(prefers-color-scheme: light)');
  var contrast = matchMedia('(prefers-contrast: more)');
  function apply() {
    document.documentElement.dataset.theme =
      (scheme.matches ? 'light' : 'dark') + (contrast.matches ? '-high-contrast' : '');
  }
  apply();
  scheme.addEventListener('change', apply);
  contrast.addEventListener('change', apply);
})();
