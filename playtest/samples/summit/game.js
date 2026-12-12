/* SUMMIT — a two-player expedition card game (Lost Cities mechanics; original
   name/theme/art). Same bundle on both devices; host authoritative. Hands are
   PRIVATE: each is the core's privateView, which FR.mountGame sends only to its
   owner (Table.sendTo), so opponents and the TV never see them. */

function createGame(Table, root) {
  const MY = Table.me.id;
  const ROUTES = SUMMIT_ROUTES;
  let view = null;     // public state (both devices render this)
  let myHand = [];     // private hand (sent by host via sendTo)
  let sel = null;      // selected hand index
  let prevHandLen = 0; // pop-in animation: only NEW cards animate
  let seenPlay = '';   // route-glow animation: only on a fresh play
  let seenDeal = null; // round whose hand we've already staggered in
  let seenTurn = '';   // "it's your move" nudge: once per turn, not per render

  /// Game-feel shim. Everything below funnels through here so a bundle still
  /// runs on a harness that predates Table.feel (and in a plain browser).
  const feel = (ev, o) => { if (Table.feel) Table.feel(ev, o); };
  const dealIn = (nodes, step) => { if (Table.feel && Table.feel.deal) Table.feel.deal(nodes, step); };

  // ---------- rules: SUMMIT_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, sends each phone its own hand
  // privately ({t:'private'}) and then the public board ({t:'state'}), and ends the
  // game when the core says it's over. A hand always changes together with the
  // public handCounts, so the private view only needs storing: the public state
  // that follows it draws the screen.
  FR.mountGame(SUMMIT_CORE, Table, {
    onWaiting: () => { view = null; render(); },
    onPrivate: (p) => { myHand = (p && p.hand) ? p.hand.slice() : []; },
    onState: (pub, priv) => {
      view = pub;
      if (priv && priv.hand) myHand = priv.hand.slice();
      sel = null; render();
    }
  });

  // ---------- rendering ----------
  const R = k => ROUTES.find(r=>r.k===k);
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const cardLabel = summitCardLabel;

  // No animation classes are baked into this string — the route that was just
  // played on is found by [data-owner]/[data-route] after render and popped by
  // feel('gain'), so it can't replay on an unrelated re-render.
  function routesHTML(pid, mine) {
    return `<div class="routes" data-owner="${pid}">` + ROUTES.map(r => {
      const pile = view.routes[pid][r.k];
      const pts = routeScoreView(pile);
      return `<div class="route" data-route="${r.k}" style="border-color:${pile.length?r.color:'var(--line)'}">
        <div class="icon">${r.icon}</div>
        <div class="cards" style="color:${r.color}">${pile.map(cardLabel).join(' ')||'&nbsp;'}</div>
        <div class="pts">${pile.length ? (pts>=0?'+':'')+pts : ''}</div>
      </div>`;
    }).join('') + `</div>`;
  }
  const routeScoreView = summitRouteScore;

  /**
   * Nothing on a phone scrolls. A hand heavy in one route — six reef cards — is taller
   * than an iPhone SE has room for, and the last card used to sit below the bottom of
   * the screen. When the hand doesn't fit, each column fans like a real hand of
   * cards: overlapped just enough to fit, the number moved up to the edge that still
   * shows. Measured in the real layout; with no layout to measure, nothing changes.
   */
  function fanHand(hand) {
    if (!hand || !hand.clientHeight || !hand.querySelectorAll || !hand.style) return;
    hand.classList.remove('fanned');
    hand.style.setProperty('--fan', '0px');
    if (hand.scrollHeight <= hand.clientHeight + 1) return;
    let deepest = 0;
    hand.querySelectorAll('.handcol').forEach(col => {
      deepest = Math.max(deepest, col.querySelectorAll('.card').length);
    });
    if (deepest < 2) return;
    hand.classList.add('fanned');
    const over = hand.scrollHeight - hand.clientHeight + 2;
    // Never so much that a card shows less than its number: 52pt cards, 24pt visible.
    hand.style.setProperty('--fan', -Math.min(34, Math.ceil(over / (deepest - 1))) + 'px');
  }

  function render() {
    if (!view) { root.innerHTML = '<span class="wait">Connecting to base camp…</span>'; return; }
    const v = view;
    const opp = v.order.find(id => id !== MY);
    const meTurn = v.turn === MY && v.phase === 'playing';
    const selCard = sel != null ? myHand[sel] : null;

    let h = `<div class="hdr"><span class="brand">SUMMIT</span>
      <span class="sub">Round ${v.round}/3</span>
      <span class="deck">🎴 ${v.deckCount} left</span></div>
      <div class="banner">${esc(v.banner||'')}</div>`;

    h += `<div class="sec">${v.emojis[opp]} ${esc(v.names[opp])} — ${v.totals[opp]} pts · ${v.handCounts[opp]} in hand</div>`;
    h += routesHTML(opp, false);

    h += `<div class="sec">Discards ${meTurn && v.sub==='draw' ? '· tap to take' : ''}</div><div class="discards">`;
    ROUTES.forEach(r => {
      const d = v.discards[r.k];
      const blocked = v.blocked && v.blocked.pid===MY && v.blocked.color===r.k;
      const canTake = meTurn && v.sub==='draw' && d.count>0 && !blocked;
      h += `<div class="dpile ${canTake?'canTake':''}" data-take="${r.k}">
        <div class="top" style="color:${r.color}">${d.top?cardLabel(d.top):r.icon}</div>
        <div class="cnt">${d.count||'empty'}</div></div>`;
    });
    h += `</div>`;

    h += `<div class="sec">Your routes — ${v.totals[MY]} pts total</div>`;
    h += routesHTML(MY, true);

    // hand grouped into per-route columns (aligned under the routes), each sorted
    // low→high with wagers first, so you can skim what you hold at a glance
    const byRoute = {}; ROUTES.forEach(r => byRoute[r.k] = []);
    myHand.forEach((c,i) => byRoute[c.c].push({ c, i }));
    ROUTES.forEach(r => byRoute[r.k].sort((a,b) => a.c.v - b.c.v));
    h += `<div class="sec">Your hand — tap a card, then Climb or Discard</div>`;
    h += `<div class="hand">` + ROUTES.map(r => {
      const col = byRoute[r.k];
      const cards = col.map(({ c, i }) =>
        `<div class="card ${c.v===0?'wager ':''}${sel===i?'sel':''}"
              data-hand="${i}" style="background:${r.color}">${cardLabel(c)}</div>`).join('');
      return `<div class="handcol">
        <div class="colhead ${col.length?'has':''}" style="color:${r.color}; border-bottom-color:${col.length?r.color:'transparent'}">${r.icon}</div>
        ${cards}</div>`;
    }).join('') + `</div>`;

    if (v.phase === 'playing') {
      if (meTurn && v.sub === 'play') {
        const canPlaySel = selCard && canPlayView(selCard);
        h += `<div class="ctrl">
          <button class="primary" data-act="play" ${canPlaySel?'':'disabled'}>Climb ▲</button>
          <button data-act="discard" ${selCard?'':'disabled'}>Discard</button></div>`;
      } else if (meTurn && v.sub === 'draw') {
        h += `<div class="ctrl"><button class="primary" data-act="drawdeck">Draw from deck (${v.deckCount})</button></div>`;
      } else {
        h += `<span class="wait">Waiting for ${v.emojis[v.turn]} ${esc(v.names[v.turn])}…</span>`;
      }
    } else if (v.phase === 'roundEnd') {
      let rows = v.order.map(id => `<div class="srow"><span>${v.emojis[id]} ${esc(v.names[id])}</span>
        <span>${(v.lastRound[id]>=0?'+':'')+v.lastRound[id]} → <b>${v.totals[id]}</b></span></div>`).join('');
      const cta = Table.isHost ? `<button class="primary cta" data-act="next">Next Round</button>`
                               : `<span class="wait">Waiting for the host…</span>`;
      h += `<div class="overlay"><div class="sheet"><h2>Round ${v.round} complete</h2>${rows}${cta}</div></div>`;
    }

    root.innerHTML = h;
    fanHand(root.querySelector('.hand'));

    // ---- game feel, on the live nodes we just wrote ----
    // render() also runs on a plain card tap, so every call here is behind a
    // guard that only flips when the underlying EVENT happened.

    // A whole new hand staggers in once per round; a single drawn card arrives.
    const handEls = root.querySelectorAll('.hand [data-hand]');
    if (myHand.length) {
      if (v.round !== seenDeal) { dealIn(handEls, 40); seenDeal = v.round; }
      else handEls.forEach(el => {
        if (+el.dataset.hand >= prevHandLen) feel('arrive', { el, mine:true });
      });
    }

    // The card that just landed on a route. Yours hits harder than theirs.
    const lp = v.lastPlay;
    if (lp && ('p'+lp.n) !== seenPlay) {
      const owner = [...root.querySelectorAll('.routes')].find(n => n.dataset.owner === lp.pid);
      const routeEl = owner && owner.querySelector('[data-route="'+lp.color+'"]');
      feel('gain', { el: routeEl, mine: lp.pid === MY });
    }

    // Standing invitation: your controls glow while it's your move. The class has
    // to be re-applied every render (innerHTML replaced the node), but the haptic
    // is quieted unless the turn itself just changed hands.
    const turnKey = v.phase + ':' + v.turn;
    if (meTurn) feel('turn', { el: root.querySelector('.ctrl'), quiet: turnKey === seenTurn });
    seenTurn = turnKey;

    // animation bookkeeping: pops/glows fire once per event, not on every render
    prevHandLen = myHand.length;
    if (view.lastPlay) seenPlay = 'p'+view.lastPlay.n;

    root.querySelectorAll('[data-hand]').forEach(el => el.onclick = () => {
      sel = (sel === +el.dataset.hand) ? null : +el.dataset.hand; render();
    });
    root.querySelectorAll('[data-take]').forEach(el => el.onclick = () => {
      if (el.classList.contains('canTake')) Table.send({ t:'draw', from:el.dataset.take });
      // Rejected taps used to be silent. Say no: an empty pile, or the pile you
      // just fed and may not immediately take back.
      else if (meTurn && v.sub === 'draw') feel('blocked', { el, mine:true });
    });
    root.querySelectorAll('button[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      if (a==='play' && selCard) Table.send({ t:'play', card:selCard });
      else if (a==='discard' && selCard) Table.send({ t:'discard', card:selCard });
      else if (a==='drawdeck') Table.send({ t:'draw', from:'deck' });
      else if (a==='next') Table.send({ t:'next' });
    });
  }
  const canPlayView = card => summitCanPlay(view.routes[MY], card);

  render();
}

