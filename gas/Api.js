/**
 * Web App 入口。前端用 POST（Content-Type: text/plain，避免 CORS 預檢）送 JSON：
 *   { action: 'login', username, password }
 *   { action: 'order', token, symbol, side, type, price, shares }
 * 回傳 { ok: true, data } 或 { ok: false, error }
 */

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!p.action) p.action = 'ping';
  return json_(handle_(p));
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: 'JSON 格式錯誤' }); }
  return json_(handle_(body));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

var PUBLIC_ACTIONS = {
  ping: function () { return { app: APP.name || APP.NAME, time: Date.now(), market: marketStatus() }; },
  register: function (p) { return register_(p); },
  login: function (p) { return login_(p); },
  market: function () { return { status: marketStatus(), indices: getIndices() }; },
  quotes: function (p) { return getQuotes(toList_(p.symbols)); },
  search: function (p) { return searchStocks(p.q); },
  history: function (p) { return getHistory(String(p.symbol), num_(p.months) || 6); },
  leaderboard: function () { return leaderboard_(); },
  intraday: function (p) { return getIntraday(String(p.symbol)); },
  afterHours: function (p) { return afterHours(p.symbol, String(p.kind)); },
  marketTable: function () { return marketTable_(); },
  ahDiag: function (p) { return ahDiag_(p.src, p.date); },
  kbars: function (p) { return getMinuteBars(String(p.symbol), p.period); },
  stockInfo: function (p) { return getStockInfo(String(p.symbol)); },
  profile: function (p) { return profile_(String(p.userId)); },
  config: function () {
    return { initialCash: conf('INITIAL_CASH'), feeRate: conf('FEE_RATE'), feeDiscount: conf('FEE_DISCOUNT'), minFee: conf('MIN_FEE'),
      minFeeOdd: conf('MIN_FEE_ODD'), taxRate: conf('TAX_RATE'), taxRateEtf: conf('TAX_RATE_ETF'), alwaysOpen: !!conf('ALWAYS_OPEN'),
      daytradeTax: conf('DAYTRADE_TAX'), marginRatio: conf('MARGIN_RATIO'), marginRate: conf('MARGIN_RATE'), shortDeposit: conf('SHORT_DEPOSIT'),
      shortFeeRate: conf('SHORT_FEE_RATE'), maintCall: conf('MAINT_CALL'), maintForce: conf('MAINT_FORCE') };
  }
};

var AUTH_ACTIONS = {
  me: function (u) { return account_(u); },
  home: function (u) {
    var wl = watchSymbols_(u.id);
    var quotes = getQuotes(wl);
    checkAlerts_(u.id);
    return { account: account_(u), watchlist: wl, groups: watchGroups_(u), quotes: quotes, market: { status: marketStatus(), indices: getIndices() }, alerts: unseenAlerts_(u.id) };
  },
  journal: function (u) { return journal_(u); },
  memo: function (u, p) { return setMemo_(u, String(p.id), p.memo); },
  missions: function (u) { return missions_(u); },
  alerts: function (u) { return listAlerts_(u); },
  alertAdd: function (u, p) { return addAlert_(u, p); },
  alertRemove: function (u, p) { return removeAlert_(u, String(p.id)); },
  alertSeen: function (u) { return markAlertsSeen_(u); },
  settings: function (u, p) { return saveSettings_(u, p); },
  contests: function (u) { return myContests_(u); },
  contestCreate: function (u, p) { return createContest_(u, p); },
  contestJoin: function (u, p) { return joinContest_(u, String(p.code)); },
  contestLeave: function (u, p) { return leaveContest_(u, String(p.id)); },
  contestBoard: function (u, p) { return contestBoard_(String(p.id), u); },
  order: function (u, p) { return placeOrder(u, p); },
  cancel: function (u, p) { return cancelOrder(u, String(p.id)); },
  orders: function (u, p) { return listOrders_(u, p); },
  watchlist: function (u) { var wl = watchSymbols_(u.id); return { watchlist: wl, quotes: getQuotes(wl) }; },
  watchAdd: function (u, p) { return watchAdd_(u, String(p.symbol), num_(p.group) || 0); },
  watchRemove: function (u, p) { return watchRemove_(u, String(p.symbol)); },
  watchSave: function (u, p) { return watchSave_(u, p.groups); },
  prefs: function (u, p) { return savePrefs_(u, p.prefs); },
  equity: function (u) { return equityHistory_(u); },
  reset: function (u) { return resetAccount_(u); },
  logout: function (u) { return logout_(u); }
};

