/*
 * explore.test.mjs — does the explorer catch what it claims to?
 *
 *     node harness/explore.test.mjs
 *
 * Each test builds a tiny pure core with ONE planted defect and requires exploreTable
 * to report exactly that defect. A clean twin must pass. An explorer that walks every
 * state but checks nothing is green on every game — this is how that gets noticed.
 */
import assert from 'node:assert/strict';
import FR from '../sdk/fr-game.js';

/** Test cores show their whole state unless a test says otherwise (publicView is required). */
const defineGame = spec => FR.defineGame({ publicView: s => s, ...spec });
import { exploreTable } from './explore.mjs';

let passed = 0, failed = 0;
const results = [];
function test(name, fn) {
  try { fn(); passed++; results.push(`  ✓ ${name}`); }
  catch (e) { failed++; results.push(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); }
}

const players = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));

/** A clean race: players add 1 or 2 to a shared counter in turn; reaching 5 wins. */
function race(over = {}) {
  return defineGame({
    init: ps => ({ n: 0, seats: FR.pure.seats.startRound(FR.pure.seats.init(ps.map(p => p.id))), winner: null }),
    seats: s => s.seats,
    intents: {
      add: {
        turn: true,
        options: () => [{ k: 1 }, { k: 2 }],
        when: ctx => ctx.state.winner === null,
        step: ctx => {
          const s = ctx.state;
          s.n += ctx.msg.k;
          if (s.n >= 5) s.winner = ctx.from; else s.seats = FR.pure.seats.next(s.seats);
        }
      }
    },
    terminal: s => s.winner === null ? null : {
      winnerId: s.winner,
      standings: s.seats.order.map(id => ({ playerId: id, score: id === s.winner ? 1 : 0 }))
    },
    ...over
  });
}

function violation(core, opts = {}) {
  try { exploreTable(core, FR, { players: players(2), seed: 1, ...opts }); }
  catch (e) { return e; }
  return null;
}
function expectCaught(core, pattern, opts) {
  const e = violation(core, opts);
  assert.ok(e, 'the explorer passed a core with a planted defect');
  assert.match(e.message, pattern);
  assert.ok(Array.isArray(e.path) && e.path[0] === 'init', 'a violation carries the path from init');
}

test('a clean core passes, completely, with liveness proven', () => {
  const r = exploreTable(race(), FR, { players: players(3), seed: 1 });
  assert.equal(r.truncated, false);
  assert.equal(r.live, true);
  assert.ok(r.states > 5 && r.terminals > 0);
});

test('a bound is reported as truncated, and liveness is not claimed', () => {
  const r = exploreTable(race(), FR, { players: players(3), seed: 1, maxStates: 4 });
  assert.equal(r.truncated, true);
  assert.equal(r.live, null);
});

test('dead button: a guard that answers legalMoves and stepIntent differently', () => {
  const spec = race().spec;
  // A guard reading something outside the state (here, how often it was asked) is the
  // only way FR.defineGame's shared guards can disagree — and exactly the bug to catch.
  let calls = 0;
  const core = defineGame({ ...spec, intents: { add: { ...spec.intents.add, when: ctx => ctx.state.winner === null && (++calls % 2 === 1) } } });
  expectCaught(core, /dead button|not deterministic/);
});

test('mutation: a step that writes into the state it was given', () => {
  let leak = null;
  const spec = race().spec;
  const core = defineGame({ ...spec, publicView: s => { s.peeked = true; return { n: s.n }; } });
  void leak;
  expectCaught(core, /mutated/);
});

test('non-determinism: a step that reads Math.random', () => {
  const spec = race().spec;
  const core = defineGame({ ...spec, intents: { add: { ...spec.intents.add, step: ctx => { spec.intents.add.step(ctx); ctx.state.noise = Math.random(); } } } });
  expectCaught(core, /not deterministic/);
});

test('not plain data: undefined or NaN in the state', () => {
  const spec = race().spec;
  expectCaught(defineGame({ ...spec, init: ps => ({ ...spec.init(ps), bad: NaN }) }), /JSON round trip/);
});

test('stuck: not over, no moves, no timers', () => {
  const spec = race().spec;
  // Whoever reaches 4 or more passes the turn to nobody.
  const core = defineGame({ ...spec, intents: { add: { ...spec.intents.add, step: ctx => {
    const s = ctx.state; s.n += ctx.msg.k;
    if (s.n === 4) s.seats = { ...s.seats, idx: -1 }; else if (s.n >= 5) s.winner = ctx.from; else s.seats = FR.pure.seats.next(s.seats);
  } } } });
  expectCaught(core, /stuck/);
});

