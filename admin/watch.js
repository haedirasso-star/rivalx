// The referee's look at one match: the app's own table as the players see it (the web app in a
// frame, read only, fed from here), both hands open, every move with the time it took, the
// throws, and signs worth a second look. Until the app has loaded a plain drawing stands in. The players are not told in the match; the
// server writes each look to the audit log.
/* global call, esc, gameName, coin, has, challengeDrawer, closeDrawer, userDrawer, fmt */
const Watch = (() => {
  let timer = 0, open = false, id = '', row = null, seenKey = '', pair = null, last = null, late = 0;
  let frame = null, sent = '', sentAt = 0, overSent = false;
  const el = (q) => document.querySelector(q);
  const SUIT = ['♠', '♥', '♦', '♣'], RANK = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const suit = (c) => Math.floor((c % 52) / 13), rank = (c) => (c % 52) % 13;

  const card = (c, cls = '') => c >= 104
    ? `<i class="wc joker ${cls}"><b>★</b><s>جوكر</s></i>`
    : `<i class="wc ${[1, 2].includes(suit(c)) ? 'red' : ''} ${cls}"><b>${RANK[rank(c)]}</b><s>${SUIT[suit(c)]}</s></i>`;
  const PIPS = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
  const face = (n) => `<u>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<em class="${PIPS[n].includes(i) ? 'on' : ''}"></em>`).join('')}</u>`;
  const tile = (t, cls = '') => `<i class="wt ${cls}">${face(t[0])}${face(t[1])}</i>`;
  const die = (n) => `<i class="wd">${face(n)}</i>`;
  const dice = (d) => (d || []).map((n) => `<i class="wd xs">${face(n)}</i>`).join('');
  const byOrder = (h) => [...h].sort((a, b) => (a >= 104 ? 999 : suit(a) * 13 + rank(a)) - (b >= 104 ? 999 : suit(b) * 13 + rank(b)));

  // ---- the hands and the table of each game
  function hand(v, s) {
    const h = v.hands && v.hands[s];
    if (!h) return '';
    const got = [...(v.trail || [])].reverse().find((x) => x.seat !== undefined);
    const fresh = got && got.seat === s && got.k === 'draw' ? JSON.stringify(got.got) : '';
    const one = (x) => (v.game === 'domino' ? tile(x, JSON.stringify(x) === fresh ? 'new' : '') : card(x, JSON.stringify(x) === fresh || (v.turn === s && v.taken === x) ? 'new' : ''));
    return `<div class="whand">${(v.game === 'domino' ? h : byOrder(h)).map(one).join('') || '<span class="wmute">بلا أوراق</span>'}</div>`;
  }

  function tawla(v) {
    // seen from the first player's side: 24 points, his numbers
    const W = 616, H = 380, P = 46, mid = 24, x = (n) => { const k = n <= 12 ? 12 - n : n - 13; return 12 + k * P + (k >= 6 ? mid : 0) + P / 2 + 8; };
    const trail = [...(v.trail || [])].reverse().find((t) => t.k === 'move');
    let o = `<svg viewBox="0 0 ${W} ${H}" class="wboard"><rect width="${W}" height="${H}" rx="14" fill="#5b3a1e"/><rect x="12" y="12" width="${W - 24}" height="${H - 24}" rx="6" fill="#caa06a"/><rect x="${20 + 6 * P}" y="12" width="${mid}" height="${H - 24}" fill="#5b3a1e"/>`;
    for (let n = 1; n <= 24; n++) {
      const top = n > 12, cx = x(n), y = top ? 12 : H - 12, d = top ? 1 : -1;
      o += `<path d="M${cx - 20} ${y}L${cx + 20} ${y}L${cx} ${y + d * 140}Z" fill="${n % 2 ? '#7a4a24' : '#e8d2a8'}"/><text x="${cx}" y="${top ? H / 2 - 22 : H / 2 + 30}" text-anchor="middle" font-size="11" fill="#3b2410">${n}</text>`;
      const a = v.mine[n], b = v.theirs[n], c = a || b;
      const to = trail && (trail.seat === 0 ? trail.to : trail.to > 0 ? 25 - trail.to : 0) === n;
      for (let i = 0; i < Math.min(c, 5); i++) o += `<circle cx="${cx}" cy="${y + d * (20 + i * 25)}" r="15" fill="${a ? '#f6efe0' : '#1f1a17'}" stroke="${to && i === Math.min(c, 5) - 1 ? '#ff4a1c' : a ? '#b79d72' : '#6d6259'}" stroke-width="${to && i === Math.min(c, 5) - 1 ? 4 : 2}"/>`;
      if (c > 5) o += `<text x="${cx}" y="${y + d * 20 + 6}" text-anchor="middle" font-size="16" font-weight="700" fill="${a ? '#1f1a17' : '#fff'}">${c}</text>`;
    }
    const bar = (n, y, f, s) => (n ? `<circle cx="${20 + 6 * P + mid / 2}" cy="${y}" r="13" fill="${f}" stroke="${s}" stroke-width="2"/><text x="${20 + 6 * P + mid / 2}" y="${y + 5}" text-anchor="middle" font-size="14" font-weight="700" fill="${s}">${n}</text>` : '');
    o += bar(v.bar[0], H / 2 + 34, '#f6efe0', '#1f1a17') + bar(v.bar[1], H / 2 - 34, '#1f1a17', '#fff');
    return `${o}</svg><div class="wrow">${(v.rolled || []).map(die).join('') || '<span class="wmute">بانتظار الرمي</span>'}<span class="wmute">خرجت: ${v.off[0]} أبيض، ${v.off[1]} أسود</span></div>`;
  }

  function table(v) {
    if (!v.started) return '<p class="wmute">بانتظار دخول اللاعبين</p>';
    if (v.game === 'tawla') return tawla(v);
    if (v.game === 'domino') {
      const chain = v.first ? [...(v.armL || []).slice().reverse().map((t) => [t[1], t[0]]), v.first, ...(v.armR || [])] : [];
      const l = v.last && v.last.kind === 'play' ? v.last : null;
      return `<div class="wchain">${chain.map((t) => tile(t, 'side' + (l && ((t[0] === l.a && t[1] === l.b) || (t[0] === l.b && t[1] === l.a)) ? ' new' : ''))).join('') || '<span class="wmute">الطاولة فارغة</span>'}</div><p class="wmute">في المخزن ${v.boneyard}</p>`;
    }
    if (v.game === 'cards51') {
      const side = (mine) => (v.melds || []).filter((m) => m.mine === mine).map((m) => `<span class="wmeld">${m.cards.map((c) => card(c, 'sm')).join('')}</span>`).join('') || '<span class="wmute">لم ينزل بعد</span>';
      return `<div class="wside"><small>نزول ${esc(v.names[1])}</small>${side(false)}</div>
        <div class="wrow"><span class="wmute">المرمي (${v.discardCount})</span>${(v.discard || []).map((c, i, a) => card(c, 'sm' + (i === a.length - 1 ? ' new' : ''))).join('') || '—'}<span class="wmute">الكومة ${v.stock}</span></div>
        <div class="wside"><small>نزول ${esc(v.names[0])}</small>${side(true)}</div>`;
    }
    const o = v.owner || [];
    return `<div class="wrow discs">${o.map((x) => `<i class="disc s${x}"></i>`).join('')}</div><div class="wrow">${(v.dice || []).map(die).join('') || '<span class="wmute">بانتظار الرمي</span>'}</div>`;
  }

  // ---- the moves in words
  function say(v, m) {
    const what = {
      round: () => `بدأت الجولة ${m.round}`,
      away: () => 'خرج من التطبيق', back: () => 'رجع إلى التطبيق',
      draw: () => 'سحب ' + (m.got === undefined ? 'من الكومة' : v.game === 'domino' ? tile(m.got, 'xs') : card(m.got, 'xs')),
      take: () => 'أخذ المرمية ' + card(m.card, 'xs'),
      discard: () => 'رمى ' + card(m.card, 'xs'),
      declare: () => 'أعلن كونكان ورمى ' + card(m.card, 'xs'),
      open: () => 'نزل ' + (m.cards || []).map((c) => card(c, 'xs')).join(''),
      meld: () => 'نزّل ' + (m.cards || []).map((c) => card(c, 'xs')).join(''),
      add: () => 'أضاف ' + (m.cards || []).map((c) => card(c, 'xs')).join(''),
      swap: () => 'بدّل الجوكر بـ ' + card(m.card, 'xs'),
      play: () => 'لعب ' + tile(m.tile, 'xs'),
      pass: () => 'باص',
      roll: () => `رمى ${dice(m.dice)}`, blocked: () => `رمى ${dice(m.dice)} ولا حركة له`,
      move: () => `${m.from === 25 ? 'من البار' : m.from} ← ${m.to <= 0 ? 'خارج' : m.to}${m.hit ? '، وضرب حجراً' : ''}`,
      undo: () => 'تراجع عن حركته', confirm: () => 'أنهى دوره',
      throw: () => `رمى ${dice(m.dice)}${m.gain ? ` <b class="ltr ${m.gain > 0 ? 'up' : 'down'}">${m.gain > 0 ? '+' : ''}${m.gain}</b>` : ' بلا نتيجة'}`,
    }[m.k];
    return what ? what() : esc(m.k);
  }

  function signs(v) {
    const out = [];
    const p = pair;
    [0, 1].forEach((s) => {
      if (v.bots[s]) return;
      if (v.away[s] >= 3) out.push(`${esc(v.names[s])} خرج من التطبيق ${v.away[s]} مرات`);
      if (v.timeouts[s]) out.push(`${esc(v.names[s])} ترك وقته ينتهي ${v.timeouts[s]} على التوالي`);
    });
    if (p && p.games >= 6 && !v.bots[0] && !v.bots[1]) {
      const w = p.wins[0] >= p.wins[1] ? 0 : 1;
      if (p.wins[w] / p.games >= 0.8) out.push(`لعبا معاً ${p.games} مباريات وفاز ${esc(v.names[w])} في ${p.wins[w]} منها: قد يكون تمرير رصيد`);
    }
    return out;
  }

  // the throws of each player, counted
  function throws(v) {
    if (v.game !== 'discs3' && v.game !== 'tawla') return '';
    const all = (v.trail || []).filter((m) => ['throw', 'roll', 'blocked'].includes(m.k) && (m.dice || []).length >= 2);
    if (!all.length) return '';
    const row = (s) => {
      const mine = all.filter((m) => m.seat === s), n = (f) => mine.filter(f).length;
      const cells = [['رميات', mine.length], ['متشابهة', n((m) => m.dice[0] === m.dice[1])]];
      if (v.game === 'discs3') cells.push(['رابحة', n((m) => m.gain > 0)], ['خاسرة', n((m) => m.gain < 0)]);
      else cells.push(['بلا حركة', n((m) => m.k === 'blocked')]);
      return `<div class="wthrow"><b class="ltr">${esc(v.names[s])}</b><span class="wlast">${mine.slice(-4).reverse().map((m) => `<span>${dice(m.dice.slice(0, 2))}</span>`).join('') || '—'}</span>
        <div>${cells.map(([k, x]) => `<span>${k} <b>${x}</b></span>`).join('')}</div></div>`;
    };
    return `<div class="wcard"><small>الرميات، والأحدث أولاً</small>${row(0)}${row(1)}</div>`;
  }

  // ---- the app's own table
  const upright = () => row.game === 'discs3';
  function fit() {
    const st = el('#wStage');
    if (!st || !frame) return;
    const full = st.classList.contains('full');
    const vw = upright() ? 430 : 900, vh = upright() ? 760 : 440;
    if (full) {
      // a wide table on an upright phone is turned to fill the screen
      const W = innerWidth, H = innerHeight, turn = !upright() && H > W;
      st.classList.toggle('turned', turn);
      const w = turn ? H : W, h = turn ? W : H, k = Math.min(1, w / (upright() ? 360 : 700));
      st.style.height = '';
      frame.style.cssText = `width:${w / k}px;height:${h / k}px;left:0;top:0;transform:${turn ? `translateX(${W}px) rotate(90deg) ` : ''}scale(${k})`;
      return;
    }
    const W = st.clientWidth, H = innerHeight * (innerWidth <= 820 ? 0.74 : upright() ? 0.8 : 0.62);
    const k = Math.min(W / vw, H / vh, 1.5), s = Math.min(k, 1), g = Math.max(k, 1);
    st.style.height = `${vh * k}px`;
    frame.style.cssText = `width:${vw * g}px;height:${vh * g}px;top:0;left:${(W - vw * k) / 2}px;transform:scale(${s})`;
  }
  function feed(v) {
    if (!frame || !v || !v.table) return;
    let show = null;
    try { show = frame.contentWindow.rx.table; } catch (_) {} // still loading
    if (!show) return;
    const put = (op, data) => show(JSON.stringify({ op, data }));
    const now = JSON.stringify({ ...v.table, deadlineIn: 0 });
    if (now !== sent || Date.now() - sentAt > 5000) {
      if (!overSent) put(v.tableOp, v.table);
      sent = now; sentAt = Date.now();
    }
    // the end is told once, after the last move
    if (v.ended && v.result && !overSent) { overSent = true; put(v.tableOp + 3, v.result); }
    const st = el('#wStage');
    if (st && !st.classList.contains('live')) { st.classList.add('live'); fit(); }
  }
  function openFrame(v) {
    if (frame || !v.table) return;
    row.game = v.game;
    frame = document.createElement('iframe');
    frame.title = 'الطاولة كما يراها اللاعبون';
    frame.src = `../app/?watch=${encodeURIComponent(v.game)}`;
    el('#wStage').prepend(frame);
    fit();
  }
  function full(on) {
    const st = el('#wStage');
    if (!st) return;
    st.classList.toggle('full', on);
    fit();
  }
  addEventListener('resize', () => open && fit());
  window.rxCloseTable = () => setTimeout(close, 0); // the way back inside the table
  // the first view goes in as soon as the app is ready, not at the next question to the server
  setInterval(() => { if (open && frame && !sent) feed(last); }, 300);

  // ---- drawing
  function player(v, s) {
    const turn = !v.ended && v.turn === s, won = v.result && v.result.winnerSeat === s;
    const score = v.game === 'discs3' ? (v.wins || [0, 0])[s] : (v.scores || [0, 0])[s];
    return `<section class="wp ${turn ? 'turn' : ''}"><header><b class="ltr">${esc(v.names[s])}</b>
      ${v.bots[s] ? '<span class="badge gold">لاعب المنصة</span>' : v.gone[s] ? '<span class="badge bad">خارج التطبيق</span>' : '<span class="badge ok">متصل</span>'}
      ${won ? '<span class="badge gold">الفائز</span>' : ''}${turn ? `<span class="wclock" data-end="${Date.now() + v.deadlineIn}"></span>` : ''}
      <span class="wscore">${score ?? 0}</span></header>${hand(v, s)}</section>`;
  }

  function paint(v) {
    const log = [...(v.trail || [])].reverse();
    const t0 = v.now - Date.now();
    const s = signs(v);
    const pr = pair && !v.bots[0] && !v.bots[1]
      ? `<div class="wcard"><small>بينهما من قبل</small>${pair.games ? `${pair.games} مباراة: ${esc(v.names[0])} فاز ${pair.wins[0]}، ${esc(v.names[1])} فاز ${pair.wins[1]}<br>صافي ${esc(v.names[0])}: <b class="ltr">${pair.net[0] > 0 ? '+' : ''}${fmt(pair.net[0])}</b>` : 'أول مباراة بينهما'}</div>` : '';
    if (!el('#wStage')) {
      el('#wBody').innerHTML = `<div class="wtable"><div id="wStage"><div class="wfelt"></div><button class="wgrow" type="button" aria-label="ملء الشاشة"></button><button class="btn sec wshrink" type="button">تصغير</button></div><div id="wSeats"></div></div><div class="wlog"></div>`;
      el('.wgrow').onclick = () => full(true);
      el('.wshrink').onclick = () => full(false);
    }
    el('.wfelt').innerHTML = table(v);
    el('#wSeats').innerHTML = player(v, 1) + player(v, 0);
    el('.wlog').innerHTML = `
        ${v.ended ? `<div class="wcard end">${v.result && v.result.winnerSeat >= 0 ? `انتهت: فاز <b class="ltr">${esc(v.names[v.result.winnerSeat])}</b>` : 'انتهت بلا فائز ورجعت المبالغ'}</div>` : ''}
        ${s.length ? `<div class="wcard warn"><small>للمراجعة، وليست دليلاً وحدها</small>${s.map((x) => `<div>${x}</div>`).join('')}</div>` : ''}
        ${throws(v)}
        ${pr}
        <h3>الحركات</h3>
        <ol>${log.map((m) => `<li class="${m.k === 'away' || m.k === 'back' ? 'mark' : m.k === 'round' ? 'round' : 's' + m.seat}"><time class="ltr">${new Date(m.at - t0).toLocaleTimeString('en-GB')}</time>
          <span>${m.seat === undefined ? '' : `<b class="ltr">${esc(v.names[m.seat])}</b> `}${say(v, m)}</span>${m.ms ? `<em class="ltr">${(m.ms / 1000).toFixed(1)}s</em>` : ''}</li>`).join('') || '<li class="round"><span>لا حركات بعد</span></li>'}</ol>`;
  }

  function clocks() {
    document.querySelectorAll('.wclock').forEach((c) => (c.textContent = Math.max(0, Math.ceil((c.dataset.end - Date.now()) / 1000)) + ' ث'));
  }

  async function tick() {
    if (!open) return;
    const asked = id;
    try {
      const v = await call('admin_match_view', { matchId: id, open: !pair });
      if (!open || asked !== id) return;
      late = 0;
      if (v.pair) pair = v.pair;
      last = v;
      el('#wState').textContent = v.ended ? 'انتهت' : v.started ? 'مباشر' : 'بانتظار اللاعبين';
      el('#wState').className = 'badge ' + (v.ended ? '' : 'ok');
      el('#wJudge').hidden = !(has('referee') && v.challengeId);
      const key = [v.moveNo ?? v.moves, v.phase, v.ended, v.gone, v.trail.length ? v.trail[v.trail.length - 1].n : 0, !!pair, v.deadlineIn > 0 && v.turn].join('|');
      if (key !== seenKey) {
        seenKey = key;
        const l = el('.wlog'), y = l ? l.scrollTop : 0;
        paint(v);
        if (el('.wlog')) el('.wlog').scrollTop = y;
      }
      openFrame(v);
      feed(v);
      clocks();
      // the frame may still be loading: it gets the last view when it is ready
      if (v.ended) return;
    } catch (e) {
      if (!open || asked !== id) return;
      const m = String(e.message || e);
      if (/own match/.test(m)) {
        el('#wBody').innerHTML = '<p class="wmute big">لا يمكن مشاهدة مباراة أنت لاعب فيها.</p>';
        return;
      }
      if (/ended|not found/i.test(m) || ++late > 20) {
        el('#wState').textContent = 'انتهت';
        el('#wState').className = 'badge';
        if (!last) el('#wBody').innerHTML = '<p class="wmute big">انتهت المباراة.</p>';
        return;
      }
      el('#wState').textContent = 'إعادة الاتصال…';
      el('#wState').className = 'badge';
    }
    timer = setTimeout(tick, 1000);
  }
  setInterval(() => open && clocks(), 500);

  function close() {
    open = false;
    clearTimeout(timer);
    if (frame) frame.remove();
    frame = null;
    el('#watch').classList.remove('open');
    document.body.style.overflow = '';
  }

  function show(matchId, info) {
    if (frame) frame.remove();
    frame = null; sent = ''; overSent = false;
    id = matchId; row = { ...(info || {}) }; seenKey = ''; pair = null; last = null; late = 0; open = true;
    clearTimeout(timer);
    let w = el('#watch');
    if (!w) {
      w = document.createElement('div');
      w.id = 'watch';
      document.body.appendChild(w);
    }
    w.innerHTML = `<div class="wtop"><button class="btn ghost" id="wClose">رجوع</button><b>${esc(gameName(row.game || ''))}</b><span class="badge" id="wState">…</span>
      <span class="wmoney">${row.stake ? `${coin(row.stake)} لكل لاعب` : 'مجانية'}</span><button class="btn sec" id="wJudge" hidden>قرار الحكم</button></div><div id="wBody"><p class="wmute big">جارٍ فتح الطاولة…</p></div>`;
    w.classList.add('open');
    document.body.style.overflow = 'hidden';
    el('#wClose').onclick = close;
    el('#wJudge').onclick = () => { const c = last && last.challengeId; close(); if (c) challengeDrawer(c); };
    tick();
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open) return;
    if (el('#wStage.full')) full(false); else close();
  });
  return { show, close };
})();
