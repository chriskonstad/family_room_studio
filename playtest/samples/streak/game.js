/* STREAK — game bundle. The SAME file runs on every device.
   The rules are STREAK_CORE (below, outside createGame): a pure function of plain-data
   state, run by FR.mountGame on the host and walked state by state by
   harness/explore.mjs. createGame is only the phone: it draws the public state.
   Bootstrapped by index.html: createGame(window.Table, rootElement).      */

function createGame(Table, root) {
  const MY = Table.me.id;
  let view = null;   // latest public state (rendered on every device)

  // ---------- rules: STREAK_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the timers the core declares (the
  // Flip 3 beat, the round-end hold), broadcasts the public state and ends the game
  // when the core says it's over. Everything in STREAK is face up: no private view.
  FR.mountGame(STREAK_CORE, Table, {
    onWaiting: () => { view = { phase: 'connecting' }; render(); },
    onState: (pub) => { view = pub; render(); }
  });

  // ---- rendering (every device renders the same public state) ----
  const label = a => a==='freeze' ? 'Freeze' : a==='triple' ? 'Flip Three' : 'Second Chance';
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));

  // Animation bookkeeping: pop in only chips that are NEW since the last render,
  // and shake/flash a row only on the transition into busted/frozen.
  let seenChips = {};    // pid -> chip count last render
  let seenStatus = {};   // pid -> status last render
  let seenSave = {};     // pid -> had a Second Chance last render
  let seenChipTotal = 0; // my card count last render (for the flip thump)

  /// Semantic feedback. No `el` is passed: STREAK's shake/freezeflash/pop are tuned
  /// in its own CSS and applied from the template, so we want feel()'s centrally
  /// maintained haptic+sound pairing without a second animation on top.
  /// Guarded so the bundle still runs on a harness that predates fr-feel.
  function feel(event, mine, opts) {
    var o = { mine: !!mine };
    if (opts) for (var k in opts) o[k] = opts[k];
    try { if (Table.feel) Table.feel(event, o); } catch (e) {}
  }
  function haptic(style) { try { if (Table.haptic) Table.haptic(style); } catch (e) {} }

  function chipsHTML(p) {
    const prev = (seenChips[p.id] != null) ? seenChips[p.id] : 0;
    const chips = [];
    p.nums.forEach(n => chips.push({ cls: 'c' + (p.bust === n ? ' dup' : ''), txt: n }));
    p.mods.forEach(m => chips.push({ cls: 'c mod', txt: m.mod==='x2' ? '×2' : '+'+m.v }));
    if (p.bust != null) chips.push({ cls: 'c dup drawn', txt: p.bust });   // the fatal duplicate they drew
    if (p.hasSave) chips.push({ cls: 'c save', txt: '2ND' });
    if (!chips.length) return '<span class="empty">no cards yet</span>';
    const shrunk = chips.length < prev;   // new round — don't pop everything
    return chips.map((c, i) =>
      `<i class="${c.cls}${(!shrunk && i >= prev) ? ' pop' : ''}">${c.txt}</i>`).join('');
  }

  function render() {
    if (!view || !view.players) {
      root.innerHTML = '<span class="wait">Connecting to the table…</span>';
      return;
    }
    const v = view, meTurn = v.turn===MY, iChoose = v.pending && v.pending.chooserId===MY;
    const bannerCls = v.banner && v.banner.indexOf('💥')===0 ? ' bust'
                    : v.banner && v.banner.indexOf('🧊')===0 ? ' frozen'
                    : v.banner && v.banner.indexOf('🔥')===0 ? ' streak' : '';

    // Every player on screen at once, at any table size: nobody scrolls to find out
    // who is about to bust. Five or six get tighter rows; seven or eight get one line each.
    // Nine to sixteen: the same one line, packed tighter (crowd), and the sheets that list
    // everyone — the target picker, the round recap — go two-up or compact to match.
    const crowd = v.players.length > 8;
    const density = crowd ? ' dense xdense crowd' : v.players.length >= 7 ? ' dense xdense' : v.players.length >= 5 ? ' dense' : '';
    let h = `<div class="hdr"><span class="brand">STREAK</span>
      <span class="roundlbl">Round ${v.round}</span>
      <span class="deckcount ${v.deckLeft <= 12 ? 'low' : ''}" title="cards left before the deck reshuffles">🎴 ${v.deckLeft}</span>
      <span class="goal">first to 200</span></div>
      <div class="banner${bannerCls}">${esc(v.banner||'')}</div><div class="board${density}">`;

    const seatIndex = Object.fromEntries(v.players.map((p, i) => [p.id, i]));
    const livePlayers = v.players.slice().sort((a, b) =>
      ((b.total || 0) - (a.total || 0))
      || ((b.roundPts || 0) - (a.roundPts || 0))
      || (seatIndex[a.id] - seatIndex[b.id]));
    livePlayers.forEach(p => {
      const mine = p.id===MY;
      const state = p.status==='busted' ? `<span class="st bust">💥 BUST — double ${p.bust!=null?p.bust:''}</span>`
                  : p.status==='frozen' ? '<span class="st frozen">🧊 FROZEN</span>'
                  : p.status==='stayed' ? '<span class="st banked">🏦 banked</span>'
                  : p.roundPts+' pts';
      const justBusted = p.status==='busted' && seenStatus[p.id] !== 'busted';
      const justFrozen = p.status==='frozen' && seenStatus[p.id] !== 'frozen';
      // Feel it, don't just see it. Your own disasters hit hardest; someone
      // else's are a lighter nudge so a 6-player table isn't a buzzing mess.
      if (justBusted) feel('bust', mine);
      else if (justFrozen) feel('freeze', mine);
      // Banking is the whole tension of the game resolving — the moment you stop
      // pushing your luck deserves to land, not pass in silence.
      else if (p.status === 'stayed' && seenStatus[p.id] !== 'stayed') feel('gain', mine);
      if (mine && p.hasSave && !seenSave[p.id]) feel('heal', true);
      seenSave[p.id] = p.hasSave;
      // The one-line version's status: an icon, not a sentence.
      const short = p.status==='busted' ? '💥' : p.status==='frozen' ? '🧊' : p.status==='stayed' ? '🏦'
                  : p.roundPts && !crowd ? '+'+p.roundPts : '';   // crowded: the cards say it
      h += `<div class="prow ${p.status} ${p.id===v.turn?'active-turn':''} ${mine?'me-row':''}${justBusted?' shake':''}${justFrozen?' freezeflash':''}">
        <div class="top"><span class="pemoji">${p.emoji}</span><span class="who">${esc(p.name)}</span>
          ${mine?'<span class="you">YOU</span>':''}
          <span class="meta">${state} · ${p.unique}/7 · <b>${p.total}</b></span></div>
        <div class="chips">${chipsHTML(p)}</div><span class="tot">${short} <b>${p.total}</b></span></div>`;
    });
    h += '</div><div class="ctrl">';

    if (v.phase === 'playing') {
      if (v.pending && !iChoose) {
        const c = v.players.find(p=>p.id===v.pending.chooserId);
        h += `<span class="wait">Waiting for ${c?esc(c.emoji+' '+c.name):'…'} to choose a target…</span>`;
      } else if (v.ending) {
        h += `<span class="wait">Round over…</span>`;
      } else if (v.resolving) {
        h += `<span class="wait">Flipping…</span>`;
      } else if (meTurn && !v.pending) {
        const me = v.players.find(p=>p.id===MY);
        h += `<div class="btnrow"><button data-act="flip" class="primary">Flip</button>
          <button data-act="bank" ${(me.nums.length+me.mods.length)===0?'disabled':''}>Bank${me.roundPts?` (${me.roundPts})`:''}</button></div>`;
      } else if (!v.pending) {
        const t = v.players.find(p=>p.id===v.turn);
        h += `<span class="wait">Waiting for ${t?esc(t.emoji+' '+t.name):'…'}</span>`;
      }
    }
    h += '</div>';

    // Overlays
    if (v.phase === 'playing' && iChoose) {
      let btns = '';
      v.pending.eligible.forEach(id => {
        const p = v.players.find(x=>x.id===id);
        btns += `<button data-act="target" data-id="${id}"><span class="bname">${p.emoji} ${esc(p.name)}${id===MY?' (you)':''}</span></button>`;
      });
      h += `<div class="overlay"><div class="sheet${crowd ? ' crowd' : ''}">
        <h2 class="gold">${label(v.pending.action)}</h2>
        <p class="sub">Choose who gets it:</p>
        <div class="rowbtns">${btns}</div></div></div>`;
    } else if (v.phase === 'roundEnd') {
      // Between-rounds recap. The final game-over screen is the shell's (Table.endGame).
      const ranked = v.players.slice().sort((a,b)=>b.total-a.total);
      let rows = '';
      ranked.forEach(p => {
        rows += `<div class="score-row">
          <span class="sname">${p.emoji} ${esc(p.name)}</span>
          <span class="pts">+${(p.lastRound??0)} · <b>${p.total}</b></span></div>`;
      });
      const cta = Table.isHost
        ? `<button data-act="next" class="primary cta" style="width:100%">Next Round</button>`
        : `<span class="wait">Waiting for the host…</span>`;
      h += `<div class="overlay"><div class="sheet${crowd ? ' crowd' : ''}">
        <h2>Round ${v.round} complete</h2>
        <p class="sub">Running totals</p>
        ${rows}${cta}</div></div>`;
    }

    root.innerHTML = h;

    // A card landing in MY line gets a tick — during Flip 3 that becomes a
    // drumbeat, one thump per card, which is exactly the tension we're after.
    // It gets HEAVIER as the line fills: every extra number is another way to
    // bust, so the seventh card should feel nothing like the second. The
    // escalation is the haptic's alone — arrive's own buzz is silenced so the
    // two don't stack — while the pop and the sound stay constant.
    const me = v.players.find(p => p.id === MY);
    if (me) {
      const myChips = me.nums.length + me.mods.length;
      if (myChips > seenChipTotal && me.status === 'active') {
        feel('arrive', false, { quiet: true });
        haptic(me.unique >= 6 ? 'heavy' : me.unique >= 4 ? 'medium' : 'light');
      }
      seenChipTotal = myChips;
    }

    // update animation bookkeeping AFTER building the DOM
    v.players.forEach(p => {
      seenChips[p.id] = p.nums.length + p.mods.length + (p.bust!=null?1:0) + (p.hasSave?1:0);
      seenStatus[p.id] = p.status;
    });

    root.querySelectorAll('button[data-act]').forEach(b => b.onclick = () => {
      const a = b.dataset.act;
      if (a==='flip') Table.send({t:'flip'});
      else if (a==='bank') Table.send({t:'bank'});
      else if (a==='target') Table.send({t:'target', id:b.dataset.id});
      else if (a==='next') Table.send({t:'next'});
    });
  }


  render();
}