test('never finishes: a loop with moves but no way out', () => {
  const spec = race().spec;
  // The counter wraps at 4, so 5 is unreachable — moves forever, no ending.
  const core = defineGame({ ...spec, intents: { add: { ...spec.intents.add, step: ctx => {
    const s = ctx.state; s.n = (s.n + ctx.msg.k) % 4; s.seats = FR.pure.seats.next(s.seats);
  } } } });
  expectCaught(core, /can never finish/);
});

test('bad ending: standings that miss a seat', () => {
  const spec = race().spec;
  const core = defineGame({ ...spec, terminal: s => s.winner === null ? null : { winnerId: s.winner, standings: [{ playerId: s.winner }] } });
  expectCaught(core, /rank every seat/);
});

test('an ended game that still offers moves is flagged; the guarded twin passes', () => {
  const mk = guard => defineGame({
    init: () => ({ n: 0 }),
    players: () => ['p0', 'p1'],
    intents: { go: { ...(guard ? { when: ctx => ctx.state.n < 2 } : {}), step: ctx => { ctx.state.n++; } } },
    terminal: s => s.n >= 2 ? { winnerId: null, standings: [{ playerId: 'p0' }, { playerId: 'p1' }] } : null
  });
  expectCaught(mk(false), /game is over but legalMoves/);
  assert.equal(violation(mk(true)), null);
});

test('team standings: a {teamId} row ranks its members; a missing team is flagged', () => {
  const teams = [{ id: 't0' }, { id: 't1' }];
  const seated = players(4).map((p, i) => ({ ...p, teamId: teams[i % 2].id }));
  const mk = rows => defineGame({
    init: () => ({ done: false }),
    players: () => seated.map(p => p.id),
    intents: { end: { host: true, when: ctx => !ctx.state.done, step: ctx => { ctx.state.done = true; } } },
    terminal: s => s.done ? { winnerId: 't1', standings: rows } : null
  });
  const ok = exploreTable(mk([{ teamId: 't1', score: 2 }, { teamId: 't0', score: 1 }]), FR, { players: seated, seed: 1, teams });
  assert.equal(ok.live, true);
  expectCaught(mk([{ teamId: 't1', score: 2 }]), /rank every seat once — missing \[p0,p2\]/, { players: seated, teams });
  expectCaught(mk([{ teamId: 't1' }, { teamId: 't9' }]), /team t9, which is not at the table/, { players: seated, teams });
});

test('the bundle invariant runs on every state and its message is reported', () => {
  expectCaught(race(), /counter passed 4/, { hooks: { invariant: s => s.n > 4 && s.winner === null ? 'counter passed 4 with no winner' : (s.n === 4 ? 'counter passed 4' : null) } });
});

test('timers fire in FR.mountGame order, a key change re-arms, and a clock core sees 250ms ticks', () => {
  // Phase a arms 'x' at 1000ms (keyed on k); a tick at 300ms bumps k once, re-arming x
  // to 1300ms. Game time is FR.clock's: 300 → 250, 1300 → 1250.
  const fired = [];
  const core = defineGame({
    useClock: true,
    init: () => ({ k: 0, done: false }),
    players: () => ['p0'],
    timers: s => s.done ? {} : { x: { key: s.k, delayMs: 1000 }, ...(s.k === 0 ? { tick: 300 } : {}) },
    onTimer: ctx => { fired.push([ctx.name, ctx.now]); if (ctx.name === 'tick') ctx.state.k = 1; else ctx.state.done = true; },
    publicView: s => ({ k: s.k }),
    terminal: s => s.done ? { winnerId: null, standings: [{ playerId: 'p0' }] } : null
  });
  exploreTable(core, FR, { players: players(1), seed: 1 });
  const uniq = [...new Set(fired.map(f => f.join('@')))];
  assert.deepEqual(uniq, ['tick@250', 'x@1250'], `fired ${uniq}`);
});

test('a core without useClock sees the clock exactly as a real table does: never moving', () => {
  // Reads meta.now without declaring useClock. On a phone the host clock never starts,
  // so `now > 0` is never true and the game can't end — the explorer must say so.
  const core = defineGame({
    init: () => ({ phase: 'a' }),
    players: () => ['p0', 'p1'],
    intents: { go: { when: c => c.state.phase === 'b' && c.now > 0, step: c => { c.state.phase = 'done'; } } },
    timers: s => s.phase === 'a' ? { t: 1000 } : {},
    onTimer: c => { c.state.phase = 'b'; },
    terminal: s => s.phase === 'done' ? { winnerId: 'p0', standings: [{ playerId: 'p0' }, { playerId: 'p1' }] } : null
  });
  expectCaught(core, /stuck/);
});

