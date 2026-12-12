/*
 * panel.test.mjs — once the reactor has blown, no phone offers a control.
 *
 *   node playtest/samples/meltdown/panel.test.mjs
 *
 * The shell drops every intent after the game ends without a word, so the fuzzer's
 * dead-button check can't hear a tap on a panel left live under the results: it has
 * to be looked at. Nobody touches anything, the orders time out, and the reactor melts
 * down — then every phone's panel must be a picture, not a set of buttons.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { runGame } = await import(pathToFileURL(join(REPO, 'harness/runner.mjs')).href);

let pass = 0, fail = 0;
const out = [];
async function test(name, fn) {
  try { await fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

for (const players of [2, 4]) {
  await test(`${players} players: after the meltdown every control on every phone is disabled`, async () => {
    const t = await runGame({ game: BUNDLE, players, seed: 3 });
    t.send('p0', { t: 'begin' }); t.advance(100);
    const ids = Array.from({ length: players }, (_, i) => 'p' + i);
    const live = id => t.clickable(id).filter(h => h.attrs && ['data-act', 'data-sw', 'data-dial'].some(a => h.attrs[a] !== undefined));
    for (const id of ids) if (!live(id).length) throw new Error(`${id}'s panel had no live controls while the reactor ran`);
    for (let k = 0; k < 200 && !t.over; k++) t.advance(1000);
    if (!t.over) throw new Error('the reactor never melted down');
    t.advance(1000);
    for (const id of ids) {
      const l = live(id);
      if (l.length) throw new Error(`${id}'s phone still offers "${l[0].textContent}" after the meltdown`);
    }
  });
}

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
