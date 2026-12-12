function createGame(Table, root){
  const MY = Table.me.id;
  let view = null;
  const esc = s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const PLCOLORS = ['#e0564b','#e0a52e','#43b06b','#4a90e0','#9b6ee0'];

  /// Shared game-feel runtime. Optional-chained so this bundle still runs on a
  /// harness that predates Table.feel (and in a plain browser).
  const feel = (e,o)=>{ try{ if(Table.feel) Table.feel(e,o); }catch(_){} };

  // Feedback bookkeeping — cues fire on plunger/turn TRANSITIONS, not per render.
  // Updated at the end of render().
  let seenPlungers = null;   // plunger states at the previous render
  let seenTurn = null;       // whose turn it WAS — i.e. whoever just pressed

  // ---------- rules: DETONATOR_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the timers the core declares,
  // sends each phone its views and ends the game when the core says it's over.
  FR.mountGame(DETONATOR_CORE, Table, {
    onWaiting: ()=>{ view=null; render(); },
    onState: pub=>{ view=pub; render(); }
  });

  // ---------- render ----------
  function render(){
    if(!view){ root.innerHTML='<div class="big"><span class="wait">Wiring the bombs…</span></div>'; return; }
    const v = view;
    const meTurn = v.turn===MY && v.alive[MY] && v.phase==='playing';
    let h = `<div class="hdr"><span class="brand">THE DETONATOR</span><span class="sub">${v.order.filter(id=>v.alive[id]).length} left</span></div>`;
    h += `<div class="banner ${v.live>=0?'boom':''}">${esc(v.banner||'')}</div>`;
    h += `<div class="players">` + v.order.map(id=>
      `<span class="pl ${v.alive[id]?'':'out'} ${id===v.turn?'turn':''}">${v.emojis[id]}</span>`).join('') + `</div>`;
    h += `<div class="big"><div class="plungers">` + v.plungers.map((st,i)=>{
      const cls = st===2?'boom' : st===1?'safe' : (v.live===i?'live':'');
      const label = st===2?'💥' : st===1?'✓' : (v.live===i?'💣':'⏻');
      const dis = (meTurn && st===0) ? '' : 'disabled';
      return `<button class="plunger ${cls}" data-i="${i}" ${dis} style="--c:${PLCOLORS[i]}">${label}</button>`;
    }).join('') + `</div>`;
    h += meTurn ? `<div class="hint">Pick a plunger… one is live 😬</div>`
                : (v.phase==='playing' ? `<div class="wait">Waiting for ${esc(v.names[v.turn]||'')} to press…</div>` : '');
    h += `</div>`;
    root.innerHTML = h;

    // ---------- feedback (after innerHTML, on live nodes) ----------
    const btns    = root.querySelectorAll('.plungers .plunger');   // aligned with v.plungers
    const plChips = root.querySelectorAll('.players .pl');         // aligned with v.order
    const prev = seenPlungers, presser = seenTurn, mine = presser===MY;

    if(prev){
      let safeI = -1, boomI = -1;
      v.plungers.forEach((st,i)=>{                      // only 0 -> pressed counts
        if(prev[i]===0 && st===1) safeI = i; else if(prev[i]===0 && st===2) boomI = i;
      });
      if(safeI>=0) feel('gain', {el:btns[safeI], mine});
      if(boomI>=0) feel('eliminate', {el:'.plungers', mine});   // the .boom blast plays too
      // A fresh detonator: every plunger back to unpressed.
      if(prev.some(s=>s!==0) && v.plungers.every(s=>s===0)) feel('arrive', {el:'.plungers'});
    }
    if(v.phase==='playing' && v.turn && plChips.length){
      // Standing glow on the active player. Re-applied because render() rebuilds
      // the chips; the selection haptic only when the turn newly becomes YOURS.
      const el = plChips[v.order.indexOf(v.turn)];
      if(el) feel('turn', {el, quiet: !(v.turn!==seenTurn && v.turn===MY)});
    }
    seenPlungers = v.plungers.slice(); seenTurn = v.turn;   // AFTER the DOM is built

    root.querySelectorAll('[data-i]').forEach(b=>{ if(!b.disabled) b.onclick=()=>Table.send({t:'press',i:+b.dataset.i}); });
  }
  render();
}

