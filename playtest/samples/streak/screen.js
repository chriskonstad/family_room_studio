/* STREAK — the shared screen (Apple TV, an iPad, the Studio frame).
 *
 * Everything in STREAK is public: every line of cards is face up on the table, so
 * the screen is the table — every player's line, who is up, who just busted, and
 * the race to 200. It draws the host's broadcast `state` and nothing else (a
 * screen is never sent a private message), through the recorded canvas
 * vocabulary: this runs under JavaScriptCore on tvOS, where there is no DOM.
 *
 * Up to eight players get a line each down the screen; nine to sixteen go two
 * columns, so every line stays big enough to read from the sofa.
 */
function createScreen(Table, screen) {
  var view = null;
  var motion = FRScreen.motion();

  Table.onMessage(function (_from, msg) {
    if (msg && msg.t === 'state') view = msg.s;
  });

  var GOAL = 200;
  var BG = '#0e2a22', PANEL = '#15362b', PANEL_LIT = '#1d4436', LINE = '#2c5747';
  var INK = '#e8f2ec', MUTED = '#93afa3', GOLD = '#e8b34a', CREAM = '#f3ead6', CARD_INK = '#12241d';
  var DANGER = '#d9695c', FROST = '#7ab4ee', GOOD = '#7fc9a2';

  function text(ctx, s, x, y, maxW, size, colour, align, baseline) {
    ctx.fillStyle = colour;
    ctx.font = FRScreen.fitFont(s, maxW, size) + 'px sans-serif';
    ctx.textAlign = align || 'left';
    ctx.textBaseline = baseline || 'middle';
    ctx.fillText(s, x, y);
  }

  function panel(ctx, x, y, w, h, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }

  /** A stroke centred INSIDE the rectangle: half a line past the edge is past the TV's safe area. */
  function outline(ctx, x, y, w, h, r, colour, width) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.roundRect(x + width / 2, y + width / 2, w - width, h - width, Math.max(0, r - width / 2));
    ctx.stroke();
  }

  /** A line's cards as chips: numbers, modifiers, the fatal duplicate, a second chance. */
  function chipsOf(p) {
    var out = [];
    (p.nums || []).forEach(function (n) { out.push({ t: String(n), bg: CREAM, ink: CARD_INK }); });
    (p.mods || []).forEach(function (m) {
      out.push({ t: m.mod === 'x2' ? '×2' : '+' + m.v, bg: GOLD, ink: '#3a2a06' });
    });
    if (p.bust != null) out.push({ t: String(p.bust), bg: DANGER, ink: '#ffffff' });
    if (p.hasSave) out.push({ t: '2ND', bg: GOOD, ink: '#0c2b1c' });
    return out;
  }

  function chipWidth(c, h) { return h * Math.max(0.78, 0.2 + c.t.length * 0.34); }

  /** Draw the chips left to right inside `w`, shrinking them together if a long line won't fit. */
  function drawChips(ctx, chips, x, cy, w, h) {
    if (!chips.length) return;
    var gap = h * 0.12, total = 0;
    chips.forEach(function (c) { total += chipWidth(c, h) + gap; });
    var k = Math.min(1, w / total);
    var ch = h * k, cx = x;
    chips.forEach(function (c) {
      var cw = chipWidth(c, ch);
      panel(ctx, cx, cy - ch / 2, cw, ch, ch * 0.2, c.bg);
      ctx.fillStyle = c.ink;
      ctx.font = Math.floor(ch * 0.55) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.t, cx + cw / 2, cy);
      cx += cw + gap * k;
    });
  }

  function statusOf(p, betweenRounds) {
    if (betweenRounds) return { t: '+' + (p.lastRound || 0), c: p.lastRound ? GOOD : MUTED };
    if (p.status === 'busted') return { t: '💥 BUST', c: DANGER };
    if (p.status === 'frozen') return { t: '🧊 ' + p.roundPts, c: FROST };
    if (p.status === 'stayed') return { t: '🏦 ' + p.roundPts, c: MUTED };
    return { t: p.roundPts ? '+' + p.roundPts : '', c: INK };
  }

  function drawRow(ctx, p, rank, x, y, w, h, v, now) {
    var between = v.phase !== 'playing';
    var turn = between ? p.id === v.winner : p.id === v.turn;   // gold: who is up, or who won
    var fill = p.status === 'busted' && !between ? 'rgba(217,105,92,0.20)'
             : p.status === 'frozen' && !between ? 'rgba(122,180,238,0.20)'
             : turn ? PANEL_LIT : PANEL;
    var r = h * 0.16, pad = h * 0.12;
    var bustHit = motion.pulse('bust' + p.id, p.status === 'busted' ? p.bust : null, now, 700);
    var rankHit = motion.pulse('rk' + p.id, rank, now, 650);

    ctx.globalAlpha = p.status === 'stayed' && !between ? 0.72 : 1;
    panel(ctx, x, y + pad / 2, w, h - pad, r, fill);
    if (rankHit > 0) {
      ctx.globalAlpha = rankHit * 0.22;
      panel(ctx, x, y + pad / 2, w, h - pad, r, GOLD);
      ctx.globalAlpha = p.status === 'stayed' && !between ? 0.72 : 1;
    }
    if (bustHit > 0) {
      ctx.globalAlpha = bustHit * 0.45;
      panel(ctx, x, y + pad / 2, w, h - pad, r, DANGER);
      ctx.globalAlpha = 1;
    }
    if (turn) outline(ctx, x, y + pad / 2, w, h - pad, r, GOLD, Math.max(2, h * 0.05));

    var inner = h - pad, cy = y + h / 2 - inner * 0.08;
    var nameW = w * 0.25, rightW = w * 0.2;
    text(ctx, (p.emoji || '') + ' ' + p.name, x + w * 0.025, cy, nameW, inner * 0.36, INK);

    var chipX = x + w * 0.03 + nameW;
    drawChips(ctx, chipsOf(p), chipX, cy, w - nameW - rightW - w * 0.06, inner * 0.5);

    // Round status and running total, right-aligned.
    var st = statusOf(p, between);
    var shown = Math.round(motion.follow('t' + p.id, p.total || 0, 0.2, screen.dt));
    text(ctx, String(shown), x + w - w * 0.025, cy, rightW * 0.5, inner * 0.42, INK, 'right');
    if (st.t) text(ctx, st.t, x + w - w * 0.025 - rightW * 0.52, cy, rightW * 0.46, inner * 0.3, st.c, 'right');

    // The race to 200, along the bottom of the line.
    var barX = x + w * 0.025, barW = w * 0.95, barY = y + h - pad / 2 - inner * 0.16, barH = Math.max(2, inner * 0.07);
    panel(ctx, barX, barY, barW, barH, barH / 2, LINE);
    var frac = Math.max(0, Math.min(1, shown / GOAL));
    if (frac > 0) panel(ctx, barX, barY, Math.max(barH, barW * frac), barH, barH / 2, frac >= 0.85 ? GOLD : GOOD);
    ctx.globalAlpha = 1;
  }

  function drawBoard(ctx, box, v, now) {
    var raw = v.players || [];
    var idx = {};
    for (var k = 0; k < raw.length; k++) idx[raw[k].id] = k;
    // Live leaderboard order in every phase: leader on top, ties broken by
    // live round points then original seat order.
    var players = raw.slice().sort(function (a, b) {
      var dt = (b.total || 0) - (a.total || 0);
      if (dt !== 0) return dt;
      var dr = (b.roundPts || 0) - (a.roundPts || 0);
      if (dr !== 0) return dr;
      return idx[a.id] - idx[b.id];
    });
    if (!players.length) return;
    var cols = players.length > 8 && !box.portrait ? 2 : 1;
    var perCol = Math.ceil(players.length / cols);
    var gap = cols > 1 ? box.w * 0.02 : 0;
    var colW = (box.w - gap * (cols - 1)) / cols;
    var rowH = Math.min(box.h / perCol, box.u(0.2));
    var top = box.y + (box.h - rowH * perCol) / 2;
    for (var i = 0; i < players.length; i++) {
      var c = Math.floor(i / perCol), r = i % perCol;
      drawRow(ctx, players[i], i, box.x + c * (colW + gap), top + r * rowH, colW, rowH, v, now);
    }
  }

  screen.onDraw(function (ctx, env) {
    var b = FRScreen.box(env);
    var now = env.t;

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, env.width, env.height);

    if (!view || !view.players) {
      text(ctx, '🔥 STREAK', b.cx, b.cy - b.u(0.05), b.w, b.u(0.12), GOLD, 'center');
      text(ctx, 'waiting for the table…', b.cx, b.cy + b.u(0.07), b.w, b.u(0.045), MUTED, 'center');
      return;
    }
    var v = view;

    // Header: the game, the round, the deck, the goal.
    var headH = b.u(0.09);
    text(ctx, '🔥 STREAK', b.x, b.y + headH / 2, b.w * 0.3, headH * 0.7, GOLD);
    var deck = 'ROUND ' + v.round + ' · 🎴 ' + (v.deckLeft == null ? '' : v.deckLeft) + ' left · first to ' + GOAL;
    text(ctx, deck, b.right, b.y + headH / 2, b.w * 0.6, headH * 0.45, MUTED, 'right');

    // The banner says what just happened, in the phones' own words.
    var banner = v.banner || '';
    var bannerColour = banner.indexOf('💥') === 0 ? DANGER : banner.indexOf('🧊') === 0 ? FROST : GOLD;
    var bannerY = b.y + headH + b.u(0.055);
    var flash = motion.pulse('banner', banner, now, 500);
    text(ctx, banner, b.cx, bannerY, b.w, b.u(0.06) * (1 + flash * 0.08), bannerColour, 'center');

    var boardTop = bannerY + b.u(0.07);
    var board = FRScreen.box({ width: env.width, height: env.height,
      safe: { top: boardTop, left: b.x, right: env.width - b.right, bottom: env.height - b.bottom } });
    drawBoard(ctx, board, v, now);

    if (v.phase === 'gameOver' && motion.once('win')) {
      motion.burst(b.cx, b.cy, { count: 90, speed: 460, life: 2200, size: b.u(0.018) });
    }
    motion.particles(ctx, screen.dt, { bounds: { x: b.x, y: b.y, w: b.w, h: b.h } });
  });
}
