// While a question, paper, match or timer runs: no tips, banners or walkthrough steps, and in timed or exam-style
// work no vibration either. Every play screen calls this one hook, and leaving the screen clears both.
import { useEffect } from 'preact/hooks';
import { setBusy } from './nudges.js';
import { setQuiet } from './motion.js';

export function usePlaying(on = true, quiet = false) {
  useEffect(() => {
    if (!on) return undefined;
    setBusy(true); setQuiet(quiet);
    return () => { setBusy(false); setQuiet(false); };
  }, [on, quiet]);
}
