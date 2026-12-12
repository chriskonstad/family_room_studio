/*
 * rounds.test.mjs — whole games of LIAR'S DICE, played on the pure core.
 *
 *   node playtest/samples/liarsdice/rounds.test.mjs
 *
 * The explorer walks a two-seat table completely, but at three seats and up the
 * state space is millions of bids wide and its bounded walk never leaves the opening
 * round. These play whole games — every seat count from 2 to 16, to the last die —
 * with random legal moves, and check what only a whole game can show: every state
 * keeps explore.mjs's invariant, a game takes exactly one challenge per die lost,
 * the loser opens the next round, and the cups are re-shaken every round with fair dice.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core } = loadCore(BUNDLE);
const { invariant } = (await import(pathToFileURL(join(BUNDLE, 'explore.mjs')).href)).default;

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🎲' }));
const meta = { hostId: 'p0' };

/** A deterministic chooser for the bots (not the game's rng). */
function chooser(seed) {
  let x = (seed * 2654435761) >>> 0 || 1;
  return k => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % k; };
}

/** Play one whole game with random legal moves. Bids lean low (callers call often)
 *  so games stay short; the walk is every state, in order. */
function play(n, seed) {
  const pick = chooser(seed);
  let s = core.init(seats(n), seed, meta);
  const states = [s];
  for (let steps = 0; !core.terminal(s, meta); steps++) {
    if (steps > 20000) throw new Error(`${n} seats, seed ${seed}: no ending after 20000 moves`);
    let moved = false;
    for (const id of s.order) {
      const moves = core.legalMoves(s, id, meta);
      if (!moves.length) continue;
      const call = moves.find(m => m.t === 'challenge');
      const bids = moves.filter(m => m.t === 'bid');
      const m = call && (pick(3) === 0 || !bids.length) ? call
        : bids.length ? bids[pick(Math.min(bids.length, 8))] : moves[0];
      const r = core.stepIntent(s, id, m, meta);
      if (!r.accepted) throw new Error(`${n} seats, seed ${seed}: offered ${JSON.stringify(m)} to ${id}, refused (${r.why})`);
      s = r.state; states.push(s); moved = true;
      break;
    }
    if (!moved) throw new Error(`${n} seats, seed ${seed}: nobody can move in ${s.phase}`);
  }
  return states;
}

const games = [];
// Every game its own seed: the same seed at two table sizes starts the same stream of
// dice, and the counts below would be measuring one stream twice.
for (let n = 2; n <= 16; n++) for (let k = 1; k <= (n <= 6 ? 12 : 4); k++) {
  const seed = n * 1000 + k;
  games.push({ n, seed, states: play(n, seed) });
}

test('every state of every whole game, 2-16 seats, keeps the rules (explore.mjs invariant)', () => {
  for (const g of games) g.states.forEach((s, i) => {
    const why = invariant(s, { core, players: s.order, meta });
    if (why) throw new Error(`${g.n} seats, seed ${g.seed}, move ${i}: ${why}`);
  });
});

test('a game ends after exactly one challenge per die lost, with one winner left', () => {
  for (const g of games) {
    const reveals = g.states.filter((s, i) => s.phase !== 'bidding' && (i === 0 || g.states[i - 1].phase === 'bidding')).length;
    const end = g.states[g.states.length - 1];
    const t = core.terminal(end, meta);
    const left = end.order.reduce((a, id) => a + end.diceCount[id], 0);
    if (reveals !== 5 * g.n - left) throw new Error(`${g.n} seats, seed ${g.seed}: ${reveals} challenges, ${5 * g.n - left} dice lost`);
    if (!t || end.diceCount[t.winnerId] <= 0) throw new Error(`${g.n} seats, seed ${g.seed}: the winner has no dice`);
    if (t.standings.length !== g.n) throw new Error(`${g.n} seats, seed ${g.seed}: ${t.standings.length} standings`);
  }
});

test('whoever lost the die opens the next round (the next cup still in, if they are out)', () => {
  for (const g of games) for (let i = 1; i < g.states.length; i++) {
    const a = g.states[i - 1], b = g.states[i];
    if (a.phase !== 'revealed' || b.phase !== 'bidding') continue;
    const k = a.order.indexOf(a.loser);
    const want = [...a.order.slice(k), ...a.order.slice(0, k)].find(id => b.diceCount[id] > 0);
    if (b.current !== want) throw new Error(`${g.n} seats, seed ${g.seed}, round ${b.round}: ${a.loser} lost, ${want} should open, ${b.current} does`);
  }
});

test('the cups are re-shaken every round: a hand rarely repeats', () => {
  let kept = 0, same = 0;
  for (const g of games) for (let i = 1; i < g.states.length; i++) {
    const a = g.states[i - 1], b = g.states[i];
    if (a.phase !== 'revealed' || b.phase !== 'bidding') continue;
    const prev = g.states.slice(0, i).reverse().find(s => s.phase === 'bidding');
    for (const id of b.order) {
      if (b.diceCount[id] !== prev.diceCount[id] || b.diceCount[id] < 3) continue;
      kept++;
      if (JSON.stringify(b.dice[id]) === JSON.stringify(prev.dice[id])) same++;
    }
  }
  if (kept < 200) throw new Error(`only ${kept} hands compared`);
  if (same / kept > 0.05) throw new Error(`${same} of ${kept} hands came back exactly as the round before`);
});

test('the dice are fair: every face turns up about a sixth of the time', () => {
  const faces = [0, 0, 0, 0, 0, 0, 0];
  let total = 0;
  for (const g of games) g.states.forEach((s, i) => {
    if (s.phase !== 'bidding' || (i && g.states[i - 1].phase === 'bidding')) return;
    for (const id of s.order) for (const d of s.dice[id]) { faces[d]++; total++; }
  });
  for (let f = 1; f <= 6; f++) {
    const share = faces[f] / total;
    if (share < 0.16 || share > 0.174) throw new Error(`face ${f} came up ${(share * 100).toFixed(1)}% of ${total} dice`);
  }
});

test('the same seed rolls the same game', () => {
  for (const n of [2, 5, 16]) {
    if (JSON.stringify(play(n, 7)) !== JSON.stringify(play(n, 7))) throw new Error(`${n} seats, seed 7 is not reproducible`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
