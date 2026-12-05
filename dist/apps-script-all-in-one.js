/**
 * 台股模擬交易：Apps Script 後端（全部合併成一個檔案）
 * 這個檔案是 scripts/bundle-gas.sh 自動產生的，請改 gas/ 裡的原始檔。
 */

/* ==================== gas/Config.js ==================== */

/**
 * 台股模擬交易 — 全域設定
 * 這裡的值都可以在「專案設定 → 指令碼屬性」用同名 key 覆寫（值用 JSON 格式，例如 1000000 或 true）。
 */
var APP = {
  NAME: '台股模擬交易',
  INITIAL_CASH: 1000000,      // 新帳號起始虛擬幣
  FEE_RATE: 0.001425,         // 手續費率
  FEE_DISCOUNT: 1,            // 手續費折數（0.6 = 六折）
  MIN_FEE: 20,                // 整股最低手續費
  MIN_FEE_ODD: 1,             // 零股最低手續費
  TAX_RATE: 0.003,            // 證交稅（股票，賣出時收）
  TAX_RATE_ETF: 0.001,        // 證交稅（ETF，00 開頭）
  SESSION_START: 900,         // 開盤 09:00
  SESSION_END: 1330,          // 收盤 13:30
  QUOTE_TTL_SEC: 5,           // 報價快取秒數，超過就重新抓
  TOKEN_DAYS: 30,             // 登入有效天數
  ALWAYS_OPEN: false,         // true = 不管時間都能成交（練習 / 示範用）
  DAYTRADE_TAX: 0.0015,       // 現股當沖證交稅（減半）
  MARGIN_RATIO: 0.6,          // 融資成數：券商借你 6 成，自備 4 成
  MARGIN_RATE: 0.0645,        // 融資年利率
  SHORT_DEPOSIT: 0.9,         // 融券保證金成數
  SHORT_FEE_RATE: 0.0008,     // 融券手續費（借券費），賣出時收
  MAINT_CALL: 1.3,            // 維持率低於 130% 顯示追繳警告
  MAINT_FORCE: 1.2,           // 維持率低於 120% 強制平倉（斷頭）
  ADMIN_EMAIL: '',            // 系統錯誤通知信箱；空白 = 部署者本人
  SEND_EMAIL: true,           // 到價通知、錯誤通知要不要寄信
  DEFAULT_WATCH: ['2330', '2317', '2454', '2308', '2382', '2881', '2882', '2603', '0050', '0056', '00878', '3008']
};

function conf(key) {
  try {
    var v = PropertiesService.getScriptProperties().getProperty(key);
    if (v !== null && v !== undefined && v !== '') return JSON.parse(v);
  } catch (e) { /* 用預設值 */ }
  return APP[key];
}

/* ==================== gas/Util.js ==================== */

/** 共用工具：台北時間、跳動點、手續費、雜湊 */

var TPE_OFFSET_MS = 8 * 3600 * 1000; // 台灣沒有日光節約時間

