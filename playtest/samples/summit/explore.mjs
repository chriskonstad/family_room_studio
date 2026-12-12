/* SUMMIT under harness/explore.mjs.
 *
 * SUMMIT is strictly two players and a round runs through a shuffled 60-card deck, so
 * its state space is far too big to walk completely: these are BOUNDED walks — every
 * play, discard and draw of both players, breadth first from the deal, for several
 * seeds (every first few turns of every one of those deals). What a bounded walk can
 * do that the playtest can't is look at the WHOLE state at every step: both hands and
 * the order of the deck, not just the public counts — so a card that is duplicated or
 * lost inside a hand, or a rule flag that outlives its turn, is caught where it
 * happens. Whole-game properties (three rounds, fresh deals, scoring) live in
 * rounds.test.mjs, which plays complete games on the same core.
 */
const ROUTES = ['glacier', 'volcano', 'jungle', 'desert', 'reef'];

function routeScore(pile) {
  if (!pile.length) return 0;
  const wagers = pile.filter(c => c.v === 0).length;
  const sum = pile.reduce((a, c) => a + c.v, 0);
  return (sum - 20) * (1 + wagers) + (pile.length >= 8 ? 20 : 0);
}

/** Every card-shaped value anywhere inside a view. */
function cardsIn(v, out = []) {
  if (Array.isArray(v)) v.forEach(x => cardsIn(x, out));
  else if (v && typeof v === 'object') {
    if (typeof v.c === 'string' && typeof v.v === 'number') out.push(v);
    else Object.values(v).forEach(x => cardsIn(x, out));
  }
  return out;
}

export default {
  walks: 4,   // random whole games per table (a long game; the gate's time budget)
  players: [2],
  seeds: 5,
  maxStates: 4000,

  invariant(s, { core, players }) {
    if (!['playing', 'roundEnd', 'gameOver'].includes(s.phase)) return `unknown phase "${s.phase}"`;
    if (s.round < 1 || s.round > 3) return `round ${s.round} of 3`;

    // Every one of the 60 cards is in exactly one place: deck, a hand, a route or a
    // discard pile. Counted by identity — three wagers and one each of 2–10 per route
    // — not just by total, so a card copied in one place and lost in another shows.
    const seen = {};
    const put = (where, c) => {
      if (!c || !ROUTES.includes(c.c) || !(c.v === 0 || (c.v >= 2 && c.v <= 10))) return `impossible card ${JSON.stringify(c)} in ${where}`;
      const k = c.c + ':' + c.v;
      seen[k] = (seen[k] || 0) + 1;
      return null;
    };
    const places = [['the deck', s.deck.draw], ['the deck discard', s.deck.discard]];
    for (const id of s.order) {
      places.push([`${id}'s hand`, s.hands[id]]);
      for (const r of ROUTES) places.push([`${id}'s ${r} route`, s.routes[id][r]]);
    }
    for (const r of ROUTES) places.push([`the ${r} discard pile`, s.discards[r]]);
    for (const [where, cards] of places) for (const c of cards) { const why = put(where, c); if (why) return why; }
    for (const r of ROUTES) {
      if (seen[r + ':0'] !== 3) return `${seen[r + ':0'] || 0} ${r} wagers in the game, the deck has 3`;
      for (let v = 2; v <= 10; v++) if (seen[r + ':' + v] !== 1) return `${seen[r + ':' + v] || 0} copies of ${r} ${v} in the game`;
    }
    if (Object.keys(seen).length !== 50) return `the game holds cards the deck never had`;

    // Routes climb; each discard pile holds only its own colour.
    for (const id of s.order) for (const r of ROUTES) {
      let top = 0, numbers = false;
      for (const c of s.routes[id][r]) {
        if (c.c !== r) return `${id}'s ${r} route holds a ${c.c} card`;
        if (c.v === 0) { if (numbers) return `${id} has a wager on top of numbers on ${r}`; }
        else { if (c.v <= top) return `${id}'s ${r} route isn't climbing`; top = c.v; numbers = true; }
      }
    }
    for (const r of ROUTES) for (const c of s.discards[r]) if (c.c !== r) return `a ${c.c} card on the ${r} discard pile`;

    // Hands: eight each, except the player on turn between their play and their draw.
    for (const id of s.order) {
      const want = s.phase === 'playing' && s.sub === 'draw' && id === s.turn ? 7 : 8;
      if (s.hands[id].length !== want) return `${id} holds ${s.hands[id].length} cards, should hold ${want}`;
    }
    if (s.phase === 'playing') {
      if (!s.order.includes(s.turn)) return `it is "${s.turn}"'s turn, but they aren't seated`;
      if (s.sub !== 'play' && s.sub !== 'draw') return `unknown sub-phase "${s.sub}"`;
      if (s.deck.draw.length === 0) return 'the deck is empty and the round is still being played';
    } else if (s.deck.draw.length !== 0) return `the round ended with ${s.deck.draw.length} cards still in the deck`;

    // The "you just fed that pile" block belongs to one turn's draw step and nothing else.
    if (s.lastDiscard) {
      if (s.phase !== 'playing' || s.sub !== 'draw') return `a discard block ${JSON.stringify(s.lastDiscard)} outlived its draw step`;
      if (s.lastDiscard.pid !== s.turn) return `the discard block belongs to ${s.lastDiscard.pid}, but it is ${s.turn}'s turn`;
      const pile = s.discards[s.lastDiscard.color];
      if (!pile.length) return `the blocked ${s.lastDiscard.color} pile is empty — the card just discarded is missing`;
    }

    // Scores: the round just ended is worth exactly what its routes are worth.
    if (s.phase !== 'playing') {
      for (const id of s.order) {
        const want = ROUTES.reduce((a, r) => a + routeScore(s.routes[id][r]), 0);
        if (!s.lastRound || s.lastRound[id] !== want) return `${id}'s routes are worth ${want}, the round scored ${s.lastRound && s.lastRound[id]}`;
      }
    }

    // Secrets: each phone's private view is its own hand, exactly — and the public
    // view carries no hand at all.
    for (const id of players) {
      const p = core.privateView(s, id);
      if (!p || JSON.stringify(p.hand) !== JSON.stringify(s.hands[id])) return `${id}'s private view is not their own hand`;
      // ...and nothing else: every card anywhere in it is one of theirs.
      const own = s.hands[id].map(c => c.c + ':' + c.v);
      const leak = cardsIn(p).find(c => !own.includes(c.c + ':' + c.v));
      if (leak) return `${id}'s private view carries ${leak.c} ${leak.v}, a card not in their hand`;
      if (cardsIn(p).length !== s.hands[id].length) return `${id}'s private view carries cards beyond their own hand`;
    }
    const pub = JSON.stringify(core.publicView(s));
    if (/"(hands|hand|draw|deck)":/.test(pub)) return 'the public view carries a hand or the deck order';
    return null;
  }
};
