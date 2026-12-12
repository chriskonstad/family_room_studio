#!/usr/bin/env node
/*
 * explore.mjs — exhaustive state-space exploration of a game's PURE CORE.
 *
 *     node harness/explore.mjs <key|dir> [--players 2,3] [--seeds 3] [--max-states 40000] [--verbose]
 *     node harness/explore.mjs --all
 *
 * The playtest samples games: bots, random seeds, a few hundred runs. This walks the
 * whole graph. A game built on FR.defineGame is a function (state, event) → state, so
 * from the initial state of a table we can take EVERY legal move of EVERY player and
 * EVERY timer firing, dedupe the states we reach, and keep going until nothing new
 * turns up (or a bound is hit, which the report says). At every state:
 *
 *   never throws       init, legalMoves, stepIntent, stepTimer, views, terminal, timers
 *   pure               no call mutates the state it is given
 *   deterministic      the same step twice gives the same state and effects
 *   effects            plain data, each addressed to a seat at the table, a list of
 *                      seats, 'all' or 'screen'
 *   plain data         state and views survive a JSON round trip unchanged — what the
 *                      wire and a cold rebuild carry is what the core reasons about
 *   no dead buttons    every move legalMoves offers, stepIntent accepts
 *   strangers refused  a player not at the table can't move anything
 *   no dead ends       a state that isn't over always has a legal move or an armed timer
 *   well-formed end    standings rank every seat exactly once (a {teamId} row ranks
 *                      its members); the winner is a seat or a team at the table;
 *                      an ended game offers no moves
 *   game rules         the bundle's `explore.mjs` invariant(state, ctx) → string|null
 *
 *   clock-blind        (useClock cores) nothing changes when every clock reading —
 *                      `now`, `deadline`, `*Ends` fields and meta.now — moves later
 *   TV comes and goes  (cores with onScreensChange) explored as an event like any other
 *
 * and, when the walk is COMPLETE (every reachable state visited):
 *
 *   can always finish  from every reachable state SOME sequence of events ends the game,
 *                      for the deals (seeds) walked. Not "every run ends": players who
 *                      keep passing a bomb back and forth forever are allowed to.
 *
 * Then `walks` seeded random whole games per table run every one of those checks at
 * every step all the way to an ending — the part of a game a bounded walk never
 * reaches (the last round, the deck running dry, the standings) — and fail if one
 * runs `walkSteps` steps without ending.
 *
 * Time is exactly what FR.mountGame gives the core: a core without useClock never sees
 * the clock move (meta.now is 0 — the host clock is never started), and a clock core
 * sees game time in FR.clock's 250ms ticks. A declarative timer is due delayMs after
 * the sync that armed it (re-armed only when its key changes); the earliest due fires
 * first (ties: armed first); intents happen between timer firings. Two configurations
 * are the same when the state, each timer's time-to-due and the tie order match — and,
 * for a clock core, its clock fields are compared relative to now (the clock-blind
 * check holds it to that). Hidden (free-text) intents can't be enumerated; a game with
 * one must name its inputs in `explore.mjs` (`hiddenMoves`).
 *
 * A bundle opts in by defining its rules with FR.defineGame. Per-bundle hook, beside
 * game.js (all fields optional):
 *
 *   // explore.mjs
 *   export default {
 *     players: [2, 3],              // table sizes to walk (default: min..min(max,4))
 *     seeds: 3,                     // seeds per table size
 *     maxStates: 40000,             // per (size, seed)
 *     walks: 20, walkSteps: 5000,   // random whole games per table, and their step cap
 *     invariant(state, { core, players, meta }) { return null | 'what went wrong'; },
 *     hiddenMoves(state, playerId) { return [{ t: 'guess', word: 'cat' }]; }
 *   };
 *
 * A violation prints the path from the initial state — every event, in order — so it
 * reads as a reproduction, not a mystery.
 */
