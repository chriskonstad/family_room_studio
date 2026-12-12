/* MELTDOWN — frantic cooperative reactor control (a SpaceTeam-style shouting
   game; original content). Every phone shows a different control panel. Your
   orders usually apply to SOMEONE ELSE'S panel — so read them out loud, fast.
   Keep the reactor together as the levels speed up.

   The rules are MELTDOWN_CORE, below createGame: a pure function of plain data,
   so harness/explore.mjs can walk every state a table can reach. createGame is
   only the phone: it draws what the core's views say and sends taps. */

function createGame(Table, root) {
  const MY = Table.me.id;

  let view = null;         // the public state everyone renders
  let myPanel = [];        // my controls [{id,label,type,value}] — sent to me privately
  let myOrder = null;      // my current instruction {text, deadline} — deadline in host game time
  let clock = null;        // the shell's FR.clock, anchored to the host's `now`
  let prevIntegrity = null;
  let seenAct = 0;         // panel outcome we've already reacted to
  let localTick = null;

  /// Game-feel shim, so a bundle still runs on a harness that predates
  /// Table.feel (and in a plain browser).
  const feel = (ev, o) => { if (Table.feel) Table.feel(ev, o); };
  /// Confirming the local player's own tap BEFORE the host rules on it — pure
  /// latency masking, not a game event, so it stays a raw haptic.
  const tapAck = () => { try { if (Table.haptic) Table.haptic('medium'); } catch (e) {} };

  // ---------- rules: MELTDOWN_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, arms the order timers the core declares,
  // streams the host's clock twice a second while the reactor runs, sends each phone its
  // panel and order privately, and ends the game when the core says it's over.
  //
  // The panel lives on the host; a phone shows the copy it was last sent, and the shell
  // sends it again whenever a switch or dial moves. A phone rebuilt from the history
  // otherwise shows the positions it was dealt, and its next flip of a switch it believes
  // is OFF sends ON — a wrong flip, and a hit to the reactor, for a correct tap.
  FR.mountGame(MELTDOWN_CORE, Table, {
    onWaiting: () => { view = null; render(); },
    onState: (pub, priv, ctx) => {
      clock = ctx.clock;
      if (priv) {
        myPanel = priv.panel;
        myOrder = priv.order;
      }
      view = pub;
      // A clock tick moves nothing but `now`. The order clock reads the clock by itself,
      // and a redraw would swap the panel out from under a thumb.
      if (!ctx.isTickOnly) render();
    }
  });

  // ---------- rendering ----------
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));

  // The order countdown is anchored to the HOST's clock (the deadline is host game time),
  // never to when the order arrived: a phone rebuilt from the history gets its order late,
  // and counting from the arrival restarted it at the full limit — the bug this replaced.
  let urgentOn = false;   // last urgency we applied, so the blink flips once, not 10×/s
  function startClock() {
    clearInterval(localTick);
    // The reactor is cold: stop ticking. This interval only ever self-cancelled when the
    // clock element or the order went away, neither of which happens at game over — so
    // every phone kept a 10Hz timer alive under the results screen, forever. Found by
    // the headless playtest harness, which asserts a finished game leaves nothing armed.
    if (!view || view.phase !== 'running') { localTick = null; return; }
    urgentOn = false;     // render() rebuilt .order, so nothing is applied to it yet
    localTick = setInterval(() => {
      const el = root.querySelector('.order .clock');
      if (!el || !myOrder) { clearInterval(localTick); return; }
      const s = clock.left(myOrder.deadline);
      el.textContent = s.toFixed(1);
      const ord = root.querySelector('.order');
      if (ord && (s < 2.5) !== urgentOn) {
        urgentOn = s < 2.5;
        ord.classList.toggle('urgent', urgentOn);        // red border (our palette)
        feel('urgent', { el: ord, off: !urgentOn });      // ...and the shared blink
      }
    }, 100);
  }

  /// Banner styling follows the message, so tone can't drift from text.
  function bannerTone(text) {
    if (!text) return '';
    if (text.indexOf('💥') === 0) return ' bad';
    if (text.indexOf('⬆️') === 0) return ' up';
    return '';
  }

  function render() {
    if (!view) { root.innerHTML = '<div class="big"><span class="wait">Powering up…</span></div>'; return; }
    const v = view;
    const hurt = prevIntegrity != null && v.integrity < prevIntegrity;
    prevIntegrity = v.integrity;
    let h = `<div class="hdr"><span class="brand">MELTDOWN</span>
      <span class="lvl">LEVEL <b>${v.level}</b> · ${v.progress}/${v.goal}</span></div>
      <div class="integrity ${v.integrity<35?'low':''}"><i style="width:${Math.max(0,v.integrity)}%"></i></div>
      <div class="banner${bannerTone(v.banner)}">${esc(v.banner || '')}</div>`;

    if (v.phase === 'briefing') {
      h += `<div class="big"><div class="icon">☢️</div>
        <div class="hint"><b>Co-op.</b> Orders appear on your screen — but the control they name is
        probably on <b>someone else's phone</b>. Read your orders OUT LOUD and flip what your
        crewmates shout at you. Wrong flips and timeouts damage the reactor.</div>`;
      h += Table.isHost
        ? `<button class="primary" id="begin">Start the reactor</button>`
        : `<div class="wait">Waiting for the host to start…</div>`;
      h += `</div>`;
    } else {
      const showOrder = v.phase === 'running' ? myOrder : null;
      h += `<div class="order"><span class="t">${showOrder ? esc(showOrder.text) : '<span class="done">Stand by…</span>'}</span>
        <span class="clock"></span></div>`;
      // Once the reactor has blown, the panel is a picture of what happened, not a set of
      // controls: every tap between the meltdown and the results screen was refused.
      const off = v.phase !== 'running' ? ' disabled' : '';
      h += `<div class="panel">` + myPanel.map(c => {
        let inner;
        if (c.type === 'push') inner = `<button class="push" data-act="${c.id}"${off}>PUSH</button>`;
        else if (c.type === 'switch') inner = `<button class="sw ${c.value?'on':''}" data-sw="${c.id}"${off}>${c.value?'ON':'OFF'}</button>`;
        else inner = `<div class="dialrow">` + [1,2,3].map(n =>
          `<button class="${c.value===n?'cur':''}" data-dial="${c.id}" data-v="${n}"${off}>${n}</button>`).join('') + `</div>`;
        return `<div class="ctl" id="${c.id}"><div class="nm">${esc(c.label)}</div>${inner}</div>`;
      }).join('') + `</div>`;
    }

    root.innerHTML = h;
    startClock();

    // ---- game feel, on the live nodes we just wrote ----
    // Your own flip lands on the control you touched; a crewmate's success just
    // nudges the shared progress readout. Guarded by the host's act sequence, so
    // it fires once per flip even though render() also runs on local taps.
    const la = v.lastAct;
    const freshAct = !!la && la.n !== seenAct;
    const myWrongFlip = freshAct && la.pid === MY && !la.ok;
    if (freshAct) {
      seenAct = la.n;
      if (la.pid === MY) feel(la.ok ? 'heal' : 'blocked', { el: document.getElementById(la.control), mine:true });
      else if (la.ok) feel('gain', { el: root.querySelector('.lvl') });
    }
    // Damage should be felt, not just seen on a 14px bar — flash it and shake the
    // whole reactor. prevIntegrity keeps it to the one render where the bar drops.
    // When the damage IS our own wrong flip, stay visual: the buzz above said it.
    if (hurt) {
      feel('hit', { el: root.querySelector('.integrity'), mine:true,
                    silent: myWrongFlip, quiet: myWrongFlip });
      document.body.classList.add('fr-shake');
      setTimeout(() => document.body.classList.remove('fr-shake'), 460);
    }

    const b = root.querySelector('#begin'); if (b) b.onclick = () => Table.send({ t:'begin' });
    root.querySelectorAll('[data-act]').forEach(el => el.onclick = () => {
      Table.send({ t:'act', control:el.dataset.act });
      tapAck();
    });
    root.querySelectorAll('[data-sw]').forEach(el => el.onclick = () => {
      const c = myPanel.find(x=>x.id===el.dataset.sw);
      c.value = !c.value;
      Table.send({ t:'act', control:c.id, value:c.value });
      tapAck();
      render();
    });
    root.querySelectorAll('[data-dial]').forEach(el => el.onclick = () => {
      const c = myPanel.find(x=>x.id===el.dataset.dial);
      c.value = +el.dataset.v;
      Table.send({ t:'act', control:c.id, value:c.value });
      tapAck();
      render();
    });
  }

  render();
}

