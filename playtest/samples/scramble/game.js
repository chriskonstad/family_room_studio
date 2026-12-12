/* SCRAMBLE — sixteen letters, everyone at once.
 *
 * Boggle dice are rolled onto the shared screen and onto every phone, and for
 * ninety seconds everybody traces words out of the grid with a finger. Every
 * word you find pays. A word NOBODY else found pays DOUBLE — which is the whole
 * game: the safe four-letter word everyone sees is worth having, and the one
 * only you saw is worth twice as much.
 *
 * Nobody is told their score while a round is running. The only thing the table
 * can see is how many words each person has banked, which is exactly enough to
 * panic about and not enough to play off. The scores arrive afterwards, one word
 * at a time, on the screen: short shared words first, then long shared ones, then
 * the uniques from short to long — so the last word read out is the longest thing
 * one person saw alone, and the biggest jump on the board is the last one.
 *
 * `"screen": "required"`. The round is scored THERE, in front of everyone, and
 * the running order is the point of it — a phone cannot be the place where a
 * table watches a scoreboard move. Plays solo too; with one person every word is
 * unique by definition, so it becomes a race against your own best round.
 *
 * Host authoritative. The rules — dice, placement, the word list, scoring — are
 * in rules.js, which the fuzzer's bots load too, so the bot cannot be playing a
 * different game from the one that ships.
 *
 * PRIVACY. Your words are yours until the round ends: the host keeps them and
 * sends each player only their OWN list. The shared screen is fed the broadcast
 * stream and never a `sendTo`, so it cannot show your words even by accident —
 * it is not given them. Nor are the unrevealed ones: during the reveal the host
 * broadcasts only the words it has already read out.
 */

