/* HOLD'EM — the board on the television if there is one, your two cards in your hand.
 *
 * Poker is already split exactly the way a Family Room table is: the community
 * cards, the pot, the stacks and who has bet what are all PUBLIC and belong in the
 * middle of the room, and the two cards that decide what any of it means are
 * PRIVATE and belong face-down in front of one person.
 *
 * WITH A TV the screen is the felt — five cards, the pot, every seat with its
 * chips, the button, and whose turn it is — and a phone is just your hand, your
 * chips and your buttons.
 *
 * WITHOUT ONE every phone is the felt as well: the seats, their stacks and bets,
 * the button, whose turn it is, and at a showdown everybody's cards and what they
 * won. `"screen": "optional"`, because a living room without an Apple TV should
 * still be able to play. Only the host's shell knows whether a screen is attached
 * (`Table.screens`), so the host publishes it in the state and every phone lays
 * itself out from that — and a TV switched on or off mid-game re-lays every phone
 * on the next publish. A shell too old to say counts as "no TV": a phone showing
 * the whole table beside a TV is redundant, a phone assuming a TV that isn't there
 * shows nothing at all.
 *
 * WHAT KEEPS THE HOLE CARDS HOLE
 *
 * Not care. Routing. The rules are a pure core (HOLDEM_CORE, at the bottom) and the
 * hole cards leave it only through `privateView`, which FR.mountGame sends to that one
 * phone with `Table.sendTo` — and a screen is never a `sendTo` recipient, so the cards
 * are not in the state `screen.js` can see. The private message is `{t:'private'}` and
 * the public one is `{t:'state'}` — different types ON PURPOSE: the screen harness
 * probes a screen by handing it the host's private payloads, and a screen that stashed
 * whatever arrived under one shared type would render a player's cards onto the wall
 * of the room it was meant to protect. Two names, and that is unwritable.
 *
 * Cards on the wire are numbers (`{r:2..14, s:0..3}`), never 'Ah' — a private
 * payload with no readable text in it cannot be accidentally drawn as something
 * meaningful. `invariants.mjs` carries the real proof: no broadcast contains a
 * card from anyone's hand until the showdown reveals it.
 *
 * THE RULES LIVE IN rules.js
 *
 * Evaluating seven cards and splitting side pots are in `rules.js`, tested
 * against worked examples in `rules.test.mjs`, and loaded by the host, by your
 * phone (to tell you what you're holding) and by the fuzzer. One implementation:
 * a second opinion about what beats what would agree with itself for a thousand
 * hands and then give the pot to the wrong person in front of everybody.
 *
 * THE GAME ENDS
 *
 * Blinds climb every few hands, which is both how a tournament feels and the
 * reason this terminates: eventually the big blind is bigger than a stack, every
 * hand is all-in, and somebody wins the table. A poker game that can run forever
 * is a poker game the harness cannot prove finishes. (Betting makes the whole
 * tournament far too big to walk state by state; `explore.mjs` walks the first
 * hands exhaustively and `tournament.test.mjs` plays whole tournaments on the core.)
 */