/* ====================================================================== *
 * SUMMIT — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock. The shuffle is a seeded stream carried IN the state (`rng`), the deck
 * is an FR.pure.deck, and each hand is a private view — so a state is everything,
 * and harness/explore.mjs can visit every state a table can reach.
 *
 * A turn is two steps — play or discard a card, THEN draw one — and the sub-step
 * rides in the phase string ('playing:play' / 'playing:draw') so the guards gate on
 * it directly. There are no timers: SUMMIT waits for its players.
 * ====================================================================== */
var SUMMIT_ROUTES = [
  { k:'glacier', icon:'❄️', color:'#5aa0e0' },
  { k:'volcano', icon:'🌋', color:'#e0564b' },
  { k:'jungle',  icon:'🦜', color:'#43b06b' },
  { k:'desert',  icon:'🏜️', color:'#d99a2e' },
  { k:'reef',    icon:'🐠', color:'#9b6ee0' }
];
var SUMMIT_ROUNDS = 3;
var SUMMIT_HAND = 8;

function summitCardLabel(card) { return card.v === 0 ? '⭐' : String(card.v); }

/** 60 cards: per route, three ⭐ wagers (v 0) and the numbers 2–10. */
function summitBuildDeck() {
  var d = [];
  SUMMIT_ROUTES.forEach(function (r) {
    for (var i = 0; i < 3; i++) d.push({ c: r.k, v: 0 });
    for (var v = 2; v <= 10; v++) d.push({ c: r.k, v: v });
  });
  return d;
}

