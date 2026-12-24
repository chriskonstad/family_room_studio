/*
 * Tests for the functional-core half of fr-game.js: FR.pure, FR.defineGame, FR.mountGame.
 *
 *     node tools/sdk/fr-core.test.mjs
 *
 * Three kinds of test.
 *
 * PROPERTIES: FR.pure.deck and FR.pure.seats under long random sequences of
 * operations from a seeded generator keep their invariants at every step — cards are
 * conserved, the current seat is always active or nobody, the out list and statuses
 * agree, the dealer never points at a knocked-out seat. (They were proven op-for-op
 * identical to the mutable FR.deck / FR.seats they replaced before those were removed;
 * the worked edge cases live in fr-game.test.mjs.)
 *
 * PURITY: no FR.pure helper and no core step ever mutates its input. A core is only
 * model-checkable (tools/tla, BFS over states) if a step is a function of its input.
 *
 * SHELL: FR.mountGame on a fake Table — the ordering FRRunner.tla assumes (private
 * views before the public one, endGame once, no timer left armed after the end, a
 * refused intent sends nothing), checked against the real implementation.
 */
import assert from 'node:assert/strict';
import FR from './fr-game.js';

/** Test cores show their whole state unless a test says otherwise (publicView is required). */
const defineGame = spec => FR.defineGame({ publicView: s => s, ...spec });

let passed = 0, failed = 0;
const results = [];
function test(name, fn) {
  try { fn(); passed++; results.push(`  ✓ ${name}`); }
  catch (e) { failed++; results.push(`  ✗ ${name}\n      ${e.message.split('\n')[0]}`); }
}
function section(name) { results.push(`\n${name}`); }

const snap = v => JSON.stringify(v);

/* ---------------------------------------------------------- pure json --- */
section('FR.pure.clone / equal');

test('clone is deep and independent', () => {
  const a = { x: [1, { y: 2 }], z: null };
  const b = FR.pure.clone(a);
  assert.deepEqual(b, a);
  b.x[1].y = 99;
  assert.equal(a.x[1].y, 2);
});

test('equal ignores key order, distinguishes arrays from objects', () => {
  assert.ok(FR.pure.equal({ a: 1, b: [2, 3] }, { b: [2, 3], a: 1 }));
  assert.ok(!FR.pure.equal([], {}));
  assert.ok(!FR.pure.equal({ a: 1 }, { a: 1, b: undefined }));
  assert.ok(!FR.pure.equal([1, 2], [2, 1]));
  assert.ok(FR.pure.equal(NaN, NaN));
});

/* ---------------------------------------------------------- pure deck --- */
section('FR.pure.deck — invariants under random ops, never mutates');

test('random op sequences keep the counters honest across 300 seeds', () => {
  const P = FR.pure.deck;
  for (let seed = 1; seed <= 300; seed++) {
    const pick = FR.rng(seed * 7919), r = FR.rng(seed);
    const cards = Array.from({ length: 1 + pick.int(12) }, (_, i) => ({ c: i }));
    let d = P.init(cards, r), held = [], nextNew = 100, total = cards.length, drawn = 0;
    for (let step = 0; step < 60; step++) {
      const before = snap(d);
      const op = pick.int(6);
      let next = d, got = [];
      if (op === 0) { const x = P.draw(d, r); next = x.deck; if (x.card !== undefined) got = [x.card]; }
      else if (op === 1) { const x = P.drawMany(d, pick.int(4), r); next = x.deck; got = x.cards; }
      else if (op === 2) { const x = P.peek(d, r); next = x.deck; assert.deepEqual(P.draw(next, r).card, x.card, `seed ${seed} step ${step}: peek is not the next draw`); }
      else if (op === 3 && held.length) next = P.discard(d, held.splice(pick.int(held.length), 1)[0]);
      else if (op === 4) next = P.reshuffle(d, r);
      else if (op === 5 && pick.int(4) === 0) { next = P.add(d, [{ c: nextNew++ }], r); total++; }
      assert.equal(snap(d), before, `seed ${seed} step ${step} op ${op}: input mutated`);
      d = next; held.push(...got); drawn += got.length;
      const where = `seed ${seed} step ${step} op ${op}`;
      assert.equal(P.left(d) + P.discarded(d) + held.length, total, `${where}: a card was lost or made up`);
      assert.equal(P.drawn(d), drawn, `${where}: drawn count`);
      assert.equal(P.exhausted(d), P.left(d) + P.discarded(d) === 0, `${where}: exhausted`);
      if (got.length === 0 && (op === 0)) assert.equal(P.left(d) + P.discarded(d), 0, `${where}: a draw came up empty with cards left`);
    }
  }
});

