/* Bugs STREAK's tests must catch (node harness/mutants.mjs streak). */
export default [
  {
    "name": "eight players on a small phone get the roomy layout (rows below the fold)",
    "file": "game.js",
    "find": "const density = crowd ? ' dense xdense crowd' : v.players.length >= 7 ? ' dense xdense' : v.players.length >= 5 ? ' dense' : '';",
    "replace": "const density = '';",
    "checks": ["phone"]
  },
  {
    "name": "a duplicate number never busts",
    "file": "game.js",
    "find": "if (line.nums.indexOf(card.v) !== -1) {",
    "replace": "if (false) {"
  },
  {
    "name": "the x2 modifier is ignored when a line is scored",
    "file": "game.js",
    "find": "if (l.mods.some(function (m) { return m.mod === 'x2'; })) sc *= 2;",
    "replace": ""
  },
  {
    "name": "Flip Three deals two cards",
    "file": "game.js",
    "find": "s.work.unshift(target, target, target);",
    "replace": "s.work.unshift(target, target);"
  },
  {
    "name": "input is not frozen while forced flips land (the Flip 3 bug)",
    "file": "game.js",
    "find": "frozen: function (s) { return !s.pending && (s.work.length > 0 || s.ending); },",
    "replace": "frozen: function (s) { return !!s.ending; },"
  },
  {
    "name": "a sixteen-player table keeps the eight-player rows and the board scrolls",
    "file": "game.js",
    "find": "const crowd = v.players.length > 8;",
    "replace": "const crowd = false;",
    "checks": ["phone"]
  },

  /* Found only by walking every state: rare corners a played game seldom reaches. */
  {
    // The freeze that holds the Flip 3 sequence must let the target choice through: a
    // Freeze or Second Chance drawn MID-sequence parks it waiting on that choice.
    // Freezing it too leaves the table with no move and no timer — a deadlock that
    // needs an action card inside a Flip 3 to show up.
    "name": "a target choice drawn during a Flip 3 is frozen out (deadlock)",
    "file": "game.js",
    "find": "frozen: function (s) { return !s.pending && (s.work.length > 0 || s.ending); },",
    "replace": "frozen: function (s) { return s.work.length > 0 || s.ending; },",
    "checks": ["explore"]
  },
  {
    // The duplicate a Second Chance absorbs goes to the discards. Dropping it on the
    // floor changes nothing anyone sees — until the deck runs short a card. Only
    // counting every card in every state notices.
    "name": "the duplicate a Second Chance absorbs vanishes from the game",
    "file": "game.js",
    "find": "if (line.hasSave) { line.hasSave = false; streakDiscard(s, code);",
    "replace": "if (line.hasSave) { line.hasSave = false;",
    "checks": ["explore"]
  },
  {
    // Freeze and Flip 3 land only on players still in the round. Offering the whole
    // table lets a Freeze land on a busted player — wiping the bust into a frozen
    // line that scores.
    "name": "an action card can target a player who has busted or banked",
    "file": "game.js",
    "find": "var ids = streakActive(s);",
    "replace": "var ids = s.order.slice();",
    "checks": ["explore"]
  },
  {
    // Seven different numbers ends the round on the spot.
    "name": "a full streak does not end the round",
    "file": "game.js",
    "find": "s.banner = '🔥 ' + s.names[pid] + ' hit a FULL STREAK! +15'; s.roundOver = true;",
    "replace": "s.banner = '🔥 ' + s.names[pid] + ' hit a FULL STREAK! +15';",
    "checks": ["explore"]
  },
  {
    // The shuffle is carried in the state. Forgetting to store it back deals every
    // round the same deck — a table would learn the order by round three.
    "name": "the random stream is not carried forward: every round deals the same deck",
    "file": "game.js",
    "find": "  s.deck = FR.pure.deck.init(streakBuildDeck(), r);\n  s.rng = r.state();\n",
    "replace": "  s.deck = FR.pure.deck.init(streakBuildDeck(), r);\n"
  }
];
