/*
 * rounds.test.mjs — whole games of FISHBOWL, driven through the pure core.
 *
 *   node playtest/samples/fishbowl/rounds.test.mjs
 *
 * The explorer checks every state it reaches, but FISHBOWL's space is far too big to
 * walk to the end, and some of its rules are about a whole game, not any one state:
 * the bowl refills with every phrase each round (in a fresh order), the turn passes
 * team to team and each team's givers take turns, every point goes to the team that
 * is up, a turn left to run out ends at sixty seconds, and the game ends after the
 * third round with every team ranked once. This plays whole games — a seeded mix of
 * got, skip and letting the clock run — and checks each of those along the way.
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
function ok(what, cond) { if (!cond) throw new Error(what); }

const seats = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, emoji: '🙂' }));
/** The shell's lobby: two (or more) teams, dealt round-robin in seat order. */
const SHELL = [{ id: 't0', name: 'Red Team', color: '#e0564b' }, { id: 't1', name: 'Blue Team', color: '#4a90e0' },
               { id: 't2', name: 'Green Team', color: '#43b06b' }];
function lobby(n, k) {
  const players = seats(n).map((p, i) => ({ ...p, teamId: SHELL[i % k].id }));
  const teams = SHELL.slice(0, k).map(t => ({ ...t, playerIds: players.filter(p => p.teamId === t.id).map(p => p.id) }));
  return { players, teams };
}

function must(res, what) {
  if (!res.accepted) throw new Error(`${what} was refused ('${res.why}')`);
  return res.state;
}

/**
 * Play one game to the end. `perPlayer` phrases each; in a turn the giver gets it
 * (60%), skips (15%) or lets a second pass (25%). Returns a log of what happened.
 */
function play({ n = 4, k = 2, seed = 1, perPlayer = 2, hold = 0.25, withTeams = true } = {}) {
  const { players, teams } = lobby(n, k);
  const meta = now => ({ hostId: 'p0', teams: withTeams ? teams : null, now });
  let now = 0;
  let s = core.init(players, seed, meta(0));
  const r = FR.rng(seed * 7919);
  for (const p of players) {
    for (let j = 0; j < perPlayer; j++) s = must(core.stepIntent(s, p.id, { t: 'addPhrase', phrase: `${p.id} phrase ${j}` }, meta(now)), 'addPhrase');
  }
  for (const p of players) s = must(core.stepIntent(s, p.id, { t: 'doneEntry' }, meta(now)), 'doneEntry');

  const log = { teams: s.teams.map(t => ({ id: t.id, playerIds: t.playerIds.slice() })), rounds: [], turns: [], points: [], timeouts: [], final: null, state: null };
  let guard = 0;
  while (!core.terminal(s, meta(now))) {
    if (++guard > 20000) throw new Error('the game did not end');
    const pub = core.publicView(s, meta(now));
    if (s.phase === 'turnReady') {
      if (!log.rounds[s.round]) log.rounds[s.round] = s.bowl.slice();
      log.turns.push({ round: s.round, team: pub.activeTeamId, giver: pub.giver });
      s = must(core.stepIntent(s, pub.giver, { t: 'begin' }, meta(now)), 'begin');
    } else if (s.phase === 'turn') {
      const x = r();
      if (x < hold) {
        // A second passes. The turn's own 60s timer is due at the same moment as the
        // sixtieth tick, and was armed first, so it fires first (as the shell does).
        now += 1000;
        if (s.secondsLeft === 1) {
          const before = s.bowl.slice();
          s = must(core.stepTimer(s, 'turn', meta(now)), 'turn timer');
          log.timeouts.push({ team: pub.activeTeamId, before, after: s.bowl.slice(), phase: s.phase });
        } else {
          const left = s.secondsLeft;
          s = must(core.stepTimer(s, 'tick', meta(now)), 'tick');
          ok(`a tick took the clock from ${left} to ${s.secondsLeft}`, s.secondsLeft === left - 1);
        }
      } else if (x < hold + 0.15 && pub.canSkip) {
        s = must(core.stepIntent(s, pub.giver, { t: 'skip' }, meta(now)), 'skip');
      } else {
        const scores = Object.fromEntries(s.teams.map(t => [t.id, t.score]));
        s = must(core.stepIntent(s, pub.giver, { t: 'got' }, meta(now)), 'got');
        log.points.push({ team: pub.activeTeamId, scores, after: Object.fromEntries(s.teams.map(t => [t.id, t.score])) });
      }
    } else if (s.phase === 'roundOver') {
      s = must(core.stepIntent(s, 'p0', { t: 'next' }, meta(now)), 'next');
    } else {
      throw new Error(`stuck in phase ${s.phase}`);
    }
  }
  log.final = core.terminal(s, meta(now));
  log.state = s;
  return log;
}