/* ====================================================================== *
 * STREAK — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock. The shuffle is a seeded stream carried IN the state (`rng`), so a state
 * is everything — the same state and event always give the same next state. That
 * is what lets harness/explore.mjs visit every state a table can reach.
 *
 * Flip 3 is the reason cores can declare `frozen`: three forced flips that land one
 * at a time, a beat apart, with nobody able to tap in between (a tap there once
 * consumed a queued flip early — Flip 3 resolving as 2 — or appended a spare one,
 * resolving as 4). Here it is plain data: the queued flips are `work` (one entry, the
 * player who must flip, per card still to land), the table is `frozen` while any are
 * queued, and a declared `work` timer lands the next one every 800ms. The one thing
 * that gets through the freeze is a pending target choice: the sequence is parked
 * waiting for it, so freezing it would deadlock the round.
 * ====================================================================== */
var STREAK_GOAL = 200;
/// Beat between forced flips. Flip 3 resolving instantly threw away the best
/// moment in the game — watching the second card land is the whole tension.
var STREAK_FORCED_FLIP_DELAY = 800;
/// Hold on the board before the round-end sheet so everyone can SEE what ended
/// the round — the bust, the freeze, the full streak.
var STREAK_ROUND_END_DELAY = 1700;

/** The 94-card deck: one 0, v copies of each 1–12, five +N, one ×2, three of each action.
 *  Cards are compact codes in the state (it is copied and compared at every step):
 *  a number is itself, a modifier is '+4' or 'x2', an action is its name. */
