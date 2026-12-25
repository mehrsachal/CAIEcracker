// Batched event log (feature study C11, build rule 7): events queue on the device and go out together,
// at most once every 30 seconds or when the page is hidden. Nothing is sent until a helper registers a
// sink with setEventSink(fn); fn receives an array of { name, at, data } and returns a promise.
const queue = [];
let sink = null;
let timer = null;

export function setEventSink(fn) { sink = fn; schedule(); }

export function track(name, data = null) {
  queue.push({ name, at: new Date().toISOString(), data });
  if (queue.length > 200) queue.splice(0, queue.length - 200);
  schedule();
}

function schedule() {
  if (!sink || timer || !queue.length) return;
  timer = setTimeout(flush, 30000);
}

export function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!sink || !queue.length) return;
  const batch = queue.splice(0, queue.length);
  Promise.resolve().then(() => sink(batch)).catch(() => { queue.unshift(...batch.slice(-100)); });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}
