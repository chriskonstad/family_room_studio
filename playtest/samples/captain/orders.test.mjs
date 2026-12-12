/*
 * orders.test.mjs — the Captain's orders over a WHOLE voyage.
 *
 *   node playtest/samples/captain/orders.test.mjs
 *
 * No single state can show these: that the orders keep changing (a stuck random
 * stream calls the same colour every round, and a table learns it by round three),
 * that roughly two in three are real "Captain says" orders, that every round's
 * window is 160ms shorter down to a 1300ms floor, and that a seed replays its orders.
 * The randomness is carried in the state, so this drives the pure core directly: a
 * crew that obeys perfectly sails as long as we like.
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
const meta = now => ({ hostId: 'p0', now });

/** A perfect crew of n for `rounds` rounds: every order as it was given. */
function voyage(n, seed, rounds) {
  let s = core.init(seats(n), seed, meta(0)), now = 0;
  s = core.stepIntent(s, 'p0', { t: 'go' }, meta(now)).state;
  const orders = [];
  while (orders.length < rounds) {
    if (s.phase !== 'prompt') throw new Error(`seed ${seed}: expected an order, the game is in '${s.phase}'`);
    const pub = core.publicView(s, meta(now));
    orders.push({ ...pub.prompt, left: pub.prompt.promptEnds - now });
    if (pub.prompt.real) for (const p of seats(n)) {
      const r = core.stepIntent(s, p.id, { t: 'tap', color: pub.prompt.color }, meta(now));
      if (!r.accepted) throw new Error(`seed ${seed}: ${p.id}'s obedient tap was refused (${r.why})`);
      s = r.state;
    }
    for (const name of ['round', 'next']) {
      const t = core.timers(s)[name];
      if (!t) throw new Error(`seed ${seed}: no '${name}' timer in '${s.phase}'`);
      now += t.delayMs;
      s = core.stepTimer(s, name, meta(now)).state;
    }
    if (Object.values(core.publicView(s, meta(now)).alive).some(a => !a)) {
      throw new Error(`seed ${seed}: an obedient sailor was put out in round ${orders.length}`);
    }
  }
  return orders;
}

test('the orders keep changing from round to round', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const o = voyage(3, seed, 20);
    if (new Set(o.map(x => x.color)).size < 2) throw new Error(`seed ${seed}: 20 orders, every one ${o[0].color}`);
    if (new Set(o.map(x => x.real)).size < 2) throw new Error(`seed ${seed}: 20 orders, every one ${o[0].real ? 'real' : 'a trap'}`);
    let repeats = 0;
    for (let i = 1; i < o.length; i++) if (o[i].color === o[i - 1].color && o[i].real === o[i - 1].real) repeats++;
    if (repeats > 12) throw new Error(`seed ${seed}: ${repeats}/19 orders repeated the one before`);
  }
});

test('about two orders in three are real', () => {
  let real = 0, all = 0;
  for (let seed = 1; seed <= 30; seed++) for (const o of voyage(2, seed, 30)) { all++; if (o.real) real++; }
  const f = real / all;
  if (f < 0.6 || f > 0.76) throw new Error(`${(f * 100).toFixed(1)}% of ${all} orders were real (want ~68%)`);
});

test('every round is 160ms faster, down to a 1300ms floor, and the bar shows the whole window', () => {
  const o = voyage(2, 7, 25);
  o.forEach((x, i) => {
    const want = Math.max(1300, 3200 - (i + 1) * 160);
    if (x.win !== want) throw new Error(`round ${i + 1}: a ${x.win}ms window, want ${want}ms`);
    if (x.left !== x.win) throw new Error(`round ${i + 1}: the order went up with ${x.left}ms on a ${x.win}ms bar`);
  });
});

test('the same seed calls the same orders; another seed calls others', () => {
  for (let seed = 1; seed <= 10; seed++) {
    if (JSON.stringify(voyage(4, seed, 15)) !== JSON.stringify(voyage(4, seed, 15))) throw new Error(`seed ${seed} is not reproducible`);
  }
  if (JSON.stringify(voyage(4, 1, 15)) === JSON.stringify(voyage(4, 2, 15))) throw new Error('seeds 1 and 2 called identical voyages');
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
