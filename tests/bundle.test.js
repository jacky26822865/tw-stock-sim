// 確認 dist/apps-script-all-in-one.js 跟 gas/ 同步（忘記跑 npm run bundle 會失敗）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const GasSim = require('../web/js/gas-sim.js');

test('合併檔與 gas/ 原始檔一致，而且可以單獨執行', () => {
  const root = path.join(__dirname, '..');
  const bundle = fs.readFileSync(path.join(root, 'dist/apps-script-all-in-one.js'), 'utf8');
  for (const f of ['Config', 'Util', 'Db', 'Market', 'Trade', 'Api', 'Social', 'Setup']) {
    assert.ok(bundle.includes(fs.readFileSync(path.join(root, 'gas', f + '.js'), 'utf8')), f + '.js 沒有同步，請執行 npm run bundle');
  }
  const env = GasSim.createEnv();
  env._store.props.ALWAYS_OPEN = 'true';
  const ctx = vm.createContext(Object.assign({ console }, env));
  vm.runInContext(bundle, ctx);
  const r = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action: 'register', username: 'bundle', password: 'secret1' }) } }).getContent());
  assert.ok(r.ok, r.error);
});
