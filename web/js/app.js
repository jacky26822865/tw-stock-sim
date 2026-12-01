/** 台股模擬交易 — 前端主程式（無框架、無建置步驟） */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var S = {
    token: localStorage.getItem('twsim-token') || '',
    user: null, account: null, watchlist: [], quotes: {}, market: null, config: null,
    lastPx: {}, view: null, params: {}, pollAt: 0, busy: false,
    trade: { symbol: localStorage.getItem('twsim-last-symbol') || '', side: 'BUY', type: 'LIMIT', price: '', qty: 1, unit: 'lot' },
    ordersFilter: 'pending', kRange: 60
  };
  var appEl = document.getElementById('app');

  /* ================= 工具 ================= */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dec(p) { return p >= 500 ? 0 : p >= 50 ? 1 : 2; }
  function fp(p) {
    p = Number(p);
    if (!p) return '--';
    var d = dec(p);
    if (d === 0 && p % 1) d = 1;
    return p.toFixed(d);
  }
  /** 漲跌金額：小數位數跟著股價 */
  function fc(change, price) { return Math.abs(Number(change) || 0).toFixed(dec(Number(price) || 0)); }
  function fidx(p) { return p ? Number(p).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '--'; }
  function fm(n) { return Math.round(Number(n) || 0).toLocaleString('zh-TW'); }
  function fsm(n) { n = Math.round(Number(n) || 0); return (n > 0 ? '+' : '') + n.toLocaleString('zh-TW'); }
  function fpct(n) { n = Number(n) || 0; return (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function fvol(v) { v = Number(v) || 0; return v >= 100000 ? (v / 10000).toFixed(1) + '萬' : v.toLocaleString('zh-TW'); }
  function cls(n) { n = Number(n) || 0; return n > 0 ? 'up' : n < 0 ? 'down' : 'flat'; }
  function arrow(n) { return n > 0 ? '▲' : n < 0 ? '▼' : ''; }
  function tickSize(p) { return p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function icon(id, c) { return '<svg class="i ' + (c || '') + '"><use href="#' + id + '"/></svg>'; }
  function tm(ms) {
    if (!ms) return '';
    var d = new Date(ms);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function lotText(shares) {
    shares = Number(shares) || 0;
    if (shares >= 1000 && shares % 1000 === 0) return fm(shares / 1000) + ' 張';
    if (shares > 1000) return fm(Math.floor(shares / 1000)) + ' 張 ' + (shares % 1000) + ' 股';
    return fm(shares) + ' 股';
  }
  function calcFee(amount, shares) {
    var c = S.config || { feeRate: 0.001425, feeDiscount: 1, minFee: 20, minFeeOdd: 1 };
    return Math.max(Math.floor(amount * c.feeRate * c.feeDiscount), shares < 1000 ? c.minFeeOdd : c.minFee);
  }
  function calcTax(amount, sym) {
    var c = S.config || { taxRate: 0.003, taxRateEtf: 0.001 };
    return Math.floor(amount * (/^00/.test(sym) ? c.taxRateEtf : c.taxRate));
  }
  function stockName(sym) { var q = S.quotes[sym]; return (q && q.name) || sym; }

  function toast(msg, type) {
    var root = document.getElementById('toast-root');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.innerHTML = (type === 'ok' ? '✅ ' : type === 'err' ? '⚠️ ' : '') + esc(msg);
    root.appendChild(el);
    setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); }, 300); }, 2200);
  }

  function api(action, payload) {
    return Api.call(action, payload).catch(function (err) {
      if (err.code === 'AUTH') { logout(true); }
      throw err;
    });
  }

  /* ================= 版面 ================= */
  function marketPill() {
    if (Api.demo) return '<span class="pill demo"><span class="dot" style="background:var(--accent)"></span>示範模式</span>';
    var st = S.market && S.market.status;
    if (!st) return '<span class="pill"><span class="dot"></span>--</span>';
    return '<span class="pill ' + (st.open ? 'live' : '') + '"><span class="dot"></span>' + esc(st.open ? '盤中' : st.reason) + '</span>';
  }

  function indexStrip() {
    var list = (S.market && S.market.indices) || [];
    if (!list.length) return '<div class="index-strip"><div class="index-cell"><div class="nm">加權指數</div><div class="v num">--</div></div><div class="index-cell"><div class="nm">櫃買指數</div><div class="v num">--</div></div></div>';
    return '<div class="index-strip">' + list.map(function (q) {
      var c = cls(q.change);
      return '<div class="index-cell"><div class="nm"><span>' + esc(q.name) + '</span><span>' + (q.amount ? fm(q.amount / 100) + '億' : '') + '</span></div>' +
        '<div class="v num ' + c + '">' + fidx(q.price) + '</div>' +
        '<div class="c num ' + c + '">' + arrow(q.change) + ' ' + Math.abs(q.change).toFixed(2) + '  ' + fpct(q.changePct) + '</div></div>';
    }).join('') + '</div>';
  }

  function topbar(opts) {
    var left = opts.back ? '<button class="icon-btn" data-act="back" aria-label="返回">' + icon('i-back') + '</button>' : '';
    return '<header class="topbar"><div class="topbar-row">' + left +
      '<h1>' + opts.title + '</h1>' + marketPill() +
      '<button class="icon-btn" data-act="search" aria-label="搜尋">' + icon('i-search') + '</button>' +
      (opts.back ? '' : '<button class="icon-btn" data-act="menu" aria-label="帳戶">' + icon('i-user') + '</button>') +
      '</div>' + (opts.strip ? indexStrip() : '') + '</header>';
  }

  function tabbar(active) {
    var pending = S.account ? S.account.pendingCount : 0;
    var tabs = [
      ['watch', 'i-list', '自選'], ['portfolio', 'i-wallet', '庫存'], ['trade', 'i-trade', '下單'],
      ['orders', 'i-orders', '委託'], ['rank', 'i-rank', '排行']
    ];
    return '<nav class="tabbar">' + tabs.map(function (t) {
      if (t[0] === 'trade') {
        return '<button class="tab trade-tab ' + (active === 'trade' ? 'on' : '') + '" data-go="trade"><span class="trade-circle">' + icon(t[1]) + '</span>' + t[2] + '</button>';
      }
      return '<button class="tab ' + (active === t[0] ? 'on' : '') + '" data-go="' + t[0] + '">' + icon(t[1]) +
        t[2] + (t[0] === 'orders' && pending ? '<span class="dotn">' + pending + '</span>' : '') + '</button>';
    }).join('') + '</nav>';
  }

  function layout(view, inner, top) {
    appEl.innerHTML = top + '<main class="page" id="page">' + inner + '</main>' + tabbar(view);
  }

  function sheet(html, opts) {
    opts = opts || {};
    var root = document.getElementById('sheet-root');
    root.innerHTML = '<div class="overlay ' + (opts.full ? 'full' : '') + '">' +
      (opts.full ? html : '<div class="sheet" data-stop><div class="grab"></div>' + html + '</div>') + '</div>';
    return root.firstChild;
  }
  function closeSheet() { document.getElementById('sheet-root').innerHTML = ''; }

  /* ================= 路由 ================= */
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var q = {};
    var parts = h.split('?');
    if (parts[1]) parts[1].split('&').forEach(function (kv) { var p = kv.split('='); q[p[0]] = decodeURIComponent(p[1] || ''); });
    var seg = parts[0].split('/');
    return { name: seg[0] || 'watch', arg: seg[1] || '', q: q };
  }

  function go(path) { location.hash = '#/' + path; }

  function route() {
    closeSheet();
    if (!S.token) { renderAuth('login'); return; }
    var r = parseHash();
    var views = { watch: Watch, stock: Stock, trade: Trade, portfolio: Portfolio, orders: Orders, rank: Rank };
    var V = views[r.name] || Watch;
    S.view = V; S.params = r;
    window.scrollTo(0, 0);
    V.enter(r);
  }

  /* ================= 登入 / 註冊 ================= */
  function renderAuth(mode) {
    var reg = mode === 'register';
    appEl.innerHTML = '<div class="auth">' +
      '<div class="brand"><svg width="64" height="64"><use href="#logo"/></svg><h2>台股模擬交易</h2>' +
      '<p>用 ' + fm((S.config && S.config.initialCash) || 1000000) + ' 虛擬幣，跟著真實大盤練習買賣</p>' +
      (Api.demo ? '<div class="ticker"><span class="pill demo">示範模式：行情為模擬資料，帳號存在這台裝置</span></div>' : '') + '</div>' +
      '<form id="auth-form" autocomplete="on">' +
      '<div class="field"><label>帳號</label><input class="input" name="username" autocomplete="username" placeholder="英文、數字或底線" required></div>' +
      (reg ? '<div class="field"><label>暱稱（顯示在排行榜）</label><input class="input" name="displayName" maxlength="20" placeholder="例如：小資族阿明"></div>' : '') +
      '<div class="field"><label>密碼</label><input class="input" name="password" type="password" autocomplete="' + (reg ? 'new-password' : 'current-password') + '" placeholder="至少 6 個字" required></div>' +
      '<button class="btn primary block" style="margin-top:20px" type="submit">' + (reg ? '建立帳號，領取虛擬幣' : '登入') + '</button>' +
      '</form>' +
      '<div class="switch">' + (reg ? '已經有帳號？<button data-act="auth-login">登入</button>' : '第一次使用？<button data-act="auth-register">免費註冊</button>') + '</div>' +
      '<div class="feature"><div><b>真實行情</b>證交所即時報價</div><div><b>零風險</b>虛擬幣不用真錢</div><div><b>完整費用</b>手續費、證交稅</div></div>' +
      '</div>';
    var form = document.getElementById('auth-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(form);
      var btn = form.querySelector('button[type=submit]');
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>';
      api(reg ? 'register' : 'login', { username: fd.get('username'), password: fd.get('password'), displayName: fd.get('displayName') || '' })
        .then(function (d) {
          S.token = d.token; S.user = d.user;
          localStorage.setItem('twsim-token', d.token);
          toast(reg ? '歡迎！已存入 ' + fm(S.config ? S.config.initialCash : 1000000) + ' 虛擬幣' : '歡迎回來，' + d.user.displayName, 'ok');
          if (!location.hash || location.hash === '#/') go('watch'); else route();
        })
        .catch(function (err) { toast(err.message, 'err'); btn.disabled = false; btn.textContent = reg ? '建立帳號，領取虛擬幣' : '登入'; });
    });
  }

  function logout(silent) {
    if (S.token && !silent) api('logout').catch(function () {});
    S.token = ''; S.account = null; S.user = null;
    localStorage.removeItem('twsim-token');
    if (silent) toast('請重新登入', 'err');
    renderAuth('login');
  }

  /* ================= 共用資料 ================= */
  function applyHome(d) {
    S.account = d.account; S.user = d.account.user;
    S.watchlist = d.watchlist;
    Object.assign(S.quotes, d.quotes);
    S.market = d.market;
  }
  function refreshMarket() {
    return api('market').then(function (m) { S.market = m; });
  }

  /* ================= 自選 ================= */
  function quoteRow(q, sym) {
    if (!q) {
      return '<div class="qrow" data-go="stock/' + sym + '"><div><div class="nm">' + esc(sym) + '</div><div class="cd">' + esc(sym) + '</div></div>' +
        '<div class="px num muted">--</div><div class="chg num muted">--</div><div><span class="badge-pct flat num">--</span></div></div>';
    }
    var c = cls(q.change);
    var limit = q.price && q.limitUp && q.price >= q.limitUp ? 'limit-up' : q.price && q.limitDown && q.price <= q.limitDown ? 'limit-down' : c;
    var prev = S.lastPx[q.symbol];
    var flash = prev && prev !== q.price ? (q.price > prev ? 'flash-up' : 'flash-down') : '';
    S.lastPx[q.symbol] = q.price;
    return '<div class="qrow ' + flash + '" data-go="stock/' + q.symbol + '">' +
      '<div><div class="nm">' + esc(q.name) + '</div><div class="cd"><span class="num">' + q.symbol + '</span>' + (q.market === 'otc' ? '<span class="mk">櫃</span>' : '') + '</div></div>' +
      '<div><div class="px num ' + c + '">' + fp(q.price) + '</div><div class="vol num">' + fvol(q.volume) + ' 張</div></div>' +
      '<div class="chg num ' + c + '">' + arrow(q.change) + ' ' + fc(q.change, q.price) + '</div>' +
      '<div><span class="badge-pct num ' + limit + '">' + fpct(q.changePct) + '</span></div></div>';
  }

  var Watch = {
    enter: function () {
      this.render(true);
      api('home').then(function (d) { applyHome(d); if (S.view === Watch) Watch.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () {
      return api('home').then(function (d) { applyHome(d); if (S.view === Watch) Watch.render(); });
    },
    render: function (loading) {
      var rows;
      if (loading && !S.watchlist.length) {
        rows = Array.apply(null, Array(8)).map(function () { return '<div class="qrow"><div class="skeleton" style="height:30px;width:80%"></div><div></div><div></div><div class="skeleton" style="height:26px;width:70px;margin-left:auto"></div></div>'; }).join('');
      } else if (!S.watchlist.length) {
        rows = '<div class="empty"><div class="em">⭐</div>還沒有自選股<br>點右上角的搜尋加入想追蹤的股票<br><button class="btn sm primary" data-act="search">搜尋股票</button></div>';
      } else {
        rows = S.watchlist.map(function (s) { return quoteRow(S.quotes[s], s); }).join('');
      }
      var acc = S.account;
      var summary = acc ? '<div class="banner" data-go="portfolio" style="background:var(--surface);color:var(--text-2);justify-content:space-between">' +
        '<span>總資產 <b class="num" style="color:var(--text)">' + fm(acc.equity) + '</b></span>' +
        '<span>今日 <b class="num ' + cls(acc.todayPnl) + '">' + fsm(acc.todayPnl) + '</b></span>' +
        '<span>報酬 <b class="num ' + cls(acc.roi) + '">' + fpct(acc.roi) + '</b></span></div>' : '';
      layout('watch', summary + '<div class="section-h"><span>自選股 ' + (S.watchlist.length ? '<span class="muted">(' + S.watchlist.length + ')</span>' : '') + '</span><button class="act" data-act="search">＋ 新增</button></div>' +
        '<div class="qhead" style="top:auto;position:static"><span>名稱</span><span>成交</span><span>漲跌</span><span>漲幅</span></div>' + rows +
        (S.market && S.market.status && !S.market.status.open && !Api.demo ? '<div class="note">目前' + esc(S.market.status.reason) + '，顯示的是最後成交價。收盤時下的單會變成預約單，下一個交易日開盤後撮合。</div>' : ''),
        topbar({ title: '模擬股市', strip: true }));
    }
  };

  /* ================= 個股 ================= */
  var chart = null;
  var Stock = {
    sym: '', bars: [],
    enter: function (r) {
      this.sym = r.arg; this.bars = [];
      this.render();
      var self = this;
      Promise.all([api('quotes', { symbols: this.sym }), api('history', { symbol: this.sym, months: 12 })]).then(function (res) {
        Object.assign(S.quotes, res[0]);
        self.bars = res[1].bars || [];
        if (S.view !== Stock || self.sym !== r.arg) return;
        if (!res[0][self.sym]) { toast('查無此股票：' + self.sym, 'err'); }
        self.render();
      }).catch(function (e) { toast(e.message, 'err'); });
      if (!S.watchlist.length) api('watchlist').then(function (d) { S.watchlist = d.watchlist; Object.assign(S.quotes, d.quotes); if (S.view === Stock) self.updateStar(); });
    },
    poll: function () {
      var self = this;
      return api('quotes', { symbols: this.sym }).then(function (q) {
        Object.assign(S.quotes, q);
        var nq = q[self.sym];
        if (nq && self.bars.length && nq.date && nq.open) {
          var last = self.bars[self.bars.length - 1];
          var bar = [nq.date, nq.open, nq.high, nq.low, nq.price, nq.volume];
          if (last[0] === nq.date) self.bars[self.bars.length - 1] = bar; else if (last[0] < nq.date) self.bars.push(bar);
        }
        if (S.view === Stock) self.render(true);
      });
    },
    updateStar: function () {
      var b = document.querySelector('.star-btn');
      if (!b) return;
      var on = S.watchlist.indexOf(this.sym) >= 0;
      b.classList.toggle('on', on);
      b.innerHTML = icon(on ? 'i-star' : 'i-star-o');
    },
    render: function (partial) {
      var q = S.quotes[this.sym];
      var c = q ? cls(q.change) : 'flat';
      var head = '<div class="stock-head"><div class="row1">' +
        '<div class="px num ' + c + '">' + (q ? fp(q.price) : '--') + '</div>' +
        '<div class="chg num ' + c + '"><span>' + (q ? arrow(q.change) + ' ' + fc(q.change, q.price) : '') + '</span><span>' + (q ? fpct(q.changePct) : '') + '</span></div>' +
        '<div class="tm">' + (q ? (q.market === 'otc' ? '上櫃' : '上市') + ' ' + esc(this.sym) + '<br>' + esc(q.time || '') : '') + '</div></div></div>';
      var o = function (k, v, cc) { return '<div><span class="k">' + k + '</span><span class="v num ' + (cc || '') + '">' + v + '</span></div>'; };
      var ohlc = q ? '<div class="ohlc">' +
        o('開', fp(q.open), cls(q.open - q.prevClose)) + o('高', fp(q.high), cls(q.high - q.prevClose)) + o('低', fp(q.low), cls(q.low - q.prevClose)) + o('昨收', fp(q.prevClose)) +
        o('量', fvol(q.volume)) + o('漲停', fp(q.limitUp), 'up') + o('跌停', fp(q.limitDown), 'down') + o('振幅', q.prevClose && q.high ? ((q.high - q.low) / q.prevClose * 100).toFixed(2) + '%' : '--') +
        '</div>' : '<div class="ohlc"><div class="skeleton" style="height:58px;grid-column:span 4"></div></div>';
      if (partial && document.getElementById('stock-head')) {
        document.getElementById('stock-head').innerHTML = head + ohlc;
        document.getElementById('book').innerHTML = bookHtml(q);
        if (chart) chart.setData(this.bars, S.kRange);
        return;
      }
      var ranges = [[40, '2月'], [60, '3月'], [120, '6月'], [250, '1年']];
      var inner = '<div id="stock-head">' + head + ohlc + '</div>' +
        '<div class="k-tools"><span class="muted" style="font-size:12px;margin-right:auto">日K</span>' + ranges.map(function (r) {
          return '<button class="chip ' + (S.kRange === r[0] ? 'on' : '') + '" data-krange="' + r[0] + '">' + r[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="k-legend num" id="k-legend"></div>' +
        '<canvas class="k-canvas" id="kc"></canvas>' +
        '<div class="section-h"><span>最佳五檔</span><span class="muted" style="font-weight:400;font-size:11px">點價格可直接下單</span></div>' +
        '<div id="book">' + bookHtml(q) + '</div>' +
        '<div style="height:80px"></div>' +
        '<div class="action-bar"><button class="star-btn" data-act="star" aria-label="自選">' + icon('i-star-o') + '</button>' +
        '<button class="btn buy" data-go="trade/' + this.sym + '?side=BUY">買進</button>' +
        '<button class="btn sell" data-go="trade/' + this.sym + '?side=SELL">賣出</button></div>';
      layout('', inner, topbar({ title: esc(q ? q.name : this.sym) + ' <small class="num">' + esc(this.sym) + '</small>', back: true }));
      this.updateStar();
      var legend = document.getElementById('k-legend');
      chart = new Charts.Candle(document.getElementById('kc'), {
        onHover: function (b, m, prevC) {
          if (!b) { legend.innerHTML = ''; return; }
          var cc = cls(b[4] - (prevC || b[1]));
          legend.innerHTML = '<span class="d">' + b[0].slice(0, 4) + '/' + b[0].slice(4, 6) + '/' + b[0].slice(6) + '</span>' +
            '<span>開 <b class="' + cc + '">' + fp(b[1]) + '</b></span><span>高 <b class="' + cc + '">' + fp(b[2]) + '</b></span>' +
            '<span>低 <b class="' + cc + '">' + fp(b[3]) + '</b></span><span>收 <b class="' + cc + '">' + fp(b[4]) + '</b></span>' +
            '<span style="color:' + Charts.colors.ma5 + '">MA5 ' + (m.ma5 ? fp(m.ma5) : '-') + '</span>' +
            '<span style="color:' + Charts.colors.ma20 + '">MA20 ' + (m.ma20 ? fp(m.ma20) : '-') + '</span>' +
            '<span style="color:' + Charts.colors.ma60 + '">MA60 ' + (m.ma60 ? fp(m.ma60) : '-') + '</span>';
        }
      });
      chart.setData(this.bars, S.kRange);
    }
  };

  function bookHtml(q) {
    if (!q || (!q.bids.length && !q.asks.length)) return '<div class="note">目前沒有五檔資料（收盤後或資料尚未更新）</div>';
    var max = 1;
    q.bids.concat(q.asks).forEach(function (l) { max = Math.max(max, l[1]); });
    var rows = [];
    for (var i = 0; i < 5; i++) {
      var b = q.bids[i], a = q.asks[i];
      rows.push('<div style="display:contents">' +
        '<div class="book-col bid">' + (b ? '<div class="lv" data-price="' + b[0] + '" data-side="SELL"><div class="bar" style="width:' + (b[1] / max * 100) + '%"></div><span class="num t2">' + fm(b[1]) + '</span><span class="num ' + cls(b[0] - q.prevClose) + '">' + fp(b[0]) + '</span></div>' : '<div class="lv"></div>') + '</div>' +
        '<div class="book-col ask">' + (a ? '<div class="lv" data-price="' + a[0] + '" data-side="BUY"><div class="bar" style="width:' + (a[1] / max * 100) + '%"></div><span class="num ' + cls(a[0] - q.prevClose) + '">' + fp(a[0]) + '</span><span class="num t2">' + fm(a[1]) + '</span></div>' : '<div class="lv"></div>') + '</div></div>');
    }
    return '<div class="book-h" style="grid-template-columns:1fr 1fr 1fr 1fr"><span>買量</span><span style="text-align:right">買價</span><span style="text-align:left;padding-left:12px">賣價</span><span>賣量</span></div>' +
      '<div class="book">' + rows.join('') + '</div>';
  }

  /* ================= 下單 ================= */
  var Trade = {
    enter: function (r) {
      var t = S.trade;
      var sym = r.arg || t.symbol || S.watchlist[0] || '2330';
      if (sym !== t.symbol) { t.price = ''; }
      t.symbol = sym;
      localStorage.setItem('twsim-last-symbol', sym);
      if (r.q.side) t.side = r.q.side === 'SELL' ? 'SELL' : 'BUY';
      if (r.q.price) { t.price = r.q.price; t.type = 'LIMIT'; }
      this.render();
      var self = this;
      Promise.all([api('quotes', { symbols: sym }), api('me')]).then(function (res) {
        Object.assign(S.quotes, res[0]); S.account = res[1];
        var q = res[0][sym];
        if (!q) toast('查無此股票：' + sym, 'err');
        if (q && !t.price) t.price = q.price;
        if (S.view === Trade) self.render();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () {
      var self = this;
      return api('quotes', { symbols: S.trade.symbol }).then(function (q) {
        Object.assign(S.quotes, q);
        if (S.view === Trade) self.update();
      });
    },
    shares: function () {
      var t = S.trade;
      var n = Math.max(0, Math.floor(Number(t.qty) || 0));
      return t.unit === 'lot' ? n * 1000 : Math.min(n, 999);
    },
    execPrice: function () {
      var t = S.trade, q = S.quotes[t.symbol];
      return t.type === 'MARKET' ? (q ? q.price : 0) : Number(t.price) || 0;
    },
    sellable: function () {
      var p = S.account && S.account.positions.filter(function (x) { return x.symbol === S.trade.symbol; })[0];
      return p ? p.shares - p.reservedShares : 0;
    },
    estHtml: function () {
      var t = S.trade, shares = this.shares(), px = this.execPrice();
      var amount = Math.round(px * shares), fee = shares && px ? calcFee(amount, shares) : 0;
      var tax = t.side === 'SELL' && shares && px ? calcTax(amount, t.symbol) : 0;
      var total = t.side === 'BUY' ? amount + fee : amount - fee - tax;
      return '<div class="r"><span>成交金額' + (t.type === 'MARKET' ? '（約）' : '') + '</span><span class="num">' + fm(amount) + '</span></div>' +
        '<div class="r"><span>手續費</span><span class="num">' + fm(fee) + '</span></div>' +
        (t.side === 'SELL' ? '<div class="r"><span>證交稅 ' + (/^00/.test(t.symbol) ? '0.1%' : '0.3%') + '</span><span class="num">' + fm(tax) + '</span></div>' : '') +
        '<div class="r total"><span>' + (t.side === 'BUY' ? '預估支出' : '預估入帳') + '</span><span class="num ' + (t.side === 'BUY' ? 'up' : 'down') + '">' + fm(total) + '</span></div>';
    },
    pickHtml: function () {
      var t = S.trade, q = S.quotes[t.symbol];
      var c = q ? cls(q.change) : 'flat';
      return '<div class="pick" data-act="search"><div><div class="nm">' + esc(q ? q.name : t.symbol) + '</div><div class="cd num">' + esc(t.symbol) + ' · 點此換股票</div></div>' +
        '<div class="px"><b class="num ' + c + '">' + (q ? fp(q.price) : '--') + '</b><span class="num ' + c + '" style="font-size:12px">' + (q ? arrow(q.change) + fc(q.change, q.price) + ' ' + fpct(q.changePct) : '') + '</span></div></div>';
    },
    sideBook: function () {
      var q = S.quotes[S.trade.symbol];
      if (!q) return '<div class="side-book"><div class="skeleton" style="height:220px;margin:6px"></div></div>';
      var max = 1;
      q.bids.concat(q.asks).forEach(function (l) { max = Math.max(max, l[1]); });
      var asks = q.asks.slice(0, 5).reverse(), bids = q.bids.slice(0, 5);
      var lv = function (l, col) {
        return '<div class="lv" data-price="' + l[0] + '"><div class="bar" style="width:' + (l[1] / max * 100) + '%;background:' + col + '"></div>' +
          '<span class="num ' + cls(l[0] - q.prevClose) + '">' + fp(l[0]) + '</span><span class="q num">' + fm(l[1]) + '</span></div>';
      };
      return '<div class="side-book"><div class="book-h" style="padding:2px 10px 4px"><span>賣價</span><span>量</span></div>' +
        (asks.length ? asks.map(function (l) { return lv(l, 'var(--down)'); }).join('') : '<div class="note" style="padding:4px 10px">無賣盤</div>') +
        '<div class="mid num ' + cls(q.change) + '" data-price="' + q.price + '">' + fp(q.price) + '</div>' +
        (bids.length ? bids.map(function (l) { return lv(l, 'var(--up)'); }).join('') : '<div class="note" style="padding:4px 10px">無買盤</div>') +
        '<div class="book-h" style="padding:4px 10px 0"><span>買價</span><span>量</span></div></div>';
    },
    render: function () {
      var t = S.trade, q = S.quotes[t.symbol], acc = S.account;
      var buy = t.side === 'BUY';
      var sellable = this.sellable();
      var info = buy
        ? '可用餘額 <b class="num" style="color:var(--text)">' + (acc ? fm(acc.availableCash) : '--') + '</b>'
        : '可賣 <b class="num" style="color:var(--text)">' + lotText(sellable) + '</b>';
      var open = S.market && S.market.status ? S.market.status.open : true;
      var inner = this.pickHtml().replace('class="pick"', 'class="pick" id="pick"') +
        '<div class="trade-wrap"><div>' +
        '<div class="seg bs"><button class="buy ' + (buy ? 'on' : '') + '" data-side="BUY">買進</button><button class="sell ' + (!buy ? 'on' : '') + '" data-side="SELL">賣出</button></div>' +
        '<div class="field"><label><span>委託價</span><span class="seg" style="padding:2px;gap:2px;margin-top:-4px"><button style="height:22px;font-size:11px;padding:0 8px" class="' + (t.type === 'LIMIT' ? 'on' : '') + '" data-type="LIMIT">限價</button><button style="height:22px;font-size:11px;padding:0 8px" class="' + (t.type === 'MARKET' ? 'on' : '') + '" data-type="MARKET">市價</button></span></label>' +
        '<div class="stepper ' + (t.type === 'MARKET' ? 'disabled' : '') + '"><button data-step="price:-1">−</button><input id="in-price" inputmode="decimal" value="' + (t.type === 'MARKET' ? '市價' : esc(t.price)) + '" ' + (t.type === 'MARKET' ? 'disabled' : '') + '><button data-step="price:1">＋</button></div>' +
        (q ? '<div class="quick"><button data-setprice="' + q.limitDown + '" class="down">跌停</button><button data-setprice="' + ((q.bids[0] || [q.price])[0]) + '">買一</button><button data-setprice="' + ((q.asks[0] || [q.price])[0]) + '">賣一</button><button data-setprice="' + q.limitUp + '" class="up">漲停</button></div>' : '') +
        '</div>' +
        '<div class="field"><label><span>數量</span><span class="seg" style="padding:2px;gap:2px;margin-top:-4px"><button style="height:22px;font-size:11px;padding:0 8px" class="' + (t.unit === 'lot' ? 'on' : '') + '" data-unit="lot">整股(張)</button><button style="height:22px;font-size:11px;padding:0 8px" class="' + (t.unit === 'odd' ? 'on' : '') + '" data-unit="odd">零股(股)</button></span></label>' +
        '<div class="stepper"><button data-step="qty:-1">−</button><input id="in-qty" inputmode="numeric" value="' + esc(t.qty) + '"><button data-step="qty:1">＋</button></div>' +
        '<div class="quick">' + (t.unit === 'lot' ? [1, 2, 5, 10] : [1, 10, 100, 500]).map(function (n) { return '<button data-setqty="' + n + '">' + n + '</button>'; }).join('') + '</div></div>' +
        '<div class="field"><label><span>' + info + '</span><span id="lot-text" class="num">' + lotText(this.shares()) + '</span></label></div>' +
        '<div class="est" id="est">' + this.estHtml() + '</div>' +
        '<button class="btn block ' + (buy ? 'buy' : 'sell') + '" style="margin-top:12px" data-act="submit-order">' + (buy ? '買進' : '賣出') + (open ? '' : '（預約）') + '</button>' +
        '</div><div id="sidebook">' + this.sideBook() + '</div></div>' +
        '<div class="note">・整股 1 張 = 1,000 股；零股 1–999 股。<br>・限價單：價格到了才成交，當日收盤沒成交自動失效。<br>・市價單：用目前成交價立即成交。<br>・手續費 0.1425%（整股最低 20 元、零股最低 1 元），賣出另收證交稅。</div>';
      layout('trade', inner, topbar({ title: '下單' }));
      this.bindInputs();
    },
    update: function () {
      var pick = document.getElementById('pick');
      if (pick) pick.outerHTML = this.pickHtml().replace('class="pick"', 'class="pick" id="pick"');
      var sb = document.getElementById('sidebook');
      if (sb) sb.innerHTML = this.sideBook();
      this.updateEst();
    },
    updateEst: function () {
      var est = document.getElementById('est');
      if (est) est.innerHTML = this.estHtml();
      var lt = document.getElementById('lot-text');
      if (lt) lt.textContent = lotText(this.shares());
    },
    bindInputs: function () {
      var self = this;
      var ip = document.getElementById('in-price'), iq = document.getElementById('in-qty');
      if (ip) ip.addEventListener('input', function () { S.trade.price = ip.value; self.updateEst(); });
      if (iq) iq.addEventListener('input', function () { S.trade.qty = iq.value.replace(/[^\d]/g, ''); self.updateEst(); });
    },
    step: function (what, dir) {
      var t = S.trade, q = S.quotes[t.symbol];
      if (what === 'price') {
        if (t.type === 'MARKET') return;
        var p = Number(t.price) || (q ? q.price : 0);
        var tk = tickSize(dir > 0 ? p : p - 0.0001);
        p = r2(Math.round(p / tk) * tk + dir * tk);
        if (q && q.limitUp) p = Math.min(Math.max(p, q.limitDown), q.limitUp);
        t.price = p;
        document.getElementById('in-price').value = fp(p);
      } else {
        var n = Math.max(1, (Number(t.qty) || 0) + dir);
        if (t.unit === 'odd') n = Math.min(n, 999);
        t.qty = n;
        document.getElementById('in-qty').value = n;
      }
      this.updateEst();
    },
    submit: function () {
      var t = S.trade, q = S.quotes[t.symbol];
      var shares = this.shares();
      if (!q) return toast('請先選擇股票', 'err');
      if (!shares) return toast('請輸入數量', 'err');
      if (t.type === 'LIMIT' && !(Number(t.price) > 0)) return toast('請輸入價格', 'err');
      var buy = t.side === 'BUY';
      var px = this.execPrice();
      var amount = Math.round(px * shares), fee = calcFee(amount, shares), tax = buy ? 0 : calcTax(amount, t.symbol);
      var open = S.market && S.market.status ? S.market.status.open : true;
      var el = sheet('<h3>確認' + (buy ? '<span class="up">買進</span>' : '<span class="down">賣出</span>') + (open ? '' : '（預約單）') + '</h3>' +
        '<div class="confirm-grid">' +
        '<span class="k">股票</span><span class="v">' + esc(q.name) + ' ' + esc(t.symbol) + '</span>' +
        '<span class="k">價格</span><span class="v num">' + (t.type === 'MARKET' ? '市價（約 ' + fp(px) + '）' : fp(px)) + '</span>' +
        '<span class="k">數量</span><span class="v num">' + lotText(shares) + '</span>' +
        '<span class="k">手續費' + (buy ? '' : ' + 稅') + '</span><span class="v num">' + fm(fee + tax) + '</span>' +
        '<span class="k">' + (buy ? '預估支出' : '預估入帳') + '</span><span class="v num ' + (buy ? 'up' : 'down') + '" style="font-size:18px">' + fm(buy ? amount + fee : amount - fee - tax) + '</span>' +
        '</div>' +
        (open ? '' : '<div class="banner" style="margin:0 0 14px">現在不是交易時間，這張單會在下一個交易日開盤後撮合。</div>') +
        '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px"><button class="btn ghost" data-act="close-sheet">取消</button>' +
        '<button class="btn ' + (buy ? 'buy' : 'sell') + '" id="confirm-btn">確認送出</button></div>');
      el.querySelector('#confirm-btn').addEventListener('click', function () {
        var b = this;
        b.disabled = true; b.innerHTML = '<span class="spinner"></span>';
        api('order', { symbol: t.symbol, side: t.side, type: t.type, price: t.type === 'LIMIT' ? Number(t.price) : 0, shares: shares }).then(function (o) {
          closeSheet();
          if (o.status === 'FILLED') toast((o.side === 'BUY' ? '買進' : '賣出') + '成交 ' + o.name + ' ' + lotText(o.shares) + ' @ ' + fp(o.fillPrice), 'ok');
          else if (o.status === 'PENDING') toast('委託成功，等待成交', 'ok');
          else toast('委託失敗：' + (o.note || o.statusText), 'err');
          return api('me').then(function (a) { S.account = a; if (S.view === Trade) Trade.render(); });
        }).catch(function (err) { toast(err.message, 'err'); b.disabled = false; b.textContent = '確認送出'; });
      });
    }
  };

  /* ================= 庫存 ================= */
  var Portfolio = {
    equity: [],
    enter: function () {
      this.render();
      var self = this;
      Promise.all([api('me'), api('equity')]).then(function (r) {
        S.account = r[0]; self.equity = r[1];
        if (S.view === Portfolio) self.render();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () {
      var self = this;
      return api('me').then(function (a) { S.account = a; if (S.view === Portfolio) self.render(); });
    },
    render: function () {
      var a = S.account;
      if (!a) { layout('portfolio', '<div class="hero"><div class="skeleton" style="height:150px"></div></div>', topbar({ title: '我的庫存' })); return; }
      var gain = a.equity - a.initialCash;
      var hero = '<div class="hero"><div class="lbl">總資產（虛擬幣）' + (a.user.resets ? '<span class="pill">重置 ' + a.user.resets + ' 次</span>' : '') + '</div>' +
        '<div class="big num">' + fm(a.equity) + '</div>' +
        '<div class="sub num ' + cls(gain) + '">' + fsm(gain) + '（' + fpct(a.roi) + '）</div>' +
        '<canvas class="eq-canvas" id="eqc" style="margin-top:10px"></canvas>' +
        '<div class="hero-grid">' +
        '<div><div class="k">可用現金</div><div class="v num">' + fm(a.availableCash) + '</div></div>' +
        '<div><div class="k">股票市值</div><div class="v num">' + fm(a.marketValue) + '</div></div>' +
        '<div><div class="k">今日損益</div><div class="v num ' + cls(a.todayPnl) + '">' + fsm(a.todayPnl) + '</div></div>' +
        '<div><div class="k">未實現損益</div><div class="v num ' + cls(a.unrealized) + '">' + fsm(a.unrealized) + '</div></div>' +
        '<div><div class="k">已實現損益</div><div class="v num ' + cls(a.realized) + '">' + fsm(a.realized) + '</div></div>' +
        '<div><div class="k">委託占用</div><div class="v num">' + fm(a.reservedCash) + '</div></div>' +
        '</div></div>';
      var list = a.positions.length ? '<div class="hhead"><span>名稱 / 股數</span><span>現價</span><span>均價</span><span>損益 / 報酬</span></div>' + a.positions.map(function (p) {
        return '<div class="hrow" data-go="stock/' + p.symbol + '"><div><div class="nm">' + esc(p.name) + '</div><div class="s num">' + esc(p.symbol) + ' · ' + lotText(p.shares) + '</div></div>' +
          '<div><div class="v num ' + cls(p.change) + '">' + fp(p.price) + '</div><div class="s num ' + cls(p.change) + '">' + fpct(p.changePct) + '</div></div>' +
          '<div><div class="v num t2">' + fp(p.avgCost) + '</div><div class="s num">市值 ' + fm(p.value) + '</div></div>' +
          '<div><div class="v num ' + cls(p.pnl) + '">' + fsm(p.pnl) + '</div><div class="s num ' + cls(p.pnl) + '">' + fpct(p.pnlPct) + '</div></div></div>';
      }).join('') : '<div class="empty"><div class="em">💼</div>目前沒有持股<br>去自選股挑一檔，試試第一筆交易吧！<br><button class="btn sm primary" data-go="trade">去下單</button></div>';
      layout('portfolio', hero + '<div class="section-h"><span>持股明細 <span class="muted">(' + a.positions.length + ')</span></span><span class="muted" style="font-weight:400;font-size:11px">損益已扣賣出手續費與稅</span></div>' + list, topbar({ title: '我的庫存' }));
      var pts = this.equity.slice();
      if (pts.length < 2) pts.unshift(['start', a.initialCash]);
      Charts.drawLine(document.getElementById('eqc'), pts, a.initialCash);
    }
  };

  /* ================= 委託 ================= */
  var Orders = {
    list: null,
    enter: function () { this.list = null; this.render(); this.load(); },
    load: function () {
      var self = this;
      return api('orders', { filter: S.ordersFilter, limit: 150 }).then(function (l) {
        self.list = l;
        if (S.view === Orders) self.render();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () {
      return S.ordersFilter === 'pending' || (this.list || []).some(function (o) { return o.status === 'PENDING'; }) ? this.load().then(function () {
        return api('me').then(function (a) { S.account = a; });
      }) : Promise.resolve();
    },
    render: function () {
      var f = S.ordersFilter;
      var seg = '<div class="seg-wrap"><div class="seg">' + [['pending', '委託中'], ['filled', '已成交'], ['all', '全部']].map(function (x) {
        return '<button class="' + (f === x[0] ? 'on' : '') + '" data-ofilter="' + x[0] + '">' + x[1] + '</button>';
      }).join('') + '</div></div>';
      var body;
      if (!this.list) body = '<div style="padding:12px">' + '<div class="skeleton" style="height:56px;margin-bottom:8px"></div>'.repeat(4) + '</div>';
      else if (!this.list.length) body = '<div class="empty"><div class="em">📝</div>' + (f === 'pending' ? '沒有委託中的單' : '還沒有交易紀錄') + '</div>';
      else body = this.list.map(function (o) {
        var buy = o.side === 'BUY';
        var price = o.status === 'FILLED' ? fp(o.fillPrice) : (o.type === 'MARKET' ? '市價' : fp(o.limitPrice));
        var right = o.status === 'FILLED'
          ? '<div class="num" style="font-weight:700">' + fm(buy ? o.amount + o.fee : o.amount - o.fee - o.tax) + '</div>' +
            (o.pnl !== null && !buy ? '<div class="num ' + cls(o.pnl) + '" style="font-size:12px;margin-top:3px">損益 ' + fsm(o.pnl) + '</div>' : '<div class="muted num" style="font-size:12px;margin-top:3px">費 ' + fm(o.fee) + '</div>')
          : o.status === 'PENDING' ? '<button class="btn sm ghost" data-cancel="' + o.id + '">刪單</button>' : '';
        return '<div class="orow"><div class="side-tag ' + (buy ? 'buy' : 'sell') + '">' + (buy ? '買' : '賣') + '</div>' +
          '<div><div class="t1"><span data-go="stock/' + o.symbol + '">' + esc(o.name) + '</span><span class="muted num" style="font-size:12px">' + o.symbol + '</span><span class="st ' + o.status + '">' + o.statusText + '</span></div>' +
          '<div class="t2 num">' + (o.type === 'MARKET' ? '市價' : '限價') + ' ' + price + ' · ' + lotText(o.shares) + ' · ' + tm(o.status === 'FILLED' ? o.filledAt : o.createdAt) + '</div>' +
          (o.note ? '<div class="t2" style="margin-top:2px">' + esc(o.note) + '</div>' : '') + '</div>' +
          '<div class="rt">' + right + '</div></div>';
      }).join('');
      layout('orders', seg + body, topbar({ title: '委託 / 成交' }));
    }
  };

  /* ================= 排行 ================= */
  var Rank = {
    data: null,
    enter: function () {
      this.render();
      var self = this;
      api('leaderboard').then(function (d) { self.data = d; if (S.view === Rank) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () { var self = this; return api('leaderboard').then(function (d) { self.data = d; if (S.view === Rank) self.render(); }); },
    render: function () {
      var d = this.data;
      var me = S.user ? S.user.displayName : '';
      var body;
      if (!d) body = '<div style="padding:12px"><div class="skeleton" style="height:130px"></div></div>';
      else {
        var top = d.rows.slice(0, 3);
        var pod = function (r, n) {
          if (!r) return '<div></div>';
          return '<div class="pod p' + n + '"><div class="av">' + ['🥇', '🥈', '🥉'][n - 1] + '</div><div class="nm">' + esc(r.displayName) + '</div>' +
            '<div class="roi num ' + cls(r.roi) + '">' + fpct(r.roi) + '</div><div class="muted num" style="font-size:11px;margin-top:2px">' + fm(r.equity) + '</div></div>';
        };
        body = '<div class="podium">' + pod(top[1], 2) + pod(top[0], 1) + pod(top[2], 3) + '</div>' +
          '<div class="section-h"><span>報酬率排行 <span class="muted">(共 ' + d.total + ' 人)</span></span><span class="muted" style="font-weight:400;font-size:11px">每分鐘更新</span></div>' +
          d.rows.map(function (r) {
            return '<div class="rrow ' + (r.displayName === me ? 'me' : '') + '"><div class="rank-n num ' + (r.rank <= 3 ? 'm' + r.rank : '') + '">' + r.rank + '</div>' +
              '<div><div style="font-weight:600">' + esc(r.displayName) + (r.displayName === me ? ' <span class="pill demo" style="padding:1px 6px">我</span>' : '') + '</div><div class="muted num" style="font-size:12px">總資產 ' + fm(r.equity) + (r.resets ? ' · 重置 ' + r.resets + ' 次' : '') + '</div></div>' +
              '<div class="num ' + cls(r.roi) + '" style="font-weight:800;font-size:15px">' + fpct(r.roi) + '</div></div>';
          }).join('');
      }
      layout('rank', body, topbar({ title: '排行榜' }));
    }
  };

  /* ================= 搜尋 ================= */
  function openSearch() {
    var el = sheet('<div class="search-panel" data-stop><div class="search-bar"><button class="icon-btn" data-act="close-sheet">' + icon('i-back') + '</button>' +
      '<input class="input" id="sq" placeholder="輸入代號或名稱，例如 2330、台積" autocomplete="off" inputmode="search"></div>' +
      '<div class="sres" id="sres"><div class="note">熱門：' + ['2330', '0050', '2317', '2454', '00878', '2603'].map(function (s) { return '<button class="chip" data-sq="' + s + '" style="margin:4px 4px 0 0">' + s + '</button>'; }).join('') + '</div></div></div>', { full: true });
    var input = el.querySelector('#sq');
    var timer = null, seq = 0;
    function run(v) {
      var my = ++seq;
      if (!v.trim()) return;
      document.getElementById('sres').innerHTML = '<div class="note"><span class="spinner" style="display:inline-block;vertical-align:middle"></span></div>';
      api('search', { q: v }).then(function (list) {
        if (my !== seq) return;
        var box = document.getElementById('sres');
        if (!box) return;
        box.innerHTML = list.length ? list.map(function (s) {
          var on = S.watchlist.indexOf(s.symbol) >= 0;
          return '<div class="srow"><div class="grow" data-pick="' + s.symbol + '"><div class="nm">' + esc(s.name) + '</div><div class="cd num">' + s.symbol + ' · ' + (s.market === 'otc' ? '上櫃' : '上市') + '</div></div>' +
            '<button class="star-btn ' + (on ? 'on' : '') + '" data-watch="' + s.symbol + '">' + icon(on ? 'i-star' : 'i-star-o') + '</button></div>';
        }).join('') : '<div class="empty">找不到「' + esc(v) + '」<br><span style="font-size:12px">股票清單每天收盤後更新，新上市的股票隔天才會出現</span></div>';
      }).catch(function (e) { toast(e.message, 'err'); });
    }
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { run(input.value); }, 250); });
    el.addEventListener('click', function (e) {
      var c = e.target.closest('[data-sq]');
      if (c) { input.value = c.dataset.sq; run(c.dataset.sq); }
    });
    setTimeout(function () { input.focus(); }, 50);
  }

  function toggleWatch(sym, btn) {
    var on = S.watchlist.indexOf(sym) >= 0;
    return api(on ? 'watchRemove' : 'watchAdd', { symbol: sym }).then(function (wl) {
      S.watchlist = wl;
      toast(on ? '已從自選移除' : '已加入自選', 'ok');
      if (btn) { btn.classList.toggle('on', !on); btn.innerHTML = icon(!on ? 'i-star' : 'i-star-o'); }
    }).catch(function (e) { toast(e.message, 'err'); });
  }

  /* ================= 帳戶選單 ================= */
  function openMenu() {
    var u = S.user || (S.account && S.account.user) || {};
    var c = S.config || {};
    var el = sheet('<h3>' + esc(u.displayName || '') + ' <small class="muted" style="font-weight:400">@' + esc(u.username || '') + '</small></h3>' +
      '<div class="menu-item"><span>模式</span><span class="muted">' + (Api.demo ? '示範（模擬行情）' : '正式（證交所行情）') + '</span></div>' +
      '<div class="menu-item"><span>起始資金</span><span class="num muted">' + fm(c.initialCash || 1000000) + '</span></div>' +
      '<div class="menu-item"><span>手續費</span><span class="num muted">' + ((c.feeRate || 0.001425) * 100).toFixed(4) + '%' + (c.feeDiscount && c.feeDiscount < 1 ? ' × ' + c.feeDiscount * 10 + ' 折' : '') + '</span></div>' +
      '<div class="menu-item"><span>交易時間</span><span class="muted">' + (c.alwaysOpen ? '練習模式：全天' : '週一至週五 09:00–13:30') + '</span></div>' +
      '<button class="menu-item" style="width:100%" data-act="reset">重置帳戶（回到起始資金）<span>›</span></button>' +
      (Api.demo ? '<button class="menu-item danger" style="width:100%" data-act="demo-wipe">清除這台裝置的示範資料<span>›</span></button>' : '') +
      '<button class="menu-item danger" style="width:100%" data-act="logout">登出<span>›</span></button>');
    void el;
  }

  /* ================= 事件 ================= */
  document.addEventListener('click', function (e) {
    var t = e.target;
    var overlay = t.closest('.overlay');
    if (overlay && t === overlay) { closeSheet(); return; }
    var a = t.closest('[data-act]');
    var g = t.closest('[data-go]');
    if (a) {
      var act = a.dataset.act;
      if (act === 'close-sheet') { closeSheet(); return; }
      if (act === 'back') { if (history.length > 1) history.back(); else go('watch'); return; }
      if (act === 'search') { openSearch(); return; }
      if (act === 'menu') { openMenu(); return; }
      if (act === 'auth-login') { renderAuth('login'); return; }
      if (act === 'auth-register') { renderAuth('register'); return; }
      if (act === 'submit-order') { Trade.submit(); return; }
      if (act === 'star') { toggleWatch(Stock.sym, a); return; }
      if (act === 'logout') { closeSheet(); logout(); return; }
      if (act === 'demo-wipe') { if (confirmInline(a, '再按一次確認清除')) Api.resetDemo(); return; }
      if (act === 'reset') {
        if (!confirmInline(a, '再按一次確認：持股與委託會清空')) return;
        api('reset').then(function (acc) { S.account = acc; closeSheet(); toast('帳戶已重置為 ' + fm(acc.cash), 'ok'); route(); }).catch(function (err) { toast(err.message, 'err'); });
        return;
      }
    }
    var pick = t.closest('[data-pick]');
    if (pick) {
      closeSheet();
      if (S.view === Trade) go('trade/' + pick.dataset.pick); else go('stock/' + pick.dataset.pick);
      return;
    }
    var w = t.closest('[data-watch]');
    if (w) { toggleWatch(w.dataset.watch, w); return; }
    var lv = t.closest('[data-price]');
    if (lv && S.view === Stock) { go('trade/' + Stock.sym + '?side=' + (lv.dataset.side || 'BUY') + '&price=' + lv.dataset.price); return; }
    if (lv && S.view === Trade) {
      S.trade.type = 'LIMIT'; S.trade.price = Number(lv.dataset.price);
      Trade.render(); return;
    }
    if (g) { go(g.dataset.go); return; }
    var d;
    if ((d = t.closest('[data-side]')) && S.view === Trade) { S.trade.side = d.dataset.side; Trade.render(); return; }
    if ((d = t.closest('[data-type]')) && S.view === Trade) {
      S.trade.type = d.dataset.type;
      if (S.trade.type === 'LIMIT' && !Number(S.trade.price)) { var q = S.quotes[S.trade.symbol]; if (q) S.trade.price = q.price; }
      Trade.render(); return;
    }
    if ((d = t.closest('[data-unit]')) && S.view === Trade) { S.trade.unit = d.dataset.unit; S.trade.qty = d.dataset.unit === 'lot' ? 1 : 100; Trade.render(); return; }
    if ((d = t.closest('[data-step]'))) { var p = d.dataset.step.split(':'); Trade.step(p[0], Number(p[1])); return; }
    if ((d = t.closest('[data-setprice]'))) { S.trade.type = 'LIMIT'; S.trade.price = Number(d.dataset.setprice); Trade.render(); return; }
    if ((d = t.closest('[data-setqty]'))) { S.trade.qty = Number(d.dataset.setqty); document.getElementById('in-qty').value = S.trade.qty; Trade.updateEst(); return; }
    if ((d = t.closest('[data-ofilter]'))) { S.ordersFilter = d.dataset.ofilter; Orders.enter(); return; }
    if ((d = t.closest('[data-krange]'))) {
      S.kRange = Number(d.dataset.krange);
      document.querySelectorAll('[data-krange]').forEach(function (b) { b.classList.toggle('on', Number(b.dataset.krange) === S.kRange); });
      if (chart) chart.setData(Stock.bars, S.kRange);
      return;
    }
    if ((d = t.closest('[data-cancel]'))) {
      if (!confirmInline(d, '確認刪單')) return;
      d.disabled = true;
      api('cancel', { id: d.dataset.cancel }).then(function () { toast('已刪單', 'ok'); Orders.load(); api('me').then(function (acc) { S.account = acc; }); })
        .catch(function (err) { toast(err.message, 'err'); d.disabled = false; });
    }
  });

  /** 第一次點：按鈕文字變成確認提示；三秒內再點一次才執行 */
  function confirmInline(btn, text) {
    if (btn.dataset.armed) return true;
    var old = btn.innerHTML;
    btn.dataset.armed = '1';
    btn.innerHTML = text;
    setTimeout(function () { if (btn.isConnected) { btn.innerHTML = old; delete btn.dataset.armed; } }, 3000);
    return false;
  }

  window.addEventListener('hashchange', route);
  window.addEventListener('resize', function () { if (chart && S.view === Stock) chart.draw(); });

  /* ================= 輪詢 ================= */
  setInterval(function () {
    if (!S.token || S.busy || document.hidden || !S.view || !S.view.poll) return;
    var open = Api.demo || (S.market && S.market.status && S.market.status.open);
    var every = (open ? CFG.POLL_OPEN_SEC || 10 : CFG.POLL_CLOSED_SEC || 60) * 1000;
    if (Date.now() - S.pollAt < every) return;
    S.pollAt = Date.now();
    S.busy = true;
    var jobs = [S.view.poll()];
    if (S.view !== Watch) jobs.push(refreshMarket());
    Promise.all(jobs).catch(function () {}).then(function () { S.busy = false; });
  }, 1000);

  /* ================= 啟動 ================= */
  api('config').then(function (c) { S.config = c; }).catch(function () {}).then(function () {
    S.pollAt = Date.now();
    refreshMarket().catch(function () {});
    route();
  });
})();
