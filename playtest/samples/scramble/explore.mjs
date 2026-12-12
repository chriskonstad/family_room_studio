/* SCRAMBLE under harness/explore.mjs.
 *
 * The space is huge — a ninety-second round, every subset and order of the words
 * each player could bank — so these walks are BOUNDED, breadth first: every state
 * within reach of the first grid's opening moves, including every theme, every
 * "I'm done" order (so the early end of a round, the reveal, Next and the next
 * grid are all walked), and the solo table, where every word is unique.
 *
 * Words are free text, so `hiddenMoves` offers each player a representative few
 * on the CURRENT board: two real words from the grid's own solution (the same two
 * for everyone, so the cancel rule fires) and one refusal — a word that is not on
 * the grid, a word already banked, or a too-short one sent with no submission
 * number at all, which is what a hostile or old phone sends.
 *
 * The dictionary is a constant beside the core, never part of the state; solving
 * a grid costs a few ms, so the solutions are cached here by grid.
 */
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('./dict.js', import.meta.url), 'utf8') +
            readFileSync(new URL('./rules.js', import.meta.url), 'utf8');
const R = new Function('module', src + '; return SCRAMBLE_RULES;')({});

const solved = new Map();
function wordsOn(s) {
  const key = s.theme + ':' + s.grid.join('');
  let w = solved.get(key);
  if (!w) { w = R.solve(s.grid, s.theme); solved.set(key, w); }
  return w;
}

const ROUNDS = 3, PLAY = 90, READY = 3, AFTER = 6;

export default {
  players: [1, 2, 3],
  seeds: 2,
  maxStates: 6000,

  hiddenMoves(s, p) {
    if (s.phase !== 'round' || s.done[p]) return [];
    const mine = s.found[p];
    const n = mine.length + 1;
    const real = wordsOn(s).slice(0, 2);
    const out = real.filter(w => !mine.includes(w)).map(w => ({ t: 'word', w, n }));
    // One refusal per state, chosen by what this player has banked so far, so the
    // walk meets every kind without multiplying the space by each of them.
    if (!mine.length) out.push({ t: 'word', w: 'jukebox', n });                 // not on this grid
    else if (mine.length === 1) out.push({ t: 'word', w: mine[0].toUpperCase(), n });  // already banked
    else out.push({ t: 'word', w: 'zz' });                                       // no submission number, too short
    return out;
  },

  invariant(s, { core, players, meta }) {
    if (s.round < 0 || s.round >= ROUNDS) return `round ${s.round} is outside the game`;
    const cap = s.phase === 'round' ? PLAY : (s.phase === 'tally' || s.phase === 'gameOver') ? AFTER : READY;
    if (s.secondsLeft < 0 || s.secondsLeft > cap) return `${s.secondsLeft}s on the clock in "${s.phase}"`;
    if (s.grid.length !== 16) return `the grid has ${s.grid.length} cells`;
    if (JSON.stringify(s).length > 20000) return `the state is ${JSON.stringify(s).length} bytes — something is growing`;

    for (const p of players) {
      const list = s.found[p];
      if (!Array.isArray(list)) return `${p} has no word list`;
      if (new Set(list).size !== list.length) return `${p} banked a word twice: [${list}]`;
      for (const w of list) {
        const why = R.check(s.grid, w, s.theme);
        if (why) return `${p} banked "${w}", which the rules refuse (${why})`;
      }
      if ((s.phase === 'ready' || s.phase === 'setup') && (list.length || s.done[p])) {
        return `${p} has words or is done before the round started`;
      }
      if (s.acks[p] && s.phase !== 'round') return `${p} still has a verdict outside the round`;

      // Conservation: a total is exactly the rounds already banked, plus what has
      // been read out of this one.
      const banked = s.history[p].reduce((a, b) => a + b, 0);
      const live = s.phase === 'tally' ? s.points[p] : 0;
      if (s.totals[p] !== banked + live) {
        return `${p} has ${s.totals[p]} points but the rounds add up to ${banked} + ${live}`;
      }
      const want = s.phase === 'gameOver' ? ROUNDS : s.round;
      if (s.history[p].length !== want) {
        return `${p} has ${s.history[p].length} rounds on record in round ${s.round + 1} (${s.phase})`;
      }
    }

    if (s.phase === 'tally' || s.phase === 'gameOver') {
      // The rows ARE the words banked, scored by the rules — not a copy that drifted.
      const want = R.tally(s.found, s.theme).rows;
      if (JSON.stringify(want) !== JSON.stringify(s.rows)) return 'the tally does not match the words banked';
      if (s.revealed < 0 || s.revealed > s.rows.length) return `${s.revealed} of ${s.rows.length} rows read out`;
      if (s.phase === 'gameOver' && s.revealed !== s.rows.length) return 'the game ended with words unread';
      const earned = {};
      for (const row of s.rows.slice(0, s.revealed)) for (const p of row.by) earned[p] = (earned[p] || 0) + row.value;
      for (const p of players) {
        if (s.points[p] !== (earned[p] || 0)) {
          return `${p} was given ${s.points[p]} but the words read out are worth ${earned[p] || 0}`;
        }
      }
    } else if (s.rows || s.points) {
      return `a tally exists during "${s.phase}"`;
    }

    // Nothing anyone banked is in the broadcast while the round runs.
    const pub = core.publicView(s, meta);
    if (s.phase === 'round' || s.phase === 'ready') {
      if (pub.rows || pub.points || pub.totals) return `scores were published during "${s.phase}"`;
      const said = new Set();
      (function walk(v) {
        if (typeof v === 'string') said.add(v);
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
      })(pub);
      for (const p of players) for (const w of s.found[p]) {
        if (said.has(w)) return `"${w}", banked by ${p}, is in the public state mid-round`;
      }
    }
    for (const p of players) {
      if (pub.counts[p] !== s.found[p].length) return `${p}'s public count is ${pub.counts[p]}, not ${s.found[p].length}`;
      const mine = core.privateView(s, p, meta);
      if (JSON.stringify(mine.words) !== JSON.stringify(s.found[p])) return `${p}'s private list is not their words`;
    }
    return null;
  }
};
