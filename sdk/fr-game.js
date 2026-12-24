/*
 * fr-game.js — how every Family Room game is shaped.
 *
 * A game is a PURE CORE plus a thin shell:
 *
 *   FR.defineGame(spec)   the rules as plain functions of plain JSON state: init,
 *                         intents (with their guards), declared timers, the public
 *                         and private views, the ending. No Table, no clock, no
 *                         Math.random — so harness/explore.mjs can walk every
 *                         reachable state, and tla/FRRunner.tla can reason about it.
 *   FR.mountGame(core, Table, ui)
 *                         the only code that touches Table: routes intents, arms the
 *                         timers the core declares, sends private views before the
 *                         public one, ends the game exactly once.
 *
 * and the building blocks a core is made of:
 *
 *   FR.rng(seed)          seeded randomness; rng.state() carries it in the state.
 *   FR.pure.deck/.seats   a deck and a turn order as immutable values.
 *   FR.standings          the scoreboard Table.endGame expects.
 *   FR.timers, FR.clock   named timers and host-anchored countdowns (mountGame's).
 *
 * WHAT WENT WRONG BEFORE, AND WHAT NOW PREVENTS IT
 *
 *   Math.random() cannot be seeded, so no game could be replayed and fuzzing was
 *   noise. FR.rng is why the rest of this file is testable at all.
 *
 *   Games hand-rolled "last one standing" and each forgot a winner check somewhere.
 *   FR.pure.seats owns that.
 *
 *   STREAK's "Flip 3" dealt 2 cards or 4, never 3: a stray tap re-entered the
 *   sequence during the gaps between forced flips. A core declares `frozen(state)`
 *   and every intent is refused while it holds, so that bug cannot be written again.
 *
 *   Hand-written hosts checked "is this my turn / the right phase / a real option"
 *   in a different order each, and the phone offered moves the host then refused.
 *   defineGame checks every intent in one fixed order, and legalMoves is computed
 *   from the very same guards stepIntent applies.
 *
 * USAGE
 *
 *   Browser (the shell injects it, so `FR` is simply there).
 *   Node (tests, fuzzing, CI):   import FR from './fr-game.js';
 *
 * Everything is plain ES5 and dependency-free: it has to run inside WKWebView on
 * an old iPhone as happily as it runs under node on a headless Linux box.
 */
