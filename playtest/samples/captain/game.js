function createGame(Table, root){
  const MY = Table.me.id;
  let view = null, priv = null, myTap = null, tick = null, clock = null;
  const COLORS = CAPTAIN_COLORS;
  const esc = s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const colIc = captainIcon;

  /// Shared game-feel runtime. Optional-chained so this bundle still runs on a
  /// harness that predates Table.feel (and in a plain browser).
  const feel = (e,o)=>{ try{ if(Table.feel) Table.feel(e,o); }catch(_){} };

  // Feedback bookkeeping. render() runs on every state AND on my own tap, so
  // every cue below is gated on a TRANSITION and these are updated after render.
  let seenAlive = {};        // id -> alive at the previous render
  let seenPromptRound = 0;   // round whose order we already announced
  let seenRevealRound = 0;   // round whose result we already resolved
  let beeps = [];            // countdown thresholds (ms left) still unfired this round

  // ---------- rules: CAPTAIN_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the timers the core declares,
  // streams the host's clock while an order is up, sends each phone its views and
  // ends the game when the core says it's over.
  FR.mountGame(CAPTAIN_CORE, Table, {
    onWaiting: ()=>{ view=null; render(); },
    onState: (s, p, ctx)=>{
      const prev = view; view = s; clock = ctx.clock; priv = p;
      // A clock tick moves nothing but `now`. The bar reads the clock by itself, and a
      // redraw would swap the colour buttons out from under a thumb mid-order.
      if(prev && ctx.isTickOnly) return;
      if(s.phase==='prompt' && (!prev || prev.phase!=='prompt' || prev.round!==s.round)){
        myTap = lockedTap(); startLocalTimer();
      }
      render();
    },
    // The host echoes each tap to the sailor who made it (privateView). A phone
    // rebuilt from the history has lost its own memory of the tap; this is how it
    // comes back locked in on the same colour, not offering the four again for
    // presses the host would refuse.
    onPrivate: (p)=>{
      priv = p;
      const t = lockedTap();
      if(t && t!==myTap){ myTap = t; if(view) render(); }
    }
  });
  function lockedTap(){
    return (priv && view && view.phase==='prompt' && priv.round===view.round) ? priv.color : null;
  }

  function startLocalTimer(){
    clearInterval(tick);
    if(!view.prompt) return;
    beeps = [1000, 640, 300];              // one beep each, re-armed per round
    tick = setInterval(()=>{
      const bar = root.querySelector('.tbar i');
      if(!bar || !view || view.phase!=='prompt'){ clearInterval(tick); return; }
      const remain = clock.left(view.prompt.promptEnds)*1000;
      const left = remain/view.prompt.win;
      bar.style.width = (left*100) + '%';
      // Final second: three beeps, the last one heavy. Shifting the threshold off
      // the list is what guarantees each beep fires exactly once per round.
      while(view.alive[MY] && beeps.length && remain <= beeps[0]){
        beeps.shift();
        feel('countdown', {mine: beeps.length===0});
      }
      // …and the bar itself starts blinking. Re-applied because render() rebuilds
      // the node; `urgent` is silent, so this is a class add, never a repeated cue.
      if(left<=0.25 && !bar.classList.contains('fr-blink')) feel('urgent', {el:bar});
      if(left<=0) clearInterval(tick);
    }, 60);
  }

  // ---------- render ----------
  function render(){
    if(!view){ root.innerHTML='<div class="big"><span class="wait">Assembling the crew…</span></div>'; return; }
    const v = view;
    let h = `<div class="hdr"><span class="brand">CAPTAIN SAYS</span><span class="sub">${v.order.filter(id=>v.alive[id]).length} left</span></div>`;
    h += `<div class="crew">` + v.order.map(id=>
      `<span class="cm ${v.alive[id]?'':'out'}">${v.emojis[id]}${(v.taps&&v.taps[id]!=null)?' •':''}</span>`).join('') + `</div>`;
    h += `<div class="banner ${v.prompt&&v.prompt.real?'says':'trap'}">${esc(v.banner||'')}</div>`;

    if(v.phase==='ready'){
      h += `<div class="big"><div class="ic">🫡</div>
        <div class="hint">Only obey when the <b>Captain says</b>! Tap the right color in time. Tap on a plain order (no "Captain says") and you're <b>out</b>. Last sailor standing wins.</div>`;
      h += Table.isHost ? `<button class="primary" id="go">Set sail ⚓️</button>`
                        : `<div class="wait">Waiting for the host…</div>`;
      h += `</div>`;
    } else if(v.phase==='prompt'){
      const meAlive = v.alive[MY];
      h += `<div class="tbar"><i></i></div>`;
      h += `<div class="colors">` + COLORS.map(c=>
        `<button class="col ${myTap===c.k?'picked':''}" data-c="${c.k}" ${meAlive?'':'disabled'} style="--c:${c.c}">${c.ic}</button>`).join('') + `</div>`;
      h += meAlive
        ? (myTap ? `<div class="wait">Locked in ${colIc(myTap)}</div>`
                 : `<div class="hint">${v.prompt.real ? 'obey! tap '+colIc(v.prompt.color) : '⚠️ trap — tap nothing'}</div>`)
        : `<div class="wait">💥 you're out — watch the rest</div>`;
    } else if(v.phase==='reveal' || v.phase==='over'){   // 'over': the final reveal stays up
      const ok = (v.banner||'').indexOf('💥') < 0;
      // Show what everybody actually tapped — a reaction round is unreadable
      // without it. "Was in this round" = alive now, or alive at the last render.
      const played = v.taps ? v.order.filter(id=>v.alive[id] || seenAlive[id]) : [];
      const taps = played.map(id=>`${v.emojis[id]}${v.taps[id]!=null?colIc(v.taps[id]):'—'}`).join('  ');
      h += `<div class="big"><div class="ic">${ok?'✅':'💥'}</div>
        ${taps?`<div class="hint" style="font-size:20px;letter-spacing:.05em">${taps}</div>`:''}
        <div class="hint">${esc(v.banner)}</div></div>`;
    }
    root.innerHTML = h;

    // ---------- feedback (after innerHTML, on live nodes) ----------
    const chips = root.querySelectorAll('.crew .cm');      // index-aligned with v.order
    const chipOf = id => chips[v.order.indexOf(id)] || null;

    if(v.phase==='prompt' && seenPromptRound!==v.round){
      seenPromptRound = v.round;                           // once per round
      feel('arrive', {el:'.banner'});                      // a new order just landed
    }
    if(v.phase==='reveal' && seenRevealRound!==v.round){
      seenRevealRound = v.round;                           // once per round
      feel('reveal', {el:'.big .ic'});
      const outs = v.order.filter(id => !v.alive[id] && seenAlive[id]===true);
      const iAmOut = outs.indexOf(MY) >= 0;
      // Shake EVERY chip that just went out, but make a noise only once — yours
      // if you're in it, otherwise the first — so a 6-player table isn't a mess.
      outs.forEach((id,i)=>{
        const lead = iAmOut ? id===MY : i===0;
        feel('eliminate', {el:chipOf(id), mine:iAmOut && id===MY, silent:!lead, quiet:!lead});
      });
      if(v.alive[MY] && seenAlive[MY]===true){             // you survived the round
        feel('gain', {el:chipOf(MY), mine:true, silent:outs.length>0, quiet:outs.length>0});
      }
    }
    // bookkeeping AFTER the DOM is built and the reveal list has been read
    v.order.forEach(id=>{ seenAlive[id] = !!v.alive[id]; });

    const g = root.querySelector('#go'); if(g) g.onclick=()=>Table.send({t:'go'});
    root.querySelectorAll('[data-c]').forEach(b=>{ if(!b.disabled) b.onclick=()=>{
      if(myTap) return;
      myTap = b.dataset.c; Table.send({t:'tap',color:b.dataset.c});
      feel('tick', {mine:true});                           // guarded by the myTap latch
      render();
    };});
  }
  render();
}

