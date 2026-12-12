/* TAPAS — a simultaneous pick-and-pass drafting game (Sushi Go-style mechanics;
   original name/theme/cards). Everyone picks a card from their hand at the same
   time, then hands rotate. Digital superpower: no physical passing, picks are
   revealed together, and scoring is automatic. Host authoritative. */

/* ====================================================================== *
 * TAPAS — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock. The shuffle is a seeded stream carried IN the state (`rng`), so a state
 * is everything — the same state and pick always give the same next state. That is
 * what lets harness/explore.mjs walk every state a table can reach.
 *
 * Everyone drafts at once, so there is no turn: `pick` is open to every seated
 * player who hasn't picked yet, and the step that gets the LAST pick resolves the
 * whole table together. Each hand is a secret, so it travels in privateView.
 * ====================================================================== */
var TAPAS_ROUNDS = 3;
var TAPAS_HAND_SIZE = { 2: 10, 3: 9, 4: 8, 5: 7 };

// Card set (counts tuned to a 58-card deck)
var TAPAS_TYPES = {
  croqueta: { ic:'🥔', nm:'Croqueta',   sc:'pair = 5',           n:12 },
  skewer:   { ic:'🍢', nm:'Skewer',     sc:'set of 3 = 10',      n:12 },
  gambas:   { ic:'🍤', nm:'Gambas',     sc:'1, 3, 6, 10, 15…',   n:10 },
  tortilla1:{ ic:'🍳', nm:'Tortilla ×1', sc:'1 pt',              n:5  },
  tortilla2:{ ic:'🍳', nm:'Tortilla ×2', sc:'2 pts',             n:5  },
  tortilla3:{ ic:'🍳', nm:'Tortilla ×3', sc:'3 pts',             n:4  },
  aioli:    { ic:'🧄', nm:'Aioli',      sc:'×3 next tortilla',   n:5  },
  churro:   { ic:'🥨', nm:'Churro',     sc:'most +6, least −6',  n:5 },
};

var TAPAS_CORE = FR.defineGame({
  id: 'tapas',

  init: function (players, seed) {
    var s = { order: players.map(function (p) { return p.id; }), names: {}, emojis: {},
              totals: {}, churros: {}, scores: {}, round: 1, phase: 'drafting',
              deck: [], hands: {}, tableau: {}, picks: {}, reveal: null, revealSeq: 0,
              lastRound: null, banner: '', rng: seed >>> 0 };
    players.forEach(function (p) {
      s.names[p.id] = p.name; s.emojis[p.id] = p.emoji;
      s.totals[p.id] = 0; s.churros[p.id] = 0; s.scores[p.id] = [];
    });
    return tapasStartRound(s);
  },

  phase: function (s) { return s.phase; },
  players: function (s) { return s.order; },   // a stale or unseated id can't send anything

  intents: {
    // The choice is an index into a hand only that player can see. `options` says
    // exactly which indices are open, for each player independently.
    pick: {
      phase: 'drafting',
      // Already picked this round? Nothing is legal until the round resolves.
      // Integer-only: `true`, 1.5 and "0.5" all satisfy a bare range check and then
      // index nothing, so the reveal read TAPAS_TYPES[undefined].ic and took the whole
      // table down. Never trust a number off the wire.
      when: function (ctx) {
        var s = ctx.state, hand = s.hands[ctx.from], i = ctx.msg.i;
        return s.picks[ctx.from] == null && !!hand &&
          Number.isInteger(i) && i >= 0 && i < hand.length;
      },
      options: function (ctx) {
        return (ctx.state.hands[ctx.from] || []).map(function (_, i) { return { i: i }; });
      },
      step: function (ctx) {
        var s = ctx.state;
        // The pick is held as the dish, not the index: any copy of the same dish
        // leaves the same hand behind, so two identical cards are one choice.
        s.picks[ctx.from] = s.hands[ctx.from][ctx.msg.i];
        if (s.order.every(function (id) { return s.picks[id] != null; })) tapasResolvePicks(s);
        return s;
      }
    },
    next: { host: true, phase: 'roundEnd',
            step: function (ctx) { ctx.state.round++; return tapasStartRound(ctx.state); } }
  },

  publicView: function (s) {
    return {
      phase: s.phase, round: s.round, banner: s.banner,
      names: s.names, emojis: s.emojis, order: s.order,
      totals: s.totals, lastRound: s.lastRound, churros: s.churros,
      tableau: s.tableau,
      reveal: s.reveal, revealSeq: s.revealSeq,
      pickedFlags: tapasMap(s.order, function (id) { return s.picks[id] != null; }),
      handCount: s.hands[s.order[0]] ? s.hands[s.order[0]].length : 0
    };
  },

  // Your hand and whether you've locked in — only ever to you.
  privateView: function (s, playerId) {
    if (s.order.indexOf(playerId) < 0) return null;
    return { hand: s.hands[playerId] || [], picked: s.picks[playerId] != null };
  },

  terminal: function (s) {
    if (s.phase !== 'gameOver') return null;
    var ranked = s.order.slice().sort(function (a, b) { return s.totals[b] - s.totals[a]; });
    return {
      winnerId: ranked[0],
      standings: ranked.map(function (id) {
        return { playerId: id, score: s.totals[id], detail: '🥨 ×' + s.churros[id] };
      })
    };
  }
});

