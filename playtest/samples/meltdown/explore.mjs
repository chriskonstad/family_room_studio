/* MELTDOWN under harness/explore.mjs. The reactor's clock is part of the state
 * (`useClock`), so no two moments dedupe and the space is unbounded in time: every
 * table here is a BOUNDED walk — every move of every player and every order timer, to
 * the bound. walks.test.mjs walks the corners a bounded walk from the start can't reach
 * (a level-up, the last hit before a meltdown) the same way.
 *
 * The rules that must hold in EVERY reachable state, not just the ones a bot visits. */
export const LIMIT = level => Math.max(4, 12 - level) * 1000;
export const GOAL = 8, CONTROLS = 4, FULL = 100;

export function meltdownInvariant(s, { meta }) {
  const now = meta.now;
  if (!['briefing', 'running', 'over'].includes(s.phase)) return `unknown phase "${s.phase}"`;
  if (s.integrity > FULL) return `reactor integrity is ${s.integrity}, above the ${FULL} cap`;
  if (s.integrity <= 0 && s.phase !== 'over') return `integrity hit ${s.integrity} but the reactor is still ${s.phase}`;
  if (s.phase === 'over' && s.integrity > 0) return `the reactor melted down at integrity ${s.integrity}`;
  if (s.level < 1) return `reactor is on level ${s.level}`;
  if (s.progress < 0 || s.progress >= GOAL) return `level progress is ${s.progress}/${GOAL} — a level-up was missed`;

  // Every success is one completed order for the flipper and one step of progress, and
  // a success is one flip: so the completed orders are exactly the progress made, and
  // never more than the flips.
  const done = s.order.reduce((a, id) => a + s.actions[id], 0);
  if (done !== (s.level - 1) * GOAL + s.progress) {
    return `${done} orders completed, but level ${s.level} at ${s.progress}/${GOAL} means ${(s.level - 1) * GOAL + s.progress}`;
  }
  if (done > s.actSeq) return `${done} orders completed from only ${s.actSeq} flips`;
  if (s.order.some(id => s.actions[id] < 0)) return 'a negative order count';
  if (s.actSeq === 0 ? s.lastAct !== null : (!s.lastAct || s.lastAct.n !== s.actSeq)) {
    return `the last flip is #${s.lastAct && s.lastAct.n} but ${s.actSeq} flips were made`;
  }
  if (s.lastAct && !(s.panels[s.lastAct.pid] || []).some(c => c.id === s.lastAct.control)) {
    return `${s.lastAct.pid} flipped ${s.lastAct.control}, which isn't on their panel`;
  }

  // The panels: four controls each, dealt once, labels unique across the table.
  const labels = new Set(), ids = new Set(), byId = {};
  for (const pid of s.order) {
    const panel = s.panels[pid];
    if (!panel || panel.length !== CONTROLS) return `${pid} has ${panel ? panel.length : 0} controls`;
    for (const c of panel) {
      if (c.owner !== pid) return `${c.id} is on ${pid}'s panel but owned by ${c.owner}`;
      if (labels.has(c.label) || ids.has(c.id)) return `two controls share "${c.label}"`;
      labels.add(c.label); ids.add(c.id); byId[c.id] = c;
      if (c.type === 'switch' && typeof c.value !== 'boolean') return `switch ${c.id} is at ${c.value}`;
      if (c.type === 'dial' && ![1, 2, 3].includes(c.value)) return `dial ${c.id} is at ${c.value}`;
      if (c.type === 'push' && c.value !== null) return `push ${c.id} holds ${c.value}`;
    }
  }

  // The orders: one per player once the reactor runs, each for a real control, worded
  // as asked, at THIS level's limit (a level-up reissues every order), and with time
  // left on its clock that the clock can actually have.
  if (s.phase === 'briefing' && Object.keys(s.orders).length) return 'orders were issued before the reactor started';
  if (s.phase === 'running') {
    const ns = new Set();
    for (const pid of s.order) {
      const o = s.orders[pid];
      if (!o) return `${pid} has no order while the reactor runs`;
      const c = byId[o.controlId];
      if (!c) return `${pid}'s order names ${o.controlId}, which is on nobody's panel`;
      if (o.want.kind !== c.type) return `${pid}'s order wants a ${o.want.kind} of ${c.type} ${c.id}`;
      if (c.type === 'dial' && ![1, 2, 3].includes(o.want.to)) return `${pid}'s order wants dial ${c.id} at ${o.want.to}`;
      if (!o.text.includes(c.label)) return `${pid}'s order "${o.text}" doesn't name ${c.label}`;
      if (o.ms !== LIMIT(s.level)) return `${pid}'s order has ${o.ms}ms on level ${s.level}, which gives ${LIMIT(s.level)}ms`;
      const left = o.deadline - now;
      if (left < 0 || left > o.ms) return `${pid}'s order has ${left}ms left of ${o.ms}ms`;
      if (ns.has(o.n) || o.n > s.orderSeq) return `order #${o.n} is not a fresh order`;
      ns.add(o.n);
    }
    if (Object.keys(s.orders).some(id => !s.order.includes(id))) return 'an order for someone not at the table';
  }
  return null;
}

export default {
  walks: 10,   // random whole games per table (a long game; the gate's time budget)
  players: [2, 3],
  seeds: 2,
  maxStates: 2500,
  invariant: meltdownInvariant
};
