/* TAPAS under harness/explore.mjs.
 *
 * Everyone picks from a hand of up to ten at once, so a single draft step at two
 * players already fans out to dozens of states and a whole game to astronomically
 * many: these walks are BOUNDED (breadth first, the opening draft steps of round one,
 * every combination of picks). Whole games — round ends, the churro majority, the
 * reshuffle — are driven through the same core and this same invariant by
 * rounds.test.mjs.
 *
 * The rules below must hold in EVERY reachable state, not just the ones a bot
 * happens to visit. The strongest are conservation: the core holds every hand, so
 * here (unlike invariants.mjs, which only sees what a phone sees) every dish can be
 * counted.
 */
const TYPES = { croqueta: 12, skewer: 12, gambas: 10, tortilla1: 5, tortilla2: 5, tortilla3: 4, aioli: 5, churro: 5 };
const DECK = Object.values(TYPES).reduce((a, b) => a + b, 0);
const HAND = { 2: 10, 3: 9, 4: 8, 5: 7 };
const ROUNDS = 3;

/* The scoring rules, written out again independently of game.js. */
export function plateScore(cards) {
  const count = (k) => cards.filter(c => c === k).length;
  let s = Math.floor(count('croqueta') / 2) * 5 + Math.floor(count('skewer') / 3) * 10;
  s += [0, 1, 3, 6, 10, 15, 21, 28][Math.min(count('gambas'), 7)];
  let aiolis = 0;
  for (const c of cards) {
    if (c === 'aioli') { aiolis++; continue; }
    const v = c === 'tortilla1' ? 1 : c === 'tortilla2' ? 2 : c === 'tortilla3' ? 3 : 0;
    if (v) { s += aiolis > 0 ? v * 3 : v; if (aiolis > 0) aiolis--; }
  }
  return s;
}

/** +6 split among the most churros, −6 among the fewest; nothing if everyone ties or nobody has one. */
export function churroBonus(order, churros) {
  const out = Object.fromEntries(order.map(id => [id, 0]));
  const n = order.map(id => churros[id]);
  const most = Math.max(...n), least = Math.min(...n);
  if (most > 0 && most !== least) {
    const top = order.filter(id => churros[id] === most), low = order.filter(id => churros[id] === least);
    top.forEach(id => { out[id] += Math.floor(6 / top.length); });
    low.forEach(id => { out[id] -= Math.floor(6 / low.length); });
  }
  return out;
}

