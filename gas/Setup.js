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
