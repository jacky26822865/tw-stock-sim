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
# 每次部署換一個快取版本，手機才會換成新檔案
VER="$(git rev-parse --short HEAD 2>/dev/null || date +%s)-$(date +%s)"
sed -i.bak "s#__VERSION__#${VER}#" _site/sw.js && rm -f _site/sw.js.bak
echo "site built in _site/"