function createGame(Table, root) {
  const MY = Table.me.id;
  const R = SCRAMBLE_RULES;

  /* How far out from a tile's middle, as a fraction of the tile, a corner stops
   * answering. The live zone is everything EXCEPT where both axes exceed this —
   * a cross. See cellUnder: 0.20 measured best against synthetic finger paths. */
  const DEAD_CORNER = 0.20;

  const WHY = {
    letters: 'letters only',
    length:  'three to eight letters',
    grid:    'that path isn’t on the grid',
    word:    'not in the word list',
    already: 'you already found that'
  };

  let view = null;                       // the public state, as the whole table sees it
  let privy = { words: [], ack: null };  // my own side of it
  let lastPhase = null;
  let lastCount = -1;
  let lastRevealed = -1;
  let lastSecond = null;

  function feel(event, opts) {
    try { if (Table.feel) Table.feel(event, opts || {}); } catch (e) {}
  }

  /* ---------------------------------------------------------------- rules --- */

  /* SCRAMBLE_CORE, below — pure, so harness/explore.mjs walks its states. The shell
   * routes intents, arms the timers the core declares, sends each phone its own
   * words privately and the public state to everyone, and ends the game when the
   * core says it is over. The host is a player too: its own taps go through
   * Table.send like everybody else's. */
  FR.mountGame(SCRAMBLE_CORE, Table, {
    onWaiting: () => { view = null; render(); },
    onPrivate: (p) => {
      privy = { words: (p && p.words) || [], ack: (p && p.ack) || null };
      render();
    },
    onState: (pub) => { view = pub; render(); }
  });

  /* ------------------------------------------------------------------- ui --- */

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function send(msg) { Table.send(msg); }

  function clock(seconds) {
    const s = Math.max(0, seconds | 0);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  /* --------------------------------------------------------- tracing --- */

  /* A finger on the letters, not a keyboard. Typing meant the keyboard covered
   * half the game and autocorrect fought every word; tracing is how a word game
   * on a touchscreen is supposed to feel, and it makes an illegal path
   * impossible to even draw rather than something the host explains afterwards.
   *
   * The path is held here, not in the DOM, because a render must never disturb a
   * finger that is halfway through a word. */
  let path = [];
  let tracing = false;
  let submitted = 0;
  let geom = null;        // the board's size, measured once per trace
  let last = null;        // the finger's previous position, so no tile is jumped over
  let settling = null;    // a word that has been sent and is waiting for a verdict

  const rowOf = (i) => (i / 4) | 0;
  const colOf = (i) => i % 4;
  function adjacent(a, b) {
    return a !== b && Math.abs(rowOf(a) - rowOf(b)) <= 1 && Math.abs(colOf(a) - colOf(b)) <= 1;
  }

  function measureBoard() {
    const board = root.querySelector('#board');
    if (!board || !board.getBoundingClientRect) return null;
    const r = board.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: r.left, y: r.top, w: r.width / 4, h: r.height / 4 };
  }

  /**
   * Which tile is under the finger.
   *
   * There are two ways to get this wrong and they pull in opposite directions.
   *
   * Hit-test the whole RECTANGLE and a finger sweeping toward the tile
   * diagonally below clips the corner of one it never meant to touch — and that
   * tile IS adjacent, so the letter lands in the word. Driving the real grid
   * with synthetic finger paths: 31% of words came out with a letter in them
   * that nobody drew.
   *
   * Answer only near the MIDDLE and the opposite happens. A hand does not stop
   * at each tile's centre, it ROUNDS the turn — so a tile the word genuinely
   * passes through never reports, and the letter vanishes. Same measurement
   * against a 26%-of-a-tile middle: 69% of words lost a letter. That is the
   * version that shipped, and it is why diagonals felt dead.
   *
   * So the live zone is a CROSS: the full width of the tile through its middle
   * both ways, with the four corners dead. You can enter from any edge straight
   * on, because that is where an across-or-down move crosses; but the one place
   * four tiles meet answers for none of them, so a diagonal sweep passes through
   * it cleanly. Measured the same way, at a hand wobble of 0, 10% and 20% of a
   * tile: 100%, 98%, 92% of words come out exactly as drawn.
   *
   * The first and last touches are the exception — they take the whole square,
   * corners and gaps included. Neither can insert a letter into the MIDDLE of a
   * word: one has no path yet and the other ends it. That asymmetry is what
   * lets the middle stay strict.
   */
  function cellUnder(x, y, near) {
    if (!geom) return -1;
    const col = Math.floor((x - geom.x) / geom.w);
    const row = Math.floor((y - geom.y) / geom.h);
    if (col < 0 || col > 3 || row < 0 || row > 3) return -1;
    if (!near) return row * 4 + col;
    const dx = Math.abs(x - (geom.x + (col + 0.5) * geom.w)) / geom.w;
    const dy = Math.abs(y - (geom.y + (row + 0.5) * geom.h)) / geom.h;
    return (dx > DEAD_CORNER && dy > DEAD_CORNER) ? -1 : row * 4 + col;
  }

  /**
   * Follow the finger from where it was to where it is.
   *
   * A tighter middle is only safe if nothing can jump over it. Pointer events
   * arrive every frame at best, and a quick flick across a phone moves further
   * between two of them than a tile is wide — so testing only the points the OS
   * hands over would silently drop letters out of fast words. Walking the line
   * between them in sub-tile steps makes the small target unmissable, which is
   * what lets the target be small.
   */
  function traceTo(x, y) {
    const step = Math.min(geom.w, geom.h) * 0.3;
    if (last) {
      const dx = x - last.x, dy = y - last.y;
      const span = Math.sqrt(dx * dx + dy * dy);
      const hops = Math.min(64, Math.ceil(span / step));
      for (let k = 1; k < hops; k++) {
        extendTo(cellUnder(last.x + dx * k / hops, last.y + dy * k / hops, true));
      }
    }
    extendTo(cellUnder(x, y, true));
    last = { x: x, y: y };
  }

  function extendTo(i) {
    if (i < 0) return;
    if (path.length >= 2 && path[path.length - 2] === i) { path.pop(); paintPath(); return; }
    if (path.indexOf(i) !== -1) return;
    if (path.length && !adjacent(path[path.length - 1], i)) return;
    path.push(i);
    feel('tick', { mine: true });
    paintPath();
  }

  function wordOf(indices) {
    const grid = (view && view.grid) || [];
    return indices.map(i => grid[i] || '').join('');
  }

  /* The word you are drawing IS the feedback. It sits above the grid while you
   * trace, and when you let go it turns green or red where it stands — no second
   * line of status text to read, nothing that says "banked". */
  function showWord(text, state) {
    const readout = root.querySelector('#forming');
    if (!readout) return;
    const wordEl = root.querySelector('#fword');
    if (wordEl) wordEl.textContent = text || '—';
    else readout.textContent = text || '—';
    readout.className = 'forming' + (state ? ' ' + state : '');
    const why = root.querySelector('#why');
    if (why) why.textContent = '';
  }

  function paintPath() {
    const cells = root.querySelectorAll('.cell');
    for (const cell of cells) {
      const i = parseInt(cell.getAttribute('data-i'), 10);
      const at = path.indexOf(i);
      cell.className = 'cell' + (at === -1 ? '' : (at === path.length - 1 ? ' on head' : ' on'));
    }
    const line = root.querySelector('#trailline');
    if (line) {
      // Pure arithmetic in a 0–100 box: a render must not have to measure the DOM,
      // and the grid is a fixed 4x4 square whatever size the phone is.
      line.setAttribute('points', path.map(i =>
        ((colOf(i) + 0.5) * 25).toFixed(1) + ',' + ((rowOf(i) + 0.5) * 25).toFixed(1)).join(' '));
    }
    if (path.length) showWord(wordOf(path).toUpperCase(), path.length >= R.MIN ? 'ready' : null);
  }

  function endTrace() {
    if (!tracing) return;
    tracing = false;
    // Whatever square you were over when you let go is the letter you meant.
    if (last) extendTo(cellUnder(last.x, last.y, false));
    last = null;
    const word = wordOf(path);
    path = [];
    paintPath();
    if (word.length < R.MIN) { showWord('—', null); return; }
    settling = word.toUpperCase();
    showWord(settling, 'sent');
    send({ t: 'word', w: word, n: ++submitted });
  }

  function wireBoard() {
    const board = root.querySelector('#board');
    if (!board || !board.addEventListener) return;
    const point = (e) => (e && e.touches && e.touches[0]) || e;
    const at = (e, near) => {
      const p = point(e);
      return (p && typeof p.clientX === 'number') ? cellUnder(p.clientX, p.clientY, near) : -1;
    };
    const moveTo = (e) => {
      const p = point(e);
      if (p && typeof p.clientX === 'number') traceTo(p.clientX, p.clientY);
    };
    board.addEventListener('pointerdown', (e) => {
      geom = measureBoard();
      const i = at(e, false);
      if (i < 0) return;
      if (e.preventDefault) e.preventDefault();
      if (board.setPointerCapture && e.pointerId != null) {
        try { board.setPointerCapture(e.pointerId); } catch (err) {}
      }
      tracing = true;
      settling = null;
      path = [i];
      const p0 = point(e);
      last = { x: p0.clientX, y: p0.clientY };
      feel('tick', { mine: true });
      paintPath();
    });
    board.addEventListener('pointermove', (e) => {
      if (!tracing) return;
      if (e.preventDefault) e.preventDefault();
      moveTo(e);
    });
    board.addEventListener('pointerup', endTrace);
    board.addEventListener('pointercancel', endTrace);
  }

  /* ------------------------------------------------------------ rendering --- */

  /* The occasion repaints the room.
   *
   * These are exactly the custom properties `:root` declares in index.html, so
   * every rule in the stylesheet follows the theme without knowing that themes
   * exist — and nothing in the markup has to be re-rendered to change colour.
   * Keyed on the theme, so it writes fourteen properties once a game rather than
   * on every state broadcast, and it is a no-op under the headless harness,
   * which has no documentElement to style. */
  let painted = null;
  function paint(key) {
    const k = R.themeOf(key || 'none');
    if (k === painted) return;
    painted = k;
    const el = typeof document !== 'undefined' && document.documentElement;
    if (!el || !el.style || !el.style.setProperty) return;
    const p = R.THEMES[k].palette;
    R.PALETTE_KEYS.forEach((name) => el.style.setProperty('--' + name.toLowerCase(), p[name]));
  }

  /**
   * Nothing on a phone scrolls. The list keeps the newest words that fit its space
   * and folds the rest into one line at the bottom, so a good round never pushes a
   * word you just found somewhere you have to go looking. Measured in the real
   * layout; a page with no layout (the headless harness) leaves the list alone.
   */
  function fitChips(box) {
    if (!box || !box.children || !box.children.length || !box.clientHeight) return;
    if (box.scrollHeight <= box.clientHeight + 1) return;
    const kids = Array.prototype.slice.call(box.children);
    const more = document.createElement('div');
    more.className = 'chip more';
    box.appendChild(more);
    let hidden = 0;
    while (kids.length > 1 && box.scrollHeight > box.clientHeight + 1) {
      box.removeChild(kids.pop());
      hidden++;
      more.textContent = '+ ' + hidden + (hidden === 1 ? ' earlier word' : ' earlier words');
    }
  }

  function render() {
    paint(view && view.theme);
    if (!view) {
      root.innerHTML = '<div class="wrap"><div class="waiting">Getting the letters…</div></div>';
      lastPhase = null;
      return;
    }
    if (view.phase !== lastPhase) {
      lastPhase = view.phase;
      lastCount = -1;
      lastRevealed = -1;
      path = [];
      tracing = false;
      buildPhase();
    }
    patch();
  }

  function gridHTML(grid) {
    let out = '<div class="boardwrap"><div class="board" id="board">';
    for (let i = 0; i < 16; i++) {
      out += '<div class="cell" data-i="' + i + '"><span>' +
             esc(String(grid[i] || '').toUpperCase()) + '</span></div>';
    }
    out += '</div><svg class="trail" viewBox="0 0 100 100" preserveAspectRatio="none">' +
           '<polyline id="trailline" points=""/></svg></div>';
    return out;
  }

  function buildPhase() {
    const v = view;

    /* One tap, on the host's phone, before anything else happens. A screen is
     * required for this game, so everyone is already looking at the same place
     * to see what got picked. */
    if (v.phase === 'setup') {
      if (!Table.isHost) {
        root.innerHTML = '<div class="wrap center">' +
          '<div class="brand">SCRAMBLE</div>' +
          '<div class="waiting">The host is picking the occasion…</div></div>';
        return;
      }
      root.innerHTML =
        '<div class="wrap center">' +
          '<div class="brand">SCRAMBLE</div>' +
          '<div class="big">What\u2019s the occasion?</div>' +
          '<div class="themes">' +
            /* Each row wears the palette it would apply, because "Christmas" is
             * a word and the green is the thing being chosen. The colours come
             * off the theme, never out of this file — see index.html's :root. */
            R.THEME_KEYS.map((k) => {
              const t = R.THEMES[k], p = t.palette;
              return '<button class="theme" type="button" data-k="' + esc(k) + '"' +
                ' style="background:' + p.bg1 + ';border-color:' + p.line +
                ';color:' + p.text + '">' +
                '<span class="te">' + esc(t.emoji) + '</span>' +
                '<span class="tt"><b>' + esc(t.name) + '</b>' +
                '<i style="color:' + p.muted + '">' + esc(t.blurb) + '</i></span>' +
                '<span class="sw"><i style="background:' + p.accent + '"></i>' +
                '<i style="background:' + p.tile + '"></i>' +
                '<i style="background:' + p.good + '"></i></span></button>';
            }).join('') +
          '</div>' +
        '</div>';
      const buttons = root.querySelectorAll('.theme');
      for (const b of buttons) {
        b.addEventListener('click', () => {
          feel('arrive', { mine: true });
          send({ t: 'theme', k: b.getAttribute('data-k') });
        });
      }
      return;
    }

    if (v.phase === 'ready') {
      root.innerHTML =
        '<div class="wrap center">' +
          '<div class="brand">SCRAMBLE</div>' +
          '<div class="count" id="ready">' + v.secondsLeft + '</div>' +
          '<div class="big">Round ' + (v.round + 1) + ' of ' + v.rounds + '</div>' +
          '<div class="hint">Drag across the letters to spell a word.<br>' +
          'A word nobody else finds is worth double.' +
          (v.theme && v.theme !== 'none'
            ? '<br>' + esc(R.THEMES[v.theme].emoji) + ' ' +
              esc(R.THEMES[v.theme].name) + ' words count double too.' +
              /* The promise, in numbers. The occasion used to be a scoring rule
               * and a colour scheme — nothing you could point at in the letters.
               * Now the words are planted in the grid, so the grid can say so,
               * and a table starts the round hunting for them. */
              (v.themeOnGrid > 0
                ? '<br><b>' + v.themeOnGrid + ' of them ' +
                  (v.themeOnGrid === 1 ? 'is' : 'are') + ' hiding in this grid.</b>'
                : '')
            : '') + '</div>' +
        '</div>';
      return;
    }

    if (v.phase === 'round') {
      root.innerHTML =
        '<div class="wrap">' +
          '<div class="hdr">' +
            '<span class="brand">SCRAMBLE</span>' +
            '<span class="sub" id="roundlbl"></span>' +
            '<span class="time" id="time"></span>' +
          '</div>' +
          '<div class="forming" id="forming">' +
            '<span id="fword">—</span><span class="rz" id="why"></span></div>' +
          gridHTML(v.grid) +
          '<div class="chips" id="chips"></div>' +
          '<div class="foot">' +
            '<span id="tally">0 words</span>' +
            '<button id="done" type="button">I’m done</button>' +
          '</div>' +
        '</div>';
      wireBoard();
      root.querySelector('#done').addEventListener('click', () => {
        feel('pass', { mine: true });
        send({ t: 'done' });
      });
      return;
    }

    if (v.phase === 'tally') {
      root.innerHTML =
        '<div class="wrap">' +
          '<div class="hdr">' +
            '<span class="brand">SCRAMBLE</span>' +
            '<span class="sub">Round ' + (v.round + 1) + '</span>' +
            '<span class="time" id="time"></span>' +
          '</div>' +
          '<div class="scored" id="scored"></div>' +
          '<div class="chips" id="chips"></div>' +
          '<div class="foot">' +
            '<span class="hint">Look up.</span>' +
            '<button id="next" type="button">Next</button>' +
          '</div>' +
        '</div>';
      root.querySelector('#next').addEventListener('click', () => send({ t: 'next' }));
      return;
    }

    root.innerHTML = '<div class="wrap center"><div class="brand">SCRAMBLE</div>' +
      '<div class="big">That’s the game.</div></div>';
  }

  /** Everything that moves while a phase is on screen. */
  function patch() {
    const v = view;

    const ready = root.querySelector('#ready');
    if (ready) {
      if (ready.textContent !== String(v.secondsLeft)) {
        ready.textContent = v.secondsLeft;
        feel('countdown', { el: ready, mine: true });
      }
      return;
    }

    const time = root.querySelector('#time');
    if (time) {
      const waiting = v.phase === 'tally' && v.revealed < v.totalRows;
      time.textContent = waiting ? '…' : clock(v.secondsLeft);
      time.className = 'time' + (v.phase === 'round' && v.secondsLeft <= 10 ? ' low' : '');
      /* The last ten seconds, in the hand as well as on the wall.
       *
       * This used to be `tick`, which is a light haptic and a soft click — a
       * notice you do not get while dragging a finger across a grid and staring
       * at the television. `countdown` is the shell's countdown cue, and `mine`
       * escalates it to a heavy thump for the final three, so the round does not
       * simply stop while somebody is halfway through a word. */
      if (v.phase === 'round' && v.secondsLeft <= 10 && v.secondsLeft !== lastSecond) {
        lastSecond = v.secondsLeft;
        if (v.secondsLeft > 0) feel('countdown', { mine: v.secondsLeft <= 3 });
        else feel('blocked', { mine: true });        // pencils down
      }
    }

    const roundlbl = root.querySelector('#roundlbl');
    if (roundlbl) {
      roundlbl.textContent = 'Round ' + (v.round + 1) + ' of ' + v.rounds +
        (v.theme && v.theme !== 'none' ? ' ' + (v.themeEmoji || '') : '');
    }

    const words = privy.words || [];

    /* Your words, one per line. There is no score on this phone anywhere — not
     * per word, not per round, not a running total. The whole point is that
     * nobody can work out where they stand until the screen says so. During the
     * reveal a line is marked as it is read out, which says WHICH kind of word it
     * was without saying what it was worth. */
    const shownAt = v.phase === 'tally' ? v.revealed : -1;
    if (root.querySelector('#chips') && (words.length !== lastCount || shownAt !== lastRevealed)) {
      lastCount = words.length;
      lastRevealed = shownAt;
      const row = {};
      if (v.rows) v.rows.forEach(r => { row[r.w] = r; });
      root.querySelector('#chips').innerHTML = words.slice().reverse().map(w => {
        const r = row[w];
        const themeTag = r && r.theme
          ? '<i class="thm">' + esc(R.THEMES[v.theme].emoji) + '</i>' : '';
        const tag = !r ? '' : (r.dup ? '<i>shared</i>' : '<i class="only">only you</i>');
        return '<div class="chip' + (r ? (r.dup ? ' shared' : ' uniq') : '') +
               (r && r.theme ? ' thm' : '') + '">' +
               '<span>' + esc(w.toUpperCase()) + '</span>' +
               '<span class="tags">' + themeTag + tag + '</span></div>';
      }).join('');
      fitChips(root.querySelector('#chips'));
    }

    const tallyLine = root.querySelector('#tally');
    if (tallyLine) {
      tallyLine.textContent = words.length + (words.length === 1 ? ' word' : ' words') +
        (v.done[MY] ? ' · waiting' : '');
    }

    const doneBtn = root.querySelector('#done');
    if (doneBtn) doneBtn.disabled = !!v.done[MY];

    const scored = root.querySelector('#scored');
    if (scored) {
      const reading = v.revealed < v.totalRows;
      // Nobody hurries the reading: the button exists only for the pause after it.
      const next = root.querySelector('#next');
      if (next) { next.disabled = reading; next.style.visibility = reading ? 'hidden' : ''; }
      const myRound = (v.points && v.points[MY]) || 0;
      const myTotal = (v.totals && v.totals[MY]) || 0;
      scored.innerHTML =
        '<div class="big">' + (reading ? 'Reading the round out…' : 'Round scored') + '</div>' +
        '<div class="hint">' + (v.totalRows
          ? (reading
              ? v.revealed + ' of ' + v.totalRows + (myRound ? ' · +' + myRound + ' so far' : '')
              : '+' + myRound + ' this round · ' + myTotal + ' total')
          : 'nobody found a thing') + '</div>';
    }

    if (privy.ack) {
      const a = privy.ack;
      const readout = root.querySelector('#forming');
      const why = root.querySelector('#why');
      if (readout && settling) {
        const wordEl = root.querySelector('#fword');
        if (wordEl) wordEl.textContent = settling; else readout.textContent = settling;
        readout.className = 'forming ' + (a.why ? 'bad' : 'good');
        if (why) why.textContent = a.why ? (WHY[a.why] || '') : '';
        feel(a.why ? 'blocked' : 'gain', { el: readout, mine: true });
      }
      privy = { words: privy.words, ack: null };    // fired once, not on every render
    }
  }

  render();
}

