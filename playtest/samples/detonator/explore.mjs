/* THE DETONATOR under harness/explore.mjs: every state of every table from two to
 * six players (the manifest's whole range), three seeds each, walked completely.
 * The rules below must hold in EVERY reachable state, not just the ones a bot
 * happens to visit. */
const PUBLIC_PHASES = ['playing', 'over'];

export default {
  players: [2, 3, 4, 5, 6], seeds: 3, maxStates: 200000,

  invariant(s, { core, meta }) {
    const st = s.seats, out = st.out;
    const alive = s.order.filter(id => !out.includes(id));
    const p = s.plungers;

    // The bank: five plungers, each unpressed (0), safe (1) or boom (2).
    if (!Array.isArray(p) || p.length !== 5) return `the bank has ${p && p.length} plungers, not 5`;
    if (p.some(v => v !== 0 && v !== 1 && v !== 2)) return `a plunger is in unknown state: [${p}]`;
    if (!(Number.isInteger(s.live) && s.live >= 0 && s.live < 5)) return `the live plunger is ${s.live}`;
    // Exactly one plunger is live: it can only ever explode, and nothing else can.
    if (p[s.live] === 1) return `the live plunger ${s.live} was pressed and came up safe`;
    const stray = p.findIndex((v, i) => v === 2 && i !== s.live);
    if (stray >= 0) return `plunger ${stray} exploded but ${s.live} is the live one`;
    const boomed = p[s.live] === 2;
    if (s.reveal !== boomed) return boomed ? 'a plunger exploded but the live one was never revealed'
                                           : 'the live plunger is revealed before anyone pressed it';

    // What the phones see: the bomb's position only once it went off.
    const v = core.publicView(s, meta);
    if (!PUBLIC_PHASES.includes(v.phase)) return `phones were sent phase "${v.phase}"`;
    if (v.live !== (boomed ? s.live : -1)) return `the public view shows live=${v.live} (bank [${p}], live ${s.live})`;

    // Seats: nobody out twice, the out list is the out statuses, somebody always left.
    if (new Set(out).size !== out.length) return `someone was eliminated twice: [${out}]`;
    for (const id of s.order) {
      if ((st.status[id] === 'out') !== out.includes(id)) return `${id}'s seat status disagrees with the out list`;
    }
    if (alive.length < 1) return 'everybody is out';
    if (Object.values(v.alive).filter(Boolean).length !== alive.length) return 'the public alive map disagrees with the seats';

    // The hold after a blast, and only then.
    if (s.pending !== null && !boomed) return `the table is held (${s.pending}) with no blast on the bank`;
    if (boomed && s.phase === 'playing' && s.pending === null) return 'a blast went off and the table never held';
    if (s.pending === 'finish' && alive.length !== 1) return `finishing with ${alive.length} players still in`;
    if (s.pending === 'rearm' && alive.length < 2) return `rearming for ${alive.length} player(s)`;
    if (s.phase === 'over' && alive.length !== 1) return `the game ended with ${alive.length} players still in`;

    // Whose turn: a live player while the bank is armed, nobody during the hold.
    const cur = v.turn;
    if (s.phase === 'playing' && s.pending === null) {
      if (!cur || !alive.includes(cur)) return `it is ${cur}'s turn, but they aren't in`;
      if (alive.length < 2) return `the bank is armed for a table of ${alive.length}`;
      // Only the live one is left unpressed: whoever's up is forced to press it, so
      // at least one plunger is always open.
      if (!p.includes(0)) return 'every plunger is pressed and the bank is still armed';
    } else if (cur && s.pending !== null) {
      return `${cur} has the turn during the blast`;
    }
    return null;
  }
};