import vm from 'node:vm';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadBundle, SHELL_TEAMS } from './runner.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------------------------------------- loading --- */

/** Run fr-game.js and the bundle's own scripts (not the bootstrap) in a sandbox and
 *  hand back the core FR.defineGame registered. */
export function loadCore(game) {
  const bundle = loadBundle(game);
  const sandbox = { console, Math, JSON, Date };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(join(REPO, 'sdk/fr-game.js'), 'utf8'), sandbox, { filename: 'fr-game.js' });
  for (const s of bundle.docScripts) {
    if (s.name === bundle.entry) continue;            // the createGame(...) bootstrap
    vm.runInContext(s.code, sandbox, { filename: s.name });
  }
  if (!sandbox.__frPureCore) throw new Error(`${bundle.dir}: no FR.defineGame core — define the rules at the top level of game.js`);
  return { bundle, core: sandbox.__frPureCore, FR: sandbox.FR };
}

async function loadHooks(dir) {
  const f = join(dir, 'explore.mjs');
  if (!existsSync(f)) return {};
  return (await import(pathToFileURL(f).href)).default || {};
}

/* ---------------------------------------------------------------- walk --- */

const snap = v => JSON.stringify(v);

class Violation extends Error {
  constructor(message, node) { super(message); this.node = node; }
}

/**
 * Explore one table (player list + seed): an exhaustive breadth-first walk, bounded by
 * maxStates, then `walks` seeded random whole games. Returns a report; throws Violation
 * with the offending node (and so the path from the start) attached.
 */
export function exploreTable(core, FR, opts) {
  const nodes = [];
  try { return walk(core, FR, opts, nodes); }
  catch (e) {
    if (e instanceof Violation) {
      const path = [];
      for (let n = e.node; n; n = n.parent === null || n.parent === undefined ? null : (n.chain || nodes)[n.parent]) path.push(n.event);
      e.path = path.reverse();
      if (e.node && e.node.chain) e.message = `in random game ${e.node.chain.game}: ${e.message}`;
      e.state = e.node && e.node.cfg ? e.node.cfg.state : null;
    }
    throw e;
  }
}

/** FR.clock's host tick. Game time only moves in these steps. */
const TICK = 250;
/** How far the translation check shifts every clock reading (a whole number of ticks). */
const SHIFT = 1000 * TICK;
/** Fields the clock naming contract (CLAUDE.md, FR-GAME.md) marks as clock readings. */
const isClockField = k => k === 'now' || k === 'deadline' || /Ends$/.test(k);
/** A copy of v with every numeric clock field moved by d ms. */
function shiftClock(v, d) {
  if (Array.isArray(v)) return v.map(x => shiftClock(x, d));
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const k of Object.keys(v)) out[k] = isClockField(k) && typeof v[k] === 'number' ? v[k] + d : shiftClock(v[k], d);
  return out;
}

