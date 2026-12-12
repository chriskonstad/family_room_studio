/* FISHBOWL — the classic party game, phones instead of paper slips.
   Everyone secretly drops AS MANY phrases as they like into the bowl (a live
   shared counter shows the bowl filling up); teams then alternate 60-second
   turns across three rounds with the SAME phrases:
   1) Describe it  2) One word  3) Act it out.
   Uses the shell's team support (Table.teams). Host authoritative. */

function createGame(Table, root) {
  const MY = Table.me.id;
  const TURN_SECONDS = FISHBOWL_TURN_SECONDS;
  let view = null;
  let myEntryDone = false;
  let myAdded = 0;            // phrases I've dropped in (local echo)
  let lastPhase = null;       // to patch (not rebuild) the entry screen on updates
  // (no device-local deadline: the countdown reads the host's clock via FR.clock,
  // so a rebuilt phone shows the same seconds as one that never dropped)
  let tick = null;
  let lastSpokenSecond = null;  // so the countdown beeps once per second, not per tick
  let seenScore = null;         // team scores last render, for the point/skip cues

  /// Semantic feedback via the shared runtime, guarded for older harnesses.
  function feel(event, opts) {
    try { if (Table.feel) Table.feel(event, opts || {}); } catch (e) {}
  }
  /// Raw pass-through for the two cues that are NOT game events: the per-second
  /// countdown tick and the instant local confirm of your own tap.
  function raw(haptic, sound) {
    try { if (haptic && Table.haptic) Table.haptic(haptic); } catch (e) {}
    try { if (sound && Table.sound) Table.sound(sound); } catch (e) {}
  }

  // While someone is typing a phrase, other players' adds must NOT rebuild the
  // DOM (it would wipe the input) — patch just the counters in place.
  function patchEntryCounters() {
    const v = view;
    const bowl = root.querySelector('#bowlcount');
    if (bowl) bowl.textContent = v.totalPhrases;
    const mine = root.querySelector('#minecount');
    if (mine) mine.textContent = 'You’ve added ' + (v.counts[MY] ?? myAdded);
    const wait = root.querySelector('#writingline');
    if (wait) wait.innerHTML = writingLine();
    const done = root.querySelector('#doneEntry');
    if (done && myAdded > 0) done.disabled = false;
  }
  function writingLine() {
    const v = view;
    const writing = (v.writing||[]).map(id => (v.emojis[id]||'') + ' ' + esc(v.names[id]||''));
    return writing.length
      ? 'still writing: ' + writing.join(' · ')
      : 'everyone’s done!';
  }

  function startLocalTimer() {
    clearInterval(tick);
    tick = setInterval(() => {
      if (!view || view.phase !== 'turn') { clearInterval(tick); return; }
      renderTimerOnly();
    }, 200);
  }

  // ---------- rendering ----------
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  const rankedTeams = () => {
    const idx = Object.fromEntries(view.teams.map((t, i) => [t.id, i]));
    return view.teams.slice().sort((a, b) => ((b.score || 0) - (a.score || 0)) || (idx[a.id] - idx[b.id]));
  };
  const teamBar = () => `<div class="scorebar">` + rankedTeams().map(t =>
    `<div class="tscore ${t.id===view.activeTeamId?'active':''}" style="background:${t.color}">
      <span class="n">${esc(t.name.replace(' Team',''))}</span><span class="s">${t.score}</span></div>`).join('') + `</div>`;

  function secondsNow() {
    if (view.turnEnds != null && clock) return Math.max(0, Math.ceil(clock.left(view.turnEnds)));
    return view.secondsLeft ?? 0;
  }
  function renderTimerOnly() {
    const bar = root.querySelector('.timer i'); const num = root.querySelector('.timenum');
    if (!bar || !num) return;
    const s = secondsNow();
    num.textContent = s;
    bar.style.width = (s/TURN_SECONDS*100) + '%';
    root.querySelector('.timer').classList.toggle('low', s <= 10);

    // Audible countdown for the LAST 10 SECONDS, on the giver's phone only.
    // They're looking at their teammates, not the screen — the clock has to
    // reach them by ear. One beep per second, and a chime when time is up.
    if (view && view.giver === MY && s !== lastSpokenSecond) {
      if (s > 0 && s <= 10) feel('countdown', { mine: s <= 3 });
      else if (s === 0 && lastSpokenSecond === 1) feel('blocked', { mine: true });
      lastSpokenSecond = s;
    }
  }

  function render() {
    if (!view) { root.innerHTML = '<div class="big"><span class="wait">Filling the bowl…</span></div>'; return; }
    const v = view;

    // What the host says about me wins over what this page remembers: a page rebuilt
    // from the history never saw its own taps, so it came back to the writing form
    // after "I'm done" (every button on it refused) with "I'm done" greyed out.
    if (v.dones && v.dones[MY] && !myEntryDone) { myEntryDone = true; lastPhase = null; }
    if (v.counts && (v.counts[MY] || 0) > myAdded) myAdded = v.counts[MY];

    // in-place patch while typing (see patchEntryCounters)
    if (v.phase === 'entry' && lastPhase === 'entry') { patchEntryCounters(); return; }
    lastPhase = v.phase;

    // Got it / skipped: the giver has their eyes on the room, so confirm the
    // outcome by ear. A point is a rising ding for the whole team; a skip is a
    // flat buzz on the giver's phone only (nobody else needs to hear it).
    const scoreSig = v.teams.map(t => t.id + ':' + t.score).join('|');
    if (seenScore !== null && scoreSig !== seenScore) {
      // (The public teams carry no rosters; the shell tells each phone its own team.)
      const scoredTeam = v.activeTeamId;
      feel(Table.me.teamId != null && Table.me.teamId === scoredTeam ? 'win' : 'gain');
    }
    seenScore = scoreSig;

    let h = `<div class="hdr"><span class="brand">FISHBOWL</span>
      <span class="sub">Round ${v.round+1}/3 · ${esc(v.roundName)}</span></div>` + teamBar();

    if (v.phase === 'entry') {
      h += `<div class="big">
        <div class="bowlbig">🐟 <b id="bowlcount">${v.totalPhrases}</b></div>
        <div class="hint" style="margin-top:-8px">phrases in the bowl</div>`;
      if (!myEntryDone) {
        h += `<div class="hint">Drop in <b>as many words or phrases as you like</b> — movies,
            people, inside jokes. The whole bowl gets guessed in all three rounds.</div>
          <div class="entrywrap">
            <input type="text" id="ph" placeholder="e.g. Moonwalk" maxlength="40" autocomplete="off">
            <button class="primary" id="addPhrase" style="width:100%">Drop it in the bowl</button>
            <button id="doneEntry" style="width:100%;margin-top:8px" ${myAdded===0?'disabled':''}>I'm done writing</button>
          </div>
          <div class="wait" id="minecount">You’ve added ${v.counts[MY] ?? myAdded}</div>`;
      } else {
        h += `<div class="hint">You’re done — the bowl is still filling…</div>
          <div class="wait" id="minecount">You’ve added ${v.counts[MY] ?? myAdded}</div>`;
      }
      h += `<div class="wait" id="writingline">${writingLine()}</div></div>`;
    }
    else if (v.phase === 'turnReady') {
      const giverMe = v.giver === MY;
      const t = v.teams.find(x=>x.id===v.activeTeamId);
      h += `<div class="roundlbl"><b>${esc(v.roundName)}</b> — ${esc(v.roundHint)} · ${v.bowlLeft} left in the bowl</div>
        <div class="big">
        <div class="fish">${v.emojis[v.giver]||'🐟'}</div>
        <div class="hint"><b style="color:${t.color}">${esc(t.name)}</b> up next.<br>
          <b>${esc(v.names[v.giver]||'')}</b> gives the clues.</div>`;
      h += giverMe
        ? `<button class="primary" id="begin" style="width:100%;max-width:340px">Start my 60 seconds</button>`
        : `<div class="wait">Waiting for ${esc(v.names[v.giver]||'')} to start…</div>`;
      h += `</div>`;
    }
    else if (v.phase === 'turn') {
      const giverMe = v.giver === MY;
      const t = v.teams.find(x=>x.id===v.activeTeamId);
      const onTeam = Table.me.teamId === v.activeTeamId;
      const s = secondsNow();
      h += `<div class="big">
        <div class="timenum">${s}</div>
        <div class="timer ${s<=10?'low':''}"><i style="width:${s/TURN_SECONDS*100}%"></i></div>`;
      if (giverMe) {
        h += `<div class="phrasecard">${esc(v.phrase||'…')}</div>
          <div class="btnrow">
            <button class="good" id="got">Got it ✓</button>
            <button id="skip" ${v.canSkip?'':'disabled'}>Skip ↻</button>
          </div>
          <div class="hint">${esc(v.roundHint)}</div>`;
      } else if (onTeam) {
        h += `<div class="phrasecard">🗣️</div><div class="hint"><b style="color:${t.color}">Your team is up!</b><br>Shout your guesses at ${esc(v.names[v.giver]||'')}!</div>`;
      } else {
        h += `<div class="phrasecard">🤫</div><div class="hint">${esc(t.name)} is guessing.<br>No helping!</div>`;
      }
      h += `<div class="wait">${v.bowlLeft} left in the bowl</div></div>`;
    }
    else if (v.phase === 'roundOver') {
      h += `<div class="big"><div class="fish">🎉</div>
        <div class="hint"><b>${esc(v.roundName)}</b> complete — the bowl is empty!</div>`;
      h += Table.isHost
        ? `<button class="primary" id="next" style="width:100%;max-width:340px">${v.round+1>=3?'Final results':'Next round'}</button>`
        : `<div class="wait">Waiting for the host…</div>`;
      h += `</div>`;
    }

    root.innerHTML = h;
    const addBtn = root.querySelector('#addPhrase');
    if (addBtn) {
      const input = root.querySelector('#ph');
      const add = () => {
        const phrase = input.value.trim();
        if (!phrase) return;
        myAdded++;
        Table.send({ t:'addPhrase', phrase });
        input.value = '';
        input.focus();
        const mine = root.querySelector('#minecount');
        if (mine) mine.textContent = 'You’ve added ' + myAdded;   // instant local echo
        const done = root.querySelector('#doneEntry');
        if (done) done.disabled = false;
      };
      addBtn.onclick = add;
      input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    }
    const doneBtn = root.querySelector('#doneEntry');
    if (doneBtn) doneBtn.onclick = () => {
      if (myAdded === 0) return;
      myEntryDone = true;
      lastPhase = null;               // force a full re-render into the waiting view
      Table.send({ t:'doneEntry' });
      render();
    };
    const b = root.querySelector('#begin'); if (b) b.onclick = () => Table.send({ t:'begin' });
    // Local echo on the giver's own taps — instant, before the host round-trip.
    const g = root.querySelector('#got');
    if (g) g.onclick = () => { raw('medium', null); Table.send({ t:'got' }); };
    const k = root.querySelector('#skip');
    if (k) k.onclick = () => { feel('blocked'); Table.send({ t:'skip' }); };
    const n = root.querySelector('#next');  if (n) n.onclick = () => Table.send({ t:'next' });
  }

  // ---------- rules: FISHBOWL_CORE, below — pure, so harness/explore.mjs walks its states ----------
  // The shell runs the core: it routes intents, arms the timers the core declares,
  // sends each phone its views (the current phrase goes ONLY to the giver, as their
  // private view) and ends the game when the core says it's over.
  let clock = null;   // the host's game clock, as this phone last saw it (FR.clock)
  FR.mountGame(FISHBOWL_CORE, Table, {
    onWaiting: (ctx) => { clock = ctx.clock; view = null; render(); },
    onState: (pub, priv, ctx) => {
      clock = ctx.clock;
      const next = Object.assign({}, pub, { phrase: priv ? priv.phrase : undefined });
      // A second's tick moves only the clock: don't rebuild the buttons under the
      // giver's thumb for it — the countdown redraws itself (renderTimerOnly).
      const tickOnly = view && sameButClock(view, next);
      view = next;
      startLocalTimer();
      if (tickOnly) renderTimerOnly(); else render();
    }
  });
  function sameButClock(a, b) {
    const strip = v => JSON.stringify(Object.assign({}, v, { now: 0, secondsLeft: 0 }));
    return strip(a) === strip(b);
  }

  render();
}

