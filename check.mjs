#!/usr/bin/env node
/*
 * check.mjs — everything, in one command.
 *
 *   node check.mjs            # the gate: run before every commit; CI runs exactly this
 *   node check.mjs --quick    # while iterating: skips the phone layouts
 *   node check.mjs --mutants  # also each changed game's mutants (--all-mutants: every game)
 *
 * Green means a game imports cleanly, its rules hold in every state the explorer walks,
 * it plays to a finish under every kind of pressure the harness knows, and it fits on
 * every phone without scrolling. The only thing left a Mac could tell you is how it
 * FEELS — haptics, and whether the round takes too long.
 *
 *   conformance   the shared Table SDK still matches the spec both harnesses are held to
 *   fr-game       the game library's suites: building blocks, defineGame, mountGame
 *   TLA+          the shell's protocols model-checked, and the real code held to them
 *   fr-screen     the shared-screen drawing vocabulary both renderers honour
 *   timer shim    the pausable clock: freezes on pause, stale clears kill nothing
 *   tooling       the harness's own tests — each once wrong in a way that reported green
 *   validate      every bundle would import cleanly into the app
 *   versions      every game that changed bumped its manifest version
 *   explore       every game's pure core, walked state by state, plus random whole games
 *   playtest      every bundle plays to a finish under bots: hostile input, pauses,
 *                 warm and cold reconnects, real button presses, a TV coming and going
 *   screens       every shared screen draws at six shapes, fits, and leaks nothing
 *   phones        every phone screen, laid out by WebKit at six device sizes: nothing
 *                 clipped, overlapping, under the home bar, too small to tap, or
 *                 needing a scroll                              (needs: npm ci + webkit)
 *   bundle tests  each bundle's own *.test.mjs — worked examples a fuzzer can't judge
 *   mutants       opt-in, not the gate: known bugs put back on purpose, which the suite
 *                 must catch — a check on the tests rather than on the games
 *
 * Everything runs in parallel — independent steps, and the heavy ones split per game —
 * on as many workers as the machine has cores (FR_JOBS=n to override). Each job prints
 * one line with its time; a failing job prints its whole output (--verbose: every job).
 * Exit code 0 clean, 1 something failed.
 */
import { spawn } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { changedGames } from './harness/bumps.mjs';

const REPO = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const quick = args.includes('--quick');
const verbose = args.includes('--verbose');
const allMutants = args.includes('--all-mutants');
const mutants = allMutants || args.includes('--mutants');

const samples = join(REPO, 'playtest/samples');
const games = readdirSync(samples).filter(d => existsSync(join(samples, d, 'manifest.json'))).sort();
// A gate that ran no game at all must not say green.
if (!games.length) {
  console.log(`✗ no bundles in ${samples} — every check would pass by checking nothing`);
  process.exit(1);
}

/* [label, script, args, weight] — weight is a rough cost, so the long jobs start first. */
const jobs = [
  ['Table SDK conformance', 'conformance/run-studio.mjs', [], 1],
  ['fr-game library',       'sdk/fr-game.test.mjs',       [], 1],
  ['fr-game pure core',     'sdk/fr-core.test.mjs',       [], 1],
  ['fr-screen library',     'sdk/fr-screen.test.mjs',     [], 1],
  ['timer shim',            'sdk/table-sdk.test.mjs',     [], 1],
  ['tooling self-tests',    'harness/harness.test.mjs',   [], 4],
  ['explorer self-tests',   'harness/explore.test.mjs',   [], 1],
  ['TLA+ specs & traces',   'tla/run-tla.mjs',            ['--cpu'], 6],
  ['bundle validation',     'validate.mjs',               ['--all', '--strict'], 1],
  ['version bumps',         'harness/bumps.mjs',          [], 1]
];
for (const g of games) {
  jobs.push([`explore ${g}`,  'harness/explore.mjs',  [g], 5]);
  jobs.push([`playtest ${g}`, 'harness/playtest.mjs', [g, '--games', '24'], 4]);
  if (existsSync(join(samples, g, 'screen.js'))) jobs.push([`screen ${g}`, 'harness/screen.mjs', [g, '--games', '4'], 2]);
  if (!quick) jobs.push([`phones ${g}`, 'harness/phone.mjs', [g, '--max', '6'], 5]);
  // A bundle's own tests beside its game: discovered, not listed.
  for (const f of readdirSync(join(samples, g)).filter(f => f.endsWith('.test.mjs')).sort()) {
    jobs.push([`${g} ${f.replace('.test.mjs', '')}`, `playtest/samples/${g}/${f}`, [], 1]);
  }
}
let mutantNote = '';
if (mutants) {
  const changed = allMutants ? games : changedGames();
  const which = (changed || games).filter(g => existsSync(join(samples, g, 'mutants.mjs')));
  for (const g of which) jobs.push([`mutants ${g}`, 'harness/mutants.mjs', [g], 20]);
  mutantNote = allMutants ? 'every game' : changed ? `${which.length} changed game(s)` : 'every game (no base branch to compare with)';
}
jobs.sort((a, b) => b[3] - a[3]);

function run([label, script, extra]) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [join(REPO, script), ...extra], { cwd: REPO, env: { ...process.env, FORCE_COLOR: '0' } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', status => resolve({ label, status, out, ms: Date.now() - t0 }));
  });
}

const workers = Math.max(1, Number(process.env.FR_JOBS) || availableParallelism());
console.log(`${jobs.length} jobs on ${workers} workers${quick ? ' — QUICK: no phone layouts' : ''}${mutants ? ` — mutants for ${mutantNote}` : ''}`);
const t0 = Date.now();
const results = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const r = await run(jobs[next++]);
    results.push(r);
    const secs = (r.ms / 1000).toFixed(1).padStart(6);
    console.log(`${r.status === 0 ? '✓' : '✗'} ${secs}s  ${r.label}`);
    if (r.status !== 0 || verbose) console.log(r.out.replace(/^/gm, '    '));
  }
}
await Promise.all(Array.from({ length: workers }, worker));

const failed = results.filter(r => r.status !== 0);
const secs = Math.round((Date.now() - t0) / 1000);
const slowest = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5).map(r => `${r.label} ${Math.round(r.ms / 1000)}s`).join(', ');
console.log(`\nslowest: ${slowest}`);
console.log(failed.length
  ? `✗ ${failed.length} of ${results.length} jobs failed (${secs}s): ${failed.map(r => r.label).join(', ')}`
  : `✓ all ${results.length} jobs passed (${secs}s)${quick ? ' — QUICK: phone layouts were not run' : ''}`);
process.exit(failed.length ? 1 : 0);
