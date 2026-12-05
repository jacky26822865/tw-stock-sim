// 用 Node 跑 gas/ 後端（搭配 web/js/gas-sim.js 的假 Apps Script 環境）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const GasSim = require('../web/js/gas-sim.js');

const GAS_FILES = ['Config.js', 'Util.js', 'Db.js', 'Market.js', 'Trade.js', 'Api.js', 'Social.js', 'After.js', 'Setup.js'];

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

test('自選股群組：新增群組、排序、移動、刪除，個人設定', () => {
  const { ok, call } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'gina', password: 'secret1' });
  let home = ok({ action: 'home', token });
  assert.strictEqual(home.groups.length, 1);
  assert.strictEqual(home.groups[0].name, '自選1');
  assert.deepStrictEqual(home.groups[0].symbols, home.watchlist);
  const first = home.groups[0].symbols.slice();
  // 反過來排、移兩檔到新群組
  const g0 = first.slice(2).reverse();
  let groups = ok({ action: 'watchSave', token, groups: [{ name: '權值股', symbols: g0 }, { name: 'ETF', symbols: [first[0], first[1], '00878', '00878'] }] });
  assert.strictEqual(groups.length, 2);
  assert.deepStrictEqual(groups[0].symbols, g0);
  assert.deepStrictEqual(groups[1].symbols, [first[0], first[1], '00878'].filter((s, i, a) => a.indexOf(s) === i));
  home = ok({ action: 'home', token });
  assert.strictEqual(home.groups[1].name, 'ETF');
  assert.ok(home.watchlist.includes(first[0]));
  // 刪除一檔、刪除群組
  groups = ok({ action: 'watchSave', token, groups: [{ name: '權值股', symbols: g0.slice(1) }] });
  assert.strictEqual(groups.length, 1);
  assert.ok(!ok({ action: 'home', token }).watchlist.includes(g0[0]));
  // 舊版 API 還能用
  assert.ok(ok({ action: 'watchAdd', token, symbol: '6488' }).includes('6488'));
  assert.ok(ok({ action: 'home', token }).groups[0].symbols.includes('6488'));
  // 限制
  assert.ok(!call({ action: 'watchSave', token, groups: [] }).ok);
  assert.ok(!call({ action: 'watchSave', token, groups: Array(11).fill({ name: 'x', symbols: [] }) }).ok);
  // 個人設定
  const p = ok({ action: 'prefs', token, prefs: { trade: { layout: 'ladder', confirm: false }, theme: 'light', hack: 1 } });
  assert.strictEqual(p.trade.layout, 'ladder');
  assert.strictEqual(p.hack, undefined);
  const me = ok({ action: 'me', token });
  assert.strictEqual(me.user.prefs.theme, 'light');
  assert.deepStrictEqual(me.user.prefs.groups, ['權值股']);
});

test('委託條件 IOC / FOK：沒有立刻成交就取消', () => {
  const { ok, call } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'ivan', password: 'secret1' });
  const q = ok({ action: 'quotes', symbols: '2882' })['2882'];
  const ioc = ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'LIMIT', price: q.limitDown, shares: 1000, tif: 'IOC' });
  assert.strictEqual(ioc.status, 'CANCELLED');
  assert.match(ioc.note, /IOC/);
  const me = ok({ action: 'me', token });
  assert.strictEqual(me.reservedCash, 0);
  const fok = ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 1000, tif: 'FOK' });
  assert.strictEqual(fok.status, 'FILLED');
  assert.ok(!call({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 1000, tif: 'XYZ' }).ok);
});