/* ====================================================================== *
 * FISHBOWL — the rules, as a pure core.
 *
 * Plain data in, plain data out: no Table, no DOM, no clock of its own. The seeded
 * random stream lives IN the state (`rng`), so the same state and event always give
 * the same next state — which is what lets harness/explore.mjs walk its states.
 *
 * The bowl is a list of indices into `phrases`: a point is the top index leaving the
 * bowl, a skip sends it to the bottom, and every round refills the bowl with every
 * phrase. The phrase on top is the one secret — it is the giver's private view and
 * is never in the public one.
 *
 * Time is declared: during a turn the shell runs a 60s `turn` timer and a 1s `tick`
 * that counts `secondsLeft` down; `turnEnds` is the same end in the host's game time
 * (useClock), which is what a phone — even one rebuilt from its history — counts to.
 * ====================================================================== */
var FISHBOWL_TURN_SECONDS = 60;
var FISHBOWL_MAX_PHRASES = 25;   // per player: a sanity cap, not a target
var FISHBOWL_PHRASE_CHARS = 40;
var FISHBOWL_ROUNDS = [
  { name: 'Describe it!',   hint: 'Say anything except the words on the card.' },
  { name: 'One word only!', hint: 'A single word. Choose wisely.' },
  { name: 'Act it out!',    hint: 'No words, no sounds. Charades!' }
];
/* The shell's two default teams, dealt in seat order — what a table gets when the
 * core is started without the shell's team list (headless, under the explorer). */