/** A route never started is worth nothing; otherwise (numbers − 20) × (1 + wagers), +20 for eight cards. */
function summitRouteScore(pile) {
  if (!pile || !pile.length) return 0;
  var wagers = pile.filter(function (x) { return x.v === 0; }).length;
  var sum = pile.reduce(function (a, x) { return a + x.v; }, 0);
  var s = (sum - 20) * (1 + wagers);
  if (pile.length >= 8) s += 20;
  return s;
}

/** A card climbs its route: a wager only before any number, a number only above the highest. */
function summitCanPlay(routes, card) {
  // A malformed card — an unknown colour, a missing value — is refused, not
  // dereferenced: the host trusts nothing from the wire.
  if (!card || typeof card !== 'object' || typeof card.v !== 'number' || !routes ||
      !Object.prototype.hasOwnProperty.call(routes, card.c)) return false;
  var pile = routes[card.c];
  if (card.v === 0) return pile.every(function (x) { return x.v === 0; });
  var maxNum = Math.max.apply(null, [0].concat(pile.map(function (x) { return x.v; })));
  return card.v > maxNum;
}

function summitHandIndex(hand, card) {
  if (!card || typeof card !== 'object' || !hand) return -1;
  for (var i = 0; i < hand.length; i++) if (hand[i].c === card.c && hand[i].v === card.v) return i;
  return -1;
}