/* ====================================================================== *
 * SCRAMBLE — the rules, as a pure core.
 *
 * Every function below takes plain data and returns plain data: no Table, no DOM,
 * no clock. The seeded stream that rolls the dice is carried IN the state (`rng`),
 * so a state is everything and harness/explore.mjs can walk it.
 *
 * The dictionary is NOT in the state. It is a constant (dict.js + rules.js, loaded
 * beside this file), consulted by R.check / R.solve / R.tally; the state holds only
 * the grid, what each player has banked, and the round's scored rows. That keeps a
 * state a few hundred bytes, which matters: the shell and the explorer copy it on
 * every step. Nor is the grid's full solution kept — only how many words it holds.
 *
 * PRIVACY. `found` is in the state, but the public view never carries it: each
 * player's own list goes out through privateView to that player alone, and during
 * the reveal the public view carries only the rows already read out.
 *
 * Time is declared, not scheduled. One `clock` ticks the seconds of the ready
 * count, the round and the pause after the reveal; it is keyed on its name, so an
 * intent that changes the phase (everyone done, Next) leaves it running on its
 * beat exactly as the old `every` timer did. While the words are being read out the
 * clock is not running at all — the reveal is not on a deadline — and `reveal`
 * reads the next row after that row's own hold.
 * ====================================================================== */
