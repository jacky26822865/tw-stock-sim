/** 行情：抓 TWSE / TPEx 公開資料，寫進 Quotes 與 Stocks 分頁 */

var MIS_URL = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp';
var TWSE_ALL_URL = 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL';
var TPEX_ALL_URL = 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes';
var TWSE_DAY_URL = 'https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY';
var TPEX_DAY_URL = 'https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock';

var FETCH_OPTS = { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0 (tw-stock-sim)', 'Accept': 'application/json' } };

/* ---------- 股票清單（代號 → 市場） ---------- */

function stockMap_() {
  var cache = CacheService.getScriptCache();
  var packed = cache.get('stockmap');
  var map = {};
  if (packed) {
    packed.split('|').forEach(function (p) {
      var i = p.indexOf(',');
      if (i > 0) { var parts = p.split(','); map[parts[0]] = { market: parts[1], name: parts.slice(2).join(',') }; }
    });
    return map;
  }
  T('Stocks').all().forEach(function (s) { map[s.symbol] = { market: s.market, name: s.name, close: s.close }; });
  try {
    var str = Object.keys(map).map(function (k) { return k + ',' + map[k].market + ',' + map[k].name; }).join('|');
    if (str.length < 95000) cache.put('stockmap', str, 21600);
  } catch (e) { /* 快取太大就算了 */ }
  return map;
}

/** 每天收盤後更新上市 + 上櫃完整清單（也順便當作收盤價備援） */
function refreshStockList() {
  var rows = [];
  var today = tpeDate_();
  try {
    var r1 = UrlFetchApp.fetch(TWSE_ALL_URL, FETCH_OPTS);
    if (r1.getResponseCode() === 200) {
      JSON.parse(r1.getContentText()).forEach(function (x) {
        var code = x.Code || x['證券代號'];
        if (!code || !/^[0-9A-Z]{4,6}$/.test(code)) return;
        rows.push({ symbol: code, name: (x.Name || x['證券名稱'] || '').trim(), market: 'tse', close: num_(x.ClosingPrice || x['收盤價']), date: today });
      });
    }
  } catch (e) { console.warn('TWSE list failed', e); }
  try {
    var r2 = UrlFetchApp.fetch(TPEX_ALL_URL, FETCH_OPTS);
    if (r2.getResponseCode() === 200) {
      JSON.parse(r2.getContentText()).forEach(function (x) {
        var code = x.SecuritiesCompanyCode || x.Code;
        if (!code || !/^[0-9A-Z]{4,6}$/.test(code)) return;
        rows.push({ symbol: code, name: (x.CompanyName || x.Name || '').trim(), market: 'otc', close: num_(x.Close), date: today });
      });
    }
  } catch (e) { console.warn('TPEx list failed', e); }
  // 某個市場抓失敗時保留舊資料，不要把清單洗掉
  var got = {};
  rows.forEach(function (r) { got[r.market] = true; });
  var table = T('Stocks');
  table.all().forEach(function (old) { if (!got[old.market]) rows.push(old); });
  if (rows.length) {
    table.replaceAll(rows);
    CacheService.getScriptCache().remove('stockmap');
  }
  return rows.length;
}

function searchStocks(q) {
  q = String(q || '').trim().toUpperCase();
  if (!q) return [];
  var map = stockMap_();
  var out = [];
  Object.keys(map).forEach(function (code) {
    var name = map[code].name || '';
    var score = code === q ? 0 : code.indexOf(q) === 0 ? 1 : name.toUpperCase().indexOf(q) >= 0 ? 2 : -1;
    if (score >= 0) out.push({ symbol: code, name: name, market: map[code].market, score: score });
  });
  out.sort(function (a, b) { return a.score - b.score || a.symbol.length - b.symbol.length || (a.symbol < b.symbol ? -1 : 1); });
  return out.slice(0, 20);
}

/* ---------- 即時報價（mis.twse.com.tw） ---------- */

function parseLevels_(prices, vols) {
  var p = String(prices || '').split('_'), v = String(vols || '').split('_');
  var out = [];
  for (var i = 0; i < p.length && out.length < 5; i++) {
    var price = num_(p[i]);
    if (price > 0) out.push([price, num_(v[i])]);
  }
  return out;
}

function parseMis_(m) {
  var bids = parseLevels_(m.b, m.g), asks = parseLevels_(m.a, m.f);
  var prev = num_(m.y);
  var price = num_(m.z) || num_(m.pz);
  if (!price) {
    // 這一刻沒有成交：用買賣價中間值、再不行用昨收
    if (bids.length && asks.length) price = roundTo_((bids[0][0] + asks[0][0]) / 2, tickSize_(bids[0][0]));
    else price = (bids[0] && bids[0][0]) || (asks[0] && asks[0][0]) || num_(m.o) || prev;
  }
  return {
    symbol: m.c, market: m.ex, name: m.n || '', price: price, prevClose: prev,
    open: num_(m.o), high: num_(m.h), low: num_(m.l), volume: num_(m.v),
    bids: bids.map(function (x) { return x.join(':'); }).join(','),
    asks: asks.map(function (x) { return x.join(':'); }).join(','),
    date: String(m.d || ''), time: String(m.t || ''), updatedAt: Date.now()
  };
}

/** 一次抓多檔；channels 例如 ['tse_2330.tw','otc_6488.tw'] */
function misFetch_(channels) {
  var out = [];
  for (var i = 0; i < channels.length; i += 40) {
    var chunk = channels.slice(i, i + 40);
    var url = MIS_URL + '?json=1&delay=0&_=' + Date.now() + '&ex_ch=' + encodeURIComponent(chunk.join('|'));
    try {
      var res = UrlFetchApp.fetch(url, FETCH_OPTS);
      if (res.getResponseCode() !== 200) continue;
      var body = JSON.parse(res.getContentText());
      (body.msgArray || []).forEach(function (m) { if (m.c) out.push(m); });
    } catch (e) { console.warn('mis fetch failed', e); }
  }
  return out;
}

/**
 * 取得報價。先看 Quotes 分頁，太舊（盤中超過 QUOTE_TTL_SEC）就重抓。
 * 回傳 { '2330': quote, ... }
 */
function getQuotes(symbols, force) {
  symbols = uniq_(symbols.map(String).filter(function (s) { return /^[0-9A-Z]{4,6}$/.test(s); }));
  if (!symbols.length) return {};
  var table = T('Quotes');
  var bySym = {};
  table.all().forEach(function (q) { bySym[q.symbol] = q; });
  var status = marketStatus();
  var ttl = (status.open ? conf('QUOTE_TTL_SEC') : 600) * 1000;
  var now = Date.now();
  var stale = symbols.filter(function (s) {
    var q = bySym[s];
    return force || !q || now - num_(q.updatedAt) > ttl;
  });
  if (stale.length) {
    var map = stockMap_();
    var channels = [];
    stale.forEach(function (s) {
      var mk = (bySym[s] && bySym[s].market) || (map[s] && map[s].market);
      if (mk) channels.push(mk + '_' + s + '.tw');
      else { channels.push('tse_' + s + '.tw'); channels.push('otc_' + s + '.tw'); }
    });
    var fetched = misFetch_(channels).map(parseMis_);
    if (!fetched.length) {
      // mis 抓不到：退回 Stocks 分頁的收盤價，至少有價格可用
      stale.forEach(function (s) {
        if (!bySym[s] && map[s] && map[s].close) {
          fetched.push({ symbol: s, market: map[s].market, name: map[s].name, price: num_(map[s].close), prevClose: num_(map[s].close),
            open: 0, high: 0, low: 0, volume: 0, bids: '', asks: '', date: '', time: '', updatedAt: now });
        }
      });
    }
    if (fetched.length) {
      withLock_(function () {
        var t2 = T('Quotes');
        var rows = t2.all();
        var idx = {};
        rows.forEach(function (q, i) { idx[q.symbol] = i; });
        fetched.forEach(function (q) {
          if (idx[q.symbol] !== undefined) rows[idx[q.symbol]] = q;
          else { idx[q.symbol] = rows.length; rows.push(q); }
          bySym[q.symbol] = q;
        });
        t2.replaceAll(rows);
      });
    }
  }
  var out = {};
  symbols.forEach(function (s) { if (bySym[s]) out[s] = decorateQuote_(bySym[s]); });
  return out;
}

function decorateQuote_(q) {
  var price = num_(q.price), prev = num_(q.prevClose);
  var lv = function (str) {
    return String(str || '').split(',').filter(String).map(function (x) { var p = x.split(':'); return [num_(p[0]), num_(p[1])]; });
  };
  return {
    symbol: q.symbol, market: q.market, name: q.name, price: price, prevClose: prev,
    change: prev ? Math.round((price - prev) * 100) / 100 : 0,
    changePct: prev ? Math.round((price - prev) / prev * 10000) / 100 : 0,
    open: num_(q.open), high: num_(q.high), low: num_(q.low), volume: num_(q.volume),
    bids: lv(q.bids), asks: lv(q.asks), date: q.date, time: q.time, updatedAt: num_(q.updatedAt),
    limitUp: prev ? limitUp_(prev) : 0, limitDown: prev ? limitDown_(prev) : 0
  };
}

/* ---------- 大盤指數 & 開盤狀態 ---------- */

function getIndices() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('indices');
  if (hit) return JSON.parse(hit);
  var list = misFetch_(['tse_t00.tw', 'otc_o00.tw']).map(function (m) {
    var q = decorateQuote_(parseMis_(m));
    q.name = m.c === 't00' ? '加權指數' : '櫃買指數';
    q.amount = num_(m.v); // 指數的 v 是成交金額（百萬）
    return q;
  });
  if (list.length) cache.put('indices', JSON.stringify(list), conf('QUOTE_TTL_SEC'));
  return list;
}

