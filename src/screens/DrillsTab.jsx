// Practice > Drills: the 60 second warm-up decks (engine) on top, then the practical drills (schools).
import { ListRow } from '../kit.jsx';
import { Icon } from '../icons.jsx';
import { Drills } from './Drills.jsx';

// Opens on the subject already picked in Practice (the student can still switch to All).
export function DrillsTab({ go, subject }) {
  return (
    <div class="drills-tab">
      <section class="card list-card list-rows">
        <ListRow lead={<Icon name="flame" />} title="60 second warm-up" sub="Formulas, units and definitions, one quick deck" onClick={() => go('warmup')} />
      </section>
      <Drills go={go} subject={subject} />
    </div>
  );
}
