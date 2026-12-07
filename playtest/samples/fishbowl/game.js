/* FISHBOWL — the classic party game, phones instead of paper slips.
   Everyone secretly drops AS MANY phrases as they like into the bowl (a live
   shared counter shows the bowl filling up); teams then alternate 60-second
   turns across three rounds with the SAME phrases:
   1) Describe it  2) One word  3) Act it out.
   Uses the shell's team support (Table.teams). Host authoritative. */

function createGame(Table, root) {
  const MY = Table.me.id;
  const MAX_PHRASES_PER_PLAYER = 25;   // sanity cap, not a target
  const TURN_SECONDS = 60;
  const ROUNDS = [
    { name:'Describe it!',  hint:'Say anything except the words on the card.' },
    { name:'One word only!', hint:'A single word. Choose wisely.' },
    { name:'Act it out!',    hint:'No words, no sounds. Charades!' },
  ];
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
  let G = null;

  // Seeded from the table: the deal replays exactly under `--seed`, which is what makes
  // a fuzz failure something you can look at rather than a rumour.
  const rng = FR.rng(Table.seed);
  const shuffle = a => rng.shuffle(a);

  // ---------- host ----------
  function initGame(players) {
    clock.start();
    const teams = Table.teams.filter(t => t.playerIds.length > 0);
    G = {
      phase:'entry', names:{}, emojis:{},
      teams: teams.map(t => ({ id:t.id, name:t.name, color:t.color, playerIds:t.playerIds.slice(), score:0, giverIdx:0 })),
      seats: players.map(p => p.id),   // the roster FR.host checks senders against
      done:{}, counts:{}, phrases:[],
      round:0, teamIdx:0, bowl:[], current:null, secondsLeft:null,
    };
    players.forEach(p => { G.names[p.id]=p.name; G.emojis[p.id]=p.emoji; G.done[p.id]=false; G.counts[p.id]=0; });
    G.banner = 'Fill the bowl!';
  }

  function everyoneDone(){ return Object.values(G.done).every(Boolean); }
  function currentTeam(){ return G.teams[G.teamIdx % G.teams.length]; }
  function currentGiver(){ const t=currentTeam(); return t.playerIds[t.giverIdx % t.playerIds.length]; }

  function startRound() {
    G.bowl = shuffle(G.phrases.map((_,i)=>i));
    G.phase = 'turnReady';
  }
  function beginTurn() {
    G.phase = 'turn';
    G.current = G.bowl[0];
    // The clock counts down on the host's timers, not on Date.now() deltas: timers
    // freeze while the table is paused, so a wall-clock deadline would silently eat
    // the guesser's remaining seconds the moment somebody's phone drops.
    G.secondsLeft = TURN_SECONDS;
    G.turnEnds = clock.deadlineIn(TURN_SECONDS);
    timer.after('turn', TURN_SECONDS*1000, () => { endTurn(); syncAll(); });
    timer.every('turnTick', 1000, () => { G.secondsLeft = Math.max(0, G.secondsLeft - 1); });
  }
  function endTurn() {
    timer.cancel('turn');
    timer.cancel('turnTick');
    G.secondsLeft = null;
    const t = currentTeam();
    t.giverIdx++;
    G.teamIdx++;
    G.current = null;
    G.phase = G.bowl.length ? 'turnReady' : 'roundOver';
  }
  function got() {
    currentTeam().score++;
    G.bowl.shift();
    if (!G.bowl.length) { endTurn(); return; }        // bowl empty ends round (and turn)
    G.current = G.bowl[0];
  }
  function skip() {
    if (G.bowl.length < 2) return;                    // nothing to swap to
    G.bowl.push(G.bowl.shift());
    G.current = G.bowl[0];
  }
  function nextRoundOrEnd() {
    if (G.round + 1 >= ROUNDS.length) {
      const ranked = G.teams.slice().sort((a,b)=>b.score-a.score);
      G.phase='gameOver';
      timer.cancelAll();          // nothing may tick under the results screen
      Table.endGame({
        winnerId: ranked[0].id,
        title: ranked[0].score===ranked[1]?.score ? 'It’s a tie!' : undefined,
        standings: ranked.map(t => ({ teamId:t.id, score:t.score })),
      });
      return;
    }
    G.round++; startRound();
  }

  // The move space, declared.
  //
  // FISHBOWL is the awkward one: its first phase is free TEXT, which no bot can invent
  // and no `options` should pretend to enumerate. So the split is honest — everything
  // that is a choice is declared here, and the one thing that is authorship (the phrase
  // itself) is supplied by the bundle's bot.mjs when the harness plays it.
  const timer = FR.timers();
  // The turn countdown is anchored to the host's clock (FR.clock): the state
  // carries `now` and the turn's end in that time, so a phone rebuilt from
  // its history shows the same seconds as one that never dropped.
  const clock = FR.clock(Table.isHost ? timer : null);
  const isGiver = (ctx) => ctx.from === currentGiver();
  let table = null;
  function buildTable() {
    return FR.host({
      state: G, timers: timer, hostId: MY,
      players: G.seats,   // so a stale or unseated id can't send anything
      phase: () => G.phase,
      publish: syncAll,
      intents: {
        // Free text: playable, but not enumerable. Hidden from legalMoves on purpose.
        addPhrase: { hidden: true, phase: 'entry',
          when: (ctx) => !G.done[ctx.from] && G.counts[ctx.from] < MAX_PHRASES_PER_PLAYER,
          run: (ctx) => {
            const phrase = String(ctx.msg.phrase||'').trim().slice(0, 40);
            if (!phrase) return;
            G.phrases.push(phrase);
            G.counts[ctx.from]++;
          } },
        doneEntry: { phase: 'entry',
          when: (ctx) => G.counts[ctx.from] > 0 && !G.done[ctx.from],
          run: (ctx) => {
            G.done[ctx.from] = true;
            if (everyoneDone()) { G.phrases = shuffle(G.phrases); startRound(); }
          } },
        begin: { phase: 'turnReady', when: isGiver, run: () => beginTurn() },
        got:   { phase: 'turn',      when: isGiver, run: () => got() },
        skip:  { phase: 'turn',      when: isGiver, run: () => skip() },
        next:  { host: true, phase: 'roundOver', run: () => nextRoundOrEnd() }
      }
    });
  }

  function publicState() {
    return {
      phase:G.phase, round:G.round, roundName:ROUNDS[G.round].name, roundHint:ROUNDS[G.round].hint,
      names:G.names, emojis:G.emojis,
      teams: G.teams.map(t => ({ id:t.id, name:t.name, color:t.color, score:t.score })),
      totalPhrases: G.phrases.length,
      counts: {...G.counts},
      dones: {...G.done},
      writing: Object.keys(G.done).filter(id => !G.done[id]),
      activeTeamId: (G.phase==='turnReady'||G.phase==='turn') ? currentTeam().id : null,
      giver: (G.phase==='turnReady'||G.phase==='turn') ? currentGiver() : null,
      bowlLeft: G.bowl.length,
      now: clock.now(),
      turnEnds: G.phase==='turn' ? G.turnEnds : null,
      secondsLeft: G.phase==='turn' ? G.secondsLeft : null,
      canSkip: G.bowl.length >= 2,
    };
  }
  function syncAll() {
    const s = publicState();
    clock.see(s);
    Table.broadcast({ t:'state', s });
    // the current phrase goes ONLY to the giver
    if (G.phase === 'turn' && G.current != null) {
      const phrase = G.phrases[G.current];
      if (currentGiver() === MY) { view = {...s, phrase}; startLocalTimer(); render(); return; }
      Table.sendTo(currentGiver(), { t:'phrase', phrase, secondsLeft: s.secondsLeft, turnEnds: G.turnEnds });
    }
    view = s; startLocalTimer(); render();
  }

  // ---------- wiring ----------
  if (Table.isHost) {
    Table.onStart(players => { initGame(players); table = buildTable(); syncAll(); });
    Table.onMessage((from, msg) => { if (table) table.handle(from, msg); });
  } else {
    Table.onStart(() => { view=null; render(); });
    Table.onMessage((_f, msg) => {
      if (msg.t === 'state') { view = msg.s; clock.see(msg.s); startLocalTimer(); render(); }
      else if (msg.t === 'phrase') { view = {...view, phrase: msg.phrase, turnEnds: msg.turnEnds ?? view?.turnEnds}; startLocalTimer(); render(); }
    });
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
    if (view.turnEnds != null) return Math.max(0, Math.ceil(clock.left(view.turnEnds)));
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
      const mine = v.teams.find(t => (t.playerIds || []).includes(MY));
      const scoredTeam = v.activeTeamId;
      feel(mine && mine.id === scoredTeam ? 'win' : 'gain');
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

  render();
}
