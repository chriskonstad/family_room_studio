/* STREAK under harness/explore.mjs. A game runs to 200 points over many rounds of a
 * 94-card deck, so no table's space can be walked completely: these are BOUNDED walks
 * (the first rounds, every branch of flip / bank / target and every Flip 3 beat) over
 * many seeds, so different deals put Flip 3s, Freezes, Second Chances, busts and full
 * streaks within reach. Whole games are rounds.test.mjs / games.test.mjs's job. */
const STATUSES = ['active', 'busted', 'frozen', 'stayed'];
const GOAL = 200;

function score(l) {
  let s = l.nums.reduce((a, b) => a + b, 0);
  if (l.mods.some(m => m.mod === 'x2')) s *= 2;
  s += l.mods.filter(m => m.mod === 'plus').reduce((a, m) => a + m.v, 0);
  if (l.nums.length === 7) s += 15;
  return s;
}

export default {
  walks: 3,   // random whole games per table (a long game; the gate's time budget)
  players: [2, 3, 4],
  seeds: 16,
  maxStates: 1500,

  invariant(s, { core }) {
    const st = s.seats.status;
    if (JSON.stringify(s.seats.order) !== JSON.stringify(s.order)) return 'the seats and the table order disagree';
    for (const id of s.order) {
      const l = s.lines[id];
      if (!STATUSES.includes(st[id])) return `${id} has unknown status "${st[id]}"`;
      if (new Set(l.nums).size !== l.nums.length) return `${id}'s line holds a duplicate: [${l.nums}]`;
      if (l.nums.length > 7 || l.nums.some(n => !Number.isInteger(n) || n < 0 || n > 12)) return `${id}'s line is impossible: [${l.nums}]`;
      // A bust is exactly a drawn duplicate: the fatal card is on the line, and only a busted line has one.
      if ((l.bust != null) !== (st[id] === 'busted')) return `${id} is ${st[id]} but their bust card is ${l.bust}`;
      if (l.bust != null && !l.nums.includes(l.bust)) return `${id} busted on a ${l.bust} they never had`;
      if (!(s.totals[id] >= 0) || !Number.isInteger(s.totals[id])) return `${id}'s total is ${s.totals[id]}`;
    }

    // Every number and modifier card is somewhere — deck, discards or a line (a line's fatal
    // duplicate included). Action cards are spent when played, so those can only go down.
    // A deck and discard pile that both run dry bring in a whole fresh deck: k copies.
    const count = {};
    const see = c => { const k = typeof c === 'number' ? 'n' + c : c; count[k] = (count[k] || 0) + 1; };
    s.deck.draw.forEach(see); s.deck.discard.forEach(see);
    for (const id of s.order) {
      s.lines[id].nums.forEach(see);
      s.lines[id].mods.forEach(m => see(m.mod === 'x2' ? 'x2' : '+' + m.v));
      if (s.lines[id].bust != null) see(s.lines[id].bust);
    }
    const k = count.n0 || 0;
    if (k < 1) return 'the 0 card left the game';
    for (let v = 1; v <= 12; v++) if ((count['n' + v] || 0) !== v * k) return `${count['n' + v] || 0} cards numbered ${v} in play (want ${v * k})`;
    for (const m of ['+2', '+4', '+6', '+8', '+10', 'x2']) if ((count[m] || 0) !== k) return `${count[m] || 0} ${m} cards in play (want ${k})`;
    for (const a of ['freeze', 'triple', 'save']) if ((count[a] || 0) > 3 * k) return `${count[a]} ${a} cards in play from ${k} deck(s)`;

    // Nobody banks past the goal without the game ending on it.
    const top = Math.max(...s.order.map(id => s.totals[id]));
    if (s.phase !== 'gameOver' && top >= GOAL) return `someone has ${top} points and the game is still going`;
    if (s.phase === 'gameOver' && (s.totals[s.winner] !== top || top < GOAL)) return `${s.winner} won with ${s.totals[s.winner]} (best ${top})`;

    // The Flip 3 sequence and the target choice.
    if (s.work.some(id => !s.order.includes(id))) return `a forced flip is queued for "${s.work}", who isn't seated`;
    if (s.work.length && !s.pending && !core.frozen(s)) return 'forced flips are landing and the table takes taps';
    if (s.ending && (s.work.length || s.pending)) return 'the round is over with flips or a choice still pending';
    if (s.ending && !core.frozen(s)) return 'the round-end hold is not frozen';
    if (s.phase !== 'playing' && (s.work.length || s.pending || s.ending)) return `phase ${s.phase} with play still in flight`;
    if (s.pending) {
      const p = s.pending;
      if (!s.order.includes(p.chooserId)) return `pending action belongs to "${p.chooserId}", who isn't seated`;
      if (p.eligible.length < 2) return `a ${p.action} with ${p.eligible.length} target(s) asked for a choice`;
      if (p.eligible.some(t => st[t] !== 'active')) return `pending ${p.action} can land on a player who isn't active [${p.eligible}]`;
      if (p.action === 'save' && p.eligible.some(t => s.lines[t].hasSave)) return 'a Second Chance can go to someone who already has one';
    }
    // Whoever's turn it is can move, whenever the table is open to them.
    if (s.phase === 'playing' && !s.ending && !s.pending && !s.work.length) {
      const cur = s.order[s.seats.idx];
      if (!cur || st[cur] !== 'active') return `the table is waiting on ${cur}, who is ${st[cur]}`;
    }
    const full = s.order.some(id => s.lines[id].nums.length === 7);
    if (s.phase === 'playing' && full !== !!s.roundOver) return full ? 'a full streak did not end the round' : 'the round ended on a full streak nobody has';

    // A round is scored from its lines: nothing for a bust, the line's points otherwise.
    if (s.phase !== 'playing') {
      for (const id of s.order) {
        const want = st[id] === 'busted' ? 0 : score(s.lines[id]);
        if (s.lastRound[id] !== want) return `${id} scored ${s.lastRound[id]} for a line worth ${want}`;
      }
    }
    return null;
  }
};
