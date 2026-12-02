/** 輕量 Canvas 圖表：日 K 線（含均線、成交量、十字線）與資產走勢線 */
(function () {
  'use strict';
  var C = {
    up: '#f6465d', down: '#0ecb81', flat: '#c9ced6', grid: 'rgba(255,255,255,0.06)', axis: '#7d8694',
    ma5: '#f5a623', ma20: '#4da3ff', ma60: '#c77dff', cross: 'rgba(255,255,255,0.45)', bg: '#0f1217',
    base: 'rgba(255,255,255,0.18)', base2: 'rgba(255,255,255,0.35)', tipBg: '#2b313c', tipFg: '#fff'
  };
  var DARK = Object.assign({}, C);
  var LIGHT = { up: '#e0283f', down: '#0a9f63', flat: '#4a5260', grid: 'rgba(0,0,0,0.07)', axis: '#7a828f', cross: 'rgba(0,0,0,0.4)', bg: '#ffffff',
    base: 'rgba(0,0,0,0.22)', base2: 'rgba(0,0,0,0.35)', tipBg: '#14171c', tipFg: '#fff' };
  function setTheme(light) { Object.assign(C, DARK, light ? LIGHT : {}); }

  function setup(canvas) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }

  function ma(bars, n) {
    var out = [], sum = 0;
    for (var i = 0; i < bars.length; i++) {
      sum += bars[i][4];
      if (i >= n) sum -= bars[i - n][4];
      out.push(i >= n - 1 ? sum / n : null);
    }
    return out;
  }

  function fmt(v) {
    if (v >= 1000) return v.toFixed(0);
    if (v >= 100) return v.toFixed(1);
    return v.toFixed(2);
  }

  function niceTicks(lo, hi, count) {
    var span = hi - lo || 1;
    var step = Math.pow(10, Math.floor(Math.log10(span / count)));
    var err = span / count / step;
    if (err >= 7.5) step *= 10; else if (err >= 3.5) step *= 5; else if (err >= 1.5) step *= 2;
    var out = [];
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
    return out;
  }

  /**
   * opts: { bars, visible, onHover(bar|null, ma) }
   * bars: [[YYYYMMDD, o, h, l, c, vol], ...]
   */
  function Candle(canvas, opts) {
    this.canvas = canvas;
    this.opts = opts || {};
    this.hover = -1;
    var self = this;
    function pos(e) {
      var r = canvas.getBoundingClientRect();
      var x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
      self.hoverAt(x);
    }
    canvas.addEventListener('mousemove', pos);
    canvas.addEventListener('touchstart', pos, { passive: true });
    canvas.addEventListener('touchmove', function (e) { pos(e); e.preventDefault(); }, { passive: false });
    canvas.addEventListener('mouseleave', function () { self.hover = -1; self.draw(); });
    canvas.addEventListener('touchend', function () { self.hover = -1; self.draw(); });
  }

  Candle.prototype.setData = function (bars, visible) {
    this.bars = bars || [];
    this.visible = visible || 60;
    this.ma5 = ma(this.bars, 5); this.ma20 = ma(this.bars, 20); this.ma60 = ma(this.bars, 60);
    this.hover = -1;
    this.draw();
  };

  Candle.prototype.hoverAt = function (x) {
    if (!this.layout) return;
    var L = this.layout;
    var i = Math.floor((x - L.left) / L.slot);
    i = Math.max(0, Math.min(L.n - 1, i));
    this.hover = L.start + i;
    this.draw();
  };

  Candle.prototype.draw = function () {
    var s = setup(this.canvas), ctx = s.ctx, w = s.w, h = s.h;
    var bars = this.bars || [];
    if (!bars.length) {
      ctx.fillStyle = C.axis; ctx.font = '13px system-ui'; ctx.textAlign = 'center';
      ctx.fillText('暫無 K 線資料', w / 2, h / 2);
      return;
    }
    var n = Math.min(this.visible, bars.length);
    var start = bars.length - n;
    var right = 46, left = 4, top = 8;
    var volH = Math.round(h * 0.2), gap = 16;
    var priceH = h - volH - gap - top - 14;
    var slot = (w - left - right) / n;
    var bodyW = Math.max(1, Math.min(10, slot * 0.68));
    var lo = Infinity, hi = -Infinity, vmax = 0;
    for (var i = start; i < bars.length; i++) {
      lo = Math.min(lo, bars[i][3]); hi = Math.max(hi, bars[i][2]); vmax = Math.max(vmax, bars[i][5]);
      [this.ma5[i], this.ma20[i], this.ma60[i]].forEach(function (m) { if (m) { lo = Math.min(lo, m); hi = Math.max(hi, m); } });
    }
    var pad = (hi - lo) * 0.06 || hi * 0.01;
    lo -= pad; hi += pad;
    var y = function (v) { return top + (hi - v) / (hi - lo) * priceH; };
    var volTop = top + priceH + gap;
    var vy = function (v) { return volTop + volH - (v / (vmax || 1)) * volH; };
    this.layout = { left: left, slot: slot, n: n, start: start };

    // 格線與價格刻度
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    niceTicks(lo, hi, 4).forEach(function (v) {
      var yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(w - right, yy); ctx.stroke();
      ctx.fillStyle = C.axis; ctx.fillText(fmt(v), w - right + 4, yy);
    });
    ctx.strokeStyle = C.grid;
    ctx.beginPath(); ctx.moveTo(left, volTop - gap / 2 + 0.5); ctx.lineTo(w - right, volTop - gap / 2 + 0.5); ctx.stroke();

    // 日期刻度（每月第一根）
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    var lastMonth = '';
    for (i = start; i < bars.length; i++) {
      var mo = bars[i][0].slice(4, 6);
      if (mo !== lastMonth && i > start + 2) {
        var xx = left + (i - start + 0.5) * slot;
        ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(Math.round(xx) + 0.5, top); ctx.lineTo(Math.round(xx) + 0.5, volTop + volH); ctx.stroke();
        ctx.fillStyle = C.axis; ctx.fillText(+mo + '月', xx, top + priceH + 2);
      }
      lastMonth = mo;
    }

    // K 棒與量
    for (i = start; i < bars.length; i++) {
      var b = bars[i];
      var cx = left + (i - start + 0.5) * slot;
      var prevC = i > 0 ? bars[i - 1][4] : b[1];
      var col = b[4] > b[1] ? C.up : b[4] < b[1] ? C.down : (b[4] >= prevC ? C.up : C.down);
      ctx.strokeStyle = col; ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, y(b[2])); ctx.lineTo(Math.round(cx) + 0.5, y(b[3])); ctx.stroke();
      var y1 = y(Math.max(b[1], b[4])), y2 = y(Math.min(b[1], b[4]));
      ctx.fillRect(cx - bodyW / 2, y1, bodyW, Math.max(1, y2 - y1));
      ctx.globalAlpha = 0.55;
      ctx.fillRect(cx - bodyW / 2, vy(b[5]), bodyW, volTop + volH - vy(b[5]));
      ctx.globalAlpha = 1;
    }

    // 均線
    var self = this;
    [[this.ma5, C.ma5], [this.ma20, C.ma20], [this.ma60, C.ma60]].forEach(function (pair) {
      ctx.strokeStyle = pair[1]; ctx.lineWidth = 1.2; ctx.beginPath();
      var started = false;
      for (var k = start; k < bars.length; k++) {
        var m = pair[0][k];
        if (m == null) continue;
        var px = left + (k - start + 0.5) * slot, py = y(m);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      }
      ctx.stroke(); ctx.lineWidth = 1;
    });

    // 十字線
    var hi2 = this.hover >= 0 ? this.hover : bars.length - 1;
    if (this.hover >= 0) {
      var hb = bars[this.hover];
      var hx = Math.round(left + (this.hover - start + 0.5) * slot) + 0.5;
      var hy = Math.round(y(hb[4])) + 0.5;
      ctx.strokeStyle = C.cross; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(hx, top); ctx.lineTo(hx, volTop + volH); ctx.moveTo(left, hy); ctx.lineTo(w - right, hy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.tipBg; ctx.fillRect(w - right, hy - 8, right, 16);
      ctx.fillStyle = C.tipFg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(fmt(hb[4]), w - right + 4, hy);
    }
    if (this.opts.onHover) {
      this.opts.onHover(bars[hi2], { ma5: self.ma5[hi2], ma20: self.ma20[hi2], ma60: self.ma60[hi2] }, hi2 > 0 ? bars[hi2 - 1][4] : null);
    }
  };

  /** 資產走勢（面積線） */
  function drawLine(canvas, points, baseline) {
    var s = setup(canvas), ctx = s.ctx, w = s.w, h = s.h;
    if (!points || points.length < 2) {
      ctx.fillStyle = C.axis; ctx.font = '12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('交易幾天後就會出現資產走勢', w / 2, h / 2);
      return;
    }
    var vals = points.map(function (p) { return p[1]; });
    var lo = Math.min.apply(null, vals.concat([baseline])), hi = Math.max.apply(null, vals.concat([baseline]));
    var pad = (hi - lo) * 0.12 || hi * 0.01;
    lo -= pad; hi += pad;
    var x = function (i) { return 6 + i / (points.length - 1) * (w - 12); };
    var y = function (v) { return 6 + (hi - v) / (hi - lo) * (h - 12); };
    var last = vals[vals.length - 1];
    var col = last >= baseline ? C.up : C.down;
    ctx.strokeStyle = C.base; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(0, Math.round(y(baseline)) + 0.5); ctx.lineTo(w, Math.round(y(baseline)) + 0.5); ctx.stroke();
    ctx.setLineDash([]);
    var grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, col === C.up ? 'rgba(246,70,93,0.35)' : 'rgba(14,203,129,0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.beginPath();
    points.forEach(function (p, i) { if (i) ctx.lineTo(x(i), y(p[1])); else ctx.moveTo(x(i), y(p[1])); });
    ctx.lineTo(x(points.length - 1), h); ctx.lineTo(x(0), h); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath();
    points.forEach(function (p, i) { if (i) ctx.lineTo(x(i), y(p[1])); else ctx.moveTo(x(i), y(p[1])); });
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x(points.length - 1), y(last), 3.5, 0, Math.PI * 2); ctx.fill();
  }

  /** 當日走勢：data = { points: [[HHMM, 價, 累計量]], prevClose, limitUp, limitDown } */
  function drawIntraday(canvas, data) {
    var s = setup(canvas), ctx = s.ctx, w = s.w, h = s.h;
    var pts = (data && data.points) || [];
    var prev = data && data.prevClose;
    if (!pts.length || !prev) {
      ctx.fillStyle = C.axis; ctx.font = '13px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(data ? '今天還沒有走勢資料（開盤後每分鐘記錄一次）' : '載入中…', w / 2, h / 2);
      return;
    }
    var mins = function (hhmm) { return Math.floor(hhmm / 100) * 60 + hhmm % 100; };
    var t0 = Math.min(540, mins(pts[0][0])), t1 = Math.max(810, mins(pts[pts.length - 1][0]));
    var right = 46, left = 4, top = 10, volH = Math.round(h * 0.18), gap = 18;
    var priceH = h - volH - gap - top - 4;
    var lo = prev, hi = prev, vmax = 1;
    var vols = pts.map(function (p, i) { return Math.max(0, p[2] - (i ? pts[i - 1][2] : p[2])); });
    pts.forEach(function (p, i) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); vmax = Math.max(vmax, vols[i]); });
    // 以昨收為中心上下對稱，看得出漲跌幅
    var span = Math.max(hi - prev, prev - lo, prev * 0.005) * 1.15;
    lo = prev - span; hi = prev + span;
    var x = function (hhmm) { return left + (mins(hhmm) - t0) / (t1 - t0 || 1) * (w - left - right); };
    var y = function (v) { return top + (hi - v) / (hi - lo) * priceH; };
    var volTop = top + priceH + gap;

    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    [hi, prev + span / 2, prev, prev - span / 2, lo].forEach(function (v, i) {
      var yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = C.grid; ctx.setLineDash(i === 2 ? [4, 4] : []);
      if (i === 2) ctx.strokeStyle = C.base2;
      ctx.beginPath(); ctx.moveTo(left, yy); ctx.lineTo(w - right, yy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = v > prev + 1e-9 ? C.up : v < prev - 1e-9 ? C.down : C.axis;
      ctx.fillText(((v - prev) / prev * 100).toFixed(1) + '%', w - right + 4, yy);
    });
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = C.axis;
    [900, 1000, 1100, 1200, 1300].forEach(function (t) {
      if (mins(t) < t0 || mins(t) > t1) return;
      var xx = Math.round(x(t)) + 0.5;
      ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, volTop + volH); ctx.stroke();
      ctx.fillText((t / 100) + ':00', xx, top + priceH + 3);
    });
    var last = pts[pts.length - 1][1];
    var col = last > prev ? C.up : last < prev ? C.down : C.flat;
    var grad = ctx.createLinearGradient(0, top, 0, top + priceH);
    grad.addColorStop(0, last >= prev ? 'rgba(246,70,93,0.28)' : 'rgba(14,203,129,0.05)');
    grad.addColorStop(1, last >= prev ? 'rgba(246,70,93,0.02)' : 'rgba(14,203,129,0.28)');
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i) ctx.lineTo(x(p[0]), y(p[1])); else ctx.moveTo(x(p[0]), y(p[1])); });
    ctx.lineTo(x(pts[pts.length - 1][0]), y(prev)); ctx.lineTo(x(pts[0][0]), y(prev)); ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();
    ctx.beginPath();
    pts.forEach(function (p, i) { if (i) ctx.lineTo(x(p[0]), y(p[1])); else ctx.moveTo(x(p[0]), y(p[1])); });
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.stroke(); ctx.lineWidth = 1;
    var lx = x(pts[pts.length - 1][0]), ly = y(last);
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(lx, ly, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(lx, ly, 7, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    var bw = Math.max(1, (w - left - right) / (t1 - t0) * 0.7);
    pts.forEach(function (p, i) {
      if (!vols[i]) return;
      var c2 = i && p[1] < pts[i - 1][1] ? C.down : C.up;
      ctx.fillStyle = c2; ctx.globalAlpha = 0.55;
      var vh = vols[i] / vmax * volH;
      ctx.fillRect(x(p[0]) - bw / 2, volTop + volH - vh, bw, vh);
    });
    ctx.globalAlpha = 1;
  }

  window.Charts = { Candle: Candle, drawLine: drawLine, drawIntraday: drawIntraday, colors: C, setTheme: setTheme };
})();
