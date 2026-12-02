/** 新手任務、到價通知、個人設定、比賽模式、高手持股 */

/* ---------- 新手任務 ---------- */

var MISSIONS = [
  { id: 'register', icon: '🎉', title: '開戶成功', desc: '建立帳號，拿到第一筆虛擬資金' },
  { id: 'watch', icon: '⭐', title: '我的口袋名單', desc: '自己加入一檔自選股' },
  { id: 'firstBuy', icon: '🛒', title: '第一筆交易', desc: '成功買進任何一檔股票' },
  { id: 'odd', icon: '🧩', title: '小資族', desc: '用零股買進（少於 1000 股）' },
  { id: 'limit', icon: '🎯', title: '耐心等價格', desc: '掛一張限價單' },
  { id: 'memo', icon: '📓', title: '寫交易日記', desc: '下單時寫下買賣理由' },
  { id: 'profit', icon: '💰', title: '獲利了結', desc: '賣出一檔股票並且賺錢' },
  { id: 'diversify', icon: '🧺', title: '分散風險', desc: '同時持有 3 檔以上股票' },
  { id: 'hold', icon: '⏳', title: '長期投資', desc: '一檔股票持有超過 5 天' },
  { id: 'alert', icon: '🔔', title: '設定提醒', desc: '設定一個到價通知' },
  { id: 'contest', icon: '🏆', title: '參加比賽', desc: '建立或加入一場投資比賽' },
  { id: 'credit', icon: '⚖️', title: '認識信用交易', desc: '完成一次融資或融券交易（進階）' }
];

function missions_(u) {
  var orders = T('Orders').filter(function (o) { return o.userId === u.id; });
  var filled = orders.filter(function (o) { return o.status === 'FILLED'; });
  var holds = T('Holdings').filter(function (h) { return h.userId === u.id; });
  var created = num_(u.createdAt);
  var now = Date.now();
  var done = {
    register: true,
    watch: T('Watchlist').filter(function (w) { return w.userId === u.id && num_(w.addedAt) > created + 60000; }).length > 0,
    firstBuy: filled.some(function (o) { return o.side === 'BUY'; }),
    odd: filled.some(function (o) { return o.side === 'BUY' && num_(o.shares) < 1000; }),
    limit: orders.some(function (o) { return o.type === 'LIMIT'; }),
    memo: orders.some(function (o) { return o.memo; }),
    profit: filled.some(function (o) { return !isOpening_(o) && num_(o.pnl) > 0; }),
    diversify: uniq_(holds.filter(function (h) { return holdKind_(h) !== 'SHORT'; }).map(function (h) { return h.symbol; })).length >= 3,
    hold: holds.some(function (h) { return now - num_(h.openedAt || h.updatedAt) > 5 * 86400000; }),
    alert: T('Alerts').filter(function (a) { return a.userId === u.id; }).length > 0,
    contest: T('ContestMembers').filter(function (m) { return m.userId === u.id; }).length > 0,
    credit: filled.some(function (o) { return o.credit; })
  };
  var list = MISSIONS.map(function (m) { return { id: m.id, icon: m.icon, title: m.title, desc: m.desc, done: !!done[m.id] }; });
  return { list: list, done: list.filter(function (m) { return m.done; }).length, total: list.length };
}

/* ---------- 個人設定 ---------- */

function saveSettings_(u, p) {
  return withLock_(function () {
    var users = T('Users');
    var me = users.find(function (x) { return x.id === u.id; });
    if (p.email !== undefined) {
      var email = String(p.email || '').trim();
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail_('Email 格式不正確');
      me.email = email;
    }
    if (p.displayName !== undefined) {
      var dn = String(p.displayName || '').trim();
      if (!dn || dn.length > 20) fail_('暱稱需為 1–20 個字');
      me.displayName = dn;
    }
    users.update(me);
    CacheService.getScriptCache().remove('leaderboard');
    return publicUser_(me);
  });
}

/* ---------- 到價通知 ---------- */

function publicAlert_(a) {
  return { id: a.id, symbol: a.symbol, name: a.name, cond: a.cond, price: num_(a.price), status: a.status,
    createdAt: num_(a.createdAt), triggeredAt: num_(a.triggeredAt) };
}

