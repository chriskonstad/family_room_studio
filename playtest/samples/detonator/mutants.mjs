/* Bugs THE DETONATOR's tests must catch (node harness/mutants.mjs detonator). */
const REARM = 's.seats = FR.pure.seats.next(s.seats);\n      return newBank(s, false);';

export default [
  {
    // The whole game is that nobody knows which plunger is live. Publishing it
    // before the press hands the answer to every phone in the room.
    name: 'the live plunger is broadcast before anyone presses it',
    file: 'game.js', find: 'live: s.reveal ? s.live : -1', replace: 'live: s.live'
  },
  {
    name: 'a plunger explodes but the live one is never revealed',
    file: 'game.js', find: 's.plungers[i] = 2; s.reveal = true;', replace: 's.plungers[i] = 2;'
  },
  {
    // No elimination: the bank rearms forever and the game can never settle.
    name: 'hitting the detonator eliminates nobody',
    file: 'game.js', find: 's.seats = FR.pure.seats.eliminate(s.seats, ctx.from);', replace: '/* nobody is eliminated */'
  },
  {
    // The rng is carried in the state. Forgetting to store it back arms every
    // detonator with the bomb under the same plunger — learnable by the second bank.
    name: 'the random stream is not carried forward between banks',
    file: 'game.js', find: '  s.rng = rng.state();\n', replace: '\n'
  },
  {
    // An off-by-one in the draw: the fifth plunger is always safe. No single state
    // shows it; only the spread over whole games does (banks.test.mjs).
    name: 'the fifth plunger is never the live one',
    file: 'game.js', find: 's.live = rng.int(5);', replace: 's.live = rng.int(4);'
  },
  {
    // After a blast the fresh bank belongs to the next player round the table.
    // Restarting the round hands it back to the first seat every time.
    name: 'the fresh bank goes back to the first seat, not the next one',
    file: 'game.js', find: REARM, replace: 's.seats = FR.pure.seats.startRound(s.seats);\n      return newBank(s, false);'
  },
  {
    // Rotation that advances one seat blindly (FR.seats once did) lands on a player
    // who is already out whenever the seat after the blast is empty: nobody has the
    // turn and the table hangs. Only some elimination orders reach it; the explorer
    // walks every one.
    name: 'the next bank advances one seat blindly, even onto a player who is out',
    file: 'game.js', find: REARM,
    replace: 's.seats = Object.assign({}, s.seats, { idx: (s.seats.idx + 1) % s.order.length });\n      return newBank(s, false);'
  },
  {
    // "Is it the live one?" checked only while other plungers are still open: when
    // the live plunger is the last one left it comes up safe and the bank is spent
    // with nobody out. Needs the bomb under the very last plunger pressed; the
    // explorer reaches every such bank.
    name: 'the live plunger never goes off when it is the last one left',
    file: 'game.js', find: 'if (i === s.live) {',
    replace: 'if (i === s.live && s.plungers.filter(function (v) { return v === 0; }).length > 1) {'
  }
];
