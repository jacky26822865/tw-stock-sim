/**
 * 前端設定
 * API_URL：Apps Script 部署後拿到的「網頁應用程式網址」（https://script.google.com/macros/s/.../exec）
 * 留空 = 示範模式：資料存在瀏覽器裡、行情是模擬的，方便先看畫面。
 */
window.APP_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbwofB0PxaHcDtdlBJhkdJVTyzNnrgDSOg8kqyq5PjLfo6torznHU2afmTkQ3uDuQCZF/exec',
  POLL_OPEN_SEC: 10,     // 盤中多久更新一次報價
  POLL_CLOSED_SEC: 60    // 收盤後多久更新一次
};
