/* FISHBOWL under harness/explore.mjs.
 *
 * The state space is huge — every interleaving of who writes what, every got/skip
 * at every second of every turn — so these walks are BOUNDED: they cover the whole
 * entry phase and the turns of the first rounds breadth-first, and the whole-game
 * properties (every round empties the bowl, the game ends after three) are proved by
 * driving the core to the end in rounds.test.mjs.
 *
 * The phrases are free text (a hidden intent), so hiddenMoves supplies them: one
 * phrase per writer, p0's padded past the cap so trimming and truncation are walked,
 * and an all-blank one the core must refuse.
 */
const ROUNDS = 3;
const PHASES = ['entry', 'turnReady', 'turn', 'roundOver', 'gameOver'];

export default {
  players: [4, 5],
  seeds: 2,
  maxStates: 12000,

  invariant(s, { core, meta }) {
    if (!PHASES.includes(s.phase)) return `unknown phase "${s.phase}"`;
    if (!(s.round >= 0 && s.round < ROUNDS)) return `round ${s.round} is outside the game's three rounds`;

    // Teams: every seat on exactly one team, nobody on none, pointers in range.
    const seated = s.teams.flatMap(t => t.playerIds);
    if (seated.length !== s.order.length || s.order.some(id => !seated.includes(id))) {
      return `the teams [${s.teams.map(t => t.playerIds.join(','))}] don't seat every player once`;
    }
    if (s.teams.some(t => !t.playerIds.length)) return 'a team with nobody on it';
    if (!(s.teamIdx >= 0 && s.teamIdx < s.teams.length)) return `teamIdx ${s.teamIdx} is outside the ${s.teams.length} teams`;
    for (const t of s.teams) {
      if (!(t.giverIdx >= 0 && t.giverIdx < t.playerIds.length)) return `${t.id}'s giverIdx ${t.giverIdx} is outside its roster`;
      if (t.score < 0) return `${t.id} has a negative score`;
    }

    // Phrases: every one in the bowl was written by someone here, trimmed and capped.
    const written = Object.values(s.counts).reduce((a, b) => a + b, 0);
    if (written !== s.phrases.length) return `players wrote ${written} phrases but the bowl holds ${s.phrases.length}`;
    for (const id of s.order) {
      if (!(s.counts[id] >= 0 && s.counts[id] <= 25)) return `${id} has written ${s.counts[id]} phrases (0..25)`;
      if (s.done[id] && !s.counts[id]) return `${id} is done writing with nothing in the bowl`;
    }
    for (const p of s.phrases) {
      if (typeof p !== 'string' || !p || p !== p.trim() || p.length > 40) return `a phrase in the bowl is ${JSON.stringify(p)}`;
    }

    // The bowl: distinct indices into the phrases, never more than were written.
    if (new Set(s.bowl).size !== s.bowl.length) return `a phrase is in the bowl twice: [${s.bowl}]`;
    if (s.bowl.some(i => !(i >= 0 && i < s.phrases.length))) return `the bowl holds an index outside the phrases: [${s.bowl}]`;

    // Conservation: every point is one phrase out of the bowl, and the bowl refills
    // with every phrase each round. So the scores are exactly the phrases guessed.
    const n = s.phrases.length;
    const score = s.teams.reduce((a, t) => a + t.score, 0);
    if (s.phase === 'entry') {
      if (s.bowl.length || score || s.round) return 'the bowl is in play before everyone has finished writing';
    } else {
      if (s.order.some(id => !s.done[id])) return `phase ${s.phase} with someone still writing`;
      const out = s.phase === 'gameOver' ? n : n - s.bowl.length;
      const expect = s.round * n + out;
      if (score !== expect) return `teams have ${score} points but ${expect} phrases have left the bowl by round ${s.round + 1}`;
    }
    if (s.phase === 'turnReady' || s.phase === 'turn') {
      if (!s.bowl.length) return `phase ${s.phase} with an empty bowl`;
    }
    if (s.phase === 'roundOver' && s.bowl.length) return `the round is over with ${s.bowl.length} phrases still in the bowl`;

    // The turn clock: one second per tick, and the same end on the host's clock.
    if (s.phase === 'turn') {
      if (!(s.secondsLeft >= 1 && s.secondsLeft <= 60)) return `the turn shows ${s.secondsLeft}s left`;
      const left = s.turnEnds - meta.now;
      if (!(left <= s.secondsLeft * 1000 && left > (s.secondsLeft - 1) * 1000)) {
        return `the turn shows ${s.secondsLeft}s but ends ${left}ms from now`;
      }
    } else if (s.secondsLeft !== null || s.turnEnds !== null) {
      return `phase ${s.phase} still has a turn running (${s.secondsLeft}s, ends ${s.turnEnds})`;
    }

    // The secret: the card the giver holds is the one a point takes out of the bowl,
    // and nobody else holds anything.
    const live = s.phase === 'turnReady' || s.phase === 'turn';
    const giver = live ? core.publicView(s, meta).giver : null;
    for (const id of s.order) {
      const priv = core.privateView(s, id, meta);
      if (s.phase === 'turn' && id === giver) {
        if (!priv || priv.phrase !== s.phrases[s.bowl[0]]) {
          return `the giver ${id} holds ${JSON.stringify(priv)}, not the top of the bowl ${JSON.stringify(s.phrases[s.bowl[0]])}`;
        }
      } else if (priv !== null) {
        return `${id} is privately sent ${JSON.stringify(priv)} while ${giver ? giver + ' gives' : 'no turn runs'}`;
      }
    }
    // What the giver's phone greys out is exactly what the host would refuse.
    if (s.phase === 'turn') {
      const pub = core.publicView(s, meta);
      const canSkip = core.legalMoves(s, giver, meta).some(m => m.t === 'skip');
      if (pub.canSkip !== canSkip) return `the Skip button is ${pub.canSkip ? 'live' : 'greyed out'} but the host would ${canSkip ? 'take' : 'refuse'} a skip`;
    }
    return null;
  },

  hiddenMoves(s, playerId) {
    // Writers take turns in seat order (p1 writes after p0 has): which order phrases
    // land in changes nothing but their index, and the free interleaving of N writers
    // is what kept every walk from ever reaching an ending.
    const next = s.order.find(id => !s.done[id] && !(s.counts[id] >= 1));
    if (s.phase !== 'entry' || playerId !== next) return [];
    const phrase = playerId === 'p0'
      ? '   a phrase typed well past the forty character cap   '
      : 'phrase of ' + playerId;
    return [{ t: 'addPhrase', phrase }, { t: 'addPhrase', phrase: '   ' }];
  }
};
