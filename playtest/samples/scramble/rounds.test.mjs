/*
 * rounds.test.mjs — what only a whole game can show.
 *
 *   node playtest/samples/scramble/rounds.test.mjs
 *
 * Drives the pure core (SCRAMBLE_CORE, loaded with harness/explore.mjs's loadCore)
 * through whole three-round games with scripted finds, and checks what no single
 * state can: every round gets a fresh grid off the seeded stream; a player's final
 * score is exactly the rounds the screen read out, and the results line lists each
 * of them once; the reveal fits its time budget and holds a lone word longer than a
 * shared one; and a round where nobody finds a thing still moves the game on.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core } = loadCore(BUNDLE);
const src = readFileSync(join(BUNDLE, 'dict.js'), 'utf8') + readFileSync(join(BUNDLE, 'rules.js'), 'utf8');
const R = new Function('module', src + '; return SCRAMBLE_RULES;')({});

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = { hostId: 'p0' };

function intent(s, from, msg) {
  const r = core.stepIntent(s, from, msg, meta);
  if (!r.accepted) throw new Error(`${from} ${JSON.stringify(msg)} refused (${r.why}) in "${s.phase}"`);
  return r.state;
}
/** Fire whichever timer the core has declared (there is only ever one). */
function tick(s) {
  const names = Object.keys(core.timers(s));
  if (names.length !== 1) throw new Error(`expected one timer in "${s.phase}", got [${names}]`);
  return { name: names[0], delay: core.timers(s)[names[0]].delayMs, s: core.stepTimer(s, names[0], meta).state };
}

/**
 * One whole game. `finds(round, solution)` → { playerId: [word] }.
 * Returns what a table would have seen of it.
 */
function play({ n, seed, theme = 'none', finds }) {
  let s = core.init(seats(n), seed, meta);
  s = intent(s, 'p0', { t: 'theme', k: theme });
  const game = { grids: [], rounds: [] };
  while (!core.terminal(s, meta)) {
    if (s.phase !== 'ready') throw new Error(`expected a ready count, got "${s.phase}"`);
    while (s.phase === 'ready') s = tick(s).s;
    game.grids.push(s.grid.join(''));
    const want = finds(s.round, R.solve(s.grid, s.theme));
    for (const [p, words] of Object.entries(want)) {
      words.forEach((w, k) => { s = intent(s, p, { t: 'word', w, n: k + 1 }); });
    }
    for (const p of s.order) s = intent(s, p, { t: 'done' });
    if (s.phase !== 'tally') throw new Error('everyone done did not end the round');
    const holds = [];
    while (s.revealed < s.rows.length) { const t = tick(s); if (t.name !== 'reveal') throw new Error(`a ${t.name} timer mid-reveal`); holds.push(t.delay); s = t.s; }
    game.rounds.push({ rows: s.rows, points: { ...s.points }, holds });
    s = intent(s, 'p0', { t: 'next' });
  }
  game.result = core.terminal(s, meta);
  game.final = s;
  return game;
}

const overlap = (round, sol) => ({ p0: sol.slice(0, 4), p1: sol.slice(2, 7), p2: sol.slice(round, round + 1) });

test('every round is played on a fresh grid', () => {
  for (const theme of ['none', 'baby', 'christmas']) {
    for (let seed = 1; seed <= 8; seed++) {
      const g = play({ n: 3, seed, theme, finds: overlap });
      if (new Set(g.grids).size !== g.grids.length) {
        throw new Error(`${theme} seed ${seed}: the same grid came round twice (${g.grids.join(' / ')})`);
      }
    }
  }
});

test('a final score is exactly the rounds read out, each listed once', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const g = play({ n: 3, seed, finds: overlap });
    for (const row of g.result.standings) {
      const rounds = g.rounds.map(r => r.points[row.playerId]);
      const sum = rounds.reduce((a, b) => a + b, 0);
      if (row.score !== sum) throw new Error(`seed ${seed}: ${row.playerId} finished on ${row.score} but the rounds paid ${rounds.join('+')}`);
      const detail = rounds.map((p, i) => `R${i + 1} +${p}`).join(' · ');
      if (row.detail !== detail) throw new Error(`seed ${seed}: ${row.playerId}'s results line is "${row.detail}", want "${detail}"`);
    }
    const top = Math.max(...g.result.standings.map(r => r.score));
    if (g.result.standings.find(r => r.playerId === g.result.winnerId).score !== top) throw new Error(`seed ${seed}: the winner did not have the top score`);
  }
});

test('a word only one player found pays double, and a shared one pays its face value', () => {
  const g = play({ n: 2, seed: 3, finds: (round, sol) => ({ p0: sol.slice(0, 3), p1: sol.slice(1, 2) }) });
  for (const r of g.rounds) {
    const shared = r.rows.filter(x => x.dup), lone = r.rows.filter(x => !x.dup);
    if (shared.length !== 1 || lone.length !== 2) throw new Error(`expected 1 shared and 2 lone words, got ${shared.length}/${lone.length}`);
    const p1 = shared[0].value, p0 = p1 + lone.reduce((a, x) => a + x.value, 0);
    if (r.points.p0 !== p0 || r.points.p1 !== p1) throw new Error(`paid ${JSON.stringify(r.points)}, want p0 ${p0}, p1 ${p1}`);
    if (lone.some(x => x.value !== x.pts * R.UNIQUE) || shared[0].value !== shared[0].pts) throw new Error('a word was not paid at its face value times its multiplier');
  }
});

test('the reveal fits its budget and lingers on the lone words', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const g = play({ n: 3, seed, finds: (round, sol) => ({ p0: sol.slice(0, 30), p1: sol.slice(20, 50), p2: sol.slice(45, 70) }) });
    for (const r of g.rounds) {
      const total = r.holds.reduce((a, b) => a + b, 0);
      if (r.holds.length !== r.rows.length) throw new Error(`${r.rows.length} words read out in ${r.holds.length} holds`);
      // The budget, give or take rounding and the 260ms floor lifting the briefest words.
      if (total > Math.max(30000, r.rows.length * 260) * 1.02 + r.rows.length) throw new Error(`seed ${seed}: a ${r.rows.length}-word reveal took ${total}ms`);
      if (r.holds.some(h => h < 260)) throw new Error(`seed ${seed}: a word flickered past in under 260ms`);
      const firstLone = r.rows.findIndex(x => !x.dup);
      if (firstLone > 0 && r.holds[firstLone] <= r.holds[firstLone - 1]) throw new Error(`seed ${seed}: no beat at the turn to the lone words`);
    }
  }
});

test('a round nobody finds anything in still moves the game on', () => {
  for (let seed = 1; seed <= 4; seed++) {
    let s = core.init(seats(2), seed, meta);
    s = intent(s, 'p0', { t: 'theme', k: 'none' });
    let steps = 0;
    while (!core.terminal(s, meta)) {
      if (++steps > 1000) throw new Error(`seed ${seed}: an empty game never ended (stuck in "${s.phase}")`);
      s = tick(s).s;                                    // nobody touches anything
    }
    if (s.history.p0.join() !== '0,0,0') throw new Error(`seed ${seed}: an empty game scored ${s.history.p0}`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
