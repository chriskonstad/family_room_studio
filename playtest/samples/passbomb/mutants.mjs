/* Bugs PASS THE BOMB's tests must catch (node harness/mutants.mjs passbomb). */
export default [
  {
    // The explosion is the only way anyone leaves; without it the bomb relights
    // forever among the same players and the game can never settle. The explorer
    // proves it: no state can reach an ending.
    name: 'the player holding the bomb when it blows is not eliminated',
    file: 'game.js', find: 's.seats = FR.pure.seats.eliminate(s.seats, dead);', replace: '/* nobody is eliminated */'
  },
  {
    // The next holder must come from the players still in. Picking from the
    // whole roster hands the bomb to someone who is already out.
    name: 'a fresh bomb can be handed to a player who is already out',
    file: 'game.js', find: 's.holder = rng.pick(FR.pure.seats.remaining(s.seats));', replace: 's.holder = rng.pick(s.order);'
  },
  {
    // Without the guard a bystander's tap steals the bomb out of the holder's hands.
    name: 'anyone can throw the bomb, not just whoever holds it',
    file: 'game.js', find: 'return ctx.from === ctx.state.holder && ', replace: 'return '
  },
  {
    // The fuse is keyed on the bomb, so passing it doesn't restart it. Keyed on the
    // holder, every throw re-arms the fuse and a quick table never blows up.
    name: 'every throw restarts the fuse',
    file: 'game.js', find: 'boom: { key: s.bomb, delayMs: s.fuse }', replace: 'boom: { key: s.holder, delayMs: s.fuse }'
  },
  {
    // The rng is carried in the state. Forgetting to store it back draws the same
    // holder and fuse for every bomb.
    name: 'the random stream is not carried forward between bombs',
    file: 'game.js', find: '  s.rng = rng.state();\n', replace: '\n'
  }
];
