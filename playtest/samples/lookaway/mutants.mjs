/* Bugs LOOK AWAY's tests must catch (node harness/mutants.mjs lookaway). */
export default [
  {
    // Being caught is the only way a life is ever lost; without the deduction
    // nobody is ever eliminated and the rounds never end.
    name: 'a caught player keeps their life',
    file: 'game.js', find: 's.lives[id]--; caught.push(id);', replace: 'caught.push(id);'
  },
  {
    // The looker rotates through the roster; the skip over players who are
    // out is what keeps a dead player from being handed the stare.
    name: 'a player with no lives left can be made the looker',
    file: 'game.js',
    find: 'while (s.lives[s.order[s.lookerIdx]] <= 0);',
    replace: 'while (false);',
    games: 48
  },
  {
    // Shipped in 1.1.1: the countdown moved onto FR.clock but its deadline was never
    // put in the published state, so every phone's pick bar sat empty all round.
    name: 'the pick deadline is never published (the bar sits empty)',
    file: 'game.js', find: 'now: meta.now, pickEnds: s.pickEnds,', replace: 'now: meta.now,'
  },
  {
    // Shipped in 1.1.1: a phone rebuilt mid-round has lost its own memory of picking, so
    // it offered the arrows again and every press was refused. The host now echoes each
    // pick to the picker (privateView; rebuild.test.mjs).
    name: 'a phone rebuilt after picking offers the arrows again',
    file: 'game.js', find: '(priv && priv.round===v.round && priv.dir) || ', replace: ''
  },
  {
    // Shipped in 1.1.1: FR.clock extrapolates from the last state a phone saw, and the
    // host said nothing mid-window unless someone picked. A phone rebuilt mid-round was
    // last handed the round's first state, and its bar read full (rebuild.test.mjs).
    name: 'the host stops streaming its clock while the pick window is open',
    file: 'game.js', find: "return s.phase === 'pick' ? 250 : 0;", replace: 'return 0;'
  },
  {
    name: "everyone's pick is broadcast before the reveal",
    file: 'game.js', find: "picks: (s.phase === 'reveal' || s.phase === 'over') ? s.picks : null", replace: 'picks: s.picks'
  },
  {
    // The deadline is game time: the window opens `win` ms from NOW. Without the offset
    // only round 1's bar is right; every later round's has already run out.
    name: 'the pick deadline is not offset by the game clock',
    file: 'game.js', find: 's.pickEnds = now + s.win;', replace: 's.pickEnds = s.win;'
  },
  {
    // The random stream lives in the state. Not storing it back makes the same "random"
    // picks for stragglers every round (rounds.test.mjs).
    name: 'the random stream is not carried forward between rounds',
    file: 'game.js', find: '  s.rng = r.state();\n', replace: '\n'
  },

  /* The fuzzer misses these (checked: playtest alone passes them): bots pick promptly, so the pick
   * window rarely runs out with anyone still to choose, and these bugs live only there.
   * The walk of every state reaches that window in the first round; rounds.test.mjs
   * catches them too, over whole idle games. */
  {
    // A player who lets the window run out must be picked for; left blank, a looker who
    // never chose catches nobody and a straggler can never be caught.
    name: 'nobody picks for a player who let the window run out',
    file: 'game.js',
    find: 'withLives(s).forEach(function (id) { if (s.picks[id] == null) s.picks[id] = r.pick(LOOKAWAY_DIRS); });',
    replace: '',
    checks: ['explore']
  },
  {
    // The straggler pick must come from the seeded stream in the state. Math.random
    // makes the same state resolve two ways; a replay of the table diverges.
    name: 'stragglers are picked for with Math.random, not the seeded stream',
    file: 'game.js',
    find: 's.picks[id] = r.pick(LOOKAWAY_DIRS);',
    replace: 's.picks[id] = LOOKAWAY_DIRS[Math.floor(Math.random() * 5)];',
    checks: ['explore']
  }
];
