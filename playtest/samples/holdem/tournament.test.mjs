/*
 * tournament.test.mjs — whole tournaments of HOLD'EM, played on the pure core.
 *
 *   node playtest/samples/holdem/tournament.test.mjs
 *
 * explore.mjs walks every betting line of the first hands; a whole tournament is far
 * too big to walk. These are the properties only a WHOLE game can show: it always ends,
 * with one player holding every chip; the shuffle is carried from hand to hand (a deal
 * that repeats is invisible in any single state); the button walks round the live
 * seats; the blinds climb on schedule; and the same seed plays the same tournament.
 * Every state of every game is also held to explore.mjs's invariant.
 *
 * The core is driven directly (`loadCore` from harness/explore.mjs): a seeded bot picks
 * among the moves `legalMoves` offers — mostly calling, so hands reach showdowns — and
 * the beats fire as the shell would fire them.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const BUNDLE = dirname(fileURLToPath(import.meta.url));
const REPO = process.env.FR_REPO || join(BUNDLE, '../../..');
const { loadCore } = await import(pathToFileURL(join(REPO, 'harness/explore.mjs')).href);
const { core } = loadCore(BUNDLE);
const { default: hooks } = await import(pathToFileURL(join(BUNDLE, 'explore.mjs')).href);

let pass = 0, fail = 0;
const out = [];
function test(name, fn) {
  try { fn(); pass++; out.push(`  ✓ ${name}`); } catch (e) { fail++; out.push(`  ✗ ${name}\n      ${e.message}`); }
}

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
const meta = { hostId: 'p0', screens: 0 };
const MAX_EVENTS = 20000;

/** A tiny seeded stream for the bot, separate from the game's own. */
function botRng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Play one tournament to the end. Returns every state it passed through and the result. */
function play(n, seed, { check = true } = {}) {
  const ids = seats(n).map(p => p.id);
  const rand = botRng(seed * 7919 + n);
  let s = core.init(seats(n), seed, meta);
  const states = [s];
  for (let k = 0; k < MAX_EVENTS; k++) {
    if (check) {
      const why = hooks.invariant(s, { core, players: ids, meta });
      if (why) throw new Error(`${n} players, seed ${seed}, event ${k}: ${why}`);
    }
    const term = core.terminal(s, meta);
    if (term) return { states, term };
    const moves = [];
    for (const p of ids) for (const m of core.legalMoves(s, p, meta)) moves.push([p, m]);
    if (!moves.length) {
      const t = Object.keys(core.timers(s))[0];
      if (!t) throw new Error(`${n} players, seed ${seed}: stuck in phase ${s.phase} with no move and no beat`);
      s = core.stepTimer(s, t, meta).state;
    } else {
      // Mostly check/call, sometimes raise, now and then fold: hands reach showdowns,
      // stacks get uneven, and side pots happen.
      const pick = (t) => moves.filter(([, m]) => m.t === t);
      // Raises are mostly the minimum, so stacks drift instead of shoving every hand
      // and tournaments last long enough for the blinds to climb.
      const r = rand(), raises = pick('raise');
      const pool = (r < 0.10 && pick('fold').length) ? pick('fold')
        : (r < 0.25 && raises.length) ? (rand() < 0.85 ? raises.slice(0, 1) : raises)
        : moves.filter(([, m]) => m.t !== 'fold' && m.t !== 'raise').length ? moves.filter(([, m]) => m.t !== 'fold' && m.t !== 'raise') : moves;
      const [p, m] = pool[Math.floor(rand() * pool.length)];
      const res = core.stepIntent(s, p, m, meta);
      if (!res.accepted) throw new Error(`${p} ${JSON.stringify(m)} was offered and refused (${res.why})`);
      s = res.state;
    }
    states.push(s);
  }
  throw new Error(`${n} players, seed ${seed}: still going after ${MAX_EVENTS} events (hand ${s.hand})`);
}

/** The first state of each hand, in order. */
function hands(states) {
  const seen = new Map();
  for (const s of states) if (!seen.has(s.hand)) seen.set(s.hand, s);
  return [...seen.values()];
}

const GAMES = [];
for (const n of [2, 3, 4, 6, 8]) for (let seed = 1; seed <= 6; seed++) GAMES.push([n, seed]);
const played = new Map();
const game = (n, seed) => {
  const k = n + ':' + seed;
  if (!played.has(k)) played.set(k, play(n, seed));
  return played.get(k);
};

