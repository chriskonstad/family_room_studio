function createGame(Table, root){
  const MY = Table.me.id;
  let view = null;
  const esc = s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));

  /// Shared game-feel runtime. Optional-chained so this bundle still runs on a
  /// harness that predates Table.feel (and in a plain browser).
  const feel = (e,o)=>{ try{ if(Table.feel) Table.feel(e,o); }catch(_){} };

  // This game re-broadcasts 4x/SECOND to drive the heat bar, so render() runs
  // ~4x/second. Every cue below is therefore gated on a transition, and these
  // are updated at the very end of render().
  let seenPhase = null;      // phase at the previous render
  let heatIdx = 0;           // next unfired fuse mark; only ever moves forward
  const HEAT_MARKS = [0.5, 0.72, 0.88, 0.96];

  // ---------- rules: PASSBOMB_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the timers the core declares,
  // sends each phone its views and ends the game when the core says it's over.
  FR.mountGame(PASSBOMB_CORE, Table, {
    onWaiting: ()=>{ view=null; render(); },
    onState: pub=>{ view=pub; render(); },
    // WHEN a pass or an explosion happens is the core's to say (it sends effects with
    // the state); HOW it feels on this phone — which element jumps — is ours.
    onEffect: e=>{
      if(e.feel==='arrive') feel('arrive', {el:'.bomb', mine:true});        // it lands in YOUR hands
      else if(e.feel==='pass' && view.holder!==MY) feel('pass');             // whoosh, it went past you
      else if(e.feel==='eliminate') feel('eliminate', {el:'.big', mine:e.who===MY});
    }
  });

  // ---------- render ----------
  function render(){
    if(!view){ root.innerHTML='<div class="big"><span class="wait">Arming…</span></div>'; return; }
    const v = view;
    const alive = v.order.filter(id=>v.alive[id]);
    let h = `<div class="hdr"><span class="brand">PASS THE BOMB</span><span class="sub">${alive.length} left</span></div>`;
    h += `<div class="heat ${v.heat>0.6?'hot':''}"><i style="width:${Math.round((v.heat||0)*100)}%"></i></div>`;
    h += `<div class="banner">${esc(v.banner||'')}</div>`;

    if(v.phase==='ready'){
      h += `<div class="big"><div class="bomb">💣</div>
        <div class="hint">Whoever's holding the bomb when it blows is <b>out</b>. Tap a friend to throw it — don't get caught!</div>`;
      h += Table.isHost ? `<button class="primary" id="light">Light the fuse 🔥</button>`
                        : `<div class="wait">Waiting for the host…</div>`;
      h += `</div>`;
    } else if(v.phase==='live'){
      const meHold = v.holder===MY, meAlive = v.alive[MY];
      if(meHold){
        const dur = Math.max(120, 320 - v.heat*260);
        h += `<div class="big"><div class="bomb hold" style="animation-duration:${dur}ms">💣</div>
          <div class="hint"><b>You've got it!</b> Throw it — fast!</div>
          <div class="throws">` + alive.filter(id=>id!==MY).map(id=>
            `<button class="throw" data-to="${id}">${v.emojis[id]} ${esc(v.names[id])}</button>`).join('') + `</div></div>`;
      } else {
        h += `<div class="big"><div class="bomb">${v.emojis[v.holder]||'💣'}</div>
          <div class="hint"><b>${esc(v.names[v.holder]||'')}</b> is holding the bomb…<br>${meAlive?'stay cool 😎':'💥 you\'re out — watch the chaos'}</div></div>`;
      }
    } else if(v.phase==='boom'){
      h += `<div class="big"><div class="bomb boom">💥</div><div class="hint">${esc(v.banner)}</div></div>`;
    }
    root.innerHTML = h;

    // ---------- feedback drawn from the heat on screen (passes and booms are effects) ----------
    if(v.phase==='live' && seenPhase!=='live') heatIdx = 0;   // fresh fuse, re-arm the marks

    // Fuse ticks, for the HOLDER only — five other phones stay quiet. The pointer
    // never rewinds, so each mark fires once, and at most one tick per render.
    if(v.phase==='live' && v.holder===MY){
      let crossed = false;
      while(heatIdx<HEAT_MARKS.length && (v.heat||0)>=HEAT_MARKS[heatIdx]){ heatIdx++; crossed = true; }
      if(crossed) feel('tick', {mine:true});
    }
    // Silent standing state; re-applied because render() rebuilds the bar 4x/sec.
    if(v.phase==='live' && (v.heat||0)>0.6) feel('urgent', {el:'.heat i'});

    seenPhase = v.phase;                            // bookkeeping AFTER the DOM is built

    const lb = root.querySelector('#light'); if(lb) lb.onclick=()=>Table.send({t:'light'});
    root.querySelectorAll('[data-to]').forEach(b=>b.onclick=()=>Table.send({t:'pass',to:b.dataset.to}));
  }
  render();
}