function tapasMap(ids, fn) { var o = {}; ids.forEach(function (id) { o[id] = fn(id); }); return o; }

function tapasBuildDeck(s) {
  var d = [];
  Object.keys(TAPAS_TYPES).forEach(function (k) { for (var i = 0; i < TAPAS_TYPES[k].n; i++) d.push(k); });
  var r = FR.rng(s.rng);
  d = r.shuffle(d);
  s.rng = r.state();
  return d;
}

function tapasStartRound(s) {
  var size = TAPAS_HAND_SIZE[s.order.length] || 8;
  if (!(s.deck.length > s.order.length * size)) s.deck = tapasBuildDeck(s);
  s.hands = {}; s.tableau = {}; s.picks = {};
  s.order.forEach(function (id) { s.hands[id] = s.deck.splice(0, size); s.tableau[id] = []; s.picks[id] = null; });
  s.reveal = null;
  s.phase = 'drafting';
  s.banner = 'Round ' + s.round + ' — pick a plate!';
  return s;
}

function tapasResolvePicks(s) {
  // reveal all picks, move to tableaus
  var took = {};
  s.order.forEach(function (id) {
    var card = s.picks[id];
    s.hands[id].splice(s.hands[id].indexOf(card), 1);
    s.tableau[id].push(card);
    took[id] = card;
    if (card === 'churro') s.churros[id]++;
    s.picks[id] = null;
  });
  // THE REVEAL. Simultaneous drafting has no payoff unless everyone gets to see
  // what everyone else grabbed, so publish a per-player "just took" marker,
  // stamped with a sequence number: each device pops those chips exactly once.
  s.reveal = took;
  s.revealSeq += 1;
  // rotate hands (to the next player in seat order)
  var rotated = {};
  s.order.forEach(function (id, i) { rotated[s.order[(i + 1) % s.order.length]] = s.hands[id]; });
  s.hands = rotated;
  if (s.hands[s.order[0]].length === 0) tapasEndRound(s);
  else s.banner = '🍽️ ' + s.order.map(function (id) { return s.emojis[id] + TAPAS_TYPES[took[id]].ic; }).join('  ')
                + ' — plates passed!';
}

function tapasScoreTableau(cards) {
  var s = 0;
  var count = function (k) { return cards.filter(function (c) { return c === k; }).length; };
  s += Math.floor(count('croqueta') / 2) * 5;
  s += Math.floor(count('skewer') / 3) * 10;
  var gambasPts = [0,1,3,6,10,15,21,28];
  s += gambasPts[Math.min(count('gambas'), gambasPts.length-1)];
  // tortillas with aioli multipliers: each aioli boosts one later tortilla ×3
  var aiolis = 0;
  cards.forEach(function (c) {
    if (c === 'aioli') { aiolis++; return; }
    var v = c === 'tortilla1' ? 1 : c === 'tortilla2' ? 2 : c === 'tortilla3' ? 3 : 0;
    if (v) { s += aiolis > 0 ? v*3 : v; if (aiolis > 0) aiolis--; }
  });
  return s;
}

