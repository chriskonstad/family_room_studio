/* LIAR'S DICE — private dice, public bids, host-authoritative challenges.
   Ones are wild for bids on faces 2-6. Bids on ones count only ones. */

/* ====================================================================== *
 * The rules, as a pure core (FR.defineGame).
 *
 * Plain data in, plain data out: no Table, no DOM, no clock. The dice are rolled
 * from a seeded stream carried IN the state (`rng`), so a state is everything and
 * harness/explore.mjs can walk every state a table can reach.
 *
 * Everyone is broadcast the table — counts, bids, and nobody's dice until a bluff
 * is called (that is all a shared screen ever sees). Each phone is sent its own
 * dice, privately, plus the bids it may make when it is its turn.
 * ====================================================================== */
var LD_START_DICE = 5;

var LIARSDICE_CORE = FR.defineGame({
  id: 'liarsdice',

  init: function (players, seed) {
    var s = {
      phase: 'bidding', round: 1, order: players.map(function (p) { return p.id; }), names: {}, emojis: {},
      diceCount: {}, dice: {}, current: null, lastBid: null, lastBidder: null,
      reveal: null, loser: null, eliminated: [], banner: '', rng: seed >>> 0
    };
    players.forEach(function (p) {
      s.names[p.id] = p.name;
      s.emojis[p.id] = p.emoji;
      s.diceCount[p.id] = LD_START_DICE;
    });
    return ldStartRound(s, s.order[0]);
  },

  phase: function (s) { return s.phase; },
  seats: function (s) { return { current: s.current, all: s.order }; },

  intents: {
    bid: { phase: 'bidding', turn: true,
      options: function (ctx) { return ldBidOptions(ctx.state); },
      when: function (ctx) { return ldValidBid(ctx.state, ctx.msg.qty, ctx.msg.face); },
      step: function (ctx) { return ldMakeBid(ctx.state, ctx.from, ctx.msg.qty, ctx.msg.face); } },
    challenge: { phase: 'bidding', turn: true,
      when: function (ctx) { return !!ctx.state.lastBid; },
      step: function (ctx) { return ldChallenge(ctx.state, ctx.from); } },
    next: { host: true, phase: 'revealed',
      step: function (ctx) { var s = ctx.state; s.round++; return ldStartRound(s, s.loser); } }
  },

  /* What everyone sees, the shared screen included: nobody's dice until a challenge
   * turns them all over (the reveal carries them). */
  publicView: function (s) {
    return {
      phase: s.phase, round: s.round, names: s.names, emojis: s.emojis, order: s.order.slice(),
      diceCount: Object.assign({}, s.diceCount), current: s.current, lastBid: s.lastBid,
      lastBidder: s.lastBidder, banner: s.banner, totalDice: ldTotalDice(s), loser: s.loser,
      eliminated: s.eliminated.slice(), reveal: s.reveal
    };
  },

  /* Your own dice, and — on your turn — every bid you may make. */
  privateView: function (s, id) {
    return {
      ownDice: (s.dice[id] || []).slice(),
      legalBids: id === s.current && s.phase === 'bidding' ? ldBidOptions(s) : []
    };
  },

  terminal: function (s) {
    if (s.phase !== 'gameOver') return null;
    var alive = ldAlive(s);
    return {
      winnerId: alive[0],
      standings: ldStandings(s).map(function (item) {
        return { playerId: item.id, score: item.score,
                 detail: item.score + ' ' + (item.score === 1 ? 'die' : 'dice') + ' left' };
      })
    };
  }
});

function ldAlive(s) {
  return s.order.filter(function (id) { return (s.diceCount[id] || 0) > 0; });
}

function ldNextAliveAfter(s, id, inclusive) {
  var alive = ldAlive(s);
  if (!alive.length) return null;
  var idx = s.order.indexOf(id);
  if (idx < 0) idx = 0;
  for (var step = inclusive ? 0 : 1; step <= s.order.length; step++) {
    var candidate = s.order[(idx + step) % s.order.length];
    if (alive.indexOf(candidate) !== -1) return candidate;
  }
  return alive[0];
}