test('分鐘 K 線：1／3／5／15／30／60／135 分，從 09:00 對齊', () => {
  const { ok, call, ctx } = boot({ ALWAYS_OPEN: 'true' });
  const mins = (k) => +k.slice(8, 10) * 60 + +k.slice(10, 12) - 540;
  for (const p of [1, 3, 5, 15, 30, 60, 135]) {
    const d = ok({ action: 'kbars', symbol: '2330', period: p });
    assert.strictEqual(d.source, 'yahoo');
    assert.ok(d.bars.length > 2, p + ' 分沒有資料');
    for (const b of d.bars) {
      assert.strictEqual(b[0].length, 12);
      assert.strictEqual(mins(b[0]) % p, 0, p + ' 分沒有對齊：' + b[0]);
      assert.ok(mins(b[0]) >= 0 && mins(b[0]) < 270);
      assert.ok(b[2] >= Math.max(b[1], b[4]) - 1e-9 && b[3] <= Math.min(b[1], b[4]) + 1e-9, 'OHLC 不合理 ' + JSON.stringify(b));
    }
    const days = new Set(d.bars.map(b => b[0].slice(0, 8)));
    if (p === 135) for (const day of days) assert.ok(d.bars.filter(b => b[0].startsWith(day)).length <= 2);
  }
  assert.ok(!call({ action: 'kbars', symbol: '2330', period: 7 }).ok);
  // 合併：5 根 1 分 K → 1 根 5 分 K
  const agg = ctx.aggregateBars_([['202612030900', 10, 11, 9.5, 10.5, 3], ['202612030901', 10.5, 12, 10, 11, 2], ['202612030904', 11, 11.5, 8, 9, 5], ['202612030905', 9, 9, 9, 9, 1]], 5);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(agg)), [['202612030900', 10, 12, 8, 9, 10], ['202612030905', 9, 9, 9, 9, 1]]);
  // 收盤 13:30 那一根併入最後一根 135 分
  const agg2 = ctx.aggregateBars_([['202612031329', 1, 1, 1, 1, 1], ['202612031330', 2, 2, 2, 2, 1]], 135);
  assert.strictEqual(agg2.length, 1);
  assert.strictEqual(agg2[0][0], '202612031115');
});

test('盤後資料：三大法人、資券、集保、董監、營收、EPS、股利、基本資料、類股排行', () => {
  const { ok, call, ctx } = boot({ ALWAYS_OPEN: 'true' });
  ctx.refreshStockList();
  const ins = ok({ action: 'afterHours', symbol: '2330', kind: 'insti' });
  assert.strictEqual(ins.data.length, 5);
  for (const d of ins.data) { assert.match(d.date, /^\d{8}$/); assert.ok(Math.abs(d.total - (d.foreign + d.trust + d.dealer)) <= 2); }
  assert.ok(ins.data[0].date > ins.data[4].date);
  const otcIns = ok({ action: 'afterHours', symbol: '6488', kind: 'insti' });
  assert.strictEqual(otcIns.data.length, 5);
  assert.ok(otcIns.data.some(d => d.foreign !== 0));
  const mg = ok({ action: 'afterHours', symbol: '2330', kind: 'margin' }).data[0];
  assert.ok(mg.mBal > 0 && mg.mPrev > 0 && mg.sBal >= 0);
  const mgO = ok({ action: 'afterHours', symbol: '6488', kind: 'margin' }).data[0];
  assert.ok(mgO.mBal > 0 && mgO.mPrev > 0 && mgO.mBuy > 0 && mgO.mLimit > 0, '上櫃資券（英文欄位）');
  const h = ok({ action: 'afterHours', symbol: '2330', kind: 'holders' }).data;
  assert.strictEqual(h.length, 16);
  assert.strictEqual(h[15][0], 17);
  const dir = ok({ action: 'afterHours', symbol: '2330', kind: 'directors' }).data;
  assert.strictEqual(dir[0].title, '董事長');
  assert.ok(dir[0].shares > 0, '上市董監是 CSV');
  assert.strictEqual(ok({ action: 'afterHours', symbol: '6488', kind: 'directors' }).data[0].title, '董事長');
  assert.ok(dir.some(d => d.pledged > 0));
  const rev = ok({ action: 'afterHours', symbol: '2330', kind: 'revenue' }).data[0];
  assert.strictEqual(rev.ym, '115/11'); assert.ok(rev.rev > 0 && rev.cum > 0);
  const eps = ok({ action: 'afterHours', symbol: '6488', kind: 'eps' }).data[0];
  assert.ok(eps.eps > 0 && eps.revenue > 0 && eps.net > 0);
  assert.strictEqual(eps.year, '115'); assert.strictEqual(eps.q, '3');
  const dv = ok({ action: 'afterHours', symbol: '2330', kind: 'dividend' }).data;
  assert.strictEqual(dv.length, 3); assert.ok(dv[0].cash > 0 && dv[0].cash < 1000, '不能把總金額當成每股股利'); assert.strictEqual(dv[0].period, '');
  assert.ok(dv[0].date);
  assert.ok(ok({ action: 'afterHours', symbol: '6488', kind: 'dividend' }).data[0].cash > 0);
  const pf = ok({ action: 'afterHours', symbol: '2330', kind: 'profile' }).data[0];
  assert.strictEqual(pf['董事長'], '陳○○'); assert.ok(pf['上市日期']);
  const pfO = ok({ action: 'afterHours', symbol: '6488', kind: 'profile' }).data[0];
  assert.strictEqual(pfO['董事長'], '陳○○'); assert.ok((pfO['上櫃日期'] || pfO['上市日期']) && pfO['實收資本額'] && pfO['發行股數']);
  // ETF 沒有財報 → null
  assert.strictEqual(ok({ action: 'afterHours', symbol: '0050', kind: 'eps' }).data, null);
  assert.ok(!call({ action: 'afterHours', symbol: '2330', kind: 'hack' }).ok);
  // 第二次查別檔不會再抓（整包已拆進快取）
  let fetches = 0;
  const orig = ctx.UrlFetchApp.fetch;
  ctx.UrlFetchApp.fetch = (u, o) => { fetches++; return orig(u, o); };
  ok({ action: 'afterHours', symbol: '2317', kind: 'revenue' });
  ok({ action: 'afterHours', symbol: '2317', kind: 'insti' });
  ctx.UrlFetchApp.fetch = orig;
  assert.strictEqual(fetches, 0);
  // 類股 / 排行
  const mt = ok({ action: 'marketTable' });
  assert.ok(mt.rows.length > 30);
  const i = (c) => mt.cols.indexOf(c);
  const tsmc = mt.rows.find(r => r[0] === '2330');
  assert.ok(tsmc[i('volume')] > 0 && tsmc[i('valueM')] > 0);
  assert.strictEqual(tsmc[i('industry')], '半導體業');
  assert.ok(mt.rows.some(r => r[i('otc')] === 1));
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

/* ===================== 新功能 ===================== */

test('舊版試算表自動補上新欄位，舊資料照常讀寫', () => {
  const env = GasSim.createEnv();
  env._store.props.ALWAYS_OPEN = 'true';
  // 模擬舊版：Orders 只有 18 欄、Users 只有 11 欄
  env._store.sheets.Users = [['id', 'username', 'displayName', 'passHash', 'salt', 'token', 'tokenAt', 'cash', 'createdAt', 'lastLogin', 'resets']];
  env._store.order.push('Users');
  const ctx = vm.createContext(Object.assign({ console }, env));
  for (const f of GAS_FILES) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gas', f), 'utf8'), ctx, { filename: f });
  const r = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action: 'register', username: 'old', password: 'secret1' }) } }).getContent());
  assert.ok(r.ok, r.error);
  assert.strictEqual(env._store.sheets.Users[0].length, 13);
  assert.strictEqual(env._store.sheets.Users[0][11], 'email');
  assert.strictEqual(env._store.sheets.Users[0][12], 'prefs');
});