/**
 * 判斷現在能不能成交：平日 + 09:00~13:30 + 今天有行情（用指數日期判斷國定假日）
 */
function marketStatus() {
  var now = new Date();
  var today = tpeDate_(now), hhmm = tpeHHMM_(now);
  var res = { today: today, hhmm: hhmm, open: false, reason: '', tradeDate: today };
  if (conf('ALWAYS_OPEN')) { res.open = true; res.reason = '練習模式：全天開放'; return res; }
  var inHours = isWeekday_(now) && hhmm >= conf('SESSION_START') && hhmm <= conf('SESSION_END');
  var holiday = isHoliday_(today);
  if (!inHours || holiday) {
    res.reason = holiday ? '今日休市' : (isWeekday_(now) && hhmm < conf('SESSION_START') ? '尚未開盤' : '已收盤');
    res.tradeDate = (isWeekday_(now) && hhmm < conf('SESSION_START') && !holiday) ? today : nextWeekday_(today);
    return res;
  }
  res.open = true;
  res.reason = '盤中';
  return res;
}

/** 今天是不是休市日（平日但指數沒有今天的資料）。只在 9:05 之後判斷才準 */
function isHoliday_(today) {
  var now = new Date();
  if (!isWeekday_(now)) return true;
  if (tpeHHMM_(now) < 905) return false;
  var cache = CacheService.getScriptCache();
  var key = 'holiday_' + today;
  var hit = cache.get(key);
  if (hit !== null && hit !== undefined) return hit === '1';
  var idx = misFetch_(['tse_t00.tw']);
  if (!idx.length) return false; // 抓不到就當作有開盤
  var holiday = String(idx[0].d) !== today;
  cache.put(key, holiday ? '1' : '0', 3600);
  return holiday;
}

