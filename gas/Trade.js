/**
 * 交易：下單、撮合、取消、到期、融資融券、強制平倉
 *
 * 部位種類（Holdings.kind）
 *   CASH   現股：cost = 買進總成本（含手續費）
 *   MARGIN 融資：cost = 自備款（含手續費），loan = 融資金額，openedAt = 計息起點
 *   SHORT  融券：cost = 賣出淨收入（暫不入帳），collateral = 保證金
 *
 * 委託（Orders.credit）：'' 現股、'MARGIN' 融資、'SHORT' 融券
 *   BUY  + ''      現股買進（開倉）     SELL + ''      現股賣出（平倉）
 *   BUY  + MARGIN  融資買進（開倉）     SELL + MARGIN  融資賣出（平倉）
 *   SELL + SHORT   融券賣出（開倉）     BUY  + SHORT   融券回補（平倉）
 */

function kindOf_(o) { return o.credit === 'MARGIN' ? 'MARGIN' : o.credit === 'SHORT' ? 'SHORT' : 'CASH'; }
function holdKind_(h) { return h.kind || 'CASH'; }
function isOpening_(o) {
  var k = kindOf_(o);
  return k === 'SHORT' ? o.side === 'SELL' : o.side === 'BUY';
}
function orderLabel_(side, credit) {
  if (credit === 'MARGIN') return side === 'BUY' ? '融資買進' : '融資賣出';
  if (credit === 'SHORT') return side === 'SELL' ? '融券賣出' : '融券回補';
  return side === 'BUY' ? '現股買進' : '現股賣出';
}

/** 開倉需要先拿出多少現金（用來檢查與占用） */
function openCashNeed_(kind, price, shares) {
  var amount = Math.round(price * shares);
  var fee = calcFee_(amount, shares);
  if (kind === 'MARGIN') return amount - marginLoan_(amount) + fee;
  if (kind === 'SHORT') return shortDeposit_(amount);
  return amount + fee;
}
function marginLoan_(amount) { return Math.floor(amount * conf('MARGIN_RATIO') / 1000) * 1000; }
function shortDeposit_(amount) { return Math.ceil(amount * conf('SHORT_DEPOSIT') / 100) * 100; }

/** 計算使用者被委託單占用的現金與股數（股數依部位種類分開） */
function reserved_(userId, orders) {
  var cash = 0, shares = {};
  orders.forEach(function (o) {
    if (o.userId !== userId || o.status !== 'PENDING') return;
    var k = kindOf_(o);
    if (isOpening_(o)) cash += openCashNeed_(k, num_(o.limitPrice), num_(o.shares));
    else { var key = o.symbol + ':' + k; shares[key] = (shares[key] || 0) + num_(o.shares); }
  });
  return { cash: cash, shares: shares };
}

function validateOrder_(req, quote) {
  var side = String(req.side || '').toUpperCase();
  var type = String(req.type || 'MARKET').toUpperCase();
  var credit = String(req.credit || '').toUpperCase();
  var shares = Math.floor(num_(req.shares));
  if (side !== 'BUY' && side !== 'SELL') fail_('買賣別錯誤');
  if (type !== 'MARKET' && type !== 'LIMIT') fail_('委託類型錯誤');
  if (credit !== '' && credit !== 'MARGIN' && credit !== 'SHORT') fail_('交易類別錯誤');
  if (!(shares > 0)) fail_('請輸入數量');
  if (shares >= 1000 && shares % 1000 !== 0) fail_('整股請以 1 張（1000 股）為單位，零股請小於 1000 股');
  if (credit && shares % 1000 !== 0) fail_('融資融券只能整張交易');
  if (shares > 499000) fail_('單筆最多 499 張');
  var price = 0;
  if (type === 'LIMIT') {
    price = num_(req.price);
    if (!(price > 0)) fail_('請輸入限價');
    if (!isOnTick_(price)) fail_('價格不符合升降單位（' + tickSize_(price) + ' 元）');
    if (quote.prevClose) {
      if (price > quote.limitUp + 1e-9) fail_('超過漲停價 ' + quote.limitUp);
      if (price < quote.limitDown - 1e-9) fail_('低於跌停價 ' + quote.limitDown);
    }
  }
  var memo = String(req.memo || '').trim().slice(0, 200);
  return { side: side, type: type, credit: credit, shares: shares, price: price, memo: memo };
}

