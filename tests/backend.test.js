// 用 Node 跑 gas/ 後端（搭配 web/js/gas-sim.js 的假 Apps Script 環境）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const GasSim = require('../web/js/gas-sim.js');

const GAS_FILES = ['Config.js', 'Util.js', 'Db.js', 'Market.js', 'Trade.js', 'Api.js', 'Setup.js'];

function boot(props) {
  const env = GasSim.createEnv();
  Object.assign(env._store.props, props || {});
  const ctx = vm.createContext(Object.assign({ console }, env));
  for (const f of GAS_FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gas', f), 'utf8'), ctx, { filename: f });
  const call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
  const ok = (body) => { const r = call(body); assert.ok(r.ok, body.action + ' failed: ' + r.error); return r.data; };
  return { ctx, env, call, ok };
}

test('工具：跳動點、漲跌停、手續費、稅', () => {
  const { ctx } = boot();
  assert.strictEqual(ctx.tickSize_(9.99), 0.01);
  assert.strictEqual(ctx.tickSize_(45), 0.05);
  assert.strictEqual(ctx.tickSize_(1050), 5);
  assert.strictEqual(ctx.limitUp_(1000), 1100);
  assert.strictEqual(ctx.limitDown_(1000), 900);
  assert.strictEqual(ctx.limitUp_(36.5), 40.15);
  assert.strictEqual(ctx.limitDown_(36.5), 32.85);
  assert.ok(ctx.isOnTick_(40.15));
  assert.ok(!ctx.isOnTick_(40.13));
  assert.strictEqual(ctx.calcFee_(1050000, 1000), 1496);
  assert.strictEqual(ctx.calcFee_(1000, 10), 1);
  assert.strictEqual(ctx.calcFee_(10000, 1000), 20);
  assert.strictEqual(ctx.calcTax_(100000, '2330'), 300);
  assert.strictEqual(ctx.calcTax_(100000, '0050'), 100);
  assert.strictEqual(ctx.sha256_('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.strictEqual(ctx.nextWeekday_('20261204'), '20261207');
});

test('註冊、登入、帳戶', () => {
  const { ok, call } = boot({ ALWAYS_OPEN: 'true' });
  ok({ action: 'ping' });
  const reg = ok({ action: 'register', username: 'Amy_01', password: 'secret1', displayName: '小艾' });
  assert.ok(reg.token);
  assert.strictEqual(call({ action: 'register', username: 'amy_01', password: 'secret1' }).ok, false);
  assert.strictEqual(call({ action: 'login', username: 'amy_01', password: 'wrong!!' }).ok, false);
  const login = ok({ action: 'login', username: 'AMY_01', password: 'secret1' });
  assert.strictEqual(login.token, reg.token);
  const me = ok({ action: 'me', token: login.token });
  assert.strictEqual(me.cash, 1000000);
  assert.strictEqual(me.equity, 1000000);
  const bad = call({ action: 'me', token: 'nope' });
  assert.strictEqual(bad.code, 'AUTH');
});

test('自選股保留 0050 這種代號（不會變成 50）', () => {
  const { ok } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'bob', password: 'secret1' });
  const home = ok({ action: 'home', token });
  assert.ok(home.watchlist.includes('0050'));
  assert.ok(home.watchlist.includes('00878'));
  assert.ok(home.quotes['0050'].price > 0);
  assert.strictEqual(home.quotes['0050'].name, '元大台灣50');
  assert.strictEqual(home.market.indices.length, 2);
  const wl = ok({ action: 'watchAdd', token, symbol: '6488' });
  assert.ok(wl.includes('6488'));
  const wl2 = ok({ action: 'watchRemove', token, symbol: '0050' });
  assert.ok(!wl2.includes('0050'));
});

test('市價買進 → 部分賣出 → 損益與現金一致', () => {
  const { ok, call } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'carl', password: 'secret1' });
  const buy = ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 1000 });
  assert.strictEqual(buy.status, 'FILLED');
  const cost = buy.amount + buy.fee;
  let me = ok({ action: 'me', token });
  assert.strictEqual(me.cash, 1000000 - cost);
  assert.strictEqual(me.positions.length, 1);
  assert.strictEqual(me.positions[0].shares, 1000);

  // 零股
  const odd = ok({ action: 'order', token, symbol: '0050', side: 'BUY', type: 'MARKET', shares: 37 });
  assert.strictEqual(odd.status, 'FILLED');
  assert.ok(odd.fee >= 1);

  // 不合法數量
  assert.strictEqual(call({ action: 'order', token, symbol: '2330', side: 'BUY', type: 'MARKET', shares: 1500 }).ok, false);
  // 賣超過持有
  assert.strictEqual(call({ action: 'order', token, symbol: '2882', side: 'SELL', type: 'MARKET', shares: 2000 }).ok, false);
  // 錢不夠
  const tooMuch = call({ action: 'order', token, symbol: '3008', side: 'BUY', type: 'MARKET', shares: 10000 });
  assert.strictEqual(tooMuch.ok, false);
  assert.match(tooMuch.error, /餘額不足/);

  const sell = ok({ action: 'order', token, symbol: '0050', side: 'SELL', type: 'MARKET', shares: 17 });
  assert.strictEqual(sell.status, 'FILLED');
  assert.ok(sell.tax >= 0);
  me = ok({ action: 'me', token });
  const p0050 = me.positions.find(p => p.symbol === '0050');
  assert.strictEqual(p0050.shares, 20);
  const proceeds = sell.amount - sell.fee - sell.tax;
  assert.strictEqual(me.cash, 1000000 - cost - (odd.amount + odd.fee) + proceeds);
  // 成本按比例扣掉：剩下 20/37
  assert.strictEqual(p0050.cost, (odd.amount + odd.fee) - Math.round((odd.amount + odd.fee) * 17 / 37));
  assert.strictEqual(sell.pnl, proceeds - Math.round((odd.amount + odd.fee) * 17 / 37));

  // 全部賣掉後庫存消失
  ok({ action: 'order', token, symbol: '0050', side: 'SELL', type: 'MARKET', shares: 20 });
  me = ok({ action: 'me', token });
  assert.ok(!me.positions.find(p => p.symbol === '0050'));
  const orders = ok({ action: 'orders', token, filter: 'filled' });
  assert.strictEqual(orders.length, 4);
  // 今日損益：2882 (現價 - 成交價) × 1000；0050 當天買賣 = 賣出均價 - 買進價
  const q = ok({ action: 'quotes', symbols: '2882' })['2882'];
  const last = orders[0];
  const expected = (q.price - buy.fillPrice) * 1000 + (sell.fillPrice * 17 + last.fillPrice * 20) - odd.fillPrice * 37;
  assert.strictEqual(me.todayPnl, Math.round(expected));
});