function createGame(Table, root) {
  const MY = Table.me.id;
  const R = HOLDEM_RULES;

  const SUIT = ['♠', '♥', '♦', '♣'];
  const isRed = (c) => c.s === 1 || c.s === 2;

  let view = null;        // the public state — every phone and the TV render this
  let priv = null;        // PRIVATE: { hand, cards } — only ever this phone's own deal

  /* Game feel, guarded so the bundle still runs on an older harness. */
  const feel = (ev, o) => { try { if (Table.feel) Table.feel(ev, o); } catch (e) {} };
  const dealIn = (n, s) => { try { if (Table.feel && Table.feel.deal) Table.feel.deal(n, s); } catch (e) {} };

  // ---------- rules: HOLDEM_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the beats the core declares,
  // sends each phone its own hole cards (privateView) BEFORE the public state, and
  // ends the game when the core says it's over. A TV switched on or off mid-game
  // goes through the core's onScreensChange, so every phone re-lays itself at once.
  FR.mountGame(HOLDEM_CORE, Table, {
    onWaiting: () => { view = null; priv = null; render(); },
    onState: (pub, p) => { view = pub; priv = p; render(); }
  });

  /* --------------------------------------------------------------- phone --- */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  let seenHand = 0, seenTurn = '', seenStack = null, seenStreet = '', seenOut = false;

  function cardHTML(c, cls) {
    return '<div class="pc ' + (cls || '') + (isRed(c) ? ' red' : '') + '">' +
      '<span class="r">' + R.RANK_SHORT[c.r] + '</span>' +
      '<span class="s">' + SUIT[c.s] + '</span></div>';
  }

  /** A card as a little inline pill — what a seat row has room for. */
  function miniCard(c) {
    return '<span class="mc' + (isRed(c) ? ' red' : '') + '">' + R.RANK_SHORT[c.r] + SUIT[c.s] + '</span>';
  }

  /**
   * Everybody at the table, for a room with no TV: one chip per seat, in seat order.
   * Two lines each — who and how much, then what they're doing this hand — so eight
   * seats fit on the smallest phone without scrolling. At a showdown the second line
   * is their cards and their hand; for the rest of the hand, their bet and last action.
   */
  function seatsHTML(v) {
    const contested = v.reveal && !v.reveal.uncontested;
    const done = v.phase === 'showdown' || v.phase === 'handEnd' || v.phase === 'gameOver';
    let h = '<div class="seats' + (v.order.length > 4 ? ' many' : '') + '">';
    v.order.forEach(id => {
      const st = v.status[id];
      const won = done && v.reveal && v.reveal.won ? (v.reveal.won[id] || 0) : 0;
      const turn = v.phase === 'betting' && v.toAct === id;
      const cls = ['seat', turn ? 'turn' : '', st === 'folded' ? 'folded' : '', st === 'out' ? 'out' : '',
                   id === MY ? 'me' : '', won ? 'won' : ''].filter(Boolean).join(' ');
      let tags = '';
      if (id === v.dealer && st !== 'out') tags += '<span class="tag d">D</span>';
      if (v.blinds && v.phase === 'betting' && v.street === 'preflop') {
        if (v.blinds.sb === id) tags += '<span class="tag">SB</span>';
        if (v.blinds.bb === id) tags += '<span class="tag">BB</span>';
      }
      let line2 = '';
      if (st === 'out') line2 = '<span class="act">out</span>';
      else if (contested && done && v.reveal.hole[id]) {
        line2 = v.reveal.hole[id].map(miniCard).join('') +
          '<span class="hand">' + esc(v.reveal.hands[id] || '') + '</span>';
      } else if (st === 'folded') line2 = '<span class="act">folded</span>';
      else {
        const bet = v.bet[id] || 0;
        const act = v.lastAction[id] || '';
        if (st === 'allin') line2 = '<span class="act allin">ALL IN</span>';
        else if (act) line2 = '<span class="act">' + esc(act) + '</span>';
        if (bet) line2 += '<span class="bet">' + bet + '</span>';
      }
      if (won) line2 += '<span class="plus">+' + won + '</span>';
      h += '<div class="' + cls + '">' +
        '<div class="sl"><span class="sn">' + esc((v.emojis[id] || '') + ' ' + (v.names[id] || '')) + '</span>' +
        tags + '<span class="ss">' + (v.stacks[id] || 0) + '</span></div>' +
        '<div class="sl2">' + (line2 || '&nbsp;') + '</div></div>';
    });
    return h + '</div>';
  }

  function render() {
    if (!view) {
      root.innerHTML = '<div class="wait">Taking a seat at the table…</div>';
      return;
    }
    const v = view;
    const tv = !!v.screen;
    const me = { stack: v.stacks[MY] || 0, bet: v.bet[MY] || 0, status: v.status[MY] || 'out' };
    const mine = priv && priv.hand === v.hand && Array.isArray(priv.cards) ? priv.cards : [];
    const folded = me.status === 'folded';
    const out = me.status === 'out';
    const myTurn = v.toAct === MY && v.phase === 'betting';
    root.classList.toggle('notv', !tv);

    let h = '<div class="hdr"><span class="brand">HOLD’EM</span>' +
      '<span class="sub">Hand ' + v.hand + ' · blinds ' + v.sb + '/' + v.bb + '</span>' +
      '<span class="chips">' + me.stack + '</span></div>';

    // With a TV this is the glance-down copy of the board, so it is small; without
    // one it IS the board, and gets a little more room.
    const cardCls = tv ? 'sm' : 'md';
    h += '<div class="board">';
    for (let i = 0; i < 5; i++) {
      h += v.board[i] ? cardHTML(v.board[i], cardCls) : '<div class="pc ' + cardCls + ' empty"></div>';
    }
    h += '</div>';
    h += '<div class="potline"><span class="pot">POT ' + v.pot + '</span>' +
      (v.betToMatch > me.bet && !folded && !out
        ? '<span class="tocall">' + (v.betToMatch - me.bet) + ' to call</span>' : '') +
      '</div>';

    h += '<div class="banner">' + esc(v.banner || '') + '</div>';

    if (!tv) h += seatsHTML(v);

    // Your cards, and what only you can know they mean.
    if (out) {
      h += '<div class="mine"><div class="wait">You’re out — ' +
        (tv ? 'watch the rest on the big screen.' : 'the table plays on above.') + '</div></div>';
    } else if (!mine.length) {
      h += '<div class="mine"><div class="wait">Waiting for the deal…</div></div>';
    } else {
      h += '<div class="mine' + (folded ? ' folded' : '') + '">' +
        '<div class="hole">' + mine.map(c => cardHTML(c, tv ? 'big' : 'mid')).join('') + '</div>' +
        '<div class="strength">' + esc(R.describe(mine, v.board)) + '</div></div>';
    }

    h += '<div class="actions">';
    if (v.phase === 'gameOver') {
      h += '<div class="wait">That’s the table.</div>';
    } else if (v.phase === 'handEnd') {
      // Before `folded`, and before `out`: whoever deals has to be offered the button
      // whatever happened to their own hand. This sat below the folded branch, so a
      // host who folded saw "Folded this hand." and NOBODY could deal — the whole
      // table stuck after any hand the host sat out. Only the host may deal.
      h += Table.isHost
        ? '<button class="primary" data-act="next">Deal the next hand</button>'
        : (out ? '' : '<div class="wait">Waiting for ' + esc(v.names[v.order[0]] || 'the host') + ' to deal…</div>');
    } else if (out) {
      h += '';
    } else if (folded) {
      h += '<div class="wait">Folded this hand.</div>';
    } else if (v.phase === 'showdown') {
      h += '<div class="wait">' + (v.reveal && v.reveal.uncontested ? 'Pot’s away…' : 'Cards up…') + '</div>';
    } else if (me.status === 'allin') {
      h += '<div class="wait">All in — nothing left to decide.</div>';
    } else if (myTurn) {
      const need = v.betToMatch - me.bet;
      h += '<div class="btnrow">';
      h += '<button class="danger" data-act="fold">Fold</button>';
      h += need > 0
        ? '<button class="primary" data-act="call">Call ' + Math.min(need, me.stack) + '</button>'
        : '<button class="primary" data-act="check">Check</button>';
      h += '</div>';
      // Raise sizes, not a slider: a thumb cannot place a slider accurately, and
      // a size the harness can enumerate is a size that gets tested.
      const opts = raiseSizes(v, me);
      if (opts.length) {
        h += '<div class="btnrow raises">' + opts.map(o =>
          '<button data-act="raise" data-to="' + o.to + '">' + esc(o.label) + '</button>').join('') + '</div>';
      }
    } else if (!v.toAct) {
      // Between streets the table is frozen and nobody is to act, so naming a
      // player here printed "Waiting for …" at the one moment with no answer.
      h += '<div class="wait">Dealing…</div>';
    } else {
      // Never a silent wait: say whose decision the table is on.
      h += '<div class="wait">Waiting for ' +
        esc((v.emojis[v.toAct] || '') + ' ' + (v.names[v.toAct] || '')) + '</div>';
    }
    h += '</div>';

    root.innerHTML = h;

    /* ---- feel, on the nodes we just wrote, once per event ---- */
    if (mine.length && v.hand !== seenHand) {
      seenHand = v.hand;
      dealIn(root.querySelectorAll('.hole .pc'), 90);
    }
    if (v.street !== seenStreet) {
      seenStreet = v.street;
      if (v.board.length) feel('reveal', { el: root.querySelector('.board') });
    }
    const turnKey = v.phase + ':' + v.toAct + ':' + v.hand;
    if (myTurn && turnKey !== seenTurn) feel('turn', { el: root.querySelector('.actions'), mine: true });
    if (myTurn) seenTurn = turnKey;
    if (seenStack != null && me.stack > seenStack) feel('gain', { mine: true });
    seenStack = me.stack;
    if (out && !seenOut) { seenOut = true; feel('eliminate', { mine: true }); }

    const send = (msg) => Table.send(msg);
    root.querySelectorAll('button[data-act]').forEach(b => {
      b.onclick = () => {
        const a = b.dataset.act;
        if (a === 'raise') send({ t: 'raise', to: Number(b.dataset.to) });
        else send({ t: a });
      };
    });
  }

  /**
   * The same four sizes the host will accept, computed from the public state so a
   * phone that is not the host can offer them too.
   */
  function raiseSizes(v, me) {
    const max = me.bet + me.stack;
    if (max <= v.betToMatch || me.stack <= 0) return [];
    const lo = Math.min(max, v.betToMatch + v.minRaise);
    const wants = [
      { to: lo, label: 'Raise to ' + lo },
      { to: v.betToMatch + Math.round(v.pot / 2), label: '½ pot' },
      { to: v.betToMatch + v.pot, label: 'Pot' },
      { to: max, label: 'All in ' + max }
    ];
    const out = [];
    wants.forEach(w => {
      const to = Math.round(w.to);
      if (to >= lo && to <= max && !out.some(o => o.to === to)) {
        out.push({ to: to, label: to === max ? 'All in ' + max : w.label });
      }
    });
    return out.sort((a, b) => a.to - b.to);
  }

  render();
}