(function (global) {
  'use strict';

  var FR = { version: '2.1.0' };   // 2.1: the host's game survives its page (checkpoints). 2.0: games are FR.defineGame cores; FR.host, FR.deck, FR.seats removed

  /* ------------------------------------------------------------------ *
   * FR.rng — seeded randomness
   *
   * The single most important thing in this file. A game that draws from
   * `FR.rng(seed)` instead of Math.random() is REPRODUCIBLE: same seed, same
   * game, every time. That turns "it broke once during a playtest" into a
   * failing test, and makes fuzzing meaningful instead of noise.
   *
   * The host should pick the seed once and put it in state, so a replay only
   * needs the seed and the list of intents.
   * ------------------------------------------------------------------ */

  /**
   * @param {number} [seed] any integer; omit for a random (non-reproducible) one.
   * @returns {function} r() -> float in [0,1), with .int/.range/.pick/.shuffle.
   */
  FR.rng = function (seed) {
    // mulberry32: tiny, fast, and good enough that shuffles look shuffled.
    var s = (seed === undefined ? (Math.random() * 4294967296) : seed) >>> 0;
    var r = function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    /** Integer in [0, n). */
    r.int = function (n) { return Math.floor(r() * n); };

    /** Integer in [lo, hi] inclusive, the way dice are described. */
    r.range = function (lo, hi) { return lo + r.int(hi - lo + 1); };

    /** One element. Returns undefined for an empty list rather than throwing. */
    r.pick = function (list) { return list.length ? list[r.int(list.length)] : undefined; };

    /** Fisher-Yates. Returns a NEW array — shuffling a caller's deck in place
     *  is how you accidentally shuffle the discard pile too. */
    r.shuffle = function (list) {
      var a = list.slice();
      for (var i = a.length - 1; i > 0; i--) {
        var j = r.int(i + 1), t = a[i]; a[i] = a[j]; a[j] = t;
      }
      return a;
    };

    /** The seed this generator started from, so a game can publish it. */
    r.seed = s;
    /** Live uint32 mulberry32 state; FR.rng(r.state()) resumes the exact stream. */
    r.state = function () { return s; };
    return r;
  };

  /* ------------------------------------------------------------------ *
   * FR.standings — the scoreboard the shell expects
   *
   * `Table.endGame` wants { winnerId, standings:[{playerId, score, detail}] },
   * and every game built that by hand with a slightly different sort. Ties were
   * handled differently in each one, and one game ranked ascending by mistake.
   * ------------------------------------------------------------------ */

  FR.standings = {
    /**
     * Rank by points, highest first.
     * @param {Object} scores id -> number
     * @param {Object} [opts] { lowestWins:true, detail:fn(id,score)->string }
     * @returns {{winnerId:?string, standings:Array}} ready for Table.endGame.
     */
    byScore: function (scores, opts) {
      opts = opts || {};
      var ids = Object.keys(scores || {});
      var sign = opts.lowestWins ? -1 : 1;
      var ranked = ids.slice().sort(function (a, b) {
        var d = sign * ((scores[b] || 0) - (scores[a] || 0));
        return d !== 0 ? d : (a < b ? -1 : a > b ? 1 : 0);   // stable, never arbitrary
      });
      return {
        winnerId: ranked.length ? ranked[0] : null,
        standings: ranked.map(function (id) {
          var row = { playerId: id, score: scores[id] || 0 };
          if (opts.detail) row.detail = opts.detail(id, scores[id] || 0);
          return row;
        })
      };
    },

    /**
     * Rank a last-one-standing game: the survivor first, then the eliminated in
     * reverse order of going out (whoever lasted longest ranks higher).
     * @param {Object} seats an FR.pure.seats state
     * @param {Object} [opts] { detail:fn(id,place)->string }
     */
    byElimination: function (seats, opts) {
      opts = opts || {};
      var survivors = FR.pure.seats.remaining(seats);
      var ranked = survivors.concat(seats.out.slice().reverse());
      return {
        winnerId: survivors.length === 1 ? survivors[0] : null,
        standings: ranked.map(function (id, i) {
          var row = { playerId: id, score: ranked.length - i };
          if (opts.detail) row.detail = opts.detail(id, i + 1);
          return row;
        })
      };
    }
  };

  /* ------------------------------------------------------------------ *
   * FR.timers — named timers that can all be cancelled at once
   *
   * Games leaked timers: a bomb fuse and a heat tick stored in two ad-hoc
   * fields, cleared by hand at four different call sites, and missed at the
   * fifth — so a finished game kept ticking under the results screen.
   *
   * Naming them means "cancel that one" and "cancel everything" are both one
   * call. The injectable clock is what lets a headless test run a 60-second
   * game in a millisecond.
   * ------------------------------------------------------------------ */

  /**
   * @param {Object} [clock] { setTimeout, clearTimeout, setInterval, clearInterval }.
   *        Defaults to the host environment's. Tests pass a virtual clock.
   */
  FR.timers = function (clock) {
    var c = clock || global;
    var live = {};      // name -> { id, repeating }

    var api = {
      /** Names of every timer currently armed. */
      get pending() { return Object.keys(live); },

      /** Run fn once after ms. Re-using a name replaces the old timer. */
      after: function (name, ms, fn) {
        api.cancel(name);
        live[name] = {
          repeating: false,
          id: c.setTimeout(function () { delete live[name]; fn(); }, ms)
        };
        return api;
      },

      /** Run fn every ms until cancelled. Re-using a name replaces the old timer. */
      every: function (name, ms, fn) {
        api.cancel(name);
        live[name] = { repeating: true, id: c.setInterval(fn, ms) };
        return api;
      },

      /** Stop one timer. Safe to call for a name that isn't armed. */
      cancel: function (name) {
        var t = live[name];
        if (!t) return api;
        if (t.repeating) c.clearInterval(t.id); else c.clearTimeout(t.id);
        delete live[name];
        return api;
      },

      /** Stop everything. Call this when the game ends — always. */
      cancelAll: function () {
        Object.keys(live).forEach(api.cancel);
        return api;
      }
    };
    return api;
  };

  /* ------------------------------------------------------------------ *
   * FR.clock — one game-time clock every phone can count down from
   *
   * Every timed game invented this alone, and the version three of them
   * invented — "seconds left = the limit, counted from when the message
   * ARRIVED" — is wrong in exactly the situation the shell creates on
   * purpose: a phone rebuilt from its history receives an old order
   * today and restarts it at the full limit while the table is seconds
   * from expiry. (MELTDOWN shipped it; the harness's rebuilt-phone
   * comparison caught it.) TEMPO and PASSBOMB avoided it by hand —
   * the host streams where its clock has got to, phones anchor there.
   *
   * So, the block: the host runs one clock on FR.timers (it freezes
   * while the table is paused, like every host timer), stamps `now`
   * into its published state, and expresses deadlines in that time.
   * A phone calls see(state) on each state and asks left(deadline):
   * the answer is the same on a phone that never dropped and on one
   * rebuilt a second ago, because neither counts from its own arrivals.
   *
   *   host:  var clock = FR.clock(timer); clock.start();
   *          state = { ..., now: clock.now() };
   *          var due = clock.deadlineIn(11);          // an order's expiry
   *   phone: var clock = FR.clock();
   *          onState: clock.see(state);
   *          clock.left(due)                          // seconds, >= 0
   *
   * Naming is part of the contract: fields called `now`, `deadline`, or
   * ending in `Ends`/`Deadline` are clock readings, and the harness's
   * pause/reconnect/browser comparisons treat them as readings (they may
   * differ by a tick across a pause or between engines) while requiring
   * everything else in the state to match exactly.
   * ------------------------------------------------------------------ */

  /**
   * @param {Object} [timers] an FR.timers instance (host only). Omit on a phone.
   * @param {Function} [wallNow] wall clock in ms; tests inject a fake.
   *
   * A phone extrapolates on GAME time, not wall time: the pausable timer shim keeps
   * it (`__frGameNow`, wall time minus every paused stretch). On wall time a phone's
   * countdown kept running through a pause the host's clock sat out — 44 seconds of
   * pause and every phone read 0 on resume, its order still 6s from expiring.
   */
  FR.clock = function (timers, wallNow) {
    var wall = wallNow || function () {
      return typeof global.__frGameNow === 'function' ? global.__frGameNow() : Date.now();
    };
    var nowMs = 0;                 // host: ticked. phone: last seen host time
    var seenAt = wall();           // wall moment nowMs was true
    var TICK = 250;

    var api = {
      /** Arm the tick (host). Safe to call again; the name replaces itself. */
      start: function () {
        if (timers) timers.every('fr.clock', TICK, function () { nowMs += TICK; });
        return api;
      },
      /** Game time now. On the host ONLY the tick moves it — a paused table's
       *  clock must not creep forward on wall time between ticks. On a phone
       *  it extrapolates from the last state it saw. */
      now: function () { return timers ? nowMs : nowMs + (wall() - seenAt); },
      /** Put the clock at a game time (a host page rebuilt from a checkpoint). */
      set: function (ms) { nowMs = ms; seenAt = wall(); return api; },
      /** A deadline `seconds` from now, in game time. */
      deadlineIn: function (seconds) { return api.now() + seconds * 1000; },
      /** Note where the host's clock was when this state arrived. */
      see: function (state) {
        if (state && typeof state.now === 'number') { nowMs = state.now; seenAt = wall(); }
        return api;
      },
      /** Seconds until a game-time deadline, never negative. */
      left: function (deadline) {
        return Math.max(0, (deadline - api.now()) / 1000);
      }
    };
    return api;
  };

  /* ------------------------------------------------------------------ *
   * FR.pure — pure JSON-value helpers (Functional Core building blocks)
   *
   * Every helper here takes plain JSON values and returns NEW plain JSON
   * values without ever mutating its inputs. A game state built from
   * these primitives is serializable, cloneable, hashable, and directly
   * model-checkable by BFS state-space exploration.
   * ------------------------------------------------------------------ */

  function cloneJson(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      var arr = new Array(v.length);
      for (var i = 0; i < v.length; i++) arr[i] = cloneJson(v[i]);
      return arr;
    }
    var out = {};
    var keys = Object.keys(v);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      out[k] = cloneJson(v[k]);
    }
    return out;
  }

  function equalJson(a, b) {
    if (a === b) return true;
    if (a !== a && b !== b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    var arrA = Array.isArray(a);
    var arrB = Array.isArray(b);
    if (arrA !== arrB) return false;
    if (arrA) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!equalJson(a[i], b[i])) return false;
      }
      return true;
    }
    var ka = Object.keys(a);
    var kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var j = 0; j < ka.length; j++) {
      var key = ka[j];
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!equalJson(a[key], b[key])) return false;
    }
    return true;
  }

  var pureDeck = {
    init: function (cards, rng) {
      var r = rng || FR.rng();
      return {
        draw: r.shuffle(cloneJson(cards || [])),
        discard: [],
        spent: 0
      };
    },
    left: function (d) { return d.draw.length; },
    discarded: function (d) { return d.discard.length; },
    exhausted: function (d) { return d.draw.length === 0 && d.discard.length === 0; },
    drawn: function (d) { return d.spent; },
    reshuffle: function (d, rng) {
      if (!d.discard.length) {
        return { draw: cloneJson(d.draw), discard: [], spent: d.spent };
      }
      var r = rng || FR.rng();
      var refilled = r.shuffle(cloneJson(d.discard)).concat(cloneJson(d.draw));
      return { draw: refilled, discard: [], spent: d.spent };
    },
    peek: function (d, rng) {
      var next = d.draw.length
        ? { draw: cloneJson(d.draw), discard: cloneJson(d.discard), spent: d.spent }
        : pureDeck.reshuffle(d, rng);
      var card = next.draw.length ? cloneJson(next.draw[next.draw.length - 1]) : undefined;
      return { card: card, deck: next };
    },
    draw: function (d, rng) {
      var next = d.draw.length
        ? { draw: cloneJson(d.draw), discard: cloneJson(d.discard), spent: d.spent }
        : pureDeck.reshuffle(d, rng);
      if (!next.draw.length) return { card: undefined, deck: next };
      var card = next.draw.pop();
      next.spent += 1;
      return { card: card, deck: next };
    },
    drawMany: function (d, n, rng) {
      var r = rng || FR.rng();
      var cur = { draw: cloneJson(d.draw), discard: cloneJson(d.discard), spent: d.spent };
      var cards = [];
      for (var i = 0; i < n; i++) {
        var step = pureDeck.draw(cur, r);
        cur = step.deck;
        if (step.card === undefined) break;
        cards.push(step.card);
      }
      return { cards: cards, deck: cur };
    },
    discard: function (d, card) {
      var nextDiscard = cloneJson(d.discard);
      nextDiscard.push(cloneJson(card));
      return { draw: cloneJson(d.draw), discard: nextDiscard, spent: d.spent };
    },
    add: function (d, more, rng) {
      var r = rng || FR.rng();
      return {
        draw: r.shuffle(cloneJson(d.draw).concat(cloneJson(more || []))),
        discard: cloneJson(d.discard),
        spent: d.spent
      };
    }
  };

  function pureActiveIndexFrom(st, start, inclusive) {
    var order = st.order;
    var n = order.length;
    if (!n) return -1;
    for (var step = inclusive ? 0 : 1; step <= n; step++) {
      var i = ((start + step) % n + n) % n;
      if (st.status[order[i]] === 'active') return i;
    }
    return -1;
  }

  var pureSeats = {
    init: function (ids) {
      var order = (ids || []).slice();
      var status = {};
      for (var i = 0; i < order.length; i++) status[order[i]] = 'active';
      return { order: order, status: status, out: [], idx: 0, dealer: 0 };
    },
    all: function (st) { return st.order.slice(); },
    active: function (st) {
      return st.order.filter(function (id) { return st.status[id] === 'active'; });
    },
    out: function (st) { return st.out.slice(); },
    current: function (st) {
      var id = (st.idx >= 0 && st.idx < st.order.length) ? st.order[st.idx] : null;
      return (id && st.status[id] === 'active') ? id : null;
    },
    dealer: function (st) {
      var n = st.order.length;
      for (var s = 0; s < n; s++) {
        var id = st.order[((st.dealer + s) % n + n) % n];
        if (st.status[id] !== 'out') return id;
      }
      return null;
    },
    remaining: function (st) {
      return st.order.filter(function (id) { return st.status[id] !== 'out'; });
    },
    settled: function (st) {
      return st.out.length > 0 && pureSeats.remaining(st).length <= 1;
    },
    survivor: function (st) {
      var left = pureSeats.remaining(st);
      return left.length === 1 ? left[0] : null;
    },
    status: function (st, id) { return st.status[id] || 'out'; },
    isActive: function (st, id) { return st.status[id] === 'active'; },
    eliminate: function (st, id) {
      var next = cloneJson(st);
      if (next.status[id] === undefined || next.status[id] === 'out') return next;
      next.status[id] = 'out';
      next.out.push(id);
      return next;
    },
    setStatus: function (st, id, s) {
      if (s === 'out') return pureSeats.eliminate(st, id);
      var next = cloneJson(st);
      if (next.status[id] !== undefined && next.status[id] !== 'out') {
        next.status[id] = s;
      }
      return next;
    },
    startRound: function (st, rotateDealer) {
      var next = cloneJson(st);
      if (rotateDealer && next.order.length) {
        next.dealer = (next.dealer + 1) % next.order.length;
      }
      for (var i = 0; i < next.order.length; i++) {
        var id = next.order[i];
        if (next.status[id] !== 'out') next.status[id] = 'active';
      }
      next.idx = pureActiveIndexFrom(next, next.dealer, true);
      return next;
    },
    next: function (st) {
      var next = cloneJson(st);
      next.idx = pureActiveIndexFrom(next, next.idx, false);
      return next;
    },
    moveTo: function (st, id) {
      var next = cloneJson(st);
      var at = next.order.indexOf(id);
      if (at >= 0 && next.status[id] === 'active') next.idx = at;
      return next;
    }
  };

  FR.pure = {
    clone: cloneJson,
    equal: equalJson,
    deck: pureDeck,
    seats: pureSeats
  };

  /* ------------------------------------------------------------------ *
   * FR.defineGame & FR.mountGame — Pure Functional Core / Imperative Shell
   *
   * `FR.defineGame(spec)` wraps a pure game state machine (init, intents,
   * declarative timers, public/private view projections, terminal result)
   * into a deterministic core that runs headlessly in Node for BFS state-
   * space verification AND mounts onto `Table` in WKWebView via `core.mount`.
   * ------------------------------------------------------------------ */

  function normalizeMeta(meta, players) {
    meta = meta || {};
    var hostId = meta.hostId;
    if (!hostId && Array.isArray(players) && players.length) {
      hostId = typeof players[0] === 'string' ? players[0] : players[0].id;
    }
    return {
      hostId: hostId || null,
      teams: meta.teams || null,
      screens: typeof meta.screens === 'number' ? meta.screens : null,
      now: typeof meta.now === 'number' ? meta.now : 0
    };
  }

  function isStepEnvelope(raw, draft) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    if (!Object.prototype.hasOwnProperty.call(raw, 'state')) return false;
    var keys = Object.keys(raw);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] !== 'state' && keys[i] !== 'effects') return false;
    }
    if (raw.effects !== undefined && !Array.isArray(raw.effects)) return false;
    if (keys.length === 1 && draft && typeof draft === 'object' &&
        Object.prototype.hasOwnProperty.call(draft, 'state') &&
        Object.keys(draft).length === 1 &&
        (raw.state === null || typeof raw.state !== 'object')) {
      return false;
    }
    return true;
  }

  function normalizeStepOutput(raw, draft) {
    if (raw === undefined) {
      return { state: cloneJson(draft), effects: [] };
    }
    if (isStepEnvelope(raw, draft)) {
      return {
        state: cloneJson(raw.state),
        effects: raw.effects ? cloneJson(raw.effects) : []
      };
    }
    return { state: cloneJson(raw), effects: [] };
  }

  FR.defineGame = function (spec) {
    if (!spec || typeof spec.publicView !== 'function') {
      // Defaulting to the whole state would broadcast every secret in it.
      throw new Error('FR.defineGame: publicView(state, meta) is required — say what everyone may see');
    }
    if (!spec || typeof spec.init !== 'function') {
      throw new Error('FR.defineGame requires a spec object with an init(players, seed, meta) function');
    }
    var intents = spec.intents || {};

    function normalizeIntentSpec(ispec) { return ispec; }

    function isFrozen(state) {
      return !!(spec.frozen && spec.frozen(state));
    }

    function phaseOf(state) {
      return spec.phase ? spec.phase(state) : null;
    }

    function resolveSeats(state) {
      if (!spec.seats) return null;
      var s = spec.seats(state);
      if (!s) return null;
      if (Array.isArray(s.order) && s.status && typeof s.status === 'object') {
        return {
          current: pureSeats.current(s),
          all: s.order.slice()
        };
      }
      return {
        current: s.current || null,
        all: Array.isArray(s.all) ? s.all.slice() : null
      };
    }

    function resolveRoster(state, seatsInfo) {
      if (seatsInfo && seatsInfo.all) return seatsInfo.all;
      if (spec.players) {
        var p = spec.players(state);
        return Array.isArray(p) ? p.slice() : null;
      }
      return null;
    }

    var core = {
      isPureCore: true,
      id: spec.id || null,
      spec: spec,

      init: function (players, seed, meta) {
        var s = (seed === undefined ? 1 : seed) >>> 0;
        var m = normalizeMeta(meta, players);
        var st = spec.init(cloneJson(players), s, m);
        return cloneJson(st);
      },

      describe: function () {
        return Object.keys(intents).map(function (name) {
          var ispec = normalizeIntentSpec(intents[name]);
          return {
            name: name,
            hidden: !!ispec.hidden,
            host: !!ispec.host,
            turn: !!ispec.turn,
            phase: ispec.phase ? [].concat(ispec.phase) : null,
            options: typeof ispec.options === 'function',
            when: typeof ispec.when === 'function'
          };
        });
      },

      players: function (state) {
        var seatsInfo = resolveSeats(state);
        return resolveRoster(state, seatsInfo);
      },

      phase: function (state) {
        return phaseOf(state);
      },

      frozen: function (state) {
        return isFrozen(state);
      },

      legalMoves: function (state, playerId, meta) {
        if (isFrozen(state)) return [];
        var m = normalizeMeta(meta);
        var seatsInfo = resolveSeats(state);
        var roster = resolveRoster(state, seatsInfo);
        if (roster && roster.indexOf(playerId) === -1) return [];
        var curPhase = phaseOf(state);
        var out = [];
        var names = Object.keys(intents);

        for (var i = 0; i < names.length; i++) {
          var name = names[i];
          var ispec = normalizeIntentSpec(intents[name]);
          if (ispec.hidden) continue;
          if (ispec.host && playerId !== m.hostId) continue;
          if (ispec.turn && (!seatsInfo || seatsInfo.current !== playerId)) continue;
          if (ispec.phase && [].concat(ispec.phase).indexOf(curPhase) === -1) continue;

          var baseCtx = {
            state: state, from: playerId, msg: { t: name },
            hostId: m.hostId, teams: m.teams, screens: m.screens, now: m.now
          };
          var args = ispec.options ? ispec.options(baseCtx) : null;
          if (!args) {
            if (ispec.when && !ispec.when(baseCtx)) continue;
            out.push({ t: name });
            continue;
          }
          for (var j = 0; j < args.length; j++) {
            var a = args[j];
            var msg = { t: name };
            if (a && typeof a === 'object') {
              var ak = Object.keys(a);
              for (var k = 0; k < ak.length; k++) {
                if (ak[k] !== 't') msg[ak[k]] = a[ak[k]];
              }
            }
            var optCtx = {
              state: state, from: playerId, msg: msg,
              hostId: m.hostId, teams: m.teams, screens: m.screens, now: m.now
            };
            if (ispec.when && !ispec.when(optCtx)) continue;
            out.push(msg);
          }
        }
        return out;
      },

      timers: function (state) {
        if (!spec.timers) return {};
        var raw = spec.timers(state);
        if (!raw || typeof raw !== 'object') return {};
        var out = {};
        var names = Object.keys(raw);
        for (var i = 0; i < names.length; i++) {
          var name = names[i];
          var val = raw[name];
          if (val === null || val === undefined || val === false) continue;
          if (typeof val === 'number') {
            out[name] = { key: name, delayMs: Math.max(0, val) };
          } else if (typeof val === 'object') {
            var delayMs = typeof val.delayMs === 'number'
              ? Math.max(0, val.delayMs)
              : (typeof val.ms === 'number' ? Math.max(0, val.ms) : 0);
            var key = (val.key !== undefined && val.key !== null) ? val.key : name;
            out[name] = { key: key, delayMs: delayMs };
          }
        }
        return out;
      },

      stepIntent: function (state, from, msg, meta) {
        var name = msg && msg.t;
        var hasIntent = name && Object.prototype.hasOwnProperty.call(intents, name);
        if (!hasIntent) return { accepted: false, why: 'unknown', state: state, effects: [] };
        var ispec = normalizeIntentSpec(intents[name]);
        var stepFn = ispec.step;

        // Guard order: unknown -> busy -> not-seated -> not-host -> phase -> no-seats/turn -> when.
        if (isFrozen(state)) return { accepted: false, why: 'busy', state: state, effects: [] };

        var m = normalizeMeta(meta);
        var seatsInfo = resolveSeats(state);
        var roster = resolveRoster(state, seatsInfo);
        if (roster && roster.indexOf(from) === -1) {
          return { accepted: false, why: 'not-seated', state: state, effects: [] };
        }
        if (ispec.host && from !== m.hostId) {
          return { accepted: false, why: 'not-host', state: state, effects: [] };
        }
        if (ispec.phase) {
          var want = [].concat(ispec.phase);
          if (want.indexOf(phaseOf(state)) === -1) {
            return { accepted: false, why: 'phase', state: state, effects: [] };
          }
        }
        if (ispec.turn) {
          if (!seatsInfo) return { accepted: false, why: 'no-seats', state: state, effects: [] };
          if (seatsInfo.current !== from) return { accepted: false, why: 'turn', state: state, effects: [] };
        }
        var guardCtx = {
          state: state, from: from, msg: msg,
          hostId: m.hostId, teams: m.teams, screens: m.screens, now: m.now
        };
        if (ispec.when && !ispec.when(guardCtx)) {
          return { accepted: false, why: 'when', state: state, effects: [] };
        }

        var draft = cloneJson(state);
        var stepCtx = {
          state: draft, from: from, msg: cloneJson(msg),
          hostId: m.hostId, teams: m.teams, screens: m.screens, now: m.now
        };
        var raw = stepFn(stepCtx);
        var norm = normalizeStepOutput(raw, draft);
        return { accepted: true, state: norm.state, effects: norm.effects };
      },

      stepTimer: function (state, timerName, meta) {
        if (typeof spec.onTimer !== 'function') {
          return { accepted: false, why: 'no-timer-handler', state: state, effects: [] };
        }
        if (spec.timers) {
          var active = core.timers(state);
          if (!Object.prototype.hasOwnProperty.call(active, timerName)) {
            return { accepted: false, why: 'not-armed', state: state, effects: [] };
          }
        }
        var m = normalizeMeta(meta);
        var draft = cloneJson(state);
        var raw = spec.onTimer.length >= 2
          ? spec.onTimer(draft, timerName, m)
          : spec.onTimer({
              state: draft, name: timerName,
              hostId: m.hostId, teams: m.teams, screens: m.screens, now: m.now
            });
        var norm = normalizeStepOutput(raw, draft);
        return { accepted: true, state: norm.state, effects: norm.effects };
      },

      stepScreensChange: function (state, count, meta) {
        if (typeof spec.onScreensChange !== 'function') {
          return { accepted: false, state: cloneJson(state), effects: [] };
        }
        var m = normalizeMeta(meta);
        m.screens = count;
        var draft = cloneJson(state);
        var raw = spec.onScreensChange(draft, count, m);
        var norm = normalizeStepOutput(raw, draft);
        return { accepted: true, state: norm.state, effects: norm.effects };
      },

      publicView: function (state, meta) {
        var m = normalizeMeta(meta);
        return spec.publicView ? spec.publicView(state, m) : cloneJson(state);
      },

      privateView: function (state, playerId, meta) {
        if (!spec.privateView) return null;
        var m = normalizeMeta(meta);
        var v = spec.privateView(state, playerId, m);
        return v === undefined ? null : v;
      },

      terminal: function (state, meta) {
        if (!spec.terminal) return null;
        var m = normalizeMeta(meta);
        return spec.terminal(state, m) || null;
      },

      mount: function (Table, ui) {
        return FR.mountGame(core, Table, ui);
      }
    };

    global.__frPureCore = core;
    return core;
  };

  /* Effects: what a step wants FELT, addressed to whoever should feel it.
   *   { to: 'all' | playerId | [playerIds] | 'screen', feel?, sound?, haptic?, …anything }
   * mountGame delivers each effect with the messages that sync already sends — the
   * public broadcast for 'all'/'screen', that player's private message for one player —
   * so it arrives in order with the state it belongs to, exactly once, and a phone
   * rebuilt from the history (a muted replay) never plays it again. Effects are never
   * part of the state. */
  function effectTo(eff) { return eff.to; }
  function effectIsPublic(eff) { var to = effectTo(eff); return to === 'all' || to === 'screen'; }
  function effectIsFor(eff, pid) {
    var to = effectTo(eff);
    return to === 'all' || to === pid || (Array.isArray(to) && to.indexOf(pid) !== -1);
  }
  function effectIsPersonal(eff, pid) {
    var to = effectTo(eff);
    return to === pid || (Array.isArray(to) && to.indexOf(pid) !== -1);
  }

  function isOnlyNowDiff(prev, next) {
    if (!prev || !next || typeof prev !== 'object' || typeof next !== 'object') return false;
    var ka = Object.keys(prev);
    var kb = Object.keys(next);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      var k = ka[i];
      if (!Object.prototype.hasOwnProperty.call(next, k)) return false;
      if (k === 'now') continue;
      if (!equalJson(prev[k], next[k])) return false;
    }
    return prev.now !== next.now;
  }

  FR.mountGame = function (core, Table, ui, opts) {
    if (!core || !core.isPureCore) {
      throw new Error('FR.mountGame requires a pure core created by FR.defineGame');
    }
    if (!Table) {
      throw new Error('FR.mountGame requires a Table instance');
    }
    opts = opts || {};

    var spec = core.spec;
    var timers = opts.timers || FR.timers(opts.timerClock);
    var usesClock = !!(spec.useClock || spec.clockStreamMs);
    var hostClock = FR.clock(Table.isHost ? timers : null, opts.wallNow);
    var clientClock = FR.clock(null, opts.wallNow);

    var pubView = null;
    var privView = null;
    var seatedPlayers = Table.players;

    /** Feel the effects addressed to this phone — never during a muted replay (a page
     *  rebuilt from the history must not re-ring every bell of the game so far). With a
     *  ui.onEffect the game decides how; without one, feel/sound/haptic just play. */
    function playEffects(list) {
      if (global.__frReplaying) return;
      for (var i = 0; i < list.length; i++) {
        var eff = list[i];
        var mine = effectIsPersonal(eff, Table.me.id);
        if (ui.onEffect) {
          ui.onEffect(eff, { Table: Table, clock: clientClock, state: pubView, privateView: privView, mine: mine });
          continue;
        }
        var opts = {}; if (eff.opts) for (var k in eff.opts) opts[k] = eff.opts[k];
        if (opts.mine === undefined) opts.mine = mine;
        if (eff.feel) Table.feel(eff.feel, opts);
        if (eff.sound) Table.sound(eff.sound);
        if (eff.haptic) Table.haptic(eff.haptic);
      }
    }

    if (Table.isHost) {
      var state = null;
      var ended = false;
      var rejected = [];
      var refusedTotal = 0;
      var lastPubJSON = null;
      var lastPrivJSON = {};
      var armedTimers = {};
      var streamInterval = 0;
      var myId = Table.me.id;

      /* THE HOST'S GAME SURVIVES ITS PAGE. iOS kills the web process of a phone that
       * went to sleep, and a swipe kills the whole app; the authoritative game lived
       * only in this closure, so either one silently dealt the table a new game. After
       * every sync the shell is handed everything needed to carry on — the core's state,
       * the game clock, and how long each armed timer had left, all from one instant —
       * and a page the shell rebuilds is given it back as `restore`. Native-only and
       * optional: with no __frShell (the Studio, an older app) nothing here runs. */
      var shell = global.__frShell || null;
      var dueAt = {};              // timer name -> game time it is due
      var restoredLeft = null;     // timer name -> { key, ms }, while restoring
      var toldPrivate = {};        // players who have ever been sent a private view
      function gameMs() {
        return typeof global.__frGameNow === 'function' ? global.__frGameNow() : Date.now();
      }
      function checkpoint() {
        if (!shell || !shell.checkpoint) return;
        var left = {};
        Object.keys(armedTimers).forEach(function (name) {
          left[name] = { key: armedTimers[name], ms: Math.max(0, dueAt[name] - gameMs()) };
        });
        shell.checkpoint({ v: 1, state: state, now: usesClock ? hostClock.now() : 0,
                           timers: left, told: Object.keys(toldPrivate), ended: ended });
      }

      function currentMeta() {
        return {
          hostId: myId,
          teams: Table.teams || null,
          screens: Table.screens,
          now: hostClock.now()
        };
      }

      function recordRefusal(name, why) {
        rejected.push({ intent: name, why: why });
        refusedTotal++;
        if (rejected.length > 50) rejected.shift();
      }

      /** The host's own share of a step's effects: saveState (host-only), and anything
       *  addressed to the host's player, played on this phone. Not put on the wire here —
       *  sync() carries the rest to the phones they're for. */
      function hostEffects(effects) {
        var wire = [];
        for (var i = 0; i < effects.length; i++) {
          var eff = effects[i];
          if (Object.prototype.hasOwnProperty.call(eff, 'saveState')) {
            Table.saveState(eff.saveState);
            continue;
          }
          wire.push(eff);
        }
        return wire;
      }

      function armDeclarativeTimer(name, rec) {
        var was = restoredLeft && restoredLeft[name];
        var delay = was && equalJson(was.key, rec.key) ? was.ms : rec.delayMs;
        armedTimers[name] = rec.key;
        dueAt[name] = gameMs() + delay;
        timers.after(name, delay, function () {
          delete armedTimers[name];
          if (ended || !state) return;
          var res = core.stepTimer(state, name, currentMeta());
          if (!res.accepted) return;
          state = res.state;
          sync(false, hostEffects(res.effects));
        });
      }

      function sync(forceBroadcast, effects) {
        if (!state) return;
        syncViews(forceBroadcast, effects);
        checkpoint();              // last: everything this step said is already on the wire
      }

      function syncViews(forceBroadcast, effects) {
        effects = effects || [];
        var meta = currentMeta();
        var hostPrivChanged = false;

        // 1. Private views FIRST so runner.mjs's lastView ends on the public broadcast.
        for (var i = 0; i < seatedPlayers.length; i++) {
          var pid = seatedPlayers[i].id;
          var priv = core.privateView(state, pid, meta);
          var mine = pid === myId ? [] : effects.filter(function (e) { return effectIsPersonal(e, pid); });
          var privJSON = JSON.stringify(priv);
          var privChanged = (priv !== null || lastPrivJSON[pid] !== undefined) && privJSON !== lastPrivJSON[pid];
          if (privChanged) {
            lastPrivJSON[pid] = privJSON;
            toldPrivate[pid] = true;
            if (pid === myId) {
              privView = cloneJson(priv);
              hostPrivChanged = true;
              if (ui.onPrivate) {
                ui.onPrivate(privView, { clock: clientClock, state: pubView });
              }
            }
          }
          // A changed private view, or an effect for this player alone, goes to their
          // phone only (an effect with an unchanged view carries the same view again).
          if (pid !== myId && (privChanged || mine.length)) {
            var pm = { t: 'private', p: cloneJson(priv) };
            if (mine.length) pm.fx = cloneJson(mine);
            Table.sendTo(pid, pm);
          }
        }

        // 2. Public view SECOND.
        var pub = core.publicView(state, meta);
        var didRenderState = false;
        if (pub !== null && pub !== undefined) {
          var pubJSON = JSON.stringify(pub);
          // A change to nothing but `now` is not news: a phone counts the clock on by
          // itself, and broadcasting it would make WHETHER an intent reaches the wire
          // depend on whether the host clock happened to tick first (a pause reorders
          // that). The clock stream forces the re-sends a countdown needs.
          var changed = pubJSON !== lastPubJSON && !(pubView !== null && isOnlyNowDiff(pubView, pub));
          var everyone = effects.filter(effectIsPublic);
          if (changed || forceBroadcast || everyone.length) {
            var isTickOnly = pubView !== null && (pubJSON === lastPubJSON || isOnlyNowDiff(pubView, pub));
            lastPubJSON = pubJSON;
            var pubCopy = cloneJson(pub);
            pubView = pubCopy;
            var bm = { t: 'state', s: cloneJson(pub) };
            if (everyone.length) bm.fx = cloneJson(everyone);
            Table.broadcast(bm);
            clientClock.see(pubView);
            if (ui.onState) {
              didRenderState = true;
              ui.onState(pubView, privView, { clock: clientClock, isTickOnly: isTickOnly });
            }
          }
        }
        if (hostPrivChanged && !didRenderState && !ui.onPrivate && pubView !== null && ui.onState) {
          didRenderState = true;
          ui.onState(pubView, privView, { clock: clientClock, isTickOnly: false });
        }
        // The host's own player feels what is addressed to them — after the redraw, so
        // an animation lands on the new screen.
        playEffects(effects.filter(function (e) { return effectTo(e) !== 'screen' && effectIsFor(e, myId); }));

        // 3. Terminal check THIRD.
        var term = core.terminal(state, meta);
        if (term && !ended) {
          ended = true;
          timers.cancelAll();
          armedTimers = {};
          streamInterval = 0;
          Table.endGame(cloneJson(term));
          if (!didRenderState && pubView !== null && ui.onState) {
            ui.onState(pubView, privView, { clock: clientClock, isTickOnly: false });
          }
          if (ui.onEnd) {
            ui.onEnd(cloneJson(term), { clock: clientClock, state: pubView, privateView: privView });
          }
          return;
        }
        if (ended) return;

        // 4. Reconcile declarative timers.
        var wanted = core.timers(state);
        var armedNames = Object.keys(armedTimers);
        for (var j = 0; j < armedNames.length; j++) {
          var oldName = armedNames[j];
          if (!Object.prototype.hasOwnProperty.call(wanted, oldName)) {
            timers.cancel(oldName);
            delete armedTimers[oldName];
          }
        }
        var wantedNames = Object.keys(wanted);
        for (var k = 0; k < wantedNames.length; k++) {
          var wName = wantedNames[k];
          var rec = wanted[wName];
          if (armedTimers[wName] !== rec.key) {
            armDeclarativeTimer(wName, rec);
          }
        }

        // 5. Reconcile clockStreamMs.
        var ms = spec.clockStreamMs ? (spec.clockStreamMs(state) || 0) : 0;
        if (ms <= 0 && streamInterval > 0) {
          timers.cancel('fr:clockStream');
          streamInterval = 0;
        } else if (ms > 0 && streamInterval !== ms) {
          streamInterval = ms;
          timers.every('fr:clockStream', ms, function () {
            if (!ended) sync(true);
          });
        }
      }

      var hostBridge = {
        get busy() { return !!(state && core.frozen(state)); },
        get rejected() { return rejected.slice(); },
        get refusedTotal() { return refusedTotal; },
        /** The declarative timers the shell has armed: name -> key. For conformance tests. */
        get armed() { return cloneJson(armedTimers); },
        describe: function () { return core.describe(); },
        legalMoves: function (pid) {
          if (ended || !state) return [];
          return core.legalMoves(state, pid, currentMeta());
        },
        getState: function () { return cloneJson(state); },
        stop: function () {
          ended = true;
          timers.cancelAll();
          armedTimers = {};
          streamInterval = 0;
          return hostBridge;
        }
      };

      global.__frHostTable = hostBridge;
      global.__frPureCore = core;

      Table.onStart(function (players) {
        seatedPlayers = players;
        myId = Table.me.id;
        if (usesClock) hostClock.start();
        if (ui.onInit) ui.onInit({ clock: clientClock, Table: Table, players: seatedPlayers });
        var saved = shell && shell.restore;
        if (saved && saved.v === 1 && saved.state) { restore(saved); return; }
        state = core.init(seatedPlayers, Table.seed, currentMeta());
        sync(false);
      });

      /** Carry on from a checkpoint. Every view is said again, to everybody: a phone may
       *  have heard a step the checkpoint missed, and this is what puts it right. */
      function restore(saved) {
        state = cloneJson(saved.state);
        ended = !!saved.ended;     // Table.endGame already fired: never twice
        if (usesClock) hostClock.set(saved.now || 0);
        (saved.told || []).forEach(function (pid) { toldPrivate[pid] = true; lastPrivJSON[pid] = null; });
        restoredLeft = saved.timers || {};
        // A TV may have come or gone while there was no page to tell.
        if (!ended && spec.onScreensChange) state = core.stepScreensChange(state, Table.screens, currentMeta()).state;
        sync(true);
        restoredLeft = null;
        if (ended) {
          timers.cancelAll();
          if (ui.onEnd) {
            ui.onEnd(cloneJson(core.terminal(state, currentMeta())),
                     { clock: clientClock, state: pubView, privateView: privView });
          }
        }
      }

      Table.onMessage(function (from, msg) {
        // A tap after the end is refused like any other — counted, so a control left
        // live under the results screen shows up as the dead button it is.
        if (ended) { recordRefusal(msg && msg.t, 'ended'); return; }
        if (!state) return;
        var res = core.stepIntent(state, from, msg, currentMeta());
        if (!res.accepted) {
          recordRefusal(msg && msg.t, res.why);
          return;
        }
        state = res.state;
        sync(false, hostEffects(res.effects));
      });

      Table.onScreensChange(function (count) {
        if (ended || !state) return;
        if (spec.onScreensChange) {
          var res = core.stepScreensChange(state, count, currentMeta());
          state = res.state;
          sync(false, hostEffects(res.effects));
          return;
        }
        sync(false);
      });

      return {
        core: core,
        timers: timers,
        clock: clientClock,
        hostClock: hostClock,
        hostTable: hostBridge,
        getState: hostBridge.getState,
        getPublicView: function () { return cloneJson(pubView); },
        getPrivateView: function () { return cloneJson(privView); },
        stop: hostBridge.stop
      };
    }

    // Client shell (!Table.isHost)
    global.__frPureCore = core;

    Table.onStart(function (players) {
      seatedPlayers = players;
      if (ui.onInit) ui.onInit({ clock: clientClock, Table: Table, players: seatedPlayers });
      if (!pubView && ui.onWaiting) ui.onWaiting({ clock: clientClock, Table: Table, players: seatedPlayers });
    });

    Table.onMessage(function (_from, msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'state') {
        var nextPub = msg.s;
        var isTickOnly = pubView !== null && isOnlyNowDiff(pubView, nextPub);
        pubView = nextPub;
        clientClock.see(pubView);
        if (ui.onState) {
          ui.onState(pubView, privView, { clock: clientClock, isTickOnly: isTickOnly });
        }
        if (msg.fx) playEffects(msg.fx.filter(function (e) { return effectTo(e) !== 'screen'; }));
      } else if (msg.t === 'private') {
        privView = msg.p;
        if (ui.onPrivate) {
          ui.onPrivate(privView, { clock: clientClock, state: pubView });
        } else if (pubView !== null && ui.onState) {
          ui.onState(pubView, privView, { clock: clientClock, isTickOnly: false });
        }
        if (msg.fx) playEffects(msg.fx);
      }
    });

    return {
      core: core,
      timers: timers,
      clock: clientClock,
      hostClock: null,
      hostTable: null,
      getState: function () { return null; },
      getPublicView: function () { return cloneJson(pubView); },
      getPrivateView: function () { return cloneJson(privView); },
      stop: function () { timers.cancelAll(); }
    };
  };

  /* ------------------------------------------------------------------ */

  global.FR = FR;
  if (typeof module !== 'undefined' && module.exports) module.exports = FR;
})(typeof window !== 'undefined' ? window : globalThis);