/* ====================================================================== *
 * THE DETONATOR — the rules, as a pure core.
 *
 * Plain data in, plain data out: no Table, no DOM, no clock. The seeded random
 * stream lives IN the state (`rng`), so a state is everything there is — that is
 * what lets harness/explore.mjs visit every state a table can reach.
 *
 * The live plunger (`live`) is in the state but never in the public view until it
 * has been pressed: the whole game is that nobody knows which one it is.
 *
 * After a blast the table holds (`pending`, frozen) while the explosion is on
 * screen: 'rearm' hands a fresh detonator to the next player in 2s; 'finish' ends
 * the game in 1.5s once one player is left. The public phase stays 'playing'
 * through the hold, exactly as the phones have always seen it.
 * ====================================================================== */
var DETONATOR_CORE = FR.defineGame({
  id: 'detonator',

  init: function (players, seed) {
    var names = {}, emojis = {};
    players.forEach(function (p) { names[p.id] = p.name; emojis[p.id] = p.emoji; });
    var ids = players.map(function (p) { return p.id; });
    var s = {
      phase: 'playing', pending: null, order: ids, names: names, emojis: emojis,
      seats: FR.pure.seats.startRound(FR.pure.seats.init(ids)),
      plungers: [0, 0, 0, 0, 0], live: 0, reveal: false, banner: '', rng: seed >>> 0
    };
    return newBank(s, true);
  },

  phase: function (s) { return s.phase; },
  seats: function (s) { return s.seats; },
  // The blast is on screen: nobody presses anything until the next bank arms.
  frozen: function (s) { return s.pending !== null; },

  intents: {
    // turn:true IS the out-of-turn guard. `options` enumerates the plungers still
    // unpressed, and `when` refuses anything else, so no button is ever dead.
    press: {
      turn: true, phase: 'playing',
      when: function (ctx) { var i = ctx.msg.i; return i >= 0 && i < 5 && ctx.state.plungers[i] === 0; },
      options: function (ctx) {
        return ctx.state.plungers.map(function (v, i) { return v === 0 ? { i: i } : null; }).filter(Boolean);
      },
      step: function (ctx) {
        var s = ctx.state, i = ctx.msg.i;
        if (i === s.live) {
          s.plungers[i] = 2; s.reveal = true;
          s.seats = FR.pure.seats.eliminate(s.seats, ctx.from);
          s.banner = '💥 ' + s.names[ctx.from] + ' hit the detonator!';
          s.pending = FR.pure.seats.settled(s.seats) ? 'finish' : 'rearm';
        } else {
          s.plungers[i] = 1;
          s.seats = FR.pure.seats.next(s.seats);
          s.banner = s.names[FR.pure.seats.current(s.seats)] + "'s turn — press a plunger";
        }
        return s;
      }
    }
  },

  timers: function (s) {
    if (s.pending === 'rearm') return { rearm: 2000 };
    if (s.pending === 'finish') return { finish: 1500 };
    return {};
  },

  onTimer: function (ctx) {
    var s = ctx.state;
    if (ctx.name === 'rearm') {
      s.pending = null;
      s.seats = FR.pure.seats.next(s.seats);
      return newBank(s, false);
    }
    if (ctx.name === 'finish') { s.pending = null; s.phase = 'over'; }
    return s;
  },

  publicView: function (s) {
    var alive = {};
    s.order.forEach(function (id) { alive[id] = FR.pure.seats.status(s.seats, id) !== 'out'; });
    return { phase: s.phase, banner: s.banner, turn: FR.pure.seats.current(s.seats),
             plungers: s.plungers.slice(), live: s.reveal ? s.live : -1,
             names: s.names, emojis: s.emojis, order: s.order, alive: alive };
  },

  terminal: function (s) {
    if (s.phase !== 'over') return null;
    var all = s.seats.order.length;
    var r = FR.standings.byElimination(s.seats, {
      detail: function (id, place) { return place === 1 ? 'nerves of steel' : ('out #' + (all - place + 1)); }
    });
    return { winnerId: r.winnerId, standings: r.standings.map(function (row, i) {
      return Object.assign({}, row, { score: i === 0 ? 'survived' : '💥' });
    }) };
  }
});

/** Arm a fresh bank of five plungers, one of them live, for whoever's turn it is. */
function newBank(s, first) {
  var rng = FR.rng(s.rng);
  s.plungers = [0, 0, 0, 0, 0];               // 0 unpressed · 1 safe · 2 boom
  s.live = rng.int(5);
  s.rng = rng.state();
  s.reveal = false;
  s.banner = (first ? '' : '💣 New detonator armed — ') + s.names[FR.pure.seats.current(s.seats)] + ', press a plunger';
  return s;
}
