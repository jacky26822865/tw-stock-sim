// 示範模式端對端測試：node tests/e2e.js（需先 ./scripts/build-site.sh 並在 _site 起 http server，port 8765）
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
  const base = 'http://localhost:8765/';
  const waitToast = async () => {
    await page.waitForSelector('#confirm-btn', { state: 'detached', timeout: 8000 }).catch(() => {});
    const el = await page.waitForSelector('.toast:last-child');
    const txt = await el.textContent();
    if (!/成交|委託成功/.test(txt)) throw new Error('unexpected toast: ' + txt);
    return txt;
  };
  const shot = async (n) => { await page.waitForTimeout(400); await page.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 5000 }).catch(() => {}); await page.screenshot({ path: `${OUT}/${n}.png` }); };

  await page.goto(base);
  await page.waitForSelector('#auth-form');
  await shot('01-login');
  await page.click('[data-act=auth-register]');
  await page.fill('input[name=username]', 'tester');
  await page.fill('input[name=displayName]', '新手小明');
  await page.fill('input[name=password]', 'secret123');
  await page.click('button[type=submit]');
  await page.waitForSelector('.qrow .px');
  await page.waitForTimeout(600);
  await shot('02-watchlist');

  await page.click('.qrow[data-go="stock/2330"]');
  await page.waitForSelector('#kc');
  await page.waitForFunction(() => document.querySelector('#k-legend').textContent.includes('MA5'));
  await shot('03-stock');

  await page.click('.action-bar .btn.buy');
  await page.waitForSelector('#in-qty');
  await page.waitForFunction(() => document.querySelector('.side-book .mid'));
  await page.click('[data-type=MARKET]');
  await shot('04-trade');
  await page.click('[data-unit=odd]');
  await page.click('[data-act=submit-order]');
  await page.waitForSelector('#confirm-btn');
  await shot('05-confirm');
  await page.click('#confirm-btn');
  console.log('toast:', await waitToast());

  // 零股限價買 0050（跌停價 → 委託中）
  await page.goto(base + '#/trade/0050');
  await page.waitForFunction(() => document.querySelector('.side-book .mid'));
  await page.click('[data-unit=odd]');
  await page.click('.quick button.down');
  await page.click('[data-act=submit-order]');
  await page.click('#confirm-btn');
  console.log('toast:', await waitToast());

  // 搜尋加入自選
  await page.click('[data-act=search]');
  await page.fill('#sq', '環球');
  await page.waitForSelector('[data-watch="6488"]');
  await shot('06-search');
  await page.click('[data-watch="6488"]');
  await page.waitForTimeout(400);
  await page.click('[data-act=close-sheet]');

  await page.click('[data-go=portfolio]');
  await page.waitForSelector('.hrow');
  await shot('07-portfolio');

  await page.click('.tabbar [data-go=orders]');
  await page.waitForSelector('[data-cancel]');
  await shot('08-orders-pending');
  await page.click('[data-ofilter=filled]');
  await page.waitForSelector('.st.FILLED');
  await shot('09-orders-filled');

  await page.click('.tabbar [data-go=rank]');
  await page.waitForSelector('.rrow');
  await shot('10-rank');

  await page.click('.tabbar [data-go=watch]');
  await page.waitForSelector('.qrow[data-go="stock/6488"]');
  await page.click('[data-act=menu]');
  await page.waitForSelector('.sheet');
  await shot('11-menu');

  // 賣出
  await page.goto(base + '#/trade/2330?side=SELL');
  await page.waitForFunction(() => document.querySelector('.side-book .mid'));
  await page.click('[data-type=MARKET]');
  await page.click('[data-act=submit-order]');
  await page.click('#confirm-btn');
  console.log('sell toast:', await waitToast());

  // 桌機寬度
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(base + '#/portfolio');
  await page.waitForSelector('.hero .big');
  await shot('12-desktop');

  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no console errors');
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
