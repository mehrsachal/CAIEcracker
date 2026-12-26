// Runs before first paint (kept out of index.html so the new host's CSP can be script-src 'self' with no hashes).
// The saved theme, and whether this device has a session (then the static sign-in form stays hidden).
try {
  document.documentElement.dataset.theme = localStorage.getItem('cc.theme') || 'light';
  if (localStorage.getItem('sb-huhzbqlixhhvonslybpn-auth-token') || /access_token=|refresh_token=|type=recovery/.test(location.hash)) document.documentElement.classList.add('cc-signed');
} catch (e) { /* private mode: show the form */ }
// The static sign-in form never submits by itself (the app takes it over once its code loads).
document.addEventListener('submit', function (e) {
  if (e.target && e.target.closest && e.target.closest('.static-auth')) e.preventDefault();
});
