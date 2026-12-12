/* HOLD'EM under harness/explore.mjs.
 *
 * Betting makes the whole tournament far too big to walk: four raise sizes, a call, a
 * check and a fold at every decision, for every player, for as many hands as the blinds
 * allow. So these are BOUNDED walks — breadth first, so every betting line of the first
 * hand (heads-up: into the second and third), every run-out and every showdown beat they
 * reach is visited, not sampled. Whole tournaments are tournament.test.mjs's job.
 *
 * What the walk is for is what no single played game shows: the laws below hold in
 * EVERY state those hands can reach — the chips are all there, the pot is what was put
 * in, the deck is one deck, the turn is on someone who can act, the hold is a hold, and
 * every pot went to the hand the cards say it should.
 */
import R from './rules.js';

const LEVELS = [[5, 10], [10, 20], [20, 40], [40, 80], [75, 150],
                [150, 300], [300, 600], [600, 1200], [1500, 3000]];
const BOARD_FOR = { preflop: 0, flop: 3, turn: 4, river: 5 };
const BURNS_FOR = { 0: 0, 3: 1, 4: 2, 5: 3 };
const STATUSES = ['active', 'allin', 'folded', 'out'];
const sum = (o) => Object.keys(o || {}).reduce((n, k) => n + (o[k] || 0), 0);
const key = (c) => c.r + ':' + c.s;

