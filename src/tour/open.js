// Opens the walkthrough over the app, in its own root, so no screen has to know about it. Small on purpose: the
// walkthrough itself loads when it opens.
import { setTouring } from '../nudges.js';
import { shouldResume } from './stops.js';

let host = null;
export const isTourOpen = () => !!host;

// d: { uid, profile, subject, quiz (a promise of app_tour_quiz's answer, optional), again }
export async function openTour(d) {
  if (host || typeof document === 'undefined') return false;
  setTouring(true);
  const app = document.getElementById('app');
  host = document.createElement('div');
  host.id = 'cc-tour';
  document.body.appendChild(host);
  const prev = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  if (app) app.inert = true; // keyboard and screen readers stay in the walkthrough
  let render;
  const close = () => {
    if (!host) return;
    render?.(null, host); host.remove(); host = null;
    document.body.style.overflow = prev;
    if (app) app.inert = false;
    setTouring(false);
    window.dispatchEvent(new CustomEvent('cc:refresh')); // credits, streak, avatar and badges changed
  };
  try {
    const [m, p] = await Promise.all([import('./Tour.jsx'), import('preact')]);
    render = p.render;
    render(p.h(m.Tour, { ...d, onClose: close }), host);
    return true;
  } catch (_) { close(); return false; }
}

// After a reload within 30 minutes of leaving off, carry on where they were.
export function resumeTour(d) { return shouldResume(d.uid) ? openTour({ ...d, resume: true }) : Promise.resolve(false); }
