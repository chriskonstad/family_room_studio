/*
 * race.test.mjs — whole races, played tap by tap on the pure core.
 *
 *   node playtest/samples/blitz/race.test.mjs
 *
 * No single state can show these: that the winner is whoever tapped FIRST to the goal
 * (not the highest id, not the first seat), that every race ends within a bounded
 * number of taps whatever order the taps come in, and that the final standings are
 * the scoreboard, ranked.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core } = loadCore(BUNDLE);
const GOAL = 10;

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = { hostId: 'p0' };

/** Tap in the given order (cycling) until the core ends the game. */
function race(n, pick) {
  let s = core.init(seats(n), 1, meta);
  const taps = [];
  let firstAtGoal = null;
  while (!core.terminal(s, meta)) {
    const id = 'p' + pick(taps.length, s);
    const r = core.stepIntent(s, id, { t: 'tap' }, meta);
    if (!r.accepted) throw new Error(`tap #${taps.length + 1} by ${id} refused (${r.why}) mid-race`);
    s = r.state; taps.push(id);
    if (firstAtGoal === null && s.scores[id] === GOAL) firstAtGoal = id;
    if (taps.length > n * GOAL + 5) throw new Error(`no ending after ${taps.length} taps`);
  }
  return { s, taps, firstAtGoal, result: core.terminal(s, meta) };
}

/** A tiny seeded LCG, so the "random" orders are the same every run. */
const lcg = seed => () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;

test('the winner is whoever reaches the goal first, whatever the tap order', () => {
  for (let n = 2; n <= 8; n++) for (let seed = 1; seed <= 30; seed++) {
    const r = lcg(seed * 31 + n);
    const g = race(n, () => Math.floor(r() * n));
    if (g.result.winnerId !== g.firstAtGoal) throw new Error(`${n} players seed ${seed}: ${g.result.winnerId} won, ${g.firstAtGoal} got there first`);
    if (g.taps[g.taps.length - 1] !== g.firstAtGoal) throw new Error(`${n} players seed ${seed}: the race ran on after ${g.firstAtGoal} reached ${GOAL}`);
  }
});

test('every race ends within a full table one short, plus the winning tap', () => {
  for (let n = 2; n <= 8; n++) {
    const g = race(n, i => i % n);                       // round-robin: the longest race there is
    if (g.taps.length !== n * (GOAL - 1) + 1) throw new Error(`${n} players round-robin took ${g.taps.length} taps`);
    if (g.result.winnerId !== 'p0') throw new Error(`round-robin at ${n}: p0 taps first every lap but ${g.result.winnerId} won`);
  }
});

test('a shutout is a win: ten straight taps end the race', () => {
  for (let n = 2; n <= 8; n++) for (let w = 0; w < n; w++) {
    const g = race(n, () => w);
    if (g.taps.length !== GOAL || g.result.winnerId !== 'p' + w) throw new Error(`${n} players: p${w}'s ten straight taps gave ${g.taps.length} taps, winner ${g.result.winnerId}`);
  }
});

test('a photo finish (everyone one tap short) is still won by the next tap', () => {
  for (let n = 2; n <= 8; n++) for (let w = 0; w < n; w++) {
    const g = race(n, i => (i < n * (GOAL - 1) ? i % n : w));
    if (g.result.winnerId !== 'p' + w) throw new Error(`${n} players at ${GOAL - 1} each: p${w} tapped but ${g.result.winnerId} won`);
  }
});

test('the standings are the final scoreboard, every seat once, ranked', () => {
  for (let n = 2; n <= 8; n++) for (let seed = 1; seed <= 10; seed++) {
    const r = lcg(seed + 1000 * n);
    const g = race(n, () => Math.floor(r() * n));
    const rows = g.result.standings;
    const ids = rows.map(x => x.playerId);
    if (ids.length !== n || new Set(ids).size !== n) throw new Error(`standings rank [${ids}]`);
    if (ids[0] !== g.result.winnerId) throw new Error(`the winner ${g.result.winnerId} is not ranked first`);
    for (const row of rows) if (row.score !== g.s.scores[row.playerId]) throw new Error(`${row.playerId} listed on ${row.score}, scored ${g.s.scores[row.playerId]}`);
    for (let i = 1; i < rows.length; i++) if (rows[i].score > rows[i - 1].score) throw new Error(`standings out of order at ${i}`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