function invariant(s, { core }) {
  const ids = s.order;
  const status = (id) => s.seats.status[id] || 'out';
  const inHand = ids.filter(id => status(id) === 'active' || status(id) === 'allin');
  const remaining = ids.filter(id => status(id) !== 'out');

  /* ---------------------------------------------------------- the chips --- */
  if (s.startChips !== 500 * ids.length) return `the table sat down with ${s.startChips} chips, not ${500 * ids.length}`;
  const stacks = sum(s.stacks), committed = sum(s.committed);
  if (stacks + committed !== s.startChips) {
    return `the table has ${stacks + committed} chips (${stacks} in stacks, ${committed} in the pot) but sat down with ${s.startChips}`;
  }
  if (sum(s.handStart) !== s.startChips) return `the stacks at the start of hand ${s.hand} add up to ${sum(s.handStart)}`;
  for (const id of ids) {
    if (!(s.stacks[id] >= 0)) return `${id} has a stack of ${s.stacks[id]}`;
    if (!(s.bet[id] >= 0)) return `${id} has a bet of ${s.bet[id]}`;
    if (s.committed[id] < s.bet[id]) return `${id} has ${s.bet[id]} in front of them but only ${s.committed[id]} committed all hand`;
    if (s.committed[id] > (s.handStart[id] || 0)) return `${id} has put ${s.committed[id]} in a hand they started with ${s.handStart[id]}`;
    if (!STATUSES.includes(status(id))) return `${id} has unknown status "${status(id)}"`;
    if (status(id) === 'out' && s.stacks[id] !== 0) return `${id} is out with ${s.stacks[id]} chips`;
  }

  /* ---------------------------------------------------------- the table --- */
  const level = Math.min(LEVELS.length - 1, Math.floor((s.hand - 1) / 5));
  if (s.level !== level || s.sb !== LEVELS[level][0] || s.bb !== LEVELS[level][1]) {
    return `hand ${s.hand} is on level ${s.level} (${s.sb}/${s.bb}); the schedule says ${level} (${LEVELS[level]})`;
  }
  if (BOARD_FOR[s.street] !== s.board.length) return `${s.board.length} cards on the board at the ${s.street}`;
  if (s.pending !== null && s.pending !== 'street' && s.pending !== 'runout') return `unknown hold "${s.pending}"`;
  if (s.pending && (s.phase !== 'betting' || s.toAct !== null)) return `a ${s.pending} beat in phase ${s.phase} with ${s.toAct} to act`;
  if (s.pending === 'runout' && inHand.filter(id => status(id) === 'active').length > 1) {
    return `the board is running out while ${inHand.filter(id => status(id) === 'active').join(', ')} can still bet`;
  }
  if (s.phase !== 'gameOver' && status(s.button) === 'out' && s.phase !== 'handEnd' && s.phase !== 'showdown') {
    return `the button is on ${s.button}, who is out`;
  }

  /* -------------------------------------------------------- the betting --- */
  if (s.phase === 'betting') {
    const maxBet = Math.max(0, ...ids.map(id => s.bet[id]));
    if (s.betToMatch !== maxBet) return `the bet to match is ${s.betToMatch} but the biggest bet out is ${maxBet}`;
    if (s.minRaise < s.bb) return `a raise may be as small as ${s.minRaise}, under the big blind of ${s.bb}`;
    // A street opens with the minimum raise back at the big blind: until somebody acts
    // nobody has raised, so nothing can have made it bigger.
    if (Object.keys(s.lastAction).length === 0 && s.minRaise !== s.bb) {
      return `nobody has acted on the ${s.street} yet but the minimum raise is ${s.minRaise}, not the big blind ${s.bb}`;
    }
    if (inHand.length < 2) return `a hand is still being bet with ${inHand.length} player(s) in it`;
    for (const id of ids) {
      if (status(id) === 'allin' && s.stacks[id] !== 0) return `${id} is all in with ${s.stacks[id]} still in front of them`;
      if (status(id) === 'active' && s.stacks[id] === 0) return `${id} is still live with no chips — they should be all in`;
      if (status(id) !== 'active' && status(id) !== 'allin' && s.bet[id] > s.betToMatch) return `${id} folded holding the biggest bet`;
    }
    if (!s.pending) {
      if (!s.toAct || status(s.toAct) !== 'active') return `the table is waiting on ${s.toAct}, whose status is "${status(s.toAct)}"`;
      if (s.seats.order[s.seats.idx] !== s.toAct) return `the table is waiting on ${s.toAct} but the turn guard is on ${s.seats.order[s.seats.idx]}`;
      if (!core.legalMoves(s, s.toAct, { hostId: ids[0] }).length) return `${s.toAct} is to act but has no legal move`;
    }
    // Before anybody has acted on a street, the action is where the rules put it.
    if (s.toAct && Object.keys(s.lastAction).length === 0) {
      const after = (from) => { const i = ids.indexOf(from); for (let k = 1; k <= ids.length; k++) { const c = ids[(i + k) % ids.length]; if (status(c) === 'active') return c; } return null; };
      const want = s.street === 'preflop' ? after(s.blindIds.bb) : after(s.button);
      if (s.toAct !== want) return `${s.toAct} is first to act on the ${s.street} but the rules say ${want}`;
    }
  } else {
    if (s.toAct !== null) return `${s.toAct} is to act in phase ${s.phase}`;
    if (committed !== 0 || sum(s.bet) !== 0) return `${committed} is still in the pot in phase ${s.phase}`;
  }

  /* ----------------------------------------------------------- the deck --- */
  // One deck: what's left of this hand's cards, the board, the burns and every hand dealt
  // are exactly the cards the hand needs (two each, three burns, five on the board) —
  // all different, every one a real card.
  const dealt = Object.values(s.hole).flat();
  const all = s.deck.concat(s.board, dealt);
  const need = 2 * Object.keys(s.hole).length + 8;
  if (all.length + BURNS_FOR[s.board.length] !== need) {
    return `${s.deck.length} in the deck, ${s.board.length} on the board, ${dealt.length} dealt and ${BURNS_FOR[s.board.length]} burned is not the ${need} this hand needs`;
  }
  if (all.some(c => !(c.r >= 2 && c.r <= 14 && c.s >= 0 && c.s <= 3))) return `a card that isn't in a deck`;
  if (new Set(all.map(key)).size !== all.length) return `the same card is in two places`;
  for (const id of inHand) if (!s.hole[id] || s.hole[id].length !== 2) return `${id} is in the hand without two cards`;
  for (const id of Object.keys(s.hole)) if (!ids.includes(id)) return `cards were dealt to "${id}", who is not at the table`;

  /* --------------------------------------------------------- the payout --- */
  if (s.phase === 'showdown') {
    const rv = s.reveal;
    if (!rv) return 'a showdown with nothing to show';
    const paid = sum(rv.won);
    if (paid !== s.lastPot) return `${s.lastPot} was in the pot but ${paid} was paid out`;
    if (rv.uncontested) {
      if (inHand.length !== 1) return `a pot was won uncontested with ${inHand.length} players still in`;
      if (Object.keys(rv.hole).length) return 'a hand won uncontested still showed cards';
      if (rv.won[inHand[0]] !== s.lastPot) return `${inHand[0]} won uncontested but was paid ${rv.won[inHand[0]]} of ${s.lastPot}`;
    } else {
      if (s.board.length !== 5) return `a showdown with ${s.board.length} cards on the board`;
      const shown = Object.keys(rv.hole).sort().join(',');
      if (shown !== inHand.slice().sort().join(',')) return `the showdown turned over [${shown}] but [${inHand}] were in the hand`;
      for (const id of inHand) {
        if (rv.hole[id].map(key).join() !== s.hole[id].map(key).join()) return `the showdown shows ${id} cards they were not dealt`;
      }
      if (sum(Object.fromEntries(rv.pots.map((p, i) => [i, p.amount]))) !== s.lastPot) return `the pots don't add up to the ${s.lastPot} in the middle`;
      if (rv.pots.length && rv.pots[0].eligible.slice().sort().join() !== inHand.slice().sort().join()) {
        return `the main pot can be won by [${rv.pots[0].eligible}] but [${inHand}] are in the hand`;
      }
      for (const pot of rv.pots) {
        if (pot.amount <= 0) return `a pot of ${pot.amount}`;
        if (!pot.eligible.length || pot.eligible.some(id => !inHand.includes(id))) return `a pot of ${pot.amount} is playable by [${pot.eligible}]`;
      }
      // Every pot to the best hand that can win it, worked out here from the cards.
      const score = {};
      for (const id of inHand) score[id] = R.evaluate(s.hole[id].concat(s.board));
      const d = ids.indexOf(s.button), fromDealer = ids.slice(d + 1).concat(ids.slice(0, d + 1));
      const want = {};
      for (const pot of rv.pots) {
        const best = pot.eligible.reduce((b, id) => (R.compare(score[id], score[b]) > 0 ? id : b), pot.eligible[0]);
        const winners = pot.eligible.filter(id => R.compare(score[id], score[best]) === 0)
          .sort((a, b) => fromDealer.indexOf(a) - fromDealer.indexOf(b));
        const share = Math.floor(pot.amount / winners.length);
        winners.forEach((id, i) => { want[id] = (want[id] || 0) + share + (i < pot.amount - share * winners.length ? 1 : 0); });
      }
      for (const id of ids) {
        if ((want[id] || 0) !== (rv.won[id] || 0)) return `hand ${s.hand}: ${id} was paid ${rv.won[id] || 0} but the cards say ${want[id] || 0}`;
      }
    }
  }

  /* --------------------------------------------------------- the ending --- */
  if (s.seats.out.length !== ids.filter(id => status(id) === 'out').length || new Set(s.seats.out).size !== s.seats.out.length) {
    return `the bust order [${s.seats.out}] disagrees with who is out`;
  }
  if (s.phase === 'gameOver') {
    if (remaining.length !== 1) return `the game is over with ${remaining.length} players left`;
    if (s.stacks[remaining[0]] !== s.startChips) return `the winner has ${s.stacks[remaining[0]]} of ${s.startChips} chips`;
  } else if (remaining.length < 2) {
    return `the game goes on with ${remaining.length} player(s) holding chips`;
  }
  if (s.phase === 'handEnd') {
    for (const id of remaining) if (!(s.stacks[id] > 0)) return `${id} is still in the game with no chips`;
  }
  return null;
}

export default {
  // Heads-up goes deepest (into the second and third hands); three and four seats
  // cover side pots, multiway run-outs and blinds that aren't the button.
  players: [2, 3, 4],
  seeds: 1,
  maxStates: 10000,
  invariant
};