function tpeParts_(date) {
  var t = new Date((date ? date.getTime() : Date.now()) + TPE_OFFSET_MS);
  return {
    y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(),
    dow: t.getUTCDay(), hh: t.getUTCHours(), mm: t.getUTCMinutes(), ss: t.getUTCSeconds()
  };
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

/** 'YYYYMMDD'（台北） */
function tpeDate_(date) {
  var p = tpeParts_(date);
  return '' + p.y + pad2_(p.m) + pad2_(p.d);
}

/** HHMM 數字，例如 931 = 09:31 */
function tpeHHMM_(date) {
  var p = tpeParts_(date);
  return p.hh * 100 + p.mm;
}

function isWeekday_(date) {
  var dow = tpeParts_(date).dow;
  return dow >= 1 && dow <= 5;
}

/** 下一個平日 'YYYYMMDD'（不含國定假日，假日由「當天是否有行情」判斷） */
function nextWeekday_(ymd) {
  var d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return '' + d.getUTCFullYear() + pad2_(d.getUTCMonth() + 1) + pad2_(d.getUTCDate());
}

/** 台股升降單位（跳動點） */
function tickSize_(price) {
  if (price < 10) return 0.01;
  if (price < 50) return 0.05;
  if (price < 100) return 0.1;
  if (price < 500) return 0.5;
  if (price < 1000) return 1;
  return 5;
}

function roundTo_(v, step) {
  return Math.round(Math.round(v / step) * step * 100) / 100;
}

function isOnTick_(price) {
  var t = tickSize_(price);
  return Math.abs(price / t - Math.round(price / t)) < 1e-6;
}

/** 漲停 / 跌停價（±10%，依跳動點向內取） */
function limitUp_(prevClose) {
  var raw = prevClose * 1.1, t = tickSize_(raw);
  return Math.round(Math.floor(raw / t + 1e-9) * t * 100) / 100;
}
function limitDown_(prevClose) {
  var raw = prevClose * 0.9, t = tickSize_(raw);
  return Math.round(Math.ceil(raw / t - 1e-9) * t * 100) / 100;
}

function isEtf_(symbol) { return /^00/.test(String(symbol)); }

function calcFee_(amount, shares) {
  var fee = Math.floor(amount * conf('FEE_RATE') * conf('FEE_DISCOUNT'));
  var min = shares < 1000 ? conf('MIN_FEE_ODD') : conf('MIN_FEE');
  return Math.max(fee, min);
}

function calcTax_(amount, symbol) {
  return Math.floor(amount * (isEtf_(symbol) ? conf('TAX_RATE_ETF') : conf('TAX_RATE')));
}

function num_(v) {
  if (v === null || v === undefined || v === '' || v === '-') return 0;
  var n = Number(String(v).replace(/,/g, ''));
  return isFinite(n) ? n : 0;
}

function uuid_() { return Utilities.getUuid(); }

/** 純 JS SHA-256（避免依賴平台），回傳 hex */
function sha256_(str) {
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  var bytes = [];
  var s = unescape(encodeURIComponent(str));
  for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  var bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  var hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
  bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255,
    (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var W = new Array(64);
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  for (var off = 0; off < bytes.length; off += 64) {
    for (var t = 0; t < 16; t++) {
      W[t] = (bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) | (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3];
    }
    for (t = 16; t < 64; t++) {
      var s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      var s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (t = 0; t < 64; t++) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      var ch = (e & f) ^ (~e & g);
      var t1 = (h + S1 + ch + K[t] + W[t]) | 0;
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      var maj = (a & b) ^ (a & c) ^ (b & c);
      var t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  var hex = '';
  for (i = 0; i < 8; i++) hex += ('00000000' + (H[i] >>> 0).toString(16)).slice(-8);
  return hex;
}

function hashPassword_(password, salt) {
  var h = salt + ':' + password;
  for (var i = 0; i < 100; i++) h = sha256_(h + salt);
  return h;
}

function AppError(msg) { this.message = msg; this.name = 'AppError'; }
function fail_(msg) { throw new AppError(msg); }

/* ==================== gas/Db.js ==================== */

/** 試算表資料層：每個分頁就是一張表，第一列是欄位名稱 */

// ⚠️ 新欄位一律加在陣列最後面：舊試算表會自動在右邊補上欄位，資料不會錯位
var SCHEMA = {
  Users: ['id', 'username', 'displayName', 'passHash', 'salt', 'token', 'tokenAt', 'cash', 'createdAt', 'lastLogin', 'resets', 'email', 'prefs'],
  Holdings: ['userId', 'symbol', 'name', 'shares', 'cost', 'updatedAt', 'kind', 'loan', 'collateral', 'openedAt'],
  Orders: ['id', 'userId', 'symbol', 'name', 'side', 'type', 'limitPrice', 'shares', 'status', 'tradeDate',
    'fillPrice', 'amount', 'fee', 'tax', 'pnl', 'createdAt', 'filledAt', 'note', 'memo', 'credit', 'interest'],
  Quotes: ['symbol', 'market', 'name', 'price', 'prevClose', 'open', 'high', 'low', 'volume', 'bids', 'asks', 'date', 'time', 'updatedAt'],
  Stocks: ['symbol', 'name', 'market', 'close', 'date', 'industry', 'pe', 'yield', 'pb', 'change', 'volume', 'value'],
  Watchlist: ['userId', 'symbol', 'addedAt', 'grp', 'pos'],
  Equity: ['date', 'userId', 'equity'],
  Alerts: ['id', 'userId', 'symbol', 'name', 'cond', 'price', 'status', 'createdAt', 'triggeredAt', 'seen'],
  Contests: ['id', 'code', 'name', 'ownerId', 'startDate', 'endDate', 'createdAt'],
  ContestMembers: ['contestId', 'userId', 'joinedAt', 'baseEquity', 'finalEquity']
};

/** 這些欄位一律當文字存（避免 0050 被試算表變成 50） */
var TEXT_COLS = { id: 1, userId: 1, symbol: 1, username: 1, displayName: 1, tradeDate: 1, date: 1, time: 1, name: 1, token: 1, salt: 1,
  passHash: 1, bids: 1, asks: 1, note: 1, memo: 1, credit: 1, kind: 1, industry: 1, email: 1, code: 1, cond: 1, status: 1,
  ownerId: 1, contestId: 1, startDate: 1, endDate: 1, side: 1, type: 1, market: 1, prefs: 1 };

var ss_ = null;
function ss() {
  if (ss_) return ss_;
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  ss_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss_) throw new Error('找不到試算表：請把指令碼綁在試算表上，或設定指令碼屬性 SHEET_ID');
  return ss_;
}

var checked_ = {};
function sheet_(name) {
  var sh = ss().getSheetByName(name);
  if (!sh) {
    sh = ss().insertSheet(name);
    sh.getRange(1, 1, 1, SCHEMA[name].length).setValues([SCHEMA[name]]);
    if (sh.setFrozenRows) sh.setFrozenRows(1);
  } else if (!checked_[name]) {
    // 舊版試算表：在右邊補上新欄位名稱
    var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].filter(String);
    var cols = SCHEMA[name];
    if (head.length < cols.length) {
      for (var i = 0; i < head.length; i++) {
        if (head[i] !== cols[i]) throw new Error(name + ' 分頁第 ' + (i + 1) + ' 欄應該是 ' + cols[i] + '，請不要更動欄位順序');
      }
      sh.getRange(1, head.length + 1, 1, cols.length - head.length).setValues([cols.slice(head.length)]);
    }
  }
  checked_[name] = true;
  return sh;
}

function Table(name) {
  this.name = name;
  this.cols = SCHEMA[name];
  this.sh = sheet_(name);
  this._rows = READ_MEMO_[name] || null;
}

/**
 * 同一個請求裡，同一張表只讀一次（每次讀試算表約 0.1–0.3 秒，home 一次要讀好幾張）。
 * 進入鎖、每個請求開始/結束、觸發器開始時都會清掉，確保不會讀到別人改過之前的舊資料。
 */
var READ_MEMO_ = {};
function resetReadMemo_() { READ_MEMO_ = {}; }

Table.prototype.all = function () {
  if (this._rows) return this._rows;
  var values = this.sh.getDataRange().getValues();
  var head = values[0] || this.cols;
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.join('') === '') continue;
    var o = { _row: r + 1 };
    for (var c = 0; c < head.length; c++) {
      var k = head[c], v = row[c];
      o[k] = TEXT_COLS[k] ? (v === null || v === undefined ? '' : String(v)) : v;
    }
    out.push(o);
  }
  this._rows = out;
  READ_MEMO_[this.name] = out;
  return out;
};