test('every round refills the bowl with every phrase, freshly shuffled', () => {
  let sameOrder = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const g = play({ seed, n: 4 + (seed % 5) });
    const all = g.state.phrases.length;
    ok(`seed ${seed}: ${g.rounds.length} rounds were played, not 3`, g.rounds.length === 3);
    g.rounds.forEach((bowl, i) => {
      ok(`seed ${seed}: round ${i + 1} started with [${bowl}], not all ${all} phrases`,
         bowl.length === all && new Set(bowl).size === all && bowl.every(x => x >= 0 && x < all));
    });
    if (JSON.stringify(g.rounds[0]) === JSON.stringify(g.rounds[1]) && JSON.stringify(g.rounds[1]) === JSON.stringify(g.rounds[2])) sameOrder++;
  }
  ok(`${sameOrder}/30 games dealt the bowl in the same order all three rounds`, sameOrder === 0);
});

test('the game ends after the third round, every team ranked once, the winner on top', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const k = 2 + (seed % 2);
    const g = play({ seed, n: 4 + (seed % 6), k });
    const f = g.final, all = g.state.phrases.length;
    const ids = g.teams.map(t => t.id);
    const ranked = f.standings.map(r => r.teamId);
    ok(`seed ${seed}: standings rank [${ranked}], not every team [${ids}] once`,
       ranked.length === ids.length && ids.every(id => ranked.includes(id)));
    ok(`seed ${seed}: standings are not in score order`, f.standings.every((r, i) => !i || f.standings[i - 1].score >= r.score));
    ok(`seed ${seed}: the winner ${f.winnerId} isn't the top team`, f.winnerId === f.standings[0].teamId);
    const total = f.standings.reduce((a, r) => a + r.score, 0);
    ok(`seed ${seed}: ${total} points across three rounds of ${all} phrases`, total === 3 * all);
    const tie = f.standings.length > 1 && f.standings[0].score === f.standings[1].score;
    ok(`seed ${seed}: a ${tie ? 'tie' : 'clear win'} titled ${JSON.stringify(f.title)}`, tie ? f.title === 'It’s a tie!' : f.title === undefined);
  }
});

test('every point goes to the team that is up, and only to it', () => {
  for (let seed = 1; seed <= 30; seed++) {
    for (const p of play({ seed, n: 5, k: 2 + (seed % 2) }).points) {
      for (const [team, before] of Object.entries(p.scores)) {
        const want = before + (team === p.team ? 1 : 0);
        ok(`seed ${seed}: ${team} went ${before} → ${p.after[team]} on a point for ${p.team}`, p.after[team] === want);
      }
    }
  }
});

test('the turn passes team to team, and each team\'s givers take turns in seat order', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const k = 2 + (seed % 2);
    const g = play({ seed, n: 4 + (seed % 7), k, hold: 0.6, perPlayer: 3 });
    const order = g.teams.map(t => t.id);
    const next = {};
    g.turns.forEach((t, i) => {
      ok(`seed ${seed}: turn ${i + 1} went to ${t.team}, expected ${order[i % k]}`, t.team === order[i % k]);
      const team = g.teams.find(x => x.id === t.team);
      const want = team.playerIds[(next[t.team] || 0) % team.playerIds.length];
      ok(`seed ${seed}: turn ${i + 1}: ${t.giver} gave for ${t.team}, expected ${want}`, t.giver === want);
      next[t.team] = (next[t.team] || 0) + 1;
    });
  }
});

