/* Bugs FISHBOWL's tests must catch (node harness/mutants.mjs fishbowl). */
export default [
  {
    // The phrase is the game's one secret: it is the giver's private view. Putting it
    // in the public view broadcasts it to every phone (and, via the broadcast stream,
    // the shared screen).
    name: 'the current phrase is broadcast to the whole table',
    file: 'game.js',
    find: '      canSkip: s.bowl.length >= 2\n',
    replace: "      canSkip: s.bowl.length >= 2, phrase: s.phase === 'turn' ? s.phrases[s.bowl[0]] : null\n"
  },
  {
    // ...and only the giver's: without the check every phone is privately handed the card.
    name: 'the current phrase is sent to every phone, not just the giver',
    file: 'game.js',
    find: "if (s.phase !== 'turn' || !s.bowl.length || playerId !== fishbowlGiver(s)) return null;",
    replace: "if (s.phase !== 'turn' || !s.bowl.length) return null;"
  },
  {
    // Every phrase in the bowl was written by someone; if adds stop being
    // counted, the bowl and the per-player counts no longer reconcile.
    name: 'a dropped-in phrase is not counted for its author',
    file: 'game.js', find: 's.counts[ctx.from]++;', replace: '/* not counted */'
  },
  {
    // A point is a phrase leaving the bowl. Scoring without removing it lets
    // a team score more phrases than the bowl ever held.
    name: 'a guessed phrase stays in the bowl',
    file: 'game.js',
    find: 's.bowl.shift();\n        if (!s.bowl.length) fishbowlEndTurn(s);',
    replace: 'if (!s.bowl.length) fishbowlEndTurn(s);'
  },
  {
    // Shipped until 1.4.3: a page rebuilt from the history (app killed) never saw its own
    // "I'm done" tap, so it came back to the writing form — every button on it refused.
    name: 'a rebuilt phone forgets it said it was done writing',
    file: 'game.js',
    find: "if (v.dones && v.dones[MY] && !myEntryDone) { myEntryDone = true; lastPhase = null; }",
    replace: '',
    checks: ['tests']
  },
  {
    // ...and greyed out "I'm done writing" until its player dropped in yet another phrase.
    name: 'a rebuilt phone forgets the phrases it already dropped in',
    file: 'game.js',
    find: 'if (v.counts && (v.counts[MY] || 0) > myAdded) myAdded = v.counts[MY];',
    replace: '',
    checks: ['tests']
  },
  {
    // Shipped until 1.4.3: one long word on the giver's card ran off the right edge of
    // an iPhone SE and scrolled the page sideways (phone-states.mjs draws that card).
    name: "a long word runs off the giver's card",
    file: 'index.html',
    find: 'overflow-wrap:anywhere}',
    replace: '}',
    checks: ['phone']
  },
  {
    // A turn's 60s must survive every got and skip. Keyed on the second, the turn
    // timer re-arms with each tick and never fires: the clock sits at 0 forever and
    // only an empty bowl ends a turn (bots empty it fast, so a played game finishes).
    name: 'the turn timer re-arms every second and a turn never times out',
    file: 'game.js',
    find: 'return { turn: FISHBOWL_TURN_SECONDS * 1000, tick:',
    replace: 'return { turn: { key: s.secondsLeft, delayMs: FISHBOWL_TURN_SECONDS * 1000 }, tick:',
    checks: ['tests']
  },

  /* ---- Bugs a played game cannot see: the playtest (40 games, every mode) passes all
   * three. It reaches these states but can't tell them from correct ones — the public
   * view hides the bowl, and the phone greys the button out — so it takes a check on
   * the pure core's own state: the explorer's invariant catches each one at once (the
   * refill and the empty "done" are also pinned by rounds.test.mjs; the card is not). */
  {
    // The giver's card must be the one a point takes out. Show them another card and
    // the table guesses one phrase while the bowl loses a different one — on the
    // wire it looks exactly like a correct game (the card is private, the bowl hidden).
    name: "the giver's card is not the phrase a point takes out of the bowl",
    file: 'game.js',
    find: 'return { phrase: s.phrases[s.bowl[0]] };',
    replace: 'return { phrase: s.phrases[s.bowl[s.bowl.length - 1]] };',
    checks: ['explore']
  },
  {
    // Every round refills the bowl with EVERY phrase. Refilled from what's left (an
    // empty bowl), each later round is one free point on an empty card and over —
    // still a game that finishes, with scores the public view can't disprove.
    name: 'a new round refills the bowl from the leftovers, not every phrase',
    file: 'game.js',
    find: 's.bowl = r.shuffle(s.phrases.map(function (_, i) { return i; }));',
    replace: 's.bowl = r.shuffle(s.round ? s.bowl : s.phrases.map(function (_, i) { return i; }));',
    checks: ['explore']
  },
  {
    // "I'm done writing" needs at least one phrase. Without the guard, a table can
    // finish writing with nothing in the bowl; the phone greys the button out, so only
    // a walk that tries every legal move from every state finds it.
    name: 'a player can finish writing without writing anything',
    file: 'game.js',
    find: 'when: function (ctx) { return ctx.state.counts[ctx.from] > 0 && !ctx.state.done[ctx.from]; },',
    replace: 'when: function (ctx) { return !ctx.state.done[ctx.from]; },',
    checks: ['explore']
  }
];
