#!/usr/bin/env bash
# 組出要放上 GitHub Pages 的網站：web/ + gas/（示範模式在瀏覽器跑後端程式用）
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf _site
mkdir -p _site/gas
cp -R web/. _site/
cp gas/*.js _site/gas/
# 有設定 API_URL（GitHub Actions 的 repository variable）就寫進 config.js
if [ -n "${API_URL:-}" ]; then
  sed -i.bak "s#API_URL: ''#API_URL: '${API_URL}'#" _site/config.js && rm -f _site/config.js.bak
fi
echo "site built in _site/"