Table.prototype.filter = function (fn) { return this.all().filter(fn); };
Table.prototype.find = function (fn) {
  var rows = this.all();
  for (var i = 0; i < rows.length; i++) if (fn(rows[i])) return rows[i];
  return null;
};

Table.prototype.toRow_ = function (o) {
  return this.cols.map(function (k) {
    var v = o[k];
    if (v === undefined || v === null) return '';
    if (TEXT_COLS[k]) return "'" + String(v);
    return v;
  });
};

Table.prototype.insert = function (o) {
  this.sh.appendRow(this.toRow_(o));
  o._row = this.sh.getLastRow();
  if (this._rows) this._rows.push(o);
  return o;
};

Table.prototype.update = function (o) {
  if (!o._row) throw new Error('update 需要 _row');
  this.sh.getRange(o._row, 1, 1, this.cols.length).setValues([this.toRow_(o)]);
  return o;
};

/** 刪除多列（由下往上刪才不會錯位） */
Table.prototype.removeAll = function (objs) {
  var rows = objs.map(function (o) { return o._row; }).sort(function (a, b) { return b - a; });
  for (var i = 0; i < rows.length; i++) this.sh.deleteRow(rows[i]);
  this._rows = null;
  delete READ_MEMO_[this.name];
};

/** 整張表覆寫（股票清單用） */
Table.prototype.replaceAll = function (objs) {
  var self = this;
  var last = this.sh.getLastRow();
  if (last > 1) this.sh.getRange(2, 1, last - 1, this.cols.length).clearContent();
  if (objs.length) {
    this.sh.getRange(2, 1, objs.length, this.cols.length).setValues(objs.map(function (o) { return self.toRow_(o); }));
  }
  this._rows = null;
  delete READ_MEMO_[this.name];
};

function T(name) { return new Table(name); }

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  resetReadMemo_(); // 拿到鎖之後重新讀，才看得到別人剛寫進去的資料
  try { return fn(); } finally { resetReadMemo_(); lock.releaseLock(); }
}

/* ==================== gas/Market.js ==================== */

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

/* ==================== gas/Trade.js ==================== */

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

/* ==================== gas/Api.js ==================== */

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

/* ==================== gas/Social.js ==================== */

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

/* ==================== gas/After.js ==================== */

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

/* ==================== gas/Setup.js ==================== */

/** 安裝 & 排程。第一次部署後，在編輯器選 setup 執行一次即可。 */