/* ====================================================================== *
 * MELTDOWN — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock of its own. Randomness is a seeded stream carried IN the state (`rng`), so
 * the panel layout and the order sequence replay exactly, and a state is everything.
 *
 * Time: each player's order has a timer, DECLARED by `timers(state)` and keyed on that
 * order's serial number `n`, so it is armed when the order is issued and replaced the
 * moment a new order replaces it — never by anything else happening at the table. The
 * deadline a phone counts down to is in host game time (`meta.now` when the order was
 * issued, plus its limit), and the host streams its clock every 500ms while the reactor
 * runs: a phone rebuilt from the history counts on from the last `now` it was handed,
 * which without the stream could be seconds old.
 * ====================================================================== */
var MELTDOWN_ADJ = ['Flux','Quantum','Gyro','Plasma','Turbo','Ion','Crypto','Neutron',
                    'Hyper','Retro','Omega','Sub-Space','Auxiliary','Manifold','Photon','Baryon'];
var MELTDOWN_NOUN = ['Bellows','Coupler','Dampener','Sprocket','Capacitor','Valve','Diode',
                     'Actuator','Crank','Regulator','Snorkel','Gasket','Piston','Throttle','Whisk','Governor'];
var MELTDOWN_CONTROLS = 4;           // controls per player
var MELTDOWN_GOAL = 8;               // successes per level
var MELTDOWN_INTEGRITY = 100;        // a full reactor
var MELTDOWN_TYPES = ['push', 'switch', 'dial', 'push'];

