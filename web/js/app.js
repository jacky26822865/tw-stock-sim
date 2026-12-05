/** 台股模擬交易 — 前端主程式（無框架、無建置步驟） */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var S = {
    token: localStorage.getItem('twsim-token') || '',
    user: null, account: null, watchlist: [], quotes: {}, market: null, config: null,
    lastPx: {}, view: null, params: {}, pollAt: 0, busy: false,
    trade: { symbol: localStorage.getItem('twsim-last-symbol') || '', side: 'BUY', type: 'LIMIT', price: '', qty: 1, unit: 'lot' },
    ordersFilter: 'pending', kRange: 60, openOrders: {}, kPeriod: (function () { try { return localStorage.getItem('twsim-kp') || 'D'; } catch (e) { return 'D'; } })(),
    kMain: 'MA', kSub: 'VOL'
  };
  var appEl = document.getElementById('app');
  (function () {
    var v = '';
    try { v = localStorage.getItem('twsim-kind') || ''; } catch (e) {}
    var p = v.split(',');
    if (p[0] === 'BOLL') S.kMain = 'BOLL';
    if (['KD', 'MACD', 'RSI'].indexOf(p[1]) >= 0) S.kSub = p[1];
  })();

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

  /* ================= 快取：先秀上次的資料，背景再更新 ================= */
  // 切換分頁時不用等後端（Apps Script 每次要 1–2 秒），畫面會馬上出來，新資料到了再無感替換。
  var CK = 'twsim-cache-v1';
  var C = (function () { try { var o = JSON.parse(localStorage.getItem(CK)); return o && o.t && o.t === S.token ? o.d : {}; } catch (e) { return {}; } })();
  var cTimer = null;
  function cget(k) { return C[k]; }
  function cset(k, v) {
    C[k] = v;
    clearTimeout(cTimer);
    cTimer = setTimeout(function () {
      var keep = {};
      Object.keys(C).forEach(function (x) { if (x.charAt(0) !== '~') keep[x] = C[x]; }); // ~ 開頭只放記憶體（K 線等大資料）
      try { localStorage.setItem(CK, JSON.stringify({ t: S.token, d: keep })); } catch (e) { /* 空間不夠就算了 */ }
    }, 400);
    return v;
  }
  function cclear() { C = {}; try { localStorage.removeItem(CK); } catch (e) {} }
  /** 呼叫 API 並把結果存進快取 */
  function capi(k, action, payload) { return api(action, payload).then(function (d) { return cset(k, d); }); }
  /** 資料沒變就不要重畫，避免輪詢時畫面閃動、展開的項目被收起 */
  function same(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; } }

  /* ================= 個人設定：下單版面、主題 ================= */
  var PREF_DEFAULT = { layout: 'pro', book: true, est: true, memo: true, notes: true, bookLeft: false, confirm: true };
  function mergePrefs(p) {
    p = p || {};
    var tr = Object.assign({}, PREF_DEFAULT, p.trade || {});
    if (['pro', 'simple', 'ladder', 'classic'].indexOf(tr.layout) < 0) tr.layout = 'pro';
    return { theme: p.theme === 'light' ? 'light' : 'dark', wcol: ['pct', 'vol', 'amp'].indexOf(p.wcol) >= 0 ? p.wcol : 'pct', trade: tr };
  }
  S.prefs = (function () { try { return mergePrefs(JSON.parse(localStorage.getItem('twsim-prefs'))); } catch (e) { return mergePrefs(); } })();
  var prefTimer = null, prefAt = 0;
  function setPrefs(patch) {
    var next = Object.assign({}, S.prefs, patch);
    if (patch.trade) next.trade = Object.assign({}, S.prefs.trade, patch.trade);
    S.prefs = mergePrefs(next);
    prefAt = Date.now();
    try { localStorage.setItem('twsim-prefs', JSON.stringify(S.prefs)); } catch (e) {}
    applyTheme();
    clearTimeout(prefTimer);
    prefTimer = setTimeout(function () {
      if (S.token && !S.oldBackend) api('prefs', { prefs: S.prefs }).catch(function () {});
    }, 800);
  }
  /** 換裝置登入時，套用存在後端的設定（剛改過的話以這台為準） */
  function applyServerPrefs(p) {
    if (!p || !(p.trade || p.theme || p.wcol) || Date.now() - prefAt < 15000) return;
    var m = mergePrefs(p);
    if (same(m, S.prefs)) return;
    S.prefs = m;
    try { localStorage.setItem('twsim-prefs', JSON.stringify(m)); } catch (e) {}
    applyTheme();
  }
  function applyTheme() {
    var light = S.prefs.theme === 'light';
    document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
    var mc = document.querySelector('meta[name=theme-color]');
    if (mc) mc.setAttribute('content', light ? '#ffffff' : '#0a0c10');
    if (window.Charts && Charts.setTheme) Charts.setTheme(light);
  }
  applyTheme();

  /** 經典版的「取價」：一鍵帶入漲停、賣一、成交、買一、跌停 */
  function openPricePick() {
    var q = S.quotes[S.trade.symbol];
    if (!q) return;
    var list = [['漲停', q.limitUp], ['賣一', (q.asks[0] || [])[0]], ['成交價', q.price], ['買一', (q.bids[0] || [])[0]], ['跌停', q.limitDown], ['昨收', q.prevClose]];
    sheet('<h3>取價</h3>' + list.filter(function (x) { return x[1]; }).map(function (x) {
      return '<button class="menu-item" style="width:100%" data-pp="' + x[1] + '"><span>' + x[0] + '</span><b class="num ' + cls(x[1] - q.prevClose) + '">' + fp(x[1]) + '</b></button>';
    }).join(''));
  }

  function openTradeSettings() {
    function body() {
      var P = S.prefs.trade;
      var lays = [['pro', '標準版', '五檔、試算、日記都在同一頁'], ['classic', '經典版', '券商 App 常見的表格式，按鈕大'], ['simple', '簡易版', '只留買賣必要欄位，最好上手'], ['ladder', '閃電下單', '價格階梯，點哪格就用哪個價']];
      var tg = function (k, label) { return '<button class="menu-item tgl ' + (P[k] ? 'on' : '') + '" style="width:100%" data-tp="' + k + '"><span>' + label + '</span><span class="sw"></span></button>'; };
      return '<h3>下單版面</h3><div class="lay-cards">' + lays.map(function (l) {
        return '<button class="lay-card ' + (P.layout === l[0] ? 'on' : '') + '" data-tl="' + l[0] + '"><div class="pv pv-' + l[0] + '"><i></i><i></i><i></i><i></i><i></i></div><b>' + l[1] + '</b><small>' + l[2] + '</small></button>';
      }).join('') + '</div>' +
        (P.layout === 'pro' ? '<div class="set-h">顯示區塊</div>' + tg('book', '五檔報價') + tg('est', '費用試算') + tg('memo', '交易日記') + tg('notes', '新手說明') +
          (P.book ? '<div class="menu-item"><span>五檔位置</span><span class="seg mini"><button class="' + (!P.bookLeft ? 'on' : '') + '" data-tbl="0">右邊</button><button class="' + (P.bookLeft ? 'on' : '') + '" data-tbl="1">左邊</button></span></div>' : '') : '') +
        (P.layout === 'simple' ? '<div class="set-h">顯示區塊</div>' + tg('memo', '交易日記') : '') +
        '<div class="set-h">下單</div>' + tg('confirm', '送出前再確認一次') +
        '<div class="set-h">介面主題</div><div class="theme-row">' +
        '<button class="theme-card t-dark ' + (S.prefs.theme === 'dark' ? 'on' : '') + '" data-th="dark"><i></i>深色</button>' +
        '<button class="theme-card t-light ' + (S.prefs.theme === 'light' ? 'on' : '') + '" data-th="light"><i></i>淺色</button></div>' +
        '<button class="btn primary block" data-act="close-sheet" style="margin-top:14px">完成</button>';
    }
    var el = sheet(body());
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tl],[data-tp],[data-tbl],[data-th]');
      if (!b) return;
      if (b.dataset.tl) setPrefs({ trade: { layout: b.dataset.tl } });
      else if (b.dataset.tp) { var o = {}; o[b.dataset.tp] = !S.prefs.trade[b.dataset.tp]; setPrefs({ trade: o }); }
      else if (b.dataset.tbl) setPrefs({ trade: { bookLeft: b.dataset.tbl === '1' } });
      else setPrefs({ theme: b.dataset.th });
      var sh = el.querySelector('.sheet'), st = sh.scrollTop;
      sh.innerHTML = '<div class="grab"></div>' + body();
      sh.scrollTop = st;
      if (S.view === Trade) Trade.render(); else if (S.view && S.view.render) S.view.render();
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
      '<h1>' + opts.title + '</h1>' + marketPill() + (opts.extra || '') +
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
    var views = { watch: Watch, stock: Stock, trade: Trade, portfolio: Portfolio, orders: Orders, rank: Rank, journal: Journal, missions: Missions,
      alerts: Alerts, glossary: Glossary, market: Market, contest: Contest, join: Join, profile: Profile };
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
          cclear();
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
    cclear(); S.watchlist = []; S.groups = null; S.missions = null; prefetched = false;
    localStorage.removeItem('twsim-token');
    if (silent) toast('請重新登入', 'err');
    renderAuth('login');
  }

  /* ================= 共用資料 ================= */
  /** ver：發出請求時的群組版本；這段期間本機改過群組的話，就不要用伺服器的舊資料蓋掉 */
  function applyHome(d, ver) {
    var fresh = !S.groupSaving && (ver === undefined ? !S.groups : ver === (S.groupVer || 0));
    S.account = d.account; S.user = d.account.user;
    if (d.groups) {
      S.hasGroups = true;
      if (fresh) { S.groups = d.groups; syncWatchlist(); }
    } else {
      S.hasGroups = false;
      S.legacyList = d.watchlist.slice();
      if (fresh) { S.groups = [{ name: '自選', symbols: d.watchlist.slice() }]; S.watchlist = d.watchlist; }
    }
    applyServerPrefs(S.user && S.user.prefs);
    Object.assign(S.quotes, d.quotes);
    S.market = d.market;
    if (d.alerts && d.alerts.length) {
      d.alerts.forEach(function (a, i) {
        setTimeout(function () { toast('🔔 ' + a.name + (a.cond === 'ABOVE' ? ' 漲到 ' : ' 跌到 ') + fp(a.price) + ' 了', 'ok'); }, i * 800);
      });
      api('alertSeen').catch(function () {});
    }
    if (d.account && d.account.hasWarning && !S.warned) { S.warned = true; toast('信用交易維持率偏低，請到庫存查看', 'err'); }
  }
  function refreshMarket() {
    return api('market').then(function (m) { S.market = m; });
  }
  /** 首頁載完後，在背景先把其他分頁的資料抓好，點過去就是秒開 */
  var prefetched = false;
  function prefetch() {
    if (prefetched || !S.token) return;
    prefetched = true;
    var jobs = [['me', 'me'], ['orders:' + S.ordersFilter, 'orders', { filter: S.ordersFilter, limit: 150 }], ['equity', 'equity'], ['leaderboard', 'leaderboard']];
    jobs.forEach(function (x, i) { setTimeout(function () { if (S.token) capi(x[0], x[1], x[2]).catch(function () {}); }, 600 + i * 300); });
  }

  /* ================= 自選 ================= */
  // 自選股分成多個群組（像看盤 App 的「自選1、自選2…」），左右滑切換；長按一檔可以拖曳排序，放開跳出選單（刪除、移到其他群組…）
  function groups() {
    if (!S.groups || !S.groups.length) S.groups = [{ name: '自選1', symbols: S.watchlist.slice() }];
    return S.groups;
  }
  function syncWatchlist() {
    var seen = {};
    S.watchlist = [];
    groups().forEach(function (g) { g.symbols.forEach(function (s) { if (!seen[s]) { seen[s] = 1; S.watchlist.push(s); } }); });
  }
  function holdSymbols() {
    var seen = {};
    return ((S.account && S.account.positions) || []).map(function (p) { return p.symbol; }).filter(function (s) { return seen[s] ? false : (seen[s] = 1); });
  }
  function curGroupIdx() {
    if (S.wg === 'hold') return 'hold';
    var n = Number(S.wg) || 0;
    return n < groups().length ? n : 0;
  }
  function curSymbols() {
    var i = curGroupIdx();
    return i === 'hold' ? holdSymbols() : groups()[i].symbols;
  }
  function setGroup(i) {
    S.wg = i;
    try { localStorage.setItem('twsim-wg', String(i)); } catch (e) {}
  }
  /** 改了群組後：先更新畫面，再存到後端（排隊送出，避免順序錯亂） */
  var groupChain = Promise.resolve();
  function saveGroups(msg) {
    S.groupVer = (S.groupVer || 0) + 1;
    syncWatchlist();
    var home = cget('home');
    if (home) { home.groups = S.groups; home.watchlist = S.watchlist; cset('home', home); }
    if (S.view === Watch) Watch.renderList();
    S.groupSaving = (S.groupSaving || 0) + 1;
    var snapshot = JSON.parse(JSON.stringify(S.groups));
    groupChain = groupChain.then(function () {
      if (!S.hasGroups) return legacySave(snapshot);
      return api('watchSave', { groups: snapshot }).then(function (g) {
        if (S.groupSaving === 1) { S.groups = g; syncWatchlist(); var h = cget('home'); if (h) { h.groups = g; cset('home', h); } }
      });
    }).then(function () { if (msg) toast(msg, 'ok'); }, function (e) { toast(e.message, 'err'); })
      .then(function () { S.groupSaving--; });
    return groupChain;
  }
  /** 舊版後端只有一個自選清單：只能新增 / 刪除 */
  function legacySave(snap) {
    var want = snap[0].symbols, have = S.legacyList || [];
    var jobs = want.filter(function (s) { return have.indexOf(s) < 0; }).map(function (s) { return ['watchAdd', s]; })
      .concat(have.filter(function (s) { return want.indexOf(s) < 0; }).map(function (s) { return ['watchRemove', s]; }));
    return jobs.reduce(function (p, j) { return p.then(function () { return api(j[0], { symbol: j[1] }).then(function (wl) { S.legacyList = wl; }); }); }, Promise.resolve());
  }
  function needGroupsBackend() {
    if (S.hasGroups) return false;
    toast('多個群組與排序要等管理者更新後端才能用', 'err');
    return true;
  }

  function lastCol(q) {
    var c = cls(q.change);
    if (S.prefs.wcol === 'vol') return '<div class="num vol-col">' + fvol(q.volume) + '</div>';
    if (S.prefs.wcol === 'amp') {
      var amp = q.prevClose && q.high ? (q.high - q.low) / q.prevClose * 100 : 0;
      return '<div class="num vol-col">' + amp.toFixed(2) + '%</div>';
    }
    var limit = q.price && q.limitUp && q.price >= q.limitUp ? 'limit-up' : q.price && q.limitDown && q.price <= q.limitDown ? 'limit-down' : c;
    return '<div><span class="badge-pct num ' + limit + '">' + fpct(q.changePct) + '</span></div>';
  }
  function quoteRow(q, sym) {
    if (!q) {
      return '<div class="qrow" data-sym="' + sym + '" data-go="stock/' + sym + '"><div><div class="nm">' + esc(sym) + '</div><div class="cd">' + esc(sym) + '</div></div>' +
        '<div class="px num muted">--</div><div class="chg num muted">--</div><div><span class="badge-pct flat num">--</span></div></div>';
    }
    var c = cls(q.change);
    var prev = S.lastPx[q.symbol];
    var flash = prev && prev !== q.price ? (q.price > prev ? 'flash-up' : 'flash-down') : '';
    S.lastPx[q.symbol] = q.price;
    return '<div class="qrow ' + flash + '" data-sym="' + q.symbol + '" data-go="stock/' + q.symbol + '">' +
      '<div><div class="nm">' + esc(q.name) + '</div><div class="cd"><span class="num">' + q.symbol + '</span>' + (q.market === 'otc' ? '<span class="mk">櫃</span>' : '') + '</div></div>' +
      '<div><div class="px num ' + c + '">' + fp(q.price) + '</div><div class="vol num">' + fvol(q.volume) + ' 張</div></div>' +
      '<div class="chg num ' + c + '">' + arrow(q.change) + ' ' + fc(q.change, q.price) + '</div>' +
      lastCol(q) + '</div>';
  }

  var WCOL = { pct: '漲幅', vol: '總量', amp: '振幅' };
  var Watch = {
    enter: function () {
      var old = cget('home');
      if (old && !S.watchlist.length) applyHome(Object.assign({}, old, { alerts: [] }));
      if (!S.missions && cget('missions')) S.missions = cget('missions');
      if (S.wg === undefined) { var w = null; try { w = localStorage.getItem('twsim-wg'); } catch (e) {} S.wg = w === 'hold' ? 'hold' : Number(w) || 0; }
      this.render(true);
      this.poll().catch(function (e) { toast(e.message, 'err'); }).then(prefetch);
      capi('missions', 'missions').then(function (m) { var ch = !same(m, S.missions); S.missions = m; if (ch && S.view === Watch) Watch.render(); }).catch(function () {});
    },
    poll: function () {
      var before = cget('home'), ver = S.groupVer || 0;
      return capi('home', 'home').then(function (d) {
        applyHome(d, ver);
        if (S.view === Watch && !same(before, d) && !G) Watch.render();
      });
    },
    tabsHtml: function () {
      var cur = curGroupIdx();
      return groups().map(function (g, i) {
        return '<button class="gtab ' + (cur === i ? 'on' : '') + '" data-wg="' + i + '">' + esc(g.name) + '<small class="num">' + g.symbols.length + '</small></button>';
      }).join('') + '<button class="gtab ' + (cur === 'hold' ? 'on' : '') + '" data-wg="hold">庫存</button>' +
        '<button class="gtab add" data-act="group-new" aria-label="新增群組">＋</button>';
    },
    listHtml: function (loading) {
      var syms = curSymbols();
      if (loading && !S.watchlist.length) {
        return Array.apply(null, Array(8)).map(function () { return '<div class="qrow"><div class="skeleton" style="height:30px;width:80%"></div><div></div><div></div><div class="skeleton" style="height:26px;width:70px;margin-left:auto"></div></div>'; }).join('');
      }
      if (!syms.length) {
        return curGroupIdx() === 'hold'
          ? '<div class="empty"><div class="em">💼</div>目前沒有庫存<br>買進股票後會自動出現在這裡</div>'
          : '<div class="empty"><div class="em">⭐</div>這個群組還沒有股票<br><button class="btn sm primary" data-act="search">＋ 加入股票</button></div>';
      }
      return syms.map(function (s) { return quoteRow(S.quotes[s], s); }).join('') +
        '<div class="wtip">左右滑動切換群組・長按可拖曳排序、刪除、移到其他群組</div>';
    },
    render: function (loading) {
      var acc = S.account;
      var summary = acc ? '<div class="banner" data-go="portfolio" style="background:var(--surface);color:var(--text-2);justify-content:space-between">' +
        '<span>總資產 <b class="num" style="color:var(--text)">' + fm(acc.equity) + '</b></span>' +
        '<span>今日 <b class="num ' + cls(acc.todayPnl) + '">' + fsm(acc.todayPnl) + '</b></span>' +
        '<span>報酬 <b class="num ' + cls(acc.roi) + '">' + fpct(acc.roi) + '</b></span></div>' : '';
      var upgrade = S.oldBackend ? '<div class="banner warn">⚙️ 網站已更新，但後端（Apps Script）還是舊版，部分新功能暫時不能用。請管理者照架設教學「從舊版更新」更新後端。</div>' : '';
      var mission = S.missions && S.missions.done < S.missions.total
        ? '<div class="banner" data-go="missions">🎯 新手任務 <b class="num">' + S.missions.done + '/' + S.missions.total + '</b>　完成任務學會投資基本功 ›</div>' : '';
      layout('watch', upgrade + summary + mission +
        '<div class="wsticky" id="wsticky"><div class="gtabs" id="gtabs">' + this.tabsHtml() + '</div>' +
        '<div class="qhead"><span>名稱</span><span>成交</span><span>漲跌</span><span class="wcol" data-act="wcol">' + WCOL[S.prefs.wcol] + ' ⇅</span></div></div>' +
        '<div class="wlist" id="wlist">' + this.listHtml(loading) + '</div>' +
        (S.market && S.market.status && !S.market.status.open && !Api.demo ? '<div class="note">目前' + esc(S.market.status.reason) + '，顯示的是最後成交價。收盤時下的單會變成預約單，下一個交易日開盤後撮合。</div>' : ''),
        topbar({ title: '模擬股市', strip: true, extra: S.oldBackend ? '' : '<button class="lay-btn" data-go="market">' + icon('i-rank') + '類股</button>' }));
      this.stick();
    },
    /** 只更新群組分頁與清單（切換群組、排序時用，不整頁重畫） */
    renderList: function (dir) {
      var tabs = document.getElementById('gtabs'), list = document.getElementById('wlist');
      if (!tabs || !list) return this.render();
      tabs.innerHTML = this.tabsHtml();
      list.innerHTML = this.listHtml();
      if (dir) { list.classList.remove('slide-l', 'slide-r'); void list.offsetWidth; list.classList.add(dir > 0 ? 'slide-l' : 'slide-r'); }
      var on = tabs.querySelector('.gtab.on');
      if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'center' });
    },
    stick: function () {
      var top = document.querySelector('.topbar'), st = document.getElementById('wsticky');
      if (top && st) st.style.top = top.offsetHeight + 'px';
    },
    switchBy: function (dir) {
      var n = groups().length, cur = curGroupIdx();
      var order = groups().map(function (g, i) { return i; }).concat(['hold']);
      var pos = order.indexOf(cur) + dir;
      if (pos < 0 || pos >= order.length) return false;
      setGroup(order[pos]);
      this.renderList(dir);
      return n;
    }
  };

  /* ---------- 手勢：左右滑切換群組、長按拖曳排序 ---------- */
  var G = null;
  function gPoint(e) { var p = e.touches ? e.touches[0] || e.changedTouches[0] : e; return { x: p.clientX, y: p.clientY }; }
  function gStart(e) {
    if (S.view !== Watch || (e.touches && e.touches.length > 1)) return;
    if (e.type === 'mousedown' && e.button !== 0) return;
    var row = e.target.closest('#wlist .qrow[data-sym]');
    var tab = e.target.closest('.gtab[data-wg]');
    if (!row && !tab && !e.target.closest('#wlist')) return;
    var p = gPoint(e);
    G = { x0: p.x, y0: p.y, x: p.x, y: p.y, sy0: window.scrollY, row: row, tab: tab, mode: null, mouse: e.type === 'mousedown' };
    if (row || (tab && tab.dataset.wg !== 'hold')) G.timer = setTimeout(gLong, 450);
  }
  function gMove(e) {
    if (!G) return;
    var p = gPoint(e);
    G.x = p.x; G.y = p.y;
    var dx = G.x - G.x0, dy = G.y - G.y0;
    if (G.mode === 'drag') { e.preventDefault(); dragMove(); return; }
    if (!G.mode && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      clearTimeout(G.timer);
      G.mode = !G.tab && Math.abs(dx) > Math.abs(dy) * 1.4 ? 'swipe' : 'scroll';
    }
    if (G.mode === 'swipe') {
      if (e.cancelable) e.preventDefault();
      var l = document.getElementById('wlist');
      if (l) { l.style.transition = 'none'; l.style.transform = 'translateX(' + Math.round(dx * 0.5) + 'px)'; l.style.opacity = String(1 - Math.min(Math.abs(dx) / 600, 0.4)); }
    }
  }
  function gEnd() {
    if (!G) return;
    clearTimeout(G.timer);
    var g = G;
    if (g.mode === 'swipe') {
      var l = document.getElementById('wlist');
      if (l) { l.style.transition = ''; l.style.transform = ''; l.style.opacity = ''; }
      var dx = g.x - g.x0;
      if (Math.abs(dx) > 60) Watch.switchBy(dx < 0 ? 1 : -1);
      S.noClick = Date.now();
    } else if (g.mode === 'drag') {
      dragEnd();
    } else if (g.mode === 'long') {
      releaseClick();
    }
    G = null;
  }
  function gLong() {
    if (!G || G.mode) return;
    S.noClick = Date.now() + 10000; // 長按之後的 click 不要觸發換頁
    if (navigator.vibrate) try { navigator.vibrate(12); } catch (e) {}
    if (G.tab) { G.mode = 'long'; openGroupSheet(Number(G.tab.dataset.wg)); return; }
    if (curGroupIdx() === 'hold' || !S.hasGroups) { G.mode = 'long'; openRowSheet(G.row.dataset.sym); return; }
    var list = document.getElementById('wlist');
    G.mode = 'drag';
    G.rows = [].slice.call(list.querySelectorAll('.qrow[data-sym]'));
    G.idx = G.rows.indexOf(G.row);
    G.h = G.row.offsetHeight;
    G.to = G.idx;
    G.row.classList.add('lifted');
    list.classList.add('dragging');
    // 拖到清單可見範圍的上下邊緣時自動捲動，越靠近邊緣捲越快；一直捲到清單最頂 / 最底
    G.auto = setInterval(function () {
      if (!G || G.mode !== 'drag') return;
      var st = document.getElementById('wsticky'), tb = document.querySelector('.tabbar');
      var topEdge = st ? st.getBoundingClientRect().bottom : 0;
      var botEdge = tb ? tb.getBoundingClientRect().top : window.innerHeight;
      var zone = 70, v = 0;
      if (G.y < topEdge + zone) v = -Math.ceil(Math.min(1, (topEdge + zone - G.y) / zone) * 14);
      else if (G.y > botEdge - zone) v = Math.ceil(Math.min(1, (G.y - (botEdge - zone)) / zone) * 14);
      if (!v) return;
      var before = window.scrollY;
      window.scrollBy(0, v);
      if (window.scrollY !== before) dragMove();
    }, 16);
  }
  function releaseClick() { setTimeout(function () { S.noClick = Date.now(); }, 0); }
  function dragMove() {
    var dy = (G.y + window.scrollY) - (G.y0 + G.sy0);
    G.row.style.transform = 'translateY(' + dy + 'px)';
    var to = Math.max(0, Math.min(G.rows.length - 1, G.idx + Math.round(dy / G.h)));
    if (to === G.to) return;
    G.to = to;
    G.rows.forEach(function (r, i) {
      if (r === G.row) return;
      var shift = (G.idx < to && i > G.idx && i <= to) ? -G.h : (G.idx > to && i < G.idx && i >= to) ? G.h : 0;
      r.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
    });
  }
  function dragEnd() {
    var g = G;
    clearInterval(g.auto);
    var list = document.getElementById('wlist');
    if (list) list.classList.remove('dragging');
    g.rows.forEach(function (r) { r.style.transform = ''; r.classList.remove('lifted'); });
    var moved = Math.abs((g.y + window.scrollY) - (g.y0 + g.sy0)) > 8;
    releaseClick();
    var sym = g.row.dataset.sym;
    if (!moved) { openRowSheet(sym); return; }
    if (g.to === g.idx) return;
    var arr = groups()[curGroupIdx()].symbols;
    arr.splice(g.idx, 1);
    arr.splice(g.to, 0, sym);
    saveGroups();
  }
  document.addEventListener('touchstart', gStart, { passive: true });
  document.addEventListener('touchmove', gMove, { passive: false });
  document.addEventListener('touchend', gEnd);
  document.addEventListener('touchcancel', gEnd);
  document.addEventListener('mousedown', gStart);
  document.addEventListener('mousemove', function (e) { if (G && G.mouse) gMove(e); });
  document.addEventListener('mouseup', function () { if (G && G.mouse) gEnd(); });
  document.addEventListener('contextmenu', function (e) {
    if (S.view === Watch && (e.target.closest('#wlist .qrow[data-sym]') || e.target.closest('.gtab[data-wg]'))) e.preventDefault();
  });

  /* ---------- 長按選單 ---------- */
  function openRowSheet(sym) {
    var cur = curGroupIdx(), q = S.quotes[sym];
    var inHold = cur === 'hold';
    var others = groups().map(function (g, i) { return [g, i]; }).filter(function (x) { return x[1] !== cur && x[0].symbols.indexOf(sym) < 0; });
    var title = '<h3>' + esc(q ? q.name : sym) + ' <small class="muted num" style="font-weight:400">' + sym + '</small></h3>';
    var trade = '<div class="sheet-2"><button class="btn buy" data-go="trade/' + sym + '?side=BUY">買進</button><button class="btn sell" data-go="trade/' + sym + '?side=SELL">賣出</button></div>';
    var items = '<button class="menu-item" style="width:100%" data-go="stock/' + sym + '">📈 看個股走勢<span>›</span></button>';
    if (!inHold && S.hasGroups) {
      items += '<button class="menu-item" style="width:100%" data-row="top:' + sym + '">⤒ 移到最上面<span></span></button>' +
        '<button class="menu-item" style="width:100%" data-row="bottom:' + sym + '">⤓ 移到最下面<span></span></button>';
    }
    if (S.hasGroups) {
      items += others.map(function (x) {
        return '<button class="menu-item" style="width:100%" data-row="' + (inHold ? 'copy' : 'move') + ':' + sym + ':' + x[1] + '">' + (inHold ? '⭐ 加入「' : '📂 移到「') + esc(x[0].name) + '」<span>›</span></button>';
      }).join('');
      if (!inHold) items += '<button class="menu-item" style="width:100%" data-act="group-new" data-move="' + sym + '">📂 移到新群組…<span>›</span></button>';
    }
    if (!inHold) items += '<button class="menu-item danger" style="width:100%" data-row="del:' + sym + '">🗑 從「' + esc(groups()[cur].name) + '」刪除<span></span></button>';
    sheet(title + trade + items);
  }
  function rowAction(spec) {
    var p = spec.split(':'), act = p[0], sym = p[1], to = Number(p[2]);
    var cur = curGroupIdx();
    var arr = cur === 'hold' ? null : groups()[cur].symbols;
    closeSheet();
    if (act === 'del') { arr.splice(arr.indexOf(sym), 1); saveGroups('已刪除 ' + stockName(sym)); return; }
    if (act === 'top' || act === 'bottom') { arr.splice(arr.indexOf(sym), 1); if (act === 'top') arr.unshift(sym); else arr.push(sym); saveGroups(); return; }
    var dest = groups()[to];
    if (!dest) return;
    if (dest.symbols.length >= 50) { toast('每個群組最多 50 檔', 'err'); return; }
    if (dest.symbols.indexOf(sym) < 0) dest.symbols.push(sym);
    if (act === 'move' && arr) arr.splice(arr.indexOf(sym), 1);
    saveGroups((act === 'move' ? '已移到「' : '已加入「') + dest.name + '」');
  }
  function openGroupSheet(i) {
    var g = groups()[i];
    if (!g) return;
    if (needGroupsBackend()) return;
    var n = groups().length;
    var el = sheet('<h3>群組設定</h3><div class="field"><label>群組名稱</label><input class="input" id="g-name" maxlength="10" value="' + esc(g.name) + '"></div>' +
      '<div class="sheet-2"><button class="btn ghost" data-gmove="-1" ' + (i === 0 ? 'disabled' : '') + '>← 往左移</button><button class="btn ghost" data-gmove="1" ' + (i === n - 1 ? 'disabled' : '') + '>往右移 →</button></div>' +
      (n > 1 ? '<button class="menu-item danger" style="width:100%" id="g-del">🗑 刪除這個群組（' + g.symbols.length + ' 檔）<span></span></button>' : '<div class="note" style="padding:6px 0">至少要保留一個群組</div>') +
      '<button class="btn primary block" id="g-save" style="margin-top:12px">儲存</button>');
    el.querySelector('#g-save').addEventListener('click', function () {
      var cur = groups()[i] || g; // 群組清單可能剛被重新整理過，要用最新的那份
      cur.name = el.querySelector('#g-name').value.trim().slice(0, 10) || cur.name;
      closeSheet(); saveGroups('已儲存');
    });
    [].forEach.call(el.querySelectorAll('[data-gmove]'), function (b) {
      b.addEventListener('click', function () {
        var d = Number(b.dataset.gmove), list = groups();
        var x = list.splice(i, 1)[0];
        list.splice(i + d, 0, x);
        if (curGroupIdx() === i) setGroup(i + d);
        closeSheet(); saveGroups();
      });
    });
    var del = el.querySelector('#g-del');
    if (del) del.addEventListener('click', function () {
      if (!confirmInline(del, '再按一次確認刪除「' + esc(g.name) + '」')) return;
      groups().splice(i, 1);
      setGroup(0);
      closeSheet(); saveGroups('已刪除群組');
    });
  }
  function openNewGroup(moveSym, addSym) {
    if (needGroupsBackend()) return;
    if (groups().length >= 10) { toast('群組最多 10 個', 'err'); return; }
    var el = sheet('<h3>新增群組</h3><div class="field"><label>群組名稱</label><input class="input" id="g-name" maxlength="10" placeholder="例如：ETF、存股、觀察中" value="自選' + (groups().length + 1) + '"></div>' +
      '<button class="btn primary block" id="g-save" style="margin-top:8px">建立</button>');
    var input = el.querySelector('#g-name');
    setTimeout(function () { input.select(); }, 50);
    el.querySelector('#g-save').addEventListener('click', function () {
      var name = input.value.trim().slice(0, 10) || ('自選' + (groups().length + 1));
      var from = curGroupIdx();
      var first = moveSym || addSym;
      groups().push({ name: name, symbols: first ? [first] : [] });
      if (moveSym && from !== 'hold') { var a = groups()[from].symbols; a.splice(a.indexOf(moveSym), 1); }
      setGroup(groups().length - 1);
      closeSheet(); saveGroups('已建立「' + name + '」');
    });
  }
  /** 個股頁的星星：選要加到哪些群組 */
  function openGroupPicker(sym) {
    if (!S.hasGroups) { toggleWatch(sym); return; }
    function body() {
      return '<h3>加入自選 <small class="muted" style="font-weight:400">' + esc(stockName(sym)) + '</small></h3>' +
        groups().map(function (g, i) {
          var on = g.symbols.indexOf(sym) >= 0;
          return '<button class="menu-item gpick ' + (on ? 'on' : '') + '" style="width:100%" data-gpick="' + i + '"><span>' + esc(g.name) + ' <small class="muted num">' + g.symbols.length + '</small></span><span class="ck">' + (on ? '✓' : '') + '</span></button>';
        }).join('') +
        '<button class="menu-item" style="width:100%" data-act="group-new" data-addsym="' + sym + '">＋ 新增群組<span>›</span></button>' +
        '<button class="btn primary block" data-act="close-sheet" style="margin-top:12px">完成</button>';
    }
    var el = sheet(body());
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-gpick]');
      if (!b) return;
      var g = groups()[Number(b.dataset.gpick)], k = g.symbols.indexOf(sym);
      if (k >= 0) g.symbols.splice(k, 1); else if (g.symbols.length >= 50) return toast('每個群組最多 50 檔', 'err'); else g.symbols.push(sym);
      el.querySelector('.sheet').innerHTML = '<div class="grab"></div>' + body();
      saveGroups();
      if (S.view === Stock) Stock.updateStar();
    });
  }

  /* ================= 名詞說明 ================= */
  function term(key, text) {
    return '<span class="term" data-term="' + key + '">' + (text || (window.GLOSSARY[key] || [key])[0]) + '</span>';
  }
  function openTerm(key) {
    var g = window.GLOSSARY[key];
    if (!g) return;
    sheet('<h3>📖 ' + esc(g[0]) + '</h3><p class="term-body">' + esc(g[1]) + '</p>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px"><button class="btn ghost" data-go="glossary">看全部名詞</button><button class="btn primary" data-act="close-sheet">我懂了</button></div>');
  }
  var KIND_TAG = { MARGIN: '<span class="kind-tag margin">資</span>', SHORT: '<span class="kind-tag short">券</span>', CASH: '' };

  /* ================= 個股 ================= */
  var chart = null;
  var KP_LIST = [['1', '1分'], ['3', '3分'], ['5', '5分'], ['15', '15分'], ['30', '30分'], ['60', '60分'], ['135', '135分'], ['D', '日'], ['W', '週'], ['M', '月']];
  /** 日 K 合併成週 K / 月 K（日期用該週 / 該月第一個交易日） */
  function groupBars(bars, p) {
    var out = [], cur = null, curKey = '';
    bars.forEach(function (b) {
      var d = new Date(Date.UTC(+b[0].slice(0, 4), +b[0].slice(4, 6) - 1, +b[0].slice(6, 8)));
      var key = p === 'M' ? b[0].slice(0, 6) : String(Math.floor((d.getTime() / 86400000 + 3) / 7)); // 週一開始
      if (key !== curKey) { cur = [b[0], b[1], b[2], b[3], b[4], b[5]]; out.push(cur); curKey = key; return; }
      cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.min(cur[3], b[3]); cur[4] = b[4]; cur[5] += b[5];
    });
    return out;
  }
  function kDate(k) {
    var p = S.kPeriod || 'D';
    if (k.length >= 12) return +k.slice(4, 6) + '/' + +k.slice(6, 8) + ' ' + k.slice(8, 10) + ':' + k.slice(10, 12);
    if (p === 'M') return k.slice(0, 4) + '/' + k.slice(4, 6);
    return k.slice(0, 4) + '/' + k.slice(4, 6) + '/' + k.slice(6) + (p === 'W' ? ' 週' : '');
  }

  /* ================= 盤後：籌碼、財務、基本資料 ================= */
  function ahGet(sym, kind) { return cget('ah:' + kind + ':' + sym); }
  function ahLoad(sym, kind) {
    var old = ahGet(sym, kind);
    if (old && Date.now() - (old._t || 0) < 30 * 60000) return Promise.resolve(old);
    return api('afterHours', { symbol: sym, kind: kind }).then(function (d) { d._t = Date.now(); return cset('ah:' + kind + ':' + sym, d); });
  }
  /** 盤後分頁打開時，先抓三個摘要（三大法人、EPS、股利） */
  function loadAfter(sym) {
    ['insti', 'eps', 'revenue'].forEach(function (k) {
      ahLoad(sym, k).then(function () {
        var el = document.getElementById('after');
        if (el && S.view === Stock && Stock.sym === sym && Stock.tab === 'after') el.innerHTML = afterHtml(sym);
      }).catch(function () {});
    });
  }
  function md(ymd) { ymd = String(ymd || ''); return ymd.length >= 8 ? +ymd.slice(4, 6) + '/' + +ymd.slice(6, 8) : ymd; }
  function bs(n) { return '<b class="num ' + cls(n) + '">' + (n > 0 ? '買超 ' : n < 0 ? '賣超 ' : '') + fm(Math.abs(n)) + ' 張</b>'; }
  function afterHtml(sym) {
    var etf = /^00/.test(sym);
    var ins = ahGet(sym, 'insti'), eps = ahGet(sym, 'eps'), rev = ahGet(sym, 'revenue');
    var loading = '<span class="skeleton" style="display:inline-block;width:110px;height:16px"></span>';
    var i0 = ins && ins.data && ins.data[0];
    var e0 = eps && eps.data && eps.data[0];
    var r0 = rev && rev.data && rev.data[0];
    var hl = function (key, label, val) { return '<button class="ah-hl" data-ah="' + key + '"><span>' + label + '</span><span>' + val + '</span><i>›</i></button>'; };
    var btn = function (key, label) { return '<button class="ah-btn" data-ah="' + key + '">' + label + '</button>'; };
    return '<div class="ah">' +
      '<div class="ah-h">籌碼 <small>' + term('insti', '什麼是籌碼？') + '</small></div>' +
      hl('insti', '三大法人', !ins ? loading : i0 ? md(i0.date) + ' 合計 ' + bs(i0.total) : '<span class="muted">暫無資料</span>') +
      '<div class="ah-grid">' + btn('insti', '三大法人') + btn('margin', '資券變化') + btn('holders', '股權分佈') + btn('whales', '集保大戶') +
      (etf ? '' : btn('directors', '董監持股')) + '</div>' +
      (etf ? '<div class="note">ETF 沒有財報與董監資料，可以看籌碼和股權分佈。</div>' :
        '<div class="ah-h">財務</div>' +
        hl('eps', '獲利能力', !eps ? loading : e0 ? e0.year + ' 年 Q' + e0.q + ' 累計 EPS <b class="num ' + cls(e0.eps) + '">' + e0.eps.toFixed(2) + '</b>' : '<span class="muted">暫無資料</span>') +
        hl('revenue', '月營收', !rev ? loading : r0 ? esc(r0.ym) + ' 年增 <b class="num ' + cls(r0.yoy) + '">' + fpct(r0.yoy) + '</b>' : '<span class="muted">暫無資料</span>') +
        '<div class="ah-grid">' + btn('revenue', '月營收表') + btn('eps', '損益表') + btn('dividend', '歷年股利') + '</div>' +
        '<div class="ah-h">基本</div><div class="ah-grid">' + btn('profile', '基本資料') + btn('dividend', '除權息') + '</div>') +
      '<div class="note">資料來源：證交所、櫃買中心、集保結算所、公開資訊觀測站的公開資料，每天收盤後更新（三大法人約下午 4 點後、財報依公布時間）。</div></div>';
  }
  var AH_TITLE = { insti: '三大法人買賣超', margin: '融資融券', holders: '股權分佈（集保）', whales: '集保大戶', directors: '董監持股', revenue: '月營收', eps: '損益表（最新一季累計）', dividend: '歷年股利', profile: '基本資料' };
  function openAfter(sym, key) {
    var kind = key === 'whales' ? 'holders' : key;
    var el = sheet('<h3>' + AH_TITLE[key] + ' <small class="muted" style="font-weight:400">' + esc(stockName(sym)) + '</small></h3><div id="ah-body"><div class="skeleton" style="height:160px"></div></div>');
    ahLoad(sym, kind).then(function (d) {
      var box = el.querySelector('#ah-body');
      if (box) box.innerHTML = d && d.data ? afterDetail(key, d.data, sym) : '<div class="empty" style="padding:30px 0">目前沒有這項資料<br><span style="font-size:12px">' + (key === 'insti' ? '上市股票的三大法人來自證交所網站，它目前不接受後端（Google 雲端）連線，所以暫時看不到；上櫃股票正常。' : '可能還沒公布，或這檔股票沒有這類資料') + '</span></div>';
    }).catch(function (e) { var box = el.querySelector('#ah-body'); if (box) box.innerHTML = '<div class="note">' + esc(e.message) + '</div>'; });
  }
  function tbl(head, rows, cls2) {
    return '<div class="ah-tbl ' + (cls2 || '') + '"><div class="tr th">' + head.map(function (h) { return '<span>' + h + '</span>'; }).join('') + '</div>' +
      rows.map(function (r) { return '<div class="tr">' + r.map(function (c) { return '<span class="num">' + c + '</span>'; }).join('') + '</div>'; }).join('') + '</div>';
  }
  function kv(list) { return '<div class="confirm-grid" style="margin-top:6px">' + list.map(function (x) { return '<span class="k">' + x[0] + '</span><span class="v num">' + x[1] + '</span>'; }).join('') + '</div>'; }
  function signed(n) { return '<span class="' + cls(n) + '">' + (n > 0 ? '+' : '') + fm(n) + '</span>'; }
  function money(k) { k = Number(k) || 0; return Math.abs(k) >= 1e5 ? (k / 1e5).toFixed(2) + ' 億' : fm(k) + ' 千'; } // 單位：千元
  var HOLD_LV = ['1–999 股', '1–5 張', '5–10 張', '10–15 張', '15–20 張', '20–30 張', '30–40 張', '40–50 張', '50–100 張', '100–200 張', '200–400 張', '400–600 張', '600–800 張', '800–1000 張', '1000 張以上'];
  function afterDetail(key, d, sym) {
    if (key === 'insti') {
      var sum = d.reduce(function (a, x) { return a + x.total; }, 0);
      return '<div class="note" style="padding:0 0 8px">單位：張。外資、投信、自營商是三種大型法人，連續買超常被當成看好的訊號。</div>' +
        tbl(['日期', '外資', '投信', '自營商', '合計'], d.map(function (x) { return [md(x.date), signed(x.foreign), signed(x.trust), signed(x.dealer), '<b>' + signed(x.total) + '</b>']; })) +
        '<div class="ah-sum">近 ' + d.length + ' 日合計 ' + bs(sum) + '</div>';
    }
    if (key === 'margin') {
      var m = d[0];
      return '<div class="note" style="padding:0 0 8px">單位：張。' + term('margin', '融資') + '餘額增加代表散戶借錢買進變多；' + term('short', '融券') + '餘額增加代表放空的人變多。</div>' +
        kv([['融資餘額', fm(m.mBal) + '（' + signed(m.mBal - m.mPrev) + '）'], ['融資買進 / 賣出', fm(m.mBuy) + ' / ' + fm(m.mSell)],
          ['融券餘額', fm(m.sBal) + '（' + signed(m.sBal - m.sPrev) + '）'], ['融券賣出 / 買進', fm(m.sSell) + ' / ' + fm(m.sBuy)],
          ['券資比', m.mBal ? (m.sBal / m.mBal * 100).toFixed(2) + '%' : '--'], ['資券互抵（當沖）', fm(m.offset)]]);
    }
    if (key === 'holders' || key === 'whales') {
      var lv = d.filter(function (x) { return x[0] >= 1 && x[0] <= 15; }).sort(function (a, b) { return a[0] - b[0]; });
      var tot = d.filter(function (x) { return x[0] === 17; })[0];
      var date = (d[0] && d[0][4]) || '';
      if (key === 'whales') {
        var grp = function (from, to) { return lv.filter(function (x) { return x[0] >= from && x[0] <= to; }).reduce(function (a, x) { return [a[0] + x[1], a[1] + x[3]]; }, [0, 0]); };
        var rows = [['1000 張以上', grp(15, 15)], ['400 張以上', grp(12, 15)], ['100–400 張', grp(10, 11)], ['10–100 張', grp(4, 9)], ['10 張以下（散戶）', grp(1, 3)]];
        return '<div class="note" style="padding:0 0 8px">集保資料每週更新（' + md(date) + '）。大戶持股比例上升，通常代表籌碼集中。</div>' +
          rows.map(function (r) {
            return '<div class="bar-row"><span>' + r[0] + '</span><div class="bar"><i style="width:' + Math.min(100, r[1][1]) + '%"></i></div><b class="num">' + r[1][1].toFixed(2) + '%</b><small class="num">' + fm(r[1][0]) + ' 人</small></div>';
          }).join('') + (tot ? '<div class="ah-sum">總股東人數 <b class="num">' + fm(tot[1]) + '</b> 人</div>' : '');
      }
      return '<div class="note" style="padding:0 0 8px">集保股權分散表（' + md(date) + '）</div>' +
        tbl(['持股分級', '人數', '股數(張)', '比例'], lv.map(function (x) { return [HOLD_LV[x[0] - 1], fm(x[1]), fm(Math.round(x[2] / 1000)), x[3].toFixed(2) + '%']; }), 'left1') +
        (tot ? '<div class="ah-sum">合計 ' + fm(tot[1]) + ' 人、' + fm(Math.round(tot[2] / 1000)) + ' 張</div>' : '');
    }
    if (key === 'directors') {
      var all = d.reduce(function (a, x) { return a + x.shares; }, 0);
      return tbl(['職稱', '姓名', '持股(張)', '質押(張)'], d.map(function (x) { return [esc(x.title), esc(x.name), fm(Math.round(x.shares / 1000)), x.pledged ? '<span class="up">' + fm(Math.round(x.pledged / 1000)) + '</span>' : '0']; }), 'left2') +
        '<div class="ah-sum">董監合計 ' + fm(Math.round(all / 1000)) + ' 張</div><div class="note" style="padding:6px 0 0">質押比例高，代表董監拿股票去借錢，股價大跌時風險較高。</div>';
    }
    if (key === 'revenue') {
      var r = d[0];
      return '<div class="note" style="padding:0 0 8px">' + esc(r.ym) + ' 月營收（公司每月 10 日前公布）</div>' +
        kv([['當月營收', money(r.rev)], ['上月營收', money(r.last)], ['月增率', '<span class="' + cls(r.mom) + '">' + fpct(r.mom) + '</span>'],
          ['去年同月', money(r.lastYear)], ['年增率', '<span class="' + cls(r.yoy) + '">' + fpct(r.yoy) + '</span>'],
          ['今年累計', money(r.cum)], ['去年累計', money(r.cumLast)], ['累計年增', '<span class="' + cls(r.cumYoy) + '">' + fpct(r.cumYoy) + '</span>']]);
    }
    if (key === 'eps') {
      var e = d[0];
      var pct = function (a) { return e.revenue ? (a / e.revenue * 100).toFixed(1) + '%' : '--'; };
      return '<div class="note" style="padding:0 0 8px">' + esc(e.year) + ' 年前 ' + esc(e.q) + ' 季累計（單位：千元）</div>' +
        kv([['營業收入', money(e.revenue)], ['營業毛利', money(e.gross) + '（毛利率 ' + pct(e.gross) + '）'], ['營業利益', money(e.opInc) + '（營益率 ' + pct(e.opInc) + '）'],
          ['本期淨利', money(e.net) + '（淨利率 ' + pct(e.net) + '）'], [term('eps', '每股盈餘 EPS'), '<b class="' + cls(e.eps) + '">' + e.eps.toFixed(2) + ' 元</b>']]);
    }
    if (key === 'dividend') {
      var q = S.quotes[sym];
      return tbl(['股利年度', '現金(元)', '股票(元)', '殖利率'], d.slice().sort(function (a, b) { return a.year !== b.year ? (b.year < a.year ? -1 : 1) : String(b.period).localeCompare(String(a.period)); }).slice(0, 12).map(function (x) {
        return [esc(x.year) + (x.period && x.period !== '年度' ? ' ' + esc(x.period) : ''), x.cash.toFixed(2), x.stock.toFixed(2), q && q.price ? (x.cash / q.price * 100).toFixed(2) + '%' : '--'];
      })) + '<div class="note" style="padding:6px 0 0">殖利率用目前股價計算。除權息日期以公司公告為準。</div>';
    }
    if (key === 'profile') {
      var p = d[0];
      return kv(Object.keys(p).map(function (k) {
        var v = p[k];
        if (/日期/.test(k) && /^\d{8}$/.test(v)) v = v.slice(0, 4) + '/' + v.slice(4, 6) + '/' + v.slice(6);
        if (k === '實收資本額') v = (Number(v) / 1e8).toFixed(2) + ' 億';
        if (k === '發行股數') v = fm(Math.round(Number(v) / 1000)) + ' 張';
        if (k === '網址') v = '<a href="' + esc(/^https?:/.test(v) ? v : 'https://' + v) + '" target="_blank" rel="noopener">' + esc(v) + '</a>';
        else if (k !== '實收資本額' && k !== '發行股數') v = esc(v);
        return [k, v];
      }));
    }
    return '';
  }

  var Stock = {
    sym: '', bars: [], intra: null, info: null, tab: 'intraday',
    enter: function (r) {
      var self = this;
      if (this.tab === 'after') setTimeout(function () { loadAfter(r.arg); }, 0);
      this.sym = r.arg; this.bars = cget('~bars:' + r.arg) || []; this.intra = cget('~intra:' + r.arg) || null; this.info = cget('info:' + r.arg) || null;
      this.render();
      Promise.all([api('quotes', { symbols: this.sym }), capi('~intra:' + this.sym, 'intraday', { symbol: this.sym }).catch(function () { return { points: [] }; })]).then(function (res) {
        Object.assign(S.quotes, res[0]);
        self.intra = res[1];
        if (S.view !== Stock || self.sym !== r.arg) return;
        if (!res[0][self.sym]) toast('查無此股票：' + self.sym, 'err');
        self.render();
      }).catch(function (e) { toast(e.message, 'err'); });
      api('history', { symbol: this.sym, months: 12 }).then(function (h) {
        cset('~bars:' + r.arg, h.bars || []);
        self.bars = h.bars || [];
        if (S.view === Stock && self.sym === r.arg && self.tab === 'kline' && chart) self.drawChart();
      }).catch(function () {});
      capi('info:' + this.sym, 'stockInfo', { symbol: this.sym }).then(function (info) {
        self.info = info;
        var el = document.getElementById('stock-info');
        if (S.view === Stock && self.sym === r.arg && el) el.innerHTML = self.infoHtml();
      }).catch(function () {});
      if (!S.watchlist.length) api('watchlist').then(function (d) { S.watchlist = d.watchlist; Object.assign(S.quotes, d.quotes); if (S.view === Stock) self.updateStar(); });
    },
    poll: function () {
      var self = this;
      if (S.oldBackend) return api('quotes', { symbols: this.sym }).then(function (q) { Object.assign(S.quotes, q); if (S.view === Stock) self.render(true); });
      if (self.tab === 'kline' && /^\d/.test(S.kPeriod || 'D')) self.loadKbars();
      return api('intraday', { symbol: this.sym }).then(function (it) {
        self.intra = it;
        var nq = it.quote;
        if (nq) S.quotes[self.sym] = nq;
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
    infoHtml: function () {
      var i = this.info;
      if (!i) return '<div class="skeleton" style="height:64px;margin:0 12px"></div>';
      var cell = function (k, v, c) { return '<div><div class="k">' + k + '</div><div class="v num ' + (c || '') + '">' + v + '</div></div>'; };
      return '<div class="info-grid">' +
        cell('產業', esc(i.industry || '--')) +
        cell(term('pe', '本益比'), i.pe ? i.pe.toFixed(1) : '--') +
        cell(term('yield', '殖利率'), i.yield ? i.yield.toFixed(2) + '%' : '--') +
        cell(term('pb', '淨值比'), i.pb ? i.pb.toFixed(2) : '--') +
        cell('近 3 月', i.change3m === null ? '--' : fpct(i.change3m), cls(i.change3m)) +
        cell('近 1 年', i.change1y === null ? '--' : fpct(i.change1y), cls(i.change1y)) +
        cell('一年最高', fp(i.high52)) + cell('一年最低', fp(i.low52)) + '</div>';
    },
    headHtml: function () {
      var q = S.quotes[this.sym];
      var c = q ? cls(q.change) : 'flat';
      var head = '<div class="stock-head"><div class="row1">' +
        '<div class="px num ' + c + '">' + (q ? fp(q.price) : '--') + '</div>' +
        '<div class="chg num ' + c + '"><span>' + (q ? arrow(q.change) + ' ' + fc(q.change, q.price) : '') + '</span><span>' + (q ? fpct(q.changePct) : '') + '</span></div>' +
        '<div class="tm">' + (q ? (q.market === 'otc' ? '上櫃' : '上市') + ' ' + esc(this.sym) + '<br>' + esc(q.time || '') : '') + '</div></div></div>';
      var o = function (k, v, cc) { return '<div><span class="k">' + k + '</span><span class="v num ' + (cc || '') + '">' + v + '</span></div>'; };
      var ohlc = q ? '<div class="ohlc">' +
        o('開', fp(q.open), cls(q.open - q.prevClose)) + o('高', fp(q.high), cls(q.high - q.prevClose)) + o('低', fp(q.low), cls(q.low - q.prevClose)) + o(term('prevClose', '昨收'), fp(q.prevClose)) +
        o(term('volume', '量'), fvol(q.volume)) + o(term('limitUp', '漲停'), fp(q.limitUp), 'up') + o(term('limitUp', '跌停'), fp(q.limitDown), 'down') + o('振幅', q.prevClose && q.high ? ((q.high - q.low) / q.prevClose * 100).toFixed(2) + '%' : '--') +
        '</div>' : '<div class="ohlc"><div class="skeleton" style="height:58px;grid-column:span 4"></div></div>';
      return head + ohlc;
    },
    drawChart: function () {
      if (this.tab === 'intraday') {
        var cv = document.getElementById('ic');
        if (cv) Charts.drawIntraday(cv, this.intra);
      } else if (chart) {
        var kd = this.kData();
        chart.setData(kd, (S.kPeriod || 'D') === 'D' ? S.kRange : 80);
        var src = document.getElementById('k-src');
        if (src) src.textContent = this.kSrc || '';
      }
    },
    /** 目前選的週期要畫的 K 棒 */
    kData: function () {
      var p = S.kPeriod || 'D';
      this.kSrc = '';
      if (p === 'D') return this.bars;
      if (p === 'W' || p === 'M') return groupBars(this.bars, p);
      var d = cget('~kb:' + this.sym + ':' + p);
      if (!d) return [];
      if (d.source === 'local') this.kSrc = '・只有今天的資料';
      return d.bars;
    },
    loadKbars: function () {
      var p = S.kPeriod || 'D', sym = this.sym, self = this;
      if (!/^\d/.test(p) || S.oldBackend) return Promise.resolve();
      return capi('~kb:' + sym + ':' + p, 'kbars', { symbol: sym, period: Number(p) }).then(function () {
        if (S.view === Stock && self.sym === sym && self.tab === 'kline' && (S.kPeriod || 'D') === p) self.drawChart();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
    render: function (partial) {
      var q = S.quotes[this.sym];
      if (partial && document.getElementById('stock-head')) {
        document.getElementById('stock-head').innerHTML = this.headHtml();
        document.getElementById('book').innerHTML = bookHtml(q);
        this.drawChart();
        return;
      }
      var self = this;
      var ranges = [[40, '2月'], [60, '3月'], [120, '6月'], [250, '1年']];
      var kp = S.kPeriod || 'D';
      var periods = S.oldBackend ? KP_LIST.filter(function (x) { return !/^\d/.test(x[0]); }) : KP_LIST;
      var chartArea = this.tab === 'after' ? '<div id="after">' + afterHtml(this.sym) + '</div>' : this.tab === 'intraday'
        ? '<div class="k-legend"><span class="muted">' + term('intraday', '今日走勢') + '　虛線 = 昨收</span></div><canvas class="k-canvas" id="ic" style="height:240px"></canvas>'
        : '<div class="kp-row">' + periods.map(function (x) {
          return '<button class="kp ' + (kp === x[0] ? 'on' : '') + '" data-kp="' + x[0] + '">' + x[1] + '</button>';
        }).join('') + '</div>' +
          '<div class="ind-row"><span class="lbl">主圖</span>' + [['MA', '均線'], ['BOLL', '布林']].map(function (x) {
            return '<button class="ind ' + (S.kMain === x[0] ? 'on' : '') + '" data-kmain="' + x[0] + '">' + x[1] + '</button>';
          }).join('') + '<span class="lbl" style="margin-left:6px">副圖</span>' + [['VOL', '量'], ['KD', 'KD'], ['MACD', 'MACD'], ['RSI', 'RSI']].map(function (x) {
            return '<button class="ind ' + (S.kSub === x[0] ? 'on' : '') + '" data-ksub="' + x[0] + '">' + x[1] + '</button>';
          }).join('') + '</div>' +
          '<div class="k-tools"><span class="muted" style="font-size:12px;margin-right:auto">' + term('kperiod', '週期') + '・' + term(S.kMain === 'BOLL' ? 'boll' : 'ma', S.kMain === 'BOLL' ? '布林' : '均線') +
          (S.kSub !== 'VOL' ? '・' + term(S.kSub.toLowerCase(), S.kSub) : '') + '<span id="k-src"></span></span>' +
          (kp === 'D' ? ranges.map(function (r) {
            return '<button class="chip ' + (S.kRange === r[0] ? 'on' : '') + '" data-krange="' + r[0] + '">' + r[1] + '</button>';
          }).join('') : '') + '</div><div class="k-legend num" id="k-legend"></div><canvas class="k-canvas" id="kc"></canvas>';
      var inner = '<div id="stock-head">' + this.headHtml() + '</div>' +
        '<div class="seg-line"><button class="' + (this.tab === 'intraday' ? 'on' : '') + '" data-stab="intraday">走勢</button><button class="' + (this.tab === 'kline' ? 'on' : '') + '" data-stab="kline">K線</button>' +
        (S.oldBackend ? '' : '<button class="' + (this.tab === 'after' ? 'on' : '') + '" data-stab="after">盤後</button>') +
        '<button class="bell" data-act="alert-new">🔔 到價通知</button></div>' + chartArea +
        '<div class="section-h"><span>基本資料</span></div><div id="stock-info">' + this.infoHtml() + '</div>' +
        '<div class="section-h"><span>' + term('book', '最佳五檔') + '</span><span class="muted" style="font-weight:400;font-size:11px">點價格可直接下單</span></div>' +
        '<div id="book">' + bookHtml(q) + '</div>' +
        '<div style="height:80px"></div>' +
        '<div class="action-bar"><button class="star-btn" data-act="star" aria-label="自選">' + icon('i-star-o') + '</button>' +
        '<button class="btn buy" data-go="trade/' + this.sym + '?side=BUY">買進</button>' +
        '<button class="btn sell" data-go="trade/' + this.sym + '?side=SELL">賣出</button></div>';
      layout('', inner, topbar({ title: esc(q ? q.name : this.sym) + ' <small class="num">' + esc(this.sym) + '</small>', back: true }));
      this.updateStar();
      chart = null;
      if (this.tab === 'kline') {
        var legend = document.getElementById('k-legend');
        chart = new Charts.Candle(document.getElementById('kc'), {
          period: S.kPeriod || 'D', main: S.kMain, sub: S.kSub,
          emptyText: /^\d/.test(S.kPeriod || 'D') ? '分 K 載入中…' : 'K 線資料載入中…',
          onHover: function (b, m, prevC) {
            if (!b) { legend.innerHTML = '<span class="muted">K 線資料載入中…</span>'; return; }
            var cc = cls(b[4] - (prevC || b[1]));
            legend.innerHTML = '<span class="d">' + kDate(b[0]) + '</span>' +
              '<span>開 <b class="' + cc + '">' + fp(b[1]) + '</b></span><span>高 <b class="' + cc + '">' + fp(b[2]) + '</b></span>' +
              '<span>低 <b class="' + cc + '">' + fp(b[3]) + '</b></span><span>收 <b class="' + cc + '">' + fp(b[4]) + '</b></span>' +
              (m.main === 'BOLL'
                ? '<span style="color:' + Charts.colors.ma5 + '">中 ' + (m.ma20 ? fp(m.ma20) : '-') + '</span>' +
                  '<span style="color:' + Charts.colors.ma20 + '">上 ' + (m.bup ? fp(m.bup) : '-') + '</span>' +
                  '<span style="color:' + Charts.colors.ma60 + '">下 ' + (m.bdn ? fp(m.bdn) : '-') + '</span>'
                : '<span style="color:' + Charts.colors.ma5 + '">MA5 ' + (m.ma5 ? fp(m.ma5) : '-') + '</span>' +
                  '<span style="color:' + Charts.colors.ma20 + '">MA20 ' + (m.ma20 ? fp(m.ma20) : '-') + '</span>' +
                  '<span style="color:' + Charts.colors.ma60 + '">MA60 ' + (m.ma60 ? fp(m.ma60) : '-') + '</span>');
          }
        });
      }
      self.drawChart();
    }
  };

  function bookHtml(q) {
    if (!q || ((!q.bids || !q.bids.length) && (!q.asks || !q.asks.length))) return '<div class="note">目前沒有五檔資料（收盤後或資料尚未更新）</div>';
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
  var CREDIT_INFO = {
    '': ['現股', '用自己的錢買賣，最單純，新手從這裡開始。'],
    MARGIN: ['融資', '自備 4 成、借 6 成買股票，要付利息。賣出時選「融資」來還款。'],
    SHORT: ['融券', '預期會跌時先「融券賣出」，之後再「融券回補」買回。要先付 9 成保證金。']
  };
  function tradeLabel(side, credit) {
    if (credit === 'MARGIN') return side === 'BUY' ? '融資買進' : '融資賣出';
    if (credit === 'SHORT') return side === 'SELL' ? '融券賣出' : '融券回補';
    return side === 'BUY' ? '買進' : '賣出';
  }
  var Trade = {
    enter: function (r) {
      var t = S.trade;
      var sym = r.arg || t.symbol || S.watchlist[0] || '2330';
      if (sym !== t.symbol) { t.price = ''; }
      t.symbol = sym;
      if (t.credit === undefined) t.credit = '';
      if (t.memo === undefined) t.memo = '';
      localStorage.setItem('twsim-last-symbol', sym);
      if (r.q.side) t.side = r.q.side === 'SELL' ? 'SELL' : 'BUY';
      if (r.q.credit !== undefined) t.credit = r.q.credit;
      if (r.q.price) { t.price = r.q.price; t.type = 'LIMIT'; }
      if (r.q.qty) { t.qty = Number(r.q.qty); }
      if (t.credit && (t.unit === 'odd' || t.qty > 50)) { t.unit = 'lot'; t.qty = 1; }
      this.render();
      var self = this;
      if (S.prefs.trade.layout === 'classic') capi('~intra:' + sym, 'intraday', { symbol: sym }).then(function () { if (S.view === Trade) self.update(); }).catch(function () {});
      if (S.prefs.trade.layout === 'ladder') capi('orders:pending', 'orders', { filter: 'pending', limit: 150 }).then(function () { if (S.view === Trade) self.update(); }).catch(function () {});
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
      if (S.prefs.trade.layout === 'classic') capi('~intra:' + S.trade.symbol, 'intraday', { symbol: S.trade.symbol }).catch(function () {});
      return api('quotes', { symbols: S.trade.symbol }).then(function (q) {
        Object.assign(S.quotes, q);
        if (S.view === Trade) self.update();
      });
    },
    kind: function () { return S.trade.credit === 'MARGIN' ? 'MARGIN' : S.trade.credit === 'SHORT' ? 'SHORT' : 'CASH'; },
    opening: function () { var t = S.trade; return t.credit === 'SHORT' ? t.side === 'SELL' : t.side === 'BUY'; },
    shares: function () {
      var t = S.trade;
      var n = Math.max(0, Math.floor(Number(t.qty) || 0));
      return t.unit === 'lot' || t.credit ? n * 1000 : Math.min(n, 999);
    },
    execPrice: function () {
      var t = S.trade, q = S.quotes[t.symbol];
      return t.type === 'MARKET' ? (q ? q.price : 0) : Number(t.price) || 0;
    },
    position: function () {
      var k = this.kind();
      return S.account && S.account.positions.filter(function (x) { return x.symbol === S.trade.symbol && x.kind === k; })[0];
    },
    closable: function () { var p = this.position(); return p ? p.shares - p.reservedShares : 0; },
    calc: function () {
      var t = S.trade, c = S.config || {}, shares = this.shares(), px = this.execPrice();
      var amount = Math.round(px * shares), fee = shares && px ? calcFee(amount, shares) : 0;
      var r = { amount: amount, fee: fee, tax: 0, rows: [], total: 0, totalLabel: '' };
      var k = this.kind(), opening = this.opening();
      if (k === 'CASH') {
        if (t.side === 'SELL') r.tax = shares && px ? calcTax(amount, t.symbol) : 0;
        r.total = t.side === 'BUY' ? amount + fee : amount - fee - r.tax;
        r.totalLabel = t.side === 'BUY' ? '預估支出' : '預估入帳';
      } else if (k === 'MARGIN') {
        var loan = Math.floor(amount * (c.marginRatio || 0.6) / 1000) * 1000;
        if (opening) {
          r.rows.push(['融資金額（借的）', fm(loan)]);
          r.total = amount - loan + fee; r.totalLabel = '自備款';
        } else {
          var p = this.position(); var ratio = p && p.shares ? shares / p.shares : 0;
          r.tax = shares && px ? calcTax(amount, t.symbol) : 0;
          var lp = Math.round((p ? p.loan : 0) * ratio), it = Math.round((p ? p.interest : 0) * ratio);
          r.rows.push(['償還融資', fm(lp)], ['利息（約）', fm(it)]);
          r.total = amount - fee - r.tax - lp - it; r.totalLabel = '預估入帳';
        }
      } else {
        if (opening) {
          r.tax = shares && px ? calcTax(amount, t.symbol) : 0;
          var dep = Math.ceil(amount * (c.shortDeposit || 0.9) / 100) * 100, bf = Math.round(amount * (c.shortFeeRate || 0.0008));
          r.rows.push(['借券費', fm(bf)], ['賣出收入（暫存擔保）', fm(amount - fee - r.tax - bf)]);
          r.total = dep; r.totalLabel = '保證金';
        } else {
          r.total = amount + fee; r.totalLabel = '回補成本';
        }
      }
      return r;
    },
    estHtml: function () {
      var t = S.trade, r = this.calc();
      var buyish = t.side === 'BUY';
      return '<div class="r"><span>成交金額' + (t.type === 'MARKET' ? '（約）' : '') + '</span><span class="num">' + fm(r.amount) + '</span></div>' +
        '<div class="r"><span>' + term('fee', '手續費') + '</span><span class="num">' + fm(r.fee) + '</span></div>' +
        (r.tax ? '<div class="r"><span>' + term('tax', '證交稅') + '</span><span class="num">' + fm(r.tax) + '</span></div>' : '') +
        r.rows.map(function (x) { return '<div class="r"><span>' + x[0] + '</span><span class="num">' + x[1] + '</span></div>'; }).join('') +
        '<div class="r total"><span>' + r.totalLabel + '</span><span class="num ' + (buyish ? 'up' : 'down') + '">' + fm(r.total) + '</span></div>';
    },
    pickHtml: function () {
      var t = S.trade, q = S.quotes[t.symbol];
      var c = q ? cls(q.change) : 'flat';
      return '<div class="pick" id="pick" data-act="search"><div><div class="nm">' + esc(q ? q.name : t.symbol) + '</div><div class="cd num">' + esc(t.symbol) + ' · 點此換股票</div></div>' +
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
    /** 下單畫面的各個區塊，三種版面共用 */
    parts: function () {
      var t = S.trade, q = S.quotes[t.symbol], acc = S.account;
      var buy = t.side === 'BUY';
      var opening = this.opening();
      var info = opening
        ? '可用餘額 <b class="num" style="color:var(--text)">' + (acc ? fm(acc.availableCash) : '--') + '</b>'
        : (t.credit === 'SHORT' ? '可回補 ' : t.credit === 'MARGIN' ? '融資可賣 ' : '可賣 ') + '<b class="num" style="color:var(--text)">' + lotText(this.closable()) + '</b>';
      var open = S.market && S.market.status ? S.market.status.open : true;
      var mini = 'style="height:22px;font-size:11px;padding:0 8px"';
      var label = tradeLabel(t.side, t.credit);
      return {
        credit: S.oldBackend ? '' : '<div class="credit-row"><div class="seg">' + ['', 'MARGIN', 'SHORT'].map(function (c) {
          return '<button class="' + (t.credit === c ? 'on' : '') + '" data-credit="' + c + '">' + CREDIT_INFO[c][0] + '</button>';
        }).join('') + '</div><div class="credit-tip">' + (t.credit ? term(t.credit === 'MARGIN' ? 'margin' : 'short', '❓') + ' ' : '') + CREDIT_INFO[t.credit][1] + '</div></div>',
        side: '<div class="seg bs"><button class="buy ' + (buy ? 'on' : '') + '" data-side="BUY">' + tradeLabel('BUY', t.credit) + '</button><button class="sell ' + (!buy ? 'on' : '') + '" data-side="SELL">' + tradeLabel('SELL', t.credit) + '</button></div>',
        price: '<div class="field"><label><span>委託價</span><span class="seg" style="padding:2px;gap:2px;margin-top:-4px"><button ' + mini + ' class="' + (t.type === 'LIMIT' ? 'on' : '') + '" data-type="LIMIT">限價</button><button ' + mini + ' class="' + (t.type === 'MARKET' ? 'on' : '') + '" data-type="MARKET">市價</button></span></label>' +
          '<div class="stepper ' + (t.type === 'MARKET' ? 'disabled' : '') + '"><button data-step="price:-1">−</button><input id="in-price" inputmode="decimal" value="' + (t.type === 'MARKET' ? '市價' : esc(t.price)) + '" ' + (t.type === 'MARKET' ? 'disabled' : '') + '><button data-step="price:1">＋</button></div>' +
          (q ? '<div class="quick"><button data-setprice="' + q.limitDown + '" class="down">跌停</button><button data-setprice="' + ((q.bids[0] || [q.price])[0]) + '">買一</button><button data-setprice="' + ((q.asks[0] || [q.price])[0]) + '">賣一</button><button data-setprice="' + q.limitUp + '" class="up">漲停</button></div>' : '') +
          '</div>',
        qty: '<div class="field"><label><span>數量</span>' + (t.credit ? '<span class="muted">信用交易只能整張</span>' : '<span class="seg" style="padding:2px;gap:2px;margin-top:-4px"><button ' + mini + ' class="' + (t.unit === 'lot' ? 'on' : '') + '" data-unit="lot">整股(張)</button><button ' + mini + ' class="' + (t.unit === 'odd' ? 'on' : '') + '" data-unit="odd">零股(股)</button></span>') + '</label>' +
          '<div class="stepper"><button data-step="qty:-1">−</button><input id="in-qty" inputmode="numeric" value="' + esc(t.qty) + '"><button data-step="qty:1">＋</button></div>' +
          '<div class="quick">' + (t.unit === 'lot' || t.credit ? [1, 2, 5, 10] : [1, 10, 100, 500]).map(function (n) { return '<button data-setqty="' + n + '">' + n + '</button>'; }).join('') + '</div></div>',
        info: '<div class="field"><label><span>' + info + '</span><span id="lot-text" class="num">' + lotText(this.shares()) + '</span></label></div>',
        est: '<div class="est" id="est">' + this.estHtml() + '</div>',
        memo: '<div class="memo-box"><label>📓 交易日記：為什麼' + label + '？<span class="muted">（選填，之後可以回頭檢討）</span></label>' +
          '<textarea id="in-memo" maxlength="200" rows="2" placeholder="' + (buy ? '例如：殖利率 5%、跌到季線附近想分批買' : '例如：已經漲 20% 先獲利了結') + '">' + esc(t.memo) + '</textarea></div>',
        submit: '<div style="padding:0 12px"><button class="btn block ' + (buy ? 'buy' : 'sell') + '" data-act="submit-order">' + label + (open ? '' : '（預約）') + '</button></div>',
        notes: '<div class="note">・整股 1 張 = 1,000 股；零股 1–999 股。' + term('lot', '說明') + '<br>・' + term('limitOrder', '限價單') + '：價格到了才成交，當日收盤沒成交自動失效。<br>・' + term('marketOrder', '市價單') + '：用目前成交價立即成交。<br>・同一天買進又賣出是' + term('daytrade', '當沖') + '，證交稅減半。</div>'
      };
    },
    /** 標準版：五檔 + 試算 + 日記，區塊可以自己開關 */
    proHtml: function () {
      var P = S.prefs.trade, x = this.parts();
      var left = x.side + x.price + x.qty + x.info + (P.est ? x.est : '');
      var body = P.book
        ? '<div class="trade-wrap' + (P.bookLeft ? ' book-left' : '') + '"><div>' + left + '</div><div id="sidebook">' + this.sideBook() + '</div></div>'
        : '<div class="trade-wrap solo"><div>' + left + '</div></div>';
      return this.pickHtml() + x.credit + body + (P.memo ? x.memo : '') + x.submit + (P.notes ? x.notes : '');
    },
    /** 簡易版：大按鈕，只有現股 */
    simpleHtml: function () {
      var x = this.parts();
      return this.pickHtml() + '<div class="simple">' + x.side + x.qty + x.price +
        '<div class="simple-total" id="est">' + this.simpleEst() + '</div>' + x.info + '</div>' +
        (S.prefs.trade.memo ? x.memo : '') + x.submit +
        '<div class="note">簡易版只能買賣現股。想用融資融券、看五檔，按右上角 <b>版面</b> 換成「標準版」或「閃電下單」。</div>';
    },
    simpleEst: function () {
      var r = this.calc(), buy = S.trade.side === 'BUY';
      return '<span>' + r.totalLabel + '</span><b class="num ' + (buy ? 'up' : 'down') + '">' + fm(r.total) + '</b>' +
        '<small>含手續費 ' + fm(r.fee) + (r.tax ? '、證交稅 ' + fm(r.tax) : '') + '</small>';
    },
    /** 閃電下單：價格階梯，點哪一格就用那一格的價格下限價單 */
    ladderHtml: function () {
      var t = S.trade, acc = S.account, x = this.parts();
      var info = '<div class="lad-info"><span>可用 <b class="num">' + (acc ? fm(acc.availableCash) : '--') + '</b></span><span>' +
        (t.credit === 'SHORT' ? '可回補' : '可賣') + ' <b class="num">' + lotText(this.closable()) + '</b></span><span>每次 <b class="num" id="lot-text">' + lotText(this.shares()) + '</b></span></div>';
      return this.pickHtml() + x.credit + '<div class="lad-top">' + x.qty + info + '</div>' +
        '<div class="ladder" id="ladder">' + this.ladderRows() + '</div>' +
        '<div class="note">點左邊「買」或右邊「賣」，就用那一格的價格下限價單' + (S.prefs.trade.confirm ? '，送出前會再確認一次。' : '。<b class="up">已關閉確認，點了就直接送出。</b>') +
        '<br>格子裡的數字是你在那個價位還沒成交的委託。</div>';
    },
    ladderRows: function () {
      var t = S.trade, q = S.quotes[t.symbol];
      if (!q || !q.price) return '<div class="skeleton" style="height:360px;margin:8px 12px"></div>';
      var N = 8, ups = [], downs = [], p = q.price, i;
      for (i = 0; i < N; i++) { p = r2(p + tickSize(p)); if (q.limitUp && p > q.limitUp + 1e-9) break; ups.push(p); }
      p = q.price;
      for (i = 0; i < N; i++) { p = r2(p - tickSize(p - 0.0001)); if (p <= 0 || (q.limitDown && p < q.limitDown - 1e-9)) break; downs.push(p); }
      var prices = ups.reverse().concat([q.price], downs);
      var bid = {}, ask = {}, max = 1;
      (q.bids || []).forEach(function (l) { bid[fp(l[0])] = l[1]; max = Math.max(max, l[1]); });
      (q.asks || []).forEach(function (l) { ask[fp(l[0])] = l[1]; max = Math.max(max, l[1]); });
      var mine = {};
      (cget('orders:pending') || []).forEach(function (o) {
        if (o.symbol !== t.symbol || o.status !== 'PENDING' || o.type !== 'LIMIT') return;
        var k = fp(o.limitPrice) + (o.side === 'BUY' ? 'b' : 's');
        mine[k] = (mine[k] || 0) + o.shares;
      });
      var near = function (a, b) { return b && Math.abs(a - b) < 1e-9; };
      return '<div class="lad-h"><span>' + tradeLabel('BUY', t.credit) + '</span><span>委買量</span><span>價格</span><span>委賣量</span><span>' + tradeLabel('SELL', t.credit) + '</span></div>' +
        prices.map(function (px) {
          var k = fp(px), b = bid[k], a = ask[k];
          var tag = near(px, q.limitUp) ? ' lim-up' : near(px, q.limitDown) ? ' lim-down' : '';
          return '<div class="lad-row' + (near(px, q.price) ? ' cur' : '') + tag + '">' +
            '<button class="lad-btn buy" data-lad="BUY:' + px + '">' + (mine[k + 'b'] ? '<i class="num">' + lotText(mine[k + 'b']) + '</i>' : '買') + '</button>' +
            '<span class="lad-v bidv num">' + (b ? '<em style="width:' + (b / max * 100) + '%"></em><span>' + fm(b) + '</span>' : '') + '</span>' +
            '<span class="lad-p num ' + cls(px - q.prevClose) + '">' + fp(px) + '</span>' +
            '<span class="lad-v askv num">' + (a ? '<em style="width:' + (a / max * 100) + '%"></em><span>' + fm(a) + '</span>' : '') + '</span>' +
            '<button class="lad-btn sell" data-lad="SELL:' + px + '">' + (mine[k + 's'] ? '<i class="num">' + lotText(mine[k + 's']) + '</i>' : '賣') + '</button></div>';
        }).join('');
    },
    /** 經典版：券商 App 常見的「左邊標籤、右邊大按鈕」表格式，底部固定下單鈕 */
    classicHtml: function () {
      var t = S.trade, q = S.quotes[t.symbol], buy = t.side === 'BUY';
      var seg = function (attr, cur, list) {
        return '<div class="cseg">' + list.map(function (x) { return '<button class="' + (cur === x[0] ? 'on' : '') + '" ' + attr + '="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
      };
      var row = function (label, html) { return '<div class="crow"><div class="cl">' + label + '</div><div class="cv">' + html + '</div></div>'; };
      var credit = S.oldBackend ? '' : row('種類', seg('data-credit', t.credit, [['', '現股'], ['MARGIN', '融資'], ['SHORT', '融券']]));
      var unit = t.credit ? '<div class="cnote">信用交易只能整張</div>' : seg('data-unit', t.unit, [['lot', '整股'], ['odd', '零股']]);
      var perUnit = t.unit === 'lot' || t.credit ? '1 單位<br>1000 股' : '1 單位<br>1 股';
      var tif = t.tif || 'ROD';
      var open = S.market && S.market.status ? S.market.status.open : true;
      return '<div class="classic ' + (buy ? 'is-buy' : 'is-sell') + '">' +
        row('商品', '<div class="cpick" data-act="search"><b class="num">' + esc(t.symbol) + '</b><span>' + esc(q ? q.name : '') + '</span>' +
          (q ? '<em class="num ' + cls(q.change) + '">' + fp(q.price) + '</em>' : '') + icon('i-search') + '</div>') +
        row('交易', unit) + credit +
        row('條件', seg('data-tif', tif, [['ROD', 'ROD'], ['IOC', 'IOC'], ['FOK', 'FOK']])) +
        row('類別', '<div class="cseg cseg-3"><button class="' + (t.type === 'LIMIT' ? 'on' : '') + '" data-type="LIMIT">限價</button><button class="' + (t.type === 'MARKET' ? 'on' : '') + '" data-type="MARKET">市價</button>' +
          '<button class="cpx" data-act="pick-price">取價 ▾</button></div>') +
        row('買賣', '<div class="cseg cseg-bs"><button class="buy ' + (buy ? 'on' : '') + '" data-side="BUY">' + tradeLabel('BUY', t.credit) + '</button><button class="sell ' + (!buy ? 'on' : '') + '" data-side="SELL">' + tradeLabel('SELL', t.credit) + '</button>' +
          '<span class="cunit">' + perUnit + '</span></div>') +
        row(t.unit === 'lot' || t.credit ? '張數' : '股數', '<div class="cstep"><input id="in-qty" inputmode="numeric" value="' + esc(t.qty) + '"><button data-step="qty:-1">−</button><button data-step="qty:1">＋</button></div>') +
        row('價格', '<div class="cstep ' + (t.type === 'MARKET' ? 'disabled' : '') + '"><input id="in-price" inputmode="decimal" value="' + (t.type === 'MARKET' ? '市價' : esc(t.price)) + '" ' + (t.type === 'MARKET' ? 'disabled' : '') + '><button data-step="price:-1">−</button><button data-step="price:1">＋</button></div>') +
        '<div class="csum"><span id="lot-text" class="num">' + lotText(this.shares()) + '</span><span id="est">' + this.classicEst() + '</span></div>' +
        '</div>' +
        '<div class="ticks-h"><span>成交明細</span><span class="muted">時間・成交・漲跌・單量</span></div><div class="ticks" id="ticks">' + this.ticksHtml() + '</div>' +
        (tif !== 'ROD' ? '<div class="note">' + tif + '：送出後如果沒有馬上成交，系統會自動取消，不會留在委託簿上。</div>' : '') +
        '<div class="cbar"><button class="btn ' + (buy ? 'buy' : 'sell') + '" data-act="submit-order">' + tradeLabel(t.side, t.credit) + (open ? '' : '（預約）') + '</button><button class="btn ghost" data-act="classic-reset">清除</button></div>';
    },
    classicEst: function () {
      var r = this.calc();
      return r.totalLabel + ' <b class="num">' + fm(r.total) + '</b>';
    },
    ticksHtml: function () {
      var it = cget('~intra:' + S.trade.symbol), q = S.quotes[S.trade.symbol];
      var pts = it && it.points ? it.points : [];
      if (!pts.length || !q) return '<div class="note" style="padding:10px 14px">還沒有成交明細（開盤後每分鐘更新）</div>';
      var out = [];
      for (var i = pts.length - 1; i >= 0 && out.length < 8; i--) {
        var p = pts[i], vol = i > 0 ? p[2] - pts[i - 1][2] : p[2];
        var hh = String(p[0]).padStart(4, '0');
        var ch = p[1] - q.prevClose;
        out.push('<div class="tick"><span class="num">' + hh.slice(0, 2) + ':' + hh.slice(2) + '</span><span class="num ' + cls(ch) + '">' + fp(p[1]) + '</span>' +
          '<span class="num ' + cls(ch) + '">' + (ch > 0 ? '+' : ch < 0 ? '-' : '') + fc(ch, p[1]) + '</span><span class="num">' + fm(Math.max(vol, 0)) + '</span><span class="muted">張</span></div>');
      }
      return out.join('');
    },
    render: function () {
      var mode = S.prefs.trade.layout;
      if (mode === 'simple' && S.trade.credit) S.trade.credit = '';
      var inner = mode === 'simple' ? this.simpleHtml() : mode === 'ladder' ? this.ladderHtml() : mode === 'classic' ? this.classicHtml() : this.proHtml();
      var names = { pro: '標準', simple: '簡易', ladder: '閃電', classic: '經典' };
      layout('trade', '<div class="trade-' + mode + '">' + inner + '</div>', topbar({ title: '下單',
        extra: '<button class="flash-btn ' + (mode === 'ladder' ? 'on' : '') + '" data-act="flash-toggle" aria-label="切換閃電下單">⚡</button>' +
          '<button class="lay-btn" data-act="trade-settings">' + icon('i-layout') + names[mode] + '</button>' }));
      this.bindInputs();
    },
    update: function () {
      var pick = document.getElementById('pick');
      if (pick) pick.outerHTML = this.pickHtml();
      var sb = document.getElementById('sidebook');
      if (sb) sb.innerHTML = this.sideBook();
      var ld = document.getElementById('ladder');
      if (ld) ld.innerHTML = this.ladderRows();
      var tk = document.getElementById('ticks');
      if (tk) tk.innerHTML = this.ticksHtml();
      var cp = document.querySelector('.cpick em');
      var q = S.quotes[S.trade.symbol];
      if (cp && q) { cp.textContent = fp(q.price); cp.className = 'num ' + cls(q.change); }
      this.updateEst();
    },
    updateEst: function () {
      var est = document.getElementById('est');
      var mode = S.prefs.trade.layout;
      if (est) est.innerHTML = mode === 'simple' ? this.simpleEst() : mode === 'classic' ? this.classicEst() : this.estHtml();
      var lt = document.getElementById('lot-text');
      if (lt) lt.textContent = lotText(this.shares());
    },
    bindInputs: function () {
      var self = this;
      var ip = document.getElementById('in-price'), iq = document.getElementById('in-qty'), im = document.getElementById('in-memo');
      if (ip) ip.addEventListener('input', function () { S.trade.price = ip.value; self.updateEst(); });
      if (iq) iq.addEventListener('input', function () { S.trade.qty = iq.value.replace(/[^\d]/g, ''); self.updateEst(); });
      if (im) im.addEventListener('input', function () { S.trade.memo = im.value; });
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
        if (t.unit === 'odd' && !t.credit) n = Math.min(n, 999);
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
      if (!this.opening() && S.account && shares > this.closable()) return toast((t.credit === 'SHORT' ? '可回補' : '可賣') + '只有 ' + lotText(this.closable()), 'err');
      if (!S.prefs.trade.confirm) { this.send(); return; }
      var buy = t.side === 'BUY';
      var px = this.execPrice();
      var r = this.calc();
      var label = tradeLabel(t.side, t.credit);
      var open = S.market && S.market.status ? S.market.status.open : true;
      var risk = t.credit ? '<div class="banner warn" style="margin:0 0 14px">⚠️ 信用交易有槓桿，' + term('maintenance', '維持率') + '低於 ' + Math.round(((S.config || {}).maintForce || 1.2) * 100) + '% 會被' + term('forceSell', '強制平倉') + '。</div>' : '';
      var el = sheet('<h3>確認<span class="' + (buy ? 'up' : 'down') + '">' + label + '</span>' + (open ? '' : '（預約單）') + '</h3>' +
        '<div class="confirm-grid">' +
        '<span class="k">股票</span><span class="v">' + esc(q.name) + ' ' + esc(t.symbol) + '</span>' +
        '<span class="k">價格</span><span class="v num">' + (t.type === 'MARKET' ? '市價（約 ' + fp(px) + '）' : fp(px)) + '</span>' +
        '<span class="k">數量</span><span class="v num">' + lotText(shares) + '</span>' +
        '<span class="k">' + r.totalLabel + '</span><span class="v num ' + (buy ? 'up' : 'down') + '" style="font-size:18px">' + fm(r.total) + '</span>' +
        (t.memo ? '<span class="k">日記</span><span class="v" style="font-weight:400;font-size:13px">' + esc(t.memo) + '</span>' : '') +
        '</div>' + risk +
        (open ? '' : '<div class="banner" style="margin:0 0 14px">現在不是交易時間，這張單會在下一個交易日開盤後撮合。</div>') +
        '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px"><button class="btn ghost" data-act="close-sheet">取消</button>' +
        '<button class="btn ' + (buy ? 'buy' : 'sell') + '" id="confirm-btn">確認送出</button></div>');
      el.querySelector('#confirm-btn').addEventListener('click', function () { Trade.send(this); });
    },
    send: function (b) {
      var t = S.trade, shares = this.shares();
      if (S.sending) return;
      S.sending = true;
      if (b) { b.disabled = true; b.innerHTML = '<span class="spinner"></span>'; }
      api('order', { symbol: t.symbol, side: t.side, type: t.type, price: t.type === 'LIMIT' ? Number(t.price) : 0, shares: shares, credit: t.credit, memo: t.memo, tif: S.prefs.trade.layout === 'classic' && t.tif && t.tif !== 'ROD' ? t.tif : undefined }).then(function (o) {
        closeSheet();
        if (o.status === 'FILLED') toast(o.label + '成交 ' + o.name + ' ' + lotText(o.shares) + ' @ ' + fp(o.fillPrice), 'ok');
        else if (o.status === 'PENDING') toast('委託成功，等待成交', 'ok');
        else if (o.status === 'CANCELLED') toast(o.note || '已取消', 'err');
        else toast('委託失敗：' + (o.note || o.statusText), 'err');
        t.memo = '';
        checkMissions();
        capi('orders:pending', 'orders', { filter: 'pending', limit: 150 }).then(function () { if (S.view === Trade) Trade.update(); }).catch(function () {});
        return api('me').then(function (a) { S.account = a; if (S.view === Trade) Trade.render(); });
      }).catch(function (err) { toast(err.message, 'err'); if (b) { b.disabled = false; b.textContent = '確認送出'; } })
        .then(function () { S.sending = false; });
    }
  };

  /* ================= 庫存 ================= */
  var Portfolio = {
    equity: [], missions: null,
    enter: function () {
      var self = this;
      if (!S.account && cget('me')) S.account = cget('me');
      this.equity = cget('equity') || this.equity; this.missions = cget('missions') || this.missions;
      this.render();
      Promise.all([capi('me', 'me'), capi('equity', 'equity'), capi('missions', 'missions').catch(function () { return null; })]).then(function (r) {
        var ch = !same(r[0], S.account) || !same(r[1], self.equity) || !same(r[2], self.missions);
        S.account = r[0]; self.equity = r[1]; self.missions = r[2];
        if (ch && S.view === Portfolio) self.render();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () {
      var self = this;
      return capi('me', 'me').then(function (a) { var ch = !same(a, S.account); S.account = a; if (ch && S.view === Portfolio) self.render(); });
    },
    render: function () {
      var a = S.account;
      if (!a) { layout('portfolio', '<div class="hero"><div class="skeleton" style="height:150px"></div></div>', topbar({ title: '我的庫存' })); return; }
      var gain = a.equity - a.initialCash;
      var hero = '<div class="hero"><div class="lbl">' + term('equity', '總資產') + '（虛擬幣）' + (a.user.resets ? '<span class="pill">重置 ' + a.user.resets + ' 次</span>' : '') + '</div>' +
        '<div class="big num">' + fm(a.equity) + '</div>' +
        '<div class="sub num ' + cls(gain) + '">' + fsm(gain) + '（' + fpct(a.roi) + '）</div>' +
        '<canvas class="eq-canvas" id="eqc" style="margin-top:10px"></canvas>' +
        '<div class="hero-grid">' +
        '<div><div class="k">可用現金</div><div class="v num">' + fm(a.availableCash) + '</div></div>' +
        '<div><div class="k">股票淨值</div><div class="v num">' + fm(a.net) + '</div></div>' +
        '<div><div class="k">今日損益</div><div class="v num ' + cls(a.todayPnl) + '">' + fsm(a.todayPnl) + '</div></div>' +
        '<div><div class="k">' + term('unrealized', '未實現') + '</div><div class="v num ' + cls(a.unrealized) + '">' + fsm(a.unrealized) + '</div></div>' +
        '<div><div class="k">已實現</div><div class="v num ' + cls(a.realized) + '">' + fsm(a.realized) + '</div></div>' +
        '<div><div class="k">委託占用</div><div class="v num">' + fm(a.reservedCash) + '</div></div>' +
        '</div></div>';
      var m = this.missions;
      var links = '<div class="quick-links">' +
        '<button data-go="journal"><span>📓</span>交易日記</button>' +
        '<button data-go="missions"><span>🎯</span>新手任務' + (m ? '<b class="num">' + m.done + '/' + m.total + '</b>' : '') + '</button>' +
        '<button data-go="alerts"><span>🔔</span>到價通知</button>' +
        '<button data-go="glossary"><span>📖</span>名詞小百科</button></div>';
      var warn = a.hasWarning ? '<div class="banner warn">⚠️ 有信用交易部位的' + term('maintenance', '維持率') + '低於 ' + Math.round(((S.config || {}).maintCall || 1.3) * 100) + '%，跌破 ' + Math.round(((S.config || {}).maintForce || 1.2) * 100) + '% 會被強制平倉。</div>' : '';
      var list = a.positions.length ? '<div class="hhead"><span>名稱 / 股數</span><span>現價</span><span>均價</span><span>損益 / 報酬</span></div>' + a.positions.map(function (p) {
        var extra = p.kind === 'CASH' ? '市值 ' + fm(p.value) : '維持率 ' + (p.maintenance ? Math.round(p.maintenance) : '--') + '%';
        return '<div class="hrow ' + (p.warning ? 'warn-row' : '') + '" data-go="stock/' + p.symbol + '"><div><div class="nm">' + KIND_TAG[p.kind] + esc(p.name) + '</div><div class="s num">' + esc(p.symbol) + ' · ' + lotText(p.shares) + '</div></div>' +
          '<div><div class="v num ' + cls(p.change) + '">' + fp(p.price) + '</div><div class="s num ' + cls(p.change) + '">' + fpct(p.changePct) + '</div></div>' +
          '<div><div class="v num t2">' + fp(p.avgCost) + '</div><div class="s num ' + (p.warning ? 'up' : '') + '">' + extra + '</div></div>' +
          '<div><div class="v num ' + cls(p.pnl) + '">' + fsm(p.pnl) + '</div><div class="s num ' + cls(p.pnl) + '">' + fpct(p.pnlPct) + '</div></div></div>';
      }).join('') : '<div class="empty"><div class="em">💼</div>目前沒有持股<br>去自選股挑一檔，試試第一筆交易吧！<br><button class="btn sm primary" data-go="trade">去下單</button></div>';
      layout('portfolio', hero + warn + links + '<div class="section-h"><span>持股明細 <span class="muted">(' + a.positions.length + ')</span></span><span class="muted" style="font-weight:400;font-size:11px">損益已扣平倉費用</span></div>' + list, topbar({ title: '我的庫存' }));
      var pts = this.equity.slice();
      if (pts.length < 2) pts.unshift(['start', a.initialCash]);
      Charts.drawLine(document.getElementById('eqc'), pts, a.initialCash);
    }
  };

  /* ================= 委託 ================= */
  var Orders = {
    list: null,
    enter: function () { this.list = cget('orders:' + S.ordersFilter) || null; this.render(); this.load(); },
    load: function () {
      var self = this, f = S.ordersFilter;
      return capi('orders:' + f, 'orders', { filter: f, limit: 150 }).then(function (l) {
        if (f !== S.ordersFilter) return;
        var ch = !same(l, self.list);
        self.list = l;
        if (ch && S.view === Orders) self.render();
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
      else body = '<div class="hint-line">點一下任一筆可以展開看明細</div>' + this.list.map(orderRow).join('');
      layout('orders', seg + body, topbar({ title: '委託 / 成交' }));
    }
  };

  function orderRow(o) {
    var buy = o.side === 'BUY';
    var price = o.status === 'FILLED' ? fp(o.fillPrice) : (o.type === 'MARKET' ? '市價' : fp(o.limitPrice));
    var opening = o.credit === 'SHORT' ? !buy : buy;
    var right = o.status === 'FILLED'
      ? '<div class="num" style="font-weight:700">' + fm(o.amount) + '</div>' +
        (o.pnl !== null && !opening ? '<div class="num ' + cls(o.pnl) + '" style="font-size:12px;margin-top:3px">損益 ' + fsm(o.pnl) + '</div>' : '<div class="muted num" style="font-size:12px;margin-top:3px">費 ' + fm(o.fee) + '</div>')
      : o.status === 'PENDING' ? '<button class="btn sm ghost" data-cancel="' + o.id + '">刪單</button>' : '';
    var open = !!S.openOrders[o.id];
    return '<div class="orow ' + (open ? 'open' : '') + '" data-oid="' + o.id + '"><div class="side-tag ' + (buy ? 'buy' : 'sell') + '">' + (o.credit === 'MARGIN' ? '資' : o.credit === 'SHORT' ? '券' : buy ? '買' : '賣') + '</div>' +
      '<div><div class="t1"><span>' + esc(o.name) + '</span><span class="muted num" style="font-size:12px">' + o.symbol + '</span><span class="st ' + o.status + '">' + o.statusText + '</span></div>' +
      '<div class="t2 num">' + esc(o.label || (buy ? '買進' : '賣出')) + '・' + (o.type === 'MARKET' ? '市價' : '限價') + ' ' + price + ' · ' + lotText(o.shares) + ' · ' + tm(o.status === 'FILLED' ? o.filledAt : o.createdAt) + '</div>' +
      (o.note ? '<div class="t2" style="margin-top:2px">' + esc(o.note) + '</div>' : '') +
      (o.memo ? '<div class="memo-line">📓 ' + esc(o.memo) + '</div>' : '') + '</div>' +
      '<div class="rt">' + right + '<div class="chev">' + (open ? '▴' : '▾') + '</div></div>' +
      (open ? orderDetail(o) : '') + '</div>';
  }

  function tmFull(ms) {
    if (!ms) return '--';
    var d = new Date(ms);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  }

  /** 委託展開後的明細 */
  function orderDetail(o) {
    var buy = o.side === 'BUY';
    var filled = o.status === 'FILLED';
    var opening = o.credit === 'SHORT' ? !buy : buy;
    var rows = [
      ['狀態', esc(o.statusText)],
      ['交易類別', esc(o.label || (buy ? '現股買進' : '現股賣出'))],
      ['委託方式', (o.type === 'MARKET' ? '市價' : '限價') + (Number(o.shares) < 1000 ? '・零股' : '・整股')],
      ['委託價', o.type === 'MARKET' ? '市價' : fp(o.limitPrice)],
      ['委託數量', lotText(o.shares)],
      ['委託時間', tmFull(o.createdAt)]
    ];
    if (filled) {
      rows.push(['成交價', fp(o.fillPrice)], ['成交時間', tmFull(o.filledAt)], ['成交金額', fm(o.amount)], ['手續費', fm(o.fee)]);
      if (Number(o.tax)) rows.push(['證交稅', fm(o.tax)]);
      if (Number(o.interest)) rows.push([o.credit === 'SHORT' ? '借券費' : '融資利息', fm(o.interest)]);
      if (!o.credit) {
        var net = buy ? o.amount + o.fee : o.amount - o.fee - (o.tax || 0);
        rows.push([buy ? '應付金額' : '應收金額', fm(net)]);
      }
      if (o.pnl !== null && !opening) rows.push(['實現損益', '<b class="' + cls(o.pnl) + '">' + fsm(o.pnl) + '</b>']);
    }
    if (o.tradeDate) rows.push(['交易日', esc(fmtYmd(String(o.tradeDate)))]);
    rows.push(['委託編號', '<span class="muted">' + esc(o.id) + '</span>']);
    return '<div class="odetail">' + rows.map(function (r) { return '<div class="k">' + r[0] + '</div><div class="v num">' + r[1] + '</div>'; }).join('') +
      '<div class="full oacts"><button class="btn sm ghost" data-go="stock/' + o.symbol + '">看個股</button>' +
      (o.status === 'PENDING' ? '' : '<button class="btn sm ghost" data-go="trade/' + o.symbol + '?side=' + (buy ? 'SELL' : 'BUY') + (o.credit ? '&credit=' + o.credit : '') + '">再' + (buy ? '賣出' : '買進') + '</button>') +
      '</div></div>';
  }

  /* ================= 交易日記 ================= */
  var Journal = {
    list: null,
    enter: function () {
      this.list = cget('journal') || null; this.render();
      var self = this;
      capi('journal', 'journal').then(function (l) { var ch = !same(l, self.list); self.list = l; if (ch && S.view === Journal) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    render: function () {
      var body;
      if (!this.list) body = '<div style="padding:12px"><div class="skeleton" style="height:90px;margin-bottom:8px"></div><div class="skeleton" style="height:90px"></div></div>';
      else if (!this.list.length) body = '<div class="empty"><div class="em">📓</div>還沒有成交紀錄<br>下單時寫下「為什麼買」，賣出時就能回頭檢討</div>';
      else {
        var closed = this.list.filter(function (o) { return o.pnl !== null && (o.credit === 'SHORT' ? o.side === 'BUY' : o.side === 'SELL'); });
        var wins = closed.filter(function (o) { return o.pnl > 0; }).length;
        var sum = closed.reduce(function (s, o) { return s + o.pnl; }, 0);
        var stats = '<div class="stat-row"><div><div class="k">平倉筆數</div><div class="v num">' + closed.length + '</div></div>' +
          '<div><div class="k">勝率</div><div class="v num">' + (closed.length ? Math.round(wins / closed.length * 100) + '%' : '--') + '</div></div>' +
          '<div><div class="k">累計損益</div><div class="v num ' + cls(sum) + '">' + fsm(sum) + '</div></div></div>';
        body = stats + this.list.map(function (o) {
          var opening = o.credit === 'SHORT' ? o.side === 'SELL' : o.side === 'BUY';
          var buy = o.side === 'BUY';
          return '<div class="jcard"><div class="jh"><span class="side-tag ' + (buy ? 'buy' : 'sell') + '" style="width:26px;height:26px;font-size:12px">' + (buy ? '買' : '賣') + '</span>' +
            '<b>' + esc(o.name) + '</b><span class="muted num">' + o.symbol + '</span><span class="muted" style="margin-left:auto;font-size:12px">' + tm(o.filledAt) + '</span></div>' +
            '<div class="jd num">' + esc(o.label) + ' ' + lotText(o.shares) + ' @ ' + fp(o.fillPrice) +
            (!opening && o.pnl !== null ? '　<b class="' + cls(o.pnl) + '">' + fsm(o.pnl) + '</b>' + (o.holdDays !== null && o.holdDays !== undefined ? '<span class="muted">・持有約 ' + o.holdDays + ' 天</span>' : '') : '') + '</div>' +
            (o.openMemos && o.openMemos.length ? '<div class="jq">當初的理由：' + o.openMemos.map(function (m) { return '「' + esc(m.memo) + '」<span class="muted num">@' + fp(m.price) + '</span>'; }).join('、') + '</div>' : '') +
            '<div class="jm" data-memo="' + o.id + '">' + (o.memo ? '📓 ' + esc(o.memo) : '<span class="muted">＋ 補寫' + (opening ? '進場理由' : '這次的心得') + '</span>') + '</div></div>';
        }).join('');
      }
      layout('', '<div class="note" style="padding-top:12px">好的投資人都會記錄每筆交易的理由，賣出時回頭看看：當初的判斷對嗎？</div>' + body, topbar({ title: '交易日記', back: true }));
    },
    edit: function (id) {
      var o = (this.list || []).filter(function (x) { return x.id === id; })[0];
      if (!o) return;
      var self = this;
      var el = sheet('<h3>📓 ' + esc(o.name) + ' ' + esc(o.label) + '</h3><textarea id="memo-edit" class="input" style="height:110px;padding:12px" maxlength="200" placeholder="寫下你的理由或心得">' + esc(o.memo) + '</textarea>' +
        '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-top:12px"><button class="btn ghost" data-act="close-sheet">取消</button><button class="btn primary" id="memo-save">儲存</button></div>');
      el.querySelector('#memo-save').addEventListener('click', function () {
        var v = el.querySelector('#memo-edit').value;
        api('memo', { id: id, memo: v }).then(function () { o.memo = v; closeSheet(); toast('已儲存', 'ok'); self.render(); checkMissions(); }).catch(function (e) { toast(e.message, 'err'); });
      });
    }
  };

  /* ================= 新手任務 ================= */
  var Missions = {
    data: null,
    enter: function () {
      this.data = cget('missions') || this.data;
      this.render();
      var self = this;
      capi('missions', 'missions').then(function (d) { var ch = !same(d, self.data); self.data = d; if (ch && S.view === Missions) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    render: function () {
      var d = this.data;
      var body = !d ? '<div style="padding:12px"><div class="skeleton" style="height:200px"></div></div>' :
        '<div class="mission-hero"><div class="ring" style="--p:' + Math.round(d.done / d.total * 100) + '"><span class="num">' + d.done + '<small>/' + d.total + '</small></span></div>' +
        '<div><b>' + (d.done === d.total ? '🎉 全部完成，你已經不是新手了！' : '完成任務，一步步熟悉投資') + '</b><div class="muted" style="font-size:12.5px;margin-top:4px">任務會依你的交易紀錄自動完成</div></div></div>' +
        '<div class="badges">' + d.list.map(function (m) {
          return '<div class="badge ' + (m.done ? 'done' : '') + '"><div class="bi">' + m.icon + '</div><div class="bt">' + esc(m.title) + '</div><div class="bd">' + esc(m.desc) + '</div>' + (m.done ? '<div class="bok">✓ 完成</div>' : '') + '</div>';
        }).join('') + '</div>';
      layout('', body, topbar({ title: '新手任務', back: true }));
    }
  };

  /** 下單或寫日記後檢查有沒有新完成的任務 */
  function checkMissions() {
    api('missions').then(function (d) {
      var key = 'twsim-missions-' + ((S.user && S.user.id) || '');
      var seen = [];
      try { seen = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { seen = []; }
      var doneIds = d.list.filter(function (m) { return m.done; }).map(function (m) { return m.id; });
      var fresh = d.list.filter(function (m) { return m.done && seen.indexOf(m.id) < 0 && m.id !== 'register'; });
      localStorage.setItem(key, JSON.stringify(doneIds));
      if (seen.length || doneIds.length <= 1) fresh.forEach(function (m, i) { setTimeout(function () { toast('任務完成：' + m.icon + ' ' + m.title, 'ok'); }, 900 + i * 700); });
    }).catch(function () {});
  }

  /* ================= 到價通知 ================= */
  var Alerts = {
    data: null,
    enter: function () {
      this.data = cget('alerts') || this.data;
      this.render();
      var self = this;
      capi('alerts', 'alerts').then(function (d) { var ch = !same(d, self.data); self.data = d; Object.assign(S.quotes, d.quotes); if (ch && S.view === Alerts) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    render: function () {
      var d = this.data;
      var email = (S.user && S.user.email) || '';
      var body = '<div class="banner" style="background:var(--surface);color:var(--text-2)">' + (email ? '📧 觸發時會寄信到 <b>' + esc(email) + '</b>' : '📧 想收到 Email 通知？到右上角帳戶設定填 Email。') +
        (Api.demo ? '' : '<br>盤中每分鐘檢查一次。') + '</div>';
      if (!d) body += '<div style="padding:12px"><div class="skeleton" style="height:60px"></div></div>';
      else if (!d.alerts.length) body += '<div class="empty"><div class="em">🔔</div>還沒有到價通知<br>到個股頁按「🔔 到價通知」就能設定</div>';
      else body += d.alerts.map(function (a) {
        var q = d.quotes[a.symbol] || S.quotes[a.symbol];
        return '<div class="orow"><div class="side-tag ' + (a.cond === 'ABOVE' ? 'buy' : 'sell') + '">' + (a.cond === 'ABOVE' ? '↑' : '↓') + '</div>' +
          '<div data-go="stock/' + a.symbol + '"><div class="t1">' + esc(a.name) + '<span class="muted num" style="font-size:12px">' + a.symbol + '</span>' +
          (a.status === 'TRIGGERED' ? '<span class="st FILLED">已觸發</span>' : '<span class="st PENDING">監控中</span>') + '</div>' +
          '<div class="t2 num">' + (a.cond === 'ABOVE' ? '漲到' : '跌到') + ' ' + fp(a.price) + '　現價 ' + (q ? fp(q.price) : '--') + (a.triggeredAt ? '　' + tm(a.triggeredAt) + ' 觸發' : '') + '</div></div>' +
          '<div class="rt"><button class="btn sm ghost" data-alert-del="' + a.id + '">刪除</button></div></div>';
      }).join('');
      layout('', body, topbar({ title: '到價通知', back: true }));
    }
  };

  function openAlertForm(sym) {
    var q = S.quotes[sym];
    if (!q) return;
    var cond = 'ABOVE';
    var el = sheet('<h3>🔔 ' + esc(q.name) + ' 到價通知</h3><div class="muted" style="margin:-6px 0 12px">現價 <b class="num ' + cls(q.change) + '">' + fp(q.price) + '</b></div>' +
      '<div class="seg" id="al-cond"><button class="on" data-c="ABOVE">漲到（以上）</button><button data-c="BELOW">跌到（以下）</button></div>' +
      '<div class="field"><label>價格</label><input class="input num" id="al-price" inputmode="decimal" value="' + fp(r2(q.price * 1.05)) + '"></div>' +
      '<div class="quick" style="margin-top:8px">' + [-5, -3, 3, 5].map(function (p) { return '<button data-alpct="' + p + '">' + (p > 0 ? '+' : '') + p + '%</button>'; }).join('') + '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-top:16px"><button class="btn ghost" data-act="close-sheet">取消</button><button class="btn primary" id="al-save">設定</button></div>');
    var input = el.querySelector('#al-price');
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-c]');
      if (b) { cond = b.dataset.c; el.querySelectorAll('[data-c]').forEach(function (x) { x.classList.toggle('on', x === b); }); input.value = fp(r2(q.price * (cond === 'ABOVE' ? 1.05 : 0.95))); }
      var p = e.target.closest('[data-alpct]');
      if (p) { var pct = Number(p.dataset.alpct); cond = pct > 0 ? 'ABOVE' : 'BELOW'; el.querySelectorAll('[data-c]').forEach(function (x) { x.classList.toggle('on', x.dataset.c === cond); }); input.value = fp(r2(q.price * (1 + pct / 100))); }
    });
    el.querySelector('#al-save').addEventListener('click', function () {
      api('alertAdd', { symbol: sym, cond: cond, price: Number(input.value) }).then(function () {
        closeSheet(); toast('已設定：' + (cond === 'ABOVE' ? '漲到 ' : '跌到 ') + input.value + ' 通知你', 'ok'); checkMissions();
      }).catch(function (e) { toast(e.message, 'err'); });
    });
  }

  /* ================= 名詞小百科 ================= */
  var Glossary = {
    enter: function () { this.render(); },
    render: function () {
      var g = window.GLOSSARY;
      var body = Object.keys(g).map(function (k) {
        return '<details class="gl"><summary>' + esc(g[k][0]) + '</summary><p>' + esc(g[k][1]) + '</p></details>';
      }).join('');
      layout('', '<div class="note" style="padding-top:12px">畫面上有<span class="term">虛線底線</span>的字都可以點，隨時查說明。</div>' + body, topbar({ title: '名詞小百科', back: true }));
    }
  };

  /* ================= 排行 / 比賽 ================= */
  var Rank = {
    data: null, contests: null, tab: 'all',
    enter: function () {
      this.data = this.data || cget('leaderboard') || null;
      this.contests = this.contests || cget('contests') || null;
      this.render();
      this.load();
    },
    load: function () {
      var self = this;
      if (this.tab === 'all') return capi('leaderboard', 'leaderboard').then(function (d) { var ch = !same(d, self.data); self.data = d; if (ch && S.view === Rank) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
      return capi('contests', 'contests').then(function (d) { var ch = !same(d, self.contests); self.contests = d; if (ch && S.view === Rank) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () { return this.load(); },
    render: function () {
      var seg = '<div class="seg-wrap"><div class="seg"><button class="' + (this.tab === 'all' ? 'on' : '') + '" data-rtab="all">總排行</button><button class="' + (this.tab === 'contest' ? 'on' : '') + '" data-rtab="contest">🏆 比賽</button></div></div>';
      var body = this.tab === 'all' ? this.allHtml() : this.contestHtml();
      layout('rank', seg + body, topbar({ title: '排行榜' }));
    },
    allHtml: function () {
      var d = this.data;
      var meId = S.user ? S.user.id : '';
      if (!d) return '<div style="padding:12px"><div class="skeleton" style="height:130px"></div></div>';
      var top = d.rows.slice(0, 3);
      var pod = function (r, n) {
        if (!r) return '<div></div>';
        return '<div class="pod p' + n + '" data-go="profile/' + r.userId + '"><div class="av">' + ['🥇', '🥈', '🥉'][n - 1] + '</div><div class="nm">' + esc(r.displayName) + '</div>' +
          '<div class="roi num ' + cls(r.roi) + '">' + fpct(r.roi) + '</div><div class="muted num" style="font-size:11px;margin-top:2px">' + fm(r.equity) + '</div></div>';
      };
      return '<div class="podium">' + pod(top[1], 2) + pod(top[0], 1) + pod(top[2], 3) + '</div>' +
        '<div class="section-h"><span>報酬率排行 <span class="muted">(共 ' + d.total + ' 人)</span></span><span class="muted" style="font-weight:400;font-size:11px">點名字看他的持股</span></div>' +
        d.rows.map(function (r) { return rankRow(r, r.userId === meId); }).join('');
    },
    contestHtml: function () {
      var l = this.contests;
      var actions = '<div class="contest-actions"><button class="btn primary" data-act="contest-new">＋ 建立比賽</button><button class="btn ghost" data-act="contest-join">輸入代碼加入</button></div>';
      if (!l) return actions + '<div style="padding:12px"><div class="skeleton" style="height:70px"></div></div>';
      if (!l.length) return actions + '<div class="empty"><div class="em">🏆</div>還沒有參加比賽<br>老師、社團或朋友可以開一場比賽，<br>把代碼分享出去，大家一起比報酬率！</div>';
      var st = { LIVE: ['進行中', 'live'], UPCOMING: ['未開始', ''], ENDED: ['已結束', 'ended'] };
      return actions + l.map(function (c) {
        return '<div class="ccard" data-go="contest/' + c.id + '"><div><div class="cn">' + esc(c.name) + (c.isOwner ? ' <span class="pill" style="padding:1px 6px">主辦</span>' : '') + '</div>' +
          '<div class="muted num" style="font-size:12px;margin-top:3px">' + fmtYmd(c.startDate) + ' – ' + fmtYmd(c.endDate) + '・' + c.members + ' 人・代碼 ' + c.code + '</div></div>' +
          '<span class="cst ' + st[c.status][1] + '">' + st[c.status][0] + '</span></div>';
      }).join('');
    }
  };

  /* ================= 類股報價 / 盤後排行 ================= */
  var MK_TABS = [['tse', '上市類股'], ['otc', '上櫃類股'], ['rank', '盤後排行'], ['etf', 'ETF排行']];
  var MK_SORT = [['up', '漲幅'], ['down', '跌幅'], ['vol', '成交量'], ['val', '成交值']];
  var Market = {
    tab: 'tse', ind: '', sort: 'up', mkt: 'tse',
    enter: function (r) {
      if (r.q.tab) this.tab = r.q.tab;
      this.ind = r.q.ind || '';
      this.render();
      this.load();
    },
    load: function () {
      var old = cget('mtable');
      if (old && Date.now() - (old._t || 0) < 10 * 60000) return Promise.resolve();
      return api('marketTable').then(function (d) {
        d._t = Date.now(); cset('mtable', d);
        if (S.view === Market) Market.render();
      }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () { return this.load(); },
    rows: function () {
      var d = cget('mtable');
      if (!d) return null;
      return d.rows.map(function (r) {
        var prev = r[3] - r[4];
        return { symbol: r[0], name: r[1], otc: r[2], close: r[3], change: r[4], pct: prev > 0 ? r[4] / prev * 100 : 0, volume: r[5], valueM: r[6], industry: r[7] };
      });
    },
    render: function () {
      var rows = this.rows(), d = cget('mtable'), self = this;
      var head = '<div class="mk-tabs">' + MK_TABS.map(function (t) { return '<button class="' + (self.tab === t[0] && !self.ind ? 'on' : '') + '" data-mtab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>';
      var body;
      if (!rows) body = '<div style="padding:12px"><div class="skeleton" style="height:300px"></div></div>';
      else if (!rows.length) body = '<div class="empty"><div class="em">📊</div>還沒有收盤資料<br>後端每天收盤後會自動更新</div>';
      else if (this.ind) body = this.indHtml(rows);
      else if (this.tab === 'rank') body = this.rankHtml(rows.filter(function (r) { return r.industry !== 'ETF' && r.otc === (self.mkt === 'otc' ? 1 : 0); }));
      else if (this.tab === 'etf') body = this.rankHtml(rows.filter(function (r) { return r.industry === 'ETF'; }), true);
      else body = this.sectorHtml(rows.filter(function (r) { return r.otc === (self.tab === 'otc' ? 1 : 0) && r.industry; }));
      var date = d && d.date ? '<div class="mk-date">' + fmtYmd(d.date) + ' 收盤資料</div>' : '';
      layout('watch', head + date + body, topbar({ title: this.ind ? esc(this.ind) : '類股報價', back: !!this.ind }));
    },
    sectorHtml: function (rows) {
      var by = {};
      rows.forEach(function (r) {
        var g = by[r.industry] || (by[r.industry] = { name: r.industry, n: 0, up: 0, down: 0, val: 0, w: 0 });
        g.n++; if (r.change > 0) g.up++; else if (r.change < 0) g.down++;
        g.val += r.valueM; g.w += r.pct * Math.max(r.valueM, 1);
      });
      var list = Object.keys(by).map(function (k) { var g = by[k]; g.pct = g.w / Math.max(1, rows.filter(function (r) { return r.industry === k; }).reduce(function (a, r) { return a + Math.max(r.valueM, 1); }, 0)); return g; })
        .sort(function (a, b) { return b.pct - a.pct; });
      var mkt = this.tab;
      return '<div class="mk-head"><span>' + term('sector', '類股') + '</span><span>漲跌幅</span><span>漲／跌家數</span><span>成交值</span></div>' +
        list.map(function (g) {
          return '<div class="mk-row" data-ind="' + esc(g.name) + '" data-imkt="' + mkt + '"><span class="nm">' + esc(g.name) + '<small>' + g.n + ' 檔</small></span>' +
            '<span class="num ' + cls(g.pct) + '"><b>' + fpct(g.pct) + '</b></span>' +
            '<span class="num"><i class="up">' + g.up + '</i> / <i class="down">' + g.down + '</i></span>' +
            '<span class="num muted">' + bigM(g.val) + '</span></div>';
        }).join('') + '<div class="note">漲跌幅用成交值加權平均。點類股看裡面的股票。</div>';
    },
    stockRows: function (list, valCol) {
      return '<div class="mk-head"><span>名稱</span><span>成交</span><span>漲跌幅</span><span>' + (valCol ? '成交值' : '成交量') + '</span></div>' +
        list.map(function (r) {
          return '<div class="mk-row" data-go="stock/' + r.symbol + '"><span class="nm">' + esc(r.name) + '<small class="num">' + r.symbol + '</small></span>' +
            '<span class="num ' + cls(r.change) + '">' + fp(r.close) + '</span>' +
            '<span class="num ' + cls(r.change) + '"><b>' + fpct(r.pct) + '</b></span>' +
            '<span class="num muted">' + (valCol ? bigM(r.valueM) : fm(r.volume)) + '</span></div>';
        }).join('');
    },
    indHtml: function (rows) {
      var self = this;
      var list = rows.filter(function (r) { return r.industry === self.ind && r.otc === (self.tab === 'otc' ? 1 : 0); }).sort(function (a, b) { return b.pct - a.pct; });
      return this.stockRows(list, true);
    },
    rankHtml: function (rows, etf) {
      var self = this, k = this.sort;
      var f = { up: function (a, b) { return b.pct - a.pct; }, down: function (a, b) { return a.pct - b.pct; }, vol: function (a, b) { return b.volume - a.volume; }, val: function (a, b) { return b.valueM - a.valueM; } }[k];
      var list = rows.filter(function (r) { return k === 'up' ? r.pct > 0 : k === 'down' ? r.pct < 0 : true; }).sort(f).slice(0, 50);
      var mk = etf ? '' : '<div class="seg" style="margin-right:8px">' + [['tse', '上市'], ['otc', '上櫃']].map(function (m) { return '<button class="' + (self.mkt === m[0] ? 'on' : '') + '" data-mmkt="' + m[0] + '">' + m[1] + '</button>'; }).join('') + '</div>';
      return '<div class="mk-sort">' + mk + '<div class="seg">' + MK_SORT.map(function (x) { return '<button class="' + (k === x[0] ? 'on' : '') + '" data-msort="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
        (list.length ? this.stockRows(list, k === 'val') : '<div class="empty">沒有符合的股票</div>') + '<div class="note">前 50 名。成交量單位：張；成交值單位：元。</div>';
    }
  };
  function bigM(m) { m = Number(m) || 0; return m >= 100 ? (m / 100).toFixed(m >= 10000 ? 0 : 1) + ' 億' : fm(m) + ' 百萬'; }

  function rankRow(r, me) {
    return '<div class="rrow ' + (me ? 'me' : '') + '" data-go="profile/' + r.userId + '"><div class="rank-n num ' + (r.rank <= 3 ? 'm' + r.rank : '') + '">' + r.rank + '</div>' +
      '<div><div style="font-weight:600">' + esc(r.displayName) + (me ? ' <span class="pill demo" style="padding:1px 6px">我</span>' : '') + '</div><div class="muted num" style="font-size:12px">總資產 ' + fm(r.equity) + (r.resets ? ' · 重置 ' + r.resets + ' 次' : '') + '</div></div>' +
      '<div class="num ' + cls(r.roi) + '" style="font-weight:800;font-size:15px">' + fpct(r.roi) + '</div></div>';
  }
  function fmtYmd(s) { return s ? (+s.slice(4, 6)) + '/' + (+s.slice(6, 8)) : ''; }

  function openContestForm() {
    var el = sheet('<h3>🏆 建立比賽</h3>' +
      '<div class="field"><label>比賽名稱</label><input class="input" id="ct-name" maxlength="30" placeholder="例如：三年二班投資挑戰賽"></div>' +
      '<div class="field"><label>比賽天數（從今天開始）</label><div class="quick" id="ct-days">' + [5, 20, 30, 60].map(function (d, i) { return '<button class="' + (i === 1 ? 'on-chip' : '') + '" data-days="' + d + '">' + d + ' 天</button>'; }).join('') + '</div></div>' +
      '<div class="note" style="padding:10px 0 0">報酬率從每個人「加入比賽那一刻」的總資產開始算，所以中途加入也公平。比賽期間不能重置帳戶。</div>' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-top:14px"><button class="btn ghost" data-act="close-sheet">取消</button><button class="btn primary" id="ct-save">建立並取得代碼</button></div>');
    var days = 20;
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-days]');
      if (b) { days = Number(b.dataset.days); el.querySelectorAll('[data-days]').forEach(function (x) { x.classList.toggle('on-chip', x === b); }); }
    });
    el.querySelector('#ct-save').addEventListener('click', function () {
      api('contestCreate', { name: el.querySelector('#ct-name').value, days: days }).then(function (c) {
        closeSheet(); toast('比賽已建立，代碼 ' + c.code, 'ok'); checkMissions(); go('contest/' + c.id);
      }).catch(function (e) { toast(e.message, 'err'); });
    });
  }
  function openJoinForm() {
    var el = sheet('<h3>輸入比賽代碼</h3><input class="input num" id="ct-code" maxlength="6" placeholder="6 碼，例如 K3P9QX" style="text-transform:uppercase;letter-spacing:4px;text-align:center;font-size:20px">' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:10px;margin-top:14px"><button class="btn ghost" data-act="close-sheet">取消</button><button class="btn primary" id="ct-join">加入比賽</button></div>');
    el.querySelector('#ct-join').addEventListener('click', function () {
      api('contestJoin', { code: el.querySelector('#ct-code').value }).then(function (c) {
        closeSheet(); toast('已加入「' + c.name + '」', 'ok'); checkMissions(); go('contest/' + c.id);
      }).catch(function (e) { toast(e.message, 'err'); });
    });
  }

  var Contest = {
    data: null, id: '',
    enter: function (r) { this.id = r.arg; this.data = cget('contest:' + r.arg) || null; this.render(); this.load(); },
    load: function () {
      var self = this, id = this.id;
      return capi('contest:' + id, 'contestBoard', { id: id }).then(function (d) { if (id !== self.id) return; var ch = !same(d, self.data); self.data = d; if (ch && S.view === Contest) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    poll: function () { return this.load(); },
    render: function () {
      var d = this.data;
      var body;
      if (!d) body = '<div style="padding:12px"><div class="skeleton" style="height:140px"></div></div>';
      else {
        var st = { LIVE: '進行中', UPCOMING: '未開始', ENDED: '已結束' }[d.status];
        var share = location.origin + location.pathname + '#/join/' + d.code;
        body = '<div class="hero" style="padding:16px"><div class="lbl">' + st + '・' + fmtYmd(d.startDate) + ' – ' + fmtYmd(d.endDate) + '</div>' +
          '<div style="font-size:21px;font-weight:800;margin:6px 0 10px">' + esc(d.name) + '</div>' +
          '<div class="code-box"><span class="muted">比賽代碼</span><b class="num">' + d.code + '</b><button class="btn sm ghost" data-copy="' + esc(share) + '">複製邀請連結</button></div></div>' +
          '<div class="section-h"><span>比賽排名 <span class="muted">(' + d.rows.length + ' 人)</span></span><span class="muted" style="font-weight:400;font-size:11px">從加入時起算</span></div>' +
          d.rows.map(function (r) {
            return '<div class="rrow ' + (r.me ? 'me' : '') + '" data-go="profile/' + r.userId + '"><div class="rank-n num ' + (r.rank <= 3 ? 'm' + r.rank : '') + '">' + (r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank) + '</div>' +
              '<div><div style="font-weight:600">' + esc(r.displayName) + (r.me ? ' <span class="pill demo" style="padding:1px 6px">我</span>' : '') + '</div><div class="muted num" style="font-size:12px">損益 ' + fsm(r.gain) + '</div></div>' +
              '<div class="num ' + cls(r.roi) + '" style="font-weight:800;font-size:15px">' + fpct(r.roi) + '</div></div>';
          }).join('') +
          (d.joined && !d.isOwner ? '<div style="padding:20px 12px"><button class="btn block ghost" data-contest-leave="' + d.id + '">退出比賽</button></div>' : '') +
          (!d.joined && d.status !== 'ENDED' ? '<div style="padding:20px 12px"><button class="btn block primary" data-contest-joincode="' + d.code + '">加入這場比賽</button></div>' : '');
      }
      layout('rank', body, topbar({ title: '比賽', back: true }));
    }
  };

  /** 邀請連結：#/join/代碼 */
  var Join = {
    enter: function (r) {
      api('contestJoin', { code: r.arg }).then(function (c) { toast('已加入「' + c.name + '」', 'ok'); location.replace('#/contest/' + c.id); })
        .catch(function (e) { toast(e.message, 'err'); location.replace('#/rank'); });
      layout('rank', '<div class="empty"><span class="spinner" style="display:inline-block"></span><br>加入比賽中…</div>', topbar({ title: '比賽', back: true }));
    }
  };

  /* ================= 玩家持股 ================= */
  var Profile = {
    data: null,
    enter: function (r) {
      this.data = null; this.render();
      var self = this;
      api('profile', { userId: r.arg }).then(function (d) { self.data = d; if (S.view === Profile) self.render(); }).catch(function (e) { toast(e.message, 'err'); });
    },
    render: function () {
      var d = this.data;
      var body;
      if (!d) body = '<div style="padding:12px"><div class="skeleton" style="height:160px"></div></div>';
      else {
        body = '<div class="hero"><div class="lbl">' + esc(d.displayName) + ' 的投資組合</div><div class="big num ' + cls(d.roi) + '">' + fpct(d.roi) + '</div>' +
          '<div class="sub muted num">總資產 ' + fm(d.equity) + '・現金占 ' + d.cashPct + '%</div>' +
          '<div class="alloc">' + d.positions.map(function (p, i) {
            return '<span style="flex:' + Math.max(p.weight, 1.5) + ';background:' + ALLOC_COLORS[i % ALLOC_COLORS.length] + '" title="' + esc(p.name) + '"></span>';
          }).join('') + '<span style="flex:' + Math.max(d.cashPct, 0.5) + ';background:#3a4250" title="現金"></span></div></div>' +
          '<div class="section-h"><span>持股 <span class="muted">(' + d.positions.length + ')</span></span><span class="muted" style="font-weight:400;font-size:11px">只公開比例，不公開金額</span></div>' +
          (d.positions.length ? d.positions.map(function (p, i) {
            return '<div class="hrow" style="grid-template-columns:1.4fr 1fr 1fr" data-go="stock/' + p.symbol + '"><div><div class="nm"><i class="dot-c" style="background:' + ALLOC_COLORS[i % ALLOC_COLORS.length] + '"></i>' + KIND_TAG[p.kind] + esc(p.name) + '</div><div class="s num">' + p.symbol + '</div></div>' +
              '<div><div class="v num">' + p.weight + '%</div><div class="s">占資產</div></div>' +
              '<div><div class="v num ' + cls(p.pnlPct) + '">' + fpct(p.pnlPct) + '</div><div class="s">報酬</div></div></div>';
          }).join('') : '<div class="empty">目前全部是現金</div>') +
          '<div class="section-h"><span>最近交易</span></div>' +
          (d.trades.length ? d.trades.map(function (t) {
            return '<div class="orow" style="grid-template-columns:auto 1fr auto"><div class="side-tag ' + (t.side === 'BUY' ? 'buy' : 'sell') + '">' + (t.side === 'BUY' ? '買' : '賣') + '</div>' +
              '<div><div class="t1">' + esc(t.name) + '<span class="muted num" style="font-size:12px">' + t.symbol + '</span></div><div class="t2 num">' + esc(t.label) + ' ' + lotText(t.shares) + ' @ ' + fp(t.price) + '</div></div>' +
              '<div class="muted num" style="font-size:12px">' + tm(t.at) + '</div></div>';
          }).join('') : '<div class="empty">還沒有交易</div>');
      }
      layout('rank', body, topbar({ title: '玩家持股', back: true }));
    }
  };
  var ALLOC_COLORS = ['#f5a623', '#4da3ff', '#c77dff', '#2dd4bf', '#f472b6', '#a3e635', '#fb923c', '#60a5fa'];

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
          var on = watchTarget().symbols.indexOf(s.symbol) >= 0;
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

  /** 搜尋結果的星星：加入 / 移出目前的群組（在「庫存」頁時加到第一個群組） */
  function watchTarget() { var i = curGroupIdx(); return groups()[i === 'hold' ? 0 : i]; }
  function toggleWatch(sym, btn) {
    var g = watchTarget(), k = g.symbols.indexOf(sym), on = k >= 0;
    if (!on && g.symbols.length >= 50) { toast('每個群組最多 50 檔', 'err'); return; }
    if (on) g.symbols.splice(k, 1); else g.symbols.push(sym);
    if (btn) { btn.classList.toggle('on', !on); btn.innerHTML = icon(!on ? 'i-star' : 'i-star-o'); }
    if (S.view === Stock) Stock.updateStar();
    return saveGroups(on ? '已從「' + g.name + '」移除' : '已加入「' + g.name + '」');
  }

  /* ================= 帳戶選單 ================= */
  function openMenu() {
    var u = S.user || (S.account && S.account.user) || {};
    var c = S.config || {};
    var el = sheet('<h3>' + esc(u.displayName || '') + ' <small class="muted" style="font-weight:400">@' + esc(u.username || '') + '</small></h3>' +
      '<div class="field"><label>暱稱（排行榜顯示）</label><input class="input" id="set-name" maxlength="20" value="' + esc(u.displayName || '') + '"></div>' +
      '<div class="field"><label>Email（到價通知會寄到這裡，可留空）</label><input class="input" id="set-email" type="email" value="' + esc(u.email || '') + '" placeholder="you@example.com"></div>' +
      '<button class="btn block ghost" style="margin:10px 0 6px" id="set-save">儲存設定</button>' +
      (S.oldBackend ? '' : '<button class="menu-item" style="width:100%" data-go="market">📊 類股報價・盤後排行<span>›</span></button>') +
      '<button class="menu-item" style="width:100%" data-go="missions">🎯 新手任務<span>›</span></button>' +
      '<button class="menu-item" style="width:100%" data-go="journal">📓 交易日記<span>›</span></button>' +
      '<button class="menu-item" style="width:100%" data-go="alerts">🔔 到價通知<span>›</span></button>' +
      '<button class="menu-item" style="width:100%" data-go="glossary">📖 名詞小百科<span>›</span></button>' +
      '<div class="menu-item"><span>模式</span><span class="muted">' + (Api.demo ? '示範（模擬行情）' : '正式（證交所行情）') + '</span></div>' +
      '<div class="menu-item"><span>手續費</span><span class="num muted">' + ((c.feeRate || 0.001425) * 100).toFixed(4) + '%' + (c.feeDiscount && c.feeDiscount < 1 ? ' × ' + c.feeDiscount * 10 + ' 折' : '') + '</span></div>' +
      '<div class="menu-item"><span>交易時間</span><span class="muted">' + (c.alwaysOpen ? '練習模式：全天' : '週一至週五 09:00–13:30') + '</span></div>' +
      '<button class="menu-item" style="width:100%" data-act="reset">重置帳戶（回到 ' + fm(c.initialCash || 1000000) + '）<span>›</span></button>' +
      (Api.demo ? '<button class="menu-item danger" style="width:100%" data-act="demo-wipe">清除這台裝置的示範資料<span>›</span></button>' : '') +
      '<button class="menu-item danger" style="width:100%" data-act="logout">登出<span>›</span></button>');
    el.querySelector('#set-save').addEventListener('click', function () {
      api('settings', { displayName: el.querySelector('#set-name').value, email: el.querySelector('#set-email').value }).then(function (user) {
        S.user = user; if (S.account) S.account.user = user; toast('設定已儲存', 'ok'); closeSheet();
      }).catch(function (e) { toast(e.message, 'err'); });
    });
  }

  /* ================= 事件 ================= */
  document.addEventListener('click', function (e) {
    if (S.noClick && Date.now() - S.noClick < 250) { e.preventDefault(); e.stopPropagation(); return; }
    if (S.noClick && S.noClick > Date.now()) { e.preventDefault(); e.stopPropagation(); return; }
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
      if (act === 'star') { openGroupPicker(Stock.sym); return; }
      if (act === 'trade-settings') { openTradeSettings(); return; }
      if (act === 'flash-toggle') {
        var cur = S.prefs.trade.layout;
        if (cur === 'ladder') setPrefs({ trade: { layout: S.prefs.trade.prev || 'pro' } });
        else setPrefs({ trade: { layout: 'ladder', prev: cur } });
        Trade.enter(S.params); return;
      }
      if (act === 'pick-price') { openPricePick(); return; }
      if (act === 'classic-reset') {
        var cq = S.quotes[S.trade.symbol];
        S.trade.qty = 1; S.trade.price = cq ? cq.price : ''; S.trade.type = 'LIMIT'; S.trade.tif = 'ROD'; S.trade.memo = '';
        Trade.render(); toast('已清除'); return;
      }
      if (act === 'group-new') { openNewGroup(a.dataset.move, a.dataset.addsym); return; }
      if (act === 'wcol') { var cyc = { pct: 'vol', vol: 'amp', amp: 'pct' }; setPrefs({ wcol: cyc[S.prefs.wcol] }); Watch.render(); return; }
      if (act === 'alert-new') { openAlertForm(Stock.sym); return; }
      if (act === 'contest-new') { openContestForm(); return; }
      if (act === 'contest-join') { openJoinForm(); return; }
      if (act === 'logout') { closeSheet(); logout(); return; }
      if (act === 'demo-wipe') { if (confirmInline(a, '再按一次確認清除')) Api.resetDemo(); return; }
      if (act === 'reset') {
        if (!confirmInline(a, '再按一次確認：持股與委託會清空')) return;
        api('reset').then(function (acc) { S.account = acc; closeSheet(); toast('帳戶已重置為 ' + fm(acc.cash), 'ok'); route(); }).catch(function (err) { toast(err.message, 'err'); });
        return;
      }
    }
    var tm2 = t.closest('[data-term]');
    if (tm2) { e.stopPropagation(); openTerm(tm2.dataset.term); return; }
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
    if ((d = t.closest('[data-credit]')) && S.view === Trade) {
      S.trade.credit = d.dataset.credit;
      if (S.trade.credit) { S.trade.unit = 'lot'; if (S.trade.qty > 50) S.trade.qty = 1; }
      Trade.render(); return;
    }
    if ((d = t.closest('[data-stab]'))) { Stock.tab = d.dataset.stab; Stock.render(); if (Stock.tab === 'kline') Stock.loadKbars(); if (Stock.tab === 'after') loadAfter(Stock.sym); return; }
    if ((d = t.closest('[data-ah]'))) { openAfter(Stock.sym, d.dataset.ah); return; }
    if ((d = t.closest('[data-kmain],[data-ksub]')) && S.view === Stock) {
      if (d.dataset.kmain) S.kMain = d.dataset.kmain; else S.kSub = d.dataset.ksub;
      try { localStorage.setItem('twsim-kind', S.kMain + ',' + S.kSub); } catch (e) {}
      Stock.render(); return;
    }
    if ((d = t.closest('[data-kp]')) && S.view === Stock) {
      S.kPeriod = d.dataset.kp;
      try { localStorage.setItem('twsim-kp', S.kPeriod); } catch (e) {}
      Stock.render(); Stock.loadKbars(); return;
    }
    if ((d = t.closest('[data-mtab]'))) { Market.tab = d.dataset.mtab; if (Market.ind) { go('market?tab=' + Market.tab); return; } Market.render(); window.scrollTo(0, 0); return; }
    if ((d = t.closest('[data-ind]'))) { go('market?tab=' + d.dataset.imkt + '&ind=' + encodeURIComponent(d.dataset.ind)); return; }
    if ((d = t.closest('[data-msort]'))) { Market.sort = d.dataset.msort; Market.render(); return; }
    if ((d = t.closest('[data-mmkt]'))) { Market.mkt = d.dataset.mmkt; Market.render(); return; }
    if ((d = t.closest('[data-rtab]'))) { Rank.tab = d.dataset.rtab; Rank.render(); Rank.load(); return; }
    if ((d = t.closest('[data-memo]'))) { Journal.edit(d.dataset.memo); return; }
    if ((d = t.closest('[data-alert-del]'))) {
      api('alertRemove', { id: d.dataset.alertDel }).then(function (r) { Alerts.data = r; Alerts.render(); toast('已刪除', 'ok'); }).catch(function (err) { toast(err.message, 'err'); });
      return;
    }
    if ((d = t.closest('[data-copy]'))) {
      var txt = d.dataset.copy;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('已複製邀請連結', 'ok'); }, function () { prompt('複製這個連結分享給朋友', txt); });
      return;
    }
    if ((d = t.closest('[data-contest-leave]'))) {
      if (!confirmInline(d, '再按一次確認退出')) return;
      api('contestLeave', { id: d.dataset.contestLeave }).then(function () { toast('已退出比賽', 'ok'); Rank.tab = 'contest'; go('rank'); }).catch(function (err) { toast(err.message, 'err'); });
      return;
    }
    if ((d = t.closest('[data-contest-joincode]'))) {
      api('contestJoin', { code: d.dataset.contestJoincode }).then(function () { toast('已加入比賽', 'ok'); Contest.load(); }).catch(function (err) { toast(err.message, 'err'); });
      return;
    }
    if ((d = t.closest('[data-unit]')) && S.view === Trade) { S.trade.unit = d.dataset.unit; S.trade.qty = d.dataset.unit === 'lot' ? 1 : 100; Trade.render(); return; }
    if ((d = t.closest('[data-step]'))) { var p = d.dataset.step.split(':'); Trade.step(p[0], Number(p[1])); return; }
    if ((d = t.closest('[data-setprice]'))) { S.trade.type = 'LIMIT'; S.trade.price = Number(d.dataset.setprice); Trade.render(); return; }
    if ((d = t.closest('[data-setqty]'))) { S.trade.qty = Number(d.dataset.setqty); document.getElementById('in-qty').value = S.trade.qty; Trade.updateEst(); return; }
    if ((d = t.closest('[data-wg]'))) {
      var wg = d.dataset.wg === 'hold' ? 'hold' : Number(d.dataset.wg);
      var order = groups().map(function (x, i) { return i; }).concat(['hold']);
      var dir = order.indexOf(wg) - order.indexOf(curGroupIdx());
      setGroup(wg); Watch.renderList(dir); return;
    }
    if ((d = t.closest('[data-row]'))) { rowAction(d.dataset.row); return; }
    if ((d = t.closest('[data-tif]')) && S.view === Trade) { S.trade.tif = d.dataset.tif; Trade.render(); return; }
    if ((d = t.closest('[data-pp]')) && S.view === Trade) { closeSheet(); S.trade.type = 'LIMIT'; S.trade.price = Number(d.dataset.pp); Trade.render(); return; }
    if ((d = t.closest('[data-lad]')) && S.view === Trade) {
      var lp = d.dataset.lad.split(':');
      S.trade.side = lp[0]; S.trade.type = 'LIMIT'; S.trade.price = Number(lp[1]);
      Trade.submit(); return;
    }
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
      return;
    }
    if ((d = t.closest('[data-oid]')) && !t.closest('.odetail')) {
      var oid = d.dataset.oid;
      if (S.openOrders[oid]) delete S.openOrders[oid]; else S.openOrders[oid] = 1;
      var o = (Orders.list || []).filter(function (x) { return x.id === oid; })[0];
      if (o) { var tmp = document.createElement('div'); tmp.innerHTML = orderRow(o); d.replaceWith(tmp.firstChild); }
      return;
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
  window.addEventListener('resize', function () { if (S.view === Stock) Stock.drawChart(); if (S.view === Watch) Watch.stick(); });

  /* ================= 輪詢 ================= */
  setInterval(function () {
    if (!S.token || S.busy || document.hidden || !S.view || !S.view.poll) return;
    var open = Api.demo || (S.market && S.market.status && S.market.status.open);
    var every = (open ? CFG.POLL_OPEN_SEC || 5 : CFG.POLL_CLOSED_SEC || 60) * 1000;
    if (Date.now() - S.pollAt < every) return;
    S.pollAt = Date.now();
    S.busy = true;
    var jobs = [S.view.poll()];
    if (S.view !== Watch) jobs.push(refreshMarket());
    Promise.all(jobs).catch(function () {}).then(function () { S.busy = false; });
  }, 1000);

  /* ================= 啟動 ================= */
  // 設定很少變：有上次的就先用，畫面不用等它；同時在背景更新
  function applyConfig(c) { S.config = c; S.oldBackend = c.marginRatio === undefined; if (S.oldBackend) S.trade.credit = ''; }
  var savedCfg = null;
  try { savedCfg = JSON.parse(localStorage.getItem('twsim-config')); } catch (e) {}
  var cfgReq = api('config').then(function (c) {
    var changed = !same(c, savedCfg);
    applyConfig(c);
    try { localStorage.setItem('twsim-config', JSON.stringify(c)); } catch (e) {}
    return changed;
  });
  function start() {
    S.pollAt = Date.now();
    if (!S.token || parseHash().name !== 'watch') refreshMarket().catch(function () {}); // 自選頁的 home 已經包含大盤
    route();
  }
  if (savedCfg) {
    applyConfig(savedCfg);
    start();
    cfgReq.then(function (changed) { if (changed && S.view && S.view.render && S.view !== Trade) S.view.render(); }).catch(function () {});
  } else {
    cfgReq.catch(function () {}).then(start);
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
})();