test('every tournament ends, with one player holding every chip, and every state obeys the rules', () => {
  for (const [n, seed] of GAMES) {
    const { states, term } = game(n, seed);
    const last = states[states.length - 1];
    if (term.standings.length !== n) throw new Error(`${n} players, seed ${seed}: ${term.standings.length} ranked`);
    if (term.standings[0].playerId !== term.winnerId) throw new Error(`${n} players, seed ${seed}: the winner is not ranked first`);
    if (term.standings[0].score !== 500 * n) throw new Error(`${n} players, seed ${seed}: the winner has ${term.standings[0].score} of ${500 * n}`);
    if (new Set(term.standings.map(r => r.playerId)).size !== n) throw new Error(`${n} players, seed ${seed}: someone ranked twice`);
    // The bust order is the finishing order, last out ranked highest.
    const want = [term.winnerId].concat(last.seats.out.slice().reverse());
    if (term.standings.map(r => r.playerId).join() !== want.join()) {
      throw new Error(`${n} players, seed ${seed}: standings ${term.standings.map(r => r.playerId)} but they busted in order ${last.seats.out}`);
    }
  }
});

test('the shuffle is carried from hand to hand: no two hands deal the same cards', () => {
  for (const [n, seed] of GAMES) {
    const firsts = hands(game(n, seed).states);
    const deals = firsts.map(s => JSON.stringify(s.hole) + JSON.stringify(s.deck));
    for (let i = 1; i < deals.length; i++) {
      if (deals[i] === deals[i - 1]) throw new Error(`${n} players, seed ${seed}: hand ${firsts[i].hand} dealt exactly what hand ${firsts[i - 1].hand} did`);
    }
  }
});

test('different seeds shuffle differently', () => {
  const a = JSON.stringify(core.init(seats(4), 1, meta).hole);
  const b = JSON.stringify(core.init(seats(4), 2, meta).hole);
  if (a === b) throw new Error('seeds 1 and 2 dealt the same first hand');
});

test('the button moves one live seat a hand; the blinds sit where the rules put them', () => {
  for (const [n, seed] of GAMES) {
    const firsts = hands(game(n, seed).states);
    for (let i = 1; i < firsts.length; i++) {
      const prev = firsts[i - 1], s = firsts[i], order = s.order;
      const live = (id) => s.seats.status[id] !== 'out';
      const after = (from) => { const at = order.indexOf(from); for (let k = 1; k <= order.length; k++) { const c = order[(at + k) % order.length]; if (live(c)) return c; } return null; };
      if (s.button !== after(prev.button)) throw new Error(`${n} players, seed ${seed}, hand ${s.hand}: button on ${s.button}, but after ${prev.button} the next live seat is ${after(prev.button)}`);
      const nLive = order.filter(live).length;
      const sb = nLive === 2 ? s.button : after(s.button), bb = after(sb);
      if (s.blindIds.sb !== sb || s.blindIds.bb !== bb) {
        throw new Error(`${n} players, seed ${seed}, hand ${s.hand}: blinds ${s.blindIds.sb}/${s.blindIds.bb}, should be ${sb}/${bb}`);
      }
    }
  }
});

test('the blinds climb every five hands and never fall', () => {
  for (const [n, seed] of GAMES) {
    for (const s of hands(game(n, seed).states)) {
      const level = Math.min(8, Math.floor((s.hand - 1) / 5));
      if (s.level !== level) throw new Error(`${n} players, seed ${seed}: hand ${s.hand} is on level ${s.level}, not ${level}`);
    }
  }
});

test('every player dealt in sees exactly their own two cards, and nobody else\'s', () => {
  for (const [n, seed] of GAMES.filter(([n]) => n >= 3)) {
    for (const s of hands(game(n, seed).states)) {
      for (const id of s.order) {
        const v = core.privateView(s, id, meta);
        const want = s.hole[id] ? { hand: s.hand, cards: s.hole[id] } : null;
        if (JSON.stringify(v) !== JSON.stringify(want)) throw new Error(`hand ${s.hand}: ${id}'s private view is ${JSON.stringify(v)}`);
      }
      const pub = JSON.stringify(core.publicView(s, meta));
      if (s.phase === 'betting' && /"hole":\{"p/.test(pub)) throw new Error(`hand ${s.hand}: hole cards in the public view mid-hand`);
    }
  }
});

test('the same seed plays the same tournament', () => {
  for (const [n, seed] of [[3, 2], [6, 4]]) {
    const a = play(n, seed, { check: false }), b = play(n, seed, { check: false });
    if (JSON.stringify(a.states) !== JSON.stringify(b.states)) throw new Error(`${n} players, seed ${seed} played two different games`);
  }
});

const showdowns = GAMES.reduce((k, [n, seed]) => k + game(n, seed).states.filter(s => s.phase === 'showdown' && s.reveal && !s.reveal.uncontested && s.reveal.pots.length > 1).length, 0);
test('side pots actually happened (the bot isn\'t too timid to test them)', () => {
  if (showdowns < 5) throw new Error(`only ${showdowns} showdown states with a side pot across ${GAMES.length} tournaments`);
});

console.log(out.join('\n'));
console.log(`  (${GAMES.length} tournaments, ${[...played.values()].reduce((k, g) => k + hands(g.states).length, 0)} hands, ${[...played.values()].reduce((k, g) => k + g.states.length, 0)} states, ${showdowns} side-pot showdown states)`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