function tapasEndRound(s) {
  s.lastRound = {};
  s.order.forEach(function (id) {
    var pts = tapasScoreTableau(s.tableau[id]);
    s.lastRound[id] = pts; s.scores[id].push(pts); s.totals[id] += pts;
  });
  if (s.round >= TAPAS_ROUNDS) { tapasFinishGame(s); return; }
  s.phase = 'roundEnd';
  s.banner = 'Round ' + s.round + ' scored';
}

function tapasFinishGame(s) {
  // churro majority: +6 most, −6 least (ties share nothing, like the classic)
  var counts = s.order.map(function (id) { return s.churros[id]; });
  var most = Math.max.apply(null, counts), least = Math.min.apply(null, counts);
  if (most > 0 && most !== least) {
    var winners = s.order.filter(function (id) { return s.churros[id] === most; });
    var losers  = s.order.filter(function (id) { return s.churros[id] === least; });
    winners.forEach(function (id) { s.totals[id] += Math.floor(6 / winners.length); });
    losers.forEach(function (id) { s.totals[id] -= Math.floor(6 / losers.length); });
  }
  s.phase = 'gameOver';
}

function createGame(Table, root) {
  const MY = Table.me.id;
  const TYPES = TAPAS_TYPES;

  let view = null;
  let myHand = [];
  let sel = null;
  let picked = false;
  let lastHandSig = '';   // pop animation fires only when a NEW hand arrives
  let seenReveal = 0;     // draft step whose reveal we've already popped

  /// Game-feel shim, so a bundle still runs on a harness that predates
  /// Table.feel (and in a plain browser).
  const feel = (ev, o) => { if (Table.feel) Table.feel(ev, o); };
  const dealIn = (nodes, step) => { if (Table.feel && Table.feel.deal) Table.feel.deal(nodes, step); };

  /* The card you have your thumb on stays chosen until your HAND changes. Everyone
   * drafts at once, so somebody else's pick lands while you are deciding — and it used
   * to clear your choice, leaving "Take it" greyed out under your finger. */
  function takeHand(hand, isPicked) {
    if (hand.join(',') !== myHand.join(',')) sel = null;
    myHand = hand; picked = isPicked;
  }

  // ---------- rules: TAPAS_CORE, above — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, sends each phone its hand (privately)
  // and the table (publicly), and ends the game when the core says it's over. Your
  // hand always changes together with the public table (a pick flips your flag, a
  // pass changes every plate), and the private view is sent first — so it is stored
  // here and drawn by the public render that follows.
  FR.mountGame(TAPAS_CORE, Table, {
    onWaiting: () => { view = null; render(); },
    onPrivate: p => { if (p) takeHand(p.hand || [], !!p.picked); },
    onState: pub => { view = pub; render(); }
  });

  // ---------- rendering ----------
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const T = k => TYPES[k];

  function tableauHTML(id) {
    const counts = {};
    view.tableau[id].forEach(c => counts[c] = (counts[c]||0)+1);
    return Object.entries(counts).map(([k,n]) =>
      `<span class="mini" data-mini="${k}">${T(k).ic}${n>1?'×'+n:''}</span>`).join('') || '<span class="mini" style="opacity:.4">empty plate</span>';
  }

  function render() {
    if (!view) { root.innerHTML = '<span class="wait">Setting the table…</span>'; return; }
    const v = view;
    let freshHand = false;
    let h = `<div class="hdr"><span class="brand">TAPAS</span>
      <span class="sub">Round ${v.round}/3 · ${v.handCount} cards left</span></div>
      <div class="banner">${esc(v.banner||'')}</div>`;

    // Every plate and your whole hand on screen at once — no scrolling to see what
    // the next player is collecting. Four or more players get a line each.
    const ranked = v.order.slice().sort((a, b) =>
      ((v.totals[b] || 0) - (v.totals[a] || 0)) || (v.order.indexOf(a) - v.order.indexOf(b)));
    const dense = v.order.length >= 4;
    h += `<div class="plates${dense ? ' dense' : ''}">`;
    ranked.forEach(id => {
      h += `<div class="prow ${id===MY?'me':''}" data-pid="${id}">
        <div class="top"><span>${v.emojis[id]}</span><span class="who">${esc(v.names[id])}</span>
          ${v.phase==='drafting' ? (v.pickedFlags[id] ? `<span class="picked">${dense ? '✓' : '✓ picked'}</span>` : `<span class="picked" style="opacity:.35">${dense ? '…' : 'choosing…'}</span>`) : ''}
          <span class="pts">${v.totals[id]}</span></div>
        <div class="tstack">${tableauHTML(id)}</div></div>`;
    });
    h += `</div>`;

    if (v.phase === 'drafting') {
      const handSig = myHand.join(',');
      freshHand = handSig !== lastHandSig;
      lastHandSig = handSig;
      h += `<div class="sec">Your hand — pick one</div><div class="hand">`;
      myHand.forEach((k,i) => {
        h += `<div class="card ${sel===i?'sel':''}" data-i="${i}">
          <span class="ic">${T(k).ic}</span><span class="nm">${esc(T(k).nm)}</span><span class="sc">${esc(T(k).sc)}</span></div>`;
      });
      h += `</div><div class="ctrl">`;
      h += picked
        ? `<span class="wait">Waiting for the other plates…</span>`
        : `<button class="primary" data-act="pick" ${sel==null?'disabled':''}>Take it</button>`;
      h += `</div>`;
    } else if (v.phase === 'roundEnd') {
      let rows = ranked.map(id => `<div class="srow"><span>${v.emojis[id]} ${esc(v.names[id])}</span>
        <span>+${v.lastRound[id]} → <b>${v.totals[id]}</b></span></div>`).join('');
      const cta = Table.isHost ? `<button class="primary cta" data-act="next">Next round</button>`
                               : `<span class="wait">Waiting for the host…</span>`;
      h += `<div class="overlay"><div class="sheet"><h2>Round ${v.round} scored</h2>${rows}${cta}</div></div>`;
    }

    root.innerHTML = h;

    // ---- game feel, on the live nodes we just wrote ----
    // render() also runs on a plain card tap, so both blocks are guarded.

    // The reveal beat: pop the chip each player just added to their plate.
    // revealSeq only advances when picks actually resolved.
    if (v.reveal && v.revealSeq !== seenReveal) {
      seenReveal = v.revealSeq;
      Object.keys(v.reveal).forEach(id => {
        const row = [...root.querySelectorAll('.prow')].find(n => n.dataset.pid === id);
        const chip = row && row.querySelector('[data-mini="'+v.reveal[id]+'"]');
        if (id === MY) feel('gain', { el: chip, mine:true });  // your pick landing
        else feel('reveal', { el: chip });                     // theirs: silent pop
      });
    }
    // A freshly passed (or dealt) hand slides in staggered, with one whoosh for
    // the pass itself.
    if (freshHand && myHand.length) {
      dealIn(root.querySelectorAll('.hand .card'), 40);
      feel('pass');
    }

    root.querySelectorAll('[data-i]').forEach(el => el.onclick = () => {
      if (picked) return;
      sel = (sel === +el.dataset.i) ? null : +el.dataset.i; render();
    });
    root.querySelectorAll('button[data-act]').forEach(b => b.onclick = () => {
      if (b.dataset.act === 'pick' && sel != null) { picked = true; Table.send({ t:'pick', i:sel }); render(); }
      else if (b.dataset.act === 'next') Table.send({ t:'next' });
    });
  }

  render();
}
