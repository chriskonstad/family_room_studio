/* Bugs MELTDOWN's tests must catch (node harness/mutants.mjs meltdown). */
export default [
  {
    // The shell drops every intent after the end silently, so the fuzzer's dead-button
    // check can't hear these taps; panel.test.mjs looks at the panels instead.
    name: 'the panel stays live after the reactor blows (every tap refused)',
    file: 'game.js',
    find: "const off = v.phase !== 'running' ? ' disabled' : '';",
    replace: "const off = '';"
  },
  {
    // Shipped until the harness dropped phones early enough to see it: the order
    // countdown was anchored to when the order ARRIVED, so a phone rebuilt from the
    // history restarted its order at the full limit while the rest of the table was
    // seconds from expiry (rebuild.test.mjs).
    name: 'a rebuilt phone restarts its order countdown at the full limit',
    edits: [
      { file: 'game.js', find: 'order: o ? { text: o.text, deadline: o.deadline } : null',
        replace: 'order: o ? { text: o.text, seconds: o.ms / 1000, n: o.n } : null' },
      { file: 'game.js', find: '        myOrder = priv.order;\n',
        replace: '        if (!priv.order || !myOrder || myOrder.n !== priv.order.n) myOrder = priv.order && { n: priv.order.n, text: priv.order.text, deadline: Date.now() + priv.order.seconds * 1000 };\n' },
      { file: 'game.js', find: 'const s = clock.left(myOrder.deadline);',
        replace: 'const s = Math.max(0, (myOrder.deadline - Date.now())/1000);' }
    ],
    games: 32
  },
  {
    // Shipped in 1.2.2, when the `hello` resync went: it was what resent a returning
    // phone its panel as the host had it. Rebuilt from the history, the phone showed the
    // switches as they were dealt, and its next flip of one it had already turned ON
    // sent ON again — a wrong flip for a correct tap. The panel is now in the private
    // view, so every move of a switch or dial resends it; a phone that keeps only the
    // first panel it was handed is that bug again (rebuild.test.mjs).
    name: 'a phone rebuilt from the history shows the switch positions it was dealt',
    file: 'game.js', find: '        myPanel = priv.panel;\n', replace: '        if (!myPanel.length) myPanel = priv.panel;\n'
  },
  {
    // Shipped in 1.2.2: FR.clock extrapolates from the last state a phone saw, and the
    // host said nothing while nobody flipped anything. A phone rebuilt from the history
    // was last handed a state from seconds before the drop, and its order clock showed
    // those seconds as still to come (rebuild.test.mjs).
    name: 'the host stops streaming its clock while the reactor runs',
    file: 'game.js',
    find: "clockStreamMs: function (s) { return s.phase === 'running' ? 500 : 0; }",
    replace: 'clockStreamMs: function (s) { return 0; }'
  },
  {
    name: 'PUSH buttons shrink back under 44pt',
    file: 'index.html',
    find: 'cursor:pointer; min-height:44px}',
    replace: 'cursor:pointer}',
    checks: ['phone']
  },
  {
    // A success heals one point, up to a full reactor. The explorer flips a correct
    // control on a full reactor within a move of the start.
    name: 'a success heals the reactor past 100',
    file: 'game.js',
    find: 's.integrity = Math.min(MELTDOWN_INTEGRITY, s.integrity + 1);',
    replace: 's.integrity = s.integrity + 1;'
  },

  /* ---- bugs only a walk of the whole state space reliably finds ---- */
  {
    // Two orders can name the same control. One flip is one success: it completes the
    // first order it satisfies and stops. Without the stop it completes all of them —
    // two orders for one tap. Nothing on any screen looks wrong (progress just jumps),
    // and it needs two orders on one control AND that control flipped while both are
    // out; the explorer flips every control in every state within a few moves of the
    // start, and the completed orders outnumber the flips (explore.mjs invariant).
    name: 'one flip completes every order on that control at once',
    file: 'game.js',
    find: '      else meltdownOrderFor(s, pid, now);\n      return s;\n    }\n  }\n',
    replace: '      else meltdownOrderFor(s, pid, now);\n      var hit = true;\n    }\n  }\n  if (hit) return s;\n',
    checks: ['explore']
  },
  {
    // A level-up must reissue EVERY order at the new, shorter limit. Reissue none and
    // the crew's outstanding orders keep the old level's slower clock — a level that
    // isn't faster for anyone but whoever finishes their order next. No public state
    // shows it and a bot crew almost never levels up; the walks from one success short
    // of a level-up (core.test.mjs) take every move there and check every order's limit.
    name: 'orders carry over a level-up at the old, slower limit',
    file: 'game.js',
    find: "  // Every order is reissued at the new, shorter limit — not just the one just done.\n  s.order.forEach(function (pid) { meltdownOrderFor(s, pid, now); });\n",
    replace: '',
    checks: ['explore', 'tests']
  },
  {
    // The rng is carried in the state. Forgetting to store it back draws the same order
    // every time — "Engage the Flux Bellows!" forever. Every state is fine on its own;
    // only a whole game shows the orders never change (core.test.mjs).
    name: 'the random stream is not carried forward between orders',
    file: 'game.js', find: '  s.rng = rng.state();\n  var ms', replace: '  var ms',
    checks: ['explore', 'tests']
  },
  {
    // A dial has three positions. A dial "set to 7" by a forged intent is a panel no
    // phone can draw and an order no tap can ever satisfy again. No UI or bot sends
    // one, so it is pinned in core.test.mjs.
    name: 'a dial accepts any value it is sent',
    file: 'game.js',
    find: "if (c.type === 'dial') return ctx.msg.value === 1 || ctx.msg.value === 2 || ctx.msg.value === 3;",
    replace: ''
  }
];
