/* Bugs SCRAMBLE's tests must catch (node harness/mutants.mjs scramble). */
export default [
  {
    name: 'a long word list scrolls instead of folding its oldest words away',
    file: 'game.js', find: "      fitChips(root.querySelector('#chips'));", replace: '', checks: ['phone']
  },
  {
    name: 'a word nobody else found is read out at face value, not double',
    file: 'game.js', find: 's.points[row.by[i]] += row.value;', replace: 's.points[row.by[i]] += row.pts;',
    checks: ['playtest']
  },
  {
    name: 'any phone can skip the readout mid-word and start the next round',
    file: 'game.js', find: 'when: function (ctx) { return ctx.state.revealed >= ctx.state.rows.length; },', replace: '',
    checks: ['playtest']
  },
  {
    name: 'a themed round keeps the first playable planted board, not the most themed one',
    file: 'game.js', find: '        consider(made.grid);', replace: '        if (consider(made.grid)) break;',
    checks: ['tests']
  },
  /* ---- caught by walking the core's states, not by any played game ---- */
  {
    // A phone's submission number is echoed back in the verdict. A hostile or old
    // phone that sends none puts `undefined` into the state, which the wire drops —
    // so the host and a rebuilt phone disagree about the state. Bots always send a
    // number; only the explorer's hidden move without one meets it, and its
    // plain-data check fails on the first one.
    name: 'a word sent without a submission number leaves undefined in the state',
    file: 'game.js', find: "n: (typeof msg.n === 'number' && isFinite(msg.n)) ? msg.n : null,", replace: 'n: msg.n,',
    checks: ['explore']
  },
  {
    // Reversing the list for the newest-first display IN PLACE flips the host's own
    // record every time a view is drawn. Every view is drawn from the same state in
    // a played game, so nothing looks wrong; the explorer's purity check sees the
    // state change under a view.
    name: "a player's private view reverses their banked words in place",
    file: 'game.js', find: 'return { words: (s.found[id] || []).slice(), ack: s.acks[id] || null };',
    replace: 'return { words: (s.found[id] || []).reverse(), ack: s.acks[id] || null };',
    checks: ['explore']
  },
  {
    // The last round is recorded by nextRound and again by finish. Without the
    // guard the results line reads the last round twice ("R1 · R2 · R3 · R3") and
    // the record no longer adds up to the score — a conservation law the explorer
    // checks at every ending it reaches, and rounds.test reads off whole games.
    name: 'the last round is recorded twice when the game ends',
    file: 'game.js', find: 'if (s.history[id].length <= s.round) s.history[id].push', replace: 's.history[id].push',
    checks: ['explore', 'tests']
  },
  {
    // The dice stream is carried in the state. Forgetting to store it back rolls
    // the same grid every round — only visible across a whole game.
    name: 'the dice stream is not carried forward between rounds',
    file: 'game.js', find: '    s.rng = b.rng;\n', replace: '\n',
    checks: ['tests']
  }
];