var FISHBOWL_DEFAULT_TEAMS = [
  { id: 't0', name: 'Red Team', color: '#e0564b' },
  { id: 't1', name: 'Blue Team', color: '#4a90e0' }
];

var FISHBOWL_CORE = FR.defineGame({
  id: 'fishbowl',
  useClock: true,

  init: function (players, seed, meta) {
    var names = {}, emojis = {}, done = {}, counts = {};
    players.forEach(function (p) { names[p.id] = p.name; emojis[p.id] = p.emoji; done[p.id] = false; counts[p.id] = 0; });
    return {
      phase: 'entry', order: players.map(function (p) { return p.id; }),
      names: names, emojis: emojis,
      teams: fishbowlTeams(players, meta.teams),
      done: done, counts: counts, phrases: [],
      round: 0, teamIdx: 0, bowl: [], secondsLeft: null, turnEnds: null,
      rng: seed >>> 0
    };
  },

  phase: function (s) { return s.phase; },
  players: function (s) { return s.order; },

  intents: {
    // Free text: playable, but not enumerable — hidden from legalMoves on purpose;
    // bot.mjs (and explore.mjs's hiddenMoves) supply the phrases.
    addPhrase: {
      hidden: true, phase: 'entry',
      when: function (ctx) {
        var s = ctx.state;
        return !s.done[ctx.from] && s.counts[ctx.from] < FISHBOWL_MAX_PHRASES && !!fishbowlPhrase(ctx.msg.phrase);
      },
      step: function (ctx) {
        var s = ctx.state;
        s.phrases.push(fishbowlPhrase(ctx.msg.phrase));
        s.counts[ctx.from]++;
      }
    },
    doneEntry: {
      phase: 'entry',
      when: function (ctx) { return ctx.state.counts[ctx.from] > 0 && !ctx.state.done[ctx.from]; },
      step: function (ctx) {
        var s = ctx.state;
        s.done[ctx.from] = true;
        var all = s.order.every(function (id) { return s.done[id]; });
        if (all) {
          var r = FR.rng(s.rng);
          s.phrases = r.shuffle(s.phrases);
          s.rng = r.state();
          fishbowlStartRound(s);
        }
      }
    },
    begin: { phase: 'turnReady', when: fishbowlIsGiver, step: function (ctx) { fishbowlBeginTurn(ctx.state, ctx.now); } },
    got: {
      phase: 'turn', when: fishbowlIsGiver,
      step: function (ctx) {
        var s = ctx.state;
        fishbowlTeam(s).score++;
        s.bowl.shift();
        if (!s.bowl.length) fishbowlEndTurn(s);       // bowl empty ends the round (and the turn)
      }
    },
    // Nothing to swap to with one phrase left: the button greys out, and the host refuses it.
    skip: {
      phase: 'turn',
      when: function (ctx) { return fishbowlIsGiver(ctx) && ctx.state.bowl.length >= 2; },
      step: function (ctx) { var s = ctx.state; s.bowl.push(s.bowl.shift()); }
    },
    next: {
      host: true, phase: 'roundOver',
      step: function (ctx) {
        var s = ctx.state;
        if (s.round + 1 >= FISHBOWL_ROUNDS.length) { s.phase = 'gameOver'; return; }
        s.round++;
        fishbowlStartRound(s);
      }
    }
  },

  // The turn runs on the host's timers, never on Date.now(): a paused table freezes
  // them, so a wall-clock deadline would eat the giver's seconds while a phone is away.
  timers: function (s) {
    if (s.phase !== 'turn') return {};
    return { turn: FISHBOWL_TURN_SECONDS * 1000, tick: { key: s.secondsLeft, delayMs: 1000 } };
  },

  onTimer: function (ctx) {
    var s = ctx.state;
    if (ctx.name === 'tick') s.secondsLeft = Math.max(0, s.secondsLeft - 1);
    else if (ctx.name === 'turn') fishbowlEndTurn(s);
    return s;
  },

  publicView: function (s, meta) {
    var live = s.phase === 'turnReady' || s.phase === 'turn';
    var round = FISHBOWL_ROUNDS[s.round];
    return {
      phase: s.phase, round: s.round, roundName: round.name, roundHint: round.hint,
      names: s.names, emojis: s.emojis,
      teams: s.teams.map(function (t) { return { id: t.id, name: t.name, color: t.color, score: t.score }; }),
      totalPhrases: s.phrases.length,
      counts: s.counts,
      dones: s.done,
      writing: s.order.filter(function (id) { return !s.done[id]; }),
      activeTeamId: live ? fishbowlTeam(s).id : null,
      giver: live ? fishbowlGiver(s) : null,
      bowlLeft: s.bowl.length,
      now: meta.now,
      turnEnds: s.phase === 'turn' ? s.turnEnds : null,
      secondsLeft: s.phase === 'turn' ? s.secondsLeft : null,
      canSkip: s.bowl.length >= 2
    };
  },

  // The phrase on top of the bowl goes to the giver, and to nobody else.
  privateView: function (s, playerId) {
    if (s.phase !== 'turn' || !s.bowl.length || playerId !== fishbowlGiver(s)) return null;
    return { phrase: s.phrases[s.bowl[0]] };
  },

  terminal: function (s) {
    if (s.phase !== 'gameOver') return null;
    var ranked = s.teams.slice().sort(function (a, b) { return b.score - a.score; });
    var out = {
      winnerId: ranked[0].id,
      standings: ranked.map(function (t) { return { teamId: t.id, score: t.score }; })
    };
    if (ranked[1] && ranked[0].score === ranked[1].score) out.title = 'It’s a tie!';
    return out;
  }
});