test('no deck op mutates the deck it was given', () => {
  const P = FR.pure.deck;
  const r = FR.rng(3);
  let d = P.init([1, 2, 3, 4], r);
  d = P.discard(P.draw(d, r).deck, 9);
  const ops = [
    x => P.draw(x, FR.rng(1)), x => P.drawMany(x, 3, FR.rng(1)), x => P.peek(x, FR.rng(1)),
    x => P.discard(x, 5), x => P.reshuffle(x, FR.rng(1)), x => P.add(x, [7], FR.rng(1))
  ];
  for (const op of ops) {
    const before = snap(d);
    op(d);
    assert.equal(snap(d), before, `${op} mutated its input`);
  }
});

test('card conservation: draw + discard + hands is always the starting multiset', () => {
  const P = FR.pure.deck;
  const r = FR.rng(11), pick = FR.rng(12);
  let d = P.init([0, 1, 2, 3, 4, 5, 6, 7], r);
  const hand = [];
  for (let i = 0; i < 500; i++) {
    if (pick.int(2) && hand.length) d = P.discard(d, hand.splice(pick.int(hand.length), 1)[0]);
    else { const s = P.draw(d, r); d = s.deck; if (s.card !== undefined) hand.push(s.card); }
    const all = [...d.draw, ...d.discard, ...hand].sort((x, y) => x - y);
    assert.deepEqual(all, [0, 1, 2, 3, 4, 5, 6, 7], `step ${i}`);
  }
});

test('rng.state() resumes the exact stream — how a pure core carries its randomness', () => {
  const a = FR.rng(42);
  for (let i = 0; i < 17; i++) a();
  const b = FR.rng(a.state());
  for (let i = 0; i < 50; i++) assert.equal(b(), a());
});

/* --------------------------------------------------------- pure seats --- */
section('FR.pure.seats — invariants under random ops, never mutates');

test('random op sequences keep seats consistent across 500 seeds', () => {
  const P = FR.pure.seats;
  const statuses = ['busted', 'stayed', 'out', 'active'];
  for (let seed = 1; seed <= 500; seed++) {
    const pick = FR.rng(seed);
    const ids = Array.from({ length: 1 + pick.int(6) }, (_, i) => 'p' + i);
    const anyId = () => pick.int(5) === 0 ? 'ghost' : ids[pick.int(ids.length)];
    let st = P.init(ids);
    for (let step = 0; step < 80; step++) {
      const before = snap(st);
      const op = pick.int(5);
      let next;
      if (op === 0) next = P.eliminate(st, anyId());
      else if (op === 1) next = P.setStatus(st, anyId(), statuses[pick.int(statuses.length)]);
      else if (op === 2) next = P.startRound(st, pick.int(2) === 1);
      else if (op === 3) next = P.next(st);
      else next = P.moveTo(st, anyId());
      const where = `seed ${seed} step ${step} op ${op}`;
      assert.equal(snap(st), before, `${where}: input mutated`);
      const wasOut = P.out(st);
      st = next;
      assert.deepEqual(P.all(st), ids, `${where}: seat order changed`);
      assert.deepEqual(P.out(st).slice(0, wasOut.length), wasOut, `${where}: the out list is append-only`);
      assert.deepEqual([...P.out(st)].sort(), ids.filter(id => P.status(st, id) === 'out').sort(), `${where}: out list and statuses disagree`);
      assert.equal(new Set(P.out(st)).size, P.out(st).length, `${where}: someone is out twice`);
      assert.deepEqual(P.remaining(st), ids.filter(id => P.status(st, id) !== 'out'), `${where}: remaining`);
      assert.deepEqual(P.active(st), ids.filter(id => P.isActive(st, id)), `${where}: active`);
      const cur = P.current(st);
      assert.ok(cur === null || P.isActive(st, cur), `${where}: current ${cur} is not active`);
      const dealer = P.dealer(st);
      assert.ok(dealer === null ? P.remaining(st).length === 0 : P.status(st, dealer) !== 'out', `${where}: dealer ${dealer} is knocked out`);
      assert.equal(P.survivor(st), P.remaining(st).length === 1 ? P.remaining(st)[0] : null, `${where}: survivor`);
      assert.equal(P.status(st, 'ghost'), 'out', `${where}: a stranger got a seat`);
    }
  }
});

