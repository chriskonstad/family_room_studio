/*
 * banks.test.mjs — every detonator hides its live plunger afresh.
 *
 *   node playtest/samples/detonator/banks.test.mjs
 *
 * The hidden plunger is the whole game. If every bank put the bomb in the same
 * place, or never on some plunger, a table would learn it within a game or two.
 * And when someone blows up, the fresh bank goes to whoever sits next to them —
 * not back to the first seat. None of this shows in any single state; it is a
 * property of whole games, so this drives the pure core directly (press, blow up,
 * rearm) and reads the banks off the states.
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

/** Play a whole game, each player pressing a plunger picked by `pick`. Returns every
 *  bank's live plunger, and for each blast who blew up and who got the next bank. */
function play(n, seed, pick = open => open[0]) {
  let s = core.init(seats(n), seed, meta);
  const banks = [s.live], handoffs = [];
  let blew = null;
  for (let guard = 0; !core.terminal(s, meta); guard++) {
    if (guard > 1000) throw new Error(`seed ${seed}: the game never ended`);
    const timers = Object.keys(core.timers(s));
    if (timers.length) {
      s = core.stepTimer(s, timers[0], meta).state;
      if (timers[0] === 'rearm') {
        banks.push(s.live);
        handoffs.push({ blew, next: FR.pure.seats.current(s.seats), order: s.order, out: s.seats.out.slice() });
      }
      continue;
    }
    const who = FR.pure.seats.current(s.seats);
    const open = s.plungers.map((v, i) => v === 0 ? i : -1).filter(i => i >= 0);
    const r = core.stepIntent(s, who, { t: 'press', i: pick(open, guard) }, meta);
    if (!r.accepted) throw new Error(`seed ${seed}: ${who}'s press was refused (${r.why})`);
    if (r.state.plungers.includes(2) && !s.plungers.includes(2)) blew = who;
    s = r.state;
  }
  return { banks, handoffs };
}

test('the live plunger moves from bank to bank within a game', () => {
  let constant = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { banks } = play(6, seed);
    if (new Set(banks).size === 1) constant++;
  }
  // Five banks all on one plunger by chance: (1/5)^4 a game. A few in 40 is noise;
  // a rng that isn't carried forward does it every time.
  if (constant > 3) throw new Error(`${constant}/40 six-player games put every bomb under the same plunger`);
});

test('every plunger is live about as often as any other', () => {
  const count = [0, 0, 0, 0, 0];
  let total = 0;
  for (let seed = 1; seed <= 300; seed++) for (const l of play(6, seed).banks) { count[l]++; total++; }
  for (let i = 0; i < 5; i++) {
    const share = count[i] / total;
    if (share < 0.12 || share > 0.28) throw new Error(`plunger ${i} was live in ${(share * 100).toFixed(1)}% of ${total} banks: [${count}]`);
  }
});

test('the fresh bank goes to the next player in after whoever blew up', () => {
  for (let seed = 1; seed <= 40; seed++) {
    for (const pick of [o => o[0], o => o[o.length - 1], (o, k) => o[k % o.length]]) {
      for (const h of play(5, seed, pick).handoffs) {
        const at = h.order.indexOf(h.blew);
        let want = null;
        for (let k = 1; k <= h.order.length; k++) {
          const id = h.order[(at + k) % h.order.length];
          if (!h.out.includes(id)) { want = id; break; }
        }
        if (h.next !== want) throw new Error(`seed ${seed}: ${h.blew} blew up and the bank went to ${h.next}, not ${want}`);
      }
    }
  }
});

test('the same seed arms the same bombs', () => {
  for (let seed = 1; seed <= 10; seed++) {
    if (JSON.stringify(play(5, seed)) !== JSON.stringify(play(5, seed))) throw new Error(`seed ${seed} is not reproducible`);
  }
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
