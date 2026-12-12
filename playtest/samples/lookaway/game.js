function createGame(Table, root){
  const MY = Table.me.id;
  let view = null, priv = null, clock = null, tick = null;
  // The arrow I tapped, before the host's echo (privateView) comes back. A phone
  // rebuilt from the history has lost this; the echo is what brings it back.
  let localPick = null, localRound = 0;
  const DIRS = [
    {k:'up',    ic:'⬆️'}, {k:'left', ic:'⬅️'}, {k:'ctr', ic:'⏺️'},
    {k:'right', ic:'➡️'}, {k:'down', ic:'⬇️'}
  ];
  const esc = s=>String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const dic = k=>{ const d=DIRS.find(x=>x.k===k); return d?d.ic:''; };

  /// Shared game-feel runtime. Optional-chained so this bundle still runs on a
  /// harness that predates Table.feel (and in a plain browser).
  const feel = (e,o)=>{ try{ if(Table.feel) Table.feel(e,o); }catch(_){} };
  const dealIn = (n,s)=>{ try{ if(Table.feel && Table.feel.deal) Table.feel.deal(n,s); }catch(_){} };

  // Feedback bookkeeping — render() also runs on my own pick, so every cue is
  // gated on a transition. Updated at the END of render().
  let seenRevealRound = 0;   // round whose reveal we already scored
  let seenLooker = null;     // looker at the previous render

  /** What the host has me down for this round, or what I just tapped. */
  function myPick(){
    const v = view;
    if(!v || v.phase!=='pick') return null;
    return (priv && priv.round===v.round && priv.dir) || (localRound===v.round ? localPick : null);
  }

  // ---------- rules: LOOKAWAY_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the timers the core declares,
  // streams the clock while the pick window is open, sends each phone its views and
  // ends the game when the core says it's over.
  FR.mountGame(LOOKAWAY_CORE, Table, {
    onWaiting: ()=>{ view=null; render(); },
    onState: (pub, p, ctx)=>{
      const prev = view; view = pub; priv = p; clock = ctx.clock;
      // A clock tick moves nothing but `now`. The bar reads the clock by itself, and a
      // redraw would swap the arrows out from under a thumb mid-pick.
      if(ctx.isTickOnly) return;
      if(pub.phase==='pick' && (!prev || prev.phase!=='pick' || prev.round!==pub.round)) startLocalTimer();
      render();
    }
  });

  function startLocalTimer(){
    clearInterval(tick);
    tick = setInterval(()=>{
      const bar = root.querySelector('.tbar i');
      if(!bar || !view || view.phase!=='pick'){ clearInterval(tick); return; }
      const left = Math.min(1, clock.left(view.pickEnds) / (view.win/1000));
      bar.style.width = (left*100) + '%';
      if(left<=0) clearInterval(tick);
    }, 60);
  }

  // ---------- render ----------
  function render(){
    if(!view){ root.innerHTML='<div class="big"><span class="wait">Peeking…</span></div>'; return; }
    const v = view;
    const meLooker = v.looker===MY, meAlive = v.lives[MY]>0;
    const mine = myPick();
    let revealIds = [];     // dodgers shown in .rgrid, in render order
    let h =`<div class="hdr"><span class="brand">LOOK AWAY</span><span class="sub">round ${v.round}</span></div>`;
    h += `<div class="lives">` + v.order.map(id=>
      `<span class="lf ${v.lives[id]>0?'':'out'} ${id===v.looker?'looker':''}">${v.emojis[id]} ${'❤️'.repeat(v.lives[id])||'💀'}</span>`).join('') + `</div>`;
    h += `<div class="banner">${esc(v.banner||'')}</div>`;

    if(v.phase==='ready'){
      h += `<div class="big"><div class="ic">👀</div>
        <div class="hint">Each round one player <b>looks</b> a direction. Everyone else, secretly <b>look away</b> — pick the same direction as the looker and you lose a ❤️. Most hearts left wins!</div>`;
      h += Table.isHost ? `<button class="primary" id="go">Start staring 👁️</button>`
                        : `<div class="wait">Waiting for the host…</div>`;
      h += `</div>`;
    } else if(v.phase==='pick'){
      h += `<div class="tbar"><i></i></div>`;
      h += `<div class="dirs">` + DIRS.map(d=>
        `<button class="dir ${mine===d.k?'picked':''}" data-d="${d.k}" ${meAlive?'':'disabled'}>${d.ic}</button>`).join('') + `</div>`;
      h += meAlive
        ? (mine ? `<div class="wait">Locked ${dic(mine)}</div>`
                : meLooker ? `<div class="hint"><b>You're looking 👁️</b> — pick where to look and try to catch someone!</div>`
                           : `<div class="hint">Look <b>away</b> from ${esc(v.names[v.looker])}!</div>`)
        : `<div class="wait">💀 out of hearts — spectating</div>`;
    } else if((v.phase==='reveal' || v.phase==='over') && v.picks){
      // The game's final state stays on the last reveal until the shell shows results.
      const ld = v.picks[v.looker];
      revealIds = v.order.filter(id=>id!==v.looker && v.picks[id]!=null);
      h += `<div class="reveal"><div class="rlooker">${v.emojis[v.looker]} looked ${dic(ld)}</div><div class="rgrid">` +
        revealIds.map(id=>{
          const caught = v.picks[id]===ld;
          return `<div class="rp ${caught?'caught':''}">${v.emojis[id]} ${dic(v.picks[id])}${caught?' 😵':''}</div>`;
        }).join('') + `</div><div class="hint">${esc(v.banner)}</div></div>`;
    }
    root.innerHTML = h;

    // ---------- feedback (after innerHTML, on live nodes) ----------
    const lifeChips = root.querySelectorAll('.lives .lf');   // index-aligned with v.order
    const lifeOf = id => lifeChips[v.order.indexOf(id)] || null;

    if(v.phase==='pick' && v.looker){
      // Standing glow on the looker. The chip is a fresh node every render so the
      // class must be re-applied; the haptic is gated to the moment it becomes YOURS.
      feel('turn', {el:lifeOf(v.looker), quiet: !(v.looker!==seenLooker && v.looker===MY)});
    }
    if((v.phase==='reveal' || v.phase==='over') && v.picks && seenRevealRound!==v.round){
      seenRevealRound = v.round;                             // once per round
      const ld = v.picks[v.looker];
      const rps = root.querySelectorAll('.rgrid .rp');       // index-aligned with revealIds
      feel('reveal', {el:'.rlooker'});
      // Dodgers deal in one after another; the caught get flashed instead, so no
      // node ends up with two competing fr-* animations.
      dealIn(Array.prototype.filter.call(rps, (_el,i)=>v.picks[revealIds[i]]!==ld), 55);
      const caught = revealIds.filter(id=>v.picks[id]===ld);
      const iCaught = caught.indexOf(MY) >= 0;
      caught.forEach((id,n)=>{
        const lead = iCaught ? id===MY : n===0;              // one noise per reveal
        feel('hit', {el:rps[revealIds.indexOf(id)], mine:id===MY, silent:!lead, quiet:!lead});
      });
      if(v.lives[MY]>0 && !iCaught && !meLooker){            // you dodged
        feel('gain', {el:lifeOf(MY), mine:true, silent:caught.length>0, quiet:caught.length>0});
      } else if(meLooker && caught.length){                  // your stare landed
        feel('gain', {el:lifeOf(MY), mine:true, silent:true, quiet:true});
      }
    }
    seenLooker = v.looker || null;    // bookkeeping AFTER the DOM is built

    const g = root.querySelector('#go'); if(g) g.onclick=()=>Table.send({t:'go'});
    root.querySelectorAll('[data-d]').forEach(b=>{ if(!b.disabled) b.onclick=()=>{
      if(myPick()) return;
      localPick = b.dataset.d; localRound = view.round;
      Table.send({t:'look',dir:b.dataset.d}); render();
    };});
  }
  render();
}

