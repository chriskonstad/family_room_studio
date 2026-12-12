/*
 * rounds.test.mjs — LOOK AWAY across whole games, driven through the pure core.
 *
 *   node playtest/samples/lookaway/rounds.test.mjs
 *
 * No single state can show these: the picks made for a player who lets the window
 * run out must be fresh draws round after round (the random stream is carried in the
 * state), and the stare must pass around the table in seat order, skipping only the
 * players who are out.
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

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));

/** A whole game where nobody ever picks: every round is decided by the window
 *  running out. Returns one record per round. */
function idleGame(n, seed) {
  let now = 0;
  const meta = () => ({ hostId: 'p0', now });
  let s = core.init(seats(n), seed, meta());
  s = core.stepIntent(s, 'p0', { t: 'go' }, meta()).state;
  const rounds = [];
  for (let guard = 0; !core.terminal(s, meta()); guard++) {
    if (guard > 2000) throw new Error(`seed ${seed}: ${n} idle players never finished`);
    const [name, t] = Object.entries(core.timers(s))[0];
    now += t.delayMs;
    const before = s;
    s = core.stepTimer(s, name, meta()).state;
    if (name === 'round') rounds.push({ looker: before.looker, alive: before.order.filter(id => before.lives[id] > 0), picks: s.picks });
  }
  return rounds;
}

test('a straggler is picked for afresh every round', () => {
  let stuck = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const r = idleGame(4, seed);
    const seen = new Set(r.map(x => JSON.stringify(x.picks)));
    if (r.length >= 3 && seen.size <= 1) stuck++;
  }
  if (stuck) throw new Error(`${stuck}/30 games repeated the same straggler picks every round`);
});

test('the same seed makes the same picks for stragglers', () => {
  for (let seed = 1; seed <= 10; seed++) {
    if (JSON.stringify(idleGame(5, seed)) !== JSON.stringify(idleGame(5, seed))) throw new Error(`seed ${seed} is not reproducible`);
  }
});

test('the stare passes around the table in seat order, skipping only players who are out', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const n = 3 + (seed % 4), r = idleGame(n, seed), order = seats(n).map(p => p.id);
    for (let i = 0; i < r.length; i++) {
      const prev = i ? order.indexOf(r[i - 1].looker) : -1;
      let k = prev;
      do { k = (k + 1) % n; } while (!r[i].alive.includes(order[k]));
      if (r[i].looker !== order[k]) {
        throw new Error(`seed ${seed}, ${n} players, round ${i + 1}: ${r[i].looker} looked; ${order[k]} was next (alive: ${r[i].alive})`);
      }
    }
  }
});

test('every player who let the window run out gets a pick', () => {
  for (let seed = 1; seed <= 20; seed++) {
    for (const x of idleGame(4, seed)) {
      if (!x.alive.every(id => x.picks[id] != null)) throw new Error(`seed ${seed}: a straggler was left without a pick`);
    }
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