/* ====================================================================== *
 * HOLD'EM — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock. The shuffle is a seeded stream carried IN the state (`rng`), the deck is
 * an array in the state, and the seats are FR.pure.seats — so a state is everything,
 * and the same state and event always give the same next state. That is what lets
 * harness/explore.mjs walk every betting line a table can take.
 *
 * FR.pure.seats is a close fit for poker's THREE kinds of not-playing: 'folded' and
 * 'allin' are temporary and cleared when the next hand starts, while busting out is
 * permanent — and the order players bust IS the finishing order, which is exactly
 * what FR.standings.byElimination wants at the end.
 *
 * Holds are declared, not scheduled. A beat with the table frozen, so the room SEES a
 * card land or a pot won before anything else can happen:
 *   pending 'street'  a new street just landed; after STREET_MS the betting opens.
 *   pending 'runout'  everyone left is all in; a street a beat until the river, then
 *                     the showdown.
 *   phase 'showdown'  the pot is being won; after the beat, the next hand can be dealt.
 * `frozen` refuses every tap meanwhile, so a dramatic pause can't be raced.
 * ====================================================================== */

var HOLDEM_START_STACK = 500;
/* Small/big blind by level. The last level is bigger than any possible stack,
 * so the tournament cannot outlive it. */
var HOLDEM_LEVELS = [[5, 10], [10, 20], [20, 40], [40, 80], [75, 150],
                     [150, 300], [300, 600], [600, 1200], [1500, 3000]];