/* ====================================================================== *
 * LOOK AWAY — the rules, as a pure core.
 *
 * Plain data in, plain data out: no Table, no DOM, no clock of its own. The random
 * stream that picks for stragglers is carried IN the state (`rng`), and the pick
 * window's deadline is game time (`meta.now`), so a state is everything and
 * harness/explore.mjs can walk every one a table reaches.
 *
 * Everyone picks SIMULTANEOUSLY — there is no turn to key off, and the choice is one
 * of five directions — so `options` enumerates the directions and `when` says who
 * still has a life and hasn't already chosen.
 * ====================================================================== */
var LOOKAWAY_DIRS = ['up', 'left', 'ctr', 'right', 'down'];
var LOOKAWAY_LIVES = 3;

var LOOKAWAY_CORE = FR.defineGame({
  id: 'lookaway',

  init: function (players, seed) {
    var names = {}, emojis = {}, lives = {};
    players.forEach(function (p) { names[p.id] = p.name; emojis[p.id] = p.emoji; lives[p.id] = LOOKAWAY_LIVES; });
    return {
      phase: 'ready', order: players.map(function (p) { return p.id; }),
      names: names, emojis: emojis, lives: lives,
      round: 0, lookerIdx: -1, looker: null, picks: {}, pickEnds: null, win: 4200,
      banner: 'Get ready to dodge!', rng: seed >>> 0
    };
  },

  phase: function (s) { return s.phase; },
  players: function (s) { return s.order; },

  intents: {
    go: { host: true, phase: 'ready', step: function (ctx) { return nextRound(ctx.state, ctx.now); } },
    look: {
      phase: 'pick',
      when: function (ctx) {
        var s = ctx.state;
        return s.lives[ctx.from] > 0 && s.picks[ctx.from] == null && LOOKAWAY_DIRS.indexOf(ctx.msg.dir) >= 0;
      },
      options: function () { return LOOKAWAY_DIRS.map(function (d) { return { dir: d }; }); },
      step: function (ctx) {
        var s = ctx.state;
        s.picks[ctx.from] = ctx.msg.dir;
        if (Object.keys(s.picks).length === withLives(s).length) return resolve(s);
        return s;
      }
    }
  },

  // The pick window is keyed on the round, so it is armed once per round and a pick
  // never restarts it. The reveal holds the table for a beat before the next round.
  timers: function (s) {
    if (s.phase === 'pick') return { round: { key: s.round, delayMs: s.win } };
    if (s.phase === 'reveal') return withLives(s).length <= 1 ? { finish: 1600 } : { next: 2000 };
    return {};
  },

  // Stream the clock while the window is open. A phone extrapolates from the last
  // state it was handed, and one rebuilt from the history was last handed the
  // round's FIRST state: its bar read full with a fraction of the window left.
  clockStreamMs: function (s) { return s.phase === 'pick' ? 250 : 0; },

  onTimer: function (ctx) {
    var s = ctx.state;
    if (ctx.name === 'round') return resolve(s);
    if (ctx.name === 'next') return nextRound(s, ctx.now);
    if (ctx.name === 'finish') { s.phase = 'over'; return s; }
    return s;
  },

  publicView: function (s, meta) {
    return { phase: s.phase, banner: s.banner, round: s.round, looker: s.looker, win: s.win,
      now: meta.now, pickEnds: s.pickEnds,
      lives: s.lives, names: s.names, emojis: s.emojis, order: s.order,
      // Which way anyone looked waits for the reveal.
      picks: (s.phase === 'reveal' || s.phase === 'over') ? s.picks : null };
  },

  // Each player's own pick, echoed back to them only: a phone rebuilt from the history
  // has lost its own memory of the tap, and this brings it back locked in on the arrow.
  privateView: function (s, playerId) {
    if (s.phase !== 'pick' || s.picks[playerId] == null) return null;
    return { round: s.round, dir: s.picks[playerId] };
  },

  terminal: function (s) {
    if (s.phase !== 'over') return null;
    var r = FR.standings.byScore(s.lives, { detail: function (id, n) { return '❤️ ' + n; } });
    return { winnerId: r.winnerId, standings: r.standings };
  }
});