test('FR.standings.byElimination ranks pure seats: survivor, then last out first', () => {
  let st = FR.pure.seats.init(['a', 'b', 'c']);
  st = FR.pure.seats.eliminate(FR.pure.seats.eliminate(st, 'b'), 'a');
  assert.deepEqual(FR.standings.byElimination(st).standings.map(r => r.playerId), ['c', 'a', 'b']);
  assert.equal(FR.standings.byElimination(st).winnerId, 'c');
});

/* --------------------------------------------------------- defineGame --- */
test('a core must say what everyone may see: no publicView is refused, not defaulted to the whole state', () => {
  assert.throws(() => FR.defineGame({ init: () => ({ secret: 'hole cards' }) }), /publicView/);
});

section('FR.defineGame — guards in a fixed order, steps never mutate');

/** A small but complete turn game: pass the token, a host-only reset, a guarded pick. */
function tokenCore(extra = {}) {
  return defineGame({
    id: 'token',
    init: (players, seed) => ({
      phase: 'play', seats: FR.pure.seats.startRound(FR.pure.seats.init(players.map(p => p.id || p))),
      n: 0, picks: {}, seed, hold: false
    }),
    phase: s => s.phase,
    frozen: s => s.hold,
    seats: s => s.seats,
    intents: {
      pass: { phase: 'play', turn: true, step: ({ state }) => { state.n++; state.seats = FR.pure.seats.next(state.seats); } },
      pick: {
        phase: 'play',
        options: () => [1, 2, 3].map(v => ({ v })),
        when: ({ state, msg }) => msg.v !== state.n % 3 + 1,
        step: ({ state, from, msg }) => ({ state: { ...state, picks: { ...state.picks, [from]: msg.v } }, effects: [{ type: 'sound', sound: 'pick' }] })
      },
      reset: { host: true, step: ({ state }) => { state.n = 0; } },
      end: { phase: 'play', step: ({ state }) => ({ ...state, phase: 'over' }) },
      secret: { hidden: true, step: ({ state }) => state }
    },
    terminal: s => s.phase === 'over' ? { winnerId: null, standings: [] } : null,
    ...extra
  });
}
const PLAYERS = [{ id: 'p0' }, { id: 'p1' }, { id: 'p2' }];
const META = { hostId: 'p0' };

test('guard order: unknown → busy → not-seated → not-host → phase → turn → when', () => {
  const core = tokenCore();
  const s = core.init(PLAYERS, 1, META);
  assert.equal(core.stepIntent(s, 'p0', { t: 'nope' }, META).why, 'unknown');
  assert.equal(core.stepIntent({ ...s, hold: true }, 'p0', { t: 'pass' }, META).why, 'busy');
  assert.equal(core.stepIntent(s, 'zed', { t: 'pass' }, META).why, 'not-seated');
  assert.equal(core.stepIntent(s, 'p1', { t: 'reset' }, META).why, 'not-host');
  assert.equal(core.stepIntent({ ...s, phase: 'over' }, 'p0', { t: 'pass' }, META).why, 'phase');
  assert.equal(core.stepIntent(s, 'p1', { t: 'pass' }, META).why, 'turn');
  assert.equal(core.stepIntent(s, 'p1', { t: 'pick', v: 1 }, META).why, 'when');
  assert.ok(core.stepIntent(s, 'p0', { t: 'pass' }, META).accepted);
});

