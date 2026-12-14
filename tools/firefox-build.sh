#!/usr/bin/env bash
# firefox-build.sh — 從 source 重建 Firefox sideload ZIP
#
# 用途：Mozilla AMO reviewer 透過此 script 從 source.zip 重建出
# 與 release 上 `jread-firefox-vX.Y.Z.zip` 完全一致的產物。
#
# 用法：
#   chmod +x firefox-build.sh
#   ./firefox-build.sh
#
# 需求：
#   - bash 3.2+
#   - jq 1.6+（用來 patch manifest.json，沒做 minify / bundle / transpile）
#   - zip
#   各 OS 安裝：
#     macOS：   brew install jq
#     Ubuntu：  sudo apt-get install jq
#     Windows： winget install jqlang.jq
#
# 輸出：
#   jread-firefox-v<version>.zip（其中 <version> 從 manifest.json 讀出）
#
# 為什麼需要 jq 改寫 manifest：
#   - Chrome MV3 拒絕 `background.scripts` 鍵（MV2 才合法）
#   - Firefox 不支援 `background.service_worker` 鍵
#   - 兩邊規則互斥，無法共用同一份 manifest
#   - Repo 內 `jread/manifest.json` 永遠對應 Chrome 版（只有 service_worker）
#   - 此 script 把 service_worker 換成 scripts、加 strict_min_version，生成 Firefox 版
#
# 為什麼 scripts 陣列裡有七個檔案（順序重要；v0.7.235 加 settings-defaults、v1.8.0 加
# logger、v1.9.22 加 instapaper、v2.2.0 加 app-sync、v3.16.0 加 i18n；v3.26.12 拿掉
# instapaper-keys——這支不進產物，manifest 列著不存在的檔會被 AMO 的 linter 當 error 擋下）：
#   - JRead 的 service-worker.js 依賴 popup-core.js（注入 fallback 邏輯）與
#     content/settings-defaults.js（DEFAULT_SETTINGS 單一資料源）；popup-core 的
#     dispatcher 讀 globalThis.__JReadInstapaper（lib/instapaper.js，金鑰在 keys 檔）
#   - Chrome MV3 SW context 用 importScripts 預載
#   - Firefox event page 沒有 importScripts，改由 manifest scripts 陣列依序 load
#   - 順序必須是 [lib/logger.js, lib/i18n.js, lib/instapaper.js,
#     popup/popup-core.js, content/settings-defaults.js, lib/app-sync.js, background/service-worker.js]
#     ——依賴檔先載，service-worker 才看得到全域變數
#
# 驗證重建一致性（reviewer 用）：
#   1. ./firefox-build.sh
#   2. unzip -p jread-firefox-<v>.zip manifest.json | jq .
#   3. 檢查 background 應是 {"scripts": ["lib/logger.js", "lib/i18n.js", "lib/instapaper.js", "popup/popup-core.js", "content/settings-defaults.js", "lib/app-sync.js", "background/service-worker.js"]}
#   4. 檢查 browser_specific_settings.gecko.strict_min_version 應是 "140.0"

set -euo pipefail

cd "$(dirname "$0")/.."

# 確認在 source.zip 解壓後的根目錄執行（應該看得到 jread/manifest.json）
if [ ! -f "jread/manifest.json" ]; then
  echo "ERROR: jread/manifest.json not found." >&2
  echo "Please run this script from the source.zip root directory." >&2
  exit 1
fi

# 從 manifest 讀版本號
VERSION=$(jq -r '.version' jread/manifest.json)
if [ -z "$VERSION" ] || [ "$VERSION" = "null" ]; then
  echo "ERROR: Could not read version from jread/manifest.json" >&2
  exit 1
fi
echo "Building Firefox ZIP for version: $VERSION"

# 清掉舊的 build artifacts
rm -rf firefox-build
rm -f "jread-firefox-v${VERSION}.zip"

# 1. 複製整個 jread/ 內容到 firefox-build/（內容物展平，不保留 jread/ 那層）
mkdir -p firefox-build
cp -r jread/* firefox-build/
# 金鑰檔不進產物（2026-12-03 review G-06）：lib/instapaper-keys.js 是 gitignored 的
# Instapaper consumer secret。CI 的 checkout 沒有這個檔，Release 上的 zip 本來就不含；
# 但在有金鑰檔的機器上手動跑這支，產出的 zip 檔名與 Release 上的一模一樣、卻含 secret。
# 這裡一律拿掉，讓本機與 CI 產物一致（v3.26.12 起 background.scripts 也不列它，見下）。
rm -f firefox-build/lib/instapaper-keys.js
find firefox-build -name '.DS_Store' -delete

# 2. 用 jq 程式化改寫 manifest：
#    - background：刪掉 service_worker，改用 scripts（七個檔，依賴檔在前、SW 最後）。
#      lib/instapaper-keys.js 不列：上面已經把它從產物拿掉，manifest 再列著就是
#      「background 檔案不存在」（web-ext lint 的 MANIFEST_BACKGROUND_FILE_NOT_FOUND，
#      error 級，AMO 上傳會被擋）。lib/instapaper.js 沒有金鑰時自己回 CONFIG 錯誤，
#      行為與之前「載入失敗的 <script>」相同。Safari 的 background.html 仍列著它
#     （TestFlight 版有金鑰檔），兩份清單只差這一支。
#    - browser_specific_settings.gecko：加上 strict_min_version: "140.0"
#     （data_collection_permissions 要 Firefox 140 才認得；world: MAIN 要 128）
#    - browser_specific_settings.gecko_android：加上 strict_min_version: "142.0"
#     （Android 版要 142 才有資料同意機制；不設的話 140–141 會裝得上卻沒有同意視窗）
#    - browser_specific_settings.gecko：加上 data_collection_permissions:
#      { required: ["none"], optional: ["websiteContent", "browsingActivity", "authenticationInfo"] }
#      （v3.26.13：安裝時不傳任何資料；使用者連結稍後閱讀或 AI 服務時，文章內容、文章網址
#       與服務憑證會送到使用者自己設定的服務，所以宣告成 optional，在設定頁由使用者按下
#       同意時才向 Firefox 要求。清單的單一資料源是 popup-core.js 的 DATA_CONSENT_TYPES，
#       兩邊要一致——forcing：test/regression/v32613-store-rulings.spec.js）
#    這是唯一的 build transformation。沒有 minify、bundle、transpile。
jq '.background = {"scripts": ["lib/logger.js", "lib/i18n.js", "lib/instapaper.js", "popup/popup-core.js", "content/settings-defaults.js", "lib/app-sync.js", "background/service-worker.js"]} |
    .browser_specific_settings.gecko.strict_min_version = "140.0" |
    .browser_specific_settings.gecko_android.strict_min_version = "142.0" |
    .browser_specific_settings.gecko.data_collection_permissions = {"required": ["none"], "optional": ["websiteContent", "browsingActivity", "authenticationInfo"]}' \
    jread/manifest.json > firefox-build/manifest.json

# 3. 打包成 ZIP（內容物在 ZIP 根目錄，沒包 firefox-build/ 那層）
cd firefox-build
zip -r "../jread-firefox-v${VERSION}.zip" .
cd ..

# 4. 清理暫存
rm -rf firefox-build

echo ""
echo "Done: jread-firefox-v${VERSION}.zip"
echo ""
echo "Verify manifest:"
unzip -p "jread-firefox-v${VERSION}.zip" manifest.json | jq '{version, background, browser_specific_settings}'
