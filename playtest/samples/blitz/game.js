/* BLITZ — trivial tap race; the spec's minimal example, playable.
   Same file runs on every device; the host is authoritative.

   Also the smallest possible demonstration of FR.defineGame: the rules are a pure
   function of plain data (BLITZ_CORE, below), so harness/explore.mjs walks every
   score a table can reach; createGame is only the phone. */

/* ====================================================================== *
 * BLITZ — the rules, as a pure core. No Table, no DOM, no clock, no randomness:
 * the state is the scoreboard and nothing else.
 * ====================================================================== */
var BLITZ_GOAL = 10;

var BLITZ_CORE = FR.defineGame({
  id: 'blitz',

  init: function (players) {
    var scores = {};
    players.forEach(function (p) { scores[p.id] = 0; });
    return { order: players.map(function (p) { return p.id; }), scores: scores, winner: null };
  },

  // The roster: an id that isn't seated can't tap its way onto the scoreboard.
  players: function (s) { return s.order; },

  intents: {
    // Anyone may tap, any time, until someone wins. `when` says so, and that is
    // all the harness needs to play this game with no screen.
    tap: {
      when: function (ctx) { return !ctx.state.winner; },
      step: function (ctx) {
        var s = ctx.state;
        s.scores[ctx.from] = (s.scores[ctx.from] || 0) + 1;
        if (s.scores[ctx.from] >= BLITZ_GOAL) s.winner = ctx.from;
      }
    }
  },

  publicView: function (s) { return { scores: s.scores, winner: s.winner }; },

  terminal: function (s) {
    if (!s.winner) return null;
    var result = FR.standings.byScore(s.scores, {
      detail: function (id) { return id === s.winner ? 'first to ' + BLITZ_GOAL + ' taps' : ''; }
    });
    return { winnerId: s.winner, standings: result.standings };
  }
});

/* ====================================================================== *
 * The phone. FR.mountGame runs the core: it routes taps to the host, sends every
 * phone the public view and ends the game when the core says it's over.
 * ====================================================================== */
function createGame(Table, root) {
  // BLITZ's markup is static (index.html); root is <body> and the two nodes are found by id.
  var doc = root.ownerDocument || document;
  var roster = Table.players || [];
  var scores = {};
  var winner = null;

  function render() {
    var el = doc.getElementById('scores');
    var idx = {};
    roster.forEach(function (p, i) { idx[p.id] = i; });
    var ranked = roster.slice().sort(function (a, b) {
      return ((scores[b.id] || 0) - (scores[a.id] || 0)) || (idx[a.id] - idx[b.id]);
    });
    el.innerHTML = ranked.map(function (p) {
      return '<div class="row ' + (p.id === winner ? 'win' : '') + '">' + p.emoji + ' ' + p.name +
        (p.id === Table.me.id ? ' (you)' : '') + '<b>' + (scores[p.id] || 0) + '</b></div>';
    }).join('');
    doc.getElementById('tap').disabled = !!winner;
  }

  FR.mountGame(BLITZ_CORE, Table, {
    onInit: function (ctx) { roster = ctx.players || roster; },
    onWaiting: function () { render(); },
    onState: function (pub) { scores = pub.scores; winner = pub.winner; render(); }
  });

  doc.getElementById('tap').onclick = function () { Table.send({ t: 'tap' }); };
}
