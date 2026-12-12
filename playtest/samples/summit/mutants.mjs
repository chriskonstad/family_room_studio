/* Bugs SUMMIT's tests must catch (node harness/mutants.mjs summit). */
export default [
  {
    name: 'a hand heavy in one route runs off the bottom of a small phone',
    file: 'game.js', find: "    fanHand(root.querySelector('.hand'));", replace: '', checks: ['phone']
  },
  {
    // Scoring moves no card, so no conservation law sees it: the explorer re-scores
    // every round's routes, the playtest every broadcast, rounds.test.mjs whole games.
    name: 'wagers stop multiplying a route',
    file: 'game.js', find: 'var s = (sum - 20) * (1 + wagers);', replace: 'var s = (sum - 20) + wagers;'
  },
  {
    name: 'a card lower than the top of its route can still be played on it',
    file: 'game.js', find: 'return card.v > maxNum;', replace: 'return card.v >= 2;'
  },
  {
    // The rng is carried in the state. Forgetting to store it back after a deal makes
    // every round deal the same hands — a whole-game property (rounds.test.mjs).
    name: 'the shuffle is not carried forward between rounds',
    file: 'game.js', find: '  s.rng = rng.state();\n', replace: '\n'
  },
  {
    name: 'the same player opens every round',
    file: 'game.js', find: 's.turn = s.order[(s.round - 1) % 2];', replace: 's.turn = s.order[0];'
  },
  {
    name: 'a round ends with a card still in the deck',
    file: 'game.js', find: 'if (FR.pure.deck.left(s.deck) === 0) return summitEndRound(s);',
    replace: 'if (FR.pure.deck.left(s.deck) <= 1) return summitEndRound(s);'
  },
  {
    // Playing a card takes a DIFFERENT card of that colour out of the hand: the route
    // gets the card asked for while every public count still adds up to 60 — the
    // played card is now in two places and another is gone. The explorer's
    // by-identity count sees it at once; the playtest only once a doubled wager is
    // played a fourth time.
    name: 'playing a card removes a different card of its colour from the hand',
    file: 'game.js',
    find: 'var played = hand.splice(summitHandIndex(hand, card), 1)[0];',
    replace: 'hand.splice(hand.map(function (x) { return x.c; }).lastIndexOf(card.c), 1); var played = { c: card.c, v: card.v };'
  },
  {
    // Each phone's private view must be its own hand. Swapped, every phone holds the
    // other player's cards.
    name: "each player is privately sent the other player's hand",
    file: 'game.js', find: 'return s.hands[playerId] ? { hand: s.hands[playerId] } : null;',
    replace: 'return s.hands[playerId] ? { hand: s.hands[s.order[0] === playerId ? s.order[1] : s.order[0]] } : null;'
  },
  /* ---- caught only by looking at the WHOLE state, in every state near the deal ---- */
  {
    // "You can't take back the card you just discarded" is a one-turn rule. Left
    // standing, the block shadows a later draw step of the same player — but every
    // pile the phone offers is still one the host accepts, so no playtest or screen
    // check can see it (40 games: missed). The explorer finds the flag alive in a
    // state where no draw step is running.
    name: 'the discard block outlives the turn it belongs to',
    file: 'game.js', find: '              s.lastDiscard = null;\n', replace: '\n',
    checks: ['explore']
  },
  {
    // The private view ships every hand, not just yours. Nothing on the guest's phone
    // draws the extra field, and the host's own hand never crosses the wire, so the
    // playtest's string leak watch has nothing to match (40 games: missed). The
    // explorer holds every private view, in every state, to "no card but your own".
    name: 'the private view carries every hand, not just your own',
    file: 'game.js', find: 'return s.hands[playerId] ? { hand: s.hands[playerId] } : null;',
    replace: 'return s.hands[playerId] ? { hand: s.hands[playerId], hands: s.hands } : null;',
    checks: ['explore']
  }
];
