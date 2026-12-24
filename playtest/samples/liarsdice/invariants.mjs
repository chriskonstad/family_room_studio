/*
 * Liar's Dice properties for the fuzzer — the rules only this game knows.
 * Called by the playtest after every turn and once at game end; return a string
 * to fail the run with a replayable seed, or null when all is well.
 *
 * The wire (FR.mountGame): everyone is broadcast the table, `{t:'state', s}`, with
 * nobody's dice in it until a reveal; each phone is sent its own hand privately,
 * `{t:'private', p:{ownDice, legalBids}}`, just before the table it goes with.
 * Checks on what a phone SHOWS run per phone, against its own last table — comparing
 * one phone's fresh view against another's stale one would false-positive.
 */
const shown = (table, id) => {
  const seen = table._lastState || (table._lastState = {});
  const v = table.view(id);
  if (v && v.t === 'state') seen[id] = v.s;
  return seen[id] || null;
};

/* The table broadcasts, in order — one stream every phone and the screen share. */
const tables = table => table.wire('broadcast').filter(e => e.payload && e.payload.t === 'state');

/* Your own dice are the one hand you can always see, and there must be exactly as
 * many as the public count says you hold. Read off the wire in order: every hand a
 * sync sends goes out before its table, so at each table the last hand sent to a
 * phone is the one it holds. (The host's own hand never crosses the wire.) */
function ownHands({ table }) {
  const m = table._ldHands || (table._ldHands = { i: 0, hand: {} });
  const wire = table.wire();
  for (; m.i < wire.length; m.i++) {
    const e = wire[m.i];
    if (!e.payload) continue;
    if (e.kind === 'sendTo' && e.payload.t === 'private') { m.hand[e.to] = e.payload.p; continue; }
    if (e.kind !== 'broadcast' || e.payload.t !== 'state') continue;
    const s = e.payload.s;
    for (const [id, p] of Object.entries(m.hand)) {
      if (s.phase === 'bidding' && p.ownDice.length !== (s.diceCount[id] || 0)) {
        return `round ${s.round}: ${id} holds ${p.ownDice.length} dice but is counted at ${s.diceCount[id]}`;
      }
      if (p.legalBids.length && (s.phase !== 'bidding' || s.current !== id)) {
        return `round ${s.round}: ${id} was offered bids while ${s.phase === 'bidding' ? s.current : 'nobody'} was up`;
      }
    }
  }
  return null;
}

function liarsdiceInvariantsBase({ table, players, done, result }) {
  const seen = table._diceSeen || (table._diceSeen = {});
  for (const id of players) {
    const s = shown(table, id);
    if (!s) continue;

    let total = 0;
    for (const [pid, n] of Object.entries(s.diceCount)) {
      if (!Number.isInteger(n) || n < 0) return `${pid} has ${n} dice on ${id}'s screen`;
      total += n;
    }
    if (total !== s.totalDice) {
      return `dice counts sum to ${total} but totalDice says ${s.totalDice} on ${id}'s screen`;
    }
    // Dice leave the game one challenge at a time and never come back.
    if (seen[id] !== undefined && total > seen[id]) {
      return `total dice rose from ${seen[id]} to ${total} on ${id}'s screen`;
    }
    seen[id] = total;

    const bid = s.lastBid;
    if (bid && (bid.qty < 1 || bid.face < 1 || bid.face > 6)) {
      return `impossible bid ${bid.qty} x ${bid.face} on ${id}'s screen`;
    }
    // The table never carries a cup's dice while bidding — only a reveal turns them over.
    if (s.phase === 'bidding' && (s.reveal || s.dice || s.ownDice)) {
      return `the table broadcast during bidding carries dice on ${id}'s screen`;
    }
  }
  if (done && result && result.winnerId) {
    const s = shown(table, players[0]);
    if (s && (s.diceCount[result.winnerId] || 0) <= 0) {
      return `winner ${result.winnerId} finished with no dice`;
    }
  }
  return null;
}

/* Every bid beats the one before it, within a round. Accept one that doesn't and the
 * game plays on looking perfectly healthy — the dice still add up, somebody still
 * loses one — while the one rule that makes it Liar's Dice is gone. */
function extra({ table }) {
  const m = table._ldBids || (table._ldBids = { i: 0, round: null, last: null });
  const sends = tables(table);
  for (; m.i < sends.length; m.i++) {
    const s = sends[m.i].payload.s;
    if (s.round !== m.round) { m.round = s.round; m.last = null; }
    const b = s.lastBid;
    // No bid on the table: a new round, which opens fresh.
    if (!b) { m.last = null; continue; }
    if (m.last && (b.qty !== m.last.qty || b.face !== m.last.face)) {
      const beats = b.qty > m.last.qty || (b.qty === m.last.qty && b.face > m.last.face);
      if (!beats) return `round ${s.round}: a bid of ${b.qty} x ${b.face} was accepted after ${m.last.qty} x ${m.last.face}`;
    }
    m.last = { qty: b.qty, face: b.face };
  }
  return null;
}

/* Every challenge is settled by the dice, worked out here from the reveal rather than
 * by asking the game: count the bid's face (ones wild, except on a bid of ones), the
 * bid stood if there are at least that many, and then the challenger — or the bidder —
 * loses exactly one die. A resolution rule quietly changed (ones no longer wild, the
 * wrong player losing) leaves every count consistent; only recomputing it shows. */
function resolution({ table }) {
  const m = table._ldReveal || (table._ldReveal = { i: 0, before: null, judged: null });
  const sends = tables(table);
  for (; m.i < sends.length; m.i++) {
    const s = sends[m.i].payload.s;
    if (s.phase === 'bidding') { m.before = s; continue; }
    const r = s.reveal;
    if (!r || !m.before || m.judged === s.round) continue;
    m.judged = s.round;
    const b = m.before;
    const { qty, face } = r.bid;
    if (!b.lastBid || b.lastBid.qty !== qty || b.lastBid.face !== face) {
      return `round ${s.round}: the challenge settled ${qty} x ${face}, but the bid on the table was `
           + (b.lastBid ? `${b.lastBid.qty} x ${b.lastBid.face}` : 'nothing');
    }
    let actual = 0;
    for (const id of b.order) {
      const dice = (r.dice && r.dice[id]) || [];
      if (dice.length !== (b.diceCount[id] || 0)) {
        return `round ${s.round}: the reveal shows ${dice.length} dice for ${id}, who held ${b.diceCount[id] || 0}`;
      }
      actual += dice.filter(d => face === 1 ? d === 1 : (d === face || d === 1)).length;
    }
    const stood = actual >= qty;
    const loser = stood ? r.challenger : b.lastBidder;
    if (r.actual !== actual || r.bidWasTrue !== stood || s.loser !== loser) {
      return `round ${s.round}: ${qty} x ${face} with ${actual} on the table should ${stood ? 'stand' : 'fall'} and cost `
           + `${loser} a die — the game says ${r.actual}, ${r.bidWasTrue ? 'stood' : 'fell'}, ${s.loser} loses`;
    }
    for (const id of b.order) {
      const want = (b.diceCount[id] || 0) - (id === loser ? 1 : 0);
      if ((s.diceCount[id] || 0) !== want) {
        return `round ${s.round}: ${id} has ${s.diceCount[id]} dice after the challenge, should have ${want}`;
      }
    }
  }
  return null;
}

export default function liarsdiceInvariants(args) {
  return extra(args) || resolution(args) || ownHands(args) || liarsdiceInvariantsBase(args);
}

/* The bid being dialled in is a draft on the phone until it is sent. */
export const hostLossIgnore = [/Quantity.*?Bid \d+ x \d/];