function walk(core, FR, { players, seed, maxStates = 40000, hooks = {}, teams = null, walks = 0, walkSteps = 5000 }, nodes) {
  const ids = players.map(p => p.id);
  const hostId = ids[0];
  const teamIds = teams && teams.length ? teams.map(t => t.id) : [];
  /** The seats a standings row ranks: a player row ranks one, a team row its members. */
  const seatsOf = r => r.teamId != null && r.playerId == null
    ? players.filter(p => p.teamId === r.teamId).map(p => p.id)
    : [r.playerId];
  const usesClock = !!(core.spec.useClock || core.spec.clockStreamMs);
  const screensMatter = typeof core.spec.onScreensChange === 'function';
  const describe = core.describe();
  if (describe.some(d => d.hidden) && !hooks.hiddenMoves) {
    throw new Violation(`intent(s) ${describe.filter(d => d.hidden).map(d => d.name).join(', ')} are hidden, so nothing can enumerate them — give explore.mjs a hiddenMoves(state, playerId) hook`, { event: 'setup' });
  }
  /**
   * What FR.mountGame hands the core at real time t: without useClock the host clock
   * is never started and reads 0 forever; with it, game time moves in 250ms ticks.
   */
  const gameNow = t => usesClock ? Math.floor(t / TICK) * TICK : 0;
  const metaAt = (t, screens) => ({ hostId, teams: teams && teams.length ? teams : null, screens, now: gameNow(t) });

  /** Call fn(state) and fail if it mutated state. */
  function pure(label, state, node, fn) {
    const before = snap(state);
    let out;
    try { out = fn(); }
    catch (e) { throw new Violation(`${label} threw: ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`, node); }
    if (snap(state) !== before) throw new Violation(`${label} mutated the state it was given`, node);
    return out;
  }
  function plain(label, v, node) {
    if (v === undefined) return;
    let back;
    try { back = JSON.parse(JSON.stringify(v)); }
    catch (e) { throw new Violation(`${label} is not JSON (${e.message})`, node); }
    if (!FR.pure.equal(back, v)) {
      throw new Violation(`${label} does not survive a JSON round trip (undefined, NaN, Infinity, a function or a class instance in it?)`, node);
    }
  }

  /** Effects are plain data addressed to someone at the table (or the TV). */
  function checkEffects(label, effects, node) {
    plain(label, effects, node);
    for (const e of effects || []) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Violation(`${label}: an effect must be an object, got ${snap(e)}`, node);
      if (Object.prototype.hasOwnProperty.call(e, 'saveState')) continue;
      const to = e.to;
      const ok = to === 'all' || to === 'screen' || ids.includes(to)
        || (Array.isArray(to) && to.length && to.every(x => ids.includes(x)));
      if (!ok) throw new Violation(`${label}: effect ${snap(e)} is addressed to ${snap(to)}, who is not at the table`, node);
    }
  }

  /** FR.mountGame's sync step 3–4: end, or reconcile declarative timers. */
  function reconcile(state, armed, t, seq, screens, node) {
    const term = pure('terminal()', state, node, () => core.terminal(state, metaAt(t, screens)));
    if (term) return { armed: {}, seq, term };
    const wanted = pure('timers()', state, node, () => core.timers(state));
    const next = {};
    for (const [name, rec] of Object.entries(armed)) if (name in wanted) next[name] = rec;
    for (const [name, rec] of Object.entries(wanted)) {
      if (!next[name] || next[name].key !== rec.key) next[name] = { key: rec.key, due: t + rec.delayMs, seq: seq++ };
    }
    return { armed: next, seq, term: null };
  }

  /**
   * Two configurations are the same when everything the core can observe from here on
   * is the same. Absolute time is invisible to a core without useClock; a clock core
   * sees it only through `meta.now`, so its clock fields are keyed relative to now (the
   * translation check below holds the core to that) — which is what lets a timed game's
   * walk finish instead of every tick being a new state.
   */
  function keyOf(c) {
    const timers = Object.keys(c.armed).sort().map(n => [n, c.armed[n].key, c.armed[n].due - c.t]);
    // Tie order matters when two timers fall due together; keep their relative order.
    const order = Object.keys(c.armed).sort((a, b) => c.armed[a].seq - c.armed[b].seq);
    const state = usesClock ? shiftClock(c.state, -gameNow(c.t)) : c.state;
    return snap([state, timers, order, usesClock ? c.t - gameNow(c.t) : 0, c.screens]);
  }

  /** A clock core must not care where on the clock it is — only how far from its deadlines. */
  function translationCheck(state, t, screens, node) {
    const m = metaAt(t, screens), mm = { ...m, now: m.now + SHIFT };
    const moved = shiftClock(state, SHIFT);
    const same = (label, a, b) => {
      if (snap(a) !== snap(b)) {
        throw new Violation(`${label} changes when every clock reading moves ${SHIFT}ms later — the core uses absolute time somewhere other than fields named now/deadline/*Ends (rename the field, or keep it relative)`, node);
      }
    };
    same('terminal()', shiftClock(core.terminal(state, m), SHIFT), core.terminal(moved, mm));
    same('timers()', core.timers(state), core.timers(moved));
    same('publicView()', shiftClock(core.publicView(state, m), SHIFT), core.publicView(moved, mm));
    for (const p of ids) {
      same(`privateView(${p})`, shiftClock(core.privateView(state, p, m), SHIFT), core.privateView(moved, p, mm));
      const offered = core.legalMoves(state, p, m);
      same(`legalMoves(${p})`, offered, core.legalMoves(moved, p, mm));
      for (const msg of offered) {
        same(`stepIntent(${p}, ${snap(msg)})`, shiftClock(core.stepIntent(state, p, msg, m).state, SHIFT), core.stepIntent(moved, p, msg, mm).state);
      }
    }
  }

  /**
   * Every check on one configuration, then its successors: each player's every move,
   * the next timer, a TV coming or going. The ONE place properties are checked — the
   * exhaustive walk and the random games both go through here.
   */
  function expand(node) {
    const { state, armed, t, seq, term, screens } = node.cfg;
    const meta = metaAt(t, screens);
    const ctx = { core, players: ids, meta };
    const out = [];

    // ---- checks on the state itself ----
    plain('state', state, node);
    const pub = pure('publicView()', state, node, () => core.publicView(state, meta));
    plain('publicView', pub, node);
    for (const p of ids) plain(`privateView(${p})`, pure(`privateView(${p})`, state, node, () => core.privateView(state, p, meta)), node);
    if (hooks.invariant) {
      const why = pure('explore.mjs invariant', state, node, () => hooks.invariant(state, ctx));
      if (why) throw new Violation(why, node);
    }
    if (usesClock && !term) translationCheck(state, t, screens, node);

    if (term) {
      plain('terminal result', term, node);
      const rows = term.standings || [];
      const badTeam = rows.find(r => r.teamId != null && r.playerId == null && !teamIds.includes(r.teamId));
      if (badTeam) throw new Violation(`final standings rank team ${badTeam.teamId}, which is not at the table`, node);
      const ranked = rows.flatMap(seatsOf);
      const missing = ids.filter(p => !ranked.includes(p));
      const extra = ranked.filter((p, k) => !ids.includes(p) || ranked.indexOf(p) !== k);
      if (missing.length || extra.length) {
        throw new Violation(`final standings must rank every seat once — missing [${missing}], unknown or repeated [${extra}]`, node);
      }
      if (term.winnerId != null && !ids.includes(term.winnerId) && !teamIds.includes(term.winnerId)) throw new Violation(`winner ${term.winnerId} is not at the table`, node);
      for (const p of ids) {
        const moves = pure(`legalMoves(${p})`, state, node, () => core.legalMoves(state, p, meta));
        if (moves.length) throw new Violation(`the game is over but legalMoves(${p}) still offers ${snap(moves[0])}`, node);
      }
      return out;
    }

    // ---- intents ----
    const offeredTo = {};
    for (const p of ids) {
      const offered = pure(`legalMoves(${p})`, state, node, () => core.legalMoves(state, p, meta));
      offeredTo[p] = offered;
      const extra = hooks.hiddenMoves ? (hooks.hiddenMoves(state, p) || []) : [];
      for (const msg of [...offered, ...extra]) {
        const a = pure(`stepIntent(${p}, ${snap(msg)})`, state, node, () => core.stepIntent(state, p, msg, meta));
        if (!a.accepted) {
          if (extra.includes(msg)) continue;
          throw new Violation(`legalMoves(${p}) offered ${snap(msg)} but stepIntent refused it ('${a.why}') — a dead button`, node);
        }
        const b = core.stepIntent(state, p, msg, meta);
        if (snap(a.state) !== snap(b.state) || snap(a.effects) !== snap(b.effects)) {
          throw new Violation(`stepIntent(${p}, ${snap(msg)}) is not deterministic`, node);
        }
        checkEffects(`effects of ${snap(msg)}`, a.effects, node);
        const r = reconcile(a.state, armed, t, seq, screens, node);
        out.push({ cfg: { state: a.state, armed: r.armed, t, seq: r.seq, term: r.term, screens }, event: `${p} ${snap(msg)}` });
      }
    }

    // ---- strangers: every intent bare, and every move someone at the table may make ----
    if (!core.players(state)) {
      throw new Violation('the core declares no roster — neither seats(state) nor players(state) — so any id at all can send it intents', node);
    }
    {
      const tries = describe.map(d => ({ t: d.name })).concat(...Object.values(offeredTo));
      for (const msg of tries) {
        const r = pure('stepIntent(stranger)', state, node, () => core.stepIntent(state, '__stranger__', msg, meta));
        if (r.accepted) throw new Violation(`a player not at the table had ${snap(msg)} accepted`, node);
      }
    }

    // ---- the next timer ----
    const due = Object.entries(armed).sort((x, y) => x[1].due - y[1].due || x[1].seq - y[1].seq)[0];
    if (due) {
      const [name, rec] = due;
      const at = rec.due;
      const rest = { ...armed }; delete rest[name];
      const a = pure(`stepTimer(${name})`, state, node, () => core.stepTimer(state, name, metaAt(at, screens)));
      const b = core.stepTimer(state, name, metaAt(at, screens));
      if (snap(a.state) !== snap(b.state) || snap(a.effects) !== snap(b.effects)) throw new Violation(`stepTimer(${name}) is not deterministic`, node);
      checkEffects(`effects of timer ${name}`, a.effects, node);
      const after = a.accepted ? a.state : state;
      const r = reconcile(after, rest, at, seq, screens, node);
      out.push({ cfg: { state: after, armed: r.armed, t: at, seq: r.seq, term: r.term, screens }, event: `⏱ ${name} (+${at - t}ms)` });
    } else if (!out.length) {
      throw new Violation('stuck: the game is not over, nobody has a legal move, and no timer is armed', node);
    }

    // ---- a TV comes or goes (only for a core that listens) ----
    if (screensMatter) {
      const count = screens ? 0 : 1;
      const a = pure(`onScreensChange(${count})`, state, node, () => core.stepScreensChange(state, count, metaAt(t, count)));
      const r = reconcile(a.state, armed, t, seq, count, node);
      out.push({ cfg: { state: a.state, armed: r.armed, t, seq: r.seq, term: r.term, screens: count }, event: `📺 screens → ${count}` });
    }
    return out;
  }

  // Initial configuration: Table.onStart → core.init → sync.
  function start(node) {
    const screens = screensMatter ? 0 : null;
    let s0;
    try { s0 = core.init(FR.pure.clone(players), seed, metaAt(0, screens)); }
    catch (e) { throw new Violation(`init threw: ${e && e.message}`, node); }
    plain('init state', s0, node);
    const r0 = reconcile(s0, {}, 0, 0, screens, node);
    return { state: s0, armed: r0.armed, t: 0, seq: r0.seq, term: r0.term, screens };
  }

  // ---- 1. exhaustive breadth-first walk ----
  const index = new Map();    // key -> node id
  const edges = [];           // [from, to] for liveness
  let truncated = false, transitions = 0, terminals = 0, maxDepth = 0;
  function add(cfg, parent, event) {
    const key = keyOf(cfg);
    const hit = index.get(key);
    if (hit !== undefined) { if (parent !== null) edges.push([parent, hit]); return; }
    if (nodes.length >= maxStates) { truncated = true; return; }
    const id = nodes.length;
    const depth = parent === null ? 0 : nodes[parent].depth + 1;
    nodes.push({ cfg, parent, event, depth });
    index.set(key, id);
    if (parent !== null) edges.push([parent, id]);
    if (depth > maxDepth) maxDepth = depth;
  }
  add(start({ parent: null, event: 'init', depth: 0 }), null, 'init');
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].cfg.term) terminals++;
    for (const s of expand(nodes[i])) { transitions++; add(s.cfg, i, s.event); }
  }

  // Liveness, on a complete walk only: from every reachable state SOME sequence of
  // moves and timers ends the game. ("Can always finish" — not "every run finishes":
  // players who keep passing a bomb back and forth forever are allowed to.)
  let live = null;
  if (!truncated) {
    const back = nodes.map(() => []);
    for (const [a, b] of edges) back[b].push(a);
    const canEnd = new Uint8Array(nodes.length);
    const queue = [];
    nodes.forEach((n, k) => { if (n.cfg.term) { canEnd[k] = 1; queue.push(k); } });
    while (queue.length) for (const a of back[queue.pop()]) if (!canEnd[a]) { canEnd[a] = 1; queue.push(a); }
    const trapped = nodes.findIndex((_, k) => !canEnd[k]);
    if (trapped >= 0) throw new Violation('can never finish: no sequence of moves and timers from here ends the game', nodes[trapped]);
    live = true;
  }

  // ---- 2. random whole games: every check, all the way to an ending ----
  // A bounded walk sees the first few moves of every line; these see the END of the
  // game — the standings, the last round, the deck running dry — at every table size.
  const rnd = FR.rng(seed * 7919 + 17);
  let walkSteps_total = 0, longest = 0;
  for (let w = 0; w < walks; w++) {
    const chain = [];
    chain.game = w + 1;
    const first = { parent: null, event: 'init', chain };
    first.cfg = start(first); chain.push(first);
    let cur = first;
    for (;;) {
      if (cur.cfg.term) break;
      if (chain.length > walkSteps) {
        throw new Violation(`a random game ran ${walkSteps} steps without ending — an endless loop, or raise walkSteps in explore.mjs if the game is honestly that long`, cur);
      }
      const next = expand(cur);
      if (!next.length) break;
      // Timers carry the game forward when nobody acts; give the clock a fair share.
      const timer = next.find(s => s.event.startsWith('⏱'));
      const pickFrom = timer && rnd() < 0.25 ? [timer] : next;
      const s = rnd.pick(pickFrom);
      const node = { cfg: s.cfg, parent: chain.length - 1, event: s.event, chain };
      chain.push(node); cur = node;
    }
    expand(cur);                                   // check the ending itself
    walkSteps_total += chain.length; if (chain.length > longest) longest = chain.length;
  }

  return { states: nodes.length, transitions, terminals, depth: maxDepth, truncated, live,
           walks, walkSteps: walks ? Math.round(walkSteps_total / walks) : 0, longest };
}


