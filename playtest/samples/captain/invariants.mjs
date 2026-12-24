/*
 * CAPTAIN SAYS's own rules, read off the wire. Every public state the host broadcast
 * is checked in order, so nothing between two bot turns slips by — and the phones'
 * last views are checked too, since that is what a sailor is actually looking at.
 *
 * Elimination is permanent and a round can never wipe the whole crew — "everyone
 * would be out" is explicitly voided by the game, and that rule existing is exactly
 * why it's worth asserting. Each reveal is re-judged from the taps it shows.
 */
const COLORS = ['red', 'blue', 'green', 'yellow'];

function checkState(s, m) {
  const aliveNow = s.order.filter(pid => s.alive[pid]);
  // The crew never repopulates: once you're out, you're out.
  if (m.alive) {
    for (const pid of s.order) {
      if (s.alive[pid] && m.alive[pid] === false) return `${pid} came back from elimination`;
    }
  }
  if (aliveNow.length === 0) return `every sailor is out — a round wiped the whole crew`;
  if (s.prompt && !COLORS.includes(s.prompt.color)) {
    return `the order names colour "${s.prompt.color}", which isn't on the deck`;
  }
  if (s.prompt && s.prompt.win <= 0) return `the round window is ${s.prompt.win}ms`;
  if (s.phase === 'prompt' && s.taps) return 'the taps are public while the order is still up';
  if (s.taps) {
    for (const [pid, c] of Object.entries(s.taps)) {
      if (c != null && !COLORS.includes(c)) return `${pid} is shown tapping "${c}"`;
    }
  }
  // Re-judge the round: the crew is who was in when its order went up.
  if (s.phase === 'reveal' && m.crewRound === s.round && s.taps) {
    const p = s.prompt;
    const obeyed = id => p.real ? s.taps[id] === p.color : s.taps[id] == null;
    for (const id of Object.keys(s.taps)) {
      if (!m.crew.includes(id)) return `round ${s.round}: ${id} tapped but was already out`;
    }
    const failed = m.crew.filter(id => !obeyed(id));
    const want = failed.length === m.crew.length ? [] : failed;
    const gone = m.crew.filter(id => !s.alive[id]);
    if (gone.join() !== want.join()) {
      return `round ${s.round} (${p.real ? 'Captain says' : 'trap'} ${p.color}, taps ${JSON.stringify(s.taps)}): `
        + `out [${gone}], the rules say [${want}]`;
    }
  }
  return null;
}

function everyBroadcast({ table }) {
  const m = table._captainState || (table._captainState = { i: 0, alive: null, crew: [], crewRound: null });
  const wire = table.wire();
  for (; m.i < wire.length; m.i++) {
    const e = wire[m.i];
    if (e.kind !== 'broadcast' || !e.payload || e.payload.t !== 'state') continue;
    const s = e.payload.s;
    const why = checkState(s, m);
    if (why) return why;
    m.alive = { ...s.alive };
    if (s.phase === 'prompt' && m.crewRound !== s.round) {
      m.crewRound = s.round; m.crew = s.order.filter(id => s.alive[id]);
    }
  }
  return null;
}

function phones({ table, players, done, result }) {
  for (const id of players) {
    const v = table.view(id);
    if (v && v.t === 'private') {
      // Only the sailor's own tap, and only a colour on the deck.
      if (v.p !== null && (!COLORS.includes(v.p.color) || typeof v.p.round !== 'number')) {
        return `${id} was privately sent ${JSON.stringify(v.p)}`;
      }
    }
  }
  if (done && result && result.winnerId) {
    const last = table.wire('broadcast').filter(e => e.payload && e.payload.t === 'state').pop();
    const s = last && last.payload.s;
    if (s && s.alive && s.alive[result.winnerId] === false) {
      return `winner ${result.winnerId} is marked out on the final screen`;
    }
  }
  return null;
}

/* The tap that counts is your FIRST. "First tap only" is the whole fairness of a
 * reaction round, and a second tap quietly replacing the first changes who goes out
 * without a single chip — or anything else a generic check could see — moving. So:
 * read the taps off the wire, in order, and at every reveal require that what the
 * game recorded for each sailor is the first colour they sent that round. */
function firstTapCounts({ table }) {
  const m = table._captainTaps || (table._captainTaps = { i: 0, phase: null, round: null, first: {} });
  const wire = table.wire();
  for (; m.i < wire.length; m.i++) {
    const e = wire[m.i];
    if (e.kind === 'broadcast' && e.payload && e.payload.s) {
      const s = e.payload.s;
      if (s.round !== m.round) { m.round = s.round; m.first = {}; }
      m.phase = s.phase;
      if (s.phase === 'reveal' && s.taps) {
        for (const [id, colour] of Object.entries(s.taps)) {
          if (colour != null && m.first[id] && colour !== m.first[id]) {
            return `round ${s.round}: ${id} first tapped ${m.first[id]}, but the reveal counts ${colour}`;
          }
        }
      }
    } else if (e.kind === 'send' && e.payload && e.payload.t === 'tap' && m.phase === 'prompt'
               && COLORS.includes(e.payload.color) && !m.first[e.from]) {
      m.first[e.from] = e.payload.color;
    }
  }
  return null;
}

export default function captainInvariants(args) {
  return firstTapCounts(args) || everyBroadcast(args) || phones(args);
}

/* The verdict line lists what everybody tapped, including players a phone remembers being
 * in; a phone rebuilt from nothing but the current view only knows who is in now. */
export const hostLossIgnore = [/[💥✅].*$/u];