test('a refused intent returns the very same state; an accepted one never mutates its input', () => {
  const core = tokenCore();
  const pick = FR.rng(5);
  let s = core.init(PLAYERS, 1, META);
  const names = ['pass', 'pick', 'reset', 'nope', 'secret'];
  for (let i = 0; i < 2000; i++) {
    const from = ['p0', 'p1', 'p2', 'zed'][pick.int(4)];
    const msg = { t: names[pick.int(names.length)], v: pick.int(4) };
    const before = snap(s);
    const res = core.stepIntent(s, from, msg, META);
    assert.equal(snap(s), before, `step ${i} mutated its input`);
    if (!res.accepted) assert.equal(res.state, s, `refusal at ${i} must hand back the same state`);
    else s = res.state;
  }
});

test('three step return forms: mutate the draft, return a state, return { state, effects }', () => {
  const core = tokenCore();
  const s = core.init(PLAYERS, 1, META);
  const a = core.stepIntent(s, 'p0', { t: 'pass' }, META);
  assert.equal(a.state.n, 1); assert.deepEqual(a.effects, []);
  const b = core.stepIntent(s, 'p0', { t: 'end' }, META);
  assert.equal(b.state.phase, 'over');
  const c = core.stepIntent(s, 'p2', { t: 'pick', v: 2 }, META);
  assert.deepEqual(c.state.picks, { p2: 2 });
  assert.deepEqual(c.effects, [{ type: 'sound', sound: 'pick' }]);
});

test('legalMoves is exactly the set of non-hidden option messages stepIntent accepts', () => {
  const core = tokenCore();
  const pick = FR.rng(9);
  let s = core.init(PLAYERS, 1, META);
  const candidates = [{ t: 'pass' }, { t: 'reset' }, { t: 'end' }, ...[1, 2, 3].map(v => ({ t: 'pick', v }))];
  for (let i = 0; i < 300; i++) {
    for (const p of ['p0', 'p1', 'p2', 'zed']) {
      const legal = core.legalMoves(s, p, META).map(snap).sort();
      const accepted = candidates.filter(m => core.stepIntent(s, p, m, META).accepted).map(snap).sort();
      assert.deepEqual(legal, accepted, `step ${i} player ${p}`);
    }
    const moves = core.legalMoves(s, ['p0', 'p1', 'p2'][pick.int(3)], META).filter(m => m.t !== 'end');
    if (moves.length) s = core.stepIntent(s, 'p0', moves[0], META).state;
    if (pick.int(7) === 0) s = { ...s, hold: !s.hold };
  }
});

test('timers normalize: number, {delayMs,key}, {ms}, falsy dropped, negatives clamp to 0', () => {
  const core = tokenCore({ timers: () => ({ a: 500, b: { delayMs: 10, key: 7 }, c: { ms: -4 }, d: null, e: false }) });
  assert.deepEqual(core.timers({}), { a: { key: 'a', delayMs: 500 }, b: { key: 7, delayMs: 10 }, c: { key: 'c', delayMs: 0 } });
});

test('stepTimer refuses a timer the state does not arm, and never mutates', () => {
  const core = tokenCore({
    timers: s => s.hold ? { release: 100 } : {},
    onTimer: ({ state }) => { state.hold = false; }
  });
  const s = core.init(PLAYERS, 1, META);
  assert.equal(core.stepTimer(s, 'release', META).why, 'not-armed');
  const held = { ...s, hold: true };
  const before = snap(held);
  const r = core.stepTimer(held, 'release', META);
  assert.ok(r.accepted); assert.equal(r.state.hold, false); assert.equal(snap(held), before);
});

test('init is deterministic in (players, seed) and isolated from the caller\'s array', () => {
  const core = tokenCore();
  const players = FR.pure.clone(PLAYERS);
  const a = core.init(players, 77, META), b = core.init(FR.pure.clone(PLAYERS), 77, META);
  assert.deepEqual(a, b);
  a.seats.order.push('x');
  assert.equal(players.length, 3);
});

/* ---------------------------------------------------------- mountGame --- */
section('FR.mountGame — the shell ordering FRRunner.tla assumes');