function summitMyTurn(ctx) { return ctx.from === ctx.state.turn; }

/** The discard piles the player on turn may draw from: not empty, and not the one they just fed. */
function summitDrawable(s) {
  return SUMMIT_ROUTES.map(function (r) { return r.k; }).filter(function (c) {
    return s.discards[c].length && !(s.lastDiscard && s.lastDiscard.pid === s.turn && s.lastDiscard.color === c);
  });
}

/** Shuffle a fresh deck and deal both hands. The round's first player alternates. */
function summitStartRound(s) {
  var rng = FR.rng(s.rng);
  var deck = FR.pure.deck.init(summitBuildDeck(), rng);
  s.hands = {}; s.routes = {}; s.discards = {};
  SUMMIT_ROUTES.forEach(function (r) { s.discards[r.k] = []; });
  s.order.forEach(function (id) {
    var dealt = FR.pure.deck.drawMany(deck, SUMMIT_HAND, rng);
    deck = dealt.deck;
    s.hands[id] = dealt.cards;
    s.routes[id] = {};
    SUMMIT_ROUTES.forEach(function (r) { s.routes[id][r.k] = []; });
  });
  s.deck = deck;
  s.rng = rng.state();
  s.turn = s.order[(s.round - 1) % 2];
  s.sub = 'play';
  s.lastDiscard = null;                 // {pid, color} — can't re-draw it the same turn
  s.phase = 'playing';
  s.banner = 'Round ' + s.round + ' — ' + s.names[s.turn] + ' starts';
  return s;
}

/** The deck ran out: score both expeditions; the third round ends the game. */
function summitEndRound(s) {
  var detail = {};
  s.order.forEach(function (id) {
    detail[id] = SUMMIT_ROUTES.reduce(function (a, r) { return a + summitRouteScore(s.routes[id][r.k]); }, 0);
    s.totals[id] += detail[id];
  });
  s.lastRound = detail;
  if (s.round >= SUMMIT_ROUNDS) {
    s.phase = 'gameOver';
  } else {
    s.phase = 'roundEnd';
    s.banner = 'Round ' + s.round + ' complete';
  }
  return s;
}

