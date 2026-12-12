/*
 * core.test.mjs — MELTDOWN's rules over whole games, driven on the pure core.
 *
 *   node playtest/samples/meltdown/core.test.mjs
 *
 * The explorer's walk from the start is bounded (the reactor's clock is in the state,
 * so no two moments dedupe) and only reaches five or six events deep — never a level-up,
 * never a meltdown. So this file:
 *
 *   1. plays whole games straight through the core (a crew that never misses, a crew
 *      that never touches anything, a crew that only ever flips wrong), and checks what
 *      no single state can show: every level reissues every order at its own limit, the
 *      orders keep changing, most of them are for somebody else's panel;
 *   2. walks EVERY move and timer, with the explorer and the bundle's own invariant,
 *      from the corners those games pass through — one success from a level-up, one
 *      wrong flip from a meltdown — where the walk from the start never gets.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore, exploreTable } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { meltdownInvariant, LIMIT, GOAL } = await import(pathToFileURL(join(BUNDLE, 'explore.mjs')).href);
const { core, FR } = loadCore(BUNDLE);

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = now => ({ hostId: 'p0', now });

function start(n, seed) {
  const s = core.init(seats(n), seed, meta(0));
  const r = core.stepIntent(s, 'p0', { t: 'begin' }, meta(0));
  if (!r.accepted) throw new Error(`begin refused: ${r.why}`);
  return r.state;
}
function act(s, from, msg, now = 0) {
  const r = core.stepIntent(s, from, { t: 'act', ...msg }, meta(now));
  if (!r.accepted) throw new Error(`${from} ${JSON.stringify(msg)} refused: ${r.why}`);
  const why = meltdownInvariant(r.state, { meta: meta(now) });
  if (why) throw new Error(why);
  return r.state;
}
const owner = (s, controlId) => s.order.find(id => s.panels[id].some(c => c.id === controlId));
/** The flip that does `pid`'s order. */
function solve(s, pid) {
  const o = s.orders[pid];
  const msg = { control: o.controlId };
  if (o.want.kind !== 'push') msg.value = o.want.to;
  return [owner(s, o.controlId), msg];
}
/** A flip that does nobody's order. */
function miss(s) {
  for (const id of s.order) for (const c of s.panels[id]) {
    if (c.type !== 'dial') continue;
    for (const v of [1, 2, 3]) {
      if (!s.order.some(p => s.orders[p].controlId === c.id && s.orders[p].want.to === v)) return [id, { control: c.id, value: v }];
    }
  }
  throw new Error('no wrong flip on the table');
}

/* --------------------------------------------------- whole games ---------- */

test('a crew that never misses climbs, and every level reissues every order at its own limit', () => {
  for (const n of [2, 4, 6]) for (let seed = 1; seed <= 5; seed++) {
    let s = start(n, seed);
    while (s.level < 10) {
      const level = s.level, before = s.order.map(id => s.orders[id].n);
      s = act(s, ...solve(s, s.order[s.progress % n]));
      if (s.level !== level) {
        const after = s.order.map(id => s.orders[id].n);
        if (after.some(x => before.includes(x))) throw new Error(`level ${s.level}: an order from level ${level} carried over`);
        for (const id of s.order) {
          if (s.orders[id].ms !== LIMIT(s.level)) throw new Error(`level ${s.level}: ${id}'s order has ${s.orders[id].ms}ms`);
        }
      }
    }
    if (s.integrity !== 100) throw new Error(`a perfect crew left the reactor at ${s.integrity}`);
    if (s.orders.p0.ms !== 4000) throw new Error(`level 10 orders get ${s.orders.p0.ms}ms, not the 4s floor`);
    const done = s.order.reduce((a, id) => a + s.actions[id], 0);
    if (done !== 9 * GOAL) throw new Error(`${done} orders completed over nine levels`);
  }
});

test('the orders keep changing, and most are for somebody else\'s panel', () => {
  let mine = 0, theirs = 0;
  for (let seed = 1; seed <= 20; seed++) {
    let s = start(4, seed);
    const texts = new Set();
    for (let k = 0; k < 40; k++) {
      const pid = s.order[k % 4];
      if (owner(s, s.orders[pid].controlId) === pid) mine++; else theirs++;
      texts.add(s.orders[pid].text);
      s = act(s, ...solve(s, pid));
    }
    if (texts.size < 15) throw new Error(`seed ${seed}: 40 orders were only ${texts.size} different ones`);
  }
  const share = theirs / (mine + theirs);
  if (share < 0.7 || share > 0.9) throw new Error(`${Math.round(share * 100)}% of orders were for another panel (want about 80%)`);
});

