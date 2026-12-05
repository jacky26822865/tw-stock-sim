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

  /* ---------- 模擬盤後公開資料（三大法人、資券、集保、財報…），格式仿照真實資料集 ---------- */
  function stocksOf(mk) { return UNIVERSE.filter(function (x) { return x[2] === mk && !/^00/.test(x[0]); }); }
  function rnd(seed) { return rng(hash(seed)); }
  function afterHoursSim(u) {
    var today = ymdOf(new Date());
    var m;
    if ((m = u.match(/fund\/T86\?.*date=(\d{8})/))) {
      var dow = new Date(Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8))).getUTCDay();
      if (dow === 0 || dow === 6 || m[1] > today) return { stat: '很抱歉，沒有符合條件的資料!' };
      return { stat: 'OK', fields: ['證券代號', '證券名稱', '外陸資買進股數(不含外資自營商)', '外陸資賣出股數(不含外資自營商)', '外陸資買賣超股數(不含外資自營商)',
        '外資自營商買進股數', '外資自營商賣出股數', '外資自營商買賣超股數', '投信買進股數', '投信賣出股數', '投信買賣超股數', '自營商買賣超股數',
        '自營商買進股數(自行買賣)', '自營商賣出股數(自行買賣)', '自營商買賣超股數(自行買賣)', '自營商買進股數(避險)', '自營商賣出股數(避險)', '自營商買賣超股數(避險)', '三大法人買賣超股數'],
      data: UNIVERSE.filter(function (x) { return x[2] === 'tse'; }).map(function (x) {
        var r = rnd('t86' + x[0] + m[1]), sc = 2000000 / Math.sqrt(x[3]);
        var f = Math.round(gauss(r) * sc), t = Math.round(gauss(r) * sc * 0.2), d = Math.round(gauss(r) * sc * 0.15);
        var c = function (v) { return v.toLocaleString('en-US'); };
        return [x[0], x[1], c(Math.abs(f) * 2), c(Math.abs(f) * 2 - f), c(f), '0', '0', '0', c(Math.abs(t) * 2), c(Math.abs(t) * 2 - t), c(t), c(d),
          '0', '0', '0', '0', '0', '0', c(f + t + d)];
      }) };
    }
    if ((m = u.match(/3itrade_hedge_result\.php.*d=(\d+)\/(\d+)\/(\d+)/))) {
      var ymd = (+m[1] + 1911) + m[2] + m[3];
      var dw = new Date(Date.UTC(+ymd.slice(0, 4), +m[2] - 1, +m[3])).getUTCDay();
      if (dw === 0 || dw === 6 || ymd > today) return { aaData: [] };
      return { aaData: stocksOf('otc').map(function (x) {
        var r = rnd('otc3' + x[0] + ymd), sc = 1500000 / Math.sqrt(x[3]);
        var f = Math.round(gauss(r) * sc), t = Math.round(gauss(r) * sc * 0.3), d = Math.round(gauss(r) * sc * 0.2);
        var row = [x[0], x[1]];
        for (var i = 2; i < 24; i++) row.push('0');
        row[10] = String(f); row[13] = String(t); row[22] = String(d); row[23] = String(f + t + d);
        return row;
      }) };
    }
    if (u.indexOf('MI_MARGN') >= 0 || u.indexOf('margin_balance') >= 0) {
      var otcM = u.indexOf('tpex') >= 0;
      return stocksOf(otcM ? 'otc' : 'tse').map(function (x) {
        var r = rnd('mg' + x[0] + today), bal = Math.round(30000 / Math.sqrt(x[3]) * (1 + r() * 3)), prev = Math.round(bal * (0.95 + r() * 0.1));
        var sb = Math.round(bal * r() * 0.1), sp = Math.round(sb * (0.9 + r() * 0.2));
        if (otcM) return { Date: '1151204', SecuritiesCompanyCode: x[0], CompanyName: x[1], MarginPurchaseBalancePreviousDay: String(prev), MarginPurchase: String(Math.round(bal * 0.05)),
          MarginSales: String(Math.round(bal * 0.04)), CashRedemption: '1', MarginPurchaseBalance: String(bal), MarginPurchaseQuota: String(bal * 20), ShortSaleBalancePreviousDay: String(sp),
          ShortSale: String(Math.round(sb * 0.12)), ShortConvering: String(Math.round(sb * 0.1)), StockRedemption: '0', ShortSaleBalance: String(sb), ShortSaleQuota: String(bal * 20), Offsetting: String(Math.round(sb * 0.05)), Note: '' };
        return { '股票代號': x[0], '股票名稱': x[1], '融資買進': String(Math.round(bal * 0.05)), '融資賣出': String(Math.round(bal * 0.04)), '融資現金償還': '3',
          '融資前日餘額': String(prev), '融資今日餘額': String(bal), '融資限額': String(bal * 20), '融券買進': String(Math.round(sb * 0.1)), '融券賣出': String(Math.round(sb * 0.12)),
          '融券現券償還': '0', '融券前日餘額': String(sp), '融券今日餘額': String(sb), '融券限額': String(bal * 20), '資券互抵': String(Math.round(sb * 0.05)), '註記': '' };
      });
    }
    if (u.indexOf('opendata.tdcc.com.tw') >= 0) {
      var lines = ['資料日期,證券代號,持股分級,人數,股數,占集保庫存數比例%'];
      var dd = today;
      UNIVERSE.forEach(function (x) {
        var r = rnd('tdcc' + x[0]), total = Math.round(8e9 / x[3] * (0.5 + r())), w = [], sum = 0;
        for (var lv = 1; lv <= 15; lv++) { var v = lv === 15 ? 6 + r() * 6 : lv >= 12 ? 0.3 + r() * 0.6 : 0.2 + r() * 0.5; w.push(v); sum += v; }
        var people = 0, ppl = [];
        w.forEach(function (v, i) {
          var sh = Math.round(total * v / sum);
          var avg = [500, 3000, 7500, 12500, 17500, 25000, 35000, 45000, 75000, 150000, 300000, 500000, 700000, 900000, 5e6][i];
          var n = Math.max(1, Math.round(sh / avg)); people += n;
          ppl.push([i + 1, n, sh, (v / sum * 100).toFixed(2)]);
        });
        ppl.forEach(function (p) { lines.push([dd, x[0], p[0], p[1], p[2], p[3]].join(',')); });
        lines.push([dd, x[0], 17, people, total, '100.00'].join(','));
      });
      return lines.join('\n');
    }
    if (u.indexOf('t187ap11_') >= 0) {
      var titles = ['董事長', '董事', '董事', '獨立董事', '總經理', '副總經理'];
      var isO = u.indexOf('_O') >= 0;
      var list = stocksOf(isO ? 'otc' : 'tse').reduce(function (acc, x) {
        var r = rnd('dir' + x[0]);
        titles.forEach(function (t, i) {
          var sh = Math.round(r() * 5e7 / Math.sqrt(x[3]));
          acc.push({ '資料年月': '11511', '公司代號': x[0], '公司名稱': x[1], '職稱': t, '姓名': t === '獨立董事' ? '獨立董事' + i : ['王', '林', '陳', '張', '李', '吳'][i] + '○○',
            '目前持股': String(sh), '設質股數': String(i === 1 ? Math.round(sh * 0.2) : 0), '設質股數佔持股比例': i === 1 ? '20.00%' : '0.00%' });
        });
        return acc;
      }, []);
      if (isO) return list;
      // 上市的這個端點實際上回 CSV
      var hd = ['資料年月', '公司代號', '公司名稱', '職稱', '姓名', '目前持股', '設質股數', '設質股數佔持股比例'];
      return [hd.join(',')].concat(list.map(function (o) { return hd.map(function (h) { return '"' + String(o[h]).replace(/"/g, '""') + '"'; }).join(','); })).join('\r\n') + '\r\n';
    }
    if (u.indexOf('t187ap05_') >= 0) {
      return stocksOf(u.indexOf('_O') >= 0 ? 'otc' : 'tse').map(function (x) {
        var r = rnd('rev' + x[0]), rev = Math.round(5e9 / x[3] * x[3] / 50 * (0.5 + r())), mom = (r() - 0.45) * 30, yoy = (r() - 0.35) * 50;
        return { '出表日期': '1151205', '資料年月': '115/11', '公司代號': x[0], '公司名稱': x[1], '產業別': INDUSTRY_OF[x[0]] || '24',
          '營業收入-當月營收': String(rev), '營業收入-上月營收': String(Math.round(rev / (1 + mom / 100))), '營業收入-去年當月營收': String(Math.round(rev / (1 + yoy / 100))),
          '營業收入-上月比較增減(%)': mom.toFixed(2), '營業收入-去年同月增減(%)': yoy.toFixed(2),
          '累計營業收入-當月累計營收': String(rev * 11), '累計營業收入-去年累計營收': String(Math.round(rev * 11 / (1 + yoy / 120))), '累計營業收入-前期比較增減(%)': (yoy / 1.2).toFixed(2) };
      });
    }
    if (u.indexOf('t187ap06_') >= 0) {
      if (!/_ci$/.test(u)) return [];
      return stocksOf(u.indexOf('_O_') >= 0 ? 'otc' : 'tse').map(function (x) {
        var r = rnd('eps' + x[0]), rev = Math.round(x[3] * 4e5 * (0.5 + r()));
        var gm = 0.2 + r() * 0.4, om = gm * (0.3 + r() * 0.5), nm = om * 0.8;
        var head = u.indexOf('_O_') >= 0 ? { Date: '1151110', Year: '115', Season: '3', SecuritiesCompanyCode: x[0], CompanyName: x[1] } : { '出表日期': '1151110', '年度': '115', '季別': '3', '公司代號': x[0], '公司名稱': x[1] };
        return Object.assign(head, { '營業收入': String(rev),
          '營業毛利（毛損）淨額': String(Math.round(rev * gm)), '營業利益（損失）': String(Math.round(rev * om)), '本期淨利（淨損）': String(Math.round(rev * nm)),
          '基本每股盈餘（元）': (x[3] * (0.02 + r() * 0.05)).toFixed(2) });
      });
    }
    if (u.indexOf('t187ap45_') >= 0 || u.indexOf('t187ap39_') >= 0) {
      return stocksOf(u.indexOf('_O') >= 0 ? 'otc' : 'tse').reduce(function (acc, x) {
        var r = rnd('div' + x[0]);
        [114, 113, 112].forEach(function (y) {
          acc.push({ '公司代號': x[0], '公司名稱': x[1], '股利年度': String(y), '股利所屬年(季)度': '年度', '期別': '1', '董事會（擬議）股利分派日': (y + 1) + '0312',
            '股東配發-股東配發之現金(股利)總金額(元)': '233391284730', '股東配發-股東配股總股數(股)': '0',
            '股東配發-盈餘分配之現金股利(元/股)': (x[3] * (0.015 + r() * 0.03)).toFixed(4), '股東配發-法定盈餘公積發放之現金(元/股)': '0',
            '股東配發-資本公積發放之現金(元/股)': '0', '股東配發-盈餘轉增資配股(元/股)': r() < 0.2 ? '0.5000' : '0' });
        });
        return acc;
      }, []);
    }
    if (u.indexOf('mopsfin_t187ap03_O') >= 0) {
      return stocksOf('otc').map(function (x) {
        var p = profileRow(x);
        return { Date: '1151204', SecuritiesCompanyCode: x[0], CompanyName: p['公司名稱'], CompanyAbbreviation: x[1], SecuritiesIndustryCode: p['產業別'], Chairman: p['董事長'], GeneralManager: p['總經理'],
          DateOfIncorporation: p['成立日期'], DateOfListing: p['上市日期'], 'Paidin.Capital.NTDollars': p['實收資本額'], IssueShares: p['已發行普通股數或TDR原股發行股數'],
          Address: p['住址'], WebAddress: p['網址'], Spokesman: p['發言人'], AccountingFirm: p['簽證會計師事務所'] };
      });
    }
    return undefined;
  }
  function profileRow(x) {
    var r = rnd('pf' + x[0]);
    return { '公司代號': x[0], '公司名稱': x[1] + '股份有限公司', '公司簡稱': x[1], '產業別': INDUSTRY_OF[x[0]] || '24', '董事長': '陳○○', '總經理': '林○○',
      '成立日期': String(1960 + Math.floor(r() * 50)) + '0315', '上市日期': String(1990 + Math.floor(r() * 30)) + '0901',
      '實收資本額': String(Math.round(r() * 3e11)), '已發行普通股數或TDR原股發行股數': String(Math.round(r() * 3e10)), '住址': '台北市示範路 1 號', '網址': 'https://example.com',
      '發言人': '張○○', '簽證會計師事務所': '示範聯合會計師事務所' };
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
        return Object.assign(profileRow(x), { '產業別': INDUSTRY_OF[x[0]] || '24' });
      });
    } else if (u.indexOf('STOCK_DAY_ALL') >= 0) {
      body = UNIVERSE.filter(function (x) { return x[2] === 'tse'; }).map(function (x) {
        var b = daily(x[0]); var last = b[b.length - 1];
        var pv = b[b.length - 2] || last;
        return { Code: x[0], Name: x[1], ClosingPrice: String(last[4]), Change: (last[4] >= pv[4] ? '+' : '') + (last[4] - pv[4]).toFixed(2),
          TradeVolume: String(last[5] * 1000), TradeValue: String(Math.round(last[5] * 1000 * last[4])) };
      });
    } else if (u.indexOf('tpex_mainboard_daily_close_quotes') >= 0) {
      body = UNIVERSE.filter(function (x) { return x[2] === 'otc'; }).map(function (x) {
        var b = daily(x[0]); var last = b[b.length - 1];
        var pv = b[b.length - 2] || last;
        return { SecuritiesCompanyCode: x[0], CompanyName: x[1], Close: String(last[4]), Change: (last[4] >= pv[4] ? '+' : '') + (last[4] - pv[4]).toFixed(2),
          TradingShares: String(last[5] * 1000), TransactionAmount: String(Math.round(last[5] * 1000 * last[4])) };
      });
    } else if ((body = afterHoursSim(u)) !== undefined) {
      if (typeof body === 'string') { var txt = body; return { getResponseCode: function () { return 200; }, getContentText: function () { return txt; } }; }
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
