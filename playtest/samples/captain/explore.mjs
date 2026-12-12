/* CAPTAIN SAYS under harness/explore.mjs: every order, every tap (or none) of every
 * sailor, every timer. The walk is BOUNDED, not complete: a crew that keeps obeying
 * (or keeps all failing together — a void round) sails on forever, the round number
 * climbing, so no table's space is finite. Breadth-first, the bound still covers
 * every combination of taps in every round it reaches — past round 12 at two
 * sailors, where the order window hits its 1300ms floor.
 *
 * The rules that must hold in EVERY reachable state, not just the ones a bot visits. */
const COLORS = ['red', 'blue', 'green', 'yellow'];
const windowFor = round => Math.max(1300, 3200 - round * 160);

export default {
  players: [2, 3, 4],
  seeds: 2,
  maxStates: 20000,

  invariant(s, { meta }) {
    const out = s.seats.out, alive = s.order.filter(id => !out.includes(id));
    if (new Set(out).size !== out.length) return `someone was eliminated twice: [${out}]`;
    for (const id of s.order) {
      if ((s.seats.status[id] === 'out') !== out.includes(id)) return `${id}'s seat status and the out list disagree`;
    }
    if (out.some(id => !s.order.includes(id))) return `[${out}] names someone not at the table`;
    // A round can never wipe the whole crew — "everyone would be out" is a void round.
    if (alive.length < 1) return 'every sailor is out';
    if (s.phase === 'over' && alive.length !== 1) return `the game ended with ${alive.length} sailors still in`;
    if (s.phase === 'prompt' && alive.length < 2) return `an order went up to a crew of ${alive.length}`;

    if (s.phase === 'ready') {
      if (s.round !== 0 || s.prompt || out.length) return 'the game moved before the host set sail';
      return null;
    }
    // ---- an order is up, or has just been judged ----
    const p = s.prompt;
    if (!p || !COLORS.includes(p.color)) return `the order names colour "${p && p.color}", which isn't on the deck`;
    if (typeof p.real !== 'boolean') return `the order's "Captain says" is ${p.real}`;
    if (p.win !== windowFor(s.round)) return `round ${s.round}'s window is ${p.win}ms, not ${windowFor(s.round)}ms`;
    if (p.win < 1300) return `round ${s.round}'s window is ${p.win}ms, under the 1300ms floor`;
    for (const [id, c] of Object.entries(s.taps)) {
      if (!COLORS.includes(c)) return `${id} is down as tapping "${c}"`;
      if (!s.crew.includes(id)) return `${id} tapped, but wasn't in this round's crew`;
    }
    if (s.phase === 'prompt') {
      if (s.crew.join() !== alive.join()) return `the round's crew [${s.crew}] isn't who is still in [${alive}]`;
      // The clock: the order is open until its deadline, and never longer than its window.
      const left = s.promptEnds - meta.now;
      if (left < 0 || left > p.win) return `the order has ${left}ms left of a ${p.win}ms window`;
    }
    if (s.phase === 'reveal' || s.phase === 'over') {
      // Judged no sooner than the bar ran out: nobody is caught out with time on the clock.
      // The round timer fires on time; the game clock the phones read moves in FR.clock's
      // 250ms ticks, so at the judgement it may still read up to one tick short.
      if (s.phase === 'reveal' && meta.now + 250 <= s.promptEnds) {
        return `round ${s.round} was judged ${s.promptEnds - meta.now}ms before its order ran out`;
      }
      // Recompute the round from the taps: who disobeyed, and whether it was void.
      const obeyed = id => p.real ? s.taps[id] === p.color : s.taps[id] == null;
      const failed = s.crew.filter(id => !obeyed(id));
      const gone = s.crew.filter(id => !alive.includes(id));
      const want = failed.length === s.crew.length ? [] : failed;   // all failed → void
      if (gone.join() !== want.join()) {
        return `round ${s.round} (${p.real ? 'Captain says' : 'trap'} ${p.color}, taps ${JSON.stringify(s.taps)}) put out [${gone}], the rules say [${want}]`;
      }
      if (s.crew.some(id => !alive.includes(id) && out.indexOf(id) < out.length - gone.length)) {
        return 'a sailor out before this round was in its crew';
      }
    }
    return null;
  }
};
