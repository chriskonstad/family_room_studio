/* LIAR'S DICE under harness/explore.mjs.
 *
 * The state is small on purpose — each cup, the bid on the table, whose turn — so a
 * two-player table (every bid of every round, every way the dice fall out: 3,623
 * states) is walked completely, proving it always finishes. Three seats and up run
 * to millions of states (every bid up to 15 x 6, from every split of the dice) and
 * are walked to a bound — breadth first, so that is every bidding line of the
 * opening round. Whole games at 3-16 seats, to the last die, are rounds.test.mjs's.
 *
 * The rules below must hold in EVERY reachable state, not only the ones bots visit.
 */
const counts = (face, d) => face === 1 ? d === 1 : (d === face || d === 1);

export default {
  walks: 8,   // random whole games per table (a long game; the gate's time budget)
  players: [2, 3, 4],
  seeds: 2,
  maxStates: 3700,

  invariant(s) {
    const n = s.order.length;
    const alive = s.order.filter(id => (s.diceCount[id] || 0) > 0);
    let total = 0;
    for (const id of s.order) {
      const c = s.diceCount[id];
      if (!Number.isInteger(c) || c < 0 || c > 5) return `${id} holds ${c} dice`;
      total += c;
    }

    // Conservation: every challenge costs exactly one die, and only a challenge does.
    // Round r is bid with r-1 dice gone; once it is called, r are.
    const gone = 5 * n - total;
    const settled = s.phase === 'bidding' ? s.round - 1 : s.round;
    if (gone !== settled) return `${gone} dice gone after ${settled} challenges (round ${s.round}, ${s.phase})`;

    // Out means out: no dice, listed once, in the order they went.
    const zero = s.order.filter(id => s.diceCount[id] === 0);
    if (new Set(s.eliminated).size !== s.eliminated.length) return `eliminated twice: [${s.eliminated}]`;
    if (zero.length !== s.eliminated.length || zero.some(id => !s.eliminated.includes(id))) {
      return `players with no dice [${zero}] but eliminated [${s.eliminated}]`;
    }
    if ((s.phase === 'gameOver') !== (alive.length === 1)) {
      return `${alive.length} players have dice and the phase is ${s.phase}`;
    }

    // Every cup holds exactly its count of real, sorted dice (the loser's die comes off
    // at the reveal; the cups are re-shaken for the next round).
    if (s.phase === 'bidding') {
      for (const id of s.order) {
        const d = s.dice[id] || [];
        if (d.length !== s.diceCount[id]) return `${id}'s cup holds ${d.length} dice, counted at ${s.diceCount[id]}`;
        if (d.some(x => !Number.isInteger(x) || x < 1 || x > 6)) return `${id} rolled [${d}]`;
        if (d.some((x, i) => i && x < d[i - 1])) return `${id}'s dice are not sorted: [${d}]`;
      }
      if (!alive.includes(s.current)) return `${s.current} is up but has no dice`;
      if (s.reveal || s.loser) return 'a reveal is still showing while the round is bid';
      if (s.lastBid) {
        const { qty, face } = s.lastBid;
        if (!Number.isInteger(qty) || qty < 1 || qty > total || !Number.isInteger(face) || face < 1 || face > 6) {
          return `impossible bid ${qty} x ${face} with ${total} dice in play`;
        }
        if (!alive.includes(s.lastBidder)) return `the bid is ${s.lastBidder}'s, who has no dice`;
        if (s.lastBidder === s.current) return `${s.current} is up to beat their own bid`;
        // The turn passes to the next cup still in after the bidder.
        const i = s.order.indexOf(s.lastBidder);
        const next = [...s.order.slice(i + 1), ...s.order.slice(0, i + 1)].find(id => alive.includes(id));
        if (next !== s.current) return `${s.lastBidder} bid, so ${next} is up, not ${s.current}`;
      } else if (s.lastBidder) {
        return `${s.lastBidder} is the bidder of no bid`;
      }
      return null;
    }

    // revealed / gameOver: the challenge is settled by the dice, recounted here.
    const r = s.reveal;
    if (!r) return `${s.phase} with nothing revealed`;
    if (!s.lastBid || r.bid.qty !== s.lastBid.qty || r.bid.face !== s.lastBid.face) return 'the reveal settled a different bid';
    let actual = 0;
    for (const id of s.order) {
      const held = s.diceCount[id] + (id === s.loser ? 1 : 0);
      const d = r.dice[id] || [];
      if (d.length !== held) return `the reveal shows ${d.length} dice for ${id}, who held ${held}`;
      actual += d.filter(x => counts(r.bid.face, x)).length;
    }
    const stood = actual >= r.bid.qty;
    const loser = stood ? r.challenger : s.lastBidder;
    if (r.actual !== actual) return `${actual} dice show ${r.bid.face} (ones wild) but the reveal says ${r.actual}`;
    if (r.bidWasTrue !== stood) return `${r.bid.qty} x ${r.bid.face} with ${actual} showing is ruled ${r.bidWasTrue ? 'true' : 'a bluff'}`;
    if (s.loser !== loser) return `${loser} should lose the die, not ${s.loser}`;
    if (r.challenger === s.lastBidder) return `${r.challenger} called their own bid`;
    return null;
  }
};
