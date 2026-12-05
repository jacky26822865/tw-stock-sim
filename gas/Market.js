/** 行情：抓 TWSE / TPEx 公開資料，寫進 Quotes 與 Stocks 分頁 */

var MIS_URL = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp';
var TWSE_ALL_URL = 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL';
var TPEX_ALL_URL = 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes';
var TWSE_DAY_URL = 'https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY';
var TPEX_DAY_URL = 'https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock';
var TWSE_PE_URL = 'https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL';
var TPEX_PE_URL = 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis';
var TWSE_CO_URL = 'https://openapi.twse.com.tw/v1/opendata/t187ap03_L';
var TPEX_CO_URL = 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O';

var INDUSTRY = { '01': '水泥工業', '02': '食品工業', '03': '塑膠工業', '04': '紡織纖維', '05': '電機機械', '06': '電器電纜',
  '08': '玻璃陶瓷', '09': '造紙工業', '10': '鋼鐵工業', '11': '橡膠工業', '12': '汽車工業', '14': '建材營造', '15': '航運業',
  '16': '觀光餐旅', '17': '金融保險', '18': '貿易百貨', '19': '綜合', '20': '其他', '21': '化學工業', '22': '生技醫療',
  '23': '油電燃氣', '24': '半導體業', '25': '電腦及週邊設備業', '26': '光電業', '27': '通信網路業', '28': '電子零組件業',
  '29': '電子通路業', '30': '資訊服務業', '31': '其他電子業', '32': '文化創意業', '33': '農業科技業', '34': '電子商務',
  '35': '綠能環保', '36': '數位雲端', '37': '運動休閒', '38': '居家生活' };

function fetchJson_(url) {
  try {
    var r = UrlFetchApp.fetch(url, FETCH_OPTS);
    if (r.getResponseCode() !== 200) return null;
    return JSON.parse(r.getContentText());
  } catch (e) { console.warn('fetch failed', url, e); return null; }
}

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
        rows.push({ symbol: code, name: (x.Name || x['證券名稱'] || '').trim(), market: 'tse', close: num_(x.ClosingPrice || x['收盤價']), date: today,
          change: num_(x.Change), volume: Math.round(num_(x.TradeVolume) / 1000), value: num_(x.TradeValue) });
      });
    }
  } catch (e) { console.warn('TWSE list failed', e); }
  try {
    var r2 = UrlFetchApp.fetch(TPEX_ALL_URL, FETCH_OPTS);
    if (r2.getResponseCode() === 200) {
      JSON.parse(r2.getContentText()).forEach(function (x) {
        var code = x.SecuritiesCompanyCode || x.Code;
        if (!code || !/^[0-9A-Z]{4,6}$/.test(code)) return;
        rows.push({ symbol: code, name: (x.CompanyName || x.Name || '').trim(), market: 'otc', close: num_(x.Close), date: today,
          change: num_(x.Change), volume: Math.round(num_(x.TradingShares) / 1000), value: num_(x.TransactionAmount) });
      });
    }
  } catch (e) { console.warn('TPEx list failed', e); }
  // 本益比、殖利率、股價淨值比、產業別
  var extra = {};
  var ex = function (code) { return extra[code] || (extra[code] = {}); };
  (fetchJson_(TWSE_PE_URL) || []).forEach(function (x) {
    if (!x.Code) return;
    var e = ex(x.Code); e.pe = num_(x.PEratio); e.yield = num_(x.DividendYield); e.pb = num_(x.PBratio);
  });
  (fetchJson_(TPEX_PE_URL) || []).forEach(function (x) {
    var c = x.SecuritiesCompanyCode;
    if (!c) return;
    var e = ex(c); e.pe = num_(x.PriceEarningRatio); e.yield = num_(x.YieldRatio); e.pb = num_(x.PriceBookRatio);
  });
  [TWSE_CO_URL, TPEX_CO_URL].forEach(function (url) {
    (fetchJson_(url) || []).forEach(function (x) {
      var c = x['公司代號'] || x.SecuritiesCompanyCode, ind = x['產業別'] || x.SecuritiesIndustryCode;
      if (c && ind) ex(String(c).trim()).industry = INDUSTRY[pad2_(+ind)] || String(ind);
    });
  });
  rows.forEach(function (r) {
    var e = extra[r.symbol] || {};
    r.industry = isEtf_(r.symbol) ? 'ETF' : (e.industry || '');
    r.pe = e.pe || ''; r.yield = e.yield || ''; r.pb = e.pb || '';
  });
  // 某個市場抓失敗時保留舊資料，不要把清單洗掉
  var got = {};
  rows.forEach(function (r) { got[r.market] = true; });
  var table = T('Stocks');
  table.all().forEach(function (old) { if (!got[old.market]) rows.push(old); });
  if (rows.length) {
    table.replaceAll(rows);
    CacheService.getScriptCache().remove('stockmap');
    CacheService.getScriptCache().remove('mtable');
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
      if (res.getResponseCode() !== 200) { noteFetch_(false, 'HTTP ' + res.getResponseCode()); continue; }
      var body = JSON.parse(res.getContentText());
      (body.msgArray || []).forEach(function (m) { if (m.c) out.push(m); });
      noteFetch_(true);
    } catch (e) { console.warn('mis fetch failed', e); noteFetch_(false, String(e && e.message || e)); }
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
    if (fetched.length && (status.open || conf('ALWAYS_OPEN'))) recordIntraday_(fetched);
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