function streakBuildDeck() {
  var d = [0];
  for (var v = 1; v <= 12; v++) for (var i = 0; i < v; i++) d.push(v);
  [2, 4, 6, 8, 10].forEach(function (n) { d.push('+' + n); });
  d.push('x2');
  for (var j = 0; j < 3; j++) { d.push('freeze'); d.push('triple'); d.push('save'); }
  return d;
}
/** A card code as the card it is: { k:'num', v } · { k:'mod', mod:'plus'|'x2', v? } · { k:'act', act }. */
function streakCard(c) {
  if (typeof c === 'number') return { k: 'num', v: c };
  if (c === 'x2') return { k: 'mod', mod: 'x2' };
  if (c.charAt(0) === '+') return { k: 'mod', mod: 'plus', v: Number(c.slice(1)) };
  return { k: 'act', act: c };
}
function streakLabel(a) { return a === 'freeze' ? 'Freeze' : a === 'triple' ? 'Flip Three' : 'Second Chance'; }

var STREAK_CORE = FR.defineGame({
  id: 'streak',

  init: function (players, seed) {
    var ids = players.map(function (p) { return p.id; });
    var s = {
      phase: 'playing', round: 1, order: ids, names: {}, emojis: {}, totals: {},
      seats: FR.pure.seats.init(ids), lines: {}, deck: null,
      pending: null, work: [], roundOver: false, ending: false,
      banner: '', winner: null, lastRound: {}, rng: seed >>> 0
    };
    players.forEach(function (p) { s.names[p.id] = p.name; s.emojis[p.id] = p.emoji; s.totals[p.id] = 0; });
    return streakStartRound(s, false);
  },

  phase: function (s) { return s.phase; },
  seats: function (s) { return s.seats; },

  // Input is frozen exactly while forced flips are landing or the round-end hold is up —
  // except a pending target choice, which the parked sequence is waiting on.
  frozen: function (s) { return !s.pending && (s.work.length > 0 || s.ending); },

  intents: {
    next: { host: true, phase: 'roundEnd', step: function (ctx) {
      var s = ctx.state;
      s.round++; s.lastRound = {};
      return streakStartRound(s, true);
    } },
    // A drawn action card asks its owner to pick a victim.
    target: {
      phase: 'playing',
      when: function (ctx) {
        var p = ctx.state.pending;
        return !!p && ctx.from === p.chooserId && p.eligible.indexOf(ctx.msg.id) !== -1;
      },
      options: function (ctx) {
        return ctx.state.pending ? ctx.state.pending.eligible.map(function (id) { return { id: id }; }) : [];
      },
      step: function (ctx) {
        var s = ctx.state, act = s.pending.action;
        s.pending = null;
        streakApplyAction(s, act, ctx.msg.id, ctx.from);
        return streakResolveWork(s);
      }
    },
    flip: { phase: 'playing', turn: true,
      when: function (ctx) { return !ctx.state.pending; },
      step: function (ctx) { ctx.state.work.push(ctx.from); return streakResolveWork(ctx.state); } },
    bank: { phase: 'playing', turn: true,
      when: function (ctx) { return !ctx.state.pending && streakCanBank(ctx.state, ctx.from); },
      step: function (ctx) {
        var s = ctx.state;
        s.seats = FR.pure.seats.setStatus(s.seats, ctx.from, 'stayed');
        s.banner = s.names[ctx.from] + ' banked';
        return streakEndTurnOrRound(s);
      } }
  },

  // Keyed on how many forced flips are still queued, so each one lands its own beat
  // later; undeclared while a target choice parks the sequence.
  timers: function (s) {
    if (s.ending) return { endRound: STREAK_ROUND_END_DELAY };
    if (s.phase === 'playing' && s.work.length && !s.pending && !s.roundOver) {
      return { work: { key: s.work.length, delayMs: STREAK_FORCED_FLIP_DELAY } };
    }
    return {};
  },

  onTimer: function (ctx) {
    if (ctx.name === 'work') return streakResolveWork(ctx.state);
    if (ctx.name === 'endRound') return streakFinalizeRound(ctx.state);
    return ctx.state;
  },

  publicView: function (s) {
    var idx = s.seats.idx;
    return {
      phase: s.phase, round: s.round, banner: s.banner, winner: s.winner,
      resolving: s.work.length > 0,          // forced flips still landing
      ending: !!s.ending,                    // round over, holding on the moment
      deckLeft: FR.pure.deck.left(s.deck), discardLeft: FR.pure.deck.discarded(s.deck),
      turn: s.phase === 'playing' && idx >= 0 ? s.order[idx] : null,
      pending: s.pending ? { chooserId: s.pending.chooserId, action: s.pending.action, eligible: s.pending.eligible.slice() } : null,
      players: s.order.map(function (id) {
        var l = s.lines[id], st = s.seats.status[id];
        return {
          id: id, name: s.names[id], emoji: s.emojis[id], total: s.totals[id], status: st,
          nums: l.nums.slice(), mods: l.mods.slice(), hasSave: l.hasSave,
          bust: l.bust != null ? l.bust : null,
          unique: l.nums.length, roundPts: st === 'busted' ? 0 : streakScoreLine(l),
          lastRound: s.lastRound[id] != null ? s.lastRound[id] : null
        };
      })
    };
  },

  terminal: function (s) {
    if (s.phase !== 'gameOver') return null;
    return {
      winnerId: s.winner,
      standings: streakRanked(s).map(function (id) {
        return { playerId: id, score: s.totals[id],
                 detail: s.lastRound[id] != null ? ('+' + s.lastRound[id] + ' final round') : '' };
      })
    };
  }
});

