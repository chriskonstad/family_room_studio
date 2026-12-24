#!/usr/bin/env node
/*
 * run-tla.mjs — formal verification & bidirectional trace conformance gate (warpspec).
 *
 *   node tla/run-tla.mjs             # auto-uses Metal/CUDA GPU when available, CPU JIT in CI
 *   node tla/run-tla.mjs --cpu       # force multi-core CPU / Cranelift JIT
 *   node tla/run-tla.mjs --gpu       # require GPU execution on *_gpu.cfg models
 *
 * Runs five layers of verification:
 *   1. SANY static parse & semantic check across all TLA+ modules in tools/tla/.
 *   2. Exhaustive state-space model checking of TableLink, SessionProtocol, PauseClock,
 *      and FRRunner (deep *_gpu.cfg on Metal/CUDA GPUs; fast *.cfg on CPU CI runners).
 *   3. TLA+ protocol mutants: toggles each SessionProtocol bug-fix constant to FALSE and
 *      requires warpspec to catch the exact invariant violation (exit 12).
 *   4. Scenario & Swift trace conformance: checks tools/conformance/tla-scenarios.json
 *      and any Swift-emitted JSONL traces in tools/tla/traces/swift-*.jsonl via
 *      `warpspec conform --no-stutter`.
 *   5. Live JS runtime trace conformance: executes real tools/sdk/table-sdk.js,
 *      tools/sdk/fr-game.js, and tools/harness/runner.mjs scenarios, records their actual
 *      state trajectories, and checks them with `warpspec conform --no-stutter`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOLS = join(HERE, '..');
const args = process.argv.slice(2);
const forceCPU = args.includes('--cpu');
const forceGPU = args.includes('--gpu');

function findWarpspec() {
  if (process.env.WARPSPEC_BIN && existsSync(process.env.WARPSPEC_BIN)) return process.env.WARPSPEC_BIN;
  const candidates = [
    join(homedir(), '.local/bin/warpspec'),
    join(homedir(), '.warpspec/bin/warpspec'),
    '/opt/homebrew/bin/warpspec',
    '/usr/local/bin/warpspec'
  ];
  const probe = spawnSync('which', ['warpspec'], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim();
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

const WARPSPEC = findWarpspec();
if (!WARPSPEC) {
  console.error('✗ warpspec binary not found. Install with:\n'
    + '  curl -LSfs https://github.com/praveenperera/warpspec/releases/latest/download/install.sh | sh');
  process.exit(1);
}

function runWarpspec(subargs) {
  return spawnSync(WARPSPEC, subargs, { cwd: TOOLS, encoding: 'utf8' });
}

function detectGPU() {
  if (forceCPU) return { usable: false, label: 'CPU (--cpu)' };
  const doc = runWarpspec(['doctor']);
  const out = (doc.stdout || '') + '\n' + (doc.stderr || '');
  const m = out.match(/\[ok\s*\]\s*GPU:\s*(.+)/);
  if (m) return { usable: true, label: m[1].trim() };
  if (forceGPU) {
    console.error('✗ --gpu requested, but `warpspec doctor` reports no usable GPU:\n' + out);
    process.exit(1);
  }
  return { usable: false, label: 'CPU (Cranelift JIT)' };
}

let passed = 0, failed = 0;
function ok(msg) { passed++; console.log(`  ✓ ${msg}`); }
function bad(msg, detail) {
  failed++;
  console.log(`  ✗ ${msg}`);
  if (detail) console.log(`      ${String(detail).trim().split('\n').join('\n      ')}`);
}

function parseLastJSON(text) {
  const lines = String(text || '').trim().split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]); } catch {}
  }
  try { return JSON.parse(text); } catch { return null; }
}

/* Trace conformance checks are independent (~4s each), so they are queued and run in
 * parallel at the end; their results print in the order they were queued. */
const conformQueue = [];
function conformTrace(specName, cfgName, entries, label, extraFlags = ['--no-stutter']) {
  const body = entries.map(e => JSON.stringify(
    e.action ? { state: e.state, action: e.action } : { state: e.state }
  )).join('\n') + '\n';
  if (process.env.FR_TLA_DUMP) writeFileSync(join(process.env.FR_TLA_DUMP, `${label.replace(/[^\w.-]+/g, '_')}.jsonl`), body);
  conformQueue.push({ specName, cfgName, body, label, extraFlags });
}