function handle_(p) {
  resetReadMemo_();
  try {
    var action = String(p.action || '');
    if (PUBLIC_ACTIONS[action]) return { ok: true, data: PUBLIC_ACTIONS[action](p) };
    if (AUTH_ACTIONS[action]) {
      var user = auth_(p.token);
      return { ok: true, data: AUTH_ACTIONS[action](user, p) };
    }
    return { ok: false, error: '未知的 action：' + action };
  } catch (err) {
    if (err instanceof AppError) return { ok: false, error: err.message, code: err.code || '' };
    console.error(err && err.stack || err);
    return { ok: false, error: '系統錯誤：' + (err && err.message || err) };
  } finally {
    resetReadMemo_();
  }
}

function toList_(v) {
  if (Array.isArray(v)) return v;
  return String(v || '').split(',').filter(String);
}

/* ---------- 帳號 ---------- */

function register_(p) {
  var username = String(p.username || '').trim().toLowerCase();
  var password = String(p.password || '');
  var displayName = String(p.displayName || '').trim() || username;
  if (!/^[a-z0-9_]{3,20}$/.test(username)) fail_('帳號需為 3–20 個英數字或底線');
  if (password.length < 6) fail_('密碼至少 6 個字');
  if (displayName.length > 20) fail_('暱稱最多 20 個字');
  return withLock_(function () {
    var users = T('Users');
    if (users.find(function (u) { return u.username === username; })) fail_('這個帳號已經有人用了');
    var salt = uuid_().replace(/-/g, '').slice(0, 16);
    var token = uuid_();
    var user = users.insert({
      id: 'U' + Date.now().toString(36).toUpperCase(), username: username, displayName: displayName,
      passHash: hashPassword_(password, salt), salt: salt, token: token, tokenAt: Date.now(),
      cash: conf('INITIAL_CASH'), createdAt: Date.now(), lastLogin: Date.now(), resets: 0
    });
    var wl = T('Watchlist');
    (conf('DEFAULT_WATCH') || []).forEach(function (s, i) { wl.insert({ userId: user.id, symbol: s, addedAt: Date.now() + i, grp: 0, pos: i }); });
    return { token: token, user: publicUser_(user) };
  });
}

function login_(p) {
  var username = String(p.username || '').trim().toLowerCase();
  var password = String(p.password || '');
  return withLock_(function () {
    var users = T('Users');
    var u = users.find(function (x) { return x.username === username; });
    if (!u || hashPassword_(password, u.salt) !== u.passHash) fail_('帳號或密碼錯誤');
    // 同一個帳號可在多個裝置登入：token 還有效就沿用
    if (!u.token || Date.now() - num_(u.tokenAt) > conf('TOKEN_DAYS') * 86400000) {
      u.token = uuid_();
      u.tokenAt = Date.now();
    }
    u.lastLogin = Date.now();
    users.update(u);
    return { token: u.token, user: publicUser_(u) };
  });
}

function logout_(u) {
  return withLock_(function () {
    var users = T('Users');
    var me = users.find(function (x) { return x.id === u.id; });
    me.token = '';
    users.update(me);
    return true;
  });
}

function auth_(token) {
  token = String(token || '');
  if (!token) { var e = new AppError('請先登入'); e.code = 'AUTH'; throw e; }
  var u = T('Users').find(function (x) { return x.token === token; });
  if (!u || Date.now() - num_(u.tokenAt) > conf('TOKEN_DAYS') * 86400000) {
    var e2 = new AppError('登入已過期，請重新登入'); e2.code = 'AUTH'; throw e2;
  }
  return u;
}

