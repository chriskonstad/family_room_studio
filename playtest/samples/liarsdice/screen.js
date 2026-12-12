/* LIAR'S DICE — the shared screen (Apple TV, an iPad, the Studio frame).
 *
 * Draws the host's broadcast `state` (the core's publicView) and nothing else. That
 * has nobody's dice in it while bidding — a screen is never sent the `private`
 * hand each phone gets — so the cups stay shut here by construction. When a bluff is
 * called the dice are public, and this is where the room watches them counted:
 * every die turned over, the ones that count lit up, the verdict in the middle.
 *
 * Also on the table: the bid in play as a real die, whose turn it is, and what
 * the odds say — with ones wild, a third of the dice in play match any face
 * from two to six, so "about 27 of 80" sits under the bid in plain grey. It is
 * never coloured as a warning: whether 30 is brave is the room's call.
 *
 * Pure JS, no DOM — this runs under JavaScriptCore on tvOS.
 */
function createScreen(Table, screen) {
  var view = null;
  var motion = FRScreen.motion();

  Table.onMessage(function (_from, msg) {
    if (msg && msg.t === 'state') view = msg.s;
  });

  var BG = '#0f2b24', PANEL = '#173a31', PANEL_LIT = '#21493d', CARD = '#f7f1e6', CARD_INK = '#1b2421';
  var INK = '#f7f1e6', MUTED = '#a9bfb6', GOLD = '#dca83f', RED = '#d4625a', GREEN = '#7fc9a2';
  var CUP = '#2d5146', CUP_EDGE = '#41685c';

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

  /** A stroke kept inside its rectangle (half a line outside is past a TV's safe area). */
  function outline(ctx, x, y, w, h, r, colour, width) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.roundRect(x + width / 2, y + width / 2, w - width, h - width, Math.max(0, r - width / 2));
    ctx.stroke();
  }

  var PIPS = {
    1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
    6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]
  };

  /** One die, face up (with pips) or face down (a shut cup), at top-left x,y. */
  function die(ctx, x, y, s, face, style) {
    if (!face) {
      panel(ctx, x, y, s, s, s * 0.2, CUP);
      outline(ctx, x, y, s, s, s * 0.2, CUP_EDGE, Math.max(1, s * 0.06));
      return;
    }
    ctx.globalAlpha = style === 'dim' ? 0.35 : 1;
    panel(ctx, x, y, s, s, s * 0.2, style === 'wild' ? '#2a2f2c' : CARD);
    if (style === 'hit' || style === 'wild') outline(ctx, x, y, s, s, s * 0.2, GOLD, Math.max(2, s * 0.1));
    ctx.fillStyle = style === 'wild' ? GOLD : CARD_INK;
    var pips = PIPS[face] || [], step = s * 0.26, r = s * 0.09;
    for (var i = 0; i < pips.length; i++) {
      ctx.beginPath();
      ctx.arc(x + s / 2 + pips[i][0] * step, y + s / 2 + pips[i][1] * step, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function counts(face, d) { return face === 1 ? d === 1 : (d === face || d === 1); }
  function who(v, id) { return id ? ((v.emojis[id] || '') + ' ' + (v.names[id] || '')) : ''; }

  /* ------------------------------------------------------------ the bid --- */

  function drawBid(ctx, box, v, now) {
    var cx = box.cx, u = Math.min(box.w, box.h);
    var revealed = v.reveal && (v.phase === 'revealed' || v.phase === 'gameOver');

    if (v.phase === 'gameOver') {
      var alive = v.order.filter(function (id) { return (v.diceCount[id] || 0) > 0; });
      text(ctx, '🏆', cx, box.y + box.h * 0.2, box.w, u * 0.22, INK, 'center');
      text(ctx, who(v, alive[0]) + ' wins!', cx, box.y + box.h * 0.45, box.w * 0.95, u * 0.12, GOLD, 'center');
      text(ctx, 'last one with dice', cx, box.y + box.h * 0.6, box.w * 0.9, u * 0.06, MUTED, 'center');
      if (motion.once('win')) motion.burst(cx, box.cy, { count: 90, speed: 440, life: 2200, size: u * 0.03 });
      return;
    }

    if (revealed) {
      var r = v.reveal, hit = motion.pulse('verdict', v.round, now, 900);
      text(ctx, 'THE BID', cx, box.y + box.h * 0.08, box.w, u * 0.06, MUTED, 'center');
      drawBidValue(ctx, cx, box.y + box.h * 0.22, box.w * 0.8, u * 0.14, r.bid);
      text(ctx, 'THERE WERE', cx, box.y + box.h * 0.38, box.w, u * 0.06, MUTED, 'center');
      text(ctx, String(r.actual), cx, box.y + box.h * 0.53, box.w * 0.6, u * 0.2 * (1 + hit * 0.15),
           r.bidWasTrue ? GREEN : RED, 'center');
      text(ctx, r.bidWasTrue ? 'THE BID WAS TRUE' : 'BLUFF CAUGHT', cx, box.y + box.h * 0.7, box.w * 0.95,
           u * 0.08, r.bidWasTrue ? GREEN : RED, 'center');
      text(ctx, who(v, v.loser) + ' loses a die', cx, box.y + box.h * 0.82, box.w * 0.95, u * 0.06, INK, 'center');
      return;
    }

    if (!v.lastBid) {
      text(ctx, 'ROUND ' + v.round, cx, box.y + box.h * 0.25, box.w, u * 0.08, MUTED, 'center');
      text(ctx, who(v, v.current), cx, box.y + box.h * 0.45, box.w * 0.95, u * 0.12, INK, 'center');
      text(ctx, 'opens the bidding', cx, box.y + box.h * 0.6, box.w * 0.9, u * 0.06, MUTED, 'center');
      drawOdds(ctx, box, v, null);
      return;
    }

    var raised = motion.pulse('bid', v.lastBid.qty + 'x' + v.lastBid.face, now, 500);
    text(ctx, 'CURRENT BID', cx, box.y + box.h * 0.08, box.w, u * 0.06, MUTED, 'center');
    drawBidValue(ctx, cx, box.y + box.h * 0.27, box.w * 0.85, u * 0.2 * (1 + raised * 0.1), v.lastBid);
    text(ctx, 'by ' + who(v, v.lastBidder), cx, box.y + box.h * 0.45, box.w * 0.9, u * 0.06, MUTED, 'center');
    text(ctx, who(v, v.current), cx, box.y + box.h * 0.6, box.w * 0.9, u * 0.08, GOLD, 'center');
    text(ctx, 'raise, or call the bluff', cx, box.y + box.h * 0.7, box.w * 0.9, u * 0.05, MUTED, 'center');
    drawOdds(ctx, box, v, v.lastBid);
  }

  /** "12 ×" and a big die showing the face. */
  function drawBidValue(ctx, cx, cy, maxW, size, bid) {
    var label = bid.qty + ' ×';
    var font = FRScreen.fitFont(label, maxW * 0.55, size);
    var labelW = label.length * font * 0.55, s = font * 1.05, gap = font * 0.25;
    var x0 = cx - (labelW + gap + s) / 2;
    text(ctx, label, x0, cy, labelW + 1, font, INK, 'left');
    die(ctx, x0 + labelW + gap, cy - s / 2, s, bid.face, 'plain');
  }

  /* With ones wild a third of the dice match any face 2-6, a sixth match ones. */
  function drawOdds(ctx, box, v, bid) {
    var total = v.totalDice || 0;
    if (!total) return;
    var face = bid ? bid.face : 2;
    var expect = Math.round(total / (face === 1 ? 6 : 3));
    var line = bid
      ? 'odds say about ' + expect + ' of ' + total + ' dice match'
      : 'about ' + expect + ' of ' + total + ' dice match any face (ones wild)';
    // Information, never a verdict: a bid over the odds is a move, not a mistake.
    text(ctx, line, box.cx, box.y + box.h * 0.88, box.w * 0.95, Math.min(box.w, box.h) * 0.05, MUTED, 'center');
  }

  /* ---------------------------------------------------------- the seats --- */

  function drawSeats(ctx, box, v, now) {
    var ids = v.order || [];
    if (!ids.length) return;
    var revealed = v.reveal && (v.phase === 'revealed' || v.phase === 'gameOver');
    var cols = ids.length > 8 ? 2 : 1;
    var perCol = Math.ceil(ids.length / cols);
    var gap = cols > 1 ? box.w * 0.03 : 0;
    var colW = (box.w - gap * (cols - 1)) / cols;
    var rowH = Math.min(box.h / perCol, Math.min(box.w, box.h) * 0.2);
    var top = box.y + (box.h - rowH * perCol) / 2;

    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var x = box.x + Math.floor(i / perCol) * (colW + gap), y = top + (i % perCol) * rowH;
      var n = v.diceCount[id] || 0, out = n <= 0 && !(revealed && (v.reveal.dice[id] || []).length);
      var turn = v.phase === 'bidding' && id === v.current;
      var lost = revealed && id === v.loser;
      var pad = rowH * 0.1, h = rowH - pad, r = h * 0.18;

      ctx.globalAlpha = out ? 0.4 : 1;
      panel(ctx, x, y + pad / 2, colW, h, r, lost ? 'rgba(212,98,90,0.28)' : turn ? PANEL_LIT : PANEL);
      if (turn) outline(ctx, x, y + pad / 2, colW, h, r, GOLD, Math.max(2, h * 0.06));
      var lostHit = lost ? motion.pulse('lost' + id, v.round, now, 900) : 0;
      if (lostHit > 0) {
        ctx.globalAlpha = lostHit * 0.5;
        panel(ctx, x, y + pad / 2, colW, h, r, RED);
        ctx.globalAlpha = out ? 0.4 : 1;
      }

      var cy = y + rowH / 2, nameW = colW * 0.36;
      text(ctx, who(v, id), x + colW * 0.04, cy, nameW, h * 0.4, INK);

      // Dice: face down while bidding, face up once a bluff is called.
      var dice = revealed ? (v.reveal.dice[id] || []) : new Array(n).fill(0);
      var areaX = x + colW * 0.04 + nameW + colW * 0.03, areaW = colW - (areaX - x) - colW * 0.04;
      var s = Math.min(h * 0.62, areaW / 5.6), dg = s * 0.15;
      if (!dice.length) {
        text(ctx, 'out', areaX, cy, areaW, h * 0.32, MUTED);
      } else {
        for (var k = 0; k < dice.length; k++) {
          var d = dice[k], style = 'plain';
          if (revealed) style = counts(v.reveal.bid.face, d) ? (d === 1 && v.reveal.bid.face !== 1 ? 'wild' : 'hit') : 'dim';
          die(ctx, areaX + k * (s + dg), cy - s / 2, s, d, style);
        }
      }
      ctx.globalAlpha = 1;
    }
  }

  /* --------------------------------------------------------------- draw --- */

  screen.onDraw(function (ctx, env) {
    var b = FRScreen.box(env);
    var now = env.t;

    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, env.width, env.height);

    if (!view || !view.order) {
      text(ctx, '🎲 LIAR’S DICE', b.cx, b.cy - b.u(0.05), b.w, b.u(0.12), GOLD, 'center');
      text(ctx, 'waiting for the table…', b.cx, b.cy + b.u(0.07), b.w, b.u(0.045), MUTED, 'center');
      return;
    }
    var v = view;

    var headH = b.u(0.09);
    text(ctx, '🎲 LIAR’S DICE', b.x, b.y + headH / 2, b.w * 0.36, headH * 0.65, GOLD);
    var info = 'ROUND ' + v.round + ' · ' + v.totalDice + ' dice in play · ones are wild';
    text(ctx, info, b.right, b.y + headH / 2, b.w * 0.56, headH * 0.42, MUTED, 'right');
    text(ctx, v.banner || '', b.cx, b.y + headH + b.u(0.045), b.w, b.u(0.05), '#ffe0a3', 'center');

    var bodyTop = b.y + headH + b.u(0.1);
    var bodyH = b.bottom - bodyTop, bid, seats;
    if (b.portrait) {
      bid = { x: b.x, y: bodyTop, w: b.w, h: bodyH * 0.38 };
      seats = { x: b.x, y: bodyTop + bodyH * 0.4, w: b.w, h: bodyH * 0.6 };
    } else {
      bid = { x: b.x, y: bodyTop, w: b.w * 0.36, h: bodyH };
      seats = { x: b.x + b.w * 0.39, y: bodyTop, w: b.w * 0.61, h: bodyH };
    }
    bid.cx = bid.x + bid.w / 2; bid.cy = bid.y + bid.h / 2;
    panel(ctx, bid.x, bid.y, bid.w, bid.h, Math.min(bid.w, bid.h) * 0.06, PANEL);
    drawBid(ctx, bid, v, now);
    drawSeats(ctx, seats, v, now);

    motion.particles(ctx, screen.dt, { bounds: { x: b.x, y: b.y, w: b.w, h: b.h } });
  });
}
