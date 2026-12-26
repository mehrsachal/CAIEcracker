// Help: the walkthrough again, and things this student hasn't tried yet. Both only when asked for.
import { useEffect, useState } from 'preact/hooks';
import { ListRow } from '../kit.jsx';
import { Icon } from '../icons-more.jsx';
import { openTour } from '../tour/open.js';
import { readTour } from '../tour/stops.js';
import { thingsToTry } from './tips.js';
import './tips.css';

export function HelpExtras({ uid, profile, subject, go }) {
  const [list, setList] = useState(null);
  const kept = readTour(uid);
  const half = kept && !kept.end;
  useEffect(() => { thingsToTry(uid).then(setList).catch(() => setList([])); }, [uid]);
  return (
    <section class="tip-help">
      <h2>New here?</h2>
      <div class="card list-card list-rows">
        <ListRow lead={<Icon name="flag" />} title={half ? 'Continue the tour' : 'Take the tour'} sub={half ? 'Pick up where you left off' : 'Every feature in about a minute'}
          onClick={() => openTour({ uid, profile, subject, again: !half, resume: !!half })} />
      </div>
      {list && list.length > 0 && (
        <>
          <h2>Things to try</h2>
          <div class="card list-card list-rows">{list.map((x) => <ListRow lead={<Icon name={x.icon} />} title={x.bold} sub={x.line} onClick={() => go(x.to)} />)}</div>
        </>
      )}
    </section>
  );
}
