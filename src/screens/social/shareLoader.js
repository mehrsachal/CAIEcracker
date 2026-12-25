// The share sheet and its canvas drawing load only when a Share button is pressed (spec 07).
let p = null;
export function lazyShare() {
  p = p || import('./ShareSheet.jsx').then((m) => m.openShare);
  return p;
}