function publicUser_(u) {
  return { id: u.id, username: u.username, displayName: u.displayName, createdAt: num_(u.createdAt), resets: num_(u.resets), email: u.email || '', prefs: prefsOf_(u) };
}

function resetAccount_(u) {
  if (activeContestIds_(u.id).length) fail_('你正在參加比賽，比賽結束前不能重置帳戶（可以先退出比賽）');
  withLock_(function () {
    var users = T('Users');
    var me = users.find(function (x) { return x.id === u.id; });
    me.cash = conf('INITIAL_CASH');
    me.resets = num_(me.resets) + 1;
    users.update(me);
    var h = T('Holdings');
    h.removeAll(h.filter(function (x) { return x.userId === u.id; }));
    var orders = T('Orders');
    orders.filter(function (o) { return o.userId === u.id && o.status === 'PENDING'; }).forEach(function (o) {
      o.status = 'CANCELLED'; o.note = '帳戶重置'; orders.update(o);
    });
    var eq = T('Equity');
    eq.removeAll(eq.filter(function (x) { return x.userId === u.id; }));
  });
  return account_(auth_(u.token));
}

/* ---------- 帳戶 / 庫存 ---------- */

/** 一個部位對總資產的貢獻：現股 = 市值；融資 = 市值 - 融資金額；融券 = 保證金 + 賣出收入 - 目前市值 */
function holdingNet_(h, price) {
  var value = Math.round(price * num_(h.shares));
  var k = holdKind_(h);
  if (k === 'MARGIN') return value - num_(h.loan);
  if (k === 'SHORT') return num_(h.collateral) + num_(h.cost) - value;
  return value;
}

function equityOf_(u, holds, quotes) {
  var eq = num_(u.cash);
  holds.forEach(function (h) { if (h.userId === u.id) eq += holdingNet_(h, num_((quotes[h.symbol] || {}).price)); });
  return eq;
}

function account_(u) {
  var holds = T('Holdings').filter(function (h) { return h.userId === u.id; });
  var orders = T('Orders').all();
  var res = reserved_(u.id, orders);
  var quotes = getQuotes(holds.map(function (h) { return h.symbol; }));
  var marketValue = 0, cost = 0, net = 0, now = Date.now();
  var positions = holds.map(function (h) {
    var q = quotes[h.symbol] || {};
    var kind = holdKind_(h);
    var shares = num_(h.shares), price = num_(q.price), c = num_(h.cost);
    var value = Math.round(price * shares);
    var fee = price ? calcFee_(value, shares) : 0;
    var pnl = 0, interest = 0;
    // 未實現損益要扣掉平倉時的手續費、稅、利息，跟券商 App 顯示一致
    if (kind === 'SHORT') pnl = price ? c - (value + fee) : 0;
    else if (kind === 'MARGIN') {
      interest = Math.round(num_(h.loan) * conf('MARGIN_RATE') * interestDays_(h.openedAt, now) / 365);
      pnl = price ? value - fee - calcTax_(value, h.symbol) - num_(h.loan) - interest - c : 0;
    } else pnl = price ? value - fee - calcTax_(value, h.symbol) - c : 0;
    var m = maintenance_(h, price);
    marketValue += kind === 'SHORT' ? 0 : value;
    cost += c;
    net += holdingNet_(h, price);
    var basis = kind === 'SHORT' ? num_(h.collateral) : c;
    return {
      symbol: h.symbol, name: h.name || q.name || '', kind: kind, shares: shares, cost: c,
      avgCost: shares ? Math.round((kind === 'MARGIN' ? c + num_(h.loan) : c) / shares * 100) / 100 : 0,
      price: price, change: q.change || 0, changePct: q.changePct || 0, value: value, pnl: pnl,
      pnlPct: basis ? Math.round(pnl / basis * 10000) / 100 : 0, reservedShares: res.shares[h.symbol + ':' + kind] || 0,
      loan: num_(h.loan), collateral: num_(h.collateral), interest: interest,
      maintenance: m === null ? null : Math.round(m * 1000) / 10,
      warning: m !== null && m < conf('MAINT_CALL'), openedAt: num_(h.openedAt || h.updatedAt)
    };
  });
  positions.sort(function (a, b) { return b.value - a.value; });
  var realized = 0;
  orders.forEach(function (o) { if (o.userId === u.id && o.status === 'FILLED' && !isOpening_(o)) realized += num_(o.pnl); });
  var cash = num_(u.cash);
  var equity = cash + net;
  var initial = conf('INITIAL_CASH');
  return {
    user: publicUser_(u), cash: cash, availableCash: Math.max(cash - res.cash, 0), reservedCash: res.cash,
    marketValue: marketValue, net: net, cost: cost, equity: equity, unrealized: positions.reduce(function (s, p) { return s + p.pnl; }, 0),
    realized: realized, todayPnl: todayPnl_(u.id, holds, orders, quotes), roi: Math.round((equity - initial) / initial * 10000) / 100, initialCash: initial,
    positions: positions, pendingCount: orders.filter(function (o) { return o.userId === u.id && o.status === 'PENDING'; }).length,
    hasWarning: positions.some(function (p) { return p.warning; })
  };
}