async function drainConform() {
  const { spawn } = await import('node:child_process');
  const { availableParallelism } = await import('node:os');
  const run = (job) => new Promise(resolve => {
    const tmp = mkdtempSync(join(tmpdir(), 'fr-tla-trace-'));
    const tracePath = join(tmp, 'trace.jsonl');
    writeFileSync(tracePath, job.body);
    const child = spawn(WARPSPEC, ['conform', join(HERE, `${job.specName}.tla`), join(HERE, job.cfgName), tracePath, ...job.extraFlags, '--json'], { cwd: TOOLS });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('close', status => { rmSync(tmp, { recursive: true, force: true }); resolve({ status, stdout: out, stderr: err }); });
  });
  const results = new Array(conformQueue.length);
  let next = 0;
  const worker = async () => { while (next < conformQueue.length) { const i = next++; results[i] = await run(conformQueue[i]); } };
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, worker));
  conformQueue.forEach((job, i) => {
    const res = results[i];
    const report = parseLastJSON(res.stdout);
    if (res.status === 0 && report && report.verdict === 'conforms') {
      ok(`conform ${job.label.padEnd(46)} → ${job.specName} (${report.matched}/${report.observations} steps)`);
    } else {
      const detail = report ? JSON.stringify(report.mismatch || report.violation || report.error, null, 2)
                            : (res.stderr || res.stdout);
      bad(`conform ${job.label} → ${job.specName} failed (exit ${res.status})`, detail);
    }
  });
  conformQueue.length = 0;
}

/* ----------------------------------------------------- 1. SANY check --- */

const SPECS = ['TableLink', 'SessionProtocol', 'PauseClock', 'FRRunner'];
const sany = runWarpspec(['sany', ...SPECS.map(s => join(HERE, `${s}.tla`))]);
if (sany.status === 0) {
  ok(`SANY parse & typecheck (${SPECS.join(', ')})`);
} else {
  bad('SANY parse & typecheck failed', sany.stderr || sany.stdout);
}

/* -------------------------------------------- 2. Exhaustive checking --- */

const gpu = detectGPU();
for (const spec of SPECS) {
  const tlaPath = join(HERE, `${spec}.tla`);
  const gpuCfg = join(HERE, `${spec}_gpu.cfg`);
  const useGPU = gpu.usable && existsSync(gpuCfg);
  const cfgPath = useGPU ? gpuCfg : join(HERE, `${spec}.cfg`);
  // The CI-sized models are small: the interpreter settles each in a second or two,
  // where compiling one first costs tens of seconds.
  const flags = useGPU ? ['--gpu', '--json'] : ['--cpu', '--cpu-backend', 'interp', '--json'];
  const t0 = Date.now();
  const res = runWarpspec(['check', tlaPath, cfgPath, ...flags]);
  const ms = Date.now() - t0;
  const report = parseLastJSON(res.stdout);
  if (res.status === 0 && report && report.result === 'ok') {
    const distinct = report.stats?.distinct?.toLocaleString('en-US') ?? '?';
    const generated = report.stats?.generated?.toLocaleString('en-US') ?? '?';
    const depth = report.stats?.depth ?? '?';
    const engine = useGPU ? gpu.label : 'CPU';
    ok(`model ${spec.padEnd(18)} ${distinct} distinct / ${generated} states (depth ${depth}) on ${engine} · ${ms}ms`);
  } else {
    bad(`model ${spec} failed (exit ${res.status})`, res.stderr || res.stdout);
  }
}

/* ------------------------------------------- 3. TLA+ protocol mutants --- */

