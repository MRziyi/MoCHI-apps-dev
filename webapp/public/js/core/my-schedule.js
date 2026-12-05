/**
 * One list of saved sessions: My schedule.
 *
 * "My plan" (store, mochi.plan.v1) and "Saved schedules" (saved-sessions, mochi.saved-sessions.v1) used to be two
 * lists with two buttons on every session. Saved schedules is now the only list: it also holds the papers, meetups
 * and circles that Museum, Connections and Circles save. bindPlanToSavedSessions points the store's plan API
 * (voice commands, Ask, recap, now/next, calendar export) at it, so those callers keep working unchanged.
 */
export function bindPlanToSavedSessions(store, saved, getModel) {
  const legacy = { ids: store.planIds, remove: store.remove, payload: store.planPayload, forgetAll: store.forgetAll };
  let undoStack = [];
  const model = () => getModel();
  const known = (id) => !!model()?.sessionById?.get(id);
  // Sessions of this programme, in saved order; a paper or meetup counts through its session.
  const ids = () => [...saved.savedSessionIds()].filter(known);
  // Undo keeps only what this change added and removed, so a later save from Museum, Connections or Circles survives it.
  const change = (label, fn) => {
    const before = saved.list();
    fn();
    const after = saved.list();
    const beforeIds = new Set(before.map((e) => e.id));
    const afterIds = new Set(after.map((e) => e.id));
    undoStack.push({ label, added: after.filter((e) => !beforeIds.has(e.id)).map((e) => e.id), removed: before.filter((e) => !afterIds.has(e.id)) });
  };
  const addOne = (id) => { if (known(id) && !saved.hasSession(id)) saved.saveSession(model(), id, { source: 'plan' }); };

  Object.assign(store, {
    planIds: ids,
    inPlan: (id) => saved.hasSession(id),
    planPayload: () => ({ ...legacy.payload(), session_ids: ids() }),
    add(list) {
      const add = [...new Set([].concat(list))].filter((id) => known(id) && !saved.hasSession(id));
      if (add.length) change('add', () => add.forEach(addOne));
      return add;
    },
    remove(list, label = 'remove') {
      const rm = [].concat(list).filter((id) => saved.hasSession(id));
      if (!rm.length) return false;
      change(label, () => rm.forEach((id) => saved.removeSession(id)));
      return true;
    },
    replace(removeIds, addIds) {
      change('replace', () => {
        [].concat(removeIds).forEach((id) => saved.removeSession(id));
        [].concat(addIds).forEach(addOne);
      });
    },
    clearPlan() { change('clear', () => ids().forEach((id) => saved.removeSession(id))); },
    canUndo: () => undoStack.length > 0,
    undo() {
      const last = undoStack.pop();
      if (!last) return null;
      const added = new Set(last.added);
      const now = saved.list().filter((e) => !added.has(e.id));
      const back = last.removed.filter((e) => !now.some((x) => x.id === e.id));
      saved.restore([...back, ...now]);
      return last.label;
    },
    // Forget everything must stay final: no Undo may bring deleted saves back.
    forgetAll(...args) { undoStack = []; return legacy.forgetAll(...args); },
  });

  return {
    /**
     * Move the old plan of the active programme into My schedule, once. Only ids this programme knows are moved
     * and taken out of the old plan; anything else stays where it was, so nothing is lost.
     */
    migrate() {
      const moved = legacy.ids().filter(known);
      if (!moved.length) return 0;
      moved.forEach(addOne);
      legacy.remove(moved, 'merge');
      undoStack = [];
      return moved.length;
    },
  };
}
