/* Bugs TAPAS's tests must catch (node harness/mutants.mjs tapas). */
export default [
  {
    name: 'the hand goes back to big cards that need scrolling',
    file: 'index.html', find: '.card{width:62px; height:92px;', replace: '.card{width:88px; height:120px;', checks: ['phone']
  },
  {
    name: 'five plates go back to two lines each',
    file: 'game.js', find: 'const dense = v.order.length >= 4;', replace: 'const dense = false;', checks: ['phone']
  },
  {
    // Shipped until 1.3.2: every state broadcast cleared the chosen card, so another
    // player's pick landing while you decided greyed "Take it" out under your thumb.
    // Host and guests now share one shell path, so this one mutant breaks both phones
    // draft.test.mjs drives.
    name: "somebody else's pick un-chooses the card you are holding",
    file: 'game.js',
    find: 'onState: pub => { view = pub; render(); }',
    replace: 'onState: pub => { view = pub; sel = null; render(); }',
    checks: ['tests']
  },
  {
    name: 'aioli stops tripling the next tortilla',
    file: 'game.js', find: 'if (v) { s += aiolis > 0 ? v*3 : v; if (aiolis > 0) aiolis--; }', replace: 'if (v) { s += v; }',
    checks: ['playtest']
  },
  {
    name: 'the churro majority goes to the fewest instead of the most',
    file: 'game.js', find: 'var winners = s.order.filter(function (id) { return s.churros[id] === most; });', replace: 'var winners = s.order.filter(function (id) { return s.churros[id] === least; });',
    checks: ['playtest']
  },
  {
    // The rng is carried in the state. Forgetting to store it back after a shuffle
    // makes the next fresh deck the same shuffle as the first: round 3 at two players
    // (round 2 at four or five) deals exactly the hands round 1 did.
    name: 'the random stream is not carried forward between decks',
    file: 'game.js', find: '  s.rng = r.state();\n', replace: '\n',
    checks: ['tests']
  },
  // ---- caught by walking every combination of picks (harness/explore.mjs) ----
  {
    // The plate gets the dish you chose, but the hand loses its FIRST card. A phone
    // only ever sees its own hand and everybody's plate count, which both still add
    // up — only counting every dish on the table (the core's whole state) shows one
    // was duplicated and another vanished.
    name: 'taking a dish removes a different card from your hand',
    file: 'game.js', find: 's.hands[id].splice(s.hands[id].indexOf(card), 1);', replace: 's.hands[id].splice(0, 1);',
    checks: ['explore']
  },
  {
    // A porting bug: the reveal counter kept in a variable outside the state. One game
    // on one host counts the same, so no played game notices; the same step taken
    // twice from the same state does not give the same state.
    name: 'the reveal counter lives outside the state',
    edits: [
      { file: 'game.js', find: 'var TAPAS_ROUNDS = 3;', replace: 'var TAPAS_ROUNDS = 3; var TAPAS_SEQ = 0;' },
      { file: 'game.js', find: 's.revealSeq += 1;', replace: 's.revealSeq = ++TAPAS_SEQ;' }
    ],
    checks: ['explore']
  },
  {
    // Rotating the hands in place instead of into a fresh map: each seat is handed
    // the hand its neighbour was ALREADY handed, so one hand is copied round the whole
    // table. Every phone still holds the right number of cards and every plate grows
    // in step — only counting every dish in the core's state shows the copies.
    name: 'hands rotate in place, so one hand is copied round the table',
    file: 'game.js', find: 'var rotated = {};', replace: 'var rotated = s.hands;',
    checks: ['explore']
  }
];