function fakeClock() {
  let now = 0, seq = 0;
  const jobs = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn, every: 0 }); return id; },
    clearTimeout: id => jobs.delete(id),
    setInterval: (fn, ms) => { const id = ++seq; jobs.set(id, { at: now + ms, fn, every: ms }); return id; },
    clearInterval: id => jobs.delete(id),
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
    get now() { return now; },
    get armed() { return jobs.size; }
  };
}

function fakeHostTable() {
  const wire = [];
  let onStart, onMessage;
  const T = {
    isHost: true, me: { id: 'p0' }, players: PLAYERS, seed: 3, screens: null,
    onStart: cb => { onStart = cb; }, onMessage: cb => { onMessage = cb; }, onScreensChange: () => {},
    sendTo: (to, payload) => wire.push({ k: 'sendTo', to, payload }),
    broadcast: payload => wire.push({ k: 'broadcast', payload }),
    endGame: result => wire.push({ k: 'endGame', result }),
    sound: () => {}
  };
  return { T, wire, start: () => onStart(PLAYERS), send: (from, msg) => onMessage(from, msg) };
}

/** Holding core: an intent may enter a timed hold; a private counter per player. */
const holdCore = () => defineGame({
  init: players => ({ phase: 'play', rev: 0, mine: Object.fromEntries(players.map(p => [p.id, 0])) }),
  phase: s => s.phase,
  frozen: s => s.phase === 'hold',
  players: () => ['p0', 'p1', 'p2'],
  intents: {
    act: { phase: 'play', step: ({ state, from, msg }) => {
      state.rev++; state.mine[from] = state.rev;
      if (msg.hold) state.phase = 'hold'; else if (msg.win) state.phase = 'over';
    } }
  },
  timers: s => s.phase === 'hold' ? { release: { key: s.rev, delayMs: 500 } } : {},
  onTimer: ({ state }) => { state.rev++; state.phase = 'play'; },
  publicView: s => ({ phase: s.phase, rev: s.rev }),
  privateView: (s, pid) => ({ mine: s.mine[pid] }),
  terminal: s => s.phase === 'over' ? { winnerId: 'p1', standings: [] } : null
});

