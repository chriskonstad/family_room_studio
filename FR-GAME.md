# `FR` — how a Family Room game is written

`FR` is already there. The shell and both harnesses inject `tools/sdk/fr-game.js` before your
game runs, so you never import or bundle it. It has no dependencies and never touches the DOM.

A game is **a pure core plus a thin shell**, and there is exactly one way to write it:

- **`FR.defineGame(spec)`: the rules.** These are plain functions of plain JSON state: `init`, the
  intents and their guards, the timers that should be running, what everyone sees, what
  one phone sees, and when it's over. They never touch `Table`, the DOM, the clock or
  `Math.random`.
- **`FR.mountGame(core, Table, ui)`: everything impure.** It routes intents, arms the timers the
  core declares, sends private views before the public one, and ends the game exactly once.
  Your `ui` only draws.

Because the rules are a function from (state, event) to state, `harness/explore.mjs` can
walk **every** state a table can reach and check every one. `tla/FRRunner.tla` model-checks
the shell's half. `validate.mjs --strict` refuses a game built any other way.

> `fr-feel.js` is how a game *feels*: animations, haptics, sound.
> `fr-game.js` is how a game is *shaped*: rules, turns, decks, scoring.

---

## Cheat sheet

```js
// The rules — top level of game.js, outside createGame.
var CORE = FR.defineGame({
  init(players, seed, meta) { return { phase: 'play', rng: seed, seats: …, … }; },
  phase(s), seats(s), frozen(s), players(s),      // what the guards read
  intents: { name: { turn, host, phase, when(ctx), options(ctx), hidden, step(ctx) } },
  timers(s) { return { name: ms | { key, delayMs } }; },  onTimer(ctx),
  publicView(s, meta), privateView(s, playerId, meta),
  terminal(s, meta) { return null | { winnerId, standings }; },
  useClock: true, clockStreamMs(s), onScreensChange(s, count, meta)
});

// The shell — inside createGame.
FR.mountGame(CORE, Table, { onWaiting(), onState(pub, priv, ctx), onPrivate(priv, ctx), onEnd(result) });

// Building blocks a core uses (every call returns a NEW value):
var r = FR.rng(s.rng); r(); r.int(6); r.range(1,6); r.pick(list); r.shuffle(list); s.rng = r.state();
FR.pure.deck.init(cards, r)  .draw(d, r) → {card, deck}  .drawMany(d, n, r) → {cards, deck}
             .peek(d, r)  .discard(d, card)  .reshuffle(d, r)  .add(d, more, r)
             .left(d)  .discarded(d)  .exhausted(d)  .drawn(d)
FR.pure.seats.init(ids)  .startRound(st, rotateDealer)  .next(st)  .moveTo(st, id)
             .setStatus(st, id, 'busted')  .eliminate(st, id)
             .current(st)  .active(st)  .remaining(st)  .out(st)  .dealer(st)
             .survivor(st)  .settled(st)  .status(st, id)  .isActive(st, id)
FR.standings.byScore({p0:12, p1:30}, {lowestWins, detail})   // → {winnerId, standings}
FR.standings.byElimination(seatsState)                       // survivor first, then last out
FR.pure.clone(v)  FR.pure.equal(a, b)
```

---

## The core

```js
var CORE = FR.defineGame({
  init: function (players, seed, meta) {
    var ids = players.map(function (p) { return p.id; });
    return { phase: 'play', rng: seed >>> 0, seats: FR.pure.seats.startRound(FR.pure.seats.init(ids)), … };
  },
  phase:  function (s) { return s.phase; },
  seats:  function (s) { return s.seats; },          // turn: true and the seated check read these
  frozen: function (s) { return s.phase === 'reveal'; },
  intents: {
    flip: { turn: true, phase: 'play', step: function (ctx) { … } },
    next: { host: true, phase: 'roundEnd', step: function (ctx) { … } }
  },
  timers:  function (s) { return s.phase === 'reveal' ? { next: 1700 } : {}; },
  onTimer: function (ctx) { /* ctx.state, ctx.name, ctx.now */ },
  publicView:  function (s, meta) { return { … }; },             // broadcast to everyone
  privateView: function (s, playerId, meta) { return null; },    // that phone only
  terminal: function (s) { return s.phase === 'over' ? FR.standings.byScore(s.score) : null; }
});
```