/**
 * 今日損益（不含手續費）：
 * 開盤前就有的股票用昨收當基準，今天買的用買進均價當基準；今天賣出時先賣掉開盤前的部位。
 */
function todayPnl_(userId, holds, orders, quotes) {
  var today = tpeDate_();
  var startOfDay = Date.parse(today.slice(0, 4) + '-' + today.slice(4, 6) + '-' + today.slice(6, 8) + 'T00:00:00+08:00');
  var agg = {};
  var get = function (sym) { return agg[sym] || (agg[sym] = { held: 0, bq: 0, bv: 0, sq: 0, sv: 0 }); };
  var extra = 0;
  holds.forEach(function (h) {
    var k = holdKind_(h);
    if (k === 'CASH') { get(h.symbol).held = num_(h.shares); return; }
    var q = quotes[h.symbol] || {};
    if (q.prevClose && num_(h.openedAt) < startOfDay) extra += (k === 'SHORT' ? -1 : 1) * (num_(q.price) - q.prevClose) * num_(h.shares);
  });
  orders.forEach(function (o) {
    if (o.userId !== userId || o.status !== 'FILLED' || num_(o.filledAt) < startOfDay || kindOf_(o) !== 'CASH') return;
    var a = get(o.symbol), sh = num_(o.shares), fp = num_(o.fillPrice);
    if (o.side === 'BUY') { a.bq += sh; a.bv += sh * fp; } else { a.sq += sh; a.sv += sh * fp; }
  });
  var pnl = 0;
  Object.keys(agg).forEach(function (sym) {
    var a = agg[sym];
    var q = quotes[sym] || getQuotes([sym])[sym] || {};
    var price = num_(q.price), prev = num_(q.prevClose) || price;
    var atOpen = Math.max(a.held - a.bq + a.sq, 0);
    var soldOpen = Math.min(a.sq, atOpen), soldToday = a.sq - soldOpen;
    var avgSell = a.sq ? a.sv / a.sq : 0, avgBuy = a.bq ? a.bv / a.bq : 0;
    pnl += (price - prev) * (atOpen - soldOpen) + (avgSell - prev) * soldOpen;
    pnl += (price - avgBuy) * (a.bq - soldToday) + (avgSell - avgBuy) * soldToday;
  });
  return Math.round(pnl + extra);
}