test('a turn left to run out ends at sixty seconds, keeps its card in the bowl, and passes on', () => {
  let seen = 0;
  for (let seed = 1; seed <= 20; seed++) {
    for (const t of play({ seed, n: 4, hold: 0.7 }).timeouts) {
      seen++;
      ok(`seed ${seed}: a timed-out turn changed the bowl [${t.before}] → [${t.after}]`, JSON.stringify(t.before) === JSON.stringify(t.after));
      ok(`seed ${seed}: a timed-out turn left the game in ${t.phase}`, t.phase === 'turnReady');
    }
  }
  ok('no turn ever ran out — the test never let the clock run', seen > 0);
  // And exactly sixty: fifty-nine ticks leave one second; the turn timer ends it.
  const { players, teams } = lobby(4, 2);
  const meta = now => ({ hostId: 'p0', teams, now });
  let s = core.init(players, 1, meta(0));
  for (const p of players) s = must(core.stepIntent(s, p.id, { t: 'addPhrase', phrase: 'x ' + p.id }, meta(0)), 'add');
  for (const p of players) s = must(core.stepIntent(s, p.id, { t: 'doneEntry' }, meta(0)), 'done');
  const giver = core.publicView(s, meta(0)).giver;
  s = must(core.stepIntent(s, giver, { t: 'begin' }, meta(5000)), 'begin');
  ok(`the turn ends at ${s.turnEnds} on the host's clock, not 65000`, s.turnEnds === 65000);
  ok(`timers during a turn: ${JSON.stringify(core.timers(s))}`, core.timers(s).turn.delayMs === 60000);
  // The shell re-arms a declared timer whenever its key changes: the turn's key must
  // hold still through every tick, got and skip, or its sixty seconds start over.
  const key = core.timers(s).turn.key;
  for (let i = 1; i < 60; i++) {
    s = must(core.stepTimer(s, 'tick', meta(5000 + i * 1000)), 'tick');
    if (i === 10 && s.bowl.length >= 2) s = must(core.stepIntent(s, giver, { t: 'skip' }, meta(15000)), 'skip');
    if (i === 20) s = must(core.stepIntent(s, giver, { t: 'got' }, meta(25000)), 'got');
    ok(`the turn timer's key moved ${JSON.stringify(key)} → ${JSON.stringify(core.timers(s).turn.key)} ${i}s in: it re-arms, and the turn never times out`,
       JSON.stringify(core.timers(s).turn.key) === JSON.stringify(key));
  }
  ok(`after 59 ticks the clock shows ${s.secondsLeft}`, s.secondsLeft === 1 && s.phase === 'turn');
  s = must(core.stepTimer(s, 'turn', meta(65000)), 'turn');
  ok(`after sixty seconds the game is in ${s.phase}`, s.phase === 'turnReady' && s.secondsLeft === null && s.turnEnds === null);
});

test('the shell\'s teams are the teams: rosters as dealt, empty teams dropped', () => {
  const { players, teams } = lobby(5, 2);
  const withEmpty = teams.concat([{ ...SHELL[2], playerIds: [] }]);
  const s = core.init(players, 3, { hostId: 'p0', teams: withEmpty, now: 0 });
  ok(`teams ${JSON.stringify(s.teams.map(t => [t.id, t.playerIds]))}`,
     JSON.stringify(s.teams.map(t => [t.id, t.name, t.color, t.playerIds])) ===
     JSON.stringify(teams.map(t => [t.id, t.name, t.color, t.playerIds])));
  // Started without a team list (headless), the players' own teamIds still decide.
  const own = core.init(players, 3, { hostId: 'p0', now: 0 });
  ok(`without the list, rosters ${JSON.stringify(own.teams.map(t => t.playerIds))}`,
     JSON.stringify(own.teams.map(t => t.playerIds)) === JSON.stringify(teams.map(t => t.playerIds)));
});

test('a phrase goes in trimmed and capped at forty characters; a blank one is refused', () => {
  const { players, teams } = lobby(4, 2);
  const meta = { hostId: 'p0', teams, now: 0 };
  let s = core.init(players, 1, meta);
  const long = '  ' + 'abcdefghij'.repeat(6) + '  ';
  s = must(core.stepIntent(s, 'p1', { t: 'addPhrase', phrase: long }, meta), 'a long phrase');
  ok(`stored ${JSON.stringify(s.phrases[0])}`, s.phrases[0] === long.trim().slice(0, 40));
  for (const blank of ['', '   ', null, undefined]) {
    const r = core.stepIntent(s, 'p1', { t: 'addPhrase', phrase: blank }, meta);
    ok(`a blank phrase (${JSON.stringify(blank)}) was accepted`, !r.accepted);
  }
  ok('doneEntry is refused before writing anything', !core.stepIntent(s, 'p2', { t: 'doneEntry' }, meta).accepted);
});

console.log(out.join('\n'));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