/* ====================================================================== *
 * PASS THE BOMB — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock. Randomness is a seeded stream carried IN the state (`rng`), so a state
 * is everything — the same state and event always give the same next state. That
 * is what lets harness/explore.mjs visit every state a table can reach.
 *
 * Time is declared, not scheduled: `timers(state)` says which timers should be
 * running; the shell arms, re-arms (when a key changes) and cancels them to match.
 * ====================================================================== */
var PASSBOMB_CORE = FR.defineGame({
  id: 'passbomb',

  init: function (players, seed) {
    var names = {}, emojis = {};
    players.forEach(function (p) { names[p.id] = p.name; emojis[p.id] = p.emoji; });
    var ids = players.map(function (p) { return p.id; });
    return {
      phase: 'ready', order: ids, names: names, emojis: emojis,
      seats: FR.pure.seats.startRound(FR.pure.seats.init(ids)),
      holder: null, heat: 0, elapsed: 0, fuse: 0, est: 0, bomb: 0,
      banner: 'Light the fuse!', rng: seed >>> 0
    };
  },

  phase: function (s) { return s.phase; },
  seats: function (s) { return s.seats; },

  intents: {
    light: { host: true, phase: 'ready', step: function (ctx) { return lit(lightBomb(ctx.state)); } },
    // Only whoever holds the bomb can throw it, and only to someone still in.
    pass: {
      phase: 'live',
      when: function (ctx) {
        return ctx.from === ctx.state.holder && ctx.msg.to !== ctx.from && FR.pure.seats.isActive(ctx.state.seats, ctx.msg.to);
      },
      options: function (ctx) {
        return FR.pure.seats.remaining(ctx.state.seats)
          .filter(function (id) { return id !== ctx.from; })
          .map(function (to) { return { to: to }; });
      },
      step: function (ctx) {
        var s = ctx.state;
        s.holder = ctx.msg.to;
        s.banner = s.names[ctx.from] + ' threw it to ' + s.names[ctx.msg.to] + '!';
        return lit(s);
      }
    }
  },

  // Heat advances with the tick, never with Date.now(): a paused table freezes timers,
  // so wall-clock deltas would leap ahead of the fuse the moment somebody's phone drops.
  timers: function (s) {
    if (s.phase === 'live') return { heat: { key: s.elapsed, delayMs: 250 }, boom: { key: s.bomb, delayMs: s.fuse } };
    if (s.phase === 'boom') return FR.pure.seats.settled(s.seats) ? { finish: 1500 } : { relight: 1900 };
    return {};
  },

  onTimer: function (ctx) {
    var s = ctx.state;
    if (ctx.name === 'heat') { s.elapsed += 250; s.heat = Math.min(1, s.elapsed / s.est); return s; }
    if (ctx.name === 'boom') {
      var dead = s.holder;
      s.seats = FR.pure.seats.eliminate(s.seats, dead);
      s.heat = 1; s.phase = 'boom';
      s.banner = '💥 ' + s.names[dead] + ' got blown up!';
      return { state: s, effects: [{ to: 'all', feel: 'eliminate', who: dead }] };
    }
    if (ctx.name === 'relight') return lit(lightBomb(s));
    if (ctx.name === 'finish') { s.phase = 'over'; return s; }
    return s;
  },

  publicView: function (s) {
    var alive = {};
    s.order.forEach(function (id) { alive[id] = FR.pure.seats.status(s.seats, id) !== 'out'; });
    return { phase: s.phase, banner: s.banner, holder: s.holder, heat: s.heat,
             names: s.names, emojis: s.emojis, order: s.order, alive: alive };
  },

  terminal: function (s) {
    if (s.phase !== 'over') return null;
    var all = s.seats.order.length;
    var r = FR.standings.byElimination(s.seats, {
      detail: function (id, place) { return place === 1 ? 'last one standing' : ('out #' + (all - place + 1)); }
    });
    return { winnerId: r.winnerId, standings: r.standings.map(function (row, i) {
      return Object.assign({}, row, { score: i === 0 ? 'survived' : '💥' });
    }) };
  }
});

/** The bomb changed hands: everyone hears it go by, and the new holder feels it land. */
function lit(s) {
  return { state: s, effects: [{ to: 'all', feel: 'pass' }, { to: s.holder, feel: 'arrive' }] };
}

/** Hand a fresh bomb with a hidden fuse to someone still in. */
function lightBomb(s) {
  var rng = FR.rng(s.rng);
  s.holder = rng.pick(FR.pure.seats.remaining(s.seats));
  s.fuse = rng.range(9000, 19000);
  s.rng = rng.state();
  s.phase = 'live';
  s.est = s.fuse * 1.18;
  s.heat = 0;
  s.elapsed = 0;
  s.bomb += 1;
  s.banner = '🔥 HOT POTATO — pass it!';
  return s;
}
