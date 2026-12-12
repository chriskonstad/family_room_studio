/* LOOK AWAY under harness/explore.mjs. Rounds where everyone dodges cost nobody a
 * life, so a table can in principle go round after round: the round counter and the
 * game clock make the state space infinite, and every walk here is BOUNDED (breadth
 * first, so every state within the first rounds is visited). What must hold in EVERY
 * state it reaches: */
const DIRS = ['up', 'left', 'ctr', 'right', 'down'];
const LIVES = 3;

export default {
  players: [2, 3, 4],
  seeds: 2,
  maxStates: 24000,
  invariant(s) {
    const alive = s.order.filter(id => s.lives[id] > 0);
    for (const id of s.order) {
      const n = s.lives[id];
      if (!Number.isInteger(n) || n < 0 || n > LIVES) return `${id} has ${n} lives, outside 0..${LIVES}`;
    }
    // Lives are only lost to the looker's gaze, one per round a dodger is caught.
    const lost = s.order.reduce((a, id) => a + LIVES - s.lives[id], 0);
    if (lost > s.round * (s.order.length - 1)) return `${lost} lives lost in only ${s.round} rounds`;
    if (s.phase !== 'ready' && s.phase !== 'over' && alive.length < 2 && s.phase !== 'reveal') {
      return `the ${s.phase} phase is running with ${alive.length} player(s) left`;
    }
    if (s.phase === 'pick' || s.phase === 'reveal') {
      if (s.order[s.lookerIdx] !== s.looker) return `looker ${s.looker} is not seat ${s.lookerIdx} (${s.order[s.lookerIdx]})`;
      if (!(s.lives[s.looker] > 0)) return `${s.looker} is looking with no lives left`;
      if (s.pickEnds == null) return `round ${s.round} has no pick deadline`;
    }
    for (const [id, d] of Object.entries(s.picks || {})) {
      if (!DIRS.includes(d)) return `${id} picked "${d}"`;
      if (!s.order.includes(id)) return `a pick from ${id}, who isn't at this table`;
      // Only players with a life pick. In the pick phase that is exact; at the reveal a
      // player now on zero must have been caught this round — so looked where the looker did.
      if (s.phase === 'pick' && !(s.lives[id] > 0)) return `${id} picked with no lives left`;
      if ((s.phase === 'reveal' || s.phase === 'over') && s.lives[id] === 0 && d !== s.picks[s.looker]) {
        return `${id} was already out but has a pick (${d}) at the reveal`;
      }
    }
    if (s.phase === 'reveal' || s.phase === 'over') {
      // Every player with a life (and everyone caught this round) picked: nobody is left blank.
      for (const id of alive) if (s.picks[id] == null) return `${id} has no pick at the reveal`;
      const ld = s.picks[s.looker];
      for (const id of alive) if (id !== s.looker && s.picks[id] === ld && s.lives[id] === LIVES) {
        return `${id} looked where the looker did and still has every life`;
      }
    }
    if (s.phase === 'over' && alive.length !== 1) return `the game ended with ${alive.length} players left`;
    return null;
  }
};
