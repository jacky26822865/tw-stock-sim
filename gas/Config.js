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