/* ----------------------------------------------------------------- CLI --- */

/** Seats p0…p(n-1). With teams, dealt round-robin — the shell's smallest-team rule
 *  for a table filled in seat order (as harness/runner.mjs does). */
function seatList(n, teams = []) {
  return Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂',
    ...(teams.length ? { teamId: teams[i % teams.length].id } : {}) }));
}

export async function exploreBundle(game, opts = {}) {
  const { bundle, core, FR } = loadCore(game);
  const hooks = await loadHooks(bundle.dir);
  const min = bundle.manifest.minPlayers || 2, max = bundle.manifest.maxPlayers || min;
  const sizes = opts.players || hooks.players || Array.from({ length: Math.min(max, 4) - min + 1 }, (_, i) => min + i);
  const seeds = opts.seeds || hooks.seeds || 3;
  const maxStates = opts.maxStates || hooks.maxStates || 40000;
  const walks = opts.walks ?? hooks.walks ?? 20;
  const walkSteps = hooks.walkSteps || 5000;
  // A `"teams": "required"` bundle starts with the shell's two default teams, as in the app.
  const teams = hooks.teams || (bundle.manifest.teams === 'required' ? SHELL_TEAMS.slice(0, 2) : []);
  const rows = [];
  for (const n of sizes) {
    for (let seed = 1; seed <= seeds; seed++) {
      try {
        const r = exploreTable(core, FR, { players: seatList(n, teams), seed, maxStates, hooks, teams, walks, walkSteps });
        rows.push({ n, seed, ...r });
      } catch (e) {
        if (!(e instanceof Violation)) throw e;
        return { name: bundle.manifest.name, failure: { n, seed, message: e.message, path: e.path, state: e.state } };
      }
    }
  }
  return { name: bundle.manifest.name, rows };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const opts = {
    players: flag('--players') ? flag('--players').split(',').map(Number) : null,
    seeds: flag('--seeds') ? Number(flag('--seeds')) : null,
    maxStates: flag('--max-states') ? Number(flag('--max-states')) : null,
    walks: flag('--walks') ? Number(flag('--walks')) : null
  };
  const verbose = args.includes('--verbose');
  const samples = join(REPO, 'playtest/samples');
  const keys = args.includes('--all')
    ? readdirSync(samples).filter(d => existsSync(join(samples, d, 'manifest.json'))).sort()
    : args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--verbose' && args[i - 1] !== '--all'));
  if (!keys.length) { console.log('usage: node harness/explore.mjs <key|dir> | --all'); process.exit(2); }

  let failed = 0, explored = 0;
  for (const key of keys) {
    const res = await exploreBundle(key, opts);
    explored++;
    if (res.failure) {
      failed++;
      const f = res.failure;
      console.log(`✗ ${key}: ${f.message}`);
      console.log(`    table of ${f.n}, seed ${f.seed}. Path from the start:`);
      const shown = f.path.length > 40 ? f.path.slice(-40) : f.path;
      if (shown.length < f.path.length) console.log(`      … ${f.path.length - shown.length} earlier events`);
      for (const ev of shown) console.log(`      ${ev}`);
      console.log(`    state: ${JSON.stringify(f.state).slice(0, 800)}`);
      console.log(`    reproduce: node harness/explore.mjs ${key} --players ${f.n} --seeds ${f.seed}`);
      continue;
    }
    const total = res.rows.reduce((a, r) => a + r.states, 0);
    const complete = res.rows.filter(r => !r.truncated);
    const endings = res.rows.reduce((a, r) => a + r.terminals, 0);
    const games = res.rows.reduce((a, r) => a + r.walks, 0);
    const longest = Math.max(0, ...res.rows.map(r => r.longest));
    const deals = n => [...new Set(res.rows.filter(r => r.n === n).map(r => r.seed))].join(',');
    const proven = [...new Set(complete.map(r => r.n))].filter(n => complete.filter(r => r.n === n).length === res.rows.filter(r => r.n === n).length);
    console.log(`✓ ${key.padEnd(10)} ${total.toLocaleString()} states over ${res.rows.length} tables, ${endings.toLocaleString()} endings`
      + ` · ${complete.length}/${res.rows.length} walked completely`
      + (proven.length ? ` (can always finish: ${proven.map(n => `${n}p deals ${deals(n)}`).join('; ')})` : '')
      + (games ? ` · ${games} random games all ended (longest ${longest} steps)` : ''));
    if (verbose) for (const r of res.rows) {
      console.log(`    ${r.n} players seed ${r.seed}: ${r.states} states, ${r.transitions} transitions, ${r.terminals} endings, depth ${r.depth}`
        + `${r.truncated ? ' (bounded)' : ' (complete)'}${r.walks ? ` · ${r.walks} random games, ~${r.walkSteps} steps each` : ''}`);
    }
  }
  console.log(failed ? `\n✗ ${failed} game(s) violated a property` : `\n✓ ${explored} pure core(s) explored`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
