/* BLITZ under harness/explore.mjs: every scoreboard a table of two, three or four can
 * reach, walked completely. The core has no randomness (the seed is never read), so
 * one seed per table size is the whole space: 120 / 1,300 / 14,000 states. Five
 * players would be ~150k states for nothing new. */
const GOAL = 10;

export default {
  players: [2, 3, 4], seeds: 1, maxStates: 40000,

  invariant(s) {
    const ids = s.order;
    if (new Set(ids).size !== ids.length) return `a seat appears twice in the order: [${ids}]`;
    const keys = Object.keys(s.scores);
    if (keys.length !== ids.length || ids.some(id => !(id in s.scores))) {
      return `the scoreboard [${keys}] is not exactly the seated players [${ids}]`;
    }
    let atGoal = 0;
    for (const id of ids) {
      const n = s.scores[id];
      if (!Number.isInteger(n) || n < 0) return `${id} has a score of ${n}`;
      if (n > GOAL) return `${id} scored ${n}, past the goal of ${GOAL} — taps kept landing after the win`;
      if (n === GOAL) atGoal++;
    }
    // A winner exists exactly when someone reached the goal, is that one player, and
    // is the only one there: the race stops the moment the first player arrives.
    if (atGoal > 1) return `${atGoal} players reached ${GOAL} — the race didn't stop at the first`;
    if (s.winner === null) {
      if (atGoal) return `someone reached ${GOAL} taps but no winner was declared`;
    } else {
      if (!ids.includes(s.winner)) return `the winner ${s.winner} is not seated`;
      if (s.scores[s.winner] !== GOAL) return `${s.winner} won with ${s.scores[s.winner]} taps instead of ${GOAL}`;
    }
    // Only one tap is in flight at a time, so the total can never exceed a full
    // table one short of the goal plus the winning tap.
    const total = ids.reduce((a, id) => a + s.scores[id], 0);
    if (total > ids.length * (GOAL - 1) + 1) return `${total} taps landed — more than any race can take`;
    return null;
  }
};