function listAlerts_(u) {
  var list = T('Alerts').filter(function (a) { return a.userId === u.id; })
    .sort(function (a, b) { return num_(b.createdAt) - num_(a.createdAt); }).map(publicAlert_);
  var syms = uniq_(list.map(function (a) { return a.symbol; }));
  return { alerts: list, quotes: getQuotes(syms) };
}

function addAlert_(u, p) {
  var symbol = String(p.symbol || '').toUpperCase();
  var cond = String(p.cond || '').toUpperCase();
  var price = num_(p.price);
  if (cond !== 'ABOVE' && cond !== 'BELOW') fail_('條件錯誤');
  if (!(price > 0)) fail_('請輸入價格');
  var q = getQuotes([symbol])[symbol];
  if (!q) fail_('查無此股票：' + symbol);
  if (cond === 'ABOVE' && q.price >= price) fail_('現價已經在 ' + price + ' 以上了');
  if (cond === 'BELOW' && q.price <= price) fail_('現價已經在 ' + price + ' 以下了');
  withLock_(function () {
    var t = T('Alerts');
    if (t.filter(function (a) { return a.userId === u.id && a.status === 'ACTIVE'; }).length >= 20) fail_('最多同時設定 20 個通知');
    t.insert({ id: 'A' + Date.now().toString(36).toUpperCase(), userId: u.id, symbol: symbol, name: q.name, cond: cond, price: price,
      status: 'ACTIVE', createdAt: Date.now(), triggeredAt: '', seen: '' });
  });
  return listAlerts_(u);
}

function removeAlert_(u, id) {
  withLock_(function () {
    var t = T('Alerts');
    t.removeAll(t.filter(function (a) { return a.userId === u.id && a.id === id; }));
  });
  return listAlerts_(u);
}

/** 檢查到價（觸發器檢查所有人；home 只檢查自己）。只用已經抓好的報價，不額外連網 */
function checkAlerts_(userId) {
  var active = T('Alerts').filter(function (a) { return a.status === 'ACTIVE' && (!userId || a.userId === userId); });
  if (!active.length) return 0;
  var quotes = {};
  T('Quotes').all().forEach(function (q) { quotes[q.symbol] = q; });
  var hits = active.filter(function (a) {
    var px = num_((quotes[a.symbol] || {}).price);
    return px && (a.cond === 'ABOVE' ? px >= num_(a.price) : px <= num_(a.price));
  });
  if (!hits.length) return 0;
  var mails = [];
  withLock_(function () {
    var t = T('Alerts');
    var users = T('Users').all();
    hits.forEach(function (h) {
      var a = t.find(function (x) { return x.id === h.id; });
      if (!a || a.status !== 'ACTIVE') return;
      a.status = 'TRIGGERED';
      a.triggeredAt = Date.now();
      a.seen = '';
      t.update(a);
      var user = users.filter(function (x) { return x.id === a.userId; })[0];
      if (user && user.email) mails.push({ to: user.email, a: a, px: num_((quotes[a.symbol] || {}).price) });
    });
  });
  mails.forEach(function (m) {
    sendMail_(m.to, '【模擬股市】' + m.a.name + '（' + m.a.symbol + '）' + (m.a.cond === 'ABOVE' ? '漲到' : '跌到') + ' ' + m.a.price,
      m.a.name + ' 目前價格 ' + m.px + '，已' + (m.a.cond === 'ABOVE' ? '達到或超過' : '達到或低於') + '你設定的 ' + m.a.price + ' 元。\n\n（這是台股模擬交易 App 的到價通知）');
  });
  return hits.length;
}

function unseenAlerts_(userId) {
  return T('Alerts').filter(function (a) { return a.userId === userId && a.status === 'TRIGGERED' && !a.seen; }).map(publicAlert_);
}

function markAlertsSeen_(u) {
  withLock_(function () {
    var t = T('Alerts');
    t.filter(function (a) { return a.userId === u.id && a.status === 'TRIGGERED' && !a.seen; }).forEach(function (a) { a.seen = 1; t.update(a); });
  });
  return true;
}

function sendMail_(to, subject, body) {
  if (!conf('SEND_EMAIL') || !to) return false;
  try {
    if (MailApp.getRemainingDailyQuota() < 1) return false;
    MailApp.sendEmail(to, subject, body);
    return true;
  } catch (e) { console.warn('寄信失敗', e); return false; }
}

