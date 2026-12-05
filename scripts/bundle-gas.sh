#!/usr/bin/env bash
# 把 gas/ 的所有程式合併成一個檔案，方便手動貼到 Apps Script（只要貼一個檔案）
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
out=dist/apps-script-all-in-one.js
{
  echo "/**"
  echo " * 台股模擬交易：Apps Script 後端（全部合併成一個檔案）"
  echo " * 這個檔案是 scripts/bundle-gas.sh 自動產生的，請改 gas/ 裡的原始檔。"
  echo " */"
  for f in Config Util Db Market Trade Api Social After Setup; do
    echo ""
    echo "/* ==================== gas/$f.js ==================== */"
    echo ""
    cat "gas/$f.js"
  done
} > "$out"
echo "wrote $out ($(wc -l < "$out") lines)"
