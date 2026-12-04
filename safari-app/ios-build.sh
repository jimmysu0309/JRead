#!/usr/bin/env bash
# ios-build.sh — Build & upload iOS Safari Web Extension（TestFlight 軌）
#
# 用途：
#   把 jread/ 同步進 iOS project Resources/、bump pbxproj 版本、archive、
#   export .ipa、altool 上傳 App Store Connect（→ TestFlight）。
#
#   手動觸發、不綁 release.sh——iOS 走 TestFlight / App Store 節奏，
#   與 Chrome / Firefox 每版即發解耦。要發 iOS 時人工跑：
#     ./safari-app/ios-build.sh
#   只想本機產 .ipa 不上傳：
#     SKIP_UPLOAD=1 ./safari-app/ios-build.sh
#
# 需求：
#   - macOS + Xcode 26+、jq 1.6+
#   - safari-app/JRead-iOS/JRead.xcodeproj 已存在（無則先跑 ios-bootstrap.sh）
#   - ASC API key：~/.zshrc 的 ASC_KEY_ID / ASC_ISSUER_ID / ASC_PRIVATE_KEY_PATH
#     （與 Shinkansen 共用同一把 592WJH7U2F；script 內建 fallback 預設值）
#   - ASC 上 app record（bundle ID app.jread.ios）已建立（首次見 SPEC.md iOS 章節）
#
# 簽章（manual）：
#   team 沒有註冊任何 iOS 裝置，automatic signing 在 archive 階段會堅持產
#   development profile 而失敗（「Your team has no devices」）。改走 manual：
#   Apple Distribution 憑證 + IOS_APP_STORE profiles（不需要裝置清單）由
#   tools/asc-provision-ios.js 透過 ASC API 建立並裝進 Keychain / 本機。
#   憑證一年到期重跑該 script 換發即可。Release config 的 manual signing
#   設定在 pbxproj 內（Debug 維持 automatic，simulator build 不受影響）。
#
# Source drift forcing function：
#   結束前 diff -r jread/ Resources/，non-empty 視為 drift，中止。
#
# CFBundleVersion 注意：
#   MARKETING_VERSION 用 manifest version；CURRENT_PROJECT_VERSION（build）預設亦同。
#   JRead 每改必 bump（三段式遞增），同版本號重傳 ASC 會被拒——重傳前先 bump。
#   不 bump marketing version 而要重傳 TestFlight 時，用 BUILD_NUMBER 覆寫成唯一的更高
#   build（見下方 BUILD_NUMBER 區段），例：BUILD_NUMBER=0.8.165.1 ./safari-app/ios-build.sh

set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT_DIR="safari-app/JRead-iOS"
PROJECT_FILE="$PROJECT_DIR/JRead.xcodeproj"
PBXPROJ="$PROJECT_FILE/project.pbxproj"
EXTENSION_RESOURCES="$PROJECT_DIR/JRead Extension/Resources"
EXPORT_OPTS="safari-app/ios-export-options.plist"
# BUILD_DIR 用 $TMPDIR：repo 在 ~/Documents/（iCloud Drive 同步範圍）內，
# xcodebuild signed bundle 寫進 repo 內目錄會被 iCloud fileprovider 接管成
# root:wheel ownership 清不掉（Shinkansen v1.9.26 同根因教訓）。
BUILD_DIR="${TMPDIR%/}/jread-ios-build"

# ASC API key（與 Shinkansen 共用；env 可覆寫）
ASC_KEY_ID="${ASC_KEY_ID:-592WJH7U2F}"
ASC_ISSUER_ID="${ASC_ISSUER_ID:-e9b64046-86e6-42a0-b8b6-74e33e91f7f0}"
ASC_PRIVATE_KEY_PATH="${ASC_PRIVATE_KEY_PATH:-$HOME/.appstoreconnect/AuthKey_${ASC_KEY_ID}.p8}"

if [ ! -f "jread/manifest.json" ]; then
  echo "ERROR: jread/manifest.json not found." >&2
  exit 1
fi
if [ ! -d "$PROJECT_FILE" ]; then
  echo "ERROR: $PROJECT_FILE 不存在。請先跑 ./safari-app/ios-bootstrap.sh" >&2
  exit 1
fi
if [ ! -f "$ASC_PRIVATE_KEY_PATH" ]; then
  echo "ERROR: ASC API key 不存在：$ASC_PRIVATE_KEY_PATH" >&2
  exit 1
fi
# review 2026-12-03 G-09：altool 不收金鑰路徑，自己到下面四個位置找 AuthKey_<id>.p8——上面那個檢查過了
# 不代表上傳階段找得到（archive＋export 跑完十幾分鐘後才在最後一步失敗）。要上傳就先確認
if [ "${SKIP_UPLOAD:-0}" != "1" ]; then
  ALTOOL_KEY_FOUND=0
  for d in "./private_keys" "$HOME/private_keys" "$HOME/.private_keys" "$HOME/.appstoreconnect/private_keys"; do
    [ -f "$d/AuthKey_${ASC_KEY_ID}.p8" ] && ALTOOL_KEY_FOUND=1
  done
  if [ "$ALTOOL_KEY_FOUND" != "1" ]; then
    echo "ERROR: altool 找不到 AuthKey_${ASC_KEY_ID}.p8（它只找 ./private_keys、~/private_keys、~/.private_keys、~/.appstoreconnect/private_keys）" >&2
    exit 1
  fi