/** Seconds an order gets on this level: 11s on level 1, one less a level, never under 4. */
function meltdownLimit(level) { return Math.max(4, 12 - level); }

var MELTDOWN_CORE = FR.defineGame({
  id: 'meltdown',
  useClock: true,
  // Stream the clock while the reactor runs. A phone extrapolates from the last state it
  // was handed, and one rebuilt from the history was last handed whatever the host said
  // before the drop — seconds stale when nobody had flipped anything, so its order showed
  // seconds it didn't have. Twice a second bounds that to half a second.
  clockStreamMs: function (s) { return s.phase === 'running' ? 500 : 0; },

  init: function (players, seed) {
    var rng = FR.rng(seed);
    var all = [];
    MELTDOWN_ADJ.forEach(function (a) { MELTDOWN_NOUN.forEach(function (n) { all.push(a + ' ' + n); }); });
    var labels = rng.shuffle(all).slice(0, players.length * MELTDOWN_CONTROLS);
    var s = {
      phase: 'briefing', order: players.map(function (p) { return p.id; }),
      names: {}, emojis: {}, actions: {}, panels: {}, orders: {},
      level: 1, integrity: MELTDOWN_INTEGRITY, progress: 0,
      banner: 'Reactor briefing', lastAct: null, actSeq: 0, orderSeq: 0, rng: 0
    };
    var ni = 0;
    players.forEach(function (p) {
      s.names[p.id] = p.name; s.emojis[p.id] = p.emoji; s.actions[p.id] = 0;
      var panel = [];
      for (var i = 0; i < MELTDOWN_CONTROLS; i++) {
        var type = MELTDOWN_TYPES[i % 4];
        panel.push({ id: p.id + '-c' + i, owner: p.id, label: labels[ni++], type: type,
                     value: type === 'dial' ? 1 : (type === 'switch' ? false : null) });
      }
      s.panels[p.id] = panel;
    });
    s.rng = rng.state();
    return s;
  },

  phase: function (s) { return s.phase; },
  players: function (s) { return s.order; },

  // MELTDOWN is co-op and simultaneous: everyone works their own panel at once, so there
  // is no turn. Each control is a move, and a dial has three positions — `options`
  // enumerates the whole panel, which is what lets a bot (and the explorer) actually
  // operate the reactor rather than mash at it.
  intents: {
    begin: { host: true, phase: 'briefing', step: function (ctx) { return meltdownBegin(ctx.state, ctx.now); } },
    act: {
      phase: 'running',
      when: function (ctx) {
        var c = meltdownControl(ctx.state, ctx.from, ctx.msg.control);
        if (!c) return false;
        if (c.type === 'switch') return ctx.msg.value === true || ctx.msg.value === false;
        if (c.type === 'dial') return ctx.msg.value === 1 || ctx.msg.value === 2 || ctx.msg.value === 3;
        return true;
      },
      options: function (ctx) {
        var out = [];
        (ctx.state.panels[ctx.from] || []).forEach(function (c) {
          if (c.type === 'push') out.push({ control: c.id });
          else if (c.type === 'switch') out.push({ control: c.id, value: true }, { control: c.id, value: false });
          else [1, 2, 3].forEach(function (v) { out.push({ control: c.id, value: v }); });
        });
        return out;
      },
      step: function (ctx) { return meltdownAct(ctx.state, ctx.from, ctx.msg, ctx.now); }
    }
  },

  timers: function (s) {
    var out = {};
    if (s.phase !== 'running') return out;
    s.order.forEach(function (pid) {
      var o = s.orders[pid];
      if (o) out['order:' + pid] = { key: o.n, delayMs: o.ms };
    });
    return out;
  },

  onTimer: function (ctx) {
    var s = ctx.state;
    if (ctx.name.indexOf('order:') !== 0) return s;
    var pid = ctx.name.slice(6);
    s.integrity -= 8;
    s.banner = '💥 ' + s.names[pid] + "'s order timed out!";
    if (s.integrity <= 0) { s.phase = 'over'; return s; }
    meltdownOrderFor(s, pid, ctx.now);
    return s;
  },

  publicView: function (s, meta) {
    return {
      phase: s.phase, level: s.level, integrity: s.integrity, now: meta.now,
      progress: s.progress, goal: MELTDOWN_GOAL, banner: s.banner,
      names: s.names, emojis: s.emojis, lastAct: s.lastAct
    };
  },

  // Your own panel, and your own order. Nobody else's: a crewmate's panel reaches you
  // only as the words they shout.
  privateView: function (s, pid) {
    if (!s.panels[pid]) return null;
    var o = s.orders[pid];
    return { panel: s.panels[pid], order: o ? { text: o.text, deadline: o.deadline } : null };
  },

  terminal: function (s) {
    if (s.phase !== 'over') return null;
    var ranked = s.order.slice().sort(function (a, b) { return s.actions[b] - s.actions[a]; });
    return {
      title: '☢️ MELTDOWN at Level ' + s.level,
      standings: ranked.map(function (id) { return { playerId: id, score: s.actions[id], detail: 'orders completed' }; })
    };
  }
});