test('a clock core that keeps absolute time outside the clock fields is flagged', () => {
  const mk = field => defineGame({
    useClock: true,
    init: () => ({ phase: 'go', [field]: null }),
    players: () => ['p0', 'p1'],
    intents: { start: { when: c => c.state[field] === null, step: c => { c.state[field] = c.now + 2000; } } },
    timers: s => s[field] !== null && s.phase === 'go' ? { tick: 250 } : {},
    onTimer: c => { if (c.now >= c.state[field]) c.state.phase = 'over'; c.state.tock = (c.state.tock || 0) + 1; },
    publicView: (s, m) => ({ phase: s.phase, now: m.now, [field]: s[field] }),
    terminal: s => s.phase === 'over' ? { winnerId: null, standings: [{ playerId: 'p0' }, { playerId: 'p1' }] } : null
  });
  expectCaught(mk('stopAt'), /clock reading moves|absolute time/);
  // The same core with the deadline named as the contract says walks to completion.
  const ok = exploreTable(defineGame({ ...mk('turnEnds').spec, onTimer: c => { if (c.now >= c.state.turnEnds) c.state.phase = 'over'; } }), FR, { players: players(2), seed: 1 });
  assert.equal(ok.truncated, false, 'relative clock fields let a timed game finish its walk');
});

test('random whole games reach the endings a bounded walk never sees', () => {
  // Counting to 60 one or two at a time: far too deep for a 50-state walk, and the
  // last step plants a bad ending only a full game reaches.
  const deep = goal => defineGame({ ...race().spec,
    intents: { add: { ...race().spec.intents.add, step: ctx => {
      const s = ctx.state; s.n += ctx.msg.k;
      if (s.n >= goal) s.winner = ctx.from; else s.seats = FR.pure.seats.next(s.seats);
    } } },
    terminal: s => s.winner === null ? null : { winnerId: s.winner, standings: [{ playerId: s.winner }] } });
  const bounded = exploreTable(deep(60), FR, { players: players(2), seed: 1, maxStates: 50 });
  assert.equal(bounded.terminals, 0, 'the bounded walk alone never sees an ending');
  expectCaught(deep(60), /rank every seat/, { maxStates: 50, walks: 3 });
});

test('a random game that never ends is reported', () => {
  const spec = race().spec;
  const core = defineGame({ ...spec, intents: { add: { ...spec.intents.add, step: ctx => {
    const s = ctx.state; s.n = (s.n + ctx.msg.k) % 4; s.seats = FR.pure.seats.next(s.seats);
  } } } });
  expectCaught(core, /random game ran 200 steps without ending/, { maxStates: 3, walks: 1, walkSteps: 200 });
});

test('a core with no roster at all is flagged: anyone could send it intents', () => {
  const spec = race().spec;
  const core = defineGame({ ...spec, seats: undefined, intents: { add: { ...spec.intents.add, turn: false } } });
  expectCaught(core, /declares no roster/);
});

test('a hidden intent without a hiddenMoves hook is a setup error, not a silenced stuck check', () => {
  const spec = race().spec;
  const core = defineGame({ ...spec, intents: { ...spec.intents, say: { hidden: true, step: () => {} } } });
  assert.throws(() => exploreTable(core, FR, { players: players(2), seed: 1 }), /hiddenMoves/);
});

test('a core that listens for a TV is explored with the TV coming and going', () => {
  const core = defineGame({ ...race().spec, onScreensChange: (s, count) => { s.tv = count; },
    publicView: s => ({ n: s.n, tv: s.tv || 0 }) });
  expectCaught(core, /TV on/, { hooks: { invariant: s => s.tv ? 'TV on' : null } });
});

test('an effect addressed to someone not at the table is caught', () => {
  const spec = race().spec;
  const mk = to => defineGame({ ...spec, intents: { add: { ...spec.intents.add, step: ctx => { spec.intents.add.step(ctx); return { state: ctx.state, effects: [{ to, feel: 'gain' }] }; } } } });
  expectCaught(mk('p9'), /addressed to "p9", who is not at the table/);
  assert.equal(violation(mk(['p0', 'p1'])), null);
  assert.equal(violation(mk('all')), null);
});

console.log(results.join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
