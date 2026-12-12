/*
 * The harness's own claims, each broken once on the smallest game there is. If one of
 * these survives, a check that CLAUDE.md promises is not actually being made.
 * (node harness/mutants.mjs blitz)
 */
export default [
  {
    // Was "endGame fires twice (two winners)". mountGame ends a game once, so the bug
    // class now lives in the rules: with no guard the race never stops, a second
    // player can reach the goal and take the win, and an ended game still offers taps.
    name: 'the race does not stop at the winner (two winners)',
    file: 'game.js', find: 'when: function (ctx) { return !ctx.state.winner; },', replace: 'when: function (ctx) { return true; },'
  },
  {
    name: 'the game rolls Math.random() instead of a seeded stream (not replayable)',
    file: 'game.js', find: 's.scores[ctx.from] = (s.scores[ctx.from] || 0) + 1;',
    replace: 's.scores[ctx.from] = (s.scores[ctx.from] || 0) + (Math.random() < 0.5 ? 1 : 2);'
  },
  {
    name: 'a timer is left ticking under the results screen',
    file: 'game.js', find: 'onState: function (pub) { scores = pub.scores; winner = pub.winner; render(); }',
    replace: 'onState: function (pub) { scores = pub.scores; winner = pub.winner; render(); },\n    onEnd: function () { setInterval(function () {}, 1000); }'
  },
  {
    // A guard that looks at a late tap, refuses it — and counts it anyway.
    name: 'a refused intent changes the state',
    file: 'game.js', find: 'when: function (ctx) { return !ctx.state.winner; },',
    replace: 'when: function (ctx) { if (ctx.state.winner) { ctx.state.scores[ctx.from]++; return false; } return true; },'
  },
  {
    name: 'the only control is dead (the rules allow a tap the screen never offers)',
    file: 'game.js', find: "doc.getElementById('tap').disabled = !!winner;", replace: "doc.getElementById('tap').disabled = true;"
  },
  {
    name: 'a phone throws when it is told who won',
    file: 'game.js', find: 'onState: function (pub) { scores = pub.scores;',
    replace: "onState: function (pub) { if (pub.winner) throw new Error('boom'); scores = pub.scores;"
  },
  {
    name: 'game time comes from the wall clock, so a paused table keeps moving',
    file: 'game.js', find: 'return { scores: s.scores, winner: s.winner };',
    replace: 'return { scores: s.scores, winner: s.winner, clock: Math.floor(Date.now() / 1000) };'
  },
  {
    name: 'an unseated id can tap its way onto the scoreboard',
    file: 'game.js', find: 'players: function (s) { return s.order; },', replace: ''
  },

  /* Only a walk of every state finds these reliably: each needs one exact scoreboard
   * that a random race almost never passes through. */
  {
    // A half-written mercy rule: once one player is a tap from the goal while every
    // other player is still on 0, every tap is refused — nobody has won, no timer is
    // armed, the table is stuck forever. The bots spread their taps, so a 9–0 runaway
    // never turns up in a played game (300 playtest games pass); the walk finds it
    // at two players in eleven steps.
    name: 'a 9–0 runaway freezes the race (every tap refused, nobody wins)',
    file: 'game.js', find: 'when: function (ctx) { return !ctx.state.winner; },',
    replace: 'when: function (ctx) { var s = ctx.state, o = s.order; return !s.winner && !o.some(function (id) { return s.scores[id] === BLITZ_GOAL - 1 && o.every(function (j) { return j === id || s.scores[j] === 0; }); }); },'
  },
  {
    // A shutout: the winner reaches the goal while everyone else is still on 0 (a
    // 1-in-1024 race at two players, far rarer at more; 300 playtest games pass).
    // The win isn't declared and the race runs on past the goal.
    name: 'a shutout win is not declared',
    file: 'game.js', find: 'if (s.scores[ctx.from] >= BLITZ_GOAL) s.winner = ctx.from;',
    replace: 'if (s.scores[ctx.from] >= BLITZ_GOAL && s.order.some(function (id) { return id !== ctx.from && s.scores[id] > 0; })) s.winner = ctx.from;'
  }
];