function meltdownControl(s, pid, controlId) {
  var panel = s.panels[pid] || [];
  for (var i = 0; i < panel.length; i++) if (panel[i].id === controlId) return panel[i];
  return null;
}

function meltdownBegin(s, now) {
  s.phase = 'running';
  s.banner = 'Keep it together!';
  s.order.forEach(function (pid) { meltdownOrderFor(s, pid, now); });
  return s;
}

/** A fresh order for `pid` — usually for a control on ANOTHER player's panel (that's the game). */
function meltdownOrderFor(s, pid, now) {
  var rng = FR.rng(s.rng);
  var others = s.order.filter(function (id) { return id !== pid; });
  var target = (others.length && rng() < 0.8) ? rng.pick(others) : pid;
  var ctl = rng.pick(s.panels[target]);
  var text, want;
  if (ctl.type === 'push') { text = 'Engage the ' + ctl.label + '!'; want = { kind: 'push' }; }
  else if (ctl.type === 'switch') {
    var on = !ctl.value;
    text = (on ? 'Switch ON' : 'Switch OFF') + ' the ' + ctl.label + '!'; want = { kind: 'switch', to: on };
  } else {
    var to; do { to = rng.range(1, 3); } while (to === ctl.value);
    text = 'Set ' + ctl.label + ' to ' + to + '!'; want = { kind: 'dial', to: to };
  }
  s.rng = rng.state();
  var ms = meltdownLimit(s.level) * 1000;
  s.orderSeq += 1;
  s.orders[pid] = { n: s.orderSeq, controlId: ctl.id, want: want, text: text, ms: ms, deadline: now + ms };
}

function meltdownAct(s, from, msg, now) {
  // apply the physical action to the control
  var ctl = meltdownControl(s, from, msg.control);
  if (ctl.type === 'switch' || ctl.type === 'dial') ctl.value = msg.value;
  s.actSeq += 1;

  // does it satisfy ANY outstanding order?
  for (var i = 0; i < s.order.length; i++) {
    var pid = s.order[i], o = s.orders[pid];
    if (!o || o.controlId !== ctl.id) continue;
    var w = o.want;
    var ok = (w.kind === 'push' && ctl.type === 'push')
          || (w.kind === 'switch' && ctl.value === w.to)
          || (w.kind === 'dial' && ctl.value === w.to);
    if (ok) {
      s.actions[from] += 1;
      s.progress += 1;
      s.integrity = Math.min(MELTDOWN_INTEGRITY, s.integrity + 1);
      s.banner = '✅ ' + o.text.replace('!', '') + ' — nice.';
      // Who flipped what, and did it work: the flipper's own phone needs this
      // to answer their tap, and it's the only place that attribution exists.
      s.lastAct = { pid: from, control: ctl.id, ok: true, n: s.actSeq };
      if (s.progress >= MELTDOWN_GOAL) meltdownLevelUp(s, now);
      else meltdownOrderFor(s, pid, now);
      return s;
    }
  }
  // wrong action: small penalty (and, at last, a NO for the person who flipped)
  s.lastAct = { pid: from, control: ctl.id, ok: false, n: s.actSeq };
  s.integrity -= 2;
  if (s.integrity <= 0) s.phase = 'over';
  return s;
}

function meltdownLevelUp(s, now) {
  s.level += 1; s.progress = 0;
  s.banner = '⬆️ LEVEL ' + s.level + ' — faster!';
  // Every order is reissued at the new, shorter limit — not just the one just done.
  s.order.forEach(function (pid) { meltdownOrderFor(s, pid, now); });
}