/* ====================================================================== *
 * CAPTAIN SAYS — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock of its own. Randomness is a seeded stream carried IN the state (`rng`),
 * so a state is everything — the same state and event always give the same next
 * state. That is what lets harness/explore.mjs visit every state a table can reach.
 *
 * Time is declared, not scheduled: `timers(state)` says which timers should be
 * running; the shell arms, re-arms (when a key changes) and cancels them to match.
 * The order's countdown is anchored to the host's clock (`useClock`, `now` in the
 * public view, the deadline stored as `meta.now + win`), so a phone rebuilt
 * mid-order shows the same shrinking bar as everyone else — counting from when the
 * message arrived restarted it at the full limit. And while an order is up the
 * host re-broadcasts every 250ms (`clockStreamMs`): a phone extrapolates from the
 * last state it was handed, and one rebuilt from the history was last handed the
 * order's FIRST state — its bar showed the whole window with a fraction of it left.
 * ====================================================================== */
var CAPTAIN_COLORS = [
  {k:'red',    ic:'🔴', c:'#e0564b'},
  {k:'blue',   ic:'🔵', c:'#4a90e0'},
  {k:'green',  ic:'🟢', c:'#43b06b'},
  {k:'yellow', ic:'🟡', c:'#e0a52e'}
];
function captainIcon(k) {
  for (var i = 0; i < CAPTAIN_COLORS.length; i++) if (CAPTAIN_COLORS[i].k === k) return CAPTAIN_COLORS[i].ic;
  return '';
}
/** Every round comes faster than the last, down to a floor a thumb can still make. */
function captainWindow(round) { return Math.max(1300, 3200 - round * 160); }

