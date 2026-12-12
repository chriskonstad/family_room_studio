/*
 * Tests for fr-game.js. Plain node, no dependencies, no browser, no simulator:
 *
 *     node tools/sdk/fr-game.test.mjs
 *
 * These pin each primitive's contract, especially the edges games got wrong by
 * hand: a deck that runs dry, a round where everyone busts, a tie on the
 * scoreboard, a countdown on a rebuilt phone. The game layer built on them
 * (FR.defineGame / FR.mountGame) has its own suite, fr-core.test.mjs, and every
 * game's rules are walked state by state by harness/explore.mjs.
 */
import assert from 'node:assert/strict';
import FR from './fr-game.js';

let passed = 0, failed = 0;
const results = [];
function test(name, fn) {
  try { fn(); passed++; results.push(`  ✓ ${name}`); }
  catch (e) { failed++; results.push(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); }
}
function section(name) { results.push(`\n${name}`); }

/* ---------------------------------------------------------------- rng --- */
section('FR.rng — reproducibility is the point');

test('same seed produces the same sequence', () => {
  const a = FR.rng(12345), b = FR.rng(12345);
  for (let i = 0; i < 100; i++) assert.equal(a(), b());
});

test('different seeds diverge', () => {
  const a = FR.rng(1), b = FR.rng(2);
  const seqA = Array.from({ length: 20 }, () => a());
  const seqB = Array.from({ length: 20 }, () => b());
  assert.notDeepEqual(seqA, seqB);
});

test('values stay in [0,1)', () => {
  const r = FR.rng(7);
  for (let i = 0; i < 5000; i++) { const v = r(); assert.ok(v >= 0 && v < 1, `got ${v}`); }
});

test('int(n) stays in range and reaches both ends', () => {
  const r = FR.rng(99), seen = new Set();
  for (let i = 0; i < 2000; i++) { const v = r.int(6); assert.ok(v >= 0 && v < 6); seen.add(v); }
  assert.equal(seen.size, 6, 'every face of a d6 should turn up');
});

test('range(lo,hi) is inclusive at both ends', () => {
  const r = FR.rng(3), seen = new Set();
  for (let i = 0; i < 2000; i++) { const v = r.range(1, 6); assert.ok(v >= 1 && v <= 6); seen.add(v); }
  assert.ok(seen.has(1) && seen.has(6), 'inclusive bounds must be reachable');
});

test('shuffle returns a new array and keeps every element', () => {
  const r = FR.rng(42);
  const original = [1, 2, 3, 4, 5, 6, 7, 8];
  const shuffled = r.shuffle(original);
  assert.deepEqual(original, [1, 2, 3, 4, 5, 6, 7, 8], 'must not mutate the input');
  assert.notEqual(shuffled, original);
  assert.deepEqual(shuffled.slice().sort((a, b) => a - b), original);
});

test('shuffle actually permutes', () => {
  const r = FR.rng(5);
  const deck = Array.from({ length: 30 }, (_, i) => i);
  let moved = 0;
  for (let trial = 0; trial < 20; trial++) {
    if (r.shuffle(deck).some((v, i) => v !== deck[i])) moved++;
  }
  assert.ok(moved >= 19, 'a 30-card shuffle should essentially never come back in order');
});

test('pick on an empty list is undefined, not a crash', () => {
  assert.equal(FR.rng(1).pick([]), undefined);
});

/* --------------------------------------------------------------- deck --- */
section('FR.pure.deck — the pile that refills itself, as a value');

const D = FR.pure.deck, S = FR.pure.seats;
/** Draw n cards one at a time, threading the deck. */
function drawN(d, n, r) { const out = []; for (let i = 0; i < n; i++) { const s = D.draw(d, r); out.push(s.card); d = s.deck; } return { cards: out, deck: d }; }

test('draws every card before repeating', () => {
  const r = FR.rng(1);
  const { cards, deck } = drawN(D.init([1, 2, 3, 4, 5], r), 5, r);
  assert.deepEqual(cards.slice().sort(), [1, 2, 3, 4, 5]);
  assert.equal(D.left(deck), 0);
});

