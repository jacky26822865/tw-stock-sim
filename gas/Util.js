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
