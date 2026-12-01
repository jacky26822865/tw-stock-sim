/** 交易：下單、撮合、取消、到期 */

/** 計算使用者被委託單占用的現金與股數 */
function reserved_(userId, orders) {
  var cash = 0, shares = {};
  orders.forEach(function (o) {
    if (o.userId !== userId || o.status !== 'PENDING') return;
    if (o.side === 'BUY') cash += estimateBuyCost_(o);
    else shares[o.symbol] = (shares[o.symbol] || 0) + num_(o.shares);
  });
  return { cash: cash, shares: shares };
}

function estimateBuyCost_(o) {
  // 市價買單的 limitPrice 欄位存「預留價格」（用來占用資金）
  var px = num_(o.limitPrice);
  var amount = Math.round(px * num_(o.shares));
  return amount + calcFee_(amount, num_(o.shares));
}

function validateOrder_(req, quote) {
  var side = String(req.side || '').toUpperCase();
  var type = String(req.type || 'MARKET').toUpperCase();
  var shares = Math.floor(num_(req.shares));
  if (side !== 'BUY' && side !== 'SELL') fail_('買賣別錯誤');
  if (type !== 'MARKET' && type !== 'LIMIT') fail_('委託類型錯誤');
  if (!(shares > 0)) fail_('請輸入數量');
  if (shares >= 1000 && shares % 1000 !== 0) fail_('整股請以 1 張（1000 股）為單位，零股請小於 1000 股');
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
  return { side: side, type: type, shares: shares, price: price };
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

/**
 * 執行成交：更新現金、庫存、委託單。呼叫端必須持有 lock。
 * 回傳 true = 成交；false = 被拒（原因寫在 order.note）
 */
function settle_(order, fillPrice, users, holdings) {
  var user = users.find(function (u) { return u.id === order.userId; });
  var shares = num_(order.shares);
  var amount = Math.round(fillPrice * shares);
  var fee = calcFee_(amount, shares);
  var hold = holdings.find(function (h) { return h.userId === order.userId && h.symbol === order.symbol; });
  var now = Date.now();

  if (order.side === 'BUY') {
    var total = amount + fee;
    if (num_(user.cash) < total) {
      order.status = 'REJECTED'; order.note = '可用餘額不足'; return false;
    }
    user.cash = num_(user.cash) - total;
    if (hold) {
      hold.shares = num_(hold.shares) + shares;
      hold.cost = num_(hold.cost) + total;
      hold.updatedAt = now;
      holdings.update(hold);
    } else {
      holdings.insert({ userId: order.userId, symbol: order.symbol, name: order.name, shares: shares, cost: total, updatedAt: now });
    }
    order.tax = 0; order.pnl = '';
  } else {
    if (!hold || num_(hold.shares) < shares) {
      order.status = 'REJECTED'; order.note = '庫存不足'; return false;
    }
    var tax = calcTax_(amount, order.symbol);
    var proceeds = amount - fee - tax;
    var costPart = Math.round(num_(hold.cost) * shares / num_(hold.shares));
    user.cash = num_(user.cash) + proceeds;
    hold.shares = num_(hold.shares) - shares;
    hold.cost = num_(hold.cost) - costPart;
    hold.updatedAt = now;
    if (hold.shares <= 0) holdings.removeAll([hold]);
    else holdings.update(hold);
    order.tax = tax;
    order.pnl = proceeds - costPart;
  }
  order.status = 'FILLED';
  order.fillPrice = fillPrice;
  order.amount = amount;
  order.fee = fee;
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

  return withLock_(function () {
    var users = T('Users'), orders = T('Orders'), holdings = T('Holdings');
    var me = users.find(function (u) { return u.id === user.id; });
    var res = reserved_(me.id, orders.all());
    var order = {
      id: 'O' + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1296).toString(36).toUpperCase(),
      userId: me.id, symbol: symbol, name: quote.name, side: v.side, type: v.type,
      limitPrice: v.type === 'LIMIT' ? v.price : '', shares: v.shares, status: 'PENDING',
      tradeDate: status.tradeDate, fillPrice: '', amount: '', fee: '', tax: '', pnl: '',
      createdAt: Date.now(), filledAt: '', note: status.open ? '' : '預約單（' + status.reason + '）'
    };

    // 檢查可用資金 / 庫存（扣掉其他委託中的占用）
    if (v.side === 'BUY') {
      var ref = v.type === 'LIMIT' ? v.price : (status.open ? quote.price : (quote.limitUp || quote.price));
      order.limitPrice = ref;
      var need = estimateBuyCost_({ limitPrice: ref, shares: v.shares });
      if (num_(me.cash) - res.cash < need) fail_('可用餘額不足（需要約 ' + need.toLocaleString() + ' 元）');
    } else {
      var hold = holdings.find(function (h) { return h.userId === me.id && h.symbol === symbol; });
      var avail = (hold ? num_(hold.shares) : 0) - (res.shares[symbol] || 0);
      if (avail < v.shares) fail_('可賣股數不足（可賣 ' + Math.max(avail, 0) + ' 股）');
    }

    if (status.open) {
      var px = matchPrice_(order, quote);
      if (px) settle_(order, px, users, holdings);
    }
    if (order.status === 'PENDING' && order.type === 'MARKET' && v.side === 'BUY') {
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
      settle_(o, px, users, holdings);
      orders.update(o);
      if (o.status === 'FILLED') filled++;
    });
  });
  return filled;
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
    id: o.id, symbol: o.symbol, name: o.name, side: o.side, type: o.type,
    limitPrice: num_(o.limitPrice), shares: num_(o.shares), status: o.status, statusText: statusText_(o.status),
    tradeDate: o.tradeDate, fillPrice: num_(o.fillPrice), amount: num_(o.amount), fee: num_(o.fee), tax: num_(o.tax),
    pnl: o.pnl === '' || o.pnl === undefined ? null : num_(o.pnl),
    createdAt: num_(o.createdAt), filledAt: num_(o.filledAt), note: o.note || ''
  };
}
