/* TEMPO — a tap-to-the-beat rhythm blitz. Works solo or with up to 6 phones.
   Each phone runs the same seeded 60-second track (accelerating beat) with a
   WebAudio metronome; tap the ring exactly on the beat. Perfect = 100, Good =
   50, Miss = combo-break. Scores stream to the host; results at the end.
   The audio + judging is all local (no network latency in the loop). */

function createGame(Table, root) {
  const MY = Table.me.id;
  const TRACK_SECONDS = TEMPO_TRACK_SECONDS;

  let view = null;         // shared: phase + live scores (the core's public view)
  let run = null;          // local run state {seed, beats:[times], idx, score, combo, best, timer, audio}

  /// Game-feel shim, so a bundle still runs on a harness that predates
  /// Table.feel (and in a plain browser).
  const feel = (ev, o) => { if (Table.feel) Table.feel(ev, o); };
  const haptic = (s) => { if (Table.haptic) Table.haptic(s); };

  // ---------- deterministic track from a shared seed ----------
  // FR.rng, not a hand-rolled LCG: one seeded RNG for the whole dev kit, so a
  // replayed seed means the same thing in every game.
  function buildBeats(seed) {
    // accelerating beat: 92 -> 168 BPM over 60s, with occasional double-taps
    const rand = FR.rng(seed);
    const beats = [];
    let t = 2.0;                       // lead-in
    while (t < TRACK_SECONDS) {
      const progress = t / TRACK_SECONDS;
      const bpm = 92 + progress * 76;
      const interval = 60 / bpm;
      beats.push(t);
      if (progress > 0.4 && rand() < 0.18) beats.push(t + interval/2);   // syncopation!
      t += interval;
    }
    return beats.sort((a,b)=>a-b);
  }

  // ---------- rules: TEMPO_CORE, below — pure, so harness/explore.mjs walks every state ----------
  // The shell runs the core: it routes intents, sends each phone the public state and
  // ends the game when the core says it's over. Judging stays on each phone.
  FR.mountGame(TEMPO_CORE, Table, {
    onWaiting: () => { view = null; render(); },
    onState: pub => onState(pub)
  });
  function onState(s) {
    const wasPlaying = view && view.phase === 'playing';
    view = s;
    if (s.phase === 'playing') {
      // during play, DON'T rebuild the DOM (it would kill the ring + tap zone):
      // just refresh the live score strip — unless the local run just changed.
      if (followHost(s) || !wasPlaying) render(); else updateScoreStrip();
      return;
    }
    render();
  }
  /// Start the local run — or catch it up. A phone rebuilt from the history (iOS
  /// killed the app) is handed every state in one burst, so the FIRST playing state
  /// it sees is the one from when the track started. Each later one may know more:
  /// how far into the track this phone had got and what it had scored (`at`/`scores`,
  /// streamed by the phone that died), or that it had already finished. Starting only
  /// on that first state restarted the track at zero, and a finished player was
  /// handed a second track. Returns true when the run changed.
  function followHost(s) {
    const at = (s.at && s.at[MY]) || 0, score = (s.scores && s.scores[MY]) || 0;
    if (s.finished && s.finished[MY]) {
      if (run && run.over) return false;
      if (run) cancelAnimationFrame(run.raf);
      run = { over:true, score, combo:0 };
      return true;
    }
    // A live phone is always at or past the position it reported itself.
    if (!run || (!run.over && at > trackTime() + 0.5)) {
      startRun(s.seed, at, score);
      return true;
    }
    return false;
  }
  function rankedOrder(v) {
    return v.order.slice().sort((a, b) =>
      ((v.scores[b] || 0) - (v.scores[a] || 0)) || (v.order.indexOf(a) - v.order.indexOf(b)));
  }
  function updateScoreStrip() {
    const el = root.querySelector('.scores');
    if (!el || !view) return;
    el.innerHTML = rankedOrder(view).map(id =>
      `<span class="sc">${view.emojis[id]} <b>${view.scores[id]||0}</b>${view.finished[id]?' ✓':''}</span>`).join('');
  }

  // ---------- local run (audio + judging) ----------
  /// iOS WKWebView creates an AudioContext in the `suspended` state and only
  /// honours resume() from inside a user gesture. startRun() runs from a state
  /// broadcast, NOT a tap — which is why the metronome was silent on device.
  /// So the context is created and unlocked on the first real touch instead.
  let sharedAudio = null;
  function unlockAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!sharedAudio) sharedAudio = new AC();
    if (sharedAudio.state === 'suspended') sharedAudio.resume();
    return sharedAudio;
  }

  /// Seconds into the local track. `start` is kept in milliseconds, as performance.now()
  /// reads: kept in seconds, adding a pause's length to it moved where `at` rounded, and
  /// a paused table streamed 4.03 where the same game unpaused said 4.02.
  function trackTime() { return (performance.now() - run.start) / 1000; }
  function startRun(seed, resumeAt, resumeScore) {
    if (run) cancelAnimationFrame(run.raf);
    const audio = unlockAudio();          // already unlocked by the tap that got us here
    const at = resumeAt || 0;
    const beats = buildBeats(seed);
    // Resuming: skip every beat already behind us, so they don't all expire as misses.
    let idx = 0;
    while (at > 0 && idx < beats.length && beats[idx] <= at + 0.25) idx++;
    run = { beats, idx, score:resumeScore || 0, combo:0, best:0, hits:0,
            start: performance.now() + 150 - Math.round(at*1000), audio, lastSent:at, over:false,
            lastFeel:0, lastCount:null };
    scheduleLoop();
  }

  /// The judging loop runs on requestAnimationFrame, which the pause shim does NOT
  /// freeze — so without this, a paused table kept the track running: beats expired
  /// as misses and the run could finish while everyone was staring at a pause screen.
  /// Shift the track's start by however long the pause lasted, and the beat you were
  /// about to tap is still ahead of you when play resumes.
  let pausedAt = null;
  Table.onPause(() => { pausedAt = performance.now(); });
  Table.onResume(() => {
    if (run && pausedAt != null) run.start += performance.now() - pausedAt;
    pausedAt = null;
  });
  function beep(when, freq, dur=0.07, gain=0.25) {
    const a = run.audio; if (!a) return;
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = freq; o.type = 'square';
    g.gain.setValueAtTime(gain, when); g.gain.exponentialRampToValueAtTime(0.001, when+dur);
    o.connect(g); g.connect(a.destination);
    o.start(when); o.stop(when+dur);
  }
  function scheduleLoop() {
    if (!run || run.over) return;
    // Paused: keep the frame loop alive but judge nothing and send nothing.
    if (Table.isPaused) { run.raf = requestAnimationFrame(scheduleLoop); return; }
    const nowS = trackTime();
    // schedule metronome beeps just ahead
    if (run.audio) {
      const ctxNow = run.audio.currentTime;
      run.beats.forEach((b,i) => {
        const dt = b - nowS;
        if (dt > 0 && dt < 0.3 && !run['b'+i]) { run['b'+i] = true; beep(ctxNow+dt, 660); }
      });
    }
    // expire beats we never tapped
    while (run.idx < run.beats.length && nowS > run.beats[run.idx] + 0.25) {
      run.combo = 0; run.idx++;
      showVerdict('miss', 'MISS');
    }
    // animate the closing ring toward the next beat
    const next = run.beats[run.idx];
    if (next != null) {
      const dt = next - nowS;
      const pulse = root.querySelector('.pulse');
      if (pulse && dt > 0 && dt < 0.6 && !pulse.classList.contains('animate')) {
        pulse.style.setProperty('--beatms', Math.round(dt*1000)+'ms');
        pulse.classList.add('animate');
        pulse.onanimationend = () => pulse.classList.remove('animate');
      }
    }
    // stream score to host once per second
    if (nowS - run.lastSent > 1) { run.lastSent = nowS; Table.send({ t:'score', score:run.score, at:Math.round(nowS*100)/100 }); }
    // last three seconds of the track — keyed on the whole second, so it can't
    // fire per frame the way anything else in this loop would
    const left = TRACK_SECONDS - nowS;
    if (left > 0 && left <= 3) {
      const whole = Math.ceil(left);
      if (whole !== run.lastCount) { run.lastCount = whole; feel('countdown'); }
    }
    if (nowS >= TRACK_SECONDS) { finishRun(); return; }
    run.raf = requestAnimationFrame(scheduleLoop);
  }
  function tap() {
    if (!run || run.over || Table.isPaused) return;
    const nowS = trackTime();
    const next = run.beats[run.idx];
    if (next == null) return;
    const err = Math.abs(nowS - next);
    if (err <= 0.08) { run.score += 100; run.combo++; run.hits++; showVerdict('perfect','PERFECT'); beepNow(990); run.idx++; }
    else if (err <= 0.2) { run.score += 50; run.combo++; run.hits++; showVerdict('good','GOOD'); beepNow(770); run.idx++; }
    else if (nowS < next - 0.2) { run.combo = 0; showVerdict('miss','EARLY'); beepNow(220); }
    run.best = Math.max(run.best, run.combo);
    run.score += run.combo >= 5 ? 10 : 0;    // combo bonus drip
    updateHud();
  }
  function beepNow(freq){ if (run.audio) beep(run.audio.currentTime, freq, 0.05, 0.2); }
  function finishRun() {
    run.over = true;
    cancelAnimationFrame(run.raf);
    Table.send({ t:'done', score:run.score });
    showVerdict('good','DONE!');
  }
  function showVerdict(cls, text) {
    const v = root.querySelector('.verdict');
    if (!v) return;
    v.textContent = text; v.className = 'verdict show '+cls;
    v.onanimationend = () => v.classList.remove('show');
    feelVerdict(cls, text);
    updateHud();
  }
  /// Judging is entirely local here, so "once per event" is just "once per
  /// verdict" — no seen*/prev* bookkeeping needed. The one hazard is the expiry
  /// loop in scheduleLoop(): it runs on requestAnimationFrame, which the pause
  /// shim does NOT freeze, so a stalled frame can retire several beats at once.
  /// The 110ms floor turns that into one buzz instead of five.
  /// Sound stays with the game's own WebAudio beeps — a shell ding layered over
  /// the metronome muddies the beat — so these are haptic-only, and the
  /// PERFECT/GOOD split rides `mine` for intensity (in a solo-judged game that
  /// is the only meaningful weighting left).
  function feelVerdict(cls, text) {
    if (!run) return;
    const now = performance.now();
    if (now - (run.lastFeel || 0) < 110) return;
    run.lastFeel = now;
    if (text === 'DONE!')         feel('win',     { el:'.ring', mine:true });
    else if (cls === 'perfect')   feel('gain',    { mine:true });
    else if (cls === 'good')      feel('gain');
    // A miss keeps blocked's shake and buzz, but not its haptic: `warning` is a
    // half-second multi-pulse pattern, and a run of missed beats issues them
    // faster than that, so each one cancels the last and you feel almost nothing.
    // A single crisp impact repeats cleanly at beat speed.
    else { feel('blocked', { el:'.ring', mine:true, quiet:true }); haptic('rigid'); }
  }
  function updateHud() {
    const c = root.querySelector('.combo');
    if (c && run) c.innerHTML = 'score <b>'+run.score+'</b> · combo <b>'+run.combo+'</b>';
  }

  // ---------- rendering ----------
  const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));

  function render() {
    if (!view) { root.innerHTML = '<div class="big"><span class="wait">Tuning up…</span></div>'; return; }
    const v = view;
    let h = `<div class="hdr"><span class="brand">TEMPO</span><span class="sub">60-second track</span></div>`;
    h += `<div class="scores">` + rankedOrder(v).map(id =>
      `<span class="sc">${v.emojis[id]} <b>${v.scores[id]||0}</b>${v.finished[id]?' ✓':''}</span>`).join('') + `</div>`;

    if (v.phase === 'ready') {
      h += `<div class="big"><div class="icon">🎵</div>
        <div class="hint">Tap anywhere <b>exactly on the beat</b>. The ring closes in on each pulse —
        tap when it lands. The track speeds up… and watch for double-beats.</div>`;
      h += Table.isHost
        ? `<button class="primary" id="go">Drop the beat</button>`
        : `<div class="wait">Waiting for the host to start…</div>`;
      h += `</div>`;
    } else if (v.phase === 'playing') {
      h += `<div class="stage">
        <div class="verdict"></div>
        <div class="ring"><div class="pulse"></div><span class="beatnum">♪</span></div>
        <div class="combo">score <b>0</b> · combo <b>0</b></div>
        <div class="tapzone" id="tap"></div>
      </div>`;
      if (run && run.over) h += `<div class="wait">Waiting for everyone to finish…</div>`;
    }

    root.innerHTML = h;
    const go = root.querySelector('#go');
    // Unlock audio HERE — this is a genuine user gesture, the only moment iOS
    // will let us start an AudioContext. Do it before the round exists.
    if (go) go.onclick = () => { unlockAudio(); Table.send({ t:'go' }); };
    const tz = root.querySelector('#tap');
    if (tz) {
      tz.addEventListener('pointerdown', tap, { passive:true });
      updateHud();
    }
  }

  render();
}