/* ---------- 連線健康狀態（給錯誤通知用） ---------- */

function noteFetch_(ok, err) {
  var cache = CacheService.getScriptCache();
  if (ok) { cache.put('misfail', '0', 21600); return; }
  var n = num_(cache.get('misfail')) + 1;
  cache.put('misfail', String(n), 21600);
  cache.put('misfail_err', String(err || '').slice(0, 300), 21600);
}

/* ---------- 當日走勢（每分鐘一個點，存在快取） ---------- */

function recordIntraday_(quotes) {
  var cache = CacheService.getScriptCache();
  var keys = quotes.map(function (q) { return 'it_' + q.symbol + '_' + q.date; });
  var old = cache.getAll ? cache.getAll(keys) : {};
  var put = {};
  quotes.forEach(function (q, i) {
    if (!q.date || !q.time || !q.price) return;
    var k = keys[i];
    var pts = [];
    var raw = old[k] !== undefined ? old[k] : (cache.getAll ? null : cache.get(k));
    if (raw) { try { pts = JSON.parse(raw); } catch (e) { pts = []; } }
    var hhmm = +String(q.time).slice(0, 2) * 100 + +String(q.time).slice(3, 5);
    var pt = [hhmm, q.price, q.volume];
    if (pts.length && pts[pts.length - 1][0] === hhmm) pts[pts.length - 1] = pt;
    else if (!pts.length || pts[pts.length - 1][0] < hhmm) pts.push(pt);
    put[k] = JSON.stringify(pts.slice(-400));
  });
  if (cache.putAll) cache.putAll(put, 21600);
  else Object.keys(put).forEach(function (k) { cache.put(k, put[k], 21600); });
}

/** 當日走勢：{ prevClose, points: [[HHMM, 價, 累計量(張)], ...] } */
function getIntraday(symbol) {
  var q = getQuotes([symbol])[symbol];
  if (!q) fail_('查無此股票：' + symbol);
  var cache = CacheService.getScriptCache();
  var raw = cache.get('it_' + symbol + '_' + q.date);
  if (!raw && (marketStatus().open)) {
    // 還沒有人追蹤這檔：現在抓一次，從這一刻開始記錄
    q = getQuotes([symbol], true)[symbol] || q;
    raw = cache.get('it_' + symbol + '_' + q.date);
  }
  var pts = raw ? JSON.parse(raw) : [];
  return { symbol: symbol, prevClose: q.prevClose, limitUp: q.limitUp, limitDown: q.limitDown, date: q.date, points: pts, quote: q };
}

/* ---------- 個股基本資料 ---------- */

function getStockInfo(symbol) {
  var row = T('Stocks').find(function (s) { return s.symbol === symbol; }) || {};
  var h = getHistory(symbol, 12);
  var bars = h.bars;
  var info = {
    symbol: symbol, name: row.name || (h.quote && h.quote.name) || symbol, market: row.market || (h.quote && h.quote.market) || '',
    industry: row.industry || (isEtf_(symbol) ? 'ETF' : ''), pe: num_(row.pe), yield: num_(row.yield), pb: num_(row.pb),
    isEtf: isEtf_(symbol), high52: 0, low52: 0, change1y: null, change3m: null
  };
  if (bars.length) {
    info.high52 = Math.max.apply(null, bars.map(function (b) { return b[2]; }));
    info.low52 = Math.min.apply(null, bars.map(function (b) { return b[3]; }));
    var last = bars[bars.length - 1][4];
    info.change1y = Math.round((last / bars[0][4] - 1) * 10000) / 100;
    var i3 = Math.max(0, bars.length - 61);
    info.change3m = Math.round((last / bars[i3][4] - 1) * 10000) / 100;
  }
  return info;
}

