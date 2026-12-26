// Runs before first paint. The build puts it inside index.html and writes its SHA-256 to dist/csp-hashes.json,
// so the host's CSP can allow exactly this script (script-src 'self' 'sha256-...', never 'unsafe-inline').
// Security rule: it only reads localStorage and the address, and never writes their values into the page.
try {
  var t = localStorage.getItem('cc.theme');
  document.documentElement.dataset.theme = t === 'dark' ? 'dark' : t === 'auto' ? 'auto' : 'light';
  if (localStorage.getItem('sb-huhzbqlixhhvonslybpn-auth-token') || /access_token=|refresh_token=|type=recovery/.test(location.hash)) document.documentElement.classList.add('cc-signed');
} catch (e) { /* private mode: show the form */ }
// The static sign-in form never submits by itself (the app takes it over once its code loads).
document.addEventListener('submit', function (e) {
  if (e.target && e.target.closest && e.target.closest('.static-auth')) e.preventDefault();
});
