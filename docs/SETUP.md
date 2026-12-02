# 架設教學

全程大約 20 分鐘，只需要一個 Google 帳號和這個 GitHub repo。

整體流程：

1. 建立 Google 試算表，把 `gas/` 的程式放進它的 Apps Script
2. 執行一次 `setup`，部署成網頁應用程式，拿到 API 網址
3. 把網址填進前端，開啟 GitHub Pages
4. 用手機打開網址、加到主畫面，完成

> 💡 想先看看畫面？只要做第 3 步（不填網址），網站就會以「示範模式」執行：行情是模擬的、資料存在你的瀏覽器裡。

---

## 第 1 步：建立試算表與 Apps Script

1. 到 [Google 試算表](https://sheets.google.com) 建立一個空白試算表，取名例如「模擬股市資料庫」。
2. 上方選單點 **擴充功能 → Apps Script**，會開啟一個新的編輯器分頁。
3. 左上角把專案名稱改成「模擬股市後端」。

接下來把程式放進去，二選一：

### 方法 A：手動複製（最簡單）

1. 打開 repo 裡的 [`dist/apps-script-all-in-one.js`](../dist/apps-script-all-in-one.js)（所有後端程式合併成的一個檔案），按右上角的複製按鈕。
2. 回到 Apps Script 編輯器，把預設的 `程式碼.gs` 內容**全部刪掉**，貼上剛剛複製的內容。
3. 左邊齒輪 **專案設定** → 勾選「**在編輯器中顯示『appsscript.json』資訊清單檔案**」。
4. 回到編輯器，打開 `appsscript.json`，用 repo 裡 `gas/appsscript.json` 的內容整個取代。
5. 按 💾 儲存。

### 方法 B：用 clasp 從電腦推上去（之後改程式比較方便）

```bash
npm install -g @google/clasp
clasp login                                   # 用瀏覽器登入 Google
# 先到 https://script.google.com/home/usersettings 打開「Google Apps Script API」
cp .clasp.json.example .clasp.json            # 把 scriptId 換成你的（專案設定 → 指令碼 ID）
clasp push                                    # 把 gas/ 推上去
```

## 第 2 步：初始化並部署

### 2-1 執行 setup

1. 編輯器上方的函式下拉選單選 **`setup`**，按 **▶ 執行**。
2. 第一次會要求授權：**審查權限 → 選你的帳號 → 進階 → 前往「模擬股市後端」（不安全）→ 允許**。
   （這是你自己寫的程式所以 Google 沒有驗證過，屬於正常狀況。）
3. 執行完成後回到試算表，會看到 `Users`、`Holdings`、`Orders`、`Quotes`、`Stocks`、`Watchlist`、`Equity`、`Alerts`、`Contests`、`ContestMembers` 十個分頁，`Stocks` 裡有上市櫃股票清單。
4. 這一步也裝好了兩個觸發器（左邊 ⏰ **觸發條件** 可以看到）：
   - `onTick`：每分鐘一次，盤中更新報價、撮合限價單、檢查到價通知與融資融券維持率，收盤後讓沒成交的單失效
   - `onDaily`：每天 15:30，更新股票清單與本益比 / 殖利率、記錄每個人的總資產、結算到期的比賽

> 如果 `Stocks` 是空的，通常是證交所當下沒回應，不影響使用；當天 15:30 觸發器會再抓一次，也可以在試算表選單 **模擬股市 → 立即更新股票清單** 手動執行。

### 2-2 部署成網頁應用程式

1. 右上角 **部署 → 新增部署作業**。
2. 左邊齒輪選 **網頁應用程式**。
3. 設定：
   - 說明：`v1`
   - 執行身分：**我**
   - 誰可以存取：**所有人**
4. 按 **部署**，複製「**網頁應用程式網址**」（`https://script.google.com/macros/s/……/exec`）。
5. 用瀏覽器打開「網址 + `?action=ping`」，看到 `{"ok":true, ...}` 就成功了。

> ⚠️ 之後修改了後端程式，要到 **部署 → 管理部署作業 → ✏️ 編輯 → 版本選「新版本」→ 部署**，網址才會套用新程式，而且網址不會變。若用「新增部署作業」會產生新網址。

## 第 3 步：設定前端並開啟 GitHub Pages

### 3-1 填入 API 網址（二選一）

- **方法 A（推薦）**：repo 的 **Settings → Secrets and variables → Actions → Variables → New repository variable**
  名稱 `API_URL`，值貼上剛剛的網址。部署時會自動寫進網站，不用改程式。
- **方法 B**：直接編輯 `web/config.js`，把 `API_URL: ''` 改成 `API_URL: '你的網址'`，commit。

### 3-2 開啟 GitHub Pages

1. repo 的 **Settings → Pages**。
2. **Build and deployment → Source** 選 **GitHub Actions**。
3. 到 **Actions** 分頁，選「測試並部署到 GitHub Pages」→ **Run workflow**（之後每次 push 到 main 都會自動部署）。
4. 跑完後網址會顯示在 Settings → Pages，通常是 `https://jacky26822865.github.io/tw-stock-sim/`。

> 📌 這個 repo 目前是**私人**的。免費方案的 GitHub Pages 只支援公開 repo，所以要嘛到 **Settings → General → Danger Zone → Change visibility** 改成公開（repo 裡沒有任何密碼或金鑰，公開是安全的），要嘛使用 GitHub Pro。

### 3-3 加到手機主畫面

- iPhone（Safari）：分享 → 加入主畫面
- Android（Chrome）：⋮ → 加到主畫面

打開後就像一個 App，全螢幕、深色介面。

---

## 從舊版更新（已經在用的人看這裡）

新版本加了交易日記、融資融券、到價通知、比賽模式等功能。**原本的帳號、持股、交易紀錄都會保留**，試算表會自動補上新的欄位和分頁。

1. 打開 Apps Script 編輯器，把左邊**所有 `.gs` 檔案刪掉**（點檔名旁的 ⋮ → 刪除），只留一個 `程式碼.gs`（沒有就新增一個）。
2. 把 [`dist/apps-script-all-in-one.js`](../dist/apps-script-all-in-one.js) 的全部內容貼進 `程式碼.gs`。
3. `appsscript.json` 也換成 repo 裡 [`gas/appsscript.json`](../gas/appsscript.json) 的最新內容（新增了寄信權限）。
4. 上方函式選單選 **`setup`** → 執行。因為多了「寄信」權限，會再跳一次授權畫面，照第 2-1 步允許。
5. **部署 → 管理部署作業 → ✏️ 編輯 → 版本選「新版本」→ 部署**。網址不變，網站不用改。

> 之後每次更新只要重複第 1、2、5 步（貼上新的 `dist/apps-script-all-in-one.js` → 部署新版本）；只有 `appsscript.json` 有變（例如新增權限）時才需要重跑 `setup`。

> 到價通知要寄信的話，使用者要在 App 右上角帳戶裡填 Email。錯誤通知信會寄給部署者本人（也可以設定指令碼屬性 `ADMIN_EMAIL`）。

## 調整參數

在 Apps Script 的 **專案設定 → 指令碼屬性** 新增同名屬性就能覆寫預設值（值用 JSON 寫法）：

| 屬性 | 預設 | 說明 |
| --- | --- | --- |
| `INITIAL_CASH` | `1000000` | 新帳號 / 重置後的虛擬幣 |
| `FEE_DISCOUNT` | `1` | 手續費折數，`0.6` = 六折 |
| `MIN_FEE` | `20` | 整股最低手續費 |
| `MIN_FEE_ODD` | `1` | 零股最低手續費 |
| `ALWAYS_OPEN` | `false` | `true` = 不管幾點都能成交（晚上想練習時用，用的是最後一筆價格） |
| `QUOTE_TTL_SEC` | `15` | 報價快取秒數 |
| `DEFAULT_WATCH` | 12 檔熱門股 | 新帳號的預設自選股，例如 `["2330","0050"]` |
| `MARGIN_RATIO` | `0.6` | 融資成數（借 6 成） |
| `MARGIN_RATE` | `0.0645` | 融資年利率 |
| `SHORT_DEPOSIT` | `0.9` | 融券保證金成數 |
| `MAINT_FORCE` | `1.2` | 維持率低於多少強制平倉 |
| `ADMIN_EMAIL` | 部署者本人 | 錯誤通知信寄給誰 |
| `SEND_EMAIL` | `true` | `false` = 不寄任何信 |

## 之後怎麼更新

- **前端**：改 `web/` 後 push 到 main，GitHub Actions 會自動測試並部署。
- **後端**：
  - 手動：執行 `npm run bundle`，把 `dist/apps-script-all-in-one.js` 貼回 Apps Script，再「管理部署作業 → 編輯 → 新版本」。
  - 自動（選用）：設定好下面這些，push `gas/` 的修改就會自動推上 Apps Script 並更新部署：
    - Secret `CLASPRC_JSON`：電腦上 `clasp login` 後 `~/.clasprc.json` 的內容
    - Variable `SCRIPT_ID`：Apps Script 的指令碼 ID
    - Variable `DEPLOYMENT_ID`：**管理部署作業** 裡那個網頁應用程式的部署 ID

## 管理小技巧

- 試算表就是後台：可以直接看每個人的現金、庫存、委託紀錄。**不要手動改欄位名稱或順序。**
- 試算表裡有密碼雜湊，**不要把試算表公開分享**（網站本身不需要分享試算表就能用）。
- 有人忘記密碼：打開 `Setup` 檔裡的 `adminResetPassword`，改帳號和新密碼後執行。
- 想辦比賽：大家同一天註冊，或請大家在比賽開始時按 **帳戶 → 重置帳戶**，排行榜就是比賽結果（重置次數會顯示出來）。

## 常見問題

**Q：開盤時間價格都不動？**
到 Apps Script 左邊 **執行項目** 看 `onTick` 有沒有錯誤。若證交所暫時擋住 Google 的請求，系統會改用前一日收盤價，過一陣子通常就會恢復。

**Q：為什麼不是逐筆即時？**
Apps Script 每次請求約 1–2 秒，觸發器最快每分鐘一次。前端盤中每 10 秒向後端要一次價格，後端最多每 15 秒向證交所抓一次，對練習來說已經足夠。

**Q：國定假日會怎樣？**
系統用「加權指數今天有沒有資料」判斷是否休市。休市日下的單會留到下一個有開盤的日子再撮合。

**Q：可以讓多少人用？**
幾十到幾百人沒問題。更大的規模建議把資料庫換成 Firebase 或 Supabase，前端幾乎不用改。

**Q：手續費、稅怎麼算？**
買進：成交金額 × 0.1425% × 折數（整股最低 20 元、零股最低 1 元）。賣出：同樣的手續費，再加證交稅（股票 0.3%、`00` 開頭的 ETF 0.1%）。庫存的未實現損益已經扣掉賣出時的費用。
