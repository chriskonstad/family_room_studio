# Writing a Game for Family Room

This is the complete guide to authoring a game bundle that runs on the Family Room shell
(iOS app) and in the [Playtest Studio](playtest/). If you're an LLM generating a game,
**read this whole file first** — the rules in [§10](#10-rules--limits-read-before-you-write)
are load-bearing: code that ignores them compiles and looks right but behaves wrong.

Companion doc: [playtest/README.md](playtest/README.md) — how to test what you write. (The
shell's internal design lives in the Family Room app repo as `Engine-Shell-SDK-Spec.md`;
you don't need it to write a game — everything you need is here.)

---

## 1. What a game is

A game is a **bundle of plain HTML + JS + assets** — no native code, no frameworks
required, no build step. The **same bundle runs on every player's device.** The shell
parameterizes each copy with a **role** (`host` or `client`) and the **roster**, and
injects one global, **`Table`**, that the game is written against.

**The host is authoritative.** Exactly one device is the host; it owns all game state, the
deck/RNG/shuffle, and validates every input. Clients are thin: they render the state the
host sends and send back intents ("flip", "tap", "choose target"). You write both sides in
one file and branch on `Table.isHost`.

```
        intents (send)                         state (broadcast/sendTo)
 client ───────────────▶  HOST (authoritative)  ───────────────▶ all clients
                          owns state + RNG,        renders received state
                          validates everything
```

The host is also a player: its own `Table.send(...)` loops straight back to its local
`onMessage`, so you never special-case "the host's own move."

---

## 2. Bundle format & the archive

A bundle is a **zip** that expands to a folder:

```
mygame/
  manifest.json     # required — identity + metadata
  index.html        # required — the entry point loaded into the webview
  game.js           # your game (any name; referenced from index.html)
  screen.js         # optional — the shared-screen view, for a "screen" game (see §4)
  assets/…          # optional — images, sounds, css, fonts
```

Archive rules:

- **Zip layout:** the files may sit at the **zip root** *or* under a **single top-level
  folder** (e.g. `mygame/manifest.json`). Both are accepted; the loader finds `manifest.json`
  and treats its directory as the bundle root.
- **Compression:** `stored` (none) or `deflate`. No password, no zip64.
- **Housekeeping:** dotfiles and `__MACOSX/` entries are ignored.
- **Keep it small.** Bundles transfer phone-to-phone over the air when friends join; a few
  MB is fine, tens of MB is rude.

Easiest way to produce a valid archive: open the folder in the Playtest Studio and click
**Export .zip** — it writes exactly the `id@version` zip the app imports.

### `manifest.json`

```json
{
  "id": "com.you.mygame",     // stable unique id — reverse-DNS or a UUID. NEVER reused for a different game.
  "version": "1.0.0",         // semver; bump every release
  "name": "My Game",          // shown in the game list
  "entry": "index.html",      // the file loaded into the webview (defaults to index.html)
  "iconEmoji": "🎲",          // shown next to the name
  "minPlayers": 2,            // roster lower bound (the shell won't start below this)
  "maxPlayers": 8,            // roster upper bound
  "teams": "required",        // OPTIONAL — declare a team game (see "Teams" below)
  "screen": "optional",       // OPTIONAL — "none" | "optional" | "required": a shared TV/iPad view (screen.js; see "Shared screens")
  "author": "You",
  "description": "One or two sentences on how it plays."  // shown on press-and-hold
}
```

`description` is worth writing: players press and hold a game in the library to get a card
explaining what it is before they commit to hosting it. Say how it *plays* ("push your luck
flipping cards…"), not what genre it is.

`id` + `version` uniquely identify a bundle. **Every device in a session must run the exact
same `id@version`, byte-for-byte** — that's what makes the authoritative-host model safe. If
you change anything, bump `version`. Keep `id` stable across versions of the *same* game.

---

## 3. Quick start — a complete minimal game

This is a full, working two-file game. Copy it, rename, and grow it.

**`manifest.json`**
```json
{ "id": "com.you.tapduel", "version": "1.0.0", "name": "Tap Duel", "entry": "index.html",
  "iconEmoji": "⚡️", "minPlayers": 2, "maxPlayers": 8, "author": "You" }
```

**`index.html`** — minimal shell. `Table` is already injected before this runs; do **not**
include your own copy of it.
```html
<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<style>
  html,body{height:100%;margin:0;font-family:-apple-system,system-ui,sans-serif}
  body{display:flex;flex-direction:column;padding:env(safe-area-inset-top) 16px env(safe-area-inset-bottom)}
  #scores{flex:1}
  .row{display:flex;justify-content:space-between;padding:10px;font-size:18px}
  .row.me{font-weight:700}
  button{padding:20px;font-size:22px;border:0;border-radius:16px;background:#e8b34a}
</style>
</head>
<body>
  <h2>Tap Duel ⚡️ — first to 10</h2>
  <div id="scores"></div>
  <button id="tap">TAP</button>
  <script src="game.js"></script>
</body>
</html>
```

**`game.js`** — the whole game, in two halves. The **core** is the rules as plain
functions of plain data: no `Table`, no DOM. **`FR.mountGame`** runs it — on the host it
routes taps through the rules and sends the state to everyone; on every phone it hands
your `render` what to draw. There is no connection code at all: the shell keeps every
phone caught up. (`FR` is injected alongside `Table`, like it.)
```js
const GOAL = 10;

// The rules. Top level, outside any Table code, so the harness can walk every state.
const TAP_DUEL = FR.defineGame({
  init: players => ({ order: players.map(p => p.id), scores: Object.fromEntries(players.map(p => [p.id, 0])) }),
  players: s => s.order,                                   // who may send intents
  intents: {
    tap: {
      when: ctx => ctx.state.order.every(id => ctx.state.scores[id] < GOAL),   // not after the end
      step: ctx => { ctx.state.scores[ctx.from] += 1; }
    }
  },
  publicView: s => ({ scores: s.scores }),
  terminal: s => s.order.some(id => s.scores[id] >= GOAL) ? FR.standings.byScore(s.scores) : null
});

// The phone. Draws whatever state it is handed; sends taps.
const root = document.getElementById('scores');
function render(view) {
  const scores = view ? view.scores : {};
  root.innerHTML = Table.players.map(p =>
    `<div class="row ${p.id === Table.me.id ? 'me' : ''}">${p.emoji} ${p.name}` +
    `<span>${scores[p.id] || 0}</span></div>`).join('');
}
FR.mountGame(TAP_DUEL, Table, { onWaiting: () => render(null), onState: view => render(view) });
document.getElementById('tap').onclick = () => Table.send({ t: 'tap' });
```

That's a complete multiplayer game: authoritative host, live state sync, a native results
screen, and Play-Again (free — see [§6](#6-ending-a-game)). `mountGame` calls
`Table.endGame` once, the moment `terminal` returns a result, and refuses every tap after
it. The rest of this guide's `Table` reference is what `mountGame` does for you — read it to
understand the platform, but a game itself only ever writes a core and a render.

---

## 4. The `Table` SDK — full reference

`Table` is a global, injected **before your scripts run**. It is the **only** interface to
the platform — there is no filesystem, no sockets, no device APIs; everything you need is
here. (The load-bearing rules live in [§10](#10-rules--limits-read-before-you-write).)

### Identity & roster
```js
Table.me         // { id, name, emoji, isHost, teamId? } — this device's player
Table.isHost     // boolean convenience
Table.players    // [{ id, name, emoji, teamId? }, …] — the finalized roster, in SEAT ORDER
Table.teams      // null, or [{ id, name, color, playerIds }, …] for team games (see "Teams")
```
- **Seat order is turn order.** `Table.players[0]` is the first seat (and is the host). The
  host arranges seats in the lobby before starting; respect that order for turns.
- Player **ids are opaque strings** (e.g. `"p0"`, `"p1"`). Never hard-code them — read
  `Table.me.id` and iterate `Table.players`.

### Teams (shell-managed)
Declare `"teams": "required"` in the manifest and the **shell owns team setup** — don't
build your own team picker:
- The **host's lobby** shows a team-count stepper (2–4) and a colored chip per player;
  tapping a chip moves that player to the next team. Joiners are auto-assigned to the
  smallest team. The game can't start until every player has a team and ≥2 teams are
  non-empty. (The Playtest Studio mirrors this in its roster editor.)
- Your game receives the result: `Table.teams` is an array of
  `{ id, name, color, playerIds }` (e.g. `{id:'t0', name:'Red Team', color:'#e0564b',
  playerIds:['p0','p2']}`), each roster entry carries `teamId`, and `Table.me.teamId` is
  this device's team.
- Treat teams as **final at `onStart`**, like seats. Filter out empty teams defensively
  (`Table.teams.filter(t => t.playerIds.length)`).
- To rank **teams** on the results screen, use `teamId` in `endGame` standings (below).
- Games without `"teams"` in the manifest get `Table.teams === null` and no team UI.

### Lifecycle (shell → your game)
```js
Table.onStart((players) => { … })       // session begins (or restarts). Roster is final. Init here.
Table.onMessage((fromId, payload) => {}) // a message arrived
Table.onPause(() => { … })               // optional: play frozen (someone dropped)
Table.onResume(() => { … })              // optional: play resumed
Table.isPaused                           // optional: current freeze state
```
- **`onStart` fires once when the game begins and again on every restart** (Play Again
  reloads the bundle). Treat it as "initialize a brand-new game." Do all setup here.
- Register your handlers synchronously at top level so they exist when `onStart` fires.

### Disconnects, pause and reconnect — the shell's job, never the game's

The shell gives your game a connection like TCP gives a program a pipe: **every
message, in order, exactly once**, whatever the network does. If anyone's phone
backgrounds, sleeps, or drops off the network, the shell **pauses the whole table** —
every device shows "Paused — <player> stepped away / is reconnecting", input is blocked,
every game clock freezes — and when they come back their phone is **caught up**: just
the messages it missed if its page survived, or a fresh page rebuilt from the **whole
history** of the game if iOS killed the app. A tap sent into a dying connection is
resent and applied once. There is no "leaving" mid-game; if someone isn't coming back,
the host ends the game for everyone.

So your game has **nothing to handle**: no `onPlayerLeave`, no `onPlayerJoin`, no
resync handshake. They are still in the SDK for old bundles and never fire during a
game; the validator flags them (and fails a built-in game that uses them). Code that
reacts to connectivity is code that can only be wrong — nearly every real bug the
harness ever found lived there.

**Your clocks freeze automatically.** `setTimeout` / `setInterval` are shimmed in the
injected SDK, so a lit fuse or round timer stops while paused and resumes with the exact
time remaining — no game code required. A core never schedules anything: it DECLARES the
timers that should be running (`timers(state)`), and `mountGame` arms them on the shimmed
clock and cancels them all when the game ends.

Two rules this imposes:

> Never derive game timing from raw `Date.now()` deltas. Drive time with
> declared timers (which freeze) rather than by comparing wall-clock stamps
> (which don't) — otherwise a paused game "catches up" all at once on resume.
> And never anchor a countdown to when a message ARRIVED (`deadline =
> Date.now() + limit`): a phone rebuilt from the game's history receives old
> messages late and restarts at the full limit. Express deadlines in the
> host's time (`FR.clock().deadlineIn(s)`) and count down with `clock.left()`.
> While a countdown runs, have the host re-send its state on a timer (CAPTAIN
> SAYS and LOOK AWAY every 250ms, MELTDOWN every 500ms): a phone counts on from
> the last `now` it saw, and for a rebuilt phone that is the last state in its
> history, which can be seconds old. Skip the phone's redraw when only `now`
> changed. Every phone then shows the same seconds, dropped or not (details in
> [FR-GAME.md](FR-GAME.md)). The validator fails a built-in game that uses
> `Date.now()` in code.

**The one thing a rebuilt page can lose** is state that never crossed the wire — what
the phone worked out for itself (a selected card, a local track timer). If the player
must still see it after a rebuild, the host should send it (CAPTAIN SAYS echoes each
tap privately to the sailor who made it, so a rebuilt phone comes back locked in on
that colour; TEMPO streams its track position with its score).

### Messaging (your game → shell → wire)
```js
Table.send(payload)             // client → host. (On the host, loops back to its own onMessage.)
Table.broadcast(payload)        // host → all clients. Host-only (no-op on clients).
Table.sendTo(playerId, payload) // host → one client (e.g. a private hand). Host-only.
```
- `payload` is **any JSON-serializable object** — plain data only (no functions, DOM nodes,
  class instances). It is JSON-serialized across the boundary (`JSON.stringify` on device),
  so `undefined` fields vanish, `NaN` becomes `null`, and a `Date`, `Map` or `Set` does not
  survive the trip.
- Delivery is **reliable and ordered** — across disconnects too (see above): messages
  arrive once, in the order sent. But it is **asynchronous** — never assume a `send` has
  been handled by the next line. A client's messages from the host arrive after its own
  `onStart`, never before.
- **Clients only `send`; the host `broadcast`/`sendTo`.** Clients never mutate authoritative
  state directly — they send an intent and wait for the host's next state broadcast.

### Ending the game
```js
Table.endGame({ winnerId, title, standings: [{ playerId | teamId, score, detail }] })
```
Host-only. Standings rank players — or whole teams via `teamId`. See [§6](#6-ending-a-game).

### Persistence (per device, per game)
```js
Table.saveState(obj)   // keep a small JSON value on THIS device, for this game
Table.loadState()      // the value last saved on this device (synchronous), or null
```
Stored per device and keyed by the game's `id`, so it survives a relaunch and never leaks
into another game. It is for small things a phone should remember — settings, the phrases
used last time — not a way to restore a game in progress: each device has its own copy,
and nothing is shared over the wire. `loadState()` never awaits; the shell hands the
stored value to the page as it loads.

### Shared screens (an Apple TV, an iPad)
Declare `"screen": "optional"` or `"required"` in the manifest and ship a `screen.js` that
defines `createScreen(Table, screen)`. A screen is a DISPLAY, not a player: it is handed
the host's public `broadcast`s (never a private `sendTo`) and draws them through
`screen.onDraw((ctx, env) => …)` with the canvas-2d vocabulary in `FRScreen` (tvOS has no
DOM — see `sdk/fr-screen.js`). `"required"`: the shell won't start without one attached.
```js
Table.screens               // HOST ONLY: how many screens are attached (a number); null on
                            // every client. Treat null as "no screen".
Table.onScreensChange(n => …) // HOST ONLY: one came or went (a TV switched on mid-game) — republish
```
Only the host knows whether a screen is there, so an `"optional"` game reads
`Table.screens` on the host and publishes it in its state; the phones lay themselves out
from that (HOLD'EM: with a TV the phone is your hand; without one every phone is the
whole table).

---

## 5. The authoritative-host pattern (how to structure a game)

Every game has the same shape, and `FR` builds it for you:

1. **The core (`FR.defineGame`)** — the rules as data: `init(players, seed)` builds the
   starting state; each intent declares who may send it and when (`turn`, `host`, `phase`,
   `when`, `options`) and a `step` that changes the state; `publicView` is what everyone
   sees, `privateView` what one phone sees; `terminal` says when it's over.
2. **The mount (`FR.mountGame`)** — on the host, every intent is checked against those
   guards and refused (changing nothing) unless it passes; accepted ones step the state,
   and the new views go out — private ones first, then the public one. On every phone,
   your `onState` gets the views to draw.
3. **The phone** — sends intents (`Table.send({ t: 'flip' })`) and renders what it is
   handed. Clients are pure render functions of the host's state.

There is no step for players leaving or reconnecting: the shell owns both (§4).

**Randomness / secrets:** randomness comes from `FR.rng(seed)` carried in the state
(`s.rng = r.state()`) — never `Math.random()`, anywhere. Clients render host state, so
they never diverge. Private info goes in `privateView`, so a hidden hand never rides on
the public broadcast.

---

## 6. Ending a game

Don't build your own game-over screen. Call `Table.endGame(...)` on the host and the shell
renders a **consistent native results screen on every device** and owns restart:

```js
Table.endGame({
  winnerId: "p2",              // optional — player to highlight. Defaults to standings[0].
  title: "Ben wins!",          // optional — headline override. Defaults to "<winner> wins!".
  standings: [                 // ranked best-first; the shell renders this list in order
    { playerId: "p2", score: 203, detail: "🔥 Full streak" },
    { playerId: "p0", score: 197 },
    { playerId: "p1", score: 0, detail: "busted out" }
  ]
})
```
- `score` may be a **number or a string** (`42`, `"DNF"`); both optional.
- `detail` is optional secondary text under the name.
- **Team games:** put `teamId` in a standing instead of `playerId` to rank whole teams —
  the shell renders the team's color, name, and member emojis, and `winnerId` may be a
  team id:
  ```js
  Table.endGame({ winnerId: 't0',
    standings: [ { teamId:'t0', score: 24 }, { teamId:'t1', score: 12 } ] })
  ```
- The shell shows the winner (trophy + headline), the ranked standings, and a **"Play
  Again"** button to the host (clients see "waiting"). **Play Again reloads the bundle on
  every device → `onStart` fires fresh.** You need no rematch/restart code of your own —
  just make `onStart` set up a new game.
- After the end, `mountGame` refuses every further intent and leaves no timer armed.

---

## 7. Assets (images, sound, fonts, CSS)

Put asset files in the bundle (an `assets/` folder is conventional) and reference them
**relatively from HTML or CSS**:

```html
<img src="assets/card-back.png">
<audio id="ding" src="assets/ding.mp3" preload="auto"></audio>
<link rel="stylesheet" href="assets/theme.css">
```
```css
.board { background: url(assets/felt.png); }
@font-face { font-family: Game; src: url(assets/game.woff2); }
```

Supported types include png/jpg/gif/svg/webp, mp3/wav/ogg/m4a, css, woff/woff2/ttf/otf,
mp4. The loader rewrites `src`/`href` on `<script>`, `<link>`, `<img>`, `<audio>`,
`<video>`, `<source>`, inline `<style>` `url(...)`, and `url(...)` inside linked CSS.

**Portability rule — reference assets declaratively, don't `fetch()` them at runtime.** In
the Playtest Studio, bundle files are served as blob URLs, so a runtime
`fetch('assets/data.json')` from `game.js` won't resolve (it works in the native shell but
not the studio). For data you'd otherwise fetch:
- inline it in `game.js`, or
- embed it in `index.html` as `<script type="application/json" id="data">…</script>` and
  read it with `JSON.parse(document.getElementById('data').textContent)`.

**No remote resources.** Games run fully offline over peer-to-peer. Do not load anything
from the internet (CDNs, web fonts, analytics, remote images) — there is no connectivity and
requests are blocked. Everything the game needs ships in the bundle.

---

## 8. UI & rendering conventions

- The game fills a **phone-sized webview** (iPhone 16 Pro / 17 Pro ≈ **402×874 logical
  points**; see the studio for other sizes). Design **mobile-first, portrait**, touch-sized
  targets.
- Always include the viewport meta and respect the notch/home indicator:
  ```html
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
  ```
  Pad with `env(safe-area-inset-*)`.
- **Lay out for a variable player count** (`minPlayers`…`maxPlayers`) — the roster size is
  set in the lobby. Don't assume exactly two players.
- Each device renders **its own** view. Use `Table.me.id` to mark "you" and to show only the
  local player's controls (e.g. Flip/Bank buttons appear only on the current player's phone).
- Do your own `Table`-free thing for visuals — animations, sound, haptics via vibration are
  all fine; they're just web APIs inside the webview.

---

## 9. Game feel: making state legible

§5 gets you a *correct* game. This chapter is what makes it a *readable* one. Copy
**STREAK** (turn-based, board of players) or **FISHBOWL** (timed, teams, private info) —
not the §3 minimal example, which is a protocol demo with no game feel at all.

The whole chapter is one rule: **a player who looks up mid-game must be able to tell, in
one glance, what just happened, whose move it is, and what they can do.**

### Say what happened, in the state

Put a `banner` string in your authoritative state and set it **on the same line you
mutate**. Every branch gets one — including the boring ones.

```js
if (line.nums.includes(card.v)) {
  G.status[pid]='busted'; G.banner = '💥 '+G.names[pid]+' drew a second '+card.v+' — BUST!';
}
…
G.banner = 'No valid target — '+label(card.act)+' discarded';   // even non-events
```

Name the **person**, the **action**, and the **consequence**. "Ava busted" is half a
banner; "💥 Ava drew a second 7 — BUST!" is a whole one. Then derive the banner's style
from the message, so tone can never drift from text:

```js
const bannerCls = v.banner.indexOf('💥')===0 ? ' bust' : v.banner.indexOf('🧊')===0 ? ' frozen' : '';
```

And **render it**. A banner that only exists in `publicState()` explains nothing.

### Make status a row style, not a word

Set the raw status as a class and let CSS carry it. Colour and border read faster than
text; the text is confirmation.

```css
.prow.active-turn{border-color:var(--gold); animation:turnglow 2s ease-in-out infinite}
.prow.busted{border-color:rgba(217,105,92,.7); background:rgba(217,105,92,.13)}
.prow.stayed{opacity:.7}
```
```js
`<div class="prow ${p.status} ${p.id===v.turn?'active-turn':''} ${mine?'me-row':''}">`
```

Conventions the built-in games share — follow them: **gold** = your turn or primary
action · **red** = bust/damage/out · **blue** = frozen/locked · **green** = safe/banked ·
**muted grey** = inactive, spectating, waiting. Always mark the local player (a `YOU`
chip, a bolder row). Always use the player's emoji as their token.

### Feedback: reach for `Table.feel()` first

The harness injects a **game-feel runtime** (`tools/sdk/fr-feel.js`) alongside the SDK.
It gives you a shared animation vocabulary as CSS *and* one call that fires the right
animation, haptic and sound together:

```js
Table.feel('bust',      { el: row, mine: true });   // shake + error haptic + boom
Table.feel('gain',      { el: chip });              // pop   + light haptic + ding
Table.feel('turn',      { el: myRow });             // glow pulse (persistent)
Table.feel('turn',      { el: myRow, off: true });  // ...and clear it
Table.feel.deal(root.querySelectorAll('.card'));    // staggered pop for a new hand
```

Events: `gain win heal` · `bust eliminate hit freeze blocked` · `arrive pass reveal tick
countdown` · `turn urgent` (persistent). `Table.feel.events` lists them at runtime.

**Two rules that matter more than adding lots of effects:**

1. **`mine: true` when it happened to the local player.** Your own bust is an error buzz;
   somebody else's is a light nudge. Six phones all buzzing at full strength is worse than
   no haptics at all.
2. **Call it after you write the DOM, with the live element.** `feel()` animates a real
   node — it does *not* want a class baked into your HTML string. That is precisely what
   stops animations replaying on every re-render.

#### Audio and haptics: use the harness, not the web APIs

**Default to `Table.feel()` / `Table.sound()` / `Table.haptic()` for everything.** They run
through the native layer, which means they work on every phone with no setup: no
user-gesture unlock, audible even with the ring/silent switch on, and one shared palette so
all games sound like one product.

Two web APIs you might reach for and shouldn't:

- **`navigator.vibrate` does not exist in WebKit on iOS.** There is no way for a game to
  produce haptics itself. `Table.haptic()` is the only route.
- **Don't rely on `<audio>` autoplay** or on `new Audio().play()` firing outside a tap.

**WebAudio is justified only for sample-accurate scheduling** — a metronome, a rhythm
track, anything where "on the beat" matters to the millisecond. `Table.sound()` is fine for
discrete cues but is not a sequencer. If you genuinely need it:

> **Create *and* resume the `AudioContext` inside a real user gesture** — a tap handler.
> Never from `onStart`, a state broadcast, or a timer. iOS creates the context in the
> `suspended` state and refuses `resume()` outside a gesture, silently. TEMPO shipped
> silent on device for exactly this reason: it built its context when the host broadcast
> "playing", which is not a gesture.

```js
let sharedAudio = null;                    // ONE context for the whole game
function unlockAudio() {                   // call from a tap, before you need sound
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!sharedAudio) sharedAudio = new AC();
  if (sharedAudio.state === 'suspended') sharedAudio.resume();
  return sharedAudio;
}
startButton.onclick = () => { unlockAudio(); Table.send({ t: 'go' }); };
```

And **don't double up**: if your own audio already covers an event, pass `{silent:true}` to
`feel()` for it rather than layering a shell cue on top. But check on a device first — a
silenced `feel()` plus broken WebAudio equals no feedback at all, which is how TEMPO ended
up with nothing but its countdown.

*If haptics seem dead on a real phone,* the home screen tells you. Nothing to enable and no
permission to grant — iOS gates haptics behind no entitlement at all — so the shell just
reports what it finds:

- **A grey line at the bottom of the home screen** ("Low Power Mode is on…", "This iPhone
  doesn't have a Taptic Engine", "Haptics engine stopped: …") means the phone is the problem,
  and it says which. Low Power Mode is the usual one.
- **No line, and the Host / Join buttons buzz, but your game doesn't** — it's your game.
- **No line, and nothing in the app buzzes at all** — check "System Haptics" in Settings →
  Sounds & Haptics. That switch is the one thing no API can see.

*Don't fire notification haptics in a tight loop.* `success` / `warning` / `error` are
multi-pulse patterns roughly half a second long, and a new one issued while the last is still
playing is simply dropped — fire ten in five seconds and most of them never land. For anything
rhythmic (a beat, a tick, a rapid streak of hits) use an impact style — `light`, `rigid`,
`medium` — which is a single crisp tap and repeats cleanly.

#### When to use the raw primitives instead

`Table.haptic(style)` and `Table.sound(name)` are still there, and they're the right choice
when the feedback isn't tied to a semantic game event:

| Use | Reach for |
|---|---|
| A game event happened (someone busted, scored, was eliminated, it's your turn) | **`feel()`** — you get the matching animation + haptic + sound, weighted by `mine` |
| Confirming the local player's own tap *before* the host replies | **`haptic('medium')`** — pure latency masking, no state changed yet |
| A per-second countdown tick, a metronome, a drum pattern | **`sound('count'/'tick')`** — rhythmic, not an event; `feel('countdown')` also works if you want the haptic paired |
| Something with no visual anchor (nothing to animate) | **raw** — `feel()` without `el` works, but if you never want an animation the intent is clearer raw |
| A bespoke animation `feel()` doesn't cover | Your own CSS, plus `haptic`/`sound` to match |

Haptics and sound are shell-owned because WebKit on iOS has **no** vibrate API and gates
web audio behind a per-device user gesture — a game genuinely cannot do either itself.

#### The haptic vocabulary

`Table.haptic(style)` takes one of these. They run on Core Haptics, so the last group are
real sustained vibrations, not just harder taps:

| Style | Feels like | For |
|---|---|---|
| `light` `medium` `heavy` | one tap, increasing force | a card lands, a tap is confirmed, a big hit |
| `soft` `rigid` | one tap, dull vs. sharp | texture — a cushioned thump vs. a hard click |
| `selection` | a faint tick | moving through options, changing a choice |
| `success` `warning` `error` | two or three quick taps | an outcome announced (see the tight-loop warning above) |
| **`thud`** | a tap that sinks and fades (~0.2s) | a soft loss — a life, a point, ground given up |
| **`buzz`** | a rough sustained rattle (~0.3s) | frozen, blocked, rejected — something is *wrong* |
| **`boom`** | a hard hit falling into a long rumble (~0.6s) | disaster: busting out, being eliminated |

The bottom three are what "more intense" actually means. A sustained, decaying rumble is a
different *kind* of feedback from a tap, not a louder one — reach for them when the news is
bad enough that the player should feel it in their hand before they read the screen. They
share names with the sound vocabulary on purpose: `haptic('boom')` and `sound('boom')` are
the same event felt and heard.

Escalation is worth the effort where tension builds. STREAK ramps its per-card flip from
`light` to `medium` to `heavy` as your line fills toward a bust, so the seventh card feels
nothing like the second — the same event, carrying how much danger you're in.

### Game structure: `FR` (fr-game.js)

`Table.feel()` is how a game feels. **`FR` is how a game is shaped** — and it is injected
the same way as `Table`, so it is simply available:

```js
FR.defineGame({ init, intents, timers, onTimer, publicView, privateView, terminal, … })
FR.mountGame(core, Table, { onWaiting, onState, onPrivate })
var r = FR.rng(s.rng); …; s.rng = r.state();     // seeded, carried in the state
FR.pure.deck / FR.pure.seats                     // a deck and a turn order as values
FR.standings.byScore(totals)                     // the payload Table.endGame wants
```

Full reference with a complete example game: **[FR-GAME.md](FR-GAME.md)**.

Two rules worth stating here because breaking them costs the most:

1. **Never call `Math.random()` in a game.** A game on `Math.random()` cannot be replayed,
   so a playtest bug can never be reproduced and the state explorer can't walk it.
2. **Pauses between beats are `frozen(state)` plus a declared timer**, not a bare
   `setTimeout`. Every tap is refused while it holds. STREAK's Flip 3 dealt 2 cards or 4
   because the buttons stayed live between forced flips.

### Animation vocabulary

`feel()` applies these for you. Use the classes directly (`fr-pop`, `fr-shake`,
`fr-flash-good`, `fr-flash-bad`, `fr-flash-cool`, `fr-glow`, `fr-blink`, `fr-deal`) only
when you need an animation without the paired feedback. Either way, keep the meanings:

| Animation | Means | Use for |
|---|---|---|
| `pop` (0.3–0.4s) | *arrived* | a new card, chip, tile |
| `shake` (0.4–0.6s) | *you lost something* | bust, caught, damage |
| colour `flash` | *done to you* | frozen, hit, penalised |
| `glow` pulse (infinite) | *you may act now* | active turn, tappable target |
| `blink` (infinite) | *time is running out* | last seconds of a clock |
| `swap` / slide | *the thing under you was replaced* | new phrase, new prompt |
| stagger (`animation-delay: i*40ms`) | *a whole new set* | a freshly dealt hand |

**One-shot = an event happened. Infinite = a standing invitation.** Never mix the two.
Dual-encode time pressure: a bar *and* a number *and* a threshold class (`.timer.low`
at ≤10s). Bind intensity to stakes where you can — Pass the Bomb ties the bomb's shake
speed to the fuse: `const dur = Math.max(120, 320 - v.heat*260);`

### Animations must fire once per event, never per render

`root.innerHTML = h` replays every CSS animation underneath it. Two defences, best first:

**1. Only call `render()` on events.** Route clock ticks through a text patcher:

```js
setInterval(() => renderTimerOnly(), 200);
function renderTimerOnly() {                       // patches, never rebuilds
  root.querySelector('.timenum').textContent = s;
  root.querySelector('.timer i').style.width = (s/TURN_SECONDS*100)+'%';
}
```

**2. Bookkeeping, updated AFTER you write the DOM.** Pick the cheapest that fits, and put
the update *below* `root.innerHTML = h`:

```js
const justBusted = p.status==='busted' && seenStatus[p.id] !== 'busted';  // transition
`<i class="c${i >= seenChips[p.id] ? ' pop' : ''}">`                      // count watermark
const fresh = myHand.join(',') !== lastHandSig;                          // signature
G.lastPlay = { pid, color, n: ++G.playSeq };  /* host */                 // sequence no.
root.innerHTML = h;
v.players.forEach(p => { seenChips[p.id] = p.nums.length; seenStatus[p.id] = p.status; });
```

Use the **sequence number** when the same event can repeat with identical values — it is
the only one of the four that survives that.

### Never rebuild the DOM under a finger or a keyboard

If a broadcast can land while someone is typing or aiming at a button, patch text instead:

```js
if (v.phase === 'entry' && lastPhase === 'entry') { patchEntryCounters(); return; }
```

Better still, don't broadcast on high-frequency intents at all — let the host absorb them
silently and publish once at resolution:

```js
Table.onMessage((f,m)=>{ const wasTap = m.t==='tap'; handleIntent(f,m); if(!wasTap) syncAll(); });
```

### Confirm my own action locally, immediately

Your own tap must respond before the round trip; everyone else waits for the host. This
is what makes an authoritative-host game feel latency-free.

```js
myPick = b.dataset.d;                        // local echo
Table.send({ t:'look', dir: myPick });
render();                                    // → .picked class + "Locked ⬅️"
```

### Give waiting players a subject

No screen may sit idle without naming who we're waiting for.

```js
`<span class="wait">Waiting for ${t.emoji} ${esc(t.name)}…</span>`
```

Give timed turns a **ready** phase before the clock starts, with the start button only on
the acting player's phone — nobody's 60 seconds should begin while they're looking away.

### Public shapes, private values

Broadcast counts and flags; `sendTo` the contents. Then *show the shape* so the table
stays readable: `handCounts` → "6 in hand"; `pickedFlags` → `✓ picked` vs a dimmed
`choosing…`. Hide the map entirely until reveal: `taps: G.reveal ? {...G.taps} : null`.

When everyone acted in secret, **spend a screen on the reveal** — all choices side by
side, outcome marked. That payoff is the reason to play this on phones instead of cards.

### Illegal moves: prevent, then explain

The host ignores illegal intents silently, so the *client* must make them unreachable and
the *banner* must explain rules-level no-ops.

1. `disabled` on any button whose move is illegal right now.
2. An affordance class on legal targets, and guard the click with the same class:
   `if (el.classList.contains('canTake')) Table.send(…)`.
3. Re-derive the host's legality check client-side for button state. This duplication is
   intended — keep the two functions adjacent and named alike (`canPlay` / `canPlayView`).
4. If a rule causes a no-op ("no valid target"), say so in the banner.

### Empty and first-run states

- A **pre-game phase** stating the rules in one or two sentences, verb first, stakes
  named: *"Whoever's holding the bomb when it blows is **out**. Tap a friend to throw
  it."* Reprint the per-round rule during play if it changes between rounds.
- Empty containers **name themselves**: `no cards yet`, `empty plate`, `empty`.
- A themed connecting state, never a blank screen: *"Connecting to the table…"*.

### Typography

`ui-rounded,-apple-system,system-ui,sans-serif` throughout (monospace only for
deliberately machine-like text, as in MELTDOWN's order readout). Brand header 19–22px /
weight 800 / `letter-spacing:.14em`, accent-coloured, with a muted right-aligned sub for
round and progress. **`font-variant-numeric: tabular-nums` on every number that changes
in place** — scores and clocks must not jitter.

---

## 10. Rules & limits (read before you write)

A checklist. Violating these produces code that runs but misbehaves.

1. **The rules are a pure core on `FR.defineGame`, run by `FR.mountGame`** (the validator
   refuses anything else). One bundle, both roles: `mountGame` knows which phone is the host.
2. **Only the host mutates game state.** Clients `send` intents and render the host's
   broadcasts. Never let a client change authoritative state locally.
3. **Every guard is declared.** Turn, phase, host-only, and argument checks go in the
   intent's `turn`/`phase`/`host`/`when`, never inside `step` — the phone is offered
   exactly the moves the host will accept, and the explorer checks that in every state.
4. **Initialize in `onStart`, and expect it to fire again** (restart reloads the bundle).
   Don't stash "already initialized" flags that survive a reload — a reload is a clean slate.
5. **Messages are async, ordered, JSON-only.** Payloads must be plain JSON-serializable data.
   Don't rely on a `send` completing synchronously.
6. **Turn order = `Table.players` order.** Don't invent your own seating.
7. **Don't hard-code player ids or counts.** Read `Table.me`, iterate `Table.players`, honor
   `minPlayers`/`maxPlayers`.
8. **End with `Table.endGame(...)`**, not a homegrown game-over screen. Let the shell own
   winners + Play Again.
9. **Offline only.** No network requests, no CDNs/web-fonts/remote assets. Bundle everything.
10. **Reference assets via HTML/CSS, not runtime `fetch()`** (studio portability).
11. **`Table` is the whole platform.** No filesystem, sockets, or device APIs beyond standard
    in-webview web APIs. Don't include your own copy of the `Table` SDK — it's injected.
12. **Randomness lives in the state.** Shuffles/dice use `FR.rng(s.rng)` inside the core — never `Math.random()`.
13. **Keep the bundle small** (it transfers over the air to every joiner).
14. **Bump `version` on any change; keep `id` stable.** Same `id@version` must be identical
    on every device.

---

## 11. Test & ship

- **Test:** `node check.mjs` is the gate — run it before every commit (CI runs exactly
  it); `node check.mjs --quick` while iterating. Setup once: `npm ci && npx
  playwright-core install webkit`. It covers validation, headless playtests under
  bots (hostile input, pauses, warm/cold reconnects, real button presses), an
  exhaustive walk of the core's states (`harness/explore.mjs`), shared
  screens, every phone screen in real WebKit, and bundle tests. For
  interactive debugging, open the [Playtest Studio](playtest/) (serve the dev-kit
  root, then browse to `playtest/`) and exercise **Drop/Reconnect** there.
- **Package:** click **Export .zip** in the studio (or zip the folder). That's your bundle.
- **Ship:** in the Family Room app, **Add** (beside "Choose a game" on the home screen)
  imports the zip into the library; it then appears in "Choose a game" and can be hosted. Joiners who lack it pull it from the
  host over the peer-to-peer link automatically. [PHONES.md](PHONES.md) walks through getting
  the zip onto a phone and playing it with friends.
