// 示範模式端對端測試：npm run serve 之後執行 node tests/e2e.js
// 會把每個畫面截圖存到 tests/screens（或 SHOT_DIR）
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOT_DIR || 'tests/screens';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.DSF || 1), isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', d => { errors.push('dialog: ' + d.message()); d.dismiss(); });
  const base = 'http://localhost:8765/?demo=1';
  const step = (s) => console.log('▶ ' + s);
  const shot = async (n) => {
    await page.waitForTimeout(400);
    await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 6000 }).catch(() => {});
    await page.screenshot({ path: `${OUT}/${n}.png` });
  };
  const waitToast = async (re) => {
    const h = await page.waitForFunction((src) => {
      const ts = [...document.querySelectorAll('.toast')];
      const err = ts.find(t => t.classList.contains('err'));
      if (err) return 'ERR:' + err.textContent;
      const hit = ts.find(t => new RegExp(src).test(t.textContent));
      return hit ? hit.textContent : false;
    }, (re || /./).source, { timeout: 15000 });
    const txt = await h.jsonValue();
    if (txt.startsWith('ERR:')) throw new Error('error toast: ' + txt);
    await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
    return txt;
  };
  const order = async (path, setup, re) => {
    await page.goto(base + '#/trade/' + path);
    await page.waitForFunction(() => document.querySelector('.side-book .mid'));
    if (setup) await setup();
    await page.click('[data-act=submit-order]');
    await page.click('#confirm-btn');
    const t = await waitToast(re || /成交|委託成功/);
    console.log('   ' + t);
  };

  step('註冊');
  await page.goto(base);
  await page.waitForSelector('#auth-form');
  await page.click('[data-act=auth-register]');
  await page.fill('input[name=username]', 'tester');
  await page.fill('input[name=displayName]', '新手小明');
  await page.fill('input[name=password]', 'secret123');
  await page.click('button[type=submit]');
  await page.waitForSelector('.qrow .px');
  await page.waitForSelector('[data-go=missions]');
  await shot('01-watchlist');

  step('個股：走勢、名詞說明、基本資料、K 線');
  await page.click('.qrow[data-go="stock/2330"]');
  await page.waitForSelector('#ic');
  await page.waitForSelector('.info-grid');
  await page.waitForTimeout(500);
  await shot('02-stock-intraday');
  await page.click('.info-grid [data-term=pe]');
  await page.waitForSelector('.term-body');
  await shot('03-term');
  await page.click('.sheet [data-act=close-sheet]');
  await page.click('[data-stab=kline]');
  await page.waitForSelector('#kc');
  await page.waitForFunction(() => document.querySelector('#k-legend').textContent.includes('MA5'));
  await shot('04-stock-kline');

  step('到價通知');
  await page.click('[data-act=alert-new]');
  await page.click('[data-alpct="3"]');
  await page.click('#al-save');
  await waitToast(/已設定/);

  step('現股買進（寫日記）');
  await order('2330?side=BUY', async () => {
    await page.click('[data-type=MARKET]');
    await page.click('[data-unit=odd]');
    await page.fill('#in-memo', '台積電是護國神山，先買 100 股試試');
  });
  await page.waitForFunction(() => !document.querySelector('#confirm-btn'));

  step('零股限價（委託中）');
  await order('0050?side=BUY', async () => {
    await page.click('[data-unit=odd]');
    await page.click('.quick button.down');
  }, /委託成功/);

  step('融資買進');
  await order('2882?side=BUY', async () => {
    await page.click('[data-credit=MARGIN]');
    await page.click('[data-type=MARKET]');
    await page.fill('#in-memo', '金融股殖利率不錯，用融資放大');
  });
  await page.goto(base + '#/trade/2882?side=BUY&credit=MARGIN');
  await page.waitForFunction(() => document.querySelector('.side-book .mid'));
  await shot('05-trade-margin');

  step('融券賣出');
  await order('2603?side=SELL', async () => {
    await page.click('[data-credit=SHORT]');
    await page.click('[data-type=MARKET]');
  });

  step('現股當沖賣出');
  await order('2330?side=SELL', async () => {
    await page.click('[data-credit=""]');
    await page.click('[data-type=MARKET]');
    await page.click('[data-unit=odd]');
    await page.fill('#in-qty', '50');
    await page.fill('#in-memo', '漲了一點先賣一半');
  });

  step('庫存');
  await page.goto(base + '#/portfolio');
  await page.waitForSelector('.hrow');
  await page.waitForSelector('.quick-links b');
  await shot('06-portfolio');

  step('交易日記');
  await page.click('.quick-links [data-go=journal]');
  await page.waitForSelector('.jcard');
  await shot('07-journal');
  await page.click('.jm >> nth=1');
  await page.fill('#memo-edit', '回頭看：買進理由還成立');
  await page.click('#memo-save');
  await waitToast(/已儲存/);

  step('新手任務');
  await page.goto(base + '#/missions');
  await page.waitForSelector('.badge.done');
  const doneCount = await page.$$eval('.badge.done', l => l.length);
  console.log('   完成任務數：' + doneCount);
  if (doneCount < 7) throw new Error('任務完成數太少：' + doneCount);
  await shot('08-missions');

  step('到價通知列表');
  await page.goto(base + '#/alerts');
  await page.waitForSelector('[data-alert-del]');
  await shot('09-alerts');

  step('委託');
  await page.goto(base + '#/orders');
  await page.waitForSelector('[data-cancel]');
  await page.click('[data-ofilter=filled]');
  await page.waitForSelector('.st.FILLED');
  await shot('10-orders');

  step('委託明細展開 / 收合');
  await page.click('.orow[data-oid] >> nth=0');
  await page.waitForSelector('.odetail');
  const detail = await page.textContent('.odetail');
  for (const k of ['成交價', '手續費', '委託編號']) if (!detail.includes(k)) throw new Error('明細缺少 ' + k);
  await shot('10b-order-detail');
  await page.click('[data-ofilter=all]');
  await page.waitForSelector('.orow[data-oid]');
  await page.click('[data-ofilter=filled]');
  await page.waitForSelector('.orow[data-oid]');
  if (!(await page.$('.odetail'))) throw new Error('切換篩選後展開狀態不見了');
  await page.click('.orow.open .t1');
  await page.waitForFunction(() => !document.querySelector('.odetail'));

  step('切換分頁要秒開（有快取）');
  for (const tab of ['portfolio', 'orders', 'rank', 'watch']) {
    const t0 = Date.now();
    await page.click('.tabbar [data-go=' + tab + ']');
    await page.waitForFunction(() => !document.querySelector('#page .skeleton'), null, { timeout: 3000 });
    const ms = Date.now() - t0;
    console.log('   ' + tab + '：' + ms + ' ms');
    if (ms > 400) throw new Error(tab + ' 切換太慢：' + ms + ' ms');
  }

  step('排行 → 玩家持股');
  await page.click('.tabbar [data-go=rank]');
  await page.waitForSelector('.rrow');
  await shot('11-rank');
  await page.click('.pod.p1');
  await page.waitForSelector('.alloc');
  await shot('12-profile');

  step('建立比賽');
  await page.goto(base + '#/rank');
  await page.click('[data-rtab=contest]');
  await page.click('[data-act=contest-new]');
  await page.fill('#ct-name', '三年二班投資挑戰賽');
  await page.click('[data-days="30"]');
  await page.click('#ct-save');
  await page.waitForSelector('.code-box');
  await shot('13-contest');

  step('名詞小百科');
  await page.goto(base + '#/glossary');
  await page.click('details.gl >> nth=6');
  await shot('14-glossary');

  step('融資賣出、融券回補');
  await order('2882?side=SELL&credit=MARGIN', async () => { await page.click('[data-type=MARKET]'); });
  await order('2603?side=BUY&credit=SHORT', async () => { await page.click('[data-type=MARKET]'); });
  await page.goto(base + '#/portfolio');
  await page.waitForSelector('.hrow');
  await page.waitForFunction(() => !document.querySelector('.kind-tag'), null, { timeout: 8000 })
    .catch(() => { throw new Error('信用部位應該已經平倉'); });

  step('帳戶設定');
  await page.click('[data-act=menu]');
  await page.fill('#set-email', 'xiaoming@example.com');
  await page.click('#set-save');
  await waitToast(/已儲存/);

  step('桌機寬度');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(base + '#/stock/2454');
  await page.click('[data-stab=intraday]');
  await page.waitForSelector('#ic');
  await shot('15-desktop');

  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : '✅ 全部流程通過，沒有錯誤');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
