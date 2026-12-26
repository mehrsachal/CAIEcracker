// After a set: the result already carries today's minutes and the next badge, so Home updates at once.
// Tiny and import-free so the main chunk can keep it while the engine's code loads later.
export function patchHomeFromResult(uid, engine) {
  if (!engine) return null;
  return {
    today_minutes: engine.today_minutes,
    next_badge: engine.next_badge ? { id: engine.next_badge.id, name: engine.next_badge.name, progress: Number(engine.next_badge.value ?? 0),
      target: Number(engine.next_badge.target ?? 1), unit: engine.next_badge.unit || '' } : undefined,
  };
}
