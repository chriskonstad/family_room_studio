/*
 * scores.test.mjs — over a whole game, nothing a phone reports can take away what the
 * host already has, and the track ends exactly when its last player finishes.
 *
 *   node playtest/samples/tempo/scores.test.mjs
 *
 * No single state can show either: "a score never falls" and "a position never moves
 * back" compare one state with the next, and "ends on the LAST done, whoever sends it"
 * is about the order the dones arrive in. So this drives the pure core directly with
 * random streams of score reports — a phone reloaded mid-track reports its restarted
 * run's lower score and earlier position — and every order of finishing.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core, FR } = loadCore(BUNDLE);

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = { hostId: 'p0' };
function step(s, from, msg) {
  const r = core.stepIntent(s, from, msg, meta);
  if (!r.accepted) throw new Error(`${from} ${JSON.stringify(msg)} refused (${r.why})`);
  return r.state;
}
function started(n, seed) { return step(core.init(seats(n), seed, meta), 'p0', { t: 'go' }); }
function permutations(a) {
  if (a.length <= 1) return [a];
  return a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
}

test('no stream of score reports ever lowers a score or moves a phone back in its track', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = FR.rng(seed), n = 1 + r.int(4);
    let s = started(n, seed);
    for (let k = 0; k < 120; k++) {
      const from = 'p' + r.int(n);
      // Mostly a run going forward; now and then a restarted run (lower, earlier).
      const msg = { t: 'score', score: r.int(5000), at: Math.round(r() * 7000) / 100 };
      const before = s;
      s = step(s, from, msg);
      for (const id of before.order) {
        if (s.scores[id] < before.scores[id]) throw new Error(`seed ${seed}: ${id}'s score fell ${before.scores[id]} → ${s.scores[id]} on ${JSON.stringify(msg)}`);
        if ((s.at[id] || 0) < (before.at[id] || 0)) throw new Error(`seed ${seed}: ${id} went back from ${before.at[id]}s to ${s.at[id]}s on ${JSON.stringify(msg)}`);
        if (id !== from && (s.scores[id] !== before.scores[id] || s.at[id] !== before.at[id])) throw new Error(`seed ${seed}: ${from}'s report changed ${id}`);
      }
      if (s.scores[from] < msg.score) throw new Error(`seed ${seed}: ${from} reported ${msg.score} but the host has ${s.scores[from]}`);
    }
  }
});

test('the track ends on the last player to finish, whatever order they finish in', () => {
  for (const n of [1, 2, 3, 4]) {
    for (const order of permutations(seats(n).map(p => p.id))) {
      let s = started(n, 7);
      order.forEach((id, k) => {
        s = step(s, id, { t: 'done', score: 100 * (k + 1) });
        const over = !!core.terminal(s, meta);
        if (over !== (k === n - 1)) throw new Error(`finishing in order [${order}]: after ${k + 1} done(s) the game is ${over ? 'over' : 'still going'}`);
      });
      const t = core.terminal(s, meta);
      if (t.winnerId !== order[n - 1]) throw new Error(`[${order}]: the top score (${order[n - 1]}'s) did not win — ${t.winnerId} did`);
    }
  }
});

test('a finished player\'s score report after its done takes nothing away', () => {
  let s = started(2, 3);
  s = step(s, 'p1', { t: 'done', score: 900 });
  s = step(s, 'p1', { t: 'score', score: 0, at: 0 });
  if (s.scores.p1 !== 900 || !s.finished.p1) throw new Error(`p1 has ${s.scores.p1}, finished ${s.finished.p1}`);
});

test('every phone, and every rebuilt one, is handed the same track for the whole game', () => {
  for (let seed = 1; seed <= 20; seed++) {
    let s = started(3, seed * 977);
    const track = core.publicView(s, meta).seed;
    if (track !== (seed * 977) >>> 0) throw new Error(`seed ${seed * 977} published track ${track}`);
    for (const id of ['p0', 'p1', 'p2']) {
      s = step(s, id, { t: 'score', score: 50, at: 10 });
      s = step(s, id, { t: 'done', score: 60 });
      if (core.publicView(s, meta).seed !== track) throw new Error(`the track changed mid-game`);
    }
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