/** 依目前報價判斷能否成交，回傳成交價或 0 */
function matchPrice_(order, quote) {
  var px = num_(quote.price);
  if (!px) return 0;
  if (order.type === 'MARKET') return px;
  var limit = num_(order.limitPrice);
  if (order.side === 'BUY' && px <= limit + 1e-9) return px;
  if (order.side === 'SELL' && px >= limit - 1e-9) return px;
  return 0;
}

/** 今天已成交的現股買進 / 賣出股數（判斷當沖用） */
function todayCashFlow_(userId, symbol, orders, excludeId) {
  var today = tpeDate_();
  var bought = 0, sold = 0;
  orders.forEach(function (o) {
    if (o.userId !== userId || o.symbol !== symbol || o.status !== 'FILLED' || o.id === excludeId || kindOf_(o) !== 'CASH') return;
    if (tpeDate_(new Date(num_(o.filledAt))) !== today) return;
    if (o.side === 'BUY') bought += num_(o.shares); else sold += num_(o.shares);
  });
  return { bought: bought, sold: sold };
}

function interestDays_(openedAt, now) {
  return Math.max(1, Math.ceil((now - num_(openedAt || now)) / 86400000));
}

/**
 * 執行成交：更新現金、庫存、委託單。呼叫端必須持有 lock。
 * 回傳 true = 成交；false = 被拒（原因寫在 order.note）
 */
