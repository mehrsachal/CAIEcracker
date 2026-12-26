// Mounted once in the signed-in shell; loads the upgrade sheet only when a prompt opens.
import { useEffect, useState } from 'preact/hooks';
import { getOpen, subscribe } from './pitch.js';

let Sheet = null;
export function UpgradeHost() {
  const [o, setO] = useState(getOpen());
  const [, setReady] = useState(0);
  useEffect(() => subscribe(setO), []);
  useEffect(() => {
    if (o && !Sheet) import('./upgrade.jsx').then((m) => { Sheet = m.UpgradeSheet; setReady((n) => n + 1); }).catch(() => {});
  }, [o]);
  return o && Sheet ? <Sheet o={o} key={o.feature + (o.moment ? 'm' : '')} /> : null;
}