/* ====================================================================== *
 * TEMPO — the rules, as a pure core.
 *
 * TEMPO is unusual: the real play is TAPPING TO A BEAT on your own device, which is
 * a timing skill and not a discrete choice — so the only host-visible moves are
 * "start the track", "here's my running score" and "I'm finished". The host has no
 * clock of its own: each phone's track runs out and reports `done` by itself.
 *
 * Plain data in, plain data out: no Table, no DOM, no clock. The seed is carried in
 * the state so every phone (and every rebuilt phone) builds the same track from it.
 * ====================================================================== */
var TEMPO_TRACK_SECONDS = 60;

var TEMPO_CORE = FR.defineGame({
  id: 'tempo',

  init: function (players, seed) {
    var s = { phase: 'ready', seed: seed >>> 0, order: [], names: {}, emojis: {},
              scores: {}, finished: {}, at: {} };
    players.forEach(function (p) {
      s.order.push(p.id); s.names[p.id] = p.name; s.emojis[p.id] = p.emoji;
      s.scores[p.id] = 0; s.finished[p.id] = false;
    });
    return s;
  },

  phase: function (s) { return s.phase; },
  players: function (s) { return s.order; },

  intents: {
    go: { host: true, phase: 'ready', step: function (ctx) { ctx.state.phase = 'playing'; } },
    // A running score is a stream, not a choice — playable, but nothing to enumerate.
    // A TEMPO score only ever goes up, so the host keeps the best it has heard.
    // Taking the latest instead let a phone that reloaded mid-track — back from the
    // lock screen, its run restarted at zero — wipe out everything it had scored.
    // `at` is where in the track that score was made, so a reloaded phone can pick
    // the same track up at the same beat rather than start a fresh 60 seconds.
    score: { hidden: true, phase: 'playing',
             step: function (ctx) {
               var s = ctx.state;
               s.scores[ctx.from] = Math.max(s.scores[ctx.from] || 0, tempoPoints(ctx.msg.score));
               var at = Number(ctx.msg.at);
               if (isFinite(at)) s.at[ctx.from] = Math.max(s.at[ctx.from] || 0, Math.min(TEMPO_TRACK_SECONDS, at));
             } },
    done: { phase: 'playing',
            when: function (ctx) { return !ctx.state.finished[ctx.from]; },
            options: function () { return [{ score: 0 }]; },   // a bot finishes; a human finishes better
            step: function (ctx) {
              var s = ctx.state;
              s.scores[ctx.from] = Math.max(s.scores[ctx.from] || 0, tempoPoints(ctx.msg.score));
              s.finished[ctx.from] = true;
              if (s.order.every(function (id) { return s.finished[id]; })) s.phase = 'over';
            } }
  },

  publicView: function (s) {
    return { phase: s.phase, seed: s.seed, names: s.names, emojis: s.emojis, order: s.order,
             scores: s.scores, finished: s.finished, at: s.at };
  },

  terminal: function (s) {
    if (s.phase !== 'over') return null;
    var r = FR.standings.byScore(s.scores);
    return { winnerId: r.winnerId, standings: r.standings };
  }
});

/** A reported score as points: a finite, non-negative number, else 0. A string like
 *  "1e999" reads as Infinity, which no wire can carry (it broadcasts as null). */
function tempoPoints(v) {
  var n = Number(v);
  return isFinite(n) && n > 0 ? n : 0;
}