function settle_(order, fillPrice, users, holdings, orders) {
  var user = users.find(function (u) { return u.id === order.userId; });
  var kind = kindOf_(order);
  var shares = num_(order.shares);
  var amount = Math.round(fillPrice * shares);
  var fee = calcFee_(amount, shares);
  var hold = holdings.find(function (h) { return h.userId === order.userId && h.symbol === order.symbol && holdKind_(h) === kind; });
  var now = Date.now();
  var reject = function (msg) { order.status = 'REJECTED'; order.note = msg; return false; };
  var tax = 0, pnl = '', interest = 0;

  if (isOpening_(order)) {
    var need = openCashNeed_(kind, fillPrice, shares);
    if (num_(user.cash) < need) return reject('可用餘額不足');
    user.cash = num_(user.cash) - need;
    var add = { cost: 0, loan: 0, collateral: 0 };
    if (kind === 'CASH') add.cost = amount + fee;
    if (kind === 'MARGIN') { add.loan = marginLoan_(amount); add.cost = need; }
    if (kind === 'SHORT') {
      tax = calcTax_(amount, order.symbol);
      var borrowFee = Math.round(amount * conf('SHORT_FEE_RATE'));
      add.collateral = need;
      add.cost = amount - fee - tax - borrowFee; // 賣出淨收入，回補時才結算
      order.note = (order.note ? order.note + '；' : '') + '借券費 ' + borrowFee;
      fee += borrowFee;
    }
    if (hold) {
      // 融資計息起點：依金額加權平均
      if (kind === 'MARGIN' && num_(hold.loan) + add.loan > 0) {
        hold.openedAt = Math.round((num_(hold.openedAt || now) * num_(hold.loan) + now * add.loan) / (num_(hold.loan) + add.loan));
      }
      hold.shares = num_(hold.shares) + shares;
      hold.cost = num_(hold.cost) + add.cost;
      hold.loan = num_(hold.loan) + add.loan;
      hold.collateral = num_(hold.collateral) + add.collateral;
      hold.updatedAt = now;
      if (!hold.openedAt) hold.openedAt = now;
      holdings.update(hold);
    } else {
      holdings.insert({ userId: order.userId, symbol: order.symbol, name: order.name, shares: shares, cost: add.cost, updatedAt: now,
        kind: kind, loan: add.loan, collateral: add.collateral, openedAt: now });
    }
  } else {
    if (!hold || num_(hold.shares) < shares) return reject(kind === 'SHORT' ? '融券部位不足' : '庫存不足');
    var ratio = shares / num_(hold.shares);
    var costPart = Math.round(num_(hold.cost) * ratio);
    var cashIn;
    if (kind === 'SHORT') {
      // 回補：拿回保證金 + 當初賣出淨收入，付出買回成本
      var depPart = Math.round(num_(hold.collateral) * ratio);
      cashIn = depPart + costPart - (amount + fee);
      pnl = costPart - (amount + fee);
      hold.collateral = num_(hold.collateral) - depPart;
    } else {
      if (kind === 'CASH') {
        var flow = todayCashFlow_(order.userId, order.symbol, orders ? orders.all() : [], order.id);
        var dt = Math.min(shares, Math.max(0, flow.bought - flow.sold));
        if (dt > 0 && !isEtf_(order.symbol)) {
          tax = Math.floor(amount * dt / shares * conf('DAYTRADE_TAX') + amount * (shares - dt) / shares * conf('TAX_RATE'));
          order.note = (order.note ? order.note + '；' : '') + '當沖證交稅減半';
        } else {
          tax = calcTax_(amount, order.symbol);
        }
        cashIn = amount - fee - tax;
        pnl = cashIn - costPart;
      } else {
        tax = calcTax_(amount, order.symbol);
        var loanPart = Math.round(num_(hold.loan) * ratio);
        interest = Math.round(loanPart * conf('MARGIN_RATE') * interestDays_(hold.openedAt, now) / 365);
        cashIn = amount - fee - tax - loanPart - interest;
        pnl = cashIn - costPart;
        hold.loan = num_(hold.loan) - loanPart;
      }
    }
    user.cash = num_(user.cash) + cashIn;
    hold.shares = num_(hold.shares) - shares;
    hold.cost = num_(hold.cost) - costPart;
    hold.updatedAt = now;
    if (hold.shares <= 0) holdings.removeAll([hold]);
    else holdings.update(hold);
  }
  order.status = 'FILLED';
  order.fillPrice = fillPrice;
  order.amount = amount;
  order.fee = fee;
  order.tax = tax;
  order.pnl = pnl;
  order.interest = interest || '';
  order.filledAt = now;
  users.update(user);
  return true;
}

function placeOrder(user, req) {
  var symbol = String(req.symbol || '').trim().toUpperCase();
  var quote = getQuotes([symbol], true)[symbol];
  if (!quote) fail_('查無此股票：' + symbol);
  var v = validateOrder_(req, quote);
  var status = marketStatus();
  // 委託條件：ROD 當日有效（預設）；IOC / FOK 沒有立刻成交就取消（模擬時一次全部成交，所以兩者效果一樣）
  var tif = String(req.tif || 'ROD').toUpperCase();
  if (['ROD', 'IOC', 'FOK'].indexOf(tif) < 0) fail_('委託條件只能是 ROD、IOC 或 FOK');
  if (tif !== 'ROD' && !status.open) fail_(tif + ' 只能在交易時間使用（收盤後請用 ROD 預約）');

  return withLock_(function () {
    var users = T('Users'), orders = T('Orders'), holdings = T('Holdings');
    var me = users.find(function (u) { return u.id === user.id; });
    var res = reserved_(me.id, orders.all());
    var order = {
      id: 'O' + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1296).toString(36).toUpperCase(),
      userId: me.id, symbol: symbol, name: quote.name, side: v.side, type: v.type,
      limitPrice: v.type === 'LIMIT' ? v.price : '', shares: v.shares, status: 'PENDING',
      tradeDate: status.tradeDate, fillPrice: '', amount: '', fee: '', tax: '', pnl: '',
      createdAt: Date.now(), filledAt: '', note: status.open ? '' : '預約單（' + status.reason + '）',
      memo: v.memo, credit: v.credit, interest: ''
    };
    var kind = kindOf_(order);

    if (isOpening_(order)) {
      // 市價單用「現價」（收盤時用漲停價）預估要占用的資金；這個價格存在 limitPrice 欄
      var ref = v.type === 'LIMIT' ? v.price : (kind === 'SHORT' || status.open ? quote.price : (quote.limitUp || quote.price));
      order.limitPrice = ref;
      var need = openCashNeed_(kind, ref, v.shares);
      if (num_(me.cash) - res.cash < need) fail_('可用餘額不足（需要約 ' + need.toLocaleString() + ' 元）');
    } else {
      var hold = holdings.find(function (h) { return h.userId === me.id && h.symbol === symbol && holdKind_(h) === kind; });
      var avail = (hold ? num_(hold.shares) : 0) - (res.shares[symbol + ':' + kind] || 0);
      if (avail < v.shares) {
        var what = kind === 'SHORT' ? '可回補' : kind === 'MARGIN' ? '融資可賣' : '可賣';
        fail_(what + '股數不足（' + what + ' ' + Math.max(avail, 0) + ' 股）');
      }
    }

    if (status.open) {
      var px = matchPrice_(order, quote);
      if (px) settle_(order, px, users, holdings, orders);
    }
    if (tif !== 'ROD') {
      order.note = (order.note ? order.note + '；' : '') + tif;
      if (order.status === 'PENDING') { order.status = 'CANCELLED'; order.note += ' 沒有立即成交，已自動取消'; }
    }
    if (order.status === 'PENDING' && order.type === 'MARKET' && isOpening_(order)) {
      order.note = (order.note ? order.note + '；' : '') + '預留 ' + order.limitPrice + ' 元/股';
    }
    orders.insert(order);
    return publicOrder_(order);
  });
}