test('限價單：價格不到就掛單、占用資金、可取消', () => {
  const { ok, call } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'dora', password: 'secret1' });
  const q = ok({ action: 'quotes', symbols: '2317' })['2317'];
  const low = q.limitDown;
  // 跌停價買進，幾乎不可能立刻成交
  const o = ok({ action: 'order', token, symbol: '2317', side: 'BUY', type: 'LIMIT', price: low, shares: 2000 });
  assert.strictEqual(o.status, 'PENDING');
  let me = ok({ action: 'me', token });
  assert.ok(me.reservedCash > 0);
  assert.strictEqual(me.availableCash, me.cash - me.reservedCash);
  // 不合跳動點
  const t = call({ action: 'order', token, symbol: '2317', side: 'BUY', type: 'LIMIT', price: q.price + 0.03, shares: 1000 });
  assert.strictEqual(t.ok, false);
  // 超過漲停
  const up = call({ action: 'order', token, symbol: '2317', side: 'BUY', type: 'LIMIT', price: q.limitUp + 5, shares: 1000 });
  assert.strictEqual(up.ok, false);
  // 漲停價買進會立刻用市價成交
  const hit = ok({ action: 'order', token, symbol: '2317', side: 'BUY', type: 'LIMIT', price: q.limitUp, shares: 1000 });
  assert.strictEqual(hit.status, 'FILLED');
  assert.ok(hit.fillPrice <= q.limitUp);
  const c = ok({ action: 'cancel', token, id: o.id });
  assert.strictEqual(c.status, 'CANCELLED');
  me = ok({ action: 'me', token });
  assert.strictEqual(me.reservedCash, 0);
  assert.strictEqual(call({ action: 'cancel', token, id: o.id }).ok, false);
});