test('現股當沖：證交稅減半', () => {
  const { ok } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'daytr', password: 'secret1' });
  ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 2000 });
  const s = ok({ action: 'order', token, symbol: '2882', side: 'SELL', type: 'MARKET', shares: 1000 });
  assert.strictEqual(s.tax, Math.floor(s.amount * 0.0015));
  assert.match(s.note, /當沖/);
});

test('融資：自備 4 成、賣出還款加利息；融券：保證金 9 成、回補結算', () => {
  const { ok, call } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'credit', password: 'secret1' });
  const b = ok({ action: 'order', token, symbol: '2317', side: 'BUY', type: 'MARKET', shares: 2000, credit: 'MARGIN', memo: '看好 AI 伺服器' });
  assert.strictEqual(b.status, 'FILLED');
  assert.strictEqual(b.label, '融資買進');
  const loan = Math.floor(b.amount * 0.6 / 1000) * 1000;
  let me = ok({ action: 'me', token });
  assert.strictEqual(me.cash, 1000000 - (b.amount - loan + b.fee));
  const mp = me.positions.find(p => p.kind === 'MARGIN');
  assert.strictEqual(mp.loan, loan);
  assert.ok(mp.maintenance > 150);
  // 融資零股不行
  assert.strictEqual(call({ action: 'order', token, symbol: '2317', side: 'BUY', type: 'MARKET', shares: 500, credit: 'MARGIN' }).ok, false);
  // 現股賣不了融資部位
  assert.strictEqual(call({ action: 'order', token, symbol: '2317', side: 'SELL', type: 'MARKET', shares: 1000 }).ok, false);
  const cashBefore = me.cash;
  const s = ok({ action: 'order', token, symbol: '2317', side: 'SELL', type: 'MARKET', shares: 1000, credit: 'MARGIN' });
  assert.ok(s.interest >= 1);
  me = ok({ action: 'me', token });
  assert.strictEqual(me.cash, cashBefore + s.amount - s.fee - s.tax - loan / 2 - s.interest);

  // 融券
  const ss = ok({ action: 'order', token, symbol: '2882', side: 'SELL', type: 'MARKET', shares: 1000, credit: 'SHORT' });
  assert.strictEqual(ss.status, 'FILLED');
  assert.strictEqual(ss.label, '融券賣出');
  me = ok({ action: 'me', token });
  const sp = me.positions.find(p => p.kind === 'SHORT');
  assert.strictEqual(sp.collateral, Math.ceil(ss.amount * 0.9 / 100) * 100);
  const cashBeforeCover = me.cash;
  const cv = ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 1000, credit: 'SHORT' });
  assert.strictEqual(cv.label, '融券回補');
  me = ok({ action: 'me', token });
  assert.ok(!me.positions.find(p => p.kind === 'SHORT'));
  assert.strictEqual(me.cash, cashBeforeCover + sp.collateral + sp.cost - (cv.amount + cv.fee));
  assert.strictEqual(cv.pnl, sp.cost - (cv.amount + cv.fee));
});