/* ---------- 比賽模式 ---------- */

function contestStatus_(c, today) {
  today = today || tpeDate_();
  if (today < c.startDate) return 'UPCOMING';
  if (today > c.endDate) return 'ENDED';
  return 'LIVE';
}

function activeContestIds_(userId) {
  var today = tpeDate_();
  var contests = {};
  T('Contests').all().forEach(function (c) { contests[c.id] = c; });
  return T('ContestMembers').filter(function (m) {
    return m.userId === userId && contests[m.contestId] && contestStatus_(contests[m.contestId], today) !== 'ENDED';
  }).map(function (m) { return m.contestId; });
}

function currentEquity_(userId) {
  var u = T('Users').find(function (x) { return x.id === userId; });
  var holds = T('Holdings').filter(function (h) { return h.userId === userId; });
  return equityOf_(u, holds, getQuotes(holds.map(function (h) { return h.symbol; })));
}

function createContest_(u, p) {
  var name = String(p.name || '').trim();
  var days = Math.floor(num_(p.days) || 0);
  if (!name || name.length > 30) fail_('比賽名稱需為 1–30 個字');
  if (days < 1 || days > 180) fail_('比賽天數需為 1–180 天');
  var start = tpeDate_();
  var end = new Date(Date.UTC(+start.slice(0, 4), +start.slice(4, 6) - 1, +start.slice(6, 8) + days - 1));
  var endStr = '' + end.getUTCFullYear() + pad2_(end.getUTCMonth() + 1) + pad2_(end.getUTCDate());
  var equity = currentEquity_(u.id);
  var c = withLock_(function () {
    var t = T('Contests');
    var code;
    do { code = Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[0OI1L]/g, 'X'); } while (t.find(function (x) { return x.code === code; }));
    var row = t.insert({ id: 'C' + Date.now().toString(36).toUpperCase(), code: code, name: name, ownerId: u.id, startDate: start, endDate: endStr, createdAt: Date.now() });
    T('ContestMembers').insert({ contestId: row.id, userId: u.id, joinedAt: Date.now(), baseEquity: equity, finalEquity: '' });
    return row;
  });
  return contestBoard_(c.id, u);
}

function joinContest_(u, code) {
  code = String(code || '').trim().toUpperCase();
  var c = T('Contests').find(function (x) { return x.code === code; });
  if (!c) fail_('找不到這個比賽代碼');
  if (contestStatus_(c) === 'ENDED') fail_('這場比賽已經結束了');
  var equity = currentEquity_(u.id);
  withLock_(function () {
    var mem = T('ContestMembers');
    if (mem.find(function (m) { return m.contestId === c.id && m.userId === u.id; })) fail_('你已經在這場比賽裡了');
    if (mem.filter(function (m) { return m.contestId === c.id; }).length >= 200) fail_('這場比賽人數已滿');
    mem.insert({ contestId: c.id, userId: u.id, joinedAt: Date.now(), baseEquity: equity, finalEquity: '' });
  });
  return contestBoard_(c.id, u);
}

function leaveContest_(u, id) {
  withLock_(function () {
    var mem = T('ContestMembers');
    mem.removeAll(mem.filter(function (m) { return m.contestId === id && m.userId === u.id; }));
  });
  return myContests_(u);
}

function myContests_(u) {
  var mine = {};
  T('ContestMembers').filter(function (m) { return m.userId === u.id; }).forEach(function (m) { mine[m.contestId] = m; });
  var today = tpeDate_();
  return T('Contests').filter(function (c) { return mine[c.id]; }).map(function (c) {
    return { id: c.id, code: c.code, name: c.name, startDate: c.startDate, endDate: c.endDate, status: contestStatus_(c, today),
      isOwner: c.ownerId === u.id, members: T('ContestMembers').filter(function (m) { return m.contestId === c.id; }).length };
  }).sort(function (a, b) { return a.status === b.status ? (a.endDate < b.endDate ? 1 : -1) : (a.status === 'ENDED' ? 1 : -1); });
}