function listOrders_(u, p) {
  var filter = String(p.filter || 'all');
  var list = T('Orders').filter(function (o) {
    if (o.userId !== u.id) return false;
    if (filter === 'pending') return o.status === 'PENDING';
    if (filter === 'filled') return o.status === 'FILLED';
    return true;
  });
  list.sort(function (a, b) { return num_(b.createdAt) - num_(a.createdAt); });
  return list.slice(0, Math.min(num_(p.limit) || 100, 300)).map(publicOrder_);
}

/* ---------- 自選股 ---------- */

function watchRows_(userId) {
  return T('Watchlist').filter(function (w) { return w.userId === userId; })
    .sort(function (a, b) { return num_(a.grp) - num_(b.grp) || num_(a.pos) - num_(b.pos) || num_(a.addedAt) - num_(b.addedAt); });
}

/** 所有群組合併、不重複的自選股（舊版前端、報價更新用） */
function watchSymbols_(userId) {
  var seen = {};
  return watchRows_(userId).map(function (w) { return w.symbol; }).filter(function (s) { return seen[s] ? false : (seen[s] = true); });
}

/* ---------- 個人設定（JSON 存在 Users.prefs） ---------- */

function prefsOf_(u) {
  try { var p = JSON.parse(u.prefs || '{}'); return p && typeof p === 'object' ? p : {}; } catch (e) { return {}; }
}

var PREF_KEYS = { trade: 1, theme: 1, wcol: 1 };
function savePrefs_(u, patch) {
  if (!patch || typeof patch !== 'object') fail_('設定格式錯誤');
  return withLock_(function () {
    var t = T('Users');
    var me = t.find(function (x) { return x.id === u.id; });
    var p = prefsOf_(me);
    Object.keys(patch).forEach(function (k) { if (PREF_KEYS[k]) p[k] = patch[k]; });
    var str = JSON.stringify(p);
    if (str.length > 3000) fail_('設定太大');
    me.prefs = str;
    t.update(me);
    return p;
  });
}

/* ---------- 自選股群組 ---------- */

var MAX_GROUPS = 10, MAX_PER_GROUP = 50;

function groupNames_(u) {
  var n = prefsOf_(u).groups;
  return Array.isArray(n) && n.length ? n.slice(0, MAX_GROUPS) : ['自選1'];
}

function watchGroups_(u) {
  var names = groupNames_(u);
  var groups = names.map(function (n) { return { name: n, symbols: [] }; });
  watchRows_(u.id).forEach(function (w) {
    var g = groups[num_(w.grp)] || groups[0];
    if (g.symbols.indexOf(w.symbol) < 0) g.symbols.push(w.symbol);
  });
  return groups;
}

/** 一次存整個自選結構（新增群組、改名、排序、刪除、移動都用這個） */
function watchSave_(u, groups) {
  if (!Array.isArray(groups) || !groups.length) fail_('至少要有一個群組');
  if (groups.length > MAX_GROUPS) fail_('群組最多 ' + MAX_GROUPS + ' 個');
  var clean = groups.map(function (g, i) {
    var name = String((g && g.name) || '').trim().slice(0, 10) || ('自選' + (i + 1));
    var seen = {};
    var syms = (Array.isArray(g && g.symbols) ? g.symbols : []).map(String).filter(function (s) {
      if (!/^[0-9A-Z]{4,6}$/.test(s) || seen[s]) return false;
      return (seen[s] = true);
    });
    if (syms.length > MAX_PER_GROUP) fail_('每個群組最多 ' + MAX_PER_GROUP + ' 檔');
    return { name: name, symbols: syms };
  });
  withLock_(function () {
    var users = T('Users');
    var me = users.find(function (x) { return x.id === u.id; });
    var p = prefsOf_(me);
    p.groups = clean.map(function (g) { return g.name; });
    me.prefs = JSON.stringify(p);
    users.update(me);
    u.prefs = me.prefs;

    var wl = T('Watchlist');
    var old = wl.filter(function (w) { return w.userId === u.id; }).sort(function (a, b) { return a._row - b._row; });
    var added = {};
    old.forEach(function (w) { if (!added[w.symbol] || num_(w.addedAt) < added[w.symbol]) added[w.symbol] = num_(w.addedAt); });
    var want = [];
    var now = Date.now();
    clean.forEach(function (g, gi) {
      g.symbols.forEach(function (s, pi) { want.push({ userId: u.id, symbol: s, addedAt: added[s] || now, grp: gi, pos: pi }); });
    });
    // 盡量沿用原本的列：內容一樣就不寫，減少寫入次數
    for (var i = 0; i < Math.min(old.length, want.length); i++) {
      var o = old[i], w = want[i];
      if (o.symbol === w.symbol && num_(o.grp) === w.grp && num_(o.pos) === w.pos && num_(o.addedAt) === w.addedAt) continue;
      o.symbol = w.symbol; o.grp = w.grp; o.pos = w.pos; o.addedAt = w.addedAt;
      wl.update(o);
    }
    for (var j = old.length; j < want.length; j++) wl.insert(want[j]);
    if (old.length > want.length) wl.removeAll(old.slice(want.length));
  });
  return watchGroups_(u);
}

