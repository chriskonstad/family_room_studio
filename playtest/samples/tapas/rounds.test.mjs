/*
 * rounds.test.mjs — whole games of TAPAS, played straight through the pure core.
 *
 *   node playtest/samples/tapas/rounds.test.mjs
 *
 * The explorer walks every combination of picks, but only for the opening steps of
 * round one: a whole game is far too big to enumerate. This plays hundreds of whole
 * games at every table size (random legal picks, seeded) through the same core, holds
 * every state to explore.mjs's invariant, and checks what only a whole game can show:
 * hands really pass to the next seat, every dish dealt lands on exactly one plate,
 * three rounds then an ending, and a fresh deck is a fresh shuffle.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { invariant } = await import(pathToFileURL(join(BUNDLE, 'explore.mjs')).href);
const { core, FR } = loadCore(BUNDLE);

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}
const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = { hostId: 'p0' };
const sorted = a => a.slice().sort().join(',');

/** Play one whole game with seeded random picks; `watch(prev, next, event)` sees every step. */
function play(n, seed, watch = () => {}) {
  const pick = FR.rng(seed * 7919 + n);
  let s = core.init(seats(n), seed, meta);
  const states = [s];
  for (let steps = 0; !core.terminal(s, meta); steps++) {
    if (steps > 1000) throw new Error(`${n} players seed ${seed}: no ending after 1000 steps`);
    const why = invariant(s, { core, meta });
    if (why) throw new Error(`${n} players seed ${seed}, step ${steps}: ${why}`);
    const moves = s.order.flatMap(id => core.legalMoves(s, id, meta).map(m => [id, m]));
    if (!moves.length) throw new Error(`${n} players seed ${seed}: stuck in ${s.phase}`);
    const [id, msg] = pick.pick(moves);
    const r = core.stepIntent(s, id, msg, meta);
    if (!r.accepted) throw new Error(`${id} ${JSON.stringify(msg)} refused (${r.why})`);
    watch(s, r.state, { id, msg });
    s = r.state; states.push(s);
  }
  const why = invariant(s, { core, meta });
  if (why) throw new Error(`${n} players seed ${seed}, at the end: ${why}`);
  return { states, end: s, result: core.terminal(s, meta) };
}

const TABLES = [2, 3, 4, 5];
const SEEDS = 40;

test('every state of every whole game keeps the rules (explore.mjs invariant)', () => {
  for (const n of TABLES) for (let seed = 1; seed <= SEEDS; seed++) play(n, seed);
});

test('a resolved pick passes each hand, minus its pick, to the next seat', () => {
  for (const n of TABLES) for (let seed = 1; seed <= 10; seed++) play(n, seed, (a, b) => {
    if (b.revealSeq === a.revealSeq) return;
    a.order.forEach((id, i) => {
      const to = a.order[(i + 1) % n];
      const left = a.hands[id].slice(); left.splice(left.indexOf(a.picks[id] ?? b.reveal[id]), 1);
      if (b.phase === 'drafting' && sorted(b.hands[to]) !== sorted(left)) {
        throw new Error(`${n}p seed ${seed}: ${to} was handed [${b.hands[to]}], ${id} passed [${left}]`);
      }
      if (b.reveal[id] !== b.tableau[id][b.tableau[id].length - 1]) throw new Error(`${id}'s reveal is not what they plated`);
    });
  });
});

test('every dish dealt in a round ends on exactly one plate', () => {
  for (const n of TABLES) for (let seed = 1; seed <= 10; seed++) {
    // At each deal remember the hands; at each round end the plates must hold exactly those dishes.
    let dealt = null;
    const { states } = play(n, seed);
    for (const s of states) {
      if (s.phase === 'drafting' && s.tableau[s.order[0]].length === 0) dealt = sorted(s.order.flatMap(id => s.hands[id]));
      if (s.phase !== 'drafting') {
        const plated = sorted(s.order.flatMap(id => s.tableau[id]));
        if (plated !== dealt) throw new Error(`${n}p seed ${seed} round ${s.round}: dealt [${dealt}] but plated [${plated}]`);
      }
    }
  }
});

test('three rounds, then the game ends with every seat ranked best first', () => {
  for (const n of TABLES) for (let seed = 1; seed <= 10; seed++) {
    const { states, end, result } = play(n, seed);
    const roundEnds = states.filter((s, i) => s.phase === 'roundEnd' && (i === 0 || states[i - 1].phase !== 'roundEnd')).length;
    if (roundEnds !== 2 || end.round !== 3) throw new Error(`${n}p seed ${seed}: ${roundEnds} round breaks, ended in round ${end.round}`);
    const scores = result.standings.map(r => r.score);
    if (scores.some((v, i) => i && v > scores[i - 1])) throw new Error(`standings out of order: [${scores}]`);
    if (result.standings[0].playerId !== result.winnerId) throw new Error('the winner is not ranked first');
  }
});

test('a fresh deck is a fresh shuffle, not the first one again', () => {
  for (const n of TABLES) for (let seed = 1; seed <= 20; seed++) {
    const { states } = play(n, seed);
    const decks = [];
    for (let i = 0; i < states.length; i++) {
      const s = states[i], prev = states[i - 1];
      if (i === 0 || (s.round !== prev.round)) decks.push(s.order.map(id => s.hands[id].join(',')).join('|') + '#' + s.deck.length);
    }
    const fresh = decks.filter(d => d.endsWith('#' + decks[0].split('#')[1]));
    if (new Set(fresh).size !== fresh.length) throw new Error(`${n}p seed ${seed}: a reshuffled deck dealt exactly what the first deal did`);
  }
});

test('the same seed plays the same game', () => {
  for (const n of TABLES) for (let seed = 1; seed <= 5; seed++) {
    if (JSON.stringify(play(n, seed).end) !== JSON.stringify(play(n, seed).end)) throw new Error(`${n}p seed ${seed} is not reproducible`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