test('left counts down and is what the player sees', () => {
  const r = FR.rng(1);
  const d = D.init([1, 2, 3], r);
  assert.equal(D.left(d), 3);
  assert.equal(D.left(D.draw(d, r).deck), 2);
});

test('discards are reshuffled in automatically when the deck runs out', () => {
  const r = FR.rng(4);
  let { cards: [a, b], deck } = drawN(D.init([1, 2], r), 2, r);
  assert.equal(D.left(deck), 0);
  deck = D.discard(D.discard(deck, a), b);
  const { card, deck: after } = D.draw(deck, r);
  assert.ok(card === 1 || card === 2, 'a drawn card should come back after a reshuffle');
  assert.equal(D.drawn(after), 3);
});

test('an exhausted deck returns undefined instead of looping forever', () => {
  const r = FR.rng(1);
  const one = D.draw(D.init([1], r), r);
  assert.equal(one.card, 1);
  const none = D.draw(one.deck, r);
  assert.equal(none.card, undefined);
  assert.ok(D.exhausted(none.deck));
});

test('drawMany returns a short array rather than undefined holes', () => {
  const r = FR.rng(1);
  assert.equal(D.drawMany(D.init([1, 2], r), 5, r).cards.length, 2);
});

test('peek does not consume', () => {
  const r = FR.rng(2);
  const d = D.init([1, 2, 3], r);
  const { card } = D.peek(d, r);
  assert.equal(D.left(d), 3);
  assert.equal(D.draw(d, r).card, card);
});

test('same seed deals the same deck', () => {
  const cards = [1, 2, 3, 4, 5, 6, 7, 8];
  const a = FR.rng(77), b = FR.rng(77);
  assert.deepEqual(D.drawMany(D.init(cards, a), 8, a).cards, D.drawMany(D.init(cards, b), 8, b).cards);
});

/* -------------------------------------------------------------- seats --- */
section('FR.pure.seats — turn order, status and elimination, as a value');

test('turns rotate in seat order', () => {
  let s = S.startRound(S.init(['a', 'b', 'c']));
  assert.equal(S.current(s), 'a');
  s = S.next(s); assert.equal(S.current(s), 'b');
  s = S.next(s); assert.equal(S.current(s), 'c');
  s = S.next(s); assert.equal(S.current(s), 'a', 'and wraps');
});

test('next skips a player with a temporary status', () => {
  const s = S.setStatus(S.startRound(S.init(['a', 'b', 'c'])), 'b', 'busted');
  assert.equal(S.current(S.next(s)), 'c', 'b is out of the round, not the game');
});

test('next leaves no current player when nobody is active — that is how a round ends', () => {
  let s = S.startRound(S.init(['a', 'b']));
  s = S.setStatus(S.setStatus(s, 'a', 'busted'), 'b', 'busted');
  assert.equal(S.current(S.next(s)), null);
});

test('startRound revives temporary statuses but not eliminations', () => {
  let s = S.startRound(S.init(['a', 'b', 'c']));
  s = S.eliminate(S.setStatus(s, 'a', 'busted'), 'c');
  s = S.startRound(s);
  assert.equal(S.status(s, 'a'), 'active', 'busted is a round thing');
  assert.equal(S.status(s, 'c'), 'out', 'eliminated is a game thing');
  assert.deepEqual(S.active(s), ['a', 'b']);
});

test('eliminate is idempotent', () => {
  const s = S.eliminate(S.eliminate(S.init(['a', 'b']), 'a'), 'a');
  assert.deepEqual(S.out(s), ['a'], 'must not be listed twice');
});

test('survivor and settled identify the winner', () => {
  let s = S.init(['a', 'b', 'c']);
  assert.equal(S.survivor(s), null);
  assert.ok(!S.settled(s));
  s = S.eliminate(S.eliminate(s, 'a'), 'c');
  assert.ok(S.settled(s));
  assert.equal(S.survivor(s), 'b');
});