/** Every cup still in shakes its dice: a fresh hand each, drawn from the state's stream. */
function ldStartRound(s, starter) {
  var alive = ldAlive(s);
  var r = FR.rng(s.rng);
  s.order.forEach(function (id) { s.dice[id] = []; });
  alive.forEach(function (id) {
    var hand = [];
    for (var i = 0; i < s.diceCount[id]; i++) hand.push(r.range(1, 6));
    s.dice[id] = hand.sort(function (a, b) { return a - b; });
  });
  s.rng = r.state();
  s.phase = 'bidding';
  s.lastBid = null;
  s.lastBidder = null;
  s.reveal = null;
  s.loser = null;
  s.current = ldNextAliveAfter(s, starter || alive[0], true);
  s.banner = 'Round ' + s.round + ': ' + s.names[s.current] + ' opens the bidding';
  return s;
}

function ldTotalDice(s) {
  return ldAlive(s).reduce(function (sum, id) { return sum + (s.diceCount[id] || 0); }, 0);
}

function ldCountFace(s, face) {
  var n = 0;
  ldAlive(s).forEach(function (id) {
    (s.dice[id] || []).forEach(function (d) {
      if (face === 1 ? d === 1 : (d === face || d === 1)) n++;
    });
  });
  return n;
}

/** The highest bid there can be: every die still in play. */
function ldMaxBid(s) { return ldTotalDice(s); }

function ldValidBid(s, qty, face) {
  qty = Number(qty);
  face = Number(face);
  if (!Number.isInteger(qty) || !Number.isInteger(face)) return false;
  if (qty < 1 || qty > ldMaxBid(s) || face < 1 || face > 6) return false;
  if (!s.lastBid) return true;
  return qty > s.lastBid.qty || (qty === s.lastBid.qty && face > s.lastBid.face);
}

function ldBidOptions(s) {
  var out = [];
  for (var qty = 1; qty <= ldMaxBid(s); qty++) {
    for (var face = 1; face <= 6; face++) {
      if (ldValidBid(s, qty, face)) out.push({ qty: qty, face: face });
    }
  }
  return out;
}

function ldBidText(bid) {
  if (!bid) return 'No bid';
  return bid.qty + ' x ' + bid.face;
}

function ldMakeBid(s, from, qty, face) {
  s.lastBid = { qty: Number(qty), face: Number(face) };
  s.lastBidder = from;
  s.current = ldNextAliveAfter(s, from, false);
  s.banner = s.names[from] + ' bids ' + ldBidText(s.lastBid) + '. ' + s.names[s.current] + ' is up.';
  return s;
}

/** A bluff called: count the bid's face across every cup, and the wrong one loses a die. */
function ldChallenge(s, from) {
  var actual = ldCountFace(s, s.lastBid.face);
  var bidWasTrue = actual >= s.lastBid.qty;
  var loser = bidWasTrue ? from : s.lastBidder;
  var dice = {};
  s.order.forEach(function (id) { dice[id] = (s.dice[id] || []).slice(); });
  s.diceCount[loser] = Math.max(0, (s.diceCount[loser] || 0) - 1);
  if (s.diceCount[loser] === 0 && s.eliminated.indexOf(loser) === -1) s.eliminated.push(loser);
  s.phase = 'revealed';
  s.loser = loser;
  s.reveal = {
    challenger: from,
    bid: { qty: s.lastBid.qty, face: s.lastBid.face },
    actual: actual,
    bidWasTrue: bidWasTrue,
    dice: dice
  };
  s.banner = bidWasTrue
    ? s.names[from] + ' called, but the bid was true. ' + s.names[from] + ' loses a die.'
    : s.names[from] + ' caught the bluff. ' + s.names[s.lastBidder] + ' loses a die.';
  if (ldAlive(s).length === 1) s.phase = 'gameOver';
  return s;
}

