/* Bugs CAPTAIN SAYS's tests must catch (node harness/mutants.mjs captain). */
export default [
  {
    // Shipped until 1.1.1: a phone rebuilt mid-order (the app was killed) has lost its
    // own memory of tapping. 1.1.1 published WHETHER each sailor had tapped, which locked
    // it but showed "Locked in ✓" beside a live phone's "Locked in 🟡"; now the host
    // echoes the tap to the tapper (privateView). Without it the rebuilt phone offers the
    // colours again and every press is refused (rebuild.test.mjs).
    name: 'a phone rebuilt mid-order forgets it already tapped',
    file: 'game.js', find: 'if(t && t!==myTap){ myTap = t; if(view) render(); }', replace: ''
  },
  {
    // The same bug from the host's side: the echo is never sent at all.
    name: 'the host never tells a sailor which colour it has them down for',
    file: 'game.js', find: "if (s.phase !== 'prompt' || s.taps[playerId] == null) return null;", replace: 'return null;'
  },
  {
    // Shipped until 1.1.1: the bar counted down from when the order ARRIVED, so a phone
    // rebuilt from the history restarted it at the full window (rebuild.test.mjs).
    name: 'the order countdown runs from when the message arrived',
    edits: [
      { file: 'game.js', find: 'beeps = [1000, 640, 300];', replace: 'beeps = [1000, 640, 300]; var arrivedEnds = Date.now() + view.prompt.win;' },
      { file: 'game.js', find: 'const remain = clock.left(view.prompt.promptEnds)*1000;', replace: 'const remain = Math.max(0, arrivedEnds - Date.now());' }
    ]
  },
  {
    // Shipped in 1.1.1: FR.clock extrapolates from the last state a phone saw, and the
    // host said nothing between an order and its reveal unless someone tapped. A phone
    // rebuilt mid-order was last handed the order's first state, and its bar showed the
    // whole window with a fraction of it left (rebuild.test.mjs).
    name: 'the host stops streaming its clock while an order is up',
    file: 'game.js', find: "clockStreamMs: function (s) { return s.phase === 'prompt' ? 250 : 0; },", replace: 'clockStreamMs: function (s) { return 0; },'
  },
  {
    name: 'a second tap overwrites the first',
    file: 'game.js', find: 's.taps[ctx.from] == null   // first tap only', replace: 'true'
  },
  {
    // A sailor who is out has nothing to tap; their tap must not count in the round.
    name: 'a sailor who is already out can still tap',
    file: 'game.js', find: 'return FR.pure.seats.isActive(s.seats, ctx.from) && ', replace: 'return '
  },
  {
    // "Everyone would be out" voids the round — measured against who is still IN, not
    // the whole table. Against the table, the last few all failing together wipes them.
    name: 'the void-round rule counts the whole table instead of who is still in',
    file: 'game.js', find: 'if (outs.length && outs.length < s.crew.length) {', replace: 'if (outs.length && outs.length < s.order.length) {'
  },
  {
    // A trap order is obeyed by tapping NOTHING. Letting a tap of another colour pass
    // makes the trap toothless.
    name: 'on a trap order, tapping a different colour is safe',
    file: 'game.js', find: 'var ok = p.real ? (t === p.color) : (t == null);', replace: 'var ok = p.real ? (t === p.color) : (t !== p.color);'
  },
  {
    // The rng is carried in the state. Forgetting to store it back calls the same order
    // every round of the voyage (orders.test.mjs).
    name: 'the random stream is not carried forward between orders',
    file: 'game.js', find: '  s.rng = rng.state();\n', replace: '\n'
  },

  {
    // Without the floor the window keeps shrinking: 1140ms at round 13, nothing at 20 —
    // an order no thumb can answer.
    name: 'the order window has no floor',
    file: 'game.js', find: 'return Math.max(1300, 3200 - round * 160);', replace: 'return 3200 - round * 160;'
  },
  {
    // The round timer recomputing its own delay instead of reading the order's window
    // agrees with the bar for twelve rounds, then forgets the floor: the order is judged
    // with time still on every phone's bar (the explorer's "judged before it ran out").
    name: 'the round timer forgets the floor the bar shows',
    file: 'game.js', find: "return { round: { key: s.round, delayMs: s.prompt.win } };", replace: "return { round: { key: s.round, delayMs: Math.max(0, 3200 - s.round * 160) } };"
  },

  /* ---- only a walk of the whole state space reaches these ----
   * The playtest's bots tap the moment a tap is legal, so in a played game every sailor
   * still in taps every order: nobody ever freezes on a real order, and nobody ever
   * holds back on a trap. Both bugs below live exactly there, and both survive a
   * 200-game playtest. The explorer tries "no tap" for every sailor in every round. */
  {
    // A sailor who freezes on a real order disobeyed; letting them through makes
    // "do nothing" the safe play on every order.
    name: 'freezing on a real order is safe',
    file: 'game.js', find: 'var ok = p.real ? (t === p.color) : (t == null);', replace: 'var ok = p.real ? (t === p.color || t == null) : (t == null);',
    checks: ['explore']
  },
  {
    // "Everyone would be out" means everyone in the CREW — not everyone who tapped. Counted
    // against the taps, a real order one sailor botches while another freezes is voided,
    // and a trap one bites while the rest hold back puts nobody out.
    name: 'the void-round rule counts who tapped instead of who is in',
    file: 'game.js', find: 'if (outs.length && outs.length < s.crew.length) {', replace: 'if (outs.length && outs.length < Object.keys(s.taps).length) {',
    checks: ['explore']
  }
];