fi
# 打包的是工作目錄的 jread/：有還沒 commit 的修改就提醒（單獨重傳時容易把改到一半的內容打進 build）
if [ -n "$(git status --porcelain -- jread 2>/dev/null)" ]; then
  echo "⚠️  jread/ 有還沒 commit 的修改，這次打包會包含它們" >&2
fi

VERSION=$(jq -r '.version' jread/manifest.json)
if [ -z "$VERSION" ] || [ "$VERSION" = "null" ]; then
  echo "ERROR: 無法從 manifest 讀 version。" >&2
  exit 1
fi
# BUILD_NUMBER（CFBundleVersion / CURRENT_PROJECT_VERSION）預設 = manifest version。
# 一般 release 每次 bump marketing version、build 跟著等於它即唯一，無需覆寫。
# 例外：要在「不 bump marketing version」下重傳 TestFlight（同 0.8.165 改了內容再測），
# ASC 以 (short version, build) 去重、同 build 重傳被拒——此時用環境變數覆寫成更高的
# 唯一 build（加第四段 .N，保持 0.8.165 < 0.8.165.1 < 下個 release 的 0.8.166 單調）：
#   BUILD_NUMBER=0.8.165.1 ./safari-app/ios-build.sh
BUILD_NUMBER="${BUILD_NUMBER:-$VERSION}"
echo "Building iOS Safari Extension for version: ${VERSION}（build ${BUILD_NUMBER}，TestFlight 軌）"

# 1. 同步 jread/ → Resources/（--delete 移除已不存在舊檔）
echo "==> Sync extension Resources..."
mkdir -p "$EXTENSION_RESOURCES"
rsync -a --delete jread/ "$EXTENSION_RESOURCES/"

# 1.2 App 替身產生檔（v3.0.0）：jreader-app-shim.js 由 jread/lib/host-shim-core.js ＋
#     shim-src/app-backend.js 組出。來源改了卻沒重跑產生器 → 中止（不自動改寫，避免把未審的
#     產生結果打包進 build）
echo "==> Check App shim is generated from sources..."
node tools/build-host-shims.js --check

# 1.5 Safari manifest patch（v0.7.228）：background service worker → event page。
#     iOS Safari 的 MV3 SW 被系統回收後不再喚醒（Apple Forums thread 758346），
#     使用者只能強制關閉 Safari 自救；event page 卸載後可正常重生。
#     詳見 safari-app/patch-safari-manifest.sh。
echo "==> Patch Safari manifest（background → event page）..."
bash safari-app/patch-safari-manifest.sh "$EXTENSION_RESOURCES"

# 2. 版本號同步進 pbxproj
echo "==> Sync version to project.pbxproj..."
sed -i '' -E "s/MARKETING_VERSION = [^;]+;/MARKETING_VERSION = ${VERSION};/g" "$PBXPROJ"
sed -i '' -E "s/CURRENT_PROJECT_VERSION = [^;]+;/CURRENT_PROJECT_VERSION = ${BUILD_NUMBER};/g" "$PBXPROJ"

# 3. archive（manual signing，profile 缺失時先跑 tools/asc-provision-ios.js）
echo "==> xcodebuild archive（iOS device, manual signing: Apple Distribution）..."
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR"
xcodebuild -project "$PROJECT_FILE" \
  -scheme JRead \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$BUILD_DIR/JRead.xcarchive" \
  archive

# 4. exportArchive → .ipa
echo "==> Export .ipa..."
xcodebuild -exportArchive \
  -archivePath "$BUILD_DIR/JRead.xcarchive" \
  -exportPath "$BUILD_DIR/ios-export" \
  -exportOptionsPlist "$EXPORT_OPTS"

IPA="$BUILD_DIR/ios-export/JRead.ipa"
if [ ! -f "$IPA" ]; then
  echo "ERROR: export 後找不到 $IPA" >&2
  ls "$BUILD_DIR/ios-export/" >&2
  exit 1
fi

# 5. Source drift forcing function
#    manifest.json 是唯一受控差異（event page patch）——diff 以 -x 排除後，
#    交由 patch-safari-manifest.sh（冪等）重跑 verify 補上 manifest 檢查。
echo "==> Source drift check..."
DRIFT=$(diff -r --brief -x manifest.json jread/ "$EXTENSION_RESOURCES/" 2>&1 || true)
if [ -n "$DRIFT" ]; then
  echo "ERROR: source drift between jread/ and Resources/:" >&2
  echo "$DRIFT" >&2
  exit 1
fi
bash safari-app/patch-safari-manifest.sh "$EXTENSION_RESOURCES"

# 6. 上傳 App Store Connect（→ TestFlight 處理 5-30 分鐘後可裝）
if [ "${SKIP_UPLOAD:-0}" = "1" ]; then
  echo ""
  echo "SKIP_UPLOAD=1：跳過上傳。.ipa 在 $IPA"
  exit 0
fi
echo "==> altool --validate-app..."
xcrun altool --validate-app -f "$IPA" -t ios \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
echo "==> altool --upload-app..."
xcrun altool --upload-app -f "$IPA" -t ios \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"

echo ""
echo "Done：v${VERSION} 已上傳 App Store Connect。"
echo "ASC 處理（5-30 分鐘）後在 TestFlight 內部測試群組可裝。"
