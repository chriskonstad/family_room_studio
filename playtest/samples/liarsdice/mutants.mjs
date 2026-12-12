/* Bugs LIAR'S DICE's tests must catch (node harness/mutants.mjs liarsdice). */
export default [
  {
    // Shipped until 1.1: at eight players on an iPhone SE, the bid controls
    // were below the bottom of the screen.
    name: 'a full table gets the roomy seats and pushes the bid controls off screen',
    file: 'game.js', find: "(crowded() ? ' crowd' : view.order.length > 6 ? ' many' : '')", replace: "''",
    checks: ['phone']
  },
  {
    name: 'the bid steppers shrink back to 38pt',
    file: 'index.html', find: 'grid-template-columns:44px 1fr 44px', replace: 'grid-template-columns:38px 1fr 38px', checks: ['phone']
  },
  {
    name: 'a sixteen-seat table keeps the two-line seats and runs off an iPhone SE',
    file: 'game.js', find: 'function crowded() { return view.order.length > 8; }',
    replace: 'function crowded() { return false; }', checks: ['phone']
  },
  {
    name: 'a bid that does not beat the last one is accepted',
    file: 'game.js', find: 'return qty > s.lastBid.qty || (qty === s.lastBid.qty && face > s.lastBid.face);', replace: 'return true;'
  },
  {
    name: 'ones stop being wild when a challenge is counted',
    file: 'game.js', find: 'if (face === 1 ? d === 1 : (d === face || d === 1)) n++;', replace: 'if (d === face) n++;'
  },
  {
    name: 'whoever calls the bluff loses the die, right or wrong',
    file: 'game.js', find: 'var loser = bidWasTrue ? from : s.lastBidder;', replace: 'var loser = from;'
  },
  {
    // The dice come from a stream carried in the state. Forget to store it back and
    // every round re-rolls the very same dice: a table learns its hands by round three.
    name: 'the random stream is not carried forward, so every round rolls the same dice',
    file: 'game.js', find: '  s.rng = r.state();\n', replace: '\n'
  },
  {
    // The loser opens the next round. Starting one seat on, the round goes to
    // someone else — the dice still add up, so only following a whole game shows it.
    name: 'the next round is opened by the seat after the loser, not the loser',
    file: 'game.js', find: 's.current = ldNextAliveAfter(s, starter || alive[0], true);',
    replace: 's.current = ldNextAliveAfter(s, starter || alive[0], false);'
  },
  {
    // Turns must skip cups that are out. Only a table of three or more ever has one
    // sitting between two players still in, deep into a game.
    name: 'the turn passes to a player who is already out',
    file: 'game.js', find: 'if (alive.indexOf(candidate) !== -1) return candidate;', replace: 'if (candidate) return candidate;'
  },
  /* Only a whole-state-space walk reliably catches these two: nothing on any phone or
   * screen looks wrong, and no played game trips a check — they are states, not
   * scenes, and the explorer checks every one. */
  {
    // A bid can be at most every die still in play. Capped at the dice the game
    // STARTED with, later rounds offer bids no table could ever make true — the
    // phones render them like any other, and every played game still adds up.
    name: 'bids are capped by the starting dice, not the dice still in play',
    file: 'game.js', find: 'function ldMaxBid(s) { return ldTotalDice(s); }',
    replace: 'function ldMaxBid(s) { return LD_START_DICE * s.order.length; }',
    checks: ['explore']
  },
  {
    // A new round must clear who made the last bid along with the bid itself. Nothing
    // draws a bidder without a bid, so the stale one rides along unseen into every
    // round that follows.
    name: "a new round keeps last round's bidder with no bid on the table",
    file: 'game.js', find: '  s.lastBidder = null;\n  s.reveal = null;', replace: '  s.reveal = null;',
    checks: ['explore']
  }
];