function streakStartRound(s, rotateDealer) {
  var r = FR.rng(s.rng);
  s.deck = FR.pure.deck.init(streakBuildDeck(), r);
  s.rng = r.state();
  s.order.forEach(function (id) { s.lines[id] = { nums: [], mods: [], hasSave: false, bust: null }; });
  s.seats = FR.pure.seats.startRound(s.seats, rotateDealer);
  s.pending = null; s.work = []; s.roundOver = false; s.ending = false; s.winner = null;
  s.phase = 'playing';
  s.banner = 'Round ' + s.round + ' — ' + s.names[s.order[s.seats.idx]] + ' starts';
  return s;
}

function streakActive(s) { return FR.pure.seats.active(s.seats); }
function streakCanBank(s, pid) { return (s.lines[pid].nums.length + s.lines[pid].mods.length) > 0; }

/** Draw one card; an empty deck reshuffles the discards (or, with none, a fresh deck). */
function streakDraw(s) {
  var r = FR.rng(s.rng);
  if (!FR.pure.deck.left(s.deck) && !FR.pure.deck.discarded(s.deck)) s.deck = FR.pure.deck.init(streakBuildDeck(), r);
  var d = FR.pure.deck.draw(s.deck, r);
  s.deck = d.deck;
  s.rng = r.state();
  return d.card;
}
function streakDiscard(s, code) { s.deck = FR.pure.deck.discard(s.deck, code); }