test('維持率太低會強制平倉', () => {
  const { ok, ctx } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'liq', password: 'secret1' });
  ok({ action: 'order', token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 3000, credit: 'MARGIN' });
  const h = ctx.T('Holdings');
  const row = h.find(x => x.kind === 'MARGIN');
  row.loan = row.shares * 80; // 讓維持率變很低
  h.update(row);
  assert.ok(ok({ action: 'me', token }).hasWarning);
  assert.strictEqual(ctx.forceLiquidate(), 1);
  const me = ok({ action: 'me', token });
  assert.strictEqual(me.positions.length, 0);
  const o = ok({ action: 'orders', token, filter: 'filled' }).find(x => x.side === 'SELL');
  assert.match(o.note, /強制平倉/);
  assert.strictEqual(o.label, '融資賣出');
});

test('交易日記：賣出時帶出買進理由，可補寫', () => {
  const { ok } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'journal', password: 'secret1' });
  ok({ action: 'order', token, symbol: '0056', side: 'BUY', type: 'MARKET', shares: 100, memo: '存高股息' });
  const s = ok({ action: 'order', token, symbol: '0056', side: 'SELL', type: 'MARKET', shares: 50 });
  ok({ action: 'memo', token, id: s.id, memo: '先賣一半試試' });
  const j = ok({ action: 'journal', token });
  assert.strictEqual(j[0].memo, '先賣一半試試');
  assert.strictEqual(j[0].openMemos[0].memo, '存高股息');
});

test('新手任務、到價通知（含寄信）、設定', () => {
  const { ok, call, ctx, env } = boot({ ALWAYS_OPEN: 'true' });
  const { token } = ok({ action: 'register', username: 'mission', password: 'secret1' });
  let m = ok({ action: 'missions', token });
  assert.strictEqual(m.done, 1);
  ok({ action: 'order', token, symbol: '0050', side: 'BUY', type: 'MARKET', shares: 10, memo: '練習' });
  m = ok({ action: 'missions', token });
  const done = m.list.filter(x => x.done).map(x => x.id);
  assert.deepStrictEqual(done.sort(), ['firstBuy', 'memo', 'odd', 'register'].sort());

  assert.strictEqual(call({ action: 'settings', token, email: 'bad' }).ok, false);
  ok({ action: 'settings', token, email: 'me@example.com' });
  const q = ok({ action: 'quotes', symbols: '2330' })['2330'];
  assert.strictEqual(call({ action: 'alertAdd', token, symbol: '2330', cond: 'ABOVE', price: q.price - 5 }).ok, false);
  const r = ok({ action: 'alertAdd', token, symbol: '2330', cond: 'ABOVE', price: q.price + 5 });
  assert.strictEqual(r.alerts.length, 1);
  // 把條件改成一定會觸發
  const t = ctx.T('Alerts'); const a = t.all()[0]; a.price = q.price - 5; t.update(a);
  const home = ok({ action: 'home', token });
  assert.strictEqual(home.alerts.length, 1);
  assert.strictEqual(env._mails.length, 1);
  assert.strictEqual(env._mails[0].to, 'me@example.com');
  ok({ action: 'alertSeen', token });
  assert.strictEqual(ok({ action: 'home', token }).alerts.length, 0);
  assert.ok(ok({ action: 'missions', token }).list.find(x => x.id === 'alert').done);
});