/* ---------- 歷史 K 線 ---------- */

function rocToYmd_(s) {
  var p = String(s).trim().split('/');
  if (p.length !== 3) return '';
  return '' + (+p[0] + 1911) + pad2_(+p[1]) + pad2_(+p[2]);
}

function fetchMonth_(symbol, market, y, m) {
  var key = 'k_' + symbol + '_' + y + pad2_(m);
  var cache = CacheService.getScriptCache();
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var bars = [];
  try {
    if (market === 'otc') {
      var url = TPEX_DAY_URL + '?response=json&code=' + symbol + '&date=' + y + '/' + pad2_(m) + '/01';
      var body = JSON.parse(UrlFetchApp.fetch(url, FETCH_OPTS).getContentText());
      var data = (body.tables && body.tables[0] && body.tables[0].data) || body.aaData || [];
      data.forEach(function (r) {
        // 日期, 成交張數, 成交仟元, 開, 高, 低, 收, 漲跌, 筆數
        var d = rocToYmd_(r[0]);
        if (d && num_(r[6])) bars.push([d, num_(r[3]), num_(r[4]), num_(r[5]), num_(r[6]), num_(r[1])]);
      });
    } else {
      var url2 = TWSE_DAY_URL + '?response=json&stockNo=' + symbol + '&date=' + y + pad2_(m) + '01';
      var body2 = JSON.parse(UrlFetchApp.fetch(url2, FETCH_OPTS).getContentText());
      (body2.data || []).forEach(function (r) {
        // 日期, 成交股數, 成交金額, 開, 高, 低, 收, 漲跌, 筆數
        var d = rocToYmd_(r[0]);
        if (d && num_(r[6])) bars.push([d, num_(r[3]), num_(r[4]), num_(r[5]), num_(r[6]), Math.round(num_(r[1]) / 1000)]);
      });
    }
  } catch (e) { console.warn('history failed', symbol, y, m, e); }
  var isCurrent = tpeDate_().slice(0, 6) === '' + y + pad2_(m);
  if (bars.length) cache.put(key, JSON.stringify(bars), isCurrent ? 1800 : 21600);
  return bars;
}

/** 日 K：[[YYYYMMDD, 開, 高, 低, 收, 量(張)], ...] */
function getHistory(symbol, months) {
  months = Math.min(months || 6, 12);
  var q = getQuotes([symbol])[symbol];
  var market = (q && q.market) || (stockMap_()[symbol] || {}).market || 'tse';
  var p = tpeParts_();
  var bars = [];
  for (var i = months - 1; i >= 0; i--) {
    var y = p.y, m = p.m - i;
    while (m <= 0) { m += 12; y -= 1; }
    bars = bars.concat(fetchMonth_(symbol, market, y, m));
  }
  // 盤中把今天的即時價補成最後一根
  if (q && q.date && q.open && (!bars.length || bars[bars.length - 1][0] < q.date)) {
    bars.push([q.date, q.open, q.high || q.price, q.low || q.price, q.price, q.volume]);
  }
  return { symbol: symbol, bars: bars, quote: q || null };
}

function uniq_(arr) {
  var seen = {}, out = [];
  arr.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
  return out;
}