function streakFlip(s, pid) {
  var code = streakDraw(s), card = streakCard(code), line = s.lines[pid];
  var busted = FR.pure.seats.status(s.seats, pid) === 'busted';
  if (card.k === 'num') {
    if (busted) { streakDiscard(s, code); return; }
    if (line.nums.indexOf(card.v) !== -1) {
      if (line.hasSave) { line.hasSave = false; streakDiscard(s, code); s.banner = '🛟 ' + s.names[pid] + ' drew a second ' + card.v + ' — saved by their Second Chance!'; }
      else { s.seats = FR.pure.seats.setStatus(s.seats, pid, 'busted'); line.bust = card.v; s.banner = '💥 ' + s.names[pid] + ' drew a second ' + card.v + ' — BUST!'; }
    } else {
      line.nums.push(card.v); s.banner = s.names[pid] + ' flipped ' + card.v;
      if (line.nums.length === 7) { s.banner = '🔥 ' + s.names[pid] + ' hit a FULL STREAK! +15'; s.roundOver = true; }
    }
  } else if (card.k === 'mod') {
    if (busted) { streakDiscard(s, code); return; }
    line.mods.push(card); s.banner = s.names[pid] + ' got ' + (card.mod === 'x2' ? '×2' : '+' + card.v);
  } else { // action — resolve immediately, drawer chooses target
    var elig = streakEligible(s, card.act);
    if (elig.length === 0) { streakDiscard(s, code); s.banner = 'No valid target — ' + streakLabel(card.act) + ' discarded'; }
    else if (elig.length === 1) { streakApplyAction(s, card.act, elig[0], pid); }
    else { s.pending = { chooserId: pid, action: card.act, eligible: elig }; s.banner = s.names[pid] + ' drew ' + streakLabel(card.act) + ' — choosing a target…'; }
  }
}
function streakEligible(s, act) {
  var ids = streakActive(s);
  return act === 'save' ? ids.filter(function (id) { return !s.lines[id].hasSave; }) : ids; // freeze/triple: any active incl. self
}
function streakApplyAction(s, act, target, chooser) {
  if (act === 'freeze') { s.seats = FR.pure.seats.setStatus(s.seats, target, 'frozen'); s.banner = '🧊 ' + s.names[chooser] + ' froze ' + s.names[target] + ' — their points are locked in'; }
  else if (act === 'save') { s.lines[target].hasSave = true; s.banner = s.names[chooser] + ' gave ' + s.names[target] + ' a Second Chance'; }
  else { s.banner = s.names[chooser] + ' makes ' + s.names[target] + ' flip three!';   // triple
         s.work.unshift(target, target, target); }
}