Define the core at the **top level of game.js**, outside `createGame`. That is how
`explore.mjs` and your own `*.test.mjs` load it without a phone. The core may call `FR`
(it is pure) but never `Table`, `document`, `Date.now()` or `Math.random()`.

`meta` is `{ hostId, teams, screens, now }`. `seats(s)` (or, for a game with no turn
order, `players(s)`) names who is seated. **Declare one**: with neither, the seated check
has nothing to check and any id can send intents.

### Intents: the guards

An intent is refused unless it passes every check, **in this order**:

1. **known**: declared in `intents`
2. **not frozen**: `frozen(s)` is false
3. **seated**: `from` is at this table
4. **host**: if `host: true`, only the host
5. **phase**: if `phase` is set (a string or a list)
6. **turn**: if `turn: true`, it is `from`'s turn in `seats(s)`
7. **when**: your own guard, `when(ctx)`

`ctx` is `{ state, from, msg, hostId, teams, screens, now }`. A refused intent returns the very same state,
and `mountGame` counts it (the playtest's `--hostile` mode relies on that).

| Field | Use it for |
|---|---|
| `options(ctx)` | the argument sets this intent accepts right now: `[{ card: 7 }, { card: 9 }]`. **Declare it for every intent that carries arguments.** `legalMoves` is built from it, and that is how the harness plays and explores the game with no screen. |
| `when(ctx)` | any guard the fields above can't express. It is checked against each concrete option, so `ctx.msg` is always there. **Validate argument values here, not in `step`**: a `step` that silently ignores a bad value is an accepted intent that does nothing, and that's a dead button no check can see. |
| `hidden: true` | free text nothing can enumerate. Pair it with a `bot.mjs` for the playtest and `hiddenMoves` in `explore.mjs`. FISHBOWL's phrases work this way. |
| `step(ctx)` | the change. Mutate `ctx.state` (a private copy), or return a new state, or return `{ state, effects }`. |

Because `legalMoves` and `stepIntent` run the very same guards, the phone can never be
offered a move the host then refuses. The explorer checks that in every state.

### Timers are declared, not scheduled

`timers(s)` returns what *should* be running in state `s`: `{ name: ms }` or
`{ name: { key, delayMs } }`. The shell arms what's new and cancels what's gone. It
**re-arms only when the key changes**: a fuse keyed on the bomb survives every pass, and a
tick keyed on the elapsed count re-arms each tick. When one fires, `onTimer(ctx)` runs with
`ctx.name`. Nothing can be left armed after the end, because the shell cancels everything
once `terminal` returns a result.

**A hold is `frozen(s)` plus a timer.** Enter a `reveal` phase, declare `{ next: 1700 }`,
and move on in `onTimer`. No tap lands during the pause. This is the guarantee that makes
STREAK's Flip 3 bug (a stray tap between forced flips dealt 2 cards or 4, never 3)
unwritable.

### What makes a core walkable

| Rule | Why |
|---|---|
| **Randomness lives in the state.** `var r = FR.rng(s.rng); …; s.rng = r.state();` | A state must be *everything*. An rng outside it makes the same state behave two ways. Forgetting to store `s.rng` back replays the same draw forever (a mutant in almost every game). |
| **Decks and seats are `FR.pure.deck` / `FR.pure.seats`.** Each call returns a new value. | Mutable helpers hide state outside the plain data. |
| **Keep the state small and finite.** Derive what you can in `publicView` (Pass the Bomb stores `elapsed`, not a growing log; STREAK keeps card codes, not card objects). | Every distinct state is one the explorer visits. An ever-growing history makes every state distinct, and the walk never completes. |
| **Private things go in `privateView`.** Echo a player's own taps there (CAPTAIN's locked colour) so a rebuilt phone shows them. | The shell sends privates before the public state, only to that phone (proved in `tla/FRRunner.tla`). |
| **Seat order, not arrival order.** Where simultaneous inputs are stored, store them in seat order (CAPTAIN's taps). | The same taps should make the same state however they arrived. |

### Two kinds of not-playing

| | Call | Cleared by | Use for |
|---|---|---|---|
| **Temporary** | `FR.pure.seats.setStatus(st, id, 'busted')` | `startRound` | busted, frozen, banked, ready |
| **Permanent** | `FR.pure.seats.eliminate(st, id)` | never | knocked out of the game |

`current(st)` is `null` when nobody is active, and that's how a round ends. `eliminate`
is for your game's own rules and never for connections. A phone that drops pauses the table
and is caught up when it returns, so no player ever vanishes from a game.

### Decks

`FR.pure.deck.draw(d, r)` reshuffles the discards in when the draw pile runs out. It
returns `card: undefined` only when both are empty. That's the end of the deck, and a
legitimate way to end a round. Put `left(d)` in the public view, because players want it.

### Countdowns: game time, anchored to the host

Anything a player counts down (an order expiring, a pick window, a turn timer) must be
measured against the HOST's clock, never against when a message arrived. The
arrival-anchored version (`deadline = Date.now() + limit`) restarts at the full limit on
a phone rebuilt from history. MELTDOWN shipped that bug, and LOOKAWAY and FISHBOWL had
their own versions.

Set `useClock: true` and put `now: meta.now` in `publicView`. Store deadlines as
`meta.now + ms`. While a countdown runs, return a re-broadcast interval from
`clockStreamMs(s)` (CAPTAIN and LOOKAWAY use 250, MELTDOWN 500). A rebuilt phone counts on
from the last `now` in its history, which can be seconds old, and the stream bounds that.
On the phone, `ctx.clock.left(deadline)` gives the seconds left, the same on every phone,
and it holds still through a pause. `ctx.isTickOnly` is true when only `now` changed: skip
the redraw, so the buttons don't swap out from under a thumb.

Name clock fields `now`, `deadline` or `*Ends`. The harness's pause and reconnect
comparisons treat those as clock readings.

### Effects: what a step wants felt

A step (or `onTimer`) returns effects alongside its state:

```js
step: function (ctx) {
  …
  return { state: ctx.state, effects: [
    { to: 'all', feel: 'pass' },                 // every phone
    { to: holder, feel: 'arrive' },              // just the new holder
    { to: [a, b], sound: 'ding' },               // some players
    { to: 'screen', boom: true }                 // the TV's screen.js reads msg.fx
  ] };
}
```

`to` is required. `mountGame` sends each effect with the message that step already
produces: effects for everyone ride the public broadcast, and an effect for one player
rides that player's private message. So an effect arrives with the state it belongs to,
once. A phone rebuilt from the history replays it muted, so nothing rings twice. Each
phone plays `feel`, `sound` and `haptic` itself, with `mine: true` when the effect was
addressed to that phone. Give the `ui` an `onEffect(effect, ctx)` to decide yourself
(animate a particular element, say). `{ saveState: … }` stays on the host. The explorer
checks every effect is plain data addressed to someone at the table, and
`tla/FRRunner.tla` with the real code's traces checks delivery and replay muting.

---

## The shell

```js
function createGame(Table, root) {
  FR.mountGame(CORE, Table, {
    onWaiting: function () { render(null); },              // a phone before any state
    onState:   function (pub, priv, ctx) { if (!ctx.isTickOnly) render(pub, priv, ctx.clock); },
    onPrivate: function (priv, ctx) { mine = priv; }       // optional: else onState redraws
  });
}
```

Controls send intents with `Table.send({ t: 'flip' })`, nothing else. The host's own phone
runs the same `ui`, and its private view never crosses the wire.

`mountGame` also checkpoints the host's game to the app after every step, so it survives
iOS killing the page or the whole app. Nothing to write: just keep every fact of the game
in the core's state, because a variable beside it does not come back.

---

## `explore.mjs`: what every reachable state must satisfy

```js
// playtest/samples/<key>/explore.mjs (all optional except as noted)
export default {
  players: [2, 3, 4], seeds: 3, maxStates: 40000,   // the exhaustive walk's bound per table
  walks: 20, walkSteps: 5000,                        // random whole games per table, step cap
  invariant(s, { core, players, meta }) { return null; /* or 'what went wrong' */ },
  hiddenMoves(s, playerId) { return []; }            // REQUIRED if any intent is hidden
};
```

`node harness/explore.mjs <key>` (part of `node check.mjs`) does two things per table:

1. **An exhaustive walk.** It takes every move of every player and every timer, breadth
   first, up to `maxStates` states.
2. **Random whole games.** It plays `walks` seeded random games all the way to an ending,
   because a bounded walk never sees the last round, the deck running dry, or the
   standings. A random game that runs `walkSteps` steps without ending fails.

Both go through the same checks, at every state:

- nothing throws
- no step mutates its input
- the same step twice gives the same result
- state, views and effects survive a JSON round trip
- every move `legalMoves` offers is accepted
- the core declares a roster, and nobody outside it can move anything (bare intents, or real moves with arguments)
- a game that isn't over always has a move or an armed timer
- the final standings rank every seat exactly once (a `{ teamId }` row ranks that team's members)
- an ended game offers no moves
- your `invariant` holds
- every effect is plain data addressed to someone at the table (`to`)
- **clock-blind** (`useClock` cores only): nothing changes when every clock reading moves
  later. Keep absolute times only in fields named `now`, `deadline` or `*Ends`. That is
  also what lets a timed game's walk finish instead of every tick being a new state.
- **TV** (cores with `onScreensChange`): a TV coming and going is explored like a move.

Time is exactly what `mountGame` gives the core. A core without `useClock` never sees the
clock move (`meta.now` is 0). A clock core sees game time in 250ms ticks.

When a table's walk is **complete**, it also proves that the game **can always finish**:
from every reachable state, *some* sequence of moves and timers ends it, for the deals
(seeds) walked. That isn't "every run ends", because players who pass a bomb back and
forth forever are allowed to. The ✓ line says which tables and deals that covers, how many
endings were seen, and how many random games ended. A violation prints the exact events
from the start.

Put conservation laws, bounds and cross-field consistency in `invariant`. Put properties of
a *whole game* (every round is a fresh shuffle, totals add up across rounds) in a
`*.test.mjs` that drives the core directly: `loadCore` from `harness/explore.mjs` (see
`passbomb/fuse.test.mjs`, `holdem/tournament.test.mjs`). "No dead buttons" here can only
catch a step that throws, because `legalMoves` uses the very guards `stepIntent` does. The
real dead-button check is the playtest's `--ui` mode, which presses the phone's actual
controls.

---

## A complete game

Press your luck: flip cards into your line; a duplicate busts you for the round; bank to
keep your line's total; first to 200 wins.

```js
var LUCK = FR.defineGame({
  init: function (players, seed) {
    var r = FR.rng(seed), cards = [];
    for (var n = 1; n <= 12; n++) for (var i = 0; i < n; i++) cards.push(n);
    var ids = players.map(function (p) { return p.id; });
    var score = {}; ids.forEach(function (id) { score[id] = 0; });
    return { phase: 'play', deck: FR.pure.deck.init(cards, r), rng: r.state(),
             seats: FR.pure.seats.startRound(FR.pure.seats.init(ids)), line: {}, score: score };
  },
  phase: function (s) { return s.phase; },
  seats: function (s) { return s.seats; },
  frozen: function (s) { return s.phase === 'roundEnd'; },
  intents: {
    flip: { turn: true, phase: 'play', step: function (ctx) {
      var s = ctx.state, r = FR.rng(s.rng), id = FR.pure.seats.current(s.seats);
      var d = FR.pure.deck.draw(s.deck, r); s.deck = d.deck; s.rng = r.state();
      var line = s.line[id] || (s.line[id] = []);
      line.push(d.card);
      if (line.indexOf(d.card) !== line.length - 1) { clearLine(s, id); s.seats = FR.pure.seats.setStatus(s.seats, id, 'busted'); }
      passTurn(s);
    } },
    bank: { turn: true, phase: 'play', step: function (ctx) {
      var s = ctx.state, id = FR.pure.seats.current(s.seats);
      s.score[id] += (s.line[id] || []).reduce(function (a, b) { return a + b; }, 0);
      clearLine(s, id); s.seats = FR.pure.seats.setStatus(s.seats, id, 'stayed');
      passTurn(s);
    } }
  },
  timers: function (s) { return s.phase === 'roundEnd' ? { next: 1700 } : {}; },  // let them see it
  onTimer: function (ctx) {
    var s = ctx.state;
    s.phase = Object.keys(s.score).some(function (id) { return s.score[id] >= 200; }) ? 'over' : 'play';
    if (s.phase === 'play') {
      Object.keys(s.line).forEach(function (id) { clearLine(s, id); });
      s.seats = FR.pure.seats.startRound(s.seats, true);
    }
  },
  publicView: function (s) {
    return { phase: s.phase, line: s.line, score: s.score, deckLeft: FR.pure.deck.left(s.deck),
             turn: FR.pure.seats.current(s.seats) };
  },
  terminal: function (s) { return s.phase === 'over' ? FR.standings.byScore(s.score) : null; }
});

// Played cards go back on the discard pile, which the deck reshuffles in when it runs
// dry. Forget this and the deck runs out a few rounds in and `draw` hands back
// `undefined` — the exact bug a 300-game random run of this example caught.
function clearLine(s, id) {
  (s.line[id] || []).forEach(function (c) { s.deck = FR.pure.deck.discard(s.deck, c); });
  s.line[id] = [];
}

function passTurn(s) {
  s.seats = FR.pure.seats.next(s.seats);
  if (!FR.pure.seats.current(s.seats)) s.phase = 'roundEnd';     // nobody left active
}

function createGame(Table, root) {
  FR.mountGame(LUCK, Table, { onWaiting: function () { draw(root, null); },
                              onState: function (v) { draw(root, v); } });
}
```

---

## Testing your game

The gate is one command. Run it before every commit; CI runs exactly it:

```sh
node check.mjs            # everything: conformance, TLA+, validation, exploration,
                          # playtests, screens, phone layouts, bundle tests
node check.mjs --quick    # while iterating: skips phone layouts
```

Setup once: `npm ci && npx playwright-core install webkit`.

What each layer is for:

| Check | Catches |
|---|---|
| `harness/explore.mjs` | rules bugs in *any* reachable state, including ones no bot ever plays into (a sailor who never taps, a 9–0 runaway); random whole games to the end |
| `*.test.mjs` on the core | whole-game properties: shuffles carried, totals summed, rounds rotate |
| `harness/playtest.mjs` | the phone and shell together: dead buttons, reconnects, pauses, hostile input, leaks |
| `harness/phone.mjs` / `screen.mjs` | layout: nothing scrolls, clips or overlaps; the TV never draws anything private |
| `harness/mutants.mjs` (opt-in) | that all of the above still catches the bugs it claims to |
