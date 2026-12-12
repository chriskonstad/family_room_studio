/*
 * games.test.mjs — whole games of STREAK, driven straight through the pure core.
 *
 *   node playtest/samples/streak/games.test.mjs
 *
 * harness/explore.mjs checks every state of the first rounds, but a game runs to 200
 * points over many rounds — too deep for any walk to reach the end. These are the
 * properties of a WHOLE game no single state can show: it always ends, every round is
 * scored exactly once into the totals, every round deals a fresh shuffle, the deal
 * rotates, and a Flip 3 lands one card per beat with nobody able to tap in between.
 * Random legal play, seeded, every state checked against explore.mjs's invariant.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core, FR } = loadCore(BUNDLE);
const { invariant } = (await import(pathToFileURL(join(BUNDLE, 'explore.mjs')).href)).default;

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = { hostId: 'p0' };

/** Play one whole game with random legal moves. Calls `watch(event, before, after)` on every step. */
function play(n, seed, watch = () => {}) {
  const ids = seats(n).map(p => p.id);
  const pick = FR.rng(seed * 7919 + n);
  let s = core.init(seats(n), seed, meta);
  for (let step = 0; step < 20000; step++) {
    const why = invariant(s, { core, players: ids, meta });
    if (why) throw new Error(`${n} players seed ${seed}, step ${step}: ${why}`);
    const term = core.terminal(s, meta);
    if (term) return { s, term, steps: step };
    const moves = ids.flatMap(p => core.legalMoves(s, p, meta).map(m => [p, m]));
    let ev, next;
    if (moves.length) {
      const [p, m] = pick.pick(moves);
      ev = { who: p, msg: m };
      next = core.stepIntent(s, p, m, meta);
    } else {
      const names = Object.keys(core.timers(s));
      if (!names.length) throw new Error(`${n} players seed ${seed}: stuck at step ${step}`);
      ev = { timer: names[0] };
      next = core.stepTimer(s, names[0], meta);
    }
    if (!next.accepted) throw new Error(`${n} players seed ${seed}: ${JSON.stringify(ev)} refused (${next.why})`);
    watch(ev, s, next.state);
    s = next.state;
  }
  throw new Error(`${n} players seed ${seed}: no winner after 20000 steps`);
}

const TABLES = [];
for (const n of [2, 3, 5, 8, 16]) for (let seed = 1; seed <= 8; seed++) TABLES.push([n, seed]);

test('every game ends, with a winner over 200 ranked first and every seat ranked once', () => {
  for (const [n, seed] of TABLES) {
    const { s, term } = play(n, seed);
    const ranked = term.standings.map(r => r.playerId);
    if (ranked.length !== n || new Set(ranked).size !== n) throw new Error(`${n}p seed ${seed}: standings [${ranked}]`);
    if (ranked[0] !== term.winnerId || s.totals[term.winnerId] < 200) throw new Error(`${n}p seed ${seed}: ${term.winnerId} won with ${s.totals[term.winnerId]}`);
    for (let i = 1; i < n; i++) if (term.standings[i].score > term.standings[i - 1].score) throw new Error(`${n}p seed ${seed}: standings out of order`);
  }
});

test('every round is scored once: the final totals are the sum of the round scores', () => {
  for (const [n, seed] of TABLES) {
    const sum = {};
    let scored = 0;
    const { s } = play(n, seed, (ev, a, b) => {
      if (a.phase === 'playing' && b.phase !== 'playing') {
        scored++;
        for (const id of b.order) sum[id] = (sum[id] || 0) + b.lastRound[id];
      }
    });
    for (const id of s.order) if (s.totals[id] !== sum[id]) throw new Error(`${n}p seed ${seed}: ${id} has ${s.totals[id]}, rounds add to ${sum[id]}`);
    if (scored !== s.round) throw new Error(`${n}p seed ${seed}: ${scored} rounds scored over ${s.round} rounds`);
  }
});

test('every round deals a fresh shuffle', () => {
  for (const [n, seed] of TABLES) {
    const deals = [];
    const { s } = play(n, seed, (ev, a, b) => { if (b.round !== a.round) deals.push(JSON.stringify(b.deck.draw)); });
    if (new Set(deals).size !== deals.length) throw new Error(`${n}p seed ${seed}: ${deals.length - new Set(deals).size} of ${s.round} rounds dealt a deck already dealt`);
  }
});

test('the deal rotates: round r starts with seat r-1', () => {
  for (const [n, seed] of TABLES) {
    play(n, seed, (ev, a, b) => {
      if (b.round !== a.round && b.order[b.seats.idx] !== b.order[(b.round - 1) % n]) {
        throw new Error(`${n}p seed ${seed}: round ${b.round} starts with ${b.order[b.seats.idx]}`);
      }
    });
  }
});

test('Flip 3 lands one card per beat, and nobody can tap while it does', () => {
  let flip3 = 0;
  for (const [n, seed] of TABLES) {
    play(n, seed, (ev, a, b) => {
      if (b.work.length > a.work.length && b.work.length >= 3) flip3++;
      if (ev.timer === 'work') {
        if (b.deck.spent !== a.deck.spent + 1 && !(b.deck.spent === 1 && a.deck.spent > 1)) {
          throw new Error(`${n}p seed ${seed}: a forced-flip beat drew ${b.deck.spent - a.deck.spent} cards`);
        }
      }
      if (a.work.length && !a.pending) {
        for (const p of a.order) {
          const m = core.legalMoves(a, p, meta);
          if (m.length) throw new Error(`${n}p seed ${seed}: ${p} may ${JSON.stringify(m[0])} while forced flips land`);
          for (const t of ['flip', 'bank', 'next']) if (core.stepIntent(a, p, { t }, meta).accepted) throw new Error(`${n}p seed ${seed}: ${p}'s ${t} landed mid Flip 3`);
        }
      }
    });
  }
  if (flip3 < 20) throw new Error(`only ${flip3} Flip 3s across ${TABLES.length} games — the test is not reaching them`);
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