test('dealer rotates only when asked', () => {
  let s = S.startRound(S.init(['a', 'b', 'c']));
  assert.equal(S.dealer(s), 'a');
  s = S.startRound(s);
  assert.equal(S.dealer(s), 'a', 'a plain startRound must not rotate');
  s = S.startRound(s, true);
  assert.equal(S.dealer(s), 'b');
  assert.equal(S.current(s), 'b', 'and the new dealer leads');
});

test('an unknown id is never active', () => {
  const s = S.setStatus(S.init(['a']), 'ghost', 'active');
  assert.equal(S.status(s, 'ghost'), 'out');
  assert.ok(!S.isActive(s, 'ghost'), 'a stale id must not be able to smuggle itself in');
});

test('moveTo targets a specific seat but refuses an inactive one', () => {
  let s = S.moveTo(S.startRound(S.init(['a', 'b', 'c'])), 'c');
  assert.equal(S.current(s), 'c');
  s = S.moveTo(S.eliminate(s, 'a'), 'a');
  assert.equal(S.current(s), 'c', 'cannot pass play to someone who is out');
});

test('eliminating everyone leaves no current player rather than looping', () => {
  const s = S.eliminate(S.eliminate(S.startRound(S.init(['a', 'b'])), 'a'), 'b');
  assert.equal(S.current(S.next(s)), null);
  assert.deepEqual(S.remaining(s), []);
});

test('no seat op mutates the seats it was given', () => {
  const s0 = S.startRound(S.init(['a', 'b', 'c']));
  const before = JSON.stringify(s0);
  S.next(s0); S.eliminate(s0, 'a'); S.setStatus(s0, 'b', 'busted'); S.startRound(s0, true); S.moveTo(s0, 'c');
  assert.equal(JSON.stringify(s0), before);
});

section('FR.standings — one scoreboard, sorted one way');

test('byScore ranks highest first', () => {
  const { winnerId, standings } = FR.standings.byScore({ a: 10, b: 30, c: 20 });
  assert.equal(winnerId, 'b');
  assert.deepEqual(standings.map(s => s.playerId), ['b', 'c', 'a']);
});

test('byScore ties break stably, never arbitrarily', () => {
  const one = FR.standings.byScore({ a: 5, b: 5, c: 5 });
  const two = FR.standings.byScore({ c: 5, b: 5, a: 5 });
  assert.deepEqual(one.standings.map(s => s.playerId), two.standings.map(s => s.playerId));
});

test('lowestWins flips the sort for golf-style scoring', () => {
  const { winnerId } = FR.standings.byScore({ a: 10, b: 2 }, { lowestWins: true });
  assert.equal(winnerId, 'b');
});

test('byElimination puts the survivor first and the longest-lasting next', () => {
  let s = FR.pure.seats.init(['a', 'b', 'c', 'd']);
  s = FR.pure.seats.eliminate(s, 'c');            // out first — should rank last
  s = FR.pure.seats.eliminate(s, 'a');
  s = FR.pure.seats.eliminate(s, 'd');
  const { winnerId, standings } = FR.standings.byElimination(s);
  assert.equal(winnerId, 'b');
  assert.deepEqual(standings.map(r => r.playerId), ['b', 'd', 'a', 'c']);
});

test('byElimination reports no winner while the game is still running', () => {
  const s = FR.pure.seats.eliminate(FR.pure.seats.init(['a', 'b', 'c']), 'a');
  assert.equal(FR.standings.byElimination(s).winnerId, null);
});

test('detail is attached when asked for', () => {
  const { standings } = FR.standings.byScore({ a: 3 }, { detail: (id, n) => `${n} pts` });
  assert.equal(standings[0].detail, '3 pts');
});

/* ------------------------------------------------------------- timers --- */

/** A clock tests drive by hand, so a 60-second game runs instantly. */
function fakeClock() {
  let now = 0, seq = 0;
  const jobs = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn, every: 0 }); return id; },
    clearTimeout: id => jobs.delete(id),
    setInterval: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn, every: ms }); return id; },
    clearInterval: id => jobs.delete(id),
    /** Move time forward, firing whatever is due. */
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, j] of jobs) if (j.at <= target && (!next || j.at < next[1].at)) next = [id, j];
        if (!next) break;
        const [id, job] = next;
        now = job.at;
        if (job.every) job.at = now + job.every; else jobs.delete(id);
        job.fn();
      }
      now = target;
    },
    get armed() { return jobs.size; }
  };
}