function withLives(s) { return s.order.filter(function (id) { return s.lives[id] > 0; }); }

/** Hand the stare to the next player with a life left and open the pick window. */
function nextRound(s, now) {
  if (withLives(s).length <= 1) { s.phase = 'over'; return s; }
  s.round += 1;
  do { s.lookerIdx = (s.lookerIdx + 1) % s.order.length; } while (s.lives[s.order[s.lookerIdx]] <= 0);
  s.looker = s.order[s.lookerIdx];
  s.picks = {}; s.phase = 'pick';
  s.banner = '👀 ' + s.names[s.looker] + ' is looking!';
  s.pickEnds = now + s.win;
  return s;
}

/** Close the window: pick for stragglers, then everyone who matched the looker loses a life. */
function resolve(s) {
  var r = FR.rng(s.rng);
  withLives(s).forEach(function (id) { if (s.picks[id] == null) s.picks[id] = r.pick(LOOKAWAY_DIRS); });
  s.rng = r.state();
  var ld = s.picks[s.looker], caught = [];
  withLives(s).forEach(function (id) { if (id !== s.looker && s.picks[id] === ld) { s.lives[id]--; caught.push(id); } });
  s.phase = 'reveal';
  s.banner = caught.length ? ('😵 caught: ' + caught.map(function (id) { return s.emojis[id]; }).join(' '))
                           : '😅 everyone looked away!';
  return s;
}