function cancelOrder(user, id) {
  return withLock_(function () {
    var orders = T('Orders');
    var o = orders.find(function (x) { return x.id === id && x.userId === user.id; });
    if (!o) fail_('找不到委託單');
    if (o.status !== 'PENDING') fail_('這張委託已經' + statusText_(o.status));
    o.status = 'CANCELLED';
    o.filledAt = Date.now();
    orders.update(o);
    return publicOrder_(o);
  });
}

/** 盤中撮合所有委託中的單（觸發器呼叫） */
function matchPendingOrders() {
  var status = marketStatus();
  if (!status.open) return 0;
  var pending = T('Orders').filter(function (o) { return o.status === 'PENDING' && o.tradeDate <= status.today; });
  if (!pending.length) return 0;
  var quotes = getQuotes(pending.map(function (o) { return o.symbol; }), true);
  var filled = 0;
  withLock_(function () {
    var users = T('Users'), orders = T('Orders'), holdings = T('Holdings');
    orders.filter(function (o) { return o.status === 'PENDING' && o.tradeDate <= status.today; }).forEach(function (o) {
      var q = quotes[o.symbol];
      if (!q || (q.date && q.date !== status.today && !conf('ALWAYS_OPEN'))) return; // 今天還沒有成交資料
      var px = matchPrice_(o, q);
      if (!px) return;
      settle_(o, px, users, holdings, orders);
      orders.update(o);
      if (o.status === 'FILLED') filled++;
    });
  });
  return filled;
}

/** 維持率：融資 = 市值 / 融資金額；融券 = (保證金 + 賣出收入) / 目前市值 */
function maintenance_(h, price) {
  var value = price * num_(h.shares);
  if (!value) return null;
  if (holdKind_(h) === 'MARGIN') return num_(h.loan) ? value / num_(h.loan) : null;
  if (holdKind_(h) === 'SHORT') return (num_(h.collateral) + num_(h.cost)) / value;
  return null;
}