var SUMMIT_CORE = FR.defineGame({
  id: 'summit',

  init: function (players, seed) {
    var s = { order: players.map(function (p) { return p.id; }), names: {}, emojis: {}, totals: {},
              round: 1, lastPlay: null, playSeq: 0, lastRound: null, rng: seed >>> 0 };
    players.forEach(function (p) { s.names[p.id] = p.name; s.emojis[p.id] = p.emoji; s.totals[p.id] = 0; });
    return summitStartRound(s);
  },

  phase: function (s) { return s.phase === 'playing' ? ('playing:' + s.sub) : s.phase; },
  players: function (s) { return s.order; },   // a stale or unseated id can't send anything

  intents: {
    next: { host: true, phase: 'roundEnd',
            step: function (ctx) { ctx.state.round++; return summitStartRound(ctx.state); } },

    play: { phase: 'playing:play',
            when: function (ctx) {
              var s = ctx.state, card = ctx.msg.card;
              return summitMyTurn(ctx) && summitHandIndex(s.hands[ctx.from], card) >= 0 &&
                     summitCanPlay(s.routes[ctx.from], card);
            },
            options: function (ctx) {
              return (ctx.state.hands[ctx.from] || []).map(function (c) { return { card: { c: c.c, v: c.v } }; });
            },
            step: function (ctx) {
              var s = ctx.state, card = ctx.msg.card;
              var hand = s.hands[ctx.from];
              var played = hand.splice(summitHandIndex(hand, card), 1)[0];
              var pile = s.routes[ctx.from][played.c];
              pile.push(played);
              pile.sort(function (a, b) { return a.v - b.v; });
              s.banner = s.names[ctx.from] + ' played ' + summitCardLabel(played) + ' on ' + played.c;
              s.playSeq += 1;
              s.lastPlay = { pid: ctx.from, color: played.c, n: s.playSeq };
              s.sub = 'draw';
            } },

    discard: { phase: 'playing:play',
               when: function (ctx) { return summitMyTurn(ctx) && summitHandIndex(ctx.state.hands[ctx.from], ctx.msg.card) >= 0; },
               options: function (ctx) {
                 return (ctx.state.hands[ctx.from] || []).map(function (c) { return { card: { c: c.c, v: c.v } }; });
               },
               step: function (ctx) {
                 var s = ctx.state, hand = s.hands[ctx.from];
                 var card = hand.splice(summitHandIndex(hand, ctx.msg.card), 1)[0];
                 s.discards[card.c].push(card);
                 s.lastDiscard = { pid: ctx.from, color: card.c };
                 s.banner = s.names[ctx.from] + ' discarded ' + summitCardLabel(card);
                 s.sub = 'draw';
               } },

    draw: { phase: 'playing:draw',
            when: function (ctx) {
              var s = ctx.state, src = ctx.msg.from;
              if (!summitMyTurn(ctx)) return false;
              if (src === 'deck') return FR.pure.deck.left(s.deck) > 0;
              return summitDrawable(s).indexOf(src) >= 0;
            },
            options: function (ctx) {
              return [{ from: 'deck' }].concat(summitDrawable(ctx.state).map(function (c) { return { from: c }; }));
            },
            step: function (ctx) {
              var s = ctx.state, src = ctx.msg.from, card;
              if (src === 'deck') {
                var d = FR.pure.deck.draw(s.deck);
                s.deck = d.deck; card = d.card;
              } else {
                card = s.discards[src].pop();
              }
              s.hands[ctx.from].push(card);
              s.lastDiscard = null;
              if (FR.pure.deck.left(s.deck) === 0) return summitEndRound(s);
              s.turn = s.order[0] === ctx.from ? s.order[1] : s.order[0];
              s.sub = 'play';
              s.banner = s.names[s.turn] + "'s turn";
            } }
  },

  publicView: function (s) {
    var discards = {};
    SUMMIT_ROUTES.forEach(function (r) {
      var p = s.discards[r.k];
      discards[r.k] = { top: p.length ? p[p.length - 1] : null, count: p.length };
    });
    var handCounts = {};
    s.order.forEach(function (id) { handCounts[id] = s.hands[id].length; });
    return {
      phase: s.phase, round: s.round, banner: s.banner, turn: s.turn, sub: s.sub,
      deckCount: FR.pure.deck.left(s.deck),
      lastPlay: s.lastPlay, totals: s.totals, lastRound: s.lastRound,
      names: s.names, emojis: s.emojis, order: s.order,
      routes: s.routes, discards: discards,
      blocked: s.lastDiscard, handCounts: handCounts
    };
  },

  // Your hand, and only yours.
  privateView: function (s, playerId) {
    return s.hands[playerId] ? { hand: s.hands[playerId] } : null;
  },

  terminal: function (s) {
    if (s.phase !== 'gameOver') return null;
    var ranked = s.order.slice().sort(function (a, b) { return s.totals[b] - s.totals[a]; });
    return {
      winnerId: ranked[0],
      standings: ranked.map(function (id) {
        return { playerId: id, score: s.totals[id],
                 detail: (s.lastRound[id] >= 0 ? '+' : '') + s.lastRound[id] + ' final round' };
      })
    };
  }
});
