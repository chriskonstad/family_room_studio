/*
 * themes.test.mjs — an occasion has to be IN the letters, not just on the label.
 *
 *   node playtest/samples/scramble/themes.test.mjs
 *
 * A themed board is built: theme words planted, the dice fill the rest. The fuzzer
 * proves a themed round plays and scores correctly; it cannot see the board quietly
 * going back to holding a couple of theme words, which is how the occasion felt in
 * play before 1.7 — a colour scheme and a scoring rule, and a word list that looked
 * like every other round's. So: build the first board of forty games per theme, and
 * hold the number of theme words on it to what the builder measurably achieves.
 *
 * 1.7 measured (40 seeds): baby ~9.4 a board, worst 7; Christmas ~10.5, worst 8.
 * The floors below leave room for ordinary tuning and none for a regression to the
 * old first-playable-board choice (~6.6 / ~7.4, worst 3).
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { runGame } = await import(pathToFileURL(join(REPO, 'harness/runner.mjs')).href);

const SEEDS = 40, AVERAGE_AT_LEAST = 8.5, WORST_AT_LEAST = 5;
let fail = 0;
for (const theme of ['baby', 'christmas']) {
  const hits = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const t = await runGame({ game: BUNDLE, seed, players: 2, screens: 1 });
    t.send(t.players[0], { t: 'theme', k: theme });
    t.advance(500);
    const s = t.view(t.players[0]).s;
    if (s.theme !== theme || typeof s.themeOnGrid !== 'number') {
      console.log(`  ✗ ${theme} seed ${seed}: the occasion never took (theme=${s.theme})`);
      fail++; break;
    }
    hits.push(s.themeOnGrid);
  }
  if (hits.length < SEEDS) continue;
  const avg = hits.reduce((a, b) => a + b, 0) / hits.length, worst = Math.min(...hits);
  const ok = avg >= AVERAGE_AT_LEAST && worst >= WORST_AT_LEAST;
  console.log(`  ${ok ? '✓' : '✗'} ${theme}: ${avg.toFixed(1)} theme words a board (want ≥ ${AVERAGE_AT_LEAST}), worst ${worst} (want ≥ ${WORST_AT_LEAST})`);
  if (!ok) fail++;
}
if (fail) process.exit(1);