/** Land the next queued flip (if nothing is in the way), then settle what follows. */
function streakResolveWork(s) {
  if (s.work.length && !s.pending && !s.roundOver) streakFlip(s, s.work.shift());
  if (s.roundOver) return streakEndRound(s);
  if (s.pending) return s;                       // waiting on a target choice
  if (s.work.length) return s;                   // more forced flips: the `work` timer lands the next
  return streakEndTurnOrRound(s);
}
function streakEndTurnOrRound(s) {
  if (streakActive(s).length === 0) return streakEndRound(s);
  s.seats = FR.pure.seats.next(s.seats);
  if (s.seats.idx === -1) return streakEndRound(s);
  return s;
}
function streakEndRound(s) {
  if (s.ending) return s;                        // already holding
  s.ending = true;
  s.work = [];
  return s;
}

function streakScoreLine(l) {
  var sc = l.nums.reduce(function (a, b) { return a + b; }, 0);
  if (l.mods.some(function (m) { return m.mod === 'x2'; })) sc *= 2;
  sc += l.mods.filter(function (m) { return m.mod === 'plus'; }).reduce(function (a, m) { return a + m.v; }, 0);
  if (l.nums.length === 7) sc += 15;
  return sc;
}
/** Seats by banked total, highest first; ties keep seat order. */
function streakRanked(s) {
  return s.order.slice().sort(function (a, b) { return s.totals[b] - s.totals[a]; });
}

function streakFinalizeRound(s) {
  s.ending = false;
  s.pending = null; s.work = []; s.lastRound = {};
  s.order.forEach(function (id) {
    if (FR.pure.seats.status(s.seats, id) === 'busted') { s.lastRound[id] = 0; return; }
    s.lastRound[id] = streakScoreLine(s.lines[id]);
    s.totals[id] += s.lastRound[id];
  });
  var leader = streakRanked(s)[0];
  if (s.totals[leader] >= STREAK_GOAL) {
    s.phase = 'gameOver'; s.winner = leader; s.banner = '🏆 ' + s.names[leader] + ' wins with ' + s.totals[leader] + '!';
  } else { s.phase = 'roundEnd'; s.banner = 'Round ' + s.round + ' complete'; }
  return s;
}
