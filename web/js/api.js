/**
 * API 用戶端
 * - 正式模式：POST 到 Apps Script Web App（text/plain 避免 CORS 預檢）
 * - 示範模式：在瀏覽器裡直接跑 gas/ 的後端程式（gas-sim.js 模擬試算表與行情）
 */
(function () {
  'use strict';
  var cfg = window.APP_CONFIG || {};
  var params = new URLSearchParams(location.search);
  var demo = params.has('demo') || !cfg.API_URL;
  var GAS_FILES = ['Config.js', 'Util.js', 'Db.js', 'Market.js', 'Trade.js', 'Api.js', 'Social.js', 'After.js', 'Setup.js'];
  var DEMO_KEY = 'twsim-demo-db-v1';
  var ready = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('載入失敗：' + src)); };
      document.head.appendChild(s);
    });
  }

  function initDemo() {
    return loadScript('js/gas-sim.js').then(function () {
      var saver = debounce(function (store) { try { localStorage.setItem(DEMO_KEY, JSON.stringify(store)); } catch (e) { /* 滿了就算了 */ } }, 200);
      // 關閉或重新整理頁面前，把還沒寫進去的示範資料存好
      window.addEventListener('pagehide', saver.flush);
      document.addEventListener('visibilitychange', function () { if (document.hidden) saver.flush(); });
      var env = window.GasSim.createEnv({
        load: function () { try { return JSON.parse(localStorage.getItem(DEMO_KEY)); } catch (e) { return null; } },
        save: saver
      });
      env._store.props.ALWAYS_OPEN = 'true';
      env._seedIntraday();
      Object.keys(env).forEach(function (k) { if (k.charAt(0) !== '_') window[k] = env[k]; });
      return GAS_FILES.reduce(function (p, f) { return p.then(function () { return loadScript('gas/' + f); }); }, Promise.resolve());
    }).then(function () {
      var stocks = window.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Stocks');
      if (!stocks || stocks.getLastRow() < 2) window.refreshStockList();
      var users = window.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Users');
      if (!users || users.getLastRow() < 2) seedBots();
      // 示範模式沒有 Apps Script 觸發器：在瀏覽器裡每 20 秒跑一次（撮合限價單、到價通知、斷頭檢查）
      setInterval(function () { try { window.onTick(); } catch (e) { console.warn(e); } }, 20000);
    });
  }

  /** 示範模式：放幾個虛擬玩家，排行榜才不會空空的 */
  function seedBots() {
    var bots = [['bot_ming', '存股阿明'], ['bot_hua', '當沖小華'], ['bot_ling', 'ETF 玲玲'], ['bot_kai', '航運凱哥'], ['bot_yu', '價值投資魚']];
    var picks = [['2330', 'BUY', 400], ['0050', 'BUY', 900], ['00878', 'BUY', 999], ['2603', 'BUY', 1000], ['2317', 'BUY', 2000],
      ['2454', 'BUY', 300], ['2881', 'BUY', 3000], ['0056', 'BUY', 5000], ['2609', 'BUY', 4000], ['2412', 'BUY', 2000]];
    var post = function (b) { return JSON.parse(window.doPost({ postData: { contents: JSON.stringify(b) } }).getContent()); };
    bots.forEach(function (b, i) {
      var r = post({ action: 'register', username: b[0], password: 'demo-bot-' + i, displayName: b[1] });
      if (!r.ok) return;
      [picks[i * 2], picks[i * 2 + 1]].forEach(function (p) {
        post({ action: 'order', token: r.data.token, symbol: p[0], side: p[1], type: 'MARKET', shares: p[2] });
      });
      // 假裝他們已經賺賠了一些：調整現金
      var sh = window.SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Users');
      var vals = sh.getDataRange().getValues();
      var cashCol = vals[0].indexOf('cash');
      for (var row = 1; row < vals.length; row++) {
        if (vals[row][1] === b[0]) {
          sh.getRange(row + 1, cashCol + 1, 1, 1).setValues([[vals[row][cashCol] + [86000, -42000, 23500, 131000, -8800][i]]]);
        }
      }
    });
  }

  function debounce(fn, ms) {
    var t = null, lastArg, pending = false;
    var d = function (a) { lastArg = a; pending = true; clearTimeout(t); t = setTimeout(d.flush, ms); };
    d.flush = function () { clearTimeout(t); if (pending) { pending = false; fn(lastArg); } };
    return d;
  }

  function call(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
    var token = localStorage.getItem('twsim-token');
    if (token && !body.token) body.token = token;
    if (!ready) ready = demo ? initDemo() : Promise.resolve();
    return ready.then(function () {
      if (demo) {
        return new Promise(function (resolve) {
          setTimeout(function () {
            resolve(JSON.parse(window.doPost({ postData: { contents: JSON.stringify(body) } }).getContent()));
          }, 120 + Math.random() * 120);
        });
      }
      return fetch(cfg.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow'
      }).then(function (r) {
        if (!r.ok) throw new Error('伺服器回應 ' + r.status);
        return r.json();
      });
    }).then(function (res) {
      if (!res || !res.ok) {
        var err = new Error((res && res.error) || '發生錯誤');
        err.code = res && res.code;
        throw err;
      }
      return res.data;
    });
  }

  window.Api = {
    demo: demo,
    call: call,
    resetDemo: function () { localStorage.removeItem(DEMO_KEY); localStorage.removeItem('twsim-token'); location.reload(); }
  };
})();
