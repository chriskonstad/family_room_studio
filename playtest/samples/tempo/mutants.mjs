/* Bugs TEMPO's tests must catch (node harness/mutants.mjs tempo). */
export default [
  {
    // A phone reloaded mid-track reports a restarted run's lower score; taking the
    // latest instead of the best wiped everything it had earned.
    name: 'the host takes the latest score, so a reloaded phone wipes what it had',
    file: 'game.js',
    find: "s.scores[ctx.from] = Math.max(s.scores[ctx.from] || 0, tempoPoints(ctx.msg.score));\n               var at",
    replace: "s.scores[ctx.from] = tempoPoints(ctx.msg.score);\n               var at"
  },
  {
    // Shipped in 1.1.2: the resume read `at` from the FIRST playing state a rebuilt
    // phone was handed — the one from when the track started — so it always restarted
    // the track at zero (rebuild.test.mjs).
    name: 'a phone rebuilt mid-track restarts its track at zero',
    file: 'game.js',
    find: 'if (!run || (!run.over && at > trackTime() + 0.5)) {',
    replace: 'if (!run) {'
  },
  {
    // Shipped in 1.1.2: the track's start was kept in seconds. A rebuilt phone resumes
    // from a fractional `at`, a pause then adds its length, and the sum rounded apart
    // from the unpaused game's — the published `at` read 2.02 where it said 2.00
    // (rebuild.test.mjs: a pause after a reconnect).
    name: "a pause after a reconnect moves where the track's position rounds",
    edits: [
      { file: 'game.js', find: 'function trackTime() { return (performance.now() - run.start) / 1000; }',
        replace: 'function trackTime() { return performance.now()/1000 - run.start; }' },
      { file: 'game.js', find: 'start: performance.now() + 150 - Math.round(at*1000),',
        replace: 'start: performance.now()/1000 + 0.15 - at,' },
      { file: 'game.js', find: 'if (run && pausedAt != null) run.start += performance.now() - pausedAt;',
        replace: 'if (run && pausedAt != null) run.start += (performance.now() - pausedAt)/1000;' }
    ]
  },
  {
    // Same root: whether it had finished was read off that first state too, so a
    // finished player's rebuilt phone played (and streamed) a whole second track.
    name: 'a phone rebuilt after it finished plays the track again',
    file: 'game.js',
    find: 'if (s.finished && s.finished[MY]) {\n      if (run && run.over) return false;',
    replace: 'if (s.finished && s.finished[MY] && !run) {\n      if (run && run.over) return false;'
  },
  {
    // The same "keep the best" for the track position: taking the latest let a reloaded
    // phone's restarted run drag `at` back to the top of the track, so a SECOND reload
    // restarted it there (scores.test.mjs: a position never moves back).
    name: 'a reloaded phone drags its track position back to the start',
    file: 'game.js',
    find: 's.at[ctx.from] = Math.max(s.at[ctx.from] || 0, Math.min(TEMPO_TRACK_SECONDS, at));',
    replace: 's.at[ctx.from] = Math.min(TEMPO_TRACK_SECONDS, at);'
  },
  {
    // Whole state space only: no phone ever reports a position past 60s, but nothing on
    // the wire stops one, and a rebuilt phone resuming there skips the whole track. The
    // explorer feeds a report at 75s and its invariant bounds every position.
    name: 'a reported track position is not clamped to the track',
    file: 'game.js',
    find: 'Math.max(s.at[ctx.from] || 0, Math.min(TEMPO_TRACK_SECONDS, at));',
    replace: 'Math.max(s.at[ctx.from] || 0, at);'
  },
  {
    // Whole state space only: found by the explorer while porting to the pure core. A
    // score sent as the string "1e999" reads as Infinity, which the broadcast carries as
    // null — every phone's scoreboard then shows "null" and the standings break. Only the
    // explorer feeds junk to `score`; its plain-data check and invariant catch it.
    name: 'a reported score is not checked to be a finite number',
    file: 'game.js',
    find: 'return isFinite(n) && n > 0 ? n : 0;',
    replace: 'return n || 0;'
  },
  {
    // Whole state space only: the game ends when everyone has finished — checked after
    // EVERY done. Checked only for guests, a table whose host's track ends last hangs
    // forever with everyone finished. Bots' tracks all end within a frame of each
    // other, so the playtest rarely lands the host last; the explorer tries every order.
    name: 'the track only ends when a guest is the last to finish',
    file: 'game.js',
    find: "if (s.order.every(function (id) { return s.finished[id]; })) s.phase = 'over';",
    replace: "if (ctx.from !== ctx.hostId && s.order.every(function (id) { return s.finished[id]; })) s.phase = 'over';"
  },
  {
    // Whole state space only: a phone that reports in before `go` lands (a hostile or
    // confused one) would start the game with points on the board.
    name: 'scores are accepted before the track starts',
    file: 'game.js',
    find: "score: { hidden: true, phase: 'playing',",
    replace: "score: { hidden: true, phase: ['ready', 'playing'],"
  }
];
