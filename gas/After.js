/**
 * 盤後資料：三大法人、融資融券、股權分散（集保）、董監持股、月營收、損益（EPS）、股利、公司基本資料，
 * 以及類股 / 排行用的全市場收盤資料。
 *
 * 資料來源都是政府公開資料（證交所、櫃買中心、集保結算所、公開資訊觀測站 OpenAPI）。
 * 這些資料集都是「全部股票一次給」，所以抓一次就把每一檔拆開存進快取（6 小時），
 * 之後任何人查任何一檔都直接讀快取，不會重複抓。
 */

var AH_TTL = 21600; // 快取 6 小時（Apps Script 快取的上限）

var AH_URLS = {
  instiTse: 'https://www.twse.com.tw/rwd/zh/fund/T86?selectType=ALLBUT0999&response=json&date=',
  instiOtc: 'https://www.tpex.org.tw/web/stock/3insti/daily_trade/3itrade_hedge_result.php?l=zh-tw&o=json&se=EW&t=D&d=',
  margin: ['https://openapi.twse.com.tw/v1/exchangeReport/MI_MARGN', 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_margin_balance'],
  holders: 'https://opendata.tdcc.com.tw/getOD.ashx?id=1-5',
  directors: ['https://openapi.twse.com.tw/v1/opendata/t187ap11_L', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap11_O'],
  revenue: ['https://openapi.twse.com.tw/v1/opendata/t187ap05_L', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O'],
  eps: ['ci', 'basi', 'bd', 'fh', 'ins', 'mim'].map(function (t) { return 'https://openapi.twse.com.tw/v1/opendata/t187ap06_L_' + t; })
    .concat(['ci', 'basi', 'bd', 'fh', 'ins', 'mim'].map(function (t) { return 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_' + t; })),
  dividend: ['https://openapi.twse.com.tw/v1/opendata/t187ap45_L', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap39_O'],
  profile: ['https://openapi.twse.com.tw/v1/opendata/t187ap03_L', 'https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O']
};

var AH_KINDS = { insti: 1, margin: 1, holders: 1, directors: 1, revenue: 1, eps: 1, dividend: 1, profile: 1 };

/** 個股盤後資料。kind 見 AH_KINDS */
function afterHours(symbol, kind) {
  symbol = String(symbol || '').toUpperCase();
  if (!/^[0-9A-Z]{4,6}$/.test(symbol)) fail_('代號格式錯誤');
  if (!AH_KINDS[kind]) fail_('不支援的資料：' + kind);
  if (kind === 'insti') return instiOf_(symbol, 5);
  var data = indexed_(kind, symbol);
  return { symbol: symbol, kind: kind, data: data || null };
}

/* ---------- 共用：抓整包資料、依代號拆開存快取 ---------- */

function indexed_(kind, symbol) {
  var cache = CacheService.getScriptCache();
  var key = 'ah2_' + kind + '_';
  var hit = cache.get(key + symbol);
  if (hit !== null && hit !== undefined) return hit === '-' ? null : JSON.parse(hit);
  if (cache.get(key + '_loaded')) return null; // 剛抓過整包，這檔就是沒有資料
  var map = loadDataset_(kind);
  var put = {};
  Object.keys(map).forEach(function (code) { put[key + code] = JSON.stringify(map[code]); });
  putAllChunked_(cache, put);
  var any = Object.keys(map).length > 0;
  cache.put(key + '_loaded', '1', any ? AH_TTL : 300); // 全部失敗時 5 分鐘後再試
  return map[symbol] || null;
}

function putAllChunked_(cache, obj) {
  var keys = Object.keys(obj), chunk = {}, size = 0, n = 0;
  keys.forEach(function (k) {
    var v = obj[k];
    if (v.length > 90000) return;
    chunk[k] = v; size += v.length; n++;
    if (n >= 400 || size > 400000) { try { cache.putAll(chunk, AH_TTL); } catch (e) { console.warn(e); } chunk = {}; size = 0; n = 0; }
  });
  if (n) { try { cache.putAll(chunk, AH_TTL); } catch (e) { console.warn(e); } }
}

function fetchText_(url) {
  try {
    var r = UrlFetchApp.fetch(url, FETCH_OPTS);
    if (r.getResponseCode() !== 200) return null;
    return r.getContentText();
  } catch (e) { console.warn('fetch failed', url, e); return null; }
}

/** 抓 JSON 陣列；有些端點（例如上市董監持股）其實回 CSV，就照標題列轉成物件 */
function fetchRows_(url) {
  var t = fetchText_(url);
  if (!t) return null;
  t = t.replace(/^\uFEFF/, '');
  var c0 = t.trim().charAt(0);
  if (c0 === '[') { try { return JSON.parse(t); } catch (e) { return null; } }
  if (c0 === '<' || c0 === '{') return null;
  var lines = parseCsv_(t);
  if (lines.length < 2) return null;
  var head = lines[0].map(function (h) { return String(h).trim(); });
  return lines.slice(1).filter(function (l) { return l.length >= head.length - 1; }).map(function (l) {
    var o = {}; head.forEach(function (h, i) { o[h] = l[i] === undefined ? '' : l[i]; }); return o;
  });
}
/** 簡單 CSV 解析（支援引號裡有逗號、兩個引號代表一個引號） */
function parseCsv_(t) {
  var rows = [], row = [], cur = '', q = false;
  for (var i = 0; i < t.length; i++) {
    var ch = t.charAt(i);
    if (q) {
      if (ch === '"') { if (t.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t.charAt(i + 1) === '\n') i++;
      row.push(cur); cur = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
/** 英文欄位（櫃買中心 OpenAPI）用完全相同的名稱取值 */
function en_(row, keys) { for (var i = 0; i < keys.length; i++) if (row[keys[i]] !== undefined && row[keys[i]] !== '') return row[keys[i]]; return undefined; }

/** 欄位名稱不固定：找「名稱包含這些字」的欄位 */
function pick_(row, words, not) {
  var keys = Object.keys(row);
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    if (words.every(function (w) { return k.indexOf(w) >= 0; }) && !(not || []).some(function (w) { return k.indexOf(w) >= 0; })) return row[k];
  }
  return undefined;
}
function codeOf_(row) {
  var c = row['公司代號'] || row['股票代號'] || row['證券代號'] || row.Code || row.SecuritiesCompanyCode || row.CompanyCode || row['代號'];
  return c === undefined ? '' : String(c).trim();
}

function loadDataset_(kind) {
  var map = {};
  var add = function (code, v) { (map[code] = map[code] || []).push(v); };
  var json = function (urls) {
    var out = [];
    urls.forEach(function (u) { var d = fetchRows_(u); if (d) out = out.concat(d); });
    return out;
  };
  if (kind === 'holders') {
    var csv = fetchText_(AH_URLS.holders) || '';
    csv.split(/\r?\n/).forEach(function (line, i) {
      if (!i || !line) return;
      var c = line.split(',');
      if (c.length < 6) return;
      var code = c[1].trim(), lv = num_(c[2]);
      if (!code || !lv) return;
      add(code, [lv, num_(c[3]), num_(c[4]), num_(c[5]), c[0].trim()]);
    });
    return map;
  }
  var rows = json(AH_URLS[kind]);
  rows.forEach(function (r) {
    var code = codeOf_(r);
    if (!code) return;
    if (kind === 'margin' && r.MarginPurchaseBalance !== undefined) {
      add(code, {
        mBuy: num_(r.MarginPurchase), mSell: num_(r.MarginSales), mBal: num_(r.MarginPurchaseBalance), mPrev: num_(r.MarginPurchaseBalancePreviousDay),
        mLimit: num_(r.MarginPurchaseQuota), sBuy: num_(r.ShortConvering), sSell: num_(r.ShortSale), sBal: num_(r.ShortSaleBalance),
        sPrev: num_(r.ShortSaleBalancePreviousDay), offset: num_(r.Offsetting)
      });
    } else if (kind === 'margin') {
      add(code, {
        mBuy: num_(pick_(r, ['資', '買進']) || pick_(r, ['MarginPurchase']) ), mSell: num_(pick_(r, ['資', '賣出'])),
        mBal: num_(pick_(r, ['資', '今日餘額']) || pick_(r, ['MarginPurchase', 'Balance'], ['Previous'])),
        mPrev: num_(pick_(r, ['資', '前日餘額'])), mLimit: num_(pick_(r, ['資', '限額'])),
        sBuy: num_(pick_(r, ['券', '買進'])), sSell: num_(pick_(r, ['券', '賣出'])),
        sBal: num_(pick_(r, ['券', '今日餘額']) || pick_(r, ['ShortSale', 'Balance'], ['Previous'])),
        sPrev: num_(pick_(r, ['券', '前日餘額'])), offset: num_(pick_(r, ['資券互抵']))
      });
    } else if (kind === 'directors') {
      add(code, { title: String(pick_(r, ['職稱']) || ''), name: String(pick_(r, ['姓名']) || ''),
        shares: num_(pick_(r, ['目前持股'], ['合計', '配偶'])), pledged: num_(pick_(r, ['設質股數'], ['比例', '佔'])), date: String(pick_(r, ['資料年月']) || '') });
    } else if (kind === 'revenue') {
      add(code, { ym: String(pick_(r, ['資料年月']) || ''), rev: num_(pick_(r, ['當月營收'], ['累計'])), last: num_(pick_(r, ['上月營收'])),
        lastYear: num_(pick_(r, ['去年當月營收'])), mom: num_(pick_(r, ['上月比較增減'])), yoy: num_(pick_(r, ['去年同月增減'])),
        cum: num_(pick_(r, ['當月累計營收'])), cumLast: num_(pick_(r, ['去年累計營收'])), cumYoy: num_(pick_(r, ['前期比較增減'])) });
    } else if (kind === 'eps') {
      add(code, { year: String(pick_(r, ['年度']) || en_(r, ['Year']) || ''), q: String(pick_(r, ['季別']) || en_(r, ['Season']) || ''), eps: num_(pick_(r, ['每股盈餘'])),
        revenue: num_(pick_(r, ['營業收入'], ['成本', '其他'])), gross: num_(pick_(r, ['營業毛利'])), opInc: num_(pick_(r, ['營業利益'])),
        net: num_(pick_(r, ['本期淨利'], ['歸屬'])) || num_(pick_(r, ['本期稅後淨利'])) });
    } else if (kind === 'dividend') {
      var cash = 0, stock = 0;
      Object.keys(r).forEach(function (k) {
        if (k.indexOf('元/股') < 0) return; // 只取每股金額，不要「總金額」
        if (k.indexOf('現金') >= 0) cash += num_(r[k]);
        else if (k.indexOf('配股') >= 0 || k.indexOf('股票股利') >= 0) stock += num_(r[k]);
      });
      var per = String(pick_(r, ['股利所屬年']) || '').trim();
      add(code, { year: String(pick_(r, ['股利年度']) || pick_(r, ['年度']) || ''), period: per && per !== '年度' ? per : '',
        cash: Math.round(cash * 10000) / 10000, stock: Math.round(stock * 10000) / 10000,
        date: String(pick_(r, ['董事會', '日']) || '') });
    } else if (kind === 'profile') {
      var out = {};
      [['公司名稱', '公司名稱'], ['董事長', '董事長'], ['總經理', '總經理'], ['成立日期', '成立日期'], ['上市日期', '上市日期'], ['上櫃日期', '上櫃日期'],
        ['實收資本額', '實收資本額'], ['已發行普通股數', '發行股數'], ['住址', '地址'], ['網址', '網址'], ['發言人', '發言人'], ['簽證會計師事務所', '會計師事務所']]
        .forEach(function (p) { var v = pick_(r, [p[0]]); if (v !== undefined && String(v).trim()) out[p[1]] = String(v).trim(); });
      // 櫃買中心的欄位是英文
      [[['CompanyName'], '公司名稱'], [['Chairman'], '董事長'], [['GeneralManager'], '總經理'], [['DateOfIncorporation'], '成立日期'], [['DateOfListing'], '上櫃日期'],
        [['Paidin.Capital.NTDollars'], '實收資本額'], [['IssueShares'], '發行股數'], [['Address'], '地址'], [['WebAddress'], '網址'], [['Spokesman'], '發言人'], [['AccountingFirm'], '會計師事務所']]
        .forEach(function (p) { var v = en_(r, p[0]); if (v !== undefined && String(v).trim() && !out[p[1]]) out[p[1]] = String(v).trim(); });
      var prev = (map[code] || [{}])[0]; // 同一家公司可能出現在好幾個來源，合併而不是覆蓋
      Object.keys(out).forEach(function (k) { if (!prev[k]) prev[k] = out[k]; });
      map[code] = [prev];
    }
  });
  return map;
}

/* ---------- 三大法人（每天一包，最近 N 個交易日） ---------- */

function instiOf_(symbol, days) {
  var market = (stockMap_()[symbol] || {}).market || 'tse';
  var dates = recentTradeDates_(days + 3);
  var out = [];
  for (var i = 0; i < dates.length && out.length < days; i++) {
    var row = instiDay_(dates[i], market, symbol);
    if (row === undefined) continue; // 那天沒有資料（假日或還沒公布）
    out.push(row || { date: dates[i], foreign: 0, trust: 0, dealer: 0, total: 0 });
  }
  return { symbol: symbol, kind: 'insti', data: out.length ? out : null };
}

/** 最近幾個平日（下午 4 點前不含今天，因為還沒公布） */
function recentTradeDates_(n) {
  var out = [], t = Date.now();
  if (tpeHHMM_() < 1600) t -= 86400000;
  while (out.length < n) {
    var d = new Date(t);
    if (isWeekday_(d)) out.push(tpeDate_(d));
    t -= 86400000;
  }
  return out;
}

/**
 * 回傳：undefined = 那天整個市場都沒資料；null = 有資料但這檔沒有；物件 = 這檔的買賣超（張）
 */
function instiDay_(date, market, symbol) {
  var cache = CacheService.getScriptCache();
  var key = 'ah2_in_' + market + date + '_';
  var mark = cache.get(key + '_loaded');
  if (mark === '0') return undefined;
  if (!mark) {
    var map = market === 'otc' ? fetchInstiOtc_(date) : fetchInstiTse_(date);
    var codes = Object.keys(map);
    var put = {};
    codes.forEach(function (c) { put[key + c] = JSON.stringify(map[c]); });
    putAllChunked_(cache, put);
    cache.put(key + '_loaded', codes.length ? '1' : '0', codes.length ? AH_TTL : 1800);
    if (!codes.length) return undefined;
    return map[symbol] || null;
  }
  var hit = cache.get(key + symbol);
  return hit ? JSON.parse(hit) : null;
}

function lots_(v) { return Math.round(num_(v) / 1000); }

function fetchInstiTse_(date) {
  var d = fetchJson_(AH_URLS.instiTse + date);
  var map = {};
  if (!d || !d.data || !d.fields) return map;
  var f = d.fields;
  var col = function (test) { for (var i = 0; i < f.length; i++) if (test(f[i])) return i; return -1; };
  var cCode = col(function (x) { return x.indexOf('代號') >= 0; });
  var cF = col(function (x) { return x.indexOf('買賣超') >= 0 && (x.indexOf('外陸資') >= 0 || (x.indexOf('外資') === 0 && x.indexOf('自營商') < 0)); });
  var cFd = col(function (x) { return x.indexOf('外資自營商買賣超') >= 0; });
  var cT = col(function (x) { return x.indexOf('投信買賣超') >= 0; });
  var cD = col(function (x) { return x.indexOf('自營商買賣超') >= 0 && x.indexOf('外資') < 0; });
  var cAll = col(function (x) { return x.indexOf('三大法人買賣超') >= 0; });
  d.data.forEach(function (r) {
    var code = String(r[cCode] || '').trim();
    if (!code) return;
    var o = { date: date, foreign: lots_(r[cF]) + (cFd >= 0 ? lots_(r[cFd]) : 0), trust: lots_(r[cT]), dealer: lots_(r[cD]) };
    o.total = cAll >= 0 ? lots_(r[cAll]) : o.foreign + o.trust + o.dealer;
    map[code] = o;
  });
  return map;
}

function fetchInstiOtc_(date) {
  var roc = (+date.slice(0, 4) - 1911) + '/' + date.slice(4, 6) + '/' + date.slice(6, 8);
  var d = fetchJson_(AH_URLS.instiOtc + roc);
  var map = {};
  if (!d) return map;
  var rows = d.aaData || (d.tables && d.tables[0] && d.tables[0].data) || [];
  rows.forEach(function (r) {
    var code = String(r[0] || '').trim();
    if (!code || r.length < 20) return;
    // 欄位：代號、名稱、外資(不含自營) 買/賣/淨、外資自營 買/賣/淨、外資合計 買/賣/淨、投信 買/賣/淨、自營(自行) 買/賣/淨、自營(避險) 買/賣/淨、自營合計 買/賣/淨、三大法人合計
    var o = { date: date, foreign: lots_(r[10]), trust: lots_(r[13]), dealer: lots_(r[22]), total: lots_(r[23]) };
    map[code] = o;
  });
  return map;
}

/* ---------- 類股 / 排行：全市場收盤資料（從 Stocks 分頁） ---------- */

function marketTable_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('mtable');
  if (hit) return JSON.parse(hit);
  var rows = T('Stocks').all();
  var date = '';
  var out = rows.map(function (s) {
    if (s.date > date) date = String(s.date);
    return [s.symbol, s.name, s.market === 'otc' ? 1 : 0, num_(s.close), num_(s.change), num_(s.volume), Math.round(num_(s.value) / 1e6), s.industry || ''];
  }).filter(function (r) { return r[3] > 0 && /^(\d{4}|00\d{2,4}[A-Z]?)$/.test(r[0]); }); // 只留股票和 ETF，不要權證、債券
  var res = { date: date, cols: ['symbol', 'name', 'otc', 'close', 'change', 'volume', 'valueM', 'industry'], rows: out };
  try { var str = JSON.stringify(res); if (str.length < 95000) cache.put('mtable', str, 3600); } catch (e) { /* 太大就不快取 */ }
  return res;
}

/** 檢查資料來源連不連得到（只能查上面列出的來源，給管理者除錯用） */
function ahDiag_(src, date) {
  var urls = { instiTse: AH_URLS.instiTse + (date || tpeDate_(new Date(Date.now() - 86400000))), holders: AH_URLS.holders };
  Object.keys(AH_URLS).forEach(function (k) { if (Array.isArray(AH_URLS[k])) AH_URLS[k].forEach(function (u, i) { urls[k + i] = u; }); });
  if (!urls[src]) return { sources: Object.keys(urls) };
  try {
    var r = UrlFetchApp.fetch(urls[src], FETCH_OPTS);
    var t = r.getContentText();
    return { src: src, code: r.getResponseCode(), length: t.length, head: t.slice(0, 300) };
  } catch (e) { return { src: src, error: String(e) }; }
}