/** The teams with anybody on them, each with its roster in seat order. */
function fishbowlTeams(players, metaTeams) {
  var list = metaTeams && metaTeams.length ? metaTeams : FISHBOWL_DEFAULT_TEAMS;
  return list.map(function (t, k) {
    var ids = t.playerIds ? t.playerIds.slice() : players.filter(function (p, i) {
      return p.teamId != null ? p.teamId === t.id : i % list.length === k;
    }).map(function (p) { return p.id; });
    return { id: t.id, name: t.name, color: t.color, playerIds: ids, score: 0, giverIdx: 0 };
  }).filter(function (t) { return t.playerIds.length > 0; });
}
/** What a typed phrase becomes in the bowl: trimmed, capped — '' if there's nothing. */
function fishbowlPhrase(raw) { return String(raw == null ? '' : raw).trim().slice(0, FISHBOWL_PHRASE_CHARS); }
function fishbowlTeam(s) { return s.teams[s.teamIdx % s.teams.length]; }
function fishbowlGiver(s) { var t = fishbowlTeam(s); return t.playerIds[t.giverIdx % t.playerIds.length]; }
function fishbowlIsGiver(ctx) { return ctx.from === fishbowlGiver(ctx.state); }

/** Every phrase back in the bowl, freshly shuffled. */
function fishbowlStartRound(s) {
  var r = FR.rng(s.rng);
  s.bowl = r.shuffle(s.phrases.map(function (_, i) { return i; }));
  s.rng = r.state();
  s.phase = 'turnReady';
}
function fishbowlBeginTurn(s, now) {
  s.phase = 'turn';
  s.secondsLeft = FISHBOWL_TURN_SECONDS;
  s.turnEnds = now + FISHBOWL_TURN_SECONDS * 1000;
}
/** The turn passes to the next team, and the team that just went rotates its giver. */
function fishbowlEndTurn(s) {
  // Both kept modulo their size: the same table position is the same state.
  var t = fishbowlTeam(s);
  t.giverIdx = (t.giverIdx + 1) % t.playerIds.length;
  s.teamIdx = (s.teamIdx + 1) % s.teams.length;
  s.secondsLeft = null;
  s.turnEnds = null;
  s.phase = s.bowl.length ? 'turnReady' : 'roundOver';
}