function setup() {
  Object.keys(SCHEMA).forEach(function (name) { sheet_(name); });
  var first = ss().getSheetByName('工作表1') || ss().getSheetByName('Sheet1');
  if (first && ss().getSheets().length > 1) ss().deleteSheet(first);
  try { refreshStockList(); } catch (e) { console.warn('股票清單暫時抓不到，收盤後觸發器會再試', e); }
  installTriggers();
  return '完成：分頁已建立、觸發器已安裝';
}

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['onTick', 'onDaily'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('onTick').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('onDaily').timeBased().atHour(15).nearMinute(30).inTimezone('Asia/Taipei').everyDays(1).create();
}

/** 每分鐘：盤中更新報價 + 撮合委託；收盤後讓沒成交的單失效 */
function onTick() {
  resetReadMemo_();
  var now = new Date();
  if (!conf('ALWAYS_OPEN') && !isWeekday_(now)) return;
  var hhmm = tpeHHMM_(now);
  if (conf('ALWAYS_OPEN') || (hhmm >= 900 && hhmm <= 1332)) {
    refreshActiveQuotes_();
    matchPendingOrders();
    forceLiquidate();
    checkAlerts_();
    if (!conf('ALWAYS_OPEN') && hhmm >= 910) checkHealth_();
  }
  if (!conf('ALWAYS_OPEN') && hhmm >= 1335 && hhmm <= 1345) {
    var props = PropertiesService.getScriptProperties();
    var today = tpeDate_(now);
    if (props.getProperty('lastExpire') !== today && !isHoliday_(today)) {
      expireOrders();
      props.setProperty('lastExpire', today);
    }
  }
}

/** 每天 15:30：更新股票清單、記錄每個人的總資產 */
function onDaily() {
  resetReadMemo_();
  if (!isWeekday_(new Date())) return;
  refreshStockList();
  snapshotEquity();
  finalizeContests();
}

/** 證交所連續抓不到資料時寄信通知管理者（一天最多一封） */
function checkHealth_() {
  var cache = CacheService.getScriptCache();
  var fails = num_(cache.get('misfail'));
  if (fails < 5) return;
  var props = PropertiesService.getScriptProperties();
  var today = tpeDate_();
  if (props.getProperty('lastHealthMail') === today) return;
  var to = conf('ADMIN_EMAIL');
  if (!to) { try { to = Session.getEffectiveUser().getEmail(); } catch (e) { to = ''; } }
  if (sendMail_(to, '【模擬股市】證交所報價連續 ' + fails + ' 次抓取失敗',
    '盤中向證交所抓報價已經連續失敗 ' + fails + ' 次，網站會暫時用前一筆價格。\n\n最後的錯誤：' + (cache.get('misfail_err') || '未知') +
    '\n\n通常過一陣子會自己恢復；若持續發生，可以到 Apps Script 的「執行項目」查看詳細紀錄。')) {
    props.setProperty('lastHealthMail', today);
  }
}

/** 把有人持有 / 自選 / 委託中的股票報價更新進 Quotes */
function refreshActiveQuotes_() {
  var syms = [];
  T('Holdings').all().forEach(function (h) { syms.push(h.symbol); });
  T('Watchlist').all().forEach(function (w) { syms.push(w.symbol); });
  T('Orders').filter(function (o) { return o.status === 'PENDING'; }).forEach(function (o) { syms.push(o.symbol); });
  T('Alerts').filter(function (a) { return a.status === 'ACTIVE'; }).forEach(function (a) { syms.push(a.symbol); });
  syms = uniq_(syms).slice(0, 400);
  if (syms.length) getQuotes(syms, true);
  CacheService.getScriptCache().remove('leaderboard');
}

/** 試算表選單，方便老師 / 管理者操作 */
function onOpen() {
  try {
    SpreadsheetApp.getUi().createMenu('模擬股市')
      .addItem('初始化（建立分頁 + 觸發器）', 'setup')
      .addItem('立即更新股票清單', 'refreshStockList')
      .addItem('立即撮合委託單', 'matchPendingOrders')
      .addToUi();
  } catch (e) { /* 非 UI 環境 */ }
}

/**
 * 管理者幫忙重設密碼：在編輯器把下面兩個值改掉後執行 adminResetPassword
 */
function adminResetPassword() {
  var USERNAME = 'someone';
  var NEW_PASSWORD = 'change-me-123';
  withLock_(function () {
    var users = T('Users');
    var u = users.find(function (x) { return x.username === USERNAME.toLowerCase(); });
    if (!u) throw new Error('找不到帳號 ' + USERNAME);
    u.salt = uuid_().replace(/-/g, '').slice(0, 16);
    u.passHash = hashPassword_(NEW_PASSWORD, u.salt);
    u.token = '';
    users.update(u);
  });
  return '已重設 ' + USERNAME + ' 的密碼';
}