section('FR.timers — named, cancellable, and virtual-clock friendly');

test('after fires once at the right time', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  let fired = 0;
  t.after('x', 100, () => fired++);
  clock.advance(99); assert.equal(fired, 0);
  clock.advance(2);  assert.equal(fired, 1);
  clock.advance(500); assert.equal(fired, 1, 'must not repeat');
});

test('every repeats until cancelled', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  let n = 0;
  t.every('tick', 10, () => n++);
  clock.advance(35); assert.equal(n, 3);
  t.cancel('tick');
  clock.advance(100); assert.equal(n, 3);
});

test('reusing a name replaces rather than duplicating', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  let n = 0;
  t.after('x', 10, () => n++);
  t.after('x', 10, () => n++);
  clock.advance(50);
  assert.equal(n, 1, 'the first timer must have been cancelled');
});

test('cancelAll stops everything — the leak this exists to prevent', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  let n = 0;
  t.after('a', 10, () => n++); t.every('b', 10, () => n++); t.after('c', 10, () => n++);
  assert.equal(t.pending.length, 3);
  t.cancelAll();
  clock.advance(1000);
  assert.equal(n, 0);
  assert.equal(clock.armed, 0, 'no timer may survive cancelAll');
});

test('a fired one-shot cleans itself out of pending', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  t.after('x', 10, () => {});
  clock.advance(20);
  assert.deepEqual(t.pending, []);
});

test('cancelling an unarmed name is harmless', () => {
  FR.timers(fakeClock()).cancel('nope');
});

/* -------------------------------------------------------------- clock --- */
section('FR.clock — countdowns anchored to the host, not to arrivals');

test('the host clock advances only on its tick', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  let wallMs = 1_000_000;
  const c = FR.clock(t, () => wallMs);
  c.start();
  assert.equal(c.now(), 0);
  clock.advance(1000);
  assert.equal(c.now(), 1000);
  // Wall time racing ahead (a long pause, a suspended app) moves nothing:
  // only the tick counts, so a frozen table's deadlines hold still.
  wallMs += 60_000;
  assert.equal(c.now(), 1000);
});

test('deadlineIn and left agree on the host', () => {
  const clock = fakeClock(), t = FR.timers(clock);
  const c = FR.clock(t, () => 0);
  c.start();
  const due = c.deadlineIn(11);
  assert.equal(c.left(due), 11);
  clock.advance(3500);
  assert.equal(c.left(due), 7.5);
  clock.advance(60_000);
  assert.equal(c.left(due), 0, 'left never goes negative');
});

test('a rebuilt phone lands on the same seconds as one that never dropped', () => {
  // Host runs for 10 game-seconds and issues an 11s deadline at t=4s.
  const hc = fakeClock(), t = FR.timers(hc);
  const host = FR.clock(t, () => 0); host.start();
  hc.advance(4000);
  const due = host.deadlineIn(11);
  hc.advance(6000);                                   // host now 10s; 5s left

  // The phone that never dropped saw the state at host t=10s, 2s ago.
  let wallA = 500_000;
  const a = FR.clock(null, () => wallA);
  a.see({ now: host.now() });
  wallA += 2000;
  // The rebuilt phone saw the same state a moment ago, having just been
  // handed the whole history — including the deadline issued at t=4s.
  let wallB = 900_000;
  const b = FR.clock(null, () => wallB);
  b.see({ now: host.now() });
  assert.equal(a.left(due), 3);
  assert.equal(b.left(due), 5);
  wallB += 2000;
  assert.equal(a.left(due), b.left(due), 'same state, same deadline, same seconds — whenever each arrived');
});

test('see ignores a state with no clock in it', () => {
  let wallMs = 0;
  const c = FR.clock(null, () => wallMs);
  c.see({}); c.see(null); c.see({ now: 'soon' });
  wallMs += 1000;
  assert.equal(c.now(), 1000, 'still just extrapolating from creation');
});


/* -------------------------------------------------------------------- */
console.log(results.join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