const PROTOCOL_MUTANTS = [
  { flag: 'FixAwayLobbyBug',       wantInvariant: 'NoActivePlayWhilePlayerNotReady' },
  { flag: 'FixBundleFetchPauseBug', wantInvariant: 'NoActivePlayWhilePlayerNotReady' },
  { flag: 'FixSwitchGameLeftBug',  wantInvariant: 'NoZombieLeftInLobby' },
  { flag: 'FixBundleFailBug',      wantInvariant: 'HonestLoadingHold' },
  { flag: 'FixBackgroundRejoinBug', wantInvariant: 'NoActivePlayWhilePlayerNotReady' }
];
const baseSessionCfg = readFileSync(join(HERE, 'SessionProtocol.cfg'), 'utf8');
for (const m of PROTOCOL_MUTANTS) {
  const tmp = mkdtempSync(join(tmpdir(), 'fr-tla-mut-'));
  try {
    const mutCfg = join(tmp, 'SessionProtocol_mut.cfg');
    writeFileSync(mutCfg, baseSessionCfg.replace(`${m.flag} = TRUE`, `${m.flag} = FALSE`));
    const res = runWarpspec(['check', join(HERE, 'SessionProtocol.tla'), mutCfg, '--cpu-backend', 'interp', '--json']);
    const report = parseLastJSON(res.stdout);
    const prop = report?.violation?.property || '';
    if (res.status === 12 && prop === m.wantInvariant) {
      ok(`mutant ${m.flag}=FALSE caught by ${prop} (${report.trace?.length ?? '?'}-step counterexample)`);
    } else {
      bad(`mutant ${m.flag}=FALSE survived or hit unexpected error (exit ${res.status}, prop=${prop})`,
          res.stderr || res.stdout);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/* -------------------------- 4. Shared scenarios & Swift JSONL traces --- */

const scenariosPath = join(TOOLS, 'conformance/tla-scenarios.json');
const scenarios = JSON.parse(readFileSync(scenariosPath, 'utf8'));
for (const sc of scenarios.tableLink) {
  const entries = [{ state: sc.initial }, ...sc.steps.map(s => ({ action: s.op, state: s.expect }))];
  conformTrace('TableLink', 'TableLink.cfg', entries, `scenario:${sc.name}`);
}
for (const sc of scenarios.sessionProtocol) {
  const entries = [{ state: sc.initial }, ...sc.steps.map(s => ({ action: s.op, state: s.expect }))];
  conformTrace('SessionProtocol', 'SessionProtocol.cfg', entries, `scenario:${sc.name}`);
}

const tracesDir = join(HERE, 'traces');
if (existsSync(tracesDir)) {
  const swiftTraces = readdirSync(tracesDir).filter(f => f.startsWith('swift-') && f.endsWith('.jsonl')).sort();
  for (const file of swiftTraces) {
    const specName = file.includes('tablelink-') ? 'TableLink' : 'SessionProtocol';
    conformQueue.push({ specName, cfgName: `${specName}.cfg`, body: readFileSync(join(tracesDir, file), 'utf8'),
                        label: `swift:${file.replace(/^swift-|\.jsonl$/g, '')}`, extraFlags: ['--no-stutter'] });
  }
}

/* ------------------------------- 5. Live JS SDK & Runner conformance --- */

// 5a. Real table-sdk.js (installTimerShim) + fr-game.js (FR.clock) -> PauseClock.tla
{
  const tableSDK = (await import(pathToFileURL(join(TOOLS, 'sdk/table-sdk.js')).href)).default;
  const FR = (await import(pathToFileURL(join(TOOLS, 'sdk/fr-game.js')).href)).default;

  // Build a controlled unit-tick wall clock (1 unit = 1000ms) matching PauseClock.cfg:
  // TimerDelay = 4, StreamPeriod = 2, MaxWall = 8.
  let wallUnits = 0;
  const jobs = new Map();
  let nextNative = 1;
  const fakeWin = {
    Date: { now: () => wallUnits * 1000 },
    setTimeout(fn, ms) {
      const id = nextNative++;
      jobs.set(id, { dueMs: wallUnits * 1000 + Math.max(0, ms), fn, everyMs: 0 });
      return id;
    },
    clearTimeout(id) { jobs.delete(id); },
    setInterval(fn, ms) {
      const id = nextNative++;
      jobs.set(id, { dueMs: wallUnits * 1000 + ms, fn, everyMs: ms });
      return id;
    },
    clearInterval(id) { jobs.delete(id); }
  };

  // Patch global Date.now temporarily inside installTimerShim by scoping Date on fakeWin;
  // note installTimerShim reads global Date.now(), so override Date.now cleanly during the synchronous trace.
  const realDateNow = Date.now;
  const entries = [];
  try {
    Date.now = () => wallUnits * 1000;
    const shim = tableSDK.installTimerShim(fakeWin);
    let trueGame = 0;
    let pausedSince = 0, pausedTotal = 0;
    let timerFired = false;
    fakeWin.setTimeout(() => { timerFired = true; }, 4000);

    let hostClockUnits = 0;
    let sinceStream = 0;
    let lastStreamed = 0;
    const historyStates = [{ now: 0 }];

    const livePhoneClock = FR.clock(null, () => Math.round(fakeWin.__frGameNow() / 1000) * 1000);
    livePhoneClock.see({ now: 0 });
    let phoneNowU = 0, phoneSeenU = 0;

    let rebuiltActive = false, rebuiltClock = null, rebuiltNowU = 0, rebuiltSeenU = 0;

    const snap = (action) => ({
      ...(action ? { action } : {}),
      state: {
        wallTime: wallUnits,
        trueGameTime: trueGame,
        paused: shim.isPaused(),
        pausedSince,
        pausedTotal,
        timerArmed: !timerFired,
        hostClockNow: hostClockUnits,
        sinceLastStream: sinceStream,
        lastStreamedNow: lastStreamed,
        phoneNowMs: phoneNowU,
        phoneSeenGameNow: phoneSeenU,
        rebuiltActive,
        rebuiltNowMs: rebuiltNowU,
        rebuiltSeenGameNow: rebuiltSeenU
      }
    });

    const stepWall = () => {
      wallUnits += 1;
      if (!shim.isPaused()) {
        trueGame += 1;
        hostClockUnits += 1;
        sinceStream += 1;
        if (sinceStream === 2) {
          sinceStream = 0;
          lastStreamed = hostClockUnits;
          const st = { now: hostClockUnits * 1000 };
          historyStates.push(st);
          livePhoneClock.see(st);
          phoneNowU = hostClockUnits;
          phoneSeenU = Math.round(fakeWin.__frGameNow() / 1000);
          if (rebuiltActive) {
            rebuiltClock.see(st);
            rebuiltNowU = hostClockUnits;
            rebuiltSeenU = phoneSeenU;
          }
        }
      }
      entries.push(snap('WallTick'));
    };

    entries.push(snap(null));

    // Tick 1 unpaused
    stepWall();
    // Pause at wall=1 with 3s left on the 4s timer!
    shim.setPaused(true);
    pausedSince = wallUnits;
    entries.push(snap('Pause'));

    // 3 ticks of wall time pass while paused (wall 1 -> 4; game time stays at 1!)
    stepWall();
    stepWall();
    stepWall();
    // Verify no due jobs fire while paused even though wallTime == 4000ms!
    for (const [id, j] of [...jobs]) {
      if (j.dueMs <= wallUnits * 1000) { jobs.delete(id); j.fn(); }
    }
    if (timerFired) throw new Error('timer shim left a native job armed while paused');

    // Resume at wall=4 (pausedTotal becomes 3)
    shim.setPaused(false);
    pausedTotal += (wallUnits - pausedSince);
    entries.push(snap('Resume'));

    // Tick 2 of game time (wall=5, triggers StreamPeriod=2 broadcast at hostClock=2)
    stepWall();
    // Tick 3 of game time (wall=6, hostClock=3, lastStreamed=2)
    stepWall();

    // Cold rebuild of a second phone mid-flight: replays historyStates [0, 2000] in one burst at GameNow=3!
    rebuiltActive = true;
    rebuiltClock = FR.clock(null, () => Math.round(fakeWin.__frGameNow() / 1000) * 1000);
    for (const st of historyStates) rebuiltClock.see(st);
    rebuiltNowU = lastStreamed;
    rebuiltSeenU = Math.round(fakeWin.__frGameNow() / 1000);
    entries.push(snap('ColdRebuildPhone'));
    // Check FR.clock's actual extrapolated reading matches RebuiltExtrapolatedNow (within StreamPeriod=2s)!
    const driftSec = (hostClockUnits * 1000 - rebuiltClock.now()) / 1000;
    if (driftSec < 0 || driftSec > 2) throw new Error(`unexpected FR.clock cold rebuild drift: ${driftSec}s`);

    // Tick 4 of game time (wall=7, game=4 == TimerDelay!)
    stepWall();
    // Fire due timer at wall=7 (7000ms == rearmed 4000ms + 3000ms remaining!)
    for (const [id, j] of [...jobs]) {
      if (!j.everyMs && j.dueMs <= wallUnits * 1000) { jobs.delete(id); j.fn(); }
    }
    if (!timerFired) throw new Error('rearmed timer did not fire at expected game time 4');
    entries.push(snap('FireTimer'));
  } finally {
    Date.now = realDateNow;
  }
  conformTrace('PauseClock', 'PauseClock.cfg', entries, 'js:table-sdk-timer-shim+fr-clock');
}

// 5b. Real runner.mjs connection / outbox / warm & cold catch-up -> TableLink.tla
{
  const { runGame } = await import(pathToFileURL(join(TOOLS, 'harness/runner.mjs')).href);
  // Create a minimal temporary 3-player bundle (p0 host + p1, p2 clients) to record exact wire deliveries.
  const tmpBundle = mkdtempSync(join(tmpdir(), 'fr-tla-runner-'));
  try {
    writeFileSync(join(tmpBundle, 'manifest.json'), JSON.stringify({
      id: 'com.test.tlarunner', version: '1.0.0', name: 'TLARunner', entry: 'index.html', minPlayers: 3, maxPlayers: 3
    }));
    writeFileSync(join(tmpBundle, 'index.html'), '<!doctype html><meta name="viewport" content="width=device-width, viewport-fit=cover"><div id="app"></div><script src="game.js"></script>');
    writeFileSync(join(tmpBundle, 'game.js'), `
      window.__applied = 0;
      window.__intentsAccepted = { p1: 0, p2: 0 };
      window.__hostSay = function (to, n) { Table.sendTo(to, { n: n }); };
      window.__clientTap = function (n) { Table.send({ tap: n }); };
      Table.onStart(function () {});
      Table.onMessage(function (from, msg) {
        if (Table.isHost && msg && msg.tap) {
          window.__intentsAccepted[from] = (window.__intentsAccepted[from] || 0) + 1;
        } else if (!Table.isHost && msg && msg.n) {
          window.__applied += 1;
        }
      });
    `);

    const t = await runGame({ game: tmpBundle, players: 3, seed: 1 });
    const hostSb = t.phoneRecord('p0') ? null : null;
    // Observe via runner's wire log and phone records!
    const state = {
      hostGen: 1,
      hostLogCount: { p1: 0, p2: 0 },
      hostLastIntent: { p1: 0, p2: 0 },
      clientGen: { p1: 1, p2: 1 },
      clientLastApplied: { p1: 0, p2: 0 },
      clientNextIntent: { p1: 0, p2: 0 },
      connected: { p1: true, p2: true }
    };
    const cloneObs = () => JSON.parse(JSON.stringify(state));
    const entries = [{ state: cloneObs() }];

    // p0 sends private message #1 to p1 through runner.mjs's real bus
    t.deliverTo('p1', { n: 1 }, 'p0');
    // Note: deliverTo bypasses history; use host Table.sendTo via host intent trigger!
    // Restart a clean runGame with host intent trigger so runner's real `post()` + `history` + `outboxQueue` run!
    writeFileSync(join(tmpBundle, 'game.js'), `
      window.__applied = 0;
      Table.onStart(function () {});
      Table.onMessage(function (from, msg) {
        if (Table.isHost && msg && msg.cmd === 'say') {
          Table.sendTo(msg.to, { n: msg.n });
        } else if (!Table.isHost && msg && msg.n) {
          window.__applied += 1;
        }
      });
    `);
    const r = await runGame({ game: tmpBundle, players: 3, seed: 1 });
    const entries2 = [{ state: cloneObs() }];

    // Host sends msg #1 to p1 (records in runner history + delivers asynchronously)
    r.send('p0', { cmd: 'say', to: 'p1', n: 1 });
    state.hostLogCount.p1 = r.wire('sendTo').filter(e => e.to === 'p1').length;
    entries2.push({ action: 'HostRecord', state: cloneObs() });
    state.clientLastApplied.p1 = r.phoneRecord('p1').timeline.filter(e => e.ev === 'message').length;
    entries2.push({ action: 'ClientDeliver', state: cloneObs() });

    // Disconnect p1 in runner.mjs
    r.disconnect('p1');
    state.connected.p1 = false;
    entries2.push({ action: 'DropLink', state: cloneObs() });

    // Host sends msg #2 to p1 while p1 is dropped (queued in runner history, NOT delivered yet!)
    r.send('p0', { cmd: 'say', to: 'p1', n: 2 });
    state.hostLogCount.p1 = r.wire('sendTo').filter(e => e.to === 'p1').length;
    state.clientLastApplied.p1 = r.phoneRecord('p1').timeline.filter(e => e.ev === 'message').length;
    entries2.push({ action: 'HostRecord', state: cloneObs() });

    // Warm reconnect p1 in runner.mjs -> catches up msg #2!
    r.reconnect('p1', { cold: false });
    state.connected.p1 = true;
    entries2.push({ action: 'WarmRejoin', state: cloneObs() });
    state.clientLastApplied.p1 = r.phoneRecord('p1').timeline.filter(e => e.ev === 'message').length;
    entries2.push({ action: 'ClientDeliver', state: cloneObs() });

    // Drop p1 again and cold-rebuild p1 (app killed -> replays msg #1 and msg #2 muted!)
    r.disconnect('p1');
    state.connected.p1 = false;
    entries2.push({ action: 'DropLink', state: cloneObs() });

    r.reconnect('p1', { cold: true });
    const coldMsgs = r.phoneRecord('p1').timeline.filter(e => e.ev === 'message').length;
    if (coldMsgs !== 2) throw new Error(`expected cold rebuild to replay 2 messages, got ${coldMsgs}`);
    state.connected.p1 = true;
    state.clientLastApplied.p1 = 0;
    entries2.push({ action: 'ColdRejoin', state: cloneObs() });
    state.clientLastApplied.p1 = 1;
    entries2.push({ action: 'ClientDeliver', state: cloneObs() });
    state.clientLastApplied.p1 = 2;
    entries2.push({ action: 'ClientDeliver', state: cloneObs() });

    conformTrace('TableLink', 'TableLink.cfg', entries2, 'js:runner-warm-and-cold-catchup');
  } finally {
    rmSync(tmpBundle, { recursive: true, force: true });
  }
}

// 5c. The real FR.mountGame over runner.mjs -> FRRunner.tla, driven by a RANDOMIZED core.
//
// The probe core does whatever the driver tells it: each intent says whether the public
// view changes, whose private views change, the next phase (play / frozen / over) and
// what happens to each declared timer (keep / new key / gone); a timer firing draws the
// same choices from the rng carried in the state. Views are just version numbers, so the
// observed wire maps one-to-one onto the spec's streams. Every step's whole observable
// state — every message to every phone, the timers the shell has armed, the refusal
// count, endGame, what each phone's mountGame holds — must be a step the spec allows.
{
  const { runGame } = await import(pathToFileURL(join(TOOLS, 'harness/runner.mjs')).href);
  const FRmod = (await import(pathToFileURL(join(TOOLS, 'sdk/fr-game.js')).href)).default;
  const NO = 99, TIMERS = ['ta', 'tb'], DELAY = { ta: 300, tb: 470 }, CLIENTS = ['p1', 'p2'], PLAYERS = ['p0', 'p1', 'p2'];
  const tmpBundle = mkdtempSync(join(tmpdir(), 'fr-tla-frrunner-'));
  writeFileSync(join(tmpBundle, 'manifest.json'), JSON.stringify({
    id: 'com.test.frrunner', version: '1.0.0', name: 'FRRunnerProbe', entry: 'index.html', minPlayers: 3, maxPlayers: 3
  }));
  writeFileSync(join(tmpBundle, 'index.html'),
    '<!doctype html><meta name="viewport" content="width=device-width, viewport-fit=cover"><div id="app"></div><script src="game.js"></script>');
  writeFileSync(join(tmpBundle, 'game.js'), `
    function applyChoices(s, c) {
      s.n += 1;
      if (c.pc) s.pv = s.n;
      (c.pv || []).forEach(function (id) { s.q[id] = s.n; });
      s.phase = c.np;
      ['ta', 'tb'].forEach(function (t) {
        if (c[t] === 'new') s.decl[t] = s.n; else if (c[t] === 'none') s.decl[t] = null;
      });
      // A frozen table must have a way out: keep a timer declared.
      if (s.phase === 'frozen' && s.decl.ta === null && s.decl.tb === null) s.decl.ta = s.n;
      // At most one effect per message, so "messages with effects" is what a phone counts.
      var fx = [];
      if (c.fa) fx.push({ to: 'all', feel: 'all-' + s.n });
      (c.ft || []).forEach(function (id) { fx.push({ to: id, feel: 'you-' + s.n }); });
      return { state: s, effects: fx };
    }
    var CORE = FR.defineGame({
      init: function (players, seed) {
        var q = {}; players.forEach(function (p) { q[p.id] = 0; });
        return { phase: 'play', n: 0, pv: 0, q: q, decl: { ta: seed % 2 ? 0 : null, tb: null }, rng: seed };
      },
      players: function () { return ['p0', 'p1', 'p2']; },
      phase: function (s) { return s.phase; },
      frozen: function (s) { return s.phase === 'frozen'; },
      intents: { act: { hidden: true, phase: 'play', step: function (ctx) { return applyChoices(ctx.state, ctx.msg); } } },
      timers: function (s) {
        var out = {};
        if (s.decl.ta !== null) out.ta = { key: s.decl.ta, delayMs: 300 };
        if (s.decl.tb !== null) out.tb = { key: s.decl.tb, delayMs: 470 };
        return out;
      },
      onTimer: function (ctx) {
        var r = FR.rng(ctx.state.rng), pick = function (l) { return l[r.int(l.length)]; };
        var ids = ['p0', 'p1', 'p2'].filter(function () { return r() < 0.4; });
        var np = r() < 0.08 ? 'over' : (r() < 0.25 ? 'frozen' : 'play');
        var c = { pc: r() < 0.6, pv: ids, np: np, ta: pick(['keep', 'new', 'none']), tb: pick(['keep', 'new', 'none']),
                  fa: r() < 0.3, ft: ['p1', 'p2'].filter(function () { return r() < 0.25; }) };
        ctx.state.rng = r.state();
        return applyChoices(ctx.state, c);
      },
      publicView: function (s) { return { pv: s.pv }; },
      privateView: function (s, id) { return { q: s.q[id] }; },
      terminal: function (s) {
        return s.phase !== 'over' ? null
          : { winnerId: 'p0', standings: [{ playerId: 'p0' }, { playerId: 'p1' }, { playerId: 'p2' }] };
      }
    });
    window.__probe = { pub: 0, priv: 0, played: 0 };
    FR.mountGame(CORE, Table, {
      onState: function (pub, priv) { window.__probe.pub = pub.pv; if (priv) window.__probe.priv = priv.q; },
      onPrivate: function (priv) { window.__probe.priv = priv.q; },
      onEffect: function () { window.__probe.played += 1; }
    });
  `);

  async function frRunnerTrace(seed, steps) {
    const r = await runGame({ game: tmpBundle, players: 3, seed });
    const rnd = FRmod.rng(seed * 101 + 3);
    const away = { p1: false, p2: false }, appliedAtDrop = {};
    const due = {};                       // timer -> virtual time it fires
    let lastArmed = {};
    // Each message is stamped with the sync that sent it: everything new on the wire
    // since the last observation came from the one step just taken.
    const stamped = { p1: [], p2: [] };
    let seen = 0, life = 0;
    const chanOf = c => {
      const wire = r.wire();
      const n = r.hostState().n;
      for (; seen < wire.length; seen++) {
        const e = wire[seen];
        for (const id of CLIENTS) {
          if (e.kind === 'broadcast') stamped[id].push({ k: 'pub', v: e.payload.s.pv, fx: !!e.payload.fx, s: n, l: life });
          else if (e.kind === 'sendTo' && e.to === id) stamped[id].push({ k: 'priv', v: e.payload.p.q, fx: !!e.payload.fx, s: n, l: life });
        }
      }
      return stamped[c].slice();
    };
    const observe = (action) => {
      const s = r.hostState(), armedNow = r.hostArmed();
      const chan = {}, applied = {}, cliPub = {}, cliPriv = {}, played = {};
      for (const c of CLIENTS) {
        chan[c] = chanOf(c);
        applied[c] = away[c] ? appliedAtDrop[c] : chan[c].length;
        const probe = r.pageGlobal(c, '__probe');
        cliPub[c] = probe.pub; cliPriv[c] = probe.priv; played[c] = probe.played;
      }
      // When a timer was (re-)armed, note when it falls due.
      for (const t of TIMERS) {
        if (armedNow[t] !== undefined && armedNow[t] !== lastArmed[t]) due[t] = r.clock.now + DELAY[t];
        if (armedNow[t] === undefined) delete due[t];
      }
      lastArmed = armedNow;
      const ver = v => (v === null || v === undefined) ? NO : v;
      return {
        ...(action ? { action } : {}),
        state: {
          phase: s.phase, step: s.n, pubVer: s.pv, privVer: { ...s.q },
          declared: { ta: ver(s.decl.ta), tb: ver(s.decl.tb) },
          armed: { ta: ver(armedNow.ta), tb: ver(armedNow.tb) },
          endGames: r.wire('endGame').length, refused: r.refusedTotal(),
          chan, applied, away: { ...away }, cliPub, cliPriv, played, screenPub: s.pv, life
        }
      };
    };
    const trace = [observe(null)];
    for (let i = 0; i < steps; i++) {
      const s = r.hostState();
      const anyAway = CLIENTS.some(c => away[c]);
      const roll = rnd();
      // The host's page dies, or its whole app: with phones away and without, frozen,
      // mid-hold, and after the end.
      if (rnd() < 0.08) {
        const app = rnd() < 0.5;
        CLIENTS.forEach(chanOf);
        life++;
        if (app) { stamped.p1 = []; stamped.p2 = []; away.p1 = away.p2 = false; }
        r.hostDies({ app });
        trace.push(observe(app ? 'HostRestore' : 'HostRebuild'));
        continue;
      }
      if (anyAway) {
        const c = CLIENTS.find(x => away[x]);
        const cold = rnd() < 0.5;
        r.reconnect(c, { cold });
        away[c] = false;
        trace.push(observe(cold ? 'ClientColdRebuild' : 'ClientWarmRejoin'));
      } else if (roll < 0.12 && s.phase !== 'over') {
        const c = rnd.pick(CLIENTS);
        appliedAtDrop[c] = chanOf(c).length;
        r.disconnect(c); away[c] = true;
        trace.push(observe('ClientDrop'));
      } else if (roll < 0.40 && Object.keys(due).length) {
        // Fire exactly the earliest armed timer (skip a tie: one observation, one firing).
        const order = Object.entries(due).sort((a, b) => a[1] - b[1]);
        if (order.length > 1 && order[0][1] === order[1][1]) continue;
        r.advance(Math.max(0, order[0][1] - r.clock.now));
        // It fired: if the core declares it again (even under the same key) the shell
        // re-arms it, so a fresh due time must be taken from this observation.
        delete lastArmed[order[0][0]]; delete due[order[0][0]];
        trace.push(observe('FireTimer'));
      } else if (roll < 0.48) {
        r.send(rnd.pick(PLAYERS), { t: 'bogus' });
        trace.push(observe('RefuseIntent'));
      } else {
        const msg = { t: 'act', pc: rnd() < 0.6, pv: PLAYERS.filter(() => rnd() < 0.4),
                      np: rnd() < 0.06 ? 'over' : (rnd() < 0.2 ? 'frozen' : 'play'),
                      ta: rnd.pick(['keep', 'new', 'none']), tb: rnd.pick(['keep', 'new', 'none']),
                      fa: rnd() < 0.3, ft: CLIENTS.filter(() => rnd() < 0.25) };
        const before = r.refusedTotal();
        r.send(rnd.pick(PLAYERS), msg);
        trace.push(observe(r.refusedTotal() > before ? 'RefuseIntent' : 'AcceptIntent'));
      }
      if (r.hostState().n >= 55) break;
    }
    return trace;
  }

  try {
    let longest = null;
    for (let seed = 1; seed <= 12; seed++) {
      const trace = await frRunnerTrace(seed, 40);
      conformTrace('FRRunner', 'FRRunner_conform.cfg', trace, `js:mountGame-random-${seed}`);
      if (!longest || trace.length > longest.length) longest = trace;
    }
    // The check must be able to fail. Tamper a real trace the way bug (b) did — the
    // public view re-broadcast when nothing in it changed — and require a mismatch.
    const k = longest.findIndex((e, i) => i > 0 && e.action === 'AcceptIntent');
    if (k > 0) {
      const bad = JSON.parse(JSON.stringify(longest.slice(0, k + 1)));
      const st = bad[k].state;
      for (const c of CLIENTS) st.chan[c].push({ k: 'pub', v: st.pubVer, fx: false, s: st.step, l: st.life });
      for (const c of CLIENTS) if (!st.away[c]) st.applied[c] = st.chan[c].length;
      const tmp = mkdtempSync(join(tmpdir(), 'fr-tla-tamper-'));
      const p = join(tmp, 'tampered.jsonl');
      writeFileSync(p, bad.map(e => JSON.stringify(e.action ? { state: e.state, action: e.action } : { state: e.state })).join('\n') + '\n');
      const res = runWarpspec(['conform', join(HERE, 'FRRunner.tla'), join(HERE, 'FRRunner_conform.cfg'), p, '--no-stutter', '--json']);
      const report = parseLastJSON(res.stdout);
      rmSync(tmp, { recursive: true, force: true });
      if (report && report.verdict !== 'conforms') ok('conform rejects a redundant broadcast (tampered trace)  → FRRunner');
      else bad('a tampered FRRunner trace (redundant broadcast) still conformed — the conformance check is vacuous');
    }
  } finally {
    rmSync(tmpBundle, { recursive: true, force: true });
  }
}

await drainConform();
console.log(failed
  ? `\n✗ ${failed} TLA+ verification check(s) failed (${passed} passed)`
  : `\n✓ all ${passed} TLA+ specs, mutants & trace conformance checks passed`);
process.exit(failed ? 1 : 0);