/** Most dice left first; ties keep seat order. */
function ldStandings(s) {
  return s.order.slice().sort(function (a, b) {
    var byDice = (s.diceCount[b] || 0) - (s.diceCount[a] || 0);
    if (byDice) return byDice;
    return s.order.indexOf(a) - s.order.indexOf(b);
  }).map(function (id) { return { id: id, score: s.diceCount[id] || 0 }; });
}

/* ====================================================================== *
 * The phone. FR.mountGame runs the core on the host, sends each phone its
 * views, and hands every phone (host included) the table plus its own hand.
 * ====================================================================== */
function createGame(Table, root) {
  const MY = Table.me.id;
  const START_DICE = LD_START_DICE;
  let view = null;

  FR.mountGame(LIARSDICE_CORE, Table, {
    onWaiting: () => { view = null; render(); },
    onState: (pub, priv) => {
      view = Object.assign({}, pub, { ownDice: [], legalBids: [] }, priv || {});
      render();
    }
  });

  let pickQty = 1;
  let pickFace = 2;
  /* The bid the stepper was last set against. When it changes — somebody raised, or a
   * new round opened — the stepper goes back to the smallest legal bid. Keeping the old
   * numbers whenever they were still legal carried last round's 4 x 4 into the next
   * round's OPENING bid, one thumb-tap from opening far higher than you meant to. */
  let pickBase = null;

  function render() {
    if (!view) {
      root.innerHTML = '<div class="wait">Waiting for the host...</div>';
      return;
    }
    clampPick();
    root.innerHTML =
      '<div class="top">' +
        '<div><div class="brand">Liar\'s Dice</div><div class="sub">Ones are wild for bids on 2-6</div></div>' +
        '<div class="count"><b>' + view.totalDice + '</b>dice in play</div>' +
      '</div>' +
      '<div class="banner">' + esc(view.banner) + '</div>' +
      renderBidBox() +
      '<div class="table' + (crowded() ? ' crowd' : view.order.length > 6 ? ' many' : '') + '">' + view.order.map(renderSeat).join('') + '</div>' +
      '<div class="controls">' + renderControls() + '</div>';
    wireControls();
  }

  function renderBidBox() {
    const bid = view.lastBid;
    const bidder = view.lastBidder ? playerName(view.lastBidder) : '';
    let truth = '';
    if (view.reveal) {
      truth = '<div class="truth">' + esc(bidText(view.reveal.bid)) + ' needed ' +
        view.reveal.bid.qty + '; there were ' + view.reveal.actual + '.</div>';
    }
    return '<div class="bidbox"><div class="bidline">' +
      '<div><div class="bidlabel">Current bid</div><div class="bidvalue">' +
      (bid ? esc(bidText(bid)) : 'No bid') + '</div></div>' +
      '<div class="bidby">' + (bid ? 'by<br><b>' + esc(bidder) + '</b>' : 'opening<br>bid') + '</div>' +
      '</div>' + truth + '</div>';
  }

  /* Past eight seats a seat is one line — name, then its dice when they can be seen and
   * a count when they can't — so sixteen fit above the controls on an iPhone SE. */
  function crowded() { return view.order.length > 8; }

  function renderSeat(id) {
    const out = (view.diceCount[id] || 0) <= 0;
    const classes = ['seat'];
    if (id === MY) classes.push('me');
    if (id === view.current && view.phase === 'bidding') classes.push('turn');
    if (out) classes.push('out');
    if (view.order.length > 6 && view.phase === 'bidding' && id !== MY) classes.push('compact');
    if (crowded()) {
      const shown = !out && (view.reveal || id === MY);
      return '<div class="' + classes.join(' ') + '"><span class="emo">' + esc(view.emojis[id] || '') + '</span>' +
        '<span class="name">' + esc(view.names[id] || id) + '</span>' +
        (shown ? '<span class="pips">' + renderDice(id) + '</span>'
               : '<span class="dice-left">' + (out ? 'out' : view.diceCount[id] + ' 🎲') + '</span>') +
      '</div>';
    }
    return '<div class="' + classes.join(' ') + '">' +
      '<div class="who"><span>' + esc(view.emojis[id] || '') + '</span><span class="name">' + esc(view.names[id] || id) +
      '</span><span class="dice-left">' + (view.diceCount[id] || 0) + ' dice</span></div>' +
      '<div class="pips">' + renderDice(id) + '</div>' +
    '</div>';
  }

  function renderDice(id) {
    const dice = view.reveal ? (view.reveal.dice[id] || []) : (id === MY ? view.ownDice : hiddenDice(view.diceCount[id] || 0));
    if (!dice.length) return '<span class="sub">out</span>';
    return dice.map(d => {
      if (d === '?') return '<span class="die hidden">?</span>';
      return '<span class="die ' + (d === 1 ? 'wild' : '') + '">' + d + '</span>';
    }).join('');
  }

  function hiddenDice(n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push('?');
    return out;
  }

  function renderControls() {
    if (view.phase === 'revealed') {
      if (Table.isHost) return '<button class="primary" id="next">Next round</button>';
      return '<div class="wait">Waiting for the host to roll the next round.</div>';
    }
    if (view.phase === 'gameOver') return '<div class="wait">Game over.</div>';
    if (view.current !== MY) return '<div class="wait">' + esc(playerName(view.current)) + ' is choosing.</div>';
    return '<div class="pickers">' +
      '<div class="picker"><label>Quantity</label><div class="step"><button id="qtyDown">-</button><div class="num">' + pickQty + '</div><button id="qtyUp">+</button></div></div>' +
      '<div class="picker"><label>Face</label><div class="step"><button id="faceDown">-</button><div class="num">' + pickFace + '</div><button id="faceUp">+</button></div></div>' +
      '</div><div class="btnrow"><button class="primary" id="bid" ' + (canPickBid() ? '' : 'disabled') + '>Bid ' + esc(bidText({ qty:pickQty, face:pickFace })) +
      '</button><button class="danger" id="challenge" ' + (view.lastBid ? '' : 'disabled') + '>Call bluff</button></div>';
  }

  function wireControls() {
    const byId = id => root.querySelector('#' + id);
    const on = (id, fn) => { const el = byId(id); if (el) el.onclick = fn; };
    on('next', () => Table.send({ t:'next' }));
    on('qtyDown', () => { pickQty--; clampPick(); render(); });
    on('qtyUp', () => { pickQty++; clampPick(); render(); });
    on('faceDown', () => { pickFace--; clampPick(); render(); });
    on('faceUp', () => { pickFace++; clampPick(); render(); });
    on('bid', () => { if (canPickBid()) Table.send({ t:'bid', qty:pickQty, face:pickFace }); });
    on('challenge', () => Table.send({ t:'challenge' }));
  }

  function clampPick() {
    pickQty = Math.max(1, Math.min(view ? view.totalDice : START_DICE, pickQty));
    pickFace = Math.max(1, Math.min(6, pickFace));
    const legal = view && view.legalBids ? view.legalBids : [];
    const base = view ? view.round + ':' + (view.lastBid ? view.lastBid.qty + 'x' + view.lastBid.face : 'open') : null;
    if (legal.length && (!canPickBid() || base !== pickBase)) {
      pickBase = base;
      pickQty = legal[0].qty;
      pickFace = legal[0].face;
    }
  }

  function canPickBid() {
    return !!(view && view.legalBids || []).some(b => b.qty === pickQty && b.face === pickFace);
  }

  const bidText = ldBidText;

  function playerName(id) {
    return (view && view.names && view.names[id]) || id || '';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
    }[c]));
  }

  render();
}