test('a reactor nobody touches melts down on timeouts, eight points an order', () => {
  for (const n of [2, 3, 6]) {
    let s = start(n, 3), now = 0, fired = 0;
    while (!core.terminal(s, meta(now))) {
      const t = core.timers(s);
      const name = s.order.map(id => 'order:' + id).find(k => t[k] && s.orders[k.slice(6)].deadline === Math.min(...s.order.map(id => s.orders[id].deadline)));
      now = s.orders[name.slice(6)].deadline;
      s = core.stepTimer(s, name, meta(now)).state;
      fired++;
      const why = meltdownInvariant(s, { meta: meta(now) });
      if (why) throw new Error(why);
      if (fired > 50) throw new Error('the reactor never melted down');
    }
    if (fired !== 13) throw new Error(`${n} players: melted down after ${fired} timeouts, want 13 (100 / 8)`);
    if (now !== Math.ceil(13 / n) * 11000) throw new Error(`${n} players: melted down at ${now}ms`);
    const end = core.terminal(s, meta(now));
    if (end.standings.length !== n || end.standings.some(r => r.score !== 0)) throw new Error(`standings ${JSON.stringify(end.standings)}`);
    if (!/Level 1$/.test(end.title)) throw new Error(`title "${end.title}"`);
  }
});

test('a crew that only flips wrong melts the reactor in fifty flips, and then nothing moves', () => {
  let s = start(3, 7), flips = 0;
  while (s.phase === 'running') { s = act(s, ...miss(s)); flips++; }
  if (flips !== 50) throw new Error(`melted down after ${flips} wrong flips, want 50`);
  for (const id of s.order) if (core.legalMoves(s, id, meta(0)).length) throw new Error(`${id} can still move after the meltdown`);
  if (Object.keys(core.timers(s)).length) throw new Error('order timers still declared after the meltdown');
});

test('a forged position is refused: a dial has three, a switch two, and a control is your own', () => {
  const s = start(2, 1);
  const dial = s.panels.p1.find(c => c.type === 'dial'), sw = s.panels.p1.find(c => c.type === 'switch');
  for (const [from, msg] of [
    ['p1', { control: dial.id, value: 7 }], ['p1', { control: dial.id, value: '2' }], ['p1', { control: dial.id }],
    ['p1', { control: sw.id, value: 'on' }], ['p1', { control: sw.id }],
    ['p0', { control: dial.id, value: 2 }], ['p1', { control: 'p1-c9' }]
  ]) {
    const r = core.stepIntent(s, from, { t: 'act', ...msg }, meta(0));
    if (r.accepted) throw new Error(`${from} ${JSON.stringify(msg)} was accepted`);
  }
});

/* ------------------------------------------- walks from the corners ------- */

/** Walk every move and timer from `corner`, with the bundle's invariant. */
function walkFrom(corner, n, maxStates) {
  const shim = { ...core, init: () => FR.pure.clone(corner) };
  return exploreTable(shim, FR, { players: seats(n), seed: 1, maxStates, hooks: { invariant: meltdownInvariant } });
}
function corner(n, seed, { progress, integrity, level = 1 }) {
  let s = start(n, seed);
  while (s.level < level || s.progress < progress) s = act(s, ...solve(s, s.order[s.progress % n]));
  while (s.integrity > integrity) s = act(s, ...miss(s));
  return s;
}
function walked(name, n, seed, at, maxStates, wantEndings) {
  test(name, () => {
    let r;
    try { r = walkFrom(corner(n, seed, at), n, maxStates); }
    catch (e) { throw new Error(`${e.message}${e.path ? `\n      after: ${e.path.join(' → ')}` : ''}`); }
    if (wantEndings && !r.terminals) throw new Error(`the walk from the corner reached no meltdown (${r.states} states)`);
  });
}

walked('every move from one success short of level 2', 2, 1, { progress: 7, integrity: 100 }, 1500, false);
walked('every move from one success short of level 3, three players', 3, 2, { level: 2, progress: 7, integrity: 100 }, 1500, false);
walked('every move from the last hits before a meltdown', 2, 4, { progress: 7, integrity: 4 }, 1500, true);
walked('every move from a meltdown at level 9, at the 4s floor', 3, 5, { level: 9, progress: 6, integrity: 3 }, 1500, true);

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
