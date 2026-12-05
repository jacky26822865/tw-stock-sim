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
