/* PASS THE BOMB under harness/explore.mjs: every state of every table up to four
 * players, three seeds each, walked completely. The rules that must hold in EVERY
 * reachable state, not just the ones a bot happens to visit. */
export default {
  invariant(s) {
    const out = s.seats.out, alive = s.order.filter(id => !out.includes(id));
    if (s.phase === 'live') {
      if (!alive.includes(s.holder)) return `the bomb is held by ${s.holder}, who is out`;
      if (s.elapsed > s.fuse + 250) return `the fuse burned ${s.elapsed}ms past its ${s.fuse}ms length`;
    }
    if (s.heat < 0 || s.heat > 1) return `heat ${s.heat} is outside [0,1]`;
    if (new Set(out).size !== out.length) return `someone was eliminated twice: [${out}]`;
    if (s.phase !== 'over' && alive.length < 1) return 'everybody is out and the game is still going';
    if (out.length > s.bomb) return `${out.length} players out from only ${s.bomb} bombs`;
    return null;
  }
};