function watchAdd_(u, symbol, group) {
  if (!/^[0-9A-Z]{4,6}$/.test(symbol)) fail_('代號格式錯誤');
  withLock_(function () {
    var wl = T('Watchlist');
    var mine = wl.filter(function (w) { return w.userId === u.id && num_(w.grp) === group; });
    if (!mine.some(function (w) { return w.symbol === symbol; })) {
      if (mine.length >= MAX_PER_GROUP) fail_('每個群組最多 ' + MAX_PER_GROUP + ' 檔');
      wl.insert({ userId: u.id, symbol: symbol, addedAt: Date.now(), grp: group, pos: mine.length });
    }
  });
  return watchSymbols_(u.id);
}

function watchRemove_(u, symbol) {
  withLock_(function () {
    var wl = T('Watchlist');
    wl.removeAll(wl.filter(function (w) { return w.userId === u.id && w.symbol === symbol; }));
  });
  return watchSymbols_(u.id);
}

/* ---------- 排行榜 & 資產走勢 ---------- */

function leaderboard_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('leaderboard');
  if (hit) return JSON.parse(hit);
  var users = T('Users').all();
  var holds = T('Holdings').all();
  var quotes = getQuotes(holds.map(function (h) { return h.symbol; }));
  var initial = conf('INITIAL_CASH');
  var rows = users.map(function (u) {
    var equity = equityOf_(u, holds, quotes);
    return { userId: u.id, displayName: u.displayName || u.username, equity: equity, roi: Math.round((equity - initial) / initial * 10000) / 100, resets: num_(u.resets) };
  });
  rows.sort(function (a, b) { return b.equity - a.equity; });
  rows = rows.slice(0, 100).map(function (r, i) { r.rank = i + 1; return r; });
  var out = { rows: rows, updatedAt: Date.now(), total: users.length };
  cache.put('leaderboard', JSON.stringify(out), 60);
  return out;
}

function equityHistory_(u) {
  var list = T('Equity').filter(function (e) { return e.userId === u.id; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; })
    .map(function (e) { return [e.date, num_(e.equity)]; });
  var acc = account_(u);
  var today = tpeDate_();
  if (!list.length || list[list.length - 1][0] !== today) list.push([today, acc.equity]);
  else list[list.length - 1][1] = acc.equity;
  return list.slice(-180);
}

/** 收盤後幫每個人記錄當天總資產 */
function snapshotEquity() {
  var today = tpeDate_();
  var users = T('Users').all();
  var holds = T('Holdings').all();
  var quotes = getQuotes(holds.map(function (h) { return h.symbol; }));
  withLock_(function () {
    var eq = T('Equity');
    eq.removeAll(eq.filter(function (e) { return e.date === today; }));
    users.forEach(function (u) { eq.insert({ date: today, userId: u.id, equity: equityOf_(u, holds, quotes) }); });
  });
}
