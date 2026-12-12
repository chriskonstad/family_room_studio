/*
 * rounds.test.mjs — whole games of SUMMIT, played on the pure core.
 *
 *   node playtest/samples/summit/rounds.test.mjs
 *
 * The explorer checks every state near each deal; these are properties of a WHOLE
 * game that no single state can show: three rounds and then the end, a fresh shuffle
 * every round, the opening player alternating, the round ending on exactly the last
 * card of the deck, and the final totals being the sum of the rounds. The deal is a
 * seeded stream carried in the state, so a game is a function of (seed, moves) and
 * this drives the core directly with a seeded chooser.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core } = loadCore(BUNDLE);

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = [{ id: 'p0', name: 'Ava', emoji: '🦊' }, { id: 'p1', name: 'Ben', emoji: '🐙' }];
const meta = { hostId: 'p0' };
const ROUTES = ['glacier', 'volcano', 'jungle', 'desert', 'reef'];
const handKey = h => h.map(c => c.c + c.v).join(',');
function routeScore(pile) {
  if (!pile.length) return 0;
  const wagers = pile.filter(c => c.v === 0).length;
  return (pile.reduce((a, c) => a + c.v, 0) - 20) * (1 + wagers) + (pile.length >= 8 ? 20 : 0);
}

/** Play one whole game; returns what each round looked like, and the end. */
function play(seed, { pickSeed = seed } = {}) {
  let r = (pickSeed * 2654435761) >>> 0;
  const rand = n => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r % n; };
  let s = core.init(seats, seed, meta);
  const rounds = [];
  let cur = null, steps = 0;
  const begin = () => {
    cur = { round: s.round, first: s.turn, hands: { p0: handKey(s.hands.p0), p1: handKey(s.hands.p1) },
            dealt: [s.hands.p0.length, s.hands.p1.length, s.deck.draw.length], deckDraws: 0 };
    rounds.push(cur);
  };
  begin();
  while (!core.terminal(s, meta)) {
    if (++steps > 20000) throw new Error(`seed ${seed}: no ending after 20000 moves`);
    const who = s.phase === 'roundEnd' ? 'p0' : s.turn;
    const moves = core.legalMoves(s, who, meta);
    if (!moves.length) throw new Error(`seed ${seed}: ${who} has no move in ${s.phase}:${s.sub}`);
    // Mostly draw from the deck, so games end in a sensible number of moves.
    const deckDraw = moves.find(m => m.t === 'draw' && m.from === 'deck');
    const m = deckDraw && rand(10) < 8 ? deckDraw : moves[rand(moves.length)];
    const before = s;
    const res = core.stepIntent(s, who, m, meta);
    if (!res.accepted) throw new Error(`seed ${seed}: legal move ${JSON.stringify(m)} refused (${res.why})`);
    s = res.state;
    if (m.t === 'draw' && m.from === 'deck') cur.deckDraws++;
    if (m.t === 'draw' && before.deck.draw.length > 1 && s.phase !== 'playing') {
      throw new Error(`seed ${seed}: the round ended with ${before.deck.draw.length - (m.from === 'deck' ? 1 : 0)} cards left in the deck`);
    }
    if (s.phase !== 'playing' && before.phase === 'playing') {
      cur.lastRound = { ...s.lastRound };
      cur.worth = Object.fromEntries(s.order.map(id => [id, ROUTES.reduce((a, k) => a + routeScore(s.routes[id][k]), 0)]));
    }
    if (m.t === 'next') begin();
  }
  return { rounds, end: core.terminal(s, meta), state: s };
}

test('a game is three rounds, then it ends', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const g = play(seed);
    if (g.rounds.length !== 3) throw new Error(`seed ${seed}: ${g.rounds.length} rounds`);
    if (g.state.round !== 3 || g.state.phase !== 'gameOver') throw new Error(`seed ${seed}: ended in round ${g.state.round}, ${g.state.phase}`);
  }
});

test('every round deals eight cards each and leaves 44 in the deck', () => {
  for (let seed = 1; seed <= 25; seed++) for (const r of play(seed).rounds) {
    if (r.dealt.join() !== '8,8,44') throw new Error(`seed ${seed} round ${r.round}: dealt ${r.dealt}`);
  }
});

test('a round lasts exactly the 44 cards of its deck', () => {
  for (let seed = 1; seed <= 25; seed++) for (const r of play(seed).rounds) {
    if (r.deckDraws !== 44) throw new Error(`seed ${seed} round ${r.round}: ended after ${r.deckDraws} draws from the deck`);
  }
});

test('every round is a fresh shuffle', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rs = play(seed).rounds;
    for (let i = 1; i < rs.length; i++) {
      if (rs[i].hands.p0 === rs[i - 1].hands.p0 && rs[i].hands.p1 === rs[i - 1].hands.p1) {
        throw new Error(`seed ${seed}: round ${i + 1} dealt exactly the hands of round ${i}`);
      }
    }
  }
});

test('the opening player alternates round to round', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const firsts = play(seed).rounds.map(r => r.first).join();
    if (firsts !== 'p0,p1,p0') throw new Error(`seed ${seed}: rounds opened by ${firsts}`);
  }
});

test('each round scores its routes, and the totals are the sum of the rounds', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const g = play(seed);
    const sum = { p0: 0, p1: 0 };
    for (const r of g.rounds) for (const id of ['p0', 'p1']) {
      if (r.lastRound[id] !== r.worth[id]) throw new Error(`seed ${seed} round ${r.round}: ${id} scored ${r.lastRound[id]}, routes worth ${r.worth[id]}`);
      sum[id] += r.worth[id];
    }
    for (const row of g.end.standings) {
      if (row.score !== sum[row.playerId]) throw new Error(`seed ${seed}: ${row.playerId} finished on ${row.score}, rounds add up to ${sum[row.playerId]}`);
    }
    const top = Math.max(sum.p0, sum.p1);
    if (sum[g.end.winnerId] !== top) throw new Error(`seed ${seed}: ${g.end.winnerId} won with ${sum[g.end.winnerId]}, best was ${top}`);
  }
});

test('the same seed deals the same game; a different seed deals another', () => {
  for (let seed = 1; seed <= 10; seed++) {
    if (JSON.stringify(play(seed)) !== JSON.stringify(play(seed))) throw new Error(`seed ${seed} is not reproducible`);
    if (play(seed).rounds[0].hands.p0 === play(seed + 1, { pickSeed: seed }).rounds[0].hands.p0) throw new Error(`seeds ${seed} and ${seed + 1} dealt the same hand`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