/* ---------- 分鐘 K 線（1／3／5／15／30／60／135 分） ---------- */
// 證交所沒有提供歷史分鐘資料，所以用 Yahoo 奇摩股市的公開圖表資料（1 分線約 5 天、5 分線約 1 個月）；
// 抓不到時，改用我們自己每分鐘記下來的今日走勢組成 K 棒。
var KPERIODS = { 1: 1, 3: 1, 5: 1, 15: 5, 30: 5, 60: 5, 135: 5 };

function getMinuteBars(symbol, period) {
  period = num_(period);
  if (!KPERIODS[period]) fail_('不支援的 K 線週期：' + period);
  var q = getQuotes([symbol])[symbol];
  if (!q) fail_('查無此股票：' + symbol);
  var raw = yahooBars_(symbol, q.market, KPERIODS[period]);
  var source = 'yahoo';
  if (!raw.length) { raw = localMinuteBars_(symbol, q); source = 'local'; }
  return { symbol: symbol, period: period, source: source, bars: aggregateBars_(raw, period).slice(-300), quote: q };
}

function yahooBars_(symbol, market, base) {
  var cache = CacheService.getScriptCache();
  var key = 'yb_' + symbol + '_' + base;
  var hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) { /* 壞掉就重抓 */ } }
  var url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) + (market === 'otc' ? '.TWO' : '.TW') +
    '?interval=' + base + 'm&range=' + (base === 1 ? '5d' : '1mo');
  var out = [];
  try {
    var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (res.getResponseCode() === 200) {
      var r = JSON.parse(res.getContentText()).chart.result[0];
      var ts = r.timestamp || [], qd = r.indicators.quote[0];
      for (var i = 0; i < ts.length; i++) {
        if (qd.close[i] === null || qd.close[i] === undefined) continue;
        var d = new Date((ts[i] + 8 * 3600) * 1000);
        var hhmm = d.getUTCHours() * 100 + d.getUTCMinutes();
        if (hhmm < 900 || hhmm > 1330) continue;
        var k = '' + d.getUTCFullYear() + pad2_(d.getUTCMonth() + 1) + pad2_(d.getUTCDate()) + pad2_(d.getUTCHours()) + pad2_(d.getUTCMinutes());
        var c = r2_(qd.close[i]);
        out.push([k, r2_(qd.open[i] || c), r2_(qd.high[i] || c), r2_(qd.low[i] || c), c, Math.round((qd.volume[i] || 0) / 1000)]);
      }
    }
  } catch (e) {
    console.warn('Yahoo 分鐘線抓取失敗', symbol, e);
  }
  if (out.length) { try { cache.put(key, JSON.stringify(out), base === 1 ? 60 : 300); } catch (e) { /* 超過快取大小就不存 */ } }
  return out;
}

/** 用每分鐘記錄的今日走勢（[hhmm, 價, 累積量]）組成 1 分 K */
function localMinuteBars_(symbol, q) {
  var raw = CacheService.getScriptCache().get('it_' + symbol + '_' + q.date);
  var pts = raw ? JSON.parse(raw) : [];
  return pts.map(function (p, i) {
    var o = i > 0 ? pts[i - 1][1] : p[1];
    return [q.date + ('000' + p[0]).slice(-4), o, Math.max(o, p[1]), Math.min(o, p[1]), p[1], Math.max(0, i > 0 ? p[2] - pts[i - 1][2] : 0)];
  });
}

/** 把 1 分 / 5 分 K 合併成 N 分 K，從 09:00 開始對齊（135 分 = 上午、下午各一根） */
function aggregateBars_(raw, period) {
  var out = [], cur = null;
  raw.forEach(function (b) {
    var day = b[0].slice(0, 8), mins = +b[0].slice(8, 10) * 60 + +b[0].slice(10, 12) - 540;
    if (mins < 0) return;
    var start = 540 + Math.floor(Math.min(mins, 269) / period) * period;
    var k = day + pad2_(Math.floor(start / 60)) + pad2_(start % 60);
    if (!cur || cur[0] !== k) { cur = [k, b[1], b[2], b[3], b[4], b[5]]; out.push(cur); return; }
    cur[2] = Math.max(cur[2], b[2]); cur[3] = Math.min(cur[3], b[3]); cur[4] = b[4]; cur[5] += b[5];
  });
  return out;
}

function r2_(v) { return Math.round(Number(v) * 100) / 100; }