export function invariant(s, { core, meta } = {}) {
  const ids = s.order, n = ids.length, size = HAND[n];
  if (!size) return `a table of ${n} has no hand size`;
  if (!['drafting', 'roundEnd', 'gameOver'].includes(s.phase)) return `unknown phase "${s.phase}"`;
  if (!(Number.isInteger(s.round) && s.round >= 1 && s.round <= ROUNDS)) return `round ${s.round} of ${ROUNDS}`;
  if (s.phase === 'roundEnd' && s.round >= ROUNDS) return `round ${s.round} ended without ending the game`;
  if (s.phase === 'gameOver' && s.round !== ROUNDS) return `the game ended after round ${s.round}`;
  const drafting = s.phase === 'drafting';

  // Every dish is a real one, and no dish exists more often than the deck holds it.
  const seen = {};
  const tally = (where, cards) => {
    for (const c of cards) {
      if (!(c in TYPES)) return `${where} holds unknown dish "${c}"`;
      seen[c] = (seen[c] || 0) + 1;
    }
    return null;
  };
  let why = tally('the deck', s.deck);
  for (const id of ids) why = why || tally(`${id}'s hand`, s.hands[id] || []) || tally(`${id}'s plate`, s.tableau[id] || []);
  if (why) return why;
  for (const k of Object.keys(seen)) if (seen[k] > TYPES[k]) return `${seen[k]} ${k} on the table — the deck only has ${TYPES[k]}`;

  // The deck only ever loses whole deals: 58 minus some number of tables' worth.
  const dealt = DECK - s.deck.length;
  if (dealt <= 0 || dealt % (n * size) !== 0 || dealt / (n * size) > s.round) {
    return `the deck has ${s.deck.length} cards left — not a whole number of ${n}×${size} deals from ${DECK}`;
  }

  // In a round, plate + hand is the deal for every seat; plates grow in lockstep.
  const plate = s.tableau[ids[0]].length;
  for (const id of ids) {
    const h = (s.hands[id] || []).length, t = (s.tableau[id] || []).length;
    if (h + t !== size) return `${id} holds ${h} and has ${t} on their plate — the deal was ${size}`;
    if (t !== plate) return `plates are uneven: ${ids[0]} has ${plate}, ${id} has ${t} — picks are not resolving together`;
    if (drafting && h === 0) return `${id} is drafting with an empty hand`;
    if (!drafting && h !== 0) return `the round is over but ${id} still holds ${h}`;
    // A pick is a dish in your own hand, held only while drafting.
    const p = s.picks[id];
    if (p != null && (!drafting || !s.hands[id].includes(p))) return `${id} picked ${p}, which is not in their hand (${s.phase})`;
  }
  if (drafting && ids.every(id => s.picks[id] != null)) return 'everybody picked and the picks never resolved';

  // The reveal is exactly the dish each plate gained last; the counter counts draft steps.
  if (plate === 0 ? s.reveal !== null : ids.some(id => !s.reveal || s.reveal[id] !== s.tableau[id][plate - 1])) {
    return `the reveal ${JSON.stringify(s.reveal)} is not the last dish on each plate`;
  }
  if (s.revealSeq !== (s.round - 1) * size + plate) return `revealSeq ${s.revealSeq} in round ${s.round} with ${plate} dishes plated`;

  // Churros: the running tally covers what is on the plate, plus at most every earlier round's plate.
  for (const id of ids) {
    const on = s.tableau[id].filter(c => c === 'churro').length;
    const c = s.churros[id];
    if (c < on || c > on + (s.round - 1) * size) return `${id} is credited ${c} churros with ${on} on this round's plate`;
  }

  // Scores: one per finished round, each the plate's worth; totals add up.
  const done = drafting ? s.round - 1 : s.round;
  const bonus = s.phase === 'gameOver' ? churroBonus(ids, s.churros) : null;
  for (const id of ids) {
    const sc = s.scores[id];
    if (sc.length !== done) return `${id} has ${sc.length} round scores after ${done} finished rounds`;
    if (!drafting) {
      const want = plateScore(s.tableau[id]);
      if (sc[done - 1] !== want || s.lastRound[id] !== want) {
        return `round ${s.round}: ${id}'s plate [${s.tableau[id].join(' ')}] is worth ${want}, scored ${s.lastRound[id]}`;
      }
    }
    const total = sc.reduce((a, b) => a + b, 0) + (bonus ? bonus[id] : 0);
    if (s.totals[id] !== total) return `${id} has ${s.totals[id]} points; their rounds${bonus ? ' and churros' : ''} add up to ${total}`;
  }

  // What every phone is shown agrees with the state.
  if (core) {
    const v = core.publicView(s, meta);
    if (v.handCount !== size - plate) return `phones are told ${v.handCount} cards left, hands hold ${size - plate}`;
    for (const id of ids) if (v.pickedFlags[id] !== (s.picks[id] != null)) return `phones see ${id} ${v.pickedFlags[id] ? '' : 'not '}picked`;
    for (const id of ids) {
      const p = core.privateView(s, id, meta);
      if (!p || JSON.stringify(p.hand) !== JSON.stringify(s.hands[id])) return `${id}'s phone is not sent their own hand`;
    }
  }
  return null;
}

export default {
  players: [2, 3], seeds: 2, maxStates: 8000,
  invariant
};