/** 維持率太低就用現價強制平倉（斷頭），觸發器每分鐘檢查 */
function forceLiquidate() {
  var status = marketStatus();
  if (!status.open) return 0;
  var credit = T('Holdings').filter(function (h) { return holdKind_(h) !== 'CASH'; });
  if (!credit.length) return 0;
  var quotes = getQuotes(credit.map(function (h) { return h.symbol; }));
  var n = 0;
  withLock_(function () {
    var users = T('Users'), orders = T('Orders'), holdings = T('Holdings');
    holdings.filter(function (h) { return holdKind_(h) !== 'CASH'; }).forEach(function (h) {
      var q = quotes[h.symbol];
      if (!q || !q.price) return;
      var m = maintenance_(h, q.price);
      if (m === null || m >= conf('MAINT_FORCE')) return;
      var kind = holdKind_(h);
      var o = {
        id: 'F' + Date.now().toString(36).toUpperCase() + n, userId: h.userId, symbol: h.symbol, name: h.name || q.name,
        side: kind === 'SHORT' ? 'BUY' : 'SELL', type: 'MARKET', limitPrice: '', shares: num_(h.shares), status: 'PENDING',
        tradeDate: status.today, createdAt: Date.now(), note: '維持率 ' + Math.round(m * 100) + '% 低於 ' + Math.round(conf('MAINT_FORCE') * 100) + '%，強制平倉',
        memo: '', credit: kind, interest: ''
      };
      settle_(o, q.price, users, holdings, orders);
      orders.insert(o);
      n++;
    });
  });
  return n;
}

/** 收盤後：今天（含以前）沒成交的委託全部失效 */
function expireOrders() {
  var today = tpeDate_();
  return withLock_(function () {
    var orders = T('Orders');
    var n = 0;
    orders.filter(function (o) { return o.status === 'PENDING' && o.tradeDate <= today; }).forEach(function (o) {
      o.status = 'EXPIRED';
      o.note = (o.note ? o.note + '；' : '') + '收盤未成交';
      orders.update(o);
      n++;
    });
    return n;
  });
}

function statusText_(s) {
  return { PENDING: '委託中', FILLED: '成交', CANCELLED: '取消', EXPIRED: '失效', REJECTED: '被拒絕' }[s] || s;
}

function publicOrder_(o) {
  return {
    id: o.id, symbol: o.symbol, name: o.name, side: o.side, type: o.type, credit: o.credit || '', label: orderLabel_(o.side, o.credit || ''),
    limitPrice: num_(o.limitPrice), shares: num_(o.shares), status: o.status, statusText: statusText_(o.status),
    tradeDate: o.tradeDate, fillPrice: num_(o.fillPrice), amount: num_(o.amount), fee: num_(o.fee), tax: num_(o.tax),
    interest: num_(o.interest), pnl: o.pnl === '' || o.pnl === undefined ? null : num_(o.pnl),
    createdAt: num_(o.createdAt), filledAt: num_(o.filledAt), note: o.note || '', memo: o.memo || ''
  };
}

/** 交易日記：成交紀錄 + 當時寫的理由；賣出時附上之前買進的理由 */
function journal_(u) {
  var mine = T('Orders').filter(function (o) { return o.userId === u.id && o.status === 'FILLED'; })
    .sort(function (a, b) { return num_(a.filledAt) - num_(b.filledAt); });
  var lastOpen = {};
  var out = mine.map(function (o) {
    var p = publicOrder_(o);
    var key = o.symbol + ':' + kindOf_(o);
    if (isOpening_(o)) {
      (lastOpen[key] = lastOpen[key] || []).push({ memo: o.memo || '', price: num_(o.fillPrice), at: num_(o.filledAt) });
    } else {
      p.openMemos = (lastOpen[key] || []).filter(function (x) { return x.memo; }).slice(-3);
      p.holdDays = lastOpen[key] && lastOpen[key].length ? Math.max(0, Math.round((num_(o.filledAt) - lastOpen[key][0].at) / 86400000)) : null;
    }
    return p;
  });
  return out.reverse().slice(0, 200);
}

function setMemo_(u, id, memo) {
  return withLock_(function () {
    var orders = T('Orders');
    var o = orders.find(function (x) { return x.id === id && x.userId === u.id; });
    if (!o) fail_('找不到這筆交易');
    o.memo = String(memo || '').trim().slice(0, 200);
    orders.update(o);
    return publicOrder_(o);
  });
}
