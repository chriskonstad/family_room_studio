# Family Room — Game Dev Kit

Everything you need to **build and test games for Family Room**, entirely in the browser —
no iOS app source and no native toolchain required. This directory is **self-contained and
publishable on its own** (e.g. as its own GitHub repo or a GitHub Pages site).

Family Room is a local, serverless, peer-to-peer party-game shell: friends in the same room
each open the app on their phone, one hosts, the rest join, and everyone plays a shared
game. A **game** is just a bundle of HTML + JS + assets written against one injected global,
`Table`. The same bundle runs on every device; the host is authoritative.

## What's in here

| | |
|---|---|
| **[GAME-AUTHORING.md](GAME-AUTHORING.md)** | The complete author's guide — bundle/archive format, the full `Table` SDK, assets, a copy-paste starter game, and the rules every game must follow. Start here (and hand this to an LLM writing a game). |
| **[PHONES.md](PHONES.md)** | **Test it on your phone, with friends** — get the `.zip` onto the host's phone, tap **Add**, host it. Only the host needs the file: everyone who joins gets the game from the host's phone. |
| **[skills/game-dev/](skills/game-dev/SKILL.md)** | A Claude Code **skill** for game development — Claude follows the canonical dev/test/version/ship workflow and UX standards automatically. Its commands use `tools/…` paths, so it works as-is in a project that keeps this kit at `tools/` (the Family Room app links it into its `.claude/skills/`); anywhere else, adjust the paths. |
| **[FR-GAME.md](FR-GAME.md)** | The `FR` game-structure library — seeded RNG, decks, seats and elimination, standings, timers, and a host reducer that refuses illegal intents. Written for a small model: cheat sheet, per-primitive rules, and a complete 40-line game to copy. |
| **[sdk/](sdk/)** | The runtimes both harnesses inject: `table-sdk.js` (the ONE `Table` implementation, shared with the iOS shell), `fr-feel.js` (animations/haptics/sound), `fr-game.js` (structure). |
| **shared screen** | A game may put its public board on an **Apple TV or an iPad** (`sdk/fr-screen.js`, a `screen.js` per bundle) while private hands stay on phones — the screen is fed the host's broadcasts and never a `sendTo`, so the split is routing rather than discipline. `harness/screen.mjs` draws every screen at six shapes and fails on anything clipped, overlapping or leaked. HOLD'EM is the showcase: the felt on the television, your two cards in your hand. |
| **[tla/](tla/)** | Formal TLA+ specifications of the shell protocols (`TableLink`, `SessionProtocol`, `PauseClock`, `FRRunner`) verified with `warpspec` (Metal/CUDA GPU or CPU JIT) and held to Swift and JS via `warpspec conform` trace validation. |
| **[harness/](harness/)** | Run real bundles **headless** — N virtual phones, a virtual clock (including `Date`), bots, and a model of the shell — routing, asynchronous delivery, pauses and its connection layer (what it leaves out is listed in `runner.mjs`). `explore.mjs` walks every reachable state of each game's pure core (`FR.defineGame`). `playtest.mjs` fuzzes each game across seeds, table sizes, hostile input, pauses, warm and cold reconnects, real button presses and a TV coming and going. `phone.mjs` rebuilds every phone in **real WebKit** at six device sizes and fails anything clipped, overlapping, under the home bar, too small to tap, or needing a scroll — `--shots` writes a contact sheet of every screen for a human. `mutants.mjs` is opt-in (`node check.mjs --mutants`) to audit test strength. |
| **[validate.mjs](validate.mjs)** | Check a bundle (folder or `.zip`) before it goes near a phone: manifest schema, offline-only, no external hosts, viewport, size. |
| **[playtest/](playtest/)** | The **Playtest Studio** — a zero-dependency web tool that runs your game across multiple simulated players in iPhone-sized frames, with a wire-message log, disconnect testing, hot reload, and one-click **Export .zip**. |

## The one command

```sh
npm ci && npx playwright-core install webkit   # once
node check.mjs            # the gate: run before every commit, CI runs exactly this
node check.mjs --quick    # while iterating: skips phone layouts
node check.mjs --mutants  # optional: also run mutants for changed games
```

Games never handle connections: the shell pauses the table when a phone drops and
catches it up when it returns — every message, in order, exactly once. Game clocks
freeze while the table is paused; countdowns anchor to the host's clock (`FR.clock`).

Conformance + the `FR` library suites + `warpspec` TLA+ model checking & trace
conformance + strict bundle validation + version bumps + pure-core state-space
exploration (`explore.mjs`) + a headless bot playtest of every bundle (hostile input,
pauses, warm/cold reconnects, real button presses) + shared screens + every phone
screen in real WebKit + each bundle's own tests. Node only
— no simulator, no Mac (one headless browser for layouts). If this is green, the only
thing left that a Mac can tell you is how the game *feels*.

## Quick start

**Nothing to install:** open the Studio at **https://studio.familyroom.konstad.me**, pick a
sample, and play it across eight phones in the browser. The same docs, rendered, live at
**https://familyroom.konstad.me/docs/**.

To run it from a checkout instead:

```sh
# serve the dev-kit ROOT, not playtest/ — the studio loads its runtimes from sdk/
python3 -m http.server 8777
# open http://localhost:8777/playtest/   (localhost is required for the folder picker)
```

Served from `playtest/` the studio can't reach `sdk/` — `table-sdk.js`, `fr-game.js`,
`fr-feel.js`, `fr-screen.js` — and without `table-sdk.js` no game gets a `Table`. The
console says so if it happens.

Then: pick a built-in **Sample** to see a game run, read
[GAME-AUTHORING.md](GAME-AUTHORING.md), write your own game folder
(`manifest.json` + `index.html` + `game.js`), **Open game folder…** to load it, play it
across players, and **Export .zip** when it's ready.

## Publishing / hosting

The whole kit is static files. Host it — `playtest/` with `sdk/` reachable beside it — on
GitHub Pages, Cloudflare Pages, Netlify, Vercel, or any static server (it needs
`https`/`localhost` for the folder picker). To ship a finished game to players, export its
`.zip` and load it into the Family Room app with **Add** (above the game list on the home
screen); joiners who don't have it pull it from the host over the air. The whole trip, step
by step, is in [PHONES.md](PHONES.md).

The native shell that runs these bundles on-device (Swift/SwiftUI, Network.framework
peer-to-peer) lives in the main Family Room app repository; you don't need it to author or
test games.
