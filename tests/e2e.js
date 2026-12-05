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

  step('自選群組：新增群組、加股票');
  const firstGroupSyms = await page.$$eval('#wlist .qrow[data-sym]', l => l.map(r => r.dataset.sym));
  await page.click('[data-act=group-new]');
  await page.fill('#g-name', 'ETF');
  await page.click('#g-save');
  await waitToast(/已建立/);
  await page.waitForSelector('.gtab.on >> text=ETF');
  await page.click('#wlist [data-act=search]');
  await page.fill('#sq', '00878');
  await page.click('.srow .star-btn');
  await waitToast(/已加入「ETF」/);
  await page.click('.search-bar [data-act=close-sheet]');
  await page.waitForFunction(() => document.querySelectorAll('#wlist .qrow[data-sym]').length === 1);

  step('左右滑動切換群組');
  const swipe = async (dx) => {
    const box = await page.locator('#wlist').boundingBox();
    const y = box.y + 60, x = box.x + box.width / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + 2, { steps: 3 }); await page.mouse.move(x + dx, y + 3, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(300);
  };
  await swipe(160);
  await page.waitForSelector('.gtab.on >> text=自選1');
  await swipe(-160);
  await page.waitForSelector('.gtab.on >> text=ETF');
  await swipe(-160);
  await page.waitForSelector('.gtab.on >> text=庫存');
  await page.click('.gtab[data-wg="0"]');
  await page.waitForSelector('.gtab.on >> text=自選1');

  step('長按拖曳排序');
  const row0 = page.locator('#wlist .qrow[data-sym]').first();
  const rb = await row0.boundingBox();
  await page.mouse.move(rb.x + 60, rb.y + rb.height / 2); await page.mouse.down();
  await page.waitForTimeout(650);
  await page.waitForSelector('.qrow.lifted');
  await shot('01b-drag');
  await page.mouse.move(rb.x + 60, rb.y + rb.height * 2.6, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  let wOrder = await page.$$eval('#wlist .qrow[data-sym]', l => l.map(r => r.dataset.sym));
  if (wOrder[2] !== firstGroupSyms[0] || wOrder[0] !== firstGroupSyms[1]) throw new Error("排序沒變：" + wOrder.slice(0, 4).join(','));
  if (await page.$('.overlay')) throw new Error('拖曳後不該跳出選單');
  if ((await page.url()).includes('stock/')) throw new Error('拖曳後不該進入個股');

  step('長清單：拖到頂端會自動往上捲，可以一路拖到第一個');
  await page.setViewportSize({ width: 390, height: 460 });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(200);
  const before = await page.$$eval('#wlist .qrow[data-sym]', l => l.map(r => r.dataset.sym));
  const lastRow = page.locator('#wlist .qrow[data-sym]').last();
  const lb = await lastRow.boundingBox();
  if (lb.y < 200) throw new Error('清單不夠長，測不到自動捲動');
  await page.mouse.move(lb.x + 60, lb.y + lb.height / 2); await page.mouse.down();
  await page.waitForTimeout(650);
  await page.waitForSelector('.qrow.lifted');
  const stickyBottom = await page.$eval('#wsticky', e => e.getBoundingClientRect().bottom);
  await page.mouse.move(lb.x + 60, stickyBottom + 8, { steps: 10 });
  await page.waitForTimeout(2500);
  await page.mouse.move(lb.x + 60, stickyBottom + 6);
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = await page.$$eval('#wlist .qrow[data-sym]', l => l.map(r => r.dataset.sym));
  if (after[0] !== before[before.length - 1]) throw new Error('自動捲動沒拖到第一個：' + after.slice(0, 3).join(',') + '（拖的是 ' + before[before.length - 1] + '）');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));

  step('長按放開 → 選單：移到其他群組、刪除');
  const movedSym = await page.$eval('#wlist .qrow[data-sym]', r => r.dataset.sym);
  const r1 = await page.locator('#wlist .qrow[data-sym]').first().boundingBox();
  await page.mouse.move(r1.x + 60, r1.y + r1.height / 2); await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await page.waitForSelector('.sheet [data-row^="move:"]');
  await shot('01c-row-menu');
  await page.click('.sheet [data-row^="move:"]');
  await waitToast(/已移到「ETF」/);
  wOrder = await page.$$eval('#wlist .qrow[data-sym]', l => l.map(r => r.dataset.sym));
  if (wOrder.includes(movedSym)) throw new Error('移走的股票還在原群組');
  const r2 = await page.locator('#wlist .qrow[data-sym]').first().boundingBox();
  await page.mouse.move(r2.x + 60, r2.y + r2.height / 2); await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.click('.sheet [data-row^="del:"]');
  await waitToast(/已刪除/);

  step('長按群組分頁 → 改名');
  const tb = await page.locator('.gtab[data-wg="1"]').boundingBox();
  await page.mouse.move(tb.x + 10, tb.y + 10); await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.fill('#g-name', '高股息');
  await page.click('#g-save');
  await waitToast(/已儲存/);
  await page.waitForSelector('.gtab >> text=高股息');
  await page.click('.qhead [data-act=wcol]');
  await page.waitForSelector('.qhead >> text=總量');

  step('重新整理後群組還在');
  console.log('   before reload: ' + (await page.$$eval('.gtab', l => l.map(x => x.textContent))).join(' | '));
  await page.reload();
  await page.waitForSelector('.gtab');
  await page.waitForTimeout(1500);
  console.log('   after reload: ' + (await page.$$eval('.gtab', l => l.map(x => x.textContent))).join(' | '));
  await page.waitForSelector('.gtab >> text=高股息');
  await page.click('.gtab[data-wg="1"]');
  await page.waitForFunction(() => document.querySelectorAll('#wlist .qrow[data-sym]').length === 2);
  await page.click('.gtab[data-wg="0"]');
  await shot('01d-groups');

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

  step('K 線週期：分 K、週 K、月 K');
  for (const kp of ['1', '5', '135', '60', 'W', 'M', 'D']) {
    await page.click('[data-kp="' + kp + '"]');
    await page.waitForFunction((p) => { const l = document.querySelector('#k-legend'); return l && /\d/.test(l.textContent) && (p.length > 1 || !/^\d/.test(p) ? true : /:/.test(l.textContent)); }, kp, { timeout: 8000 });
  }
  await page.click('[data-kp="5"]');
  await page.waitForFunction(() => /:/.test(document.querySelector('#k-legend').textContent));
  await shot('04b-kline-5m');

  step('技術指標：布林、KD、MACD、RSI');
  await page.click('[data-kmain=BOLL]');
  await page.waitForFunction(() => document.querySelector('#k-legend').textContent.includes('上'));
  for (const sub of ['KD', 'MACD', 'RSI']) {
    await page.click('[data-ksub=' + sub + ']');
    await page.waitForSelector('[data-ksub=' + sub + '].on');
  }
  await page.click('[data-kp="D"]');
  await page.click('[data-ksub=KD]');
  await shot('04c-kline-kd');
  await page.click('[data-kmain=MA]');
  await page.click('[data-ksub=VOL]');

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

  step('下單版面：簡易版');
  await page.goto(base + '#/trade/2330?side=BUY');
  await page.waitForFunction(() => document.querySelector('.side-book .mid'));
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tl=simple]');
  await shot('16-layout-settings');
  await page.click('.sheet [data-act=close-sheet]');
  await page.waitForSelector('.simple-total');
  await shot('17-trade-simple');
  await page.click('[data-type=MARKET]');
  await page.click('[data-unit=odd]');
  await page.click('[data-act=submit-order]');
  await page.click('#confirm-btn');
  await waitToast(/成交/);

  step('下單版面：閃電下單');
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tl=ladder]');
  await page.click('.sheet [data-act=close-sheet]');
  await page.waitForSelector('.lad-row.cur');
  await shot('18-trade-ladder');
  await page.click('.lad-row >> nth=-1 >> .lad-btn.buy');
  await page.click('#confirm-btn');
  await waitToast(/委託成功|成交/);
  await page.waitForSelector('.lad-btn i');
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tp=confirm]');
  await page.click('.sheet [data-act=close-sheet]');
  await page.click('.lad-row.cur .lad-btn.sell');
  if (await page.$('#confirm-btn')) throw new Error('關閉確認後不該跳確認視窗');
  await waitToast(/成交|委託成功/);

  step('下單版面：經典版（IOC、取價、⚡ 切換閃電）');
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tl=classic]');
  await page.click('.sheet [data-act=close-sheet]');
  await page.waitForSelector('.classic');
  await page.click('.classic [data-side=BUY]');
  await page.waitForSelector('.classic.is-buy');
  await page.click('[data-tif=IOC]');
  await page.click('[data-act=pick-price]');
  await page.click('.sheet [data-pp] >> nth=0');
  await page.click('.cbar [data-act=submit-order]');
  await waitToast(/成交/);
  await page.click('[data-tif=IOC]');
  await page.click('[data-act=pick-price]');
  await page.click('.sheet [data-pp] >> nth=-2');
  await page.click('.cbar [data-act=submit-order]');
  const iocMsg = await page.waitForFunction(() => { const t = document.querySelector('.toast'); return t && t.textContent; });
  const iocTxt = await iocMsg.jsonValue();
  if (!/自動取消|成交/.test(iocTxt)) throw new Error('IOC 結果不對：' + iocTxt);
  await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
  await page.click('[data-tif=ROD]');
  await page.click('[data-side=SELL]');
  await page.waitForSelector('.classic.is-sell');
  await page.click('[data-side=BUY]');
  await shot('21-trade-classic');
  await page.click('[data-act=flash-toggle]');
  await page.waitForSelector('.ladder');
  await page.click('[data-act=flash-toggle]');
  await page.waitForSelector('.classic');

  step('標準版：隱藏五檔、五檔放左邊、淺色主題');
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tl=pro]');
  await page.click('[data-tp=confirm]');
  await page.click('[data-tbl="1"]');
  await page.click('[data-th=light]');
  await page.click('.sheet [data-act=close-sheet]');
  await page.waitForSelector('.trade-wrap.book-left');
  if ((await page.getAttribute('html', 'data-theme')) !== 'light') throw new Error('沒有切到淺色');
  await shot('19-trade-light');
  await page.goto(base + '#/watch');
  await page.waitForSelector('#wlist .qrow');
  await shot('20-watch-light');
  await page.goto(base + '#/trade/2330');
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tp=book]');
  await page.click('.sheet [data-act=close-sheet]');
  await page.waitForSelector('.trade-wrap.solo');
  await page.click('[data-act=trade-settings]');
  await page.click('[data-tp=book]');
  await page.click('[data-tbl="0"]');
  await page.click('[data-th=dark]');
  await page.click('.sheet [data-act=close-sheet]');

  step('個股盤後：籌碼、財務、基本');
  await page.goto(base + '#/stock/2330');
  await page.click('[data-stab=after]');
  await page.waitForSelector('.ah-hl >> text=合計');
  await page.waitForSelector('.ah-hl >> text=EPS');
  await shot('21-after');
  for (const k of ['insti', 'margin', 'whales', 'holders', 'directors', 'revenue', 'eps', 'dividend', 'profile']) {
    await page.click('.ah-btn[data-ah=' + k + ']');
    await page.waitForFunction(() => { const b = document.querySelector('#ah-body'); return b && !b.querySelector('.skeleton'); });
    const txt = await page.$eval('#ah-body', e => e.textContent);
    if (/目前沒有這項資料/.test(txt) || txt.length < 20) throw new Error(k + ' 沒有資料：' + txt.slice(0, 60));
    if (k === 'insti') await shot('22-after-insti');
    if (k === 'whales') await shot('23-after-whales');
    await page.click('.overlay', { position: { x: 10, y: 10 } });
    await page.waitForFunction(() => !document.querySelector('.overlay'));
  }
  await page.goto(base + '#/stock/0050');
  await page.click('[data-stab=after]');
  await page.waitForSelector('.ah >> text=ETF 沒有財報');

  step('類股報價、盤後排行');
  await page.goto(base + '#/watch');
  await page.click('.lay-btn[data-go=market]');
  await page.waitForSelector('.mk-row[data-ind]');
  await shot('24-market');
  await page.click('.mk-row[data-ind]');
  await page.waitForSelector('.mk-row[data-go^="stock/"]');
  await page.click('[data-mtab=rank]');
  await page.waitForSelector('[data-msort]');
  await page.click('[data-msort=val]');
  await page.waitForSelector('.mk-row[data-go^="stock/"]');
  await shot('25-market-rank');
  await page.click('[data-mtab=etf]');
  await page.waitForSelector('.mk-row[data-go="stock/0050"], .mk-row[data-go^="stock/00"]');
  await page.click('.mk-row[data-go^="stock/"]');
  await page.waitForSelector('[data-stab=after]');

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