var SCRAMBLE_CORE = (function () {
  var R = SCRAMBLE_RULES;

  var ROUNDS = 3;
  var READY_SECONDS = 3;
  var PLAY_SECONDS = 90;
  /* The reveal's pacing. It used to be a flat 420ms a word, which read the whole
   * round out at the same speed whether it was a shared three-letter word or the
   * eight-letter one person saw alone — the scoring went past before anybody
   * could react to it.
   *
   * The running order already climbs (shared short, shared long, then the
   * uniques short to long), so the pacing climbs with it: the bulk goes briskly,
   * a word only one person found is given room, and there is a real beat at the
   * turn where the shared words run out and the uniques begin. The biggest jump
   * on the board is the last one, and now it lands rather than flickers. */
  var REVEAL_SHARED_MS = 520;      // the bulk, where nobody's score moves much
  var REVEAL_UNIQUE_MS = 900;      // one person saw this
  var REVEAL_PER_LETTER_MS = 70;   // and a long one hangs a little longer
  var REVEAL_THEME_MS = 220;       // an occasion word pays double; let it register
  var REVEAL_TURN_MS = 1100;       // the beat before the uniques start
  /* ...all of which is a SHAPE, not a duration. Played out literally, a busy
   * five-player round reads for 55 seconds — longer than the round itself, which
   * is its own kind of wrong. So the weights above are relative, and the whole
   * reveal is fitted into a budget: a long round compresses and keeps its shape,
   * a short one is left alone (the scale never stretches). The floor stops a
   * forty-word round from becoming a flicker. */
  var REVEAL_BUDGET_MS = 30000;
  var REVEAL_MIN_MS = 260;
  var AFTER_REVEAL_SECONDS = 6;    // a beat to read the final board before the next grid
  /* A grid with nothing in it is a dead round nobody can do anything about, so a
   * dud is re-rolled rather than handed over. Every roll comes off the same seeded
   * stream, so the re-roll replays exactly like everything else. */
  var MIN_WORDS_ON_GRID = 60;
  var MAX_ROLLS = 8;
  /* How many theme words to plant per board, and how many planted boards to
   * build and compare. Six is where planting stops improving: the dice only carry
   * so many of a theme's letters at once (there is exactly one `b` among the
   * sixteen), so asking for ten gets the same six. What DOES help is choice —
   * building twelve boards and keeping the most themed one took the average from
   * about six theme words a board to about ten, and the worst board from three to
   * seven (40 seeds each, 1.7). Twelve solves is ~20ms on the host, once a round. */
  var THEME_WORDS_WANTED = 6;
  var PLANT_TRIES = 12;

  /**
   * Roll a grid worth playing, and under a theme, one worth playing THAT theme on.
   *
   * Sixteen dice do not care what day it is: a Christmas grid with no Christmas
   * word on it is a theme in name only. A themed grid is BUILT, not hoped for —
   * planting puts the words in and the dice fill the rest; every planted board is
   * built and the most themed playable one kept (see PLANT_TRIES). The
   * playability floor still decides whether a grid is good enough to keep, and if
   * no planted board passes it the round falls through to a roll.
   *
   * A pure function of the occasion and the stream's position: it returns where
   * the stream ended up, and the caller carries that forward in the state.
   */
  function buildGrid(theme, seed) {
    var themed = theme && theme !== 'none';
    var rng = FR.rng(seed);
    var best = null;

    function consider(grid) {
      var words = R.solve(grid, theme);
      var hits = themed ? R.themeHits(grid, theme) : 0;
      var cand = { grid: grid, words: words.length, hits: hits, ok: words.length >= MIN_WORDS_ON_GRID };
      if (!best || better(cand, best)) best = cand;
      return cand.ok;
    }

    if (themed) {
      for (var i = 0; i < PLANT_TRIES; i++) {
        var made = R.plant(theme, rng, THEME_WORDS_WANTED);
        if (!made) break;
        consider(made.grid);
      }
    }
    if (!best || !best.ok) {
      for (var j = 0; j < MAX_ROLLS; j++) if (consider(R.roll(rng))) break;
    }
    return { grid: best.grid, possible: best.words, hits: best.hits, rng: rng.state() };
  }

  /* Building a themed board is a dozen solves (~20ms). The host does it once a
   * round; the explorer reaches the same (theme, stream position) from thousands
   * of states that differ only in who found what. buildGrid is a pure function of
   * those two numbers, so its answer is memoised — a handful of entries, never
   * part of any state, and it cannot change what any call returns. */
  var built = [];
  function gridFor(theme, seed) {
    var key = theme + ':' + seed;
    for (var i = 0; i < built.length; i++) if (built[i].key === key) return built[i].value;
    var value = buildGrid(theme, seed);
    built.unshift({ key: key, value: value });
    if (built.length > 32) built.pop();
    return value;
  }

  /** The next grid, off the stream in the state. Every seat's words, "done" and
   *  last verdict start over with it. */
  function rollGrid(s) {
    var b = gridFor(s.theme, s.rng);
    s.rng = b.rng;
    s.grid = b.grid.slice();
    s.possible = b.possible;
    s.themeOnGrid = b.hits;
    s.found = {}; s.done = {}; s.acks = {};
    s.order.forEach(function (id) { s.found[id] = []; s.done[id] = false; s.acks[id] = null; });
  }

  /** A playable grid beats an unplayable one; after that, more theme words wins. */
  function better(a, b) {
    if (a.ok !== b.ok) return a.ok;
    if (a.hits !== b.hits) return a.hits > b.hits;
    return a.words > b.words;
  }

  /** Accept or refuse one word. No points in here: nobody learns their score
   *  mid-round, including from their own phone adding numbers up quietly. */
  function submit(s, id, msg) {
    var typed = String(msg.w != null ? msg.w : '').toLowerCase().replace(/[^a-z]/g, '');
    var list = s.found[id];
    var why = R.check(s.grid, typed, s.theme);
    if (!why && list.indexOf(typed) !== -1) why = 'already';
    if (!why) list.push(typed);
    // The verdict, echoed privately with the phone's own submission number so it
    // colours the right word. The number is the phone's, so it is checked: a
    // missing or junk one must not put `undefined` or NaN into the state.
    s.acks[id] = { n: (typeof msg.n === 'number' && isFinite(msg.n)) ? msg.n : null, why: why || null };
  }

  function everyoneDone(s) {
    return s.order.length > 0 && s.order.every(function (id) { return s.done[id]; });
  }

  /** Lock the occasion in and roll the first grid for it. */
  function chooseTheme(s, key) {
    s.theme = R.themeOf(key);
    rollGrid(s);                     // the first grid is chosen FOR the theme
    s.phase = 'ready';
    s.secondsLeft = READY_SECONDS;
  }

  function beginRound(s) {
    s.phase = 'round';
    s.secondsLeft = PLAY_SECONDS;
  }

  /* The reveal. Points land on the board one word at a time rather than all at
   * once, because watching it climb IS the scoring. */
  function endRound(s) {
    s.rows = R.tally(s.found, s.theme).rows;
    s.revealed = 0;
    s.points = {};
    s.order.forEach(function (id) { s.points[id] = 0; s.acks[id] = null; });
    s.phase = 'tally';
    s.secondsLeft = AFTER_REVEAL_SECONDS;
  }

  /** What a word is WORTH in time, before the budget is applied. */
  function revealWeight(rows, at) {
    var row = rows[at];
    var ms = row.dup ? REVEAL_SHARED_MS : REVEAL_UNIQUE_MS;
    ms += Math.max(0, row.w.length - 3) * REVEAL_PER_LETTER_MS;
    if (row.theme) ms += REVEAL_THEME_MS;
    // The turn: the first word nobody else found. Everything after this is
    // somebody pulling ahead, so the room gets a moment to notice it starting.
    if (!row.dup && at > 0 && rows[at - 1].dup) ms += REVEAL_TURN_MS;
    return ms;
  }

  /** Fit the whole running order into the budget, keeping its shape. Derived
   *  from the rows whenever it is needed, so it never has to be stored. */
  function revealPlan(rows) {
    var raw = rows.map(function (_, at) { return revealWeight(rows, at); });
    var total = raw.reduce(function (a, b) { return a + b; }, 0);
    var scale = total > REVEAL_BUDGET_MS ? REVEAL_BUDGET_MS / total : 1;
    return raw.map(function (ms) { return Math.max(REVEAL_MIN_MS, Math.round(ms * scale)); });
  }

  function reading(s) { return s.phase === 'tally' && s.revealed < s.rows.length; }

  function revealNext(s) {
    if (s.revealed >= s.rows.length) return false;
    var row = s.rows[s.revealed++];
    for (var i = 0; i < row.by.length; i++) {
      s.points[row.by[i]] += row.value;
      s.totals[row.by[i]] += row.value;
    }
    return true;
  }

  function recordRoundHistory(s) {
    if (!s.points) return;
    s.order.forEach(function (id) {
      if (s.history[id].length <= s.round) s.history[id].push(s.points[id] || 0);
    });
  }

  function nextRound(s) {
    while (revealNext(s)) { /* never advance past unawarded points */ }
    recordRoundHistory(s);
    if (s.round + 1 >= ROUNDS) return finish(s);
    s.round++;
    s.rows = null; s.points = null; s.revealed = 0;
    rollGrid(s);
    s.phase = 'ready';
    s.secondsLeft = READY_SECONDS;
  }

  function finish(s) {
    recordRoundHistory(s);
    s.phase = 'gameOver';
  }

  return FR.defineGame({
    id: 'scramble',

    init: function (players, seed) {
      var s = {
        /* The table picks an occasion before the first grid. It is one tap and the
         * host makes it, so it costs a party nothing and it is the difference
         * between a word game and a word game AT a baby shower. */
        phase: 'setup', round: 0, theme: 'none',
        order: players.map(function (p) { return p.id; }),
        names: {}, emojis: {}, totals: {}, history: {},
        grid: [], possible: 0, themeOnGrid: 0, secondsLeft: READY_SECONDS,
        found: {}, done: {}, acks: {},
        rows: null, points: null, revealed: 0,
        rng: seed >>> 0
      };
      // The roster is set once: the shell keeps everyone seated for the whole game
      // (a dropped phone pauses the table; it never leaves it).
      players.forEach(function (p) {
        s.names[p.id] = p.name; s.emojis[p.id] = p.emoji;
        s.totals[p.id] = 0; s.history[p.id] = [];
      });
      rollGrid(s);                   // and every seat's words and "done" with it
      return s;
    },

    phase: function (s) { return s.phase; },
    players: function (s) { return s.order; },

    intents: {
      /* A traced word: playable, never enumerable. The bundle's bot.mjs supplies
       * it in a playtest and explore.mjs's hiddenMoves in a walk, both using the
       * same rules.js the host validates with. */
      word: {
        hidden: true, phase: 'round',
        when: function (ctx) { return !ctx.state.done[ctx.from]; },
        step: function (ctx) { submit(ctx.state, ctx.from, ctx.msg); }
      },
      /* "I'm out of ideas." Everyone done ends the round early — nobody wants to
       * sit out the last thirty seconds of a grid they've finished with. */
      done: {
        phase: 'round',
        when: function (ctx) { return !ctx.state.done[ctx.from]; },
        step: function (ctx) {
          var s = ctx.state;
          s.done[ctx.from] = true;
          if (everyoneDone(s)) endRound(s);
        }
      },
      /* Only once the whole round has been read out. This used to be accepted
       * mid-reveal, and every phone shows the button, so the first person to tap
       * it jumped the room past words still being counted. */
      next: {
        phase: 'tally',
        when: function (ctx) { return ctx.state.revealed >= ctx.state.rows.length; },
        step: function (ctx) { nextRound(ctx.state); }
      },
      /* The occasion. Host-only — it is the host's party — but declared with
       * `options` so the bots and the explorer pick every one, and every theme's
       * scoring gets played rather than merely unit-tested. */
      theme: {
        host: true, phase: 'setup',
        options: function () { return R.THEME_KEYS.map(function (k) { return { k: k }; }); },
        step: function (ctx) { chooseTheme(ctx.state, ctx.msg.k); }
      }
    },

    timers: function (s) {
      if (s.phase === 'ready' || s.phase === 'round') return { clock: 1000 };
      if (s.phase === 'tally') {
        if (reading(s)) return { reveal: { key: s.revealed, delayMs: revealPlan(s.rows)[s.revealed] } };
        return { clock: 1000 };
      }
      return {};
    },

    onTimer: function (ctx) {
      var s = ctx.state;
      if (ctx.name === 'reveal') { revealNext(s); return s; }
      if (ctx.name === 'clock') {
        s.secondsLeft = Math.max(0, s.secondsLeft - 1);
        if (s.secondsLeft <= 0) {
          if (s.phase === 'ready') beginRound(s);
          else if (s.phase === 'round') endRound(s);
          else if (s.phase === 'tally') nextRound(s);
        }
      }
      return s;
    },

    publicView: function (s) {
      /* Scores exist only once the round is over. Leaving them out of the
       * broadcast is the thing itself — there is nothing on any phone, or any
       * screen, to read them off. */
      var scored = s.phase === 'tally' || s.phase === 'gameOver';
      var t = R.THEMES[s.theme];
      var counts = {};
      s.order.forEach(function (id) { counts[id] = s.found[id].length; });
      return {
        phase: s.phase, round: s.round, rounds: ROUNDS,
        names: s.names, emojis: s.emojis,
        seats: s.order,
        counts: counts, done: s.done,
        // The grid is public — it is the thing everyone is looking at.
        grid: s.grid, possible: s.possible,
        /* The screen runs screen.js ALONE — no rules.js, no dictionary — so a
         * theme's name, emoji and colours travel with the state rather than being
         * looked up there. */
        theme: s.theme, themeOnGrid: s.themeOnGrid,
        themeName: t.name,
        themeEmoji: t.emoji,
        palette: t.palette,
        themeBonus: R.THEME_BONUS,
        themeChoices: s.phase === 'setup'
          ? R.THEME_KEYS.map(function (k) {
              // The TV shows the choice in its own colours, so each option carries
              // them; they go away with the picker, one phase later.
              return { k: k, name: R.THEMES[k].name, emoji: R.THEMES[k].emoji, palette: R.THEMES[k].palette };
            })
          : null,
        secondsLeft: s.secondsLeft,
        totals: scored ? s.totals : null,
        // Only the words already read out. The rest are still somebody's secret.
        rows: scored ? s.rows.slice(0, s.revealed) : null,
        points: scored ? s.points : null,
        revealed: scored ? s.revealed : 0,
        totalRows: scored ? s.rows.length : 0,
        unique: R.UNIQUE
      };
    },

    /* Your words are yours until the round ends, and your last verdict with them. */
    privateView: function (s, id) {
      return { words: (s.found[id] || []).slice(), ack: s.acks[id] || null };
    },

    terminal: function (s) {
      if (s.phase !== 'gameOver') return null;
      var scores = {};
      s.order.forEach(function (id) { scores[id] = s.totals[id] || 0; });
      var result = FR.standings.byScore(scores, {
        detail: function (id, n) {
          var hist = s.history[id] || [];
          return hist.length > 1
            ? hist.map(function (p, idx) { return 'R' + (idx + 1) + ' +' + p; }).join(' · ')
            : n + (n === 1 ? ' point' : ' points');
        }
      });
      return {
        winnerId: result.winnerId,
        title: (s.names[result.winnerId] || 'Nobody') + ' saw the most',
        standings: result.standings
      };
    }
  });
})();
