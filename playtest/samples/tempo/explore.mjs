/* TEMPO under harness/explore.mjs. The host has no clock: the track runs on each phone
 * and only its running score (`score`, hidden — a stream, not a choice) and its end
 * (`done`) reach the host. So the walk feeds every phone a few representative score
 * reports — a restarted run reporting less, a strong one, the end of the track, a
 * position past it, and the junk a hostile phone could send — in every order, from
 * every player. Solo through three phones are walked completely; four is bounded.
 */
const TRACK = 60;

export default {
  players: [1, 2, 3, 4],
  seeds: 1,                 // the seed only names the track; the rules never read it
  maxStates: 30000,

  // Offered in every phase: a report before `go` (or after the end) must be refused.
  hiddenMoves(s, p) {
    return [
      { t: 'score', score: 0, at: 1.5 },             // a reloaded phone's restarted run
      { t: 'score', score: 850, at: 31.25 },
      { t: 'score', score: 2400, at: 75 },           // a position past the end of the track
      { t: 'score', score: '1e999', at: 'soon' },    // junk: Infinity and NaN
      { t: 'done', score: 1200 }                     // the track's own end, with its score
    ];
  },

  invariant(s, { players }) {
    const ids = s.order;
    if (JSON.stringify(ids) !== JSON.stringify(players)) return `the order [${ids}] is not the table [${players}]`;
    for (const k of ['scores', 'finished', 'names', 'emojis']) {
      const keys = Object.keys(s[k]).sort().join();
      if (keys !== ids.slice().sort().join()) return `${k} covers [${keys}], not the table`;
    }
    for (const id of ids) {
      const n = s.scores[id];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return `${id} has a score of ${n}`;
      if (typeof s.finished[id] !== 'boolean') return `${id}'s finished flag is ${s.finished[id]}`;
    }
    for (const [id, a] of Object.entries(s.at)) {
      if (!ids.includes(id)) return `a track position for ${id}, who is not at the table`;
      if (typeof a !== 'number' || !Number.isFinite(a) || a < 0 || a > TRACK) return `${id} is at ${a}s of a ${TRACK}s track`;
    }
    const all = ids.every(id => s.finished[id]);
    if (s.phase === 'ready') {
      if (ids.some(id => s.finished[id])) return 'somebody finished before the track started';
      if (ids.some(id => s.scores[id] !== 0)) return 'somebody scored before the track started';
      if (Object.keys(s.at).length) return 'somebody is partway through a track that has not started';
    } else if (s.phase === 'playing') {
      if (all) return 'every player finished but the game is still playing';
    } else if (s.phase === 'over') {
      if (!all) return `the game ended with [${ids.filter(id => !s.finished[id])}] still playing`;
    } else return `unknown phase ${s.phase}`;
    return null;
  }
};