test('比賽模式：建立、加入、排名、比賽中不能重置、結算', () => {
  const { ok, call, ctx } = boot({ ALWAYS_OPEN: 'true' });
  const a = ok({ action: 'register', username: 'cteacher', password: 'secret1', displayName: '老師' });
  const b = ok({ action: 'register', username: 'cstudent', password: 'secret1', displayName: '學生' });
  const c = ok({ action: 'contestCreate', token: a.token, name: '十二月班級賽', days: 20 });
  assert.strictEqual(c.rows.length, 1);
  assert.ok(c.isOwner);
  assert.strictEqual(call({ action: 'contestJoin', token: b.token, code: 'NOPE00' }).ok, false);
  const j = ok({ action: 'contestJoin', token: b.token, code: c.code.toLowerCase() });
  assert.strictEqual(j.rows.length, 2);
  assert.strictEqual(call({ action: 'contestJoin', token: b.token, code: c.code }).ok, false);
  ok({ action: 'order', token: b.token, symbol: '2882', side: 'BUY', type: 'MARKET', shares: 1000 });
  const board = ok({ action: 'contestBoard', token: a.token, id: c.id });
  assert.strictEqual(board.rows.length, 2);
  assert.ok(board.rows.every(r => typeof r.roi === 'number'));
  assert.match(call({ action: 'reset', token: b.token }).error, /比賽/);
  assert.strictEqual(ok({ action: 'contests', token: b.token }).length, 1);
  // 結算：把結束日改成今天
  const ct = ctx.T('Contests'); const row = ct.all()[0]; row.endDate = ctx.tpeDate_(); ct.update(row);
  assert.strictEqual(ctx.finalizeContests(), 2);
  ok({ action: 'contestLeave', token: b.token, id: c.id });
  assert.strictEqual(ok({ action: 'contests', token: b.token }).length, 0);
  assert.ok(ok({ action: 'missions', token: a.token }).list.find(x => x.id === 'contest').done);
});

test('高手持股、個股資料、當日走勢、錯誤通知信', () => {
  const { ok, ctx, env } = boot({ ALWAYS_OPEN: 'true' });
  ctx.refreshStockList();
  const { token } = ok({ action: 'register', username: 'pro', password: 'secret1', displayName: '高手' });
  ok({ action: 'order', token, symbol: '2303', side: 'BUY', type: 'MARKET', shares: 2000 });
  const lb = ok({ action: 'leaderboard' });
  const p = ok({ action: 'profile', userId: lb.rows[0].userId });
  assert.strictEqual(p.displayName, '高手');
  assert.strictEqual(p.positions[0].symbol, '2303');
  assert.ok(p.positions[0].weight > 0);
  assert.strictEqual(p.trades.length, 1);

  const info = ok({ action: 'stockInfo', symbol: '2330' });
  assert.strictEqual(info.industry, '半導體業');
  assert.ok(info.pe > 0 && info.pb > 0);
  assert.ok(info.high52 >= info.low52 && info.change1y !== null);
  assert.strictEqual(ok({ action: 'stockInfo', symbol: '0050' }).industry, 'ETF');

  env._clearCache();
  ok({ action: 'quotes', symbols: '2330' });
  const it = ok({ action: 'intraday', symbol: '2330' });
  assert.ok(it.points.length >= 1);
  assert.ok(it.prevClose > 0);

  // 健康檢查：連續失敗 5 次寄信
  const cache = env.CacheService.getScriptCache();
  cache.put('misfail', '6', 600);
  ctx.checkHealth_();
  assert.strictEqual(env._mails.length, 1);
  assert.match(env._mails[0].subject, /連續 6 次/);
  ctx.checkHealth_();
  assert.strictEqual(env._mails.length, 1, '一天只寄一封');
});