/** 比賽排行：報酬率 = 目前總資產 / 加入時總資產 - 1（比賽結束後用結束當天記下的資產） */
function contestBoard_(id, me) {
  var c = T('Contests').find(function (x) { return x.id === id; });
  if (!c) fail_('找不到比賽');
  var status = contestStatus_(c);
  var members = T('ContestMembers').filter(function (m) { return m.contestId === id; });
  var users = {};
  T('Users').all().forEach(function (u) { users[u.id] = u; });
  var holds = T('Holdings').all();
  var quotes = getQuotes(uniq_(holds.filter(function (h) { return members.some(function (m) { return m.userId === h.userId; }); }).map(function (h) { return h.symbol; })));
  var rows = members.filter(function (m) { return users[m.userId]; }).map(function (m) {
    var u = users[m.userId];
    var eq = status === 'ENDED' && m.finalEquity !== '' ? num_(m.finalEquity) : equityOf_(u, holds, quotes);
    var base = num_(m.baseEquity) || conf('INITIAL_CASH');
    return { userId: u.id, displayName: u.displayName || u.username, equity: eq, base: base, gain: eq - base,
      roi: Math.round((eq / base - 1) * 10000) / 100, me: me && u.id === me.id };
  });
  rows.sort(function (a, b) { return b.roi - a.roi; });
  rows.forEach(function (r, i) { r.rank = i + 1; });
  return { id: c.id, code: c.code, name: c.name, startDate: c.startDate, endDate: c.endDate, status: status,
    isOwner: !!(me && c.ownerId === me.id), joined: rows.some(function (r) { return r.me; }), rows: rows };
}

/** 比賽最後一天收盤後記下每個人的資產（onDaily 呼叫） */
function finalizeContests() {
  var today = tpeDate_();
  var ending = T('Contests').filter(function (c) { return c.endDate <= today; });
  if (!ending.length) return 0;
  var ids = {};
  ending.forEach(function (c) { ids[c.id] = 1; });
  var users = T('Users').all();
  var holds = T('Holdings').all();
  var quotes = getQuotes(uniq_(holds.map(function (h) { return h.symbol; })));
  var n = 0;
  withLock_(function () {
    var mem = T('ContestMembers');
    mem.filter(function (m) { return ids[m.contestId] && m.finalEquity === ''; }).forEach(function (m) {
      var u = users.filter(function (x) { return x.id === m.userId; })[0];
      if (!u) return;
      m.finalEquity = equityOf_(u, holds, quotes);
      mem.update(m);
      n++;
    });
  });
  return n;
}

/* ---------- 高手持股 ---------- */

function profile_(userId) {
  var u = T('Users').find(function (x) { return x.id === userId; });
  if (!u) fail_('找不到這位玩家');
  var holds = T('Holdings').filter(function (h) { return h.userId === userId; });
  var quotes = getQuotes(holds.map(function (h) { return h.symbol; }));
  var equity = equityOf_(u, holds, quotes);
  var initial = conf('INITIAL_CASH');
  var positions = holds.map(function (h) {
    var q = quotes[h.symbol] || {};
    var price = num_(q.price), kind = holdKind_(h), value = Math.round(price * num_(h.shares));
    var basis = kind === 'SHORT' ? num_(h.collateral) : num_(h.cost);
    var pnl = kind === 'SHORT' ? num_(h.cost) - value : kind === 'MARGIN' ? value - num_(h.loan) - num_(h.cost) : value - num_(h.cost);
    return { symbol: h.symbol, name: h.name || q.name, kind: kind, weight: equity ? Math.round(Math.abs(holdingNet_(h, price)) / equity * 1000) / 10 : 0,
      pnlPct: basis ? Math.round(pnl / basis * 10000) / 100 : 0, price: price, changePct: q.changePct || 0 };
  }).sort(function (a, b) { return b.weight - a.weight; });
  var trades = T('Orders').filter(function (o) { return o.userId === userId && o.status === 'FILLED'; })
    .sort(function (a, b) { return num_(b.filledAt) - num_(a.filledAt); }).slice(0, 15)
    .map(function (o) { return { symbol: o.symbol, name: o.name, label: orderLabel_(o.side, o.credit || ''), side: o.side, price: num_(o.fillPrice), shares: num_(o.shares), at: num_(o.filledAt) }; });
  return { userId: u.id, displayName: u.displayName || u.username, equity: equity, roi: Math.round((equity - initial) / initial * 10000) / 100,
    cashPct: equity ? Math.round(num_(u.cash) / equity * 1000) / 10 : 0, positions: positions, trades: trades, since: num_(u.createdAt) };
}
