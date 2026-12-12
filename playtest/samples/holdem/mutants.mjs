/*
 * Bugs HOLD'EM's tests must catch. `node harness/mutants.mjs holdem` breaks a copy of
 * the bundle each of these ways and requires the suite to fail; one that survives is a
 * bug that would ship. Several of these DID ship, or nearly did — see each note.
 *
 * The rules are a pure core (HOLDEM_CORE in game.js), so most of these are walked by
 * harness/explore.mjs as well as played by the fuzzer. The last few are pinned to the
 * check that ONLY a whole-state-space walk (or a whole tournament) gives: bugs in lines
 * of betting a bot rarely plays, or in what happens from one hand to the next.
 */
export default [
  {
    "name": "heads-up blinds are not reversed (the button should post the small blind)",
    "file": "game.js",
    "find": "if (live.length === 2) {",
    "replace": "if (false) {"
  },
  {
    "name": "a host who folded is not offered the Deal button",
    "file": "game.js",
    "find": "} else if (v.phase === 'handEnd') {",
    "replace": "} else if (v.phase === 'handEnd' && !folded) {"
  },
  {
    "name": "the evaluator is handed only the flop, so the wrong hand can win",
    "file": "game.js",
    "find": "scores[id] = R.evaluate(s.hole[id].concat(s.board));",
    "replace": "scores[id] = R.evaluate(s.hole[id].concat(s.board.slice(0, 3)));"
  },
  {
    "name": "every hole card goes out in the public broadcast",
    "file": "game.js",
    "find": "banner: s.banner, reveal: s.reveal,",
    "replace": "banner: s.banner, reveal: s.reveal, holes: s.hole,"
  },
  {
    // Was "the host's phone shows the next player's hole cards": the host no longer
    // holds anybody's cards in its page — every phone, the host's too, is handed its
    // own by privateView — so the bug class now lives in who privateView hands what.
    "name": "a phone is sent the next player's hole cards instead of its own",
    "file": "game.js",
    "find": "var cards = s.hole[playerId];",
    "replace": "var cards = s.hole[s.order[(s.order.indexOf(playerId) + 1) % s.order.length]];"
  },
  {
    "name": "the TV draws the hole cards it is handed",
    "file": "screen.js",
    "find": "if (msg && msg.t === 'state') view = msg.s;",
    "replace": "if (msg && msg.t === 'state') view = msg.s;\n    if (msg && msg.t === 'private' && msg.p && view) view = Object.assign({}, view, { banner: msg.p.cards.map(function (c) { return c.r + '/' + c.s; }).join(' ') });",
    "checks": [
      "screen"
    ]
  },
  {
    "name": "a won pot is paid out but never leaves the middle",
    "file": "game.js",
    "find": "    s.lastPot = potTotal(s);\n    s.order.forEach(function (id) { s.committed[id] = 0; s.bet[id] = 0; });",
    "replace": "    s.lastPot = potTotal(s);"
  },
  {
    "name": "the raise buttons send a size the host will not take",
    "file": "game.js",
    "find": "if (a === 'raise') send({ t: 'raise', to: Number(b.dataset.to) });",
    "replace": "if (a === 'raise') send({ t: 'raise', to: Number(b.dataset.to) * 100 });"
  },
  {
    // Shipped until 1.1.2: the seats' dealer is an INDEX stepped by one a hand, so after
    // a bust the same live player dealt twice and the two after them paid the blinds
    // twice running.
    "name": "after a bust the button stays put for a hand (the seats' index rotation)",
    "file": "game.js",
    "find": "    s.seats = P.startRound(s.seats, false);\n    if (s.hand > 1) s.button = stepFrom(s, s.button, notOut(s));",
    "replace": "    s.seats = P.startRound(s.seats, s.hand > 1);\n    s.button = P.dealer(s.seats);",
    "checks": [
      "tests"
    ]
  },
  {
    "name": "after a bust the button stays put — caught by the fuzzer alone",
    "file": "game.js",
    "find": "    s.seats = P.startRound(s.seats, false);\n    if (s.hand > 1) s.button = stepFrom(s, s.button, notOut(s));",
    "replace": "    s.seats = P.startRound(s.seats, s.hand > 1);\n    s.button = P.dealer(s.seats);",
    "checks": [
      "playtest"
    ]
  },
  {
    // Shipped until 1.1.2: the sort read `committed`, already zeroed by settle(), so two
    // players busting in one hand were ranked by seat instead of by stack.
    "name": "two players busting in one hand are ranked by seat, not by the stack they started with",
    "file": "game.js",
    "find": "busted.sort(function (a, b) { return (s.handStart[a] || 0) - (s.handStart[b] || 0); });",
    "replace": "busted.sort(function (a, b) { return (s.committed[a] || 0) - (s.committed[b] || 0); });",
    "checks": [
      "tests"
    ]
  },
  {
    "name": "a TV switched on or off mid-hand is never told to the phones (or to the TV)",
    "file": "game.js",
    "find": "      s.screens = typeof count === 'number' ? count : 0;\n",
    "replace": "\n",
    "checks": [
      "tests"
    ]
  },
  {
    "name": "with no TV, the phone still shows only your hand (the table is nowhere)",
    "file": "game.js",
    "find": "    if (!tv) h += seatsHTML(v);",
    "replace": "",
    "checks": [
      "tests"
    ]
  },

  /* ---- bugs only a whole-state-space walk or a whole tournament reliably catches ---- */

  {
    // The shuffle is a stream carried in the state. Forget to store it back and every
    // hand resumes the same stream: the same deal, hand after hand. No single state is
    // wrong — only a whole game shows it.
    "name": "the shuffle is not carried from hand to hand (every hand deals the same cards)",
    "file": "game.js",
    "find": "    s.rng = rng.state();\n",
    "replace": "\n",
    "checks": [
      "tests"
    ]
  },
  {
    // A raise on the flop makes the minimum raise bigger; it must drop back to the big
    // blind when the street ends. Carried over, the next street's smallest raise is the
    // last street's — chips still add up, every button still works, so the fuzzer and
    // the phone see nothing. The explorer checks every street opening of every line.
    "name": "the minimum raise carries over from one street to the next",
    "file": "game.js",
    "find": "    s.betToMatch = 0;\n    s.minRaise = s.bb;\n",
    "replace": "    s.betToMatch = 0;\n",
    "checks": [
      "explore"
    ]
  },
  {
    // An all-in player counted as folded when the pots are built: they can't win the
    // main pot they paid into. The invariants.mjs payout check re-derives winners from
    // the pots the GAME built, so it agrees with this bug; the explorer checks the pots
    // themselves against who is still in, in every all-in line of every hand it walks.
    "name": "an all-in player is left out of the pots, as if they had folded",
    "file": "game.js",
    "find": "folded: st(s, id) !== 'active' && st(s, id) !== 'allin' };",
    "replace": "folded: st(s, id) !== 'active' };",
    "checks": [
      "explore"
    ]
  },
  {
    // A run-out that shows down a street early: the turn is the last card, and the
    // pot goes to whoever leads on six cards. Only all-in hands run out, and the
    // fuzzer's payout check skips a board that isn't five cards — the explorer
    // reaches every all-in line and insists on five.
    "name": "an all-in run-out shows down before the river",
    "file": "game.js",
    "find": "    if (s.street !== 'river') {\n      dealStreet(s, HOLDEM_STREETS[HOLDEM_STREETS.indexOf(s.street) + 1]);\n      return s;\n    }",
    "replace": "    if (s.street !== 'river' && s.street !== 'turn') {\n      dealStreet(s, HOLDEM_STREETS[HOLDEM_STREETS.indexOf(s.street) + 1]);\n      return s;\n    }",
    "checks": [
      "explore"
    ]
  }
];
