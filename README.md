# 台股模擬交易 App

給新手練習投資用的台股模擬交易平台。每個人註冊後拿到 **1,000,000 虛擬幣**，跟著證交所的真實行情買賣，開盤就能參與，完全不用真錢。

整套都是免費服務：

| 角色 | 用什麼 |
| --- | --- |
| 資料庫 | Google 試算表（使用者、庫存、委託、報價各一個分頁） |
| 後端 API | Google Apps Script 網頁應用程式（`doPost`，下單用 `LockService` 鎖住） |
| 行情 | 證交所 / 櫃買中心公開資料，盤中每分鐘由觸發器更新 |
| 前端 | 純 HTML/CSS/JS，放在 GitHub Pages，手機可「加到主畫面」 |
| 版本管理 | 這個 GitHub repo；後端可用 clasp + GitHub Actions 自動推送 |

👉 **架設步驟請看 [docs/SETUP.md](docs/SETUP.md)**（繁體中文、一步一步）。

## 畫面

| 自選股 | 個股走勢 + 基本資料 | 融資下單 + 交易日記 | 庫存（含融資融券） |
| --- | --- | --- | --- |
| ![](docs/screenshots/01-watchlist.png) | ![](docs/screenshots/02-stock-intraday.png) | ![](docs/screenshots/05-trade-margin.png) | ![](docs/screenshots/06-portfolio.png) |

| 交易日記 | 新手任務 | 排行榜 | 比賽模式 |
| --- | --- | --- | --- |
| ![](docs/screenshots/07-journal.png) | ![](docs/screenshots/08-missions.png) | ![](docs/screenshots/11-rank.png) | ![](docs/screenshots/13-contest.png) |

> 截圖是「示範模式」的模擬行情。接上 Apps Script 後就是證交所的真實報價。

## 功能

**看盤**
- 自選股（盤中價格跳動會閃爍）、加權 / 櫃買指數
- 個股頁：**當日走勢圖**（每分鐘一點）、日 K 線（MA5 / MA20 / MA60、成交量、十字線）、最佳五檔
- **個股基本資料**：產業別、本益比、殖利率、股價淨值比、近 3 月 / 近 1 年漲跌、一年高低點

**交易**
- 限價 / 市價、整股 / 零股、跳動點與漲跌停檢查、預約單（收盤後下單隔天撮合）
- 手續費 0.1425%（可設折扣）、證交稅（股票 0.3%、ETF 0.1%、**現股當沖自動減半 0.15%**）
- **融資**：自備 4 成、借 6 成、按天計息（年利率 6.45%）
- **融券**：9 成保證金、借券費 0.08%、回補時結算
- **維持率**：低於 130% 警告、低於 120% **強制平倉（斷頭）**

**學習**
- **交易日記**：下單時寫理由；賣出時自動帶出當初的買進理由、持有天數、勝率統計；可以事後補寫
- **新手任務**：12 個任務徽章（第一筆交易、零股、限價單、分散投資、長期持有…），完成時跳出通知
- **名詞小百科**：畫面上有虛線底線的字都能點開看說明（本益比、融資、維持率…共 24 個名詞）

**社群**
- **排行榜**：點名字可以看對方的持股比例與最近交易（只公開比例，不公開金額）
- **比賽模式**：建立比賽取得 6 碼代碼或邀請連結，報酬率從加入時起算；比賽期間不能重置帳戶

**通知**
- **到價通知**：漲到 / 跌到指定價格時，App 內跳通知，有填 Email 會寄信
- **錯誤通知**：盤中證交所連續抓不到資料時，寄信給管理者（一天最多一封）

**其他**：帳號密碼登入（加鹽雜湊）、多裝置登入、一鍵重置帳戶、可加到手機主畫面（PWA）、示範模式（沒接後端也能玩）

台灣習慣的**紅漲綠跌**，深色、資訊密集的看盤介面，手機優先設計。

## 專案結構

```
gas/            Apps Script 後端（clasp 的 rootDir）
  Config.js     參數：起始資金、手續費、稅率、交易時間…
  Util.js       台北時間、跳動點、漲跌停、手續費、SHA-256
  Db.js         試算表資料層
  Market.js     報價（mis.twse.com.tw）、股票清單、K 線、開盤判斷
  Trade.js      下單、撮合、刪單、失效
  Api.js        doGet / doPost 路由、帳號、庫存、排行榜
  Social.js     新手任務、到價通知、比賽模式、玩家持股
  Setup.js      初始化、觸發器、錯誤通知、試算表選單
dist/
  apps-script-all-in-one.js   ← gas/ 全部合併成一個檔，手動貼到 Apps Script 用
web/            前端（部署到 GitHub Pages）
  config.js     ← 填 Apps Script 網址的地方
  js/app.js     畫面與互動
  js/chart.js   K 線與資產走勢圖
  js/api.js     API 用戶端（含示範模式）
  js/glossary.js 名詞小百科
  js/gas-sim.js 示範模式 / 測試用的假 Apps Script 環境與模擬行情
tests/          後端單元測試（Node）、端對端測試（Playwright）
scripts/        組出網站的腳本
```

## 開發

```bash
npm test          # 後端單元測試（用 gas-sim 在 Node 跑 gas/ 的程式）
npm run bundle    # 改了 gas/ 之後，重新產生 dist/ 的合併檔
npm run serve     # 在 http://localhost:8765 用示範模式開啟
npm run e2e       # 端對端測試（需要先 npm run serve，並已安裝 playwright）
```

## 限制

- 試算表適合幾十到幾百人一起用；人更多建議換成 Firebase / Supabase
- Apps Script 每個請求約 1–2 秒，所以畫面是每 10 秒更新一次，不是逐筆即時
- Apps Script 有每日配額（觸發器總執行時間、網路請求次數），一般班級或社團規模用不完
- 證交所即時資料約有 5 秒延遲；若證交所暫時擋掉請求，會改用前一日收盤價
- 本專案只供學習，不構成投資建議