test('every sync sends changed private views before the public state', () => {
  const clock = fakeClock(), h = fakeHostTable();
  FR.mountGame(holdCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  h.send('p1', { t: 'act' });
  const kinds = h.wire.map(w => w.k === 'sendTo' ? 'priv:' + w.to : w.k);
  assert.deepEqual(kinds, ['priv:p1', 'priv:p2', 'broadcast', 'priv:p1', 'broadcast']);
});

test('the host\'s own private view is never put on the wire', () => {
  const clock = fakeClock(), h = fakeHostTable();
  let hostPriv = null;
  FR.mountGame(holdCore(), h.T, { onPrivate: p => { hostPriv = p; } }, { timers: FR.timers(clock) });
  h.start();
  h.send('p0', { t: 'act' });
  assert.ok(!h.wire.some(w => w.k === 'sendTo' && w.to === 'p0'));
  assert.deepEqual(hostPriv, { mine: 1 });
});

test('a refused intent sends nothing and is counted', () => {
  const clock = fakeClock(), h = fakeHostTable();
  const m = FR.mountGame(holdCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  h.send('p1', { t: 'act', hold: true });
  const n = h.wire.length;
  h.send('p2', { t: 'act' });          // frozen: busy
  h.send('p2', { t: 'bogus' });        // unknown
  h.send('zed', { t: 'act' });         // unknown after hold ends? still busy here
  assert.equal(h.wire.length, n);
  assert.equal(m.hostTable.refusedTotal, 3);
  assert.deepEqual(m.hostTable.rejected.map(r => r.why), ['busy', 'unknown', 'busy']);
});

test('declarative timer arms on hold, fires once, and is gone after it fires', () => {
  const clock = fakeClock(), h = fakeHostTable();
  const m = FR.mountGame(holdCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  assert.equal(clock.armed, 0);
  h.send('p1', { t: 'act', hold: true });
  assert.equal(clock.armed, 1);
  clock.advance(499);
  assert.equal(m.getState().phase, 'hold');
  clock.advance(1);
  assert.equal(m.getState().phase, 'play');
  assert.equal(m.getState().rev, 2);
  assert.equal(clock.armed, 0);
  clock.advance(5000);
  assert.equal(m.getState().rev, 2, 'a fired timer must not fire again');
});

test('endGame fires exactly once and leaves no timer armed', () => {
  const clock = fakeClock(), h = fakeHostTable();
  const core = defineGame({ ...holdCore().spec, clockStreamMs: s => s.phase === 'play' ? 250 : 0 });
  const timers = FR.timers(clock);
  FR.mountGame(core, h.T, {}, { timers });
  h.start();
  assert.deepEqual(timers.pending.sort(), ['fr.clock', 'fr:clockStream'], 'game clock and state stream both run');
  h.send('p1', { t: 'act', win: true });
  h.send('p1', { t: 'act', win: true });
  clock.advance(10000);
  assert.equal(h.wire.filter(w => w.k === 'endGame').length, 1);
  assert.equal(clock.armed, 0);
});

test('a tap after the end is refused and counted — a live control on the results screen is visible', () => {
  const clock = fakeClock(), h = fakeHostTable();
  const m = FR.mountGame(holdCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  h.send('p1', { t: 'act', win: true });
  const before = m.hostTable.refusedTotal, wire = h.wire.length;
  h.send('p2', { t: 'act' });
  assert.equal(m.hostTable.refusedTotal, before + 1);
  assert.equal(m.hostTable.rejected.at(-1).why, 'ended');
  assert.equal(h.wire.length, wire, 'and nothing is sent');
});

test('with the clock running, an intent that changes nothing public broadcasts nothing — tick or no tick', () => {
  // `nudge` changes only a private counter. Whether the host clock ticked just before it
  // must not decide whether a broadcast happens (the pause-twin comparison relies on it).
  const core = defineGame({ ...holdCore().spec, useClock: true,
    intents: { ...holdCore().spec.intents, nudge: { step: ({ state, from }) => { state.mine[from]++; } } },
    publicView: (s, m) => ({ phase: s.phase, rev: s.rev, now: m.now }),
    privateView: (s, id) => ({ mine: s.mine[id] }) });
  for (const tickFirst of [false, true]) {
    const clock = fakeClock(), h = fakeHostTable();
    FR.mountGame(core, h.T, {}, { timers: FR.timers(clock), timerClock: clock });
    h.start();
    if (tickFirst) clock.advance(250);
    const n = h.wire.filter(w => w.k === 'broadcast').length;
    h.send('p1', { t: 'nudge' });
    assert.equal(h.wire.filter(w => w.k === 'broadcast').length, n, `tickFirst=${tickFirst}: a now-only change was broadcast`);
    assert.ok(h.wire.some(w => w.k === 'sendTo' && w.to === 'p1' && w.payload.p.mine === 1), 'the private change still goes out');
  }
});

test('a key change re-arms a timer; an unchanged key leaves the countdown running', () => {
  const clock = fakeClock(), h = fakeHostTable();
  let fired = 0;
  const core = defineGame({
    init: () => ({ k: 0, poke: 0 }),
    intents: { poke: { step: ({ state }) => { state.poke++; } }, rekey: { step: ({ state }) => { state.k++; } } },
    timers: s => ({ t: { key: s.k, delayMs: 1000 } }),
    onTimer: ({ state }) => { fired++; state.k += 100; }
  });
  FR.mountGame(core, h.T, {}, { timers: FR.timers(clock) });
  h.start();
  clock.advance(600);
  h.send('p1', { t: 'poke' });       // same key: countdown keeps going
  clock.advance(400);
  assert.equal(fired, 1, 'unchanged key must not restart the countdown');
  clock.advance(600);
  h.send('p1', { t: 'rekey' });      // new key: restarts
  clock.advance(400);
  assert.equal(fired, 1);
  clock.advance(600);
  assert.equal(fired, 2);
});

test('a client renders state and private views, and a tick-only state is flagged', () => {
  let onMessage;
  const T = { isHost: false, me: { id: 'p1' }, players: PLAYERS, onStart: () => {}, onMessage: cb => { onMessage = cb; } };
  const seen = [];
  FR.mountGame(holdCore(), T, { onState: (pub, priv, ctx) => seen.push({ pub, priv, tick: ctx.isTickOnly }) });
  onMessage('p0', { t: 'private', p: { mine: 0 } });
  onMessage('p0', { t: 'state', s: { rev: 1, now: 10 } });
  onMessage('p0', { t: 'state', s: { rev: 1, now: 20 } });
  onMessage('p0', { t: 'private', p: { mine: 2 } });
  assert.deepEqual(seen, [
    { pub: { rev: 1, now: 10 }, priv: { mine: 0 }, tick: false },
    { pub: { rev: 1, now: 20 }, priv: { mine: 0 }, tick: true },
    { pub: { rev: 1, now: 20 }, priv: { mine: 2 }, tick: false }
  ]);
});

/* ------------------------------------------------------------ effects --- */
section('effects — addressed, delivered with the state, muted on replay');

/** A core whose `ping` intent changes NOTHING visible and returns effects. */
const fxCore = () => defineGame({ ...holdCore().spec,
  intents: { ...holdCore().spec.intents,
    ping: { step: ({ state, from, msg }) => ({ state, effects: msg.fx }) } } });

test('an effect for everyone rides a broadcast even when the public view is unchanged', () => {
  const clock = fakeClock(), h = fakeHostTable(), felt = [];
  h.T.feel = (name, o) => felt.push([name, o.mine]);
  FR.mountGame(fxCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  const n = h.wire.length;
  h.send('p1', { t: 'ping', fx: [{ to: 'all', feel: 'boom' }] });
  const sent = h.wire.slice(n);
  assert.equal(sent.length, 1, `exactly one message: ${JSON.stringify(sent)}`);
  assert.equal(sent[0].k, 'broadcast');
  assert.deepEqual(sent[0].payload.fx, [{ to: 'all', feel: 'boom' }]);
  assert.deepEqual(felt, [['boom', false]], 'the host\'s own player feels it too, not as "mine"');
});

test('an effect for one player goes to that phone alone, with its current private view', () => {
  const clock = fakeClock(), h = fakeHostTable(), felt = [];
  h.T.feel = (name) => felt.push(name);
  FR.mountGame(fxCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  const n = h.wire.length;
  h.send('p0', { t: 'ping', fx: [{ to: 'p2', feel: 'arrive' }, { to: ['p1', 'p0'], sound: 'ding' }] });
  const sent = h.wire.slice(n);
  assert.deepEqual(sent.map(w => [w.k, w.to]), [['sendTo', 'p1'], ['sendTo', 'p2']], 'no broadcast: nothing public');
  assert.deepEqual(sent.find(w => w.to === 'p2').payload, { t: 'private', p: { mine: 0 }, fx: [{ to: 'p2', feel: 'arrive' }] });
  assert.deepEqual(sent.find(w => w.to === 'p1').payload.fx, [{ to: ['p1', 'p0'], sound: 'ding' }]);
  assert.deepEqual(felt, [], 'p2\'s effect is not felt on the host');
});

test('saveState stays on the host and never goes on the wire', () => {
  const clock = fakeClock(), h = fakeHostTable(); let saved = null;
  h.T.saveState = v => { saved = v; };
  FR.mountGame(fxCore(), h.T, {}, { timers: FR.timers(clock) });
  h.start();
  const n = h.wire.length;
  h.send('p1', { t: 'ping', fx: [{ saveState: { best: 3 } }] });
  assert.deepEqual(saved, { best: 3 });
  assert.equal(h.wire.length, n);
});

test('a phone plays what is addressed to it, live — and nothing during a muted replay', () => {
  let onMessage;
  const played = [];
  const T = { isHost: false, me: { id: 'p1' }, players: PLAYERS, onStart: () => {}, onMessage: cb => { onMessage = cb; } };
  FR.mountGame(holdCore(), T, { onState: () => {}, onEffect: (e, ctx) => played.push([e.feel, ctx.mine]) });
  globalThis.__frReplaying = true;
  onMessage('p0', { t: 'state', s: { rev: 1 }, fx: [{ to: 'all', feel: 'old' }] });
  globalThis.__frReplaying = false;
  onMessage('p0', { t: 'state', s: { rev: 2 }, fx: [{ to: 'all', feel: 'bang' }, { to: 'screen', feel: 'tv-only' }] });
  onMessage('p0', { t: 'private', p: null, fx: [{ to: 'p1', feel: 'yours' }] });
  assert.deepEqual(played, [['bang', false], ['yours', true]]);
});

section('FR.mountGame — the host\'s game survives its page');

/** Mount `core` with a native shell behind it: returns the saved checkpoint too. */
function mountWithShell(core, clock, restore, ui = {}) {
  const h = fakeHostTable();
  let saved = null;
  globalThis.__frGameNow = () => clock.now;
  globalThis.__frShell = { restore: restore ? JSON.parse(JSON.stringify(restore)) : null, checkpoint: cp => { saved = JSON.parse(JSON.stringify(cp)); } };
  let m;
  try { m = FR.mountGame(core, h.T, ui, { timers: FR.timers(clock) }); } finally { delete globalThis.__frShell; }
  h.start();
  return { h, m, saved: () => saved };
}

test('a rebuilt page has the same state and says every view again, privates first', () => {
  const a = mountWithShell(holdCore(), fakeClock());
  a.h.send('p1', { t: 'act' });
  a.h.send('p0', { t: 'act' });
  const before = a.m.getState();
  const b = mountWithShell(holdCore(), fakeClock(), a.saved());
  assert.deepEqual(b.m.getState(), before);
  assert.deepEqual(b.h.wire.map(w => w.k === 'sendTo' ? 'priv:' + w.to : w.k), ['priv:p1', 'priv:p2', 'broadcast']);
  b.h.send('p2', { t: 'act' });
  assert.equal(b.m.getState().rev, before.rev + 1, 'and it plays on');
});

test('a hold resumes with exactly the time the checkpoint says it had left', () => {
  const ca = fakeClock();
  const a = mountWithShell(holdCore(), ca);
  a.h.send('p1', { t: 'act', hold: true });
  const cp = { ...a.saved() };
  assert.equal(cp.timers.release.ms, 500);
  cp.timers = { release: { ...cp.timers.release, ms: 120 } };
  const cb = fakeClock(), b = mountWithShell(holdCore(), cb, cp);
  cb.advance(119); assert.equal(b.m.getState().phase, 'hold');
  cb.advance(1);   assert.equal(b.m.getState().phase, 'play');
  b.h.send('p1', { t: 'act', hold: true });     // the NEXT hold is a full one
  cb.advance(499); assert.equal(b.m.getState().phase, 'hold');
  cb.advance(1);   assert.equal(b.m.getState().phase, 'play');
});

test('a finished game stays finished: no second endGame, no timers, taps refused', () => {
  const core = () => defineGame({ ...holdCore().spec, clockStreamMs: s => s.phase === 'play' ? 250 : 0 });
  const a = mountWithShell(core(), fakeClock());
  a.h.send('p1', { t: 'act', win: true });
  assert.equal(a.saved().ended, true);
  const cb = fakeClock();
  let end = null;
  const b = mountWithShell(core(), cb, a.saved(), { onEnd: r => { end = r; } });
  assert.equal(b.h.wire.filter(w => w.k === 'endGame').length, 0);
  assert.equal(cb.armed, 0);
  assert.equal(end.winnerId, 'p1');
  b.h.send('p1', { t: 'act' });
  assert.equal(b.m.getState().rev, a.m.getState().rev);
});

test('the game clock carries on from the checkpoint, not from zero', () => {
  const core = () => defineGame({ ...holdCore().spec, useClock: true, publicView: (s, m) => ({ rev: s.rev, now: m.now }) });
  const ca = fakeClock(), a = mountWithShell(core(), ca);
  ca.advance(10000);
  a.h.send('p1', { t: 'act' });
  assert.equal(a.saved().now, 10000);
  const b = mountWithShell(core(), fakeClock(), a.saved());
  assert.equal(b.h.wire.at(-1).payload.s.now, 10000);
});

test('a checkpoint this library does not know is ignored: a new game, never a broken one', () => {
  const b = mountWithShell(holdCore(), fakeClock(), { v: 99, state: { nonsense: true } });
  assert.equal(b.m.getState().phase, 'play');
});

/* -------------------------------------------------------------------- */
console.log(results.join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