var HOLDEM_HANDS_PER_LEVEL = 5;
var HOLDEM_STREET_MS = 850;
var HOLDEM_SHOWDOWN_MS = 3200;
var HOLDEM_FOLDED_WIN_MS = 1700;
var HOLDEM_STREETS = ['preflop', 'flop', 'turn', 'river'];

var HOLDEM_CORE = (function () {
  var P = FR.pure.seats;
  var R = HOLDEM_RULES;

  function st(s, id) { return P.status(s.seats, id); }
  /** Still in this hand — able to act, or all-in and waiting on the cards. */
  function inHand(s) { return s.order.filter(function (id) { return st(s, id) === 'active' || st(s, id) === 'allin'; }); }
  /** Able to act: has chips, hasn't folded, isn't all-in. */
  function canAct(s) { return P.active(s.seats); }
  function sum(obj) { return Object.keys(obj).reduce(function (n, k) { return n + (obj[k] || 0); }, 0); }
  function potTotal(s) { return sum(s.committed); }
  function notOut(s) { return function (id) { return st(s, id) !== 'out'; }; }
  function isActive(s) { return function (id) { return st(s, id) === 'active'; }; }

  /** The first seat after `id` (exclusive) that passes `pred`, or null. */
  function stepFrom(s, id, pred) {
    var n = s.order.length, at = s.order.indexOf(id);
    if (at < 0) return null;
    for (var k = 1; k <= n; k++) {
      var c = s.order[(at + k) % n];
      if (pred(c)) return c;
    }
    return null;
  }
  /** Betting order from the dealer's left — who gets an odd chip in a split. */
  function orderFromDealer(s) {
    var at = Math.max(0, s.order.indexOf(s.button)), out = [];
    for (var k = 1; k <= s.order.length; k++) out.push(s.order[(at + k) % s.order.length]);
    return out;
  }

  /* -------------------------------------------------------------- a hand --- */

  function post(s, id, amount) {
    var amt = Math.max(0, Math.min(amount, s.stacks[id]));
    s.stacks[id] -= amt;
    s.bet[id] = (s.bet[id] || 0) + amt;
    s.committed[id] = (s.committed[id] || 0) + amt;
    if (s.stacks[id] === 0) s.seats = P.setStatus(s.seats, id, 'allin');
    return amt;
  }

  function setToAct(s, id) {
    s.toAct = id;
    // The turn guard reads the seats' current player, so the two must never disagree —
    // if they did, every intent would be refused and the hand would sit forever.
    s.seats = P.moveTo(s.seats, id);
  }

  function startHand(s) {
    s.hand++;
    s.level = Math.min(HOLDEM_LEVELS.length - 1, Math.floor((s.hand - 1) / HOLDEM_HANDS_PER_LEVEL));
    s.sb = HOLDEM_LEVELS[s.level][0];
    s.bb = HOLDEM_LEVELS[s.level][1];

    // Everyone not busted is live again; the button moves to the next player still in
    // the game from the second hand on. Kept in `button` rather than read from the
    // seats' dealer, which is an index stepped by one each hand: after a bust that
    // index can land on the same live player twice, who then deals twice while the two
    // seats after them pay the blinds twice running.
    s.seats = P.startRound(s.seats, false);
    if (s.hand > 1) s.button = stepFrom(s, s.button, notOut(s));
    var live = P.remaining(s.seats);
    s.handStart = Object.assign({}, s.stacks);

    s.board = []; s.reveal = null; s.hole = {};
    s.acted = {}; s.lastAction = {};
    s.order.forEach(function (id) { s.committed[id] = 0; s.bet[id] = 0; });
    // Shuffle a full 52, then keep only the cards this hand can reach — two each, three
    // burns and five on the board, dealt off the top with pop(). The rest of the deck
    // never leaves the box, and a state that doesn't carry it is a third the size.
    var rng = FR.rng(s.rng);
    s.deck = rng.shuffle(R.deck()).slice(-(2 * live.length + 8));
    s.rng = rng.state();
    live.forEach(function (id) { s.hole[id] = [s.deck.pop(), s.deck.pop()]; });

    /* Heads-up reverses the blinds: the button IS the small blind and acts first
     * before the flop, then last after it. Special-casing only who POSTS lets the
     * general "first to act is after the big blind / after the button" rules below
     * produce the right answer for two players without a second code path. */
    var dealerId = s.button, sbId, bbId;
    if (live.length === 2) {
      sbId = dealerId;
      bbId = stepFrom(s, dealerId, notOut(s));
    } else {
      sbId = stepFrom(s, dealerId, notOut(s));
      bbId = stepFrom(s, sbId, notOut(s));
    }
    post(s, sbId, s.sb);
    post(s, bbId, s.bb);
    s.blindIds = { sb: sbId, bb: bbId };
    s.betToMatch = Math.max(s.bet[sbId] || 0, s.bet[bbId] || 0);
    s.minRaise = s.bb;
    s.street = 'preflop';
    s.phase = 'betting';
    s.pending = null;
    s.banner = s.names[dealerId] + ' deals';

    // The blinds are posted, not acted: the big blind still gets their option.
    var first = stepFrom(s, bbId, isActive(s));
    if (!first || canAct(s).length < 2) {
      // Both blinds all-in, or everyone but one is: there is nothing to bet for.
      s.toAct = null;
      return runItOut(s);
    }
    setToAct(s, first);
    return s;
  }

  /* ------------------------------------------------------------- betting --- */

  function needToCall(s, id) { return Math.max(0, s.betToMatch - (s.bet[id] || 0)); }
  function maxTo(s, id) { return (s.bet[id] || 0) + (s.stacks[id] || 0); }
  function canCheck(s, id) { return needToCall(s, id) === 0; }
  function canCall(s, id) { return needToCall(s, id) > 0 && (s.stacks[id] || 0) > 0; }
  function canRaise(s, id) { return maxTo(s, id) > s.betToMatch && (s.stacks[id] || 0) > 0; }
  function minRaiseTo(s, id) { return Math.min(maxTo(s, id), s.betToMatch + s.minRaise); }

  /**
   * The raise sizes the phone offers and the explorer enumerates.
   *
   * A slider cannot be enumerated, and an intent the harness cannot enumerate is
   * an intent nothing ever tests. Four sizes are also simply better on a phone
   * than a slider nobody can place accurately with a thumb: the minimum, half the
   * pot, the pot, and everything.
   */
  function raiseOptions(s, id) {
    if (!canRaise(s, id)) return [];
    var lo = minRaiseTo(s, id), hi = maxTo(s, id), pot = potTotal(s);
    var wants = [lo, s.betToMatch + Math.round(pot / 2), s.betToMatch + pot, hi];
    var out = [];
    wants.forEach(function (v) {
      var to = Math.round(v);
      if (to >= lo && to <= hi && out.indexOf(to) === -1) out.push(to);
    });
    return out.sort(function (a, b) { return a - b; });
  }

  function raiseSizeOk(s, id, rawTo) {
    var to = Math.round(Number(rawTo));
    return isFinite(to) && to >= minRaiseTo(s, id) && to <= maxTo(s, id) && to > (s.bet[id] || 0);
  }

  function doCheck(s, id) { s.acted[id] = true; s.lastAction[id] = 'check'; return advance(s, id); }

  function doCall(s, id) {
    var need = needToCall(s, id);
    var paid = post(s, id, need);
    s.acted[id] = true;
    s.lastAction[id] = paid < need ? 'all in' : 'call';
    return advance(s, id);
  }

  function doFold(s, id) {
    s.seats = P.setStatus(s.seats, id, 'folded');
    s.acted[id] = true;
    s.lastAction[id] = 'fold';
    return advance(s, id);
  }

  function doRaise(s, id, rawTo) {
    // The size was checked by the intent's `when`: a raise outside the legal window is
    // REFUSED, never clamped and never quietly ignored here, so a malformed message
    // can't move chips to a size nobody chose and no button can do nothing.
    var to = Math.round(Number(rawTo));
    var add = to - (s.bet[id] || 0);
    var raiseBy = to - s.betToMatch;
    post(s, id, add);
    if (raiseBy > 0) s.minRaise = Math.max(s.minRaise, raiseBy);
    s.betToMatch = Math.max(s.betToMatch, to);
    // A raise reopens the betting: everyone still in has to answer it.
    s.acted = {};
    s.acted[id] = true;
    s.lastAction[id] = (s.stacks[id] === 0) ? 'all in' : 'raise';
    return advance(s, id);
  }

  /** Has everyone who can still act both acted and matched the bet? */
  function roundDone(s) {
    var act = canAct(s);
    for (var i = 0; i < act.length; i++) {
      var id = act[i];
      if (!s.acted[id]) return false;
      if ((s.bet[id] || 0) !== s.betToMatch) return false;
    }
    return true;
  }

  function advance(s, pivot) {
    var live = inHand(s);
    if (live.length <= 1) return endHand(s, live[0]);
    if (roundDone(s)) return nextStreet(s);
    var nxt = stepFrom(s, pivot || s.toAct, isActive(s));
    if (!nxt) return nextStreet(s);
    setToAct(s, nxt);
    return s;
  }

  /** Burn one and turn the next street's cards. */
  function dealStreet(s, name) {
    s.street = name;
    s.deck.pop();                                  // the burn card, as at a real table
    var n = name === 'flop' ? 3 : 1;
    for (var i = 0; i < n; i++) s.board.push(s.deck.pop());
    s.banner = name === 'flop' ? 'The flop' : name === 'turn' ? 'The turn' : 'The river';
  }

  function sweep(s) {
    s.order.forEach(function (id) { s.bet[id] = 0; });
    s.betToMatch = 0;
    s.minRaise = s.bb;
    s.acted = {};
    s.lastAction = {};
  }

  function nextStreet(s) {
    sweep(s);
    if (s.street === 'river') return showdown(s);
    var next = HOLDEM_STREETS[HOLDEM_STREETS.indexOf(s.street) + 1];
    s.toAct = null;
    dealStreet(s, next);
    if (inHand(s).length <= 1) return endHand(s, inHand(s)[0]);
    if (canAct(s).length < 2) return runItOut(s);
    // A held beat so the room sees the card land before anyone can act on it.
    s.pending = 'street';
    return s;
  }

  /** The 'street' beat is over: open the betting on the street that just landed. */
  function openStreet(s) {
    s.pending = null;
    var first = stepFrom(s, s.button, isActive(s));
    if (!first) return nextStreet(s);
    s.phase = 'betting';
    setToAct(s, first);
    return s;
  }

  /**
   * Everyone left is all-in: there is nothing to decide, so deal the rest of the
   * board a beat at a time and show down. The first street lands at once; each
   * 'runout' beat turns the next, and the beat after the river shows down. The table
   * is frozen throughout, which is what makes the run-out watchable instead of instant.
   */
  function runItOut(s) {
    s.toAct = null;
    if (s.street === 'river') { s.pending = null; return showdown(s); }
    dealStreet(s, HOLDEM_STREETS[HOLDEM_STREETS.indexOf(s.street) + 1]);
    s.pending = 'runout';
    return s;
  }

  function runoutBeat(s) {
    if (s.street !== 'river') {
      dealStreet(s, HOLDEM_STREETS[HOLDEM_STREETS.indexOf(s.street) + 1]);
      return s;
    }
    s.pending = null;
    return showdown(s);
  }

  /* ----------------------------------------------------------- the money --- */

  /**
   * The chips have moved out of the pot and into somebody's stack, so stop
   * counting them in both places.
   *
   * Without this the table's chips were briefly wrong by exactly the size of the
   * pot: the winnings were added to a stack while `committed` still held the same
   * chips, so for the length of a showdown the room owned more money than it had
   * started with. Nothing visible went wrong, which is how it would have shipped.
   * `lastPot` keeps the NUMBER for the screen to show while it is being won.
   */
  function settle(s) {
    s.lastPot = potTotal(s);
    s.order.forEach(function (id) { s.committed[id] = 0; s.bet[id] = 0; });
  }

  /** Who committed what, and whether they can still win it. */
  function potPlayers(s) {
    return s.order.map(function (id) {
      return { id: id, committed: s.committed[id] || 0,
               folded: st(s, id) !== 'active' && st(s, id) !== 'allin' };
    });
  }

  function showdown(s) {
    var live = inHand(s);
    if (live.length <= 1) return endHand(s, live[0]);

    var scores = {};
    live.forEach(function (id) { scores[id] = R.evaluate(s.hole[id].concat(s.board)); });
    var pots = R.buildPots(potPlayers(s));
    var award = R.awardPots(pots, scores, orderFromDealer(s));
    Object.keys(award.won).forEach(function (id) { s.stacks[id] = (s.stacks[id] || 0) + award.won[id]; });
    settle(s);

    // Cards are SHOWN at a showdown — this is the one moment they become public, and
    // it goes out on the broadcast so the television can turn them over. Two cards
    // each and the name of the hand. The five cards that MADE each hand are not sent:
    // nothing draws them, and an unused field carrying hole cards is one more place a
    // card can escape from for no benefit at all.
    var reveal = { hole: {}, hands: {}, won: award.won,
                   pots: pots.map(function (p) { return { amount: p.amount, eligible: p.eligible.slice() }; }),
                   detail: award.detail, uncontested: false };
    live.forEach(function (id) {
      reveal.hole[id] = s.hole[id].slice();
      reveal.hands[id] = scores[id].name;
    });
    s.reveal = reveal;

    var top = award.detail.length ? award.detail[award.detail.length - 1] : null;
    var winners = Object.keys(award.won);
    s.banner = winners.length === 1
      ? s.names[winners[0]] + ' wins ' + award.won[winners[0]] + ' with ' + reveal.hands[winners[0]]
      : winners.map(function (id) { return s.names[id]; }).join(' and ') + ' split the pot';
    if (top && winners.length > 1) s.banner += ' — ' + top.name;

    s.phase = 'showdown';
    s.toAct = null;
    return s;
  }

  /** Everyone else folded: the pot is taken without showing a card. */
  function endHand(s, winnerId) {
    var pot = potTotal(s);
    s.stacks[winnerId] = (s.stacks[winnerId] || 0) + pot;
    settle(s);
    // No reveal: a hand that wins uncontested is mucked, at a real table and here.
    s.reveal = { hole: {}, hands: {}, won: {}, pots: [], detail: [], uncontested: true };
    s.reveal.won[winnerId] = pot;
    s.banner = s.names[winnerId] + ' wins ' + pot + ' — everyone folded';
    s.phase = 'showdown';
    s.pending = null;
    s.toAct = null;
    return s;
  }

  function endOfHand(s) {
    // Busting out is permanent, and the order of it is the finishing order. The
    // shorter stack busts first when two go down together, which is the rule a
    // real table uses and the only way a tie in elimination ranks consistently.
    // Judged on the stacks the hand STARTED with: this used to sort on `committed`,
    // which settle() has already zeroed by now, so every tie went by seat order.
    var busted = s.order.filter(function (id) { return st(s, id) !== 'out' && (s.stacks[id] || 0) <= 0; });
    busted.sort(function (a, b) { return (s.handStart[a] || 0) - (s.handStart[b] || 0); });
    busted.forEach(function (id) {
      s.lastAction[id] = 'out';
      s.seats = P.eliminate(s.seats, id);
    });
    s.order.forEach(function (id) { s.committed[id] = 0; s.bet[id] = 0; });
    s.toAct = null;
    s.phase = P.remaining(s.seats).length <= 1 ? 'gameOver' : 'handEnd';
    return s;
  }

  /** 1st, 2nd, 3rd, 4th — "out 2th" is the sort of thing a results screen shows
   *  to a whole room for a full minute. */
  function ordinal(n) {
    var rem100 = n % 100;
    if (rem100 >= 11 && rem100 <= 13) return n + 'th';
    return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  }

  return FR.defineGame({
    id: 'holdem',

    init: function (players, seed, meta) {
      var ids = players.map(function (p) { return p.id; });
      var s = {
        order: ids, names: {}, emojis: {},
        stacks: {}, committed: {}, bet: {}, acted: {}, lastAction: {},
        hole: {}, board: [], deck: [],
        hand: 0, level: 0, sb: HOLDEM_LEVELS[0][0], bb: HOLDEM_LEVELS[0][1],
        betToMatch: 0, minRaise: 0, toAct: null,
        phase: 'handEnd', street: 'preflop', banner: '', reveal: null, pending: null,
        startChips: HOLDEM_START_STACK * ids.length, lastPot: 0,
        button: ids[0], blindIds: null,
        handStart: {},          // stacks as each hand began — who busts first when two go at once
        seats: P.init(ids),
        rng: seed >>> 0,
        // Only the host's shell knows whether a TV is attached; null (an old shell) is "no TV".
        screens: typeof meta.screens === 'number' ? meta.screens : 0
      };
      players.forEach(function (p) {
        s.names[p.id] = p.name; s.emojis[p.id] = p.emoji;
        s.stacks[p.id] = HOLDEM_START_STACK; s.committed[p.id] = 0; s.bet[p.id] = 0;
      });
      return startHand(s);
    },

    phase: function (s) { return s.phase; },
    seats: function (s) { return s.seats; },
    // A street landing, a run-out, a pot being won: nobody can act until the beat ends.
    frozen: function (s) { return s.pending !== null || s.phase === 'showdown'; },

    /* Order matters here. `legalMoves` lists these in declaration order, and the
     * screen harness drives a game by taking the FIRST legal move — so with check and
     * call in front, a headless run plays hands to a showdown and the television gets
     * exercised through every street. Put fold first and every hand would end before
     * the flop, from a run that looked perfectly green. */
    intents: {
      check: { phase: 'betting', turn: true,
               when: function (ctx) { return canCheck(ctx.state, ctx.from); },
               step: function (ctx) { return doCheck(ctx.state, ctx.from); } },
      call:  { phase: 'betting', turn: true,
               when: function (ctx) { return canCall(ctx.state, ctx.from); },
               step: function (ctx) { return doCall(ctx.state, ctx.from); } },
      // The size is part of the guard. A raise outside the legal window used to be
      // ACCEPTED and then quietly ignored — the host took the intent, nothing happened,
      // and no check could tell a button that does nothing from one that works.
      raise: { phase: 'betting', turn: true,
               when: function (ctx) { return canRaise(ctx.state, ctx.from) && raiseSizeOk(ctx.state, ctx.from, ctx.msg && ctx.msg.to); },
               options: function (ctx) { return raiseOptions(ctx.state, ctx.from).map(function (to) { return { to: to }; }); },
               step: function (ctx) { return doRaise(ctx.state, ctx.from, ctx.msg.to); } },
      fold:  { phase: 'betting', turn: true,
               step: function (ctx) { return doFold(ctx.state, ctx.from); } },
      next:  { host: true, phase: 'handEnd',
               step: function (ctx) { return startHand(ctx.state); } }
    },

    // Each beat is keyed on where the hand is, so every new street re-arms it.
    timers: function (s) {
      if (s.phase === 'showdown') {
        return { settle: { key: 'h' + s.hand, delayMs: s.reveal && s.reveal.uncontested ? HOLDEM_FOLDED_WIN_MS : HOLDEM_SHOWDOWN_MS } };
      }
      if (s.pending) return { beat: { key: s.hand + ':' + s.street + ':' + s.pending, delayMs: HOLDEM_STREET_MS } };
      return {};
    },

    onTimer: function (ctx) {
      var s = ctx.state;
      if (ctx.name === 'settle') return endOfHand(s);
      if (ctx.name === 'beat') return s.pending === 'runout' ? runoutBeat(s) : openStreet(s);
      return s;
    },

    // A TV switched on or off mid-game: every phone re-lays itself on the state this
    // publishes. Safe at any moment, held beat or not — it changes nothing else.
    onScreensChange: function (s, count) {
      s.screens = typeof count === 'number' ? count : 0;
      return s;
    },

    publicView: function (s) {
      var status = {}, bets = {};
      s.order.forEach(function (id) { status[id] = st(s, id); bets[id] = s.bet[id] || 0; });
      return {
        phase: s.phase, street: s.street, hand: s.hand,
        sb: s.sb, bb: s.bb, level: s.level + 1, levels: HOLDEM_LEVELS.length,
        order: s.order.slice(), names: s.names, emojis: s.emojis,
        stacks: Object.assign({}, s.stacks), bet: bets, status: status,
        committed: Object.assign({}, s.committed),
        board: s.board.slice(),
        /* While a pot is being awarded there is nothing in the middle any more —
         * it is already in somebody's stack — but the room is looking at the number
         * it just won, so show that. */
        pot: (s.phase === 'showdown' || s.phase === 'handEnd') ? (s.lastPot || 0) : potTotal(s),
        /* What is already swept in, so the TV can show the pot and the chips still
         * sitting in front of people without counting the same chip twice. */
        collected: potTotal(s) - sum(bets),
        betToMatch: s.betToMatch, minRaise: s.minRaise,
        toAct: s.toAct, dealer: s.button, blinds: s.blindIds || null,
        lastAction: Object.assign({}, s.lastAction),
        banner: s.banner, reveal: s.reveal,
        startChips: s.startChips,
        screen: s.screens
      };
    },

    /* The ONLY place a hole card leaves the host: the shell sends this to that one
     * phone as `{t:'private'}`, never to a screen, and never inside `{t:'state'}`. */
    privateView: function (s, playerId) {
      var cards = s.hole[playerId];
      return cards ? { hand: s.hand, cards: cards.slice() } : null;
    },

    terminal: function (s) {
      if (s.phase !== 'gameOver') return null;
      var champ = P.remaining(s.seats)[0] || null;
      var r = FR.standings.byElimination(s.seats, {
        detail: function (id, place) { return place === 1 ? 'took the table' : (ordinal(place) + ' out of ' + s.order.length); }
      });
      return {
        title: champ ? (s.names[champ] + ' takes it all') : 'Game over',
        winnerId: r.winnerId,
        standings: r.standings.map(function (row) {
          return { playerId: row.playerId, score: s.stacks[row.playerId] || 0, detail: row.detail };
        })
      };
    }
  });
})();
