/*
 * fuse.test.mjs — every bomb gets its own hidden fuse.
 *
 *   node playtest/samples/passbomb/fuse.test.mjs
 *
 * The fuse is the whole game: if every bomb in a game burned for the same time (or
 * always landed on the same player), a table would learn it by the second round.
 * The randomness is a seeded stream carried in the state, so this drives the pure
 * core directly — light, let it blow, relight — and reads the fuses off the states.
 * No single state can show this bug; it is a property of a whole game.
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
const meta = { hostId: 'p0' };

/** Play a whole game with nobody ever throwing: returns each bomb's fuse and first holder. */
function bombs(n, seed) {
  let s = core.init(seats(n), seed, meta);
  s = core.stepIntent(s, 'p0', { t: 'light' }, meta).state;
  const seen = [];
  while (!core.terminal(s, meta)) {
    if (s.phase === 'live') seen.push({ fuse: s.fuse, holder: s.holder });
    const t = s.phase === 'live' ? 'boom' : Object.keys(core.timers(s))[0];
    s = core.stepTimer(s, t, meta).state;
  }
  return seen;
}

test('fuses differ from bomb to bomb within a game', () => {
  let constant = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const f = bombs(6, seed).map(b => b.fuse);
    if (new Set(f).size === 1) constant++;
  }
  if (constant > 0) throw new Error(`${constant}/40 six-player games burned every bomb for the same time`);
});

test('the first holder of each bomb is drawn afresh, not repeated', () => {
  let same = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const b = bombs(6, seed);
    for (let i = 1; i < b.length; i++) if (b[i].holder === b[i - 1].holder && b[i].fuse === b[i - 1].fuse) same++;
  }
  if (same > 0) throw new Error(`${same} bombs repeated the previous bomb's holder and fuse exactly`);
});

test('the same seed lights the same bombs', () => {
  for (let seed = 1; seed <= 10; seed++) {
    if (JSON.stringify(bombs(5, seed)) !== JSON.stringify(bombs(5, seed))) throw new Error(`seed ${seed} is not reproducible`);
  }
});

test('fuses stay inside 9–19 seconds', () => {
  for (let seed = 1; seed <= 40; seed++) for (const b of bombs(6, seed)) {
    if (b.fuse < 9000 || b.fuse > 19000) throw new Error(`seed ${seed}: a ${b.fuse}ms fuse`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
