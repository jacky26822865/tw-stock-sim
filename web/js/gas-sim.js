/**
 * Apps Script 模擬環境：讓 gas/ 的後端程式在瀏覽器（示範模式）或 Node（測試）裡直接執行。
 * - 試算表 → 存在 localStorage（瀏覽器）或記憶體（Node）
 * - UrlFetchApp → 模擬的台股行情（隨機漫步，同一時間點每次結果一樣）
 * 正式上線時完全不會用到這個檔案。
 */
(function (root) {
  'use strict';

  /* ---------------- 亂數 ---------------- */
  function hash(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  }
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) { var u = r() || 1e-9, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  /* ---------------- 模擬市場 ---------------- */
  // 示範用的股票與大約價位（僅供示範，非真實行情）
  var UNIVERSE = [
    ['2330', '台積電', 'tse', 1050], ['2317', '鴻海', 'tse', 210], ['2454', '聯發科', 'tse', 1350], ['2308', '台達電', 'tse', 620],
    ['2382', '廣達', 'tse', 290], ['2412', '中華電', 'tse', 128], ['2881', '富邦金', 'tse', 88], ['2882', '國泰金', 'tse', 66],
    ['2891', '中信金', 'tse', 41], ['2886', '兆豐金', 'tse', 42], ['2884', '玉山金', 'tse', 30.5], ['2303', '聯電', 'tse', 48],
    ['2603', '長榮', 'tse', 205], ['2609', '陽明', 'tse', 70], ['2615', '萬海', 'tse', 82], ['3008', '大立光', 'tse', 2400],
    ['3711', '日月光投控', 'tse', 160], ['2357', '華碩', 'tse', 560], ['2379', '瑞昱', 'tse', 520], ['3034', '聯詠', 'tse', 450],
    ['2002', '中鋼', 'tse', 21.5], ['1301', '台塑', 'tse', 42], ['1303', '南亞', 'tse', 38], ['2207', '和泰車', 'tse', 580],
    ['2912', '統一超', 'tse', 260], ['1216', '統一', 'tse', 78], ['2345', '智邦', 'tse', 780], ['3231', '緯創', 'tse', 115],
    ['2376', '技嘉', 'tse', 280], ['6669', '緯穎', 'tse', 2600], ['3661', '世芯-KY', 'tse', 3100], ['2327', '國巨', 'tse', 560],
    ['0050', '元大台灣50', 'tse', 195], ['0056', '元大高股息', 'tse', 36.5], ['00878', '國泰永續高股息', 'tse', 21.8],
    ['00919', '群益台灣精選高息', 'tse', 22.4], ['006208', '富邦台50', 'tse', 112],
    ['6488', '環球晶', 'otc', 420], ['5347', '世界', 'otc', 105], ['3105', '穩懋', 'otc', 135], ['8069', '元太', 'otc', 230],
    ['6547', '高端疫苗', 'otc', 38], ['3529', '力旺', 'otc', 2100], ['5483', '中美晶', 'otc', 115]
  ];
  var INDUSTRY_OF = { '2330': '24', '2317': '31', '2454': '24', '2308': '28', '2382': '25', '2412': '27', '2881': '17', '2882': '17',
    '2891': '17', '2886': '17', '2884': '17', '2303': '24', '2603': '15', '2609': '15', '2615': '15', '3008': '26', '3711': '24',
    '2357': '25', '2379': '24', '3034': '24', '2002': '10', '1301': '03', '1303': '03', '2207': '12', '2912': '18', '1216': '02',
    '2345': '27', '3231': '25', '2376': '25', '6669': '25', '3661': '24', '2327': '28', '6488': '24', '5347': '24', '3105': '24',
    '8069': '26', '6547': '22', '3529': '24', '5483': '24' };
  var BY_CODE = {};
  UNIVERSE.forEach(function (u) { BY_CODE[u[0]] = { code: u[0], name: u[1], market: u[2], base: u[3] }; });
  BY_CODE.t00 = { code: 't00', name: '發行量加權股價指數', market: 'tse', base: 27500, index: true };
  BY_CODE.o00 = { code: 'o00', name: '櫃買指數', market: 'otc', base: 265, index: true };

  function tick(p) { return p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5; }
  function snap(p, isIndex) {
    if (isIndex) return Math.round(p * 100) / 100;
    var t = tick(p);
    return Math.round(Math.round(p / t) * t * 100) / 100;
  }
  function ymdOf(d) { var t = new Date(d.getTime() + 8 * 3600000); return '' + t.getUTCFullYear() + ('0' + (t.getUTCMonth() + 1)).slice(-2) + ('0' + t.getUTCDate()).slice(-2); }

  var dailyCache = {};
  /** 產生過去約 400 個交易日的日 K（含今天之前），確定性 */
  function daily(code) {
    if (dailyCache[code]) return dailyCache[code];
    var s = BY_CODE[code];
    var r = rng(hash('daily:' + code));
    var bars = [];
    var day = new Date(Date.now() - 560 * 86400000);
    var todayYmd = ymdOf(new Date());
    var close = s.base * (0.75 + r() * 0.3);
    var vol = s.index ? 0.009 : 0.018;
    while (true) {
      day = new Date(day.getTime() + 86400000);
      var ymd = ymdOf(day);
      if (ymd >= todayYmd) break;
      var dow = new Date(day.getTime() + 8 * 3600000).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      // 往 base 價位慢慢回歸，避免偏離太多
      var pull = Math.log(s.base / close) * 0.01;
      var ret = Math.max(-0.095, Math.min(0.095, pull + gauss(r) * vol));
      var open = close * (1 + gauss(r) * vol * 0.3);
      var c2 = close * (1 + ret);
      var hi = Math.max(open, c2) * (1 + Math.abs(gauss(r)) * vol * 0.4);
      var lo = Math.min(open, c2) * (1 - Math.abs(gauss(r)) * vol * 0.4);
      var v = Math.round((s.index ? 4000 : 20000 / Math.sqrt(s.base)) * 100 * (0.5 + r()));
      bars.push([ymd, snap(open, s.index), snap(hi, s.index), snap(lo, s.index), snap(c2, s.index), v]);
      close = c2;
    }
    dailyCache[code] = bars;
    return bars;
  }

  /** 今天盤中（以 10 秒為一格的隨機漫步） */
  var intraCache = {};
  function intraday(code) {
    var s = BY_CODE[code];
    var bars = daily(code);
    var prev = bars[bars.length - 1][4];
    var today = ymdOf(new Date());
    var key = code + today;
    var st = intraCache[key];
    if (!st) {
      var r0 = rng(hash('open:' + key));
      var o = prev * (1 + gauss(r0) * (s.index ? 0.003 : 0.008));
      st = intraCache[key] = { step: 0, logp: Math.log(o), hi: o, lo: o, open: o, vol: 0, r: rng(hash('intra:' + key)), series: [] };
    }
    var nowT = new Date(Date.now() + 8 * 3600000);
    var steps = Math.floor((nowT.getUTCHours() * 3600 + nowT.getUTCMinutes() * 60 + nowT.getUTCSeconds()) / 10);
    var sigma = s.index ? 0.00008 : 0.00022;
    while (st.step < steps) {
      st.logp += gauss(st.r) * sigma;
      var p = Math.exp(st.logp);
      var up = prev * 1.095, dn = prev * 0.905;
      if (p > up) { st.logp = Math.log(up); p = up; }
      if (p < dn) { st.logp = Math.log(dn); p = dn; }
      st.hi = Math.max(st.hi, p); st.lo = Math.min(st.lo, p);
      st.vol += Math.floor(st.r() * (s.index ? 30 : 60 / Math.sqrt(s.base) * 10)) + 1;
      st.step++;
      if (st.step % 6 === 0) {
        var mm = st.step / 6;
        st.series.push([Math.floor(mm / 60) * 100 + mm % 60, snap(p, s.index), st.vol]);
        if (st.series.length > 300) st.series.shift();
      }
    }
    var price = snap(Math.exp(st.logp), s.index);
    return {
      prev: prev, price: price, open: snap(st.open, s.index), high: snap(Math.max(st.hi, price), s.index),
      low: snap(Math.min(st.lo, price), s.index), vol: st.vol, date: today,
      time: ('0' + nowT.getUTCHours()).slice(-2) + ':' + ('0' + nowT.getUTCMinutes()).slice(-2) + ':' + ('0' + nowT.getUTCSeconds()).slice(-2)
    };
  }

  /** 模擬 Yahoo 分鐘線：過去幾天從日 K 推出 09:00–13:30 的路徑，今天用盤中隨機漫步 */
  function yahooChart(code, base) {
    var s = BY_CODE[code];
    var days = base === 1 ? 4 : 21;
    var bars = daily(code).slice(-days);
    var ts = [], O = [], H = [], L = [], Cl = [], V = [];
    function push(ymd, mins, o, h, l, c, v) {
      ts.push(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8), 1, mins) / 1000); // 09:00 台北 = 01:00 UTC
      O.push(o); H.push(h); L.push(l); Cl.push(c); V.push(v * 1000);
    }
    bars.forEach(function (b) {
      var r = rng(hash('min:' + code + b[0] + ':' + base));
      var n = Math.floor(270 / base), p = b[1];
      for (var i = 0; i < n; i++) {
        var left = n - i;
        var target = p + (b[4] - p) / left + gauss(r) * (b[2] - b[3]) * 0.08;
        target = Math.min(b[2], Math.max(b[3], target));
        var c = i === n - 1 ? b[4] : snap(target, s.index);
        var hi = snap(Math.min(b[2], Math.max(p, c) * (1 + Math.abs(gauss(r)) * 0.001)), s.index);
        var lo = snap(Math.max(b[3], Math.min(p, c) * (1 - Math.abs(gauss(r)) * 0.001)), s.index);
        push(b[0], i * base, p, hi, lo, c, Math.max(1, Math.round(b[5] / n * (0.4 + r() * 1.2))));
        p = c;
      }
    });
    // 今天：把盤中走勢最後 270 分鐘當成 09:00 起的分線
    var q = intraday(code), key = code + q.date, st = intraCache[key];
    var ser = st ? st.series.slice(-270) : [];
    for (var i = 0; i < ser.length; i += base) {
      var chunk = ser.slice(i, i + base), o = i > 0 ? ser[i - 1][1] : q.open;
      var hi = o, lo = o;
      chunk.forEach(function (x) { hi = Math.max(hi, x[1]); lo = Math.min(lo, x[1]); });
      var vol = chunk[chunk.length - 1][2] - (i > 0 ? ser[i - 1][2] : chunk[0][2]);
      push(q.date, i, o, hi, lo, chunk[chunk.length - 1][1], Math.max(0, vol));
    }
    return { chart: { result: [{ meta: { gmtoffset: 28800 }, timestamp: ts, indicators: { quote: [{ open: O, high: H, low: L, close: Cl, volume: V }] } }], error: null } };
  }

  function misMsg(code, ex) {
    var s = BY_CODE[code];
    if (!s || s.market !== ex) return null;
    var q = intraday(code);
    var t = s.index ? 0 : tick(q.price);
    var r = rng(hash('book:' + code + q.time));
    var asks = [], bids = [], av = [], bv = [];
    for (var i = 0; i < 5; i++) {
      if (!s.index) {
        asks.push((q.price + t * (i + 1)).toFixed(4)); av.push(Math.floor(r() * 300) + 1);
        bids.push((q.price - t * i).toFixed(4)); bv.push(Math.floor(r() * 300) + 1);
      }
    }
    return {
      c: code, n: s.name, ex: ex, z: q.price.toFixed(4), y: q.prev.toFixed(4), o: q.open.toFixed(4),
      h: q.high.toFixed(4), l: q.low.toFixed(4), v: String(s.index ? Math.round(q.vol * 10) : q.vol),
      a: asks.join('_') + (asks.length ? '_' : ''), f: av.join('_') + (av.length ? '_' : ''),
      b: bids.join('_') + (bids.length ? '_' : ''), g: bv.join('_') + (bv.length ? '_' : ''),
      d: q.date, t: q.time
    };
  }

  function roc(ymd) { return (+ymd.slice(0, 4) - 1911) + '/' + ymd.slice(4, 6) + '/' + ymd.slice(6, 8); }

  function simFetch(url) {
    var u = String(url);
    var body;
    if (u.indexOf('getStockInfo.jsp') >= 0) {
      var ch = decodeURIComponent((u.match(/ex_ch=([^&]+)/) || [])[1] || '').split('|');
      var msgs = [];
      ch.forEach(function (c) {
        var m = c.match(/^(tse|otc)_([0-9A-Za-z]+)\.tw$/);
        if (!m) return;
        var msg = misMsg(m[2], m[1]);
        if (msg) msgs.push(msg);
      });
      body = { msgArray: msgs, rtcode: '0000' };
    } else if (u.indexOf('BWIBBU_ALL') >= 0 || u.indexOf('peratio_analysis') >= 0) {
      var otcPe = u.indexOf('peratio_analysis') >= 0;
      body = UNIVERSE.filter(function (x) { return x[2] === (otcPe ? 'otc' : 'tse') && !/^00/.test(x[0]); }).map(function (x) {
        var r = rng(hash('pe:' + x[0]));
        var pe = (8 + r() * 30).toFixed(2), dy = (r() * 6).toFixed(2), pb = (0.8 + r() * 6).toFixed(2);
        return otcPe ? { SecuritiesCompanyCode: x[0], PriceEarningRatio: pe, YieldRatio: dy, PriceBookRatio: pb }
          : { Code: x[0], Name: x[1], PEratio: pe, DividendYield: dy, PBratio: pb };
      });
    } else if (u.indexOf('t187ap03_') >= 0) {
      var mk = u.indexOf('t187ap03_O') >= 0 ? 'otc' : 'tse';
      body = UNIVERSE.filter(function (x) { return x[2] === mk && !/^00/.test(x[0]); }).map(function (x) {
        return { '公司代號': x[0], '產業別': INDUSTRY_OF[x[0]] || '24' };
      });
    } else if (u.indexOf('STOCK_DAY_ALL') >= 0) {
      body = UNIVERSE.filter(function (x) { return x[2] === 'tse'; }).map(function (x) {
        var b = daily(x[0]); var last = b[b.length - 1];
        return { Code: x[0], Name: x[1], ClosingPrice: String(last[4]) };
      });
    } else if (u.indexOf('tpex_mainboard_daily_close_quotes') >= 0) {
      body = UNIVERSE.filter(function (x) { return x[2] === 'otc'; }).map(function (x) {
        var b = daily(x[0]); var last = b[b.length - 1];
        return { SecuritiesCompanyCode: x[0], CompanyName: x[1], Close: String(last[4]) };
      });
    } else if (u.indexOf('finance/chart/') >= 0) {
      var ym2 = u.match(/chart\/([0-9A-Z]+)\.TWO?\?interval=(\d+)m/);
      body = ym2 && BY_CODE[ym2[1]] ? yahooChart(ym2[1], +ym2[2]) : { chart: { result: null, error: { code: 'Not Found' } } };
    } else if (u.indexOf('STOCK_DAY') >= 0 || u.indexOf('tradingStock') >= 0) {
      var code = (u.match(/(?:stockNo|code)=([0-9A-Z]+)/) || [])[1];
      var dm = u.match(/date=(\d{4})\/?(\d{2})/);
      var ym = dm ? dm[1] + dm[2] : '';
      var rows = BY_CODE[code] ? daily(code).filter(function (b) { return b[0].slice(0, 6) === ym; }) : [];
      if (u.indexOf('tradingStock') >= 0) {
        body = { tables: [{ data: rows.map(function (b) { return [roc(b[0]), String(b[5]), '0', String(b[1]), String(b[2]), String(b[3]), String(b[4]), '0', '0']; }) }] };
      } else {
        body = { stat: rows.length ? 'OK' : '很抱歉，沒有符合條件的資料!', data: rows.map(function (b) { return [roc(b[0]), String(b[5] * 1000), '0', String(b[1]), String(b[2]), String(b[3]), String(b[4]), '0', '0']; }) };
      }
    } else {
      return { getResponseCode: function () { return 404; }, getContentText: function () { return ''; } };
    }
    var text = JSON.stringify(body);
    return { getResponseCode: function () { return 200; }, getContentText: function () { return text; } };
  }

  /* ---------------- 假的 Apps Script 服務 ---------------- */

  function createEnv(opts) {
    opts = opts || {};
    var store = opts.load ? opts.load() : null;
    if (!store) store = { sheets: {}, order: [], props: {} };
    var save = function () { if (opts.save) opts.save(store); };
    var cache = {};

    function coerce(v) {
      // 模擬試算表的自動轉型：'0050' 這種字串會被變成數字 50，除非前面有 '
      if (typeof v === 'string') {
        if (v.charAt(0) === "'") return v.slice(1);
        if (v !== '' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
      }
      return v;
    }

    function Sheet(name) { this.name = name; }
    Sheet.prototype = {
      data: function () { return store.sheets[this.name]; },
      getName: function () { return this.name; },
      getLastRow: function () {
        var d = this.data();
        for (var i = d.length - 1; i >= 0; i--) if (d[i].join('') !== '') return i + 1;
        return 0;
      },
      getLastColumn: function () {
        var w = 0;
        this.data().forEach(function (r) { for (var i = r.length - 1; i >= 0; i--) if (r[i] !== '') { w = Math.max(w, i + 1); break; } });
        return w;
      },
      getDataRange: function () {
        var self = this;
        return {
          getValues: function () {
            var n = self.getLastRow();
            var w = 0; self.data().forEach(function (r) { w = Math.max(w, r.length); });
            return self.data().slice(0, n).map(function (r) { var c = r.slice(); while (c.length < w) c.push(''); return c; });
          }
        };
      },
      getRange: function (row, col, nr, nc) {
        var self = this;
        nr = nr || 1; nc = nc || 1;
        return {
          setValues: function (vals) {
            if (vals.length !== nr) throw new Error('setValues 列數不符：' + vals.length + ' vs ' + nr);
            var d = self.data();
            for (var i = 0; i < nr; i++) {
              if (vals[i].length !== nc) throw new Error('setValues 欄數不符');
              while (d.length < row + i) d.push([]);
              var r = d[row + i - 1];
              for (var j = 0; j < nc; j++) { while (r.length < col + j) r.push(''); r[col + j - 1] = coerce(vals[i][j]); }
            }
            save();
          },
          getValues: function () {
            var d = self.data(), out = [];
            for (var i = 0; i < nr; i++) {
              var r = d[row + i - 1] || [], o = [];
              for (var j = 0; j < nc; j++) o.push(r[col + j - 1] === undefined ? '' : r[col + j - 1]);
              out.push(o);
            }
            return out;
          },
          clearContent: function () {
            var d = self.data();
            for (var i = 0; i < nr; i++) {
              var r = d[row + i - 1];
              if (r) for (var j = 0; j < nc; j++) r[col + j - 1] = '';
            }
            save();
          }
        };
      },
      appendRow: function (vals) {
        var d = this.data();
        var n = this.getLastRow();
        d.splice(n, d.length - n);
        d.push(vals.map(coerce));
        save();
      },
      deleteRow: function (r) { this.data().splice(r - 1, 1); save(); },
      setFrozenRows: function () {}
    };

    var spreadsheet = {
      getSheetByName: function (n) { return store.sheets[n] ? new Sheet(n) : null; },
      insertSheet: function (n) { store.sheets[n] = []; store.order.push(n); save(); return new Sheet(n); },
      getSheets: function () { return store.order.map(function (n) { return new Sheet(n); }); },
      deleteSheet: function (sh) { delete store.sheets[sh.name]; store.order = store.order.filter(function (x) { return x !== sh.name; }); save(); }
    };

    var env = {
      SpreadsheetApp: {
        getActiveSpreadsheet: function () { return spreadsheet; },
        openById: function () { return spreadsheet; },
        getUi: function () { throw new Error('no ui'); }
      },
      PropertiesService: {
        getScriptProperties: function () {
          return {
            getProperty: function (k) { return Object.prototype.hasOwnProperty.call(store.props, k) ? store.props[k] : null; },
            setProperty: function (k, v) { store.props[k] = String(v); save(); },
            deleteProperty: function (k) { delete store.props[k]; save(); }
          };
        }
      },
      CacheService: {
        getScriptCache: function () {
          return {
            get: function (k) { var c = cache[k]; return c && c.exp > Date.now() ? c.v : null; },
            put: function (k, v, sec) { cache[k] = { v: String(v), exp: Date.now() + (sec || 600) * 1000 }; },
            remove: function (k) { delete cache[k]; },
            getAll: function (keys) { var o = {}; keys.forEach(function (k) { var c = cache[k]; if (c && c.exp > Date.now()) o[k] = c.v; }); return o; },
            putAll: function (obj, sec) { Object.keys(obj).forEach(function (k) { cache[k] = { v: String(obj[k]), exp: Date.now() + (sec || 600) * 1000 }; }); }
          };
        }
      },
      LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
      Utilities: {
        getUuid: function () {
          if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
          return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
          });
        }
      },
      ContentService: {
        MimeType: { JSON: 'application/json' },
        createTextOutput: function (s) { return { setMimeType: function () { return this; }, getContent: function () { return s; } }; }
      },
      UrlFetchApp: { fetch: opts.fetch || simFetch },
      MailApp: { getRemainingDailyQuota: function () { return 100; }, sendEmail: function (to, subj) { env._mails.push({ to: to, subject: subj }); } },
      Session: { getEffectiveUser: function () { return { getEmail: function () { return 'admin@example.com'; } }; } },
      _mails: [],
      ScriptApp: { getProjectTriggers: function () { return []; }, newTrigger: function () { throw new Error('no triggers in sim'); } },
      _store: store,
      /** 示範模式：把模擬股票最近 4.5 小時的每分鐘價格先放進快取，走勢圖一打開就有線 */
      _seedIntraday: function () {
        UNIVERSE.forEach(function (u) {
          var q = intraday(u[0]);
          var st = intraCache[u[0] + q.date];
          if (st && st.series.length) cache['it_' + u[0] + '_' + q.date] = { v: JSON.stringify(st.series.slice(-270)), exp: Date.now() + 6 * 3600000 };
        });
      },
      _clearCache: function () { cache = {}; }
    };
    return env;
  }

  var api = { createEnv: createEnv, simFetch: simFetch, universe: UNIVERSE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GasSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