test('撮合器：限價賣單價格到了會成交；收盤失效', () => {
  const { ok, ctx } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'eve', password: 'secret1' });
  ok({ action: 'order', token, symbol: '2303', side: 'BUY', type: 'MARKET', shares: 1000 });
  const q = ok({ action: 'quotes', symbols: '2303' })['2303'];
  const sell = ok({ action: 'order', token, symbol: '2303', side: 'SELL', type: 'LIMIT', price: q.limitUp, shares: 1000 });
  assert.strictEqual(sell.status, 'PENDING');
  // 賣單占用庫存，不能再賣
  const again = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action: 'order', token, symbol: '2303', side: 'SELL', type: 'MARKET', shares: 1000 }) } }).getContent());
  assert.strictEqual(again.ok, false);
  // 把限價改成很低，撮合器就會成交
  const orders = ctx.T('Orders');
  const row = orders.find(o => o.id === sell.id);
  row.limitPrice = q.limitDown;
  orders.update(row);
  assert.strictEqual(ctx.matchPendingOrders(), 1);
  const filled = ok({ action: 'orders', token, filter: 'filled' });
  assert.ok(filled.find(o => o.id === sell.id));

  const buy = ok({ action: 'order', token, symbol: '2303', side: 'BUY', type: 'LIMIT', price: q.limitDown, shares: 1000 });
  assert.strictEqual(buy.status, 'PENDING');
  assert.strictEqual(ctx.expireOrders(), 1);
  const all = ok({ action: 'orders', token });
  assert.strictEqual(all.find(o => o.id === buy.id).status, 'EXPIRED');
});

test('收盤時下的市價單會變成預約單', () => {
  const { ok } = boot({ ALWAYS_OPEN: 'false', SESSION_START: '0', SESSION_END: '0' });
  const { token } = ok({ action: 'register', username: 'fay', password: 'secret1' });
  const o = ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 1000 });
  assert.strictEqual(o.status, 'PENDING');
  assert.match(o.note, /預約單/);
  const me = ok({ action: 'me', token });
  assert.ok(me.reservedCash > 0);
});

test('搜尋、K 線、排行榜、資產走勢、重置', () => {
  const { ok } = boot({ ALWAYS_OPEN: 'true' });
  ok({ action: 'ping' });
  const { token } = ok({ action: 'register', username: 'gus', password: 'secret1', displayName: '阿格' });
  const b = ok({ action: 'register', username: 'hank', password: 'secret1' });
  ok({ action: 'order', token, symbol: '2454', side: 'BUY', type: 'MARKET', shares: 100 });
  const lb = ok({ action: 'leaderboard' });
  assert.strictEqual(lb.rows.length, 2);
  assert.ok(lb.rows[0].rank === 1);
  const h = ok({ action: 'history', symbol: '2330', months: 3 });
  assert.ok(h.bars.length > 40, 'bars=' + h.bars.length);
  assert.ok(h.bars.every((x, i) => i === 0 || x[0] > h.bars[i - 1][0]));
  const hOtc = ok({ action: 'history', symbol: '6488', months: 2 });
  assert.ok(hOtc.bars.length > 20);
  const eq = ok({ action: 'equity', token });
  assert.ok(eq.length >= 1);
  const r = ok({ action: 'reset', token });
  assert.strictEqual(r.cash, 1000000);
  assert.strictEqual(r.positions.length, 0);
  assert.ok(b.token);
});

test('股票清單與搜尋', () => {
  const { ok, ctx } = boot({ ALWAYS_OPEN: 'true' });
  const n = ctx.refreshStockList();
  assert.strictEqual(n, GasSim.universe.length);
  const r = ok({ action: 'search', q: '台積' });
  assert.strictEqual(r[0].symbol, '2330');
  const r2 = ok({ action: 'search', q: '00' });
  assert.ok(r2.every(x => x.symbol.startsWith('00')));
  const r3 = ok({ action: 'search', q: '6488' });
  assert.strictEqual(r3[0].market, 'otc');
});