var CAPTAIN_CORE = FR.defineGame({
  id: 'captain',
  useClock: true,

  init: function (players, seed) {
    var names = {}, emojis = {};
    players.forEach(function (p) { names[p.id] = p.name; emojis[p.id] = p.emoji; });
    var ids = players.map(function (p) { return p.id; });
    return {
      phase: 'ready', order: ids, names: names, emojis: emojis,
      seats: FR.pure.seats.startRound(FR.pure.seats.init(ids)),
      round: 0, banner: 'Get ready!',
      prompt: null, promptEnds: 0,
      crew: [],          // who was still in when this round's order went up
      taps: {},          // id -> first colour tapped this round, in seat order
      rng: seed >>> 0
    };
  },

  phase: function (s) { return s.phase; },
  seats: function (s) { return s.seats; },

  intents: {
    go: { host: true, phase: 'ready', step: function (ctx) { return nextRound(ctx.state, ctx.now); } },
    // A round is a simultaneous reaction test, so there is no turn — `when` says who
    // is still in and hasn't already tapped, and `options` lists the colours. NOT
    // tapping is also a move here (when the Captain didn't say), and that one is
    // expressed by the round timer rather than an intent.
    tap: {
      phase: 'prompt',
      when: function (ctx) {
        var s = ctx.state;
        return FR.pure.seats.isActive(s.seats, ctx.from) && s.taps[ctx.from] == null   // first tap only
          && CAPTAIN_COLORS.some(function (c) { return c.k === ctx.msg.color; });      // never trust the wire
      },
      options: function () { return CAPTAIN_COLORS.map(function (c) { return { color: c.k }; }); },
      step: function (ctx) {
        var s = ctx.state, taps = {};
        s.taps[ctx.from] = ctx.msg.color;
        // Seat order, so the same taps are the same state whoever pressed first.
        s.order.forEach(function (id) { if (s.taps[id] != null) taps[id] = s.taps[id]; });
        s.taps = taps;
      }
    }
  },

  timers: function (s) {
    if (s.phase === 'prompt') return { round: { key: s.round, delayMs: s.prompt.win } };
    if (s.phase === 'reveal') return FR.pure.seats.settled(s.seats) ? { finish: 1400 } : { next: 1600 };
    return {};
  },
  // Re-broadcast the host's clock while an order is up (see the header).
  clockStreamMs: function (s) { return s.phase === 'prompt' ? 250 : 0; },

  onTimer: function (ctx) {
    var s = ctx.state;
    if (ctx.name === 'round') return resolveRound(s);
    if (ctx.name === 'next') return nextRound(s, ctx.now);
    if (ctx.name === 'finish') { s.phase = 'over'; return s; }
    return s;
  },

  publicView: function (s, meta) {
    var alive = {};
    s.order.forEach(function (id) { alive[id] = FR.pure.seats.status(s.seats, id) !== 'out'; });
    var shown = s.phase === 'reveal' || s.phase === 'over';
    return {
      phase: s.phase, banner: s.banner, round: s.round, now: meta.now,
      prompt: s.prompt ? { color: s.prompt.color, real: s.prompt.real, win: s.prompt.win, promptEnds: s.promptEnds } : null,
      alive: alive, names: s.names, emojis: s.emojis, order: s.order,
      taps: shown ? Object.assign({}, s.taps) : null
    };
  },

  // Tell the sailor (only them) what the host has them down for this order.
  privateView: function (s, playerId) {
    if (s.phase !== 'prompt' || s.taps[playerId] == null) return null;
    return { round: s.round, color: s.taps[playerId] };
  },

  terminal: function (s) {
    if (s.phase !== 'over') return null;
    var all = s.seats.order.length;
    var r = FR.standings.byElimination(s.seats, {
      detail: function (id, place) { return place === 1 ? 'last sailor standing' : ('out #' + (all - place + 1)); }
    });
    return { winnerId: r.winnerId, standings: r.standings.map(function (row, i) {
      return Object.assign({}, row, { score: i === 0 ? 'winner' : 'out' });
    }) };
  }
});

/** Put the next order up: a colour, and whether the Captain really said it. */
function nextRound(s, now) {
  var rng = FR.rng(s.rng);
  s.round += 1;
  var col = rng.pick(CAPTAIN_COLORS).k, real = rng() < 0.68;
  s.rng = rng.state();
  var win = captainWindow(s.round);
  s.prompt = { color: col, real: real, win: win };
  s.promptEnds = now + win;
  s.crew = FR.pure.seats.remaining(s.seats);
  s.taps = {};
  s.phase = 'prompt';
  s.banner = real ? ('CAPTAIN SAYS tap ' + captainIcon(col)) : ('tap ' + captainIcon(col));
  return s;
}

/** Time's up: everyone who disobeyed is out — unless that would be everyone. */
function resolveRound(s) {
  var p = s.prompt, outs = [];
  s.crew.forEach(function (id) {
    var t = s.taps[id];
    var ok = p.real ? (t === p.color) : (t == null);
    if (!ok) outs.push(id);
  });
  if (outs.length && outs.length < s.crew.length) {
    outs.forEach(function (id) { s.seats = FR.pure.seats.eliminate(s.seats, id); });
    s.banner = '💥 Out: ' + outs.map(function (id) { return s.emojis[id]; }).join(' ');
  } else if (outs.length) {
    s.banner = '😅 Everyone survived that one!';   // would-eliminate-all → void
  } else {
    s.banner = '✅ Nobody caught out!';
  }
  s.phase = 'reveal';
  return s;
}
