#!/usr/bin/env bash
# JRead — release 流程
# 前置條件：版本號同步清單（CLAUDE.md 硬規則 1）已全部更新並 commit。
# 動作：
#   0. 只准從 main 發版
#   1. 同步 landing page（docs/index.html）四顆下載鈕與 package-lock.json 的版本號，
#      並把 jread/ 同步進 iOS Resources 鏡像（各自有變更就自動 commit 一筆）
#   2. 跑測試
#   3. 確認 working tree 乾淨（守門：避免雜進使用者未 commit 編輯）；
#      私有的兩個倉庫（.private-git 的 SPEC / CHANGELOG / 協作規則、test/ 的 spec）
#      也要乾淨且已 push——它們被公開 repo 的 .gitignore 擋掉，上一行看不到
#   4. 建 git tag v<ver>；tag 已存在時必須指向 HEAD，否則中止
#   5. push commits + tags（GitHub Actions 收到 tag 後建 Release 上傳
#      Chrome / Firefox / Firefox source / web core 四個 zip），推完再核對遠端 tag 指向 HEAD
#
# 用法：
#   ./release.sh                # 完整流程
#   SKIP_PUSH=1 ./release.sh    # 只跑測試 + 本機 tag，不 push（debug 用）
#
# Safari 軌：macOS 不再產獨立 Developer ID .pkg。Safari 走 iOS 單一 binary
# （TestFlight / App Store），在 Apple Silicon Mac 以 iPad app 執行同時涵蓋
# macOS / iOS / iPadOS。本腳本技術上不處理 iOS，但流程上不是選配——
# Jimmy 2026-06-11 規則：每個 release 都跟發 TestFlight，本腳本成功後一律
# 接跑 ./safari-app/ios-build.sh（步驟與坑見 /release skill 第 5 節 +
# /ios-release skill）。

set -euo pipefail

cd "$(dirname "$0")"

VERSION="$(node -p "require('./jread/manifest.json').version")"
TAG="v${VERSION}"

# 2026-12-26 review R11-02：只從 main 發版。腳本後面推的是「目前分支」，在別的分支（或 detached HEAD）上跑
# 會把 tag 打在不在 main 上的 commit、Actions 照樣建 Release。RELEASE_BRANCH 可覆寫（測試用）
RELEASE_BRANCH="${RELEASE_BRANCH:-main}"
CUR_BRANCH="$(git symbolic-ref --short -q HEAD || true)"
if [[ "${CUR_BRANCH}" != "${RELEASE_BRANCH}" ]]; then
  echo "目前在 ${CUR_BRANCH:-（detached HEAD）}，不是 ${RELEASE_BRANCH}——只從 ${RELEASE_BRANCH} 發版，中止" >&2
  exit 1
fi

# ---- landing page 版本號自動同步 -------------------------------------------
# docs/index.html 四顆下載鈕各印一次版本號。它不在 CLAUDE.md 硬規則 1 的 6 檔
# 同步清單裡、也沒有 forcing spec，實際下場是從 v1.6.1 一路 stale 到 v1.7.37
# 才被發現（Jimmy 2026-08-04 要求檢查 landing page 時揪出）。原始碼裡本來就有
# `<!-- version-start -->` 標記、卻沒有任何腳本在用它——這段補上那個缺口。
# 放在 working tree 守門「之前」：替換若造成變更會自動 commit 一筆，否則守門
# 會擋下自己剛改出來的 diff。
LANDING="docs/index.html"
if [[ -f "${LANDING}" ]]; then
  MARKS="$(grep -c '<!-- version-start -->' "${LANDING}" || true)"
  if [[ "${MARKS}" -eq 0 ]]; then
    echo "警告：${LANDING} 找不到 <!-- version-start --> 標記，版本號未同步" >&2
  else
    # 先確認這個檔案沒有「別的」未 commit 編輯——否則下面的 git add 會把使用者
    # 正在改的東西一起 commit 進版本號同步這筆
    if [[ -n "$(git status --porcelain -- "${LANDING}")" ]]; then
      echo "${LANDING} 有未 commit 變更，請先 commit 或 stash 再 release：" >&2
      git status --short -- "${LANDING}"
      exit 1
    fi
    perl -pi -e "s/(<!-- version-start -->)[^<]*(<!-- version-end -->)/\${1}${VERSION}\${2}/g" "${LANDING}"
    if [[ -n "$(git status --porcelain -- "${LANDING}")" ]]; then
      echo "==> landing page 版本號同步至 ${VERSION}（${MARKS} 處）"
      git add "${LANDING}"
      git commit -q -m "chore(docs): landing page 版本號同步至 ${TAG}"
    else
      echo "==> landing page 版本號已是 ${VERSION}，無需同步"
    fi
  fi
fi

# ---- package-lock.json 版本號自動同步 --------------------------------------
# lockfile 有兩個 version 欄位（根層與 packages[""]），不在 6 檔同步清單裡，
# 實際從 3.11.3 一路 stale 到 3.17.3（2026-12-03 review G-16）。stale 的後果：
# 新環境 npm install 會把它改寫成現行版號 → 工作目錄變髒 → 被下面的守門擋下。
# 做法與 landing page 相同：這裡自動改、有變更就自己 commit 一筆。
LOCK="package-lock.json"
if [[ -f "${LOCK}" ]]; then
  if [[ -n "$(git status --porcelain -- "${LOCK}")" ]]; then
    echo "${LOCK} 有未 commit 變更，請先 commit 或 stash 再 release：" >&2
    git status --short -- "${LOCK}"
    exit 1
  fi
  node -e '
    const fs = require("fs");
    const [file, ver] = process.argv.slice(1);
    const src = fs.readFileSync(file, "utf8");
    const lock = JSON.parse(src);
    if (lock.version === ver && (!lock.packages || !lock.packages[""] || lock.packages[""].version === ver)) process.exit(0);
    lock.version = ver;
    if (lock.packages && lock.packages[""]) lock.packages[""].version = ver;
    fs.writeFileSync(file, JSON.stringify(lock, null, 2) + (src.endsWith("\n") ? "\n" : ""));
  ' "${LOCK}" "${VERSION}"
  if [[ -n "$(git status --porcelain -- "${LOCK}")" ]]; then
    echo "==> ${LOCK} 版本號同步至 ${VERSION}"
    git add "${LOCK}"
    git commit -q -m "chore: package-lock.json 版本號同步至 ${TAG}"
  fi
fi

# ---- iOS 的 Resources 鏡像先同步再打 tag ------------------------------------
# safari-app/…/JRead Extension/Resources/ 是 jread/ 的複本、進版控。原本只有
# safari-app/ios-build.sh 會同步，而它在這支腳本打 tag 之後才跑——每個版本 tag 裡的
# 鏡像都落後一版（實測 v3.28.1 tag 內鏡像的 manifest 是 3.28.0），checkout 舊 tag 直接
# 用 Xcode build 會包到上一版的擴充（2026-12-26 review R11-01，Jimmy 裁定：鏡像仍進版控、
# 打 tag 前先同步）。兩行指令與 ios-build.sh 第 1、1.5 步相同（forcing：
# test/regression/review-1226-rulings.spec.js 驗兩邊的 rsync 指令一字不差）。
# pbxproj 的版本號與 build number 仍由 ios-build.sh 在 tag 之後改（那是另一個檔）。
IOS_RES="safari-app/JRead-iOS/JRead Extension/Resources"
if [[ -d "${IOS_RES}" ]]; then
  if [[ -n "$(git status --porcelain -- "${IOS_RES}")" ]]; then
    echo "${IOS_RES} 有未 commit 變更，請先 commit 或 stash 再 release：" >&2
    git status --short -- "${IOS_RES}"
    exit 1
  fi
  rsync -a --delete jread/ "${IOS_RES}/"
  bash safari-app/patch-safari-manifest.sh "${IOS_RES}"
  if [[ -n "$(git status --porcelain -- "${IOS_RES}")" ]]; then
    echo "==> iOS Resources 鏡像同步至 ${VERSION}"
    git add -- "${IOS_RES}"
    git commit -q -m "chore(ios): Resources 鏡像同步至 ${TAG}"
  fi
fi

echo "==> 跑 npm test"
npm test

echo "==> 檢查 git working tree"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "working tree 不乾淨，請先 commit 或 stash：" >&2
  git status --short
  exit 1
fi

# ---- 私有的兩個倉庫 --------------------------------------------------------
# SPEC.md / CHANGELOG.md / 協作規則住 .private-git（work-tree 同一個根目錄）、
# spec 與 fixture 住 test/ 自己的 repo，兩者都被公開 repo 的 .gitignore 擋掉：
# 上面的守門看不到、npm test 讀磁碟照樣全綠。這裡是唯一一定會跑到的地方
# （2026-12-03 review G-05）。目錄不存在就略過（CI、外人 clone 沒有這兩個倉庫）。
# 驗：兩個倉庫沒有未 commit 的變更、沒有還沒 push 的 commit。
# 不驗：遠端是否真的收到（rev-list 比的是本機記得的上游位置，不連線）。
check_side_repo() {
  local name="$1" untracked="$2"; shift 2
  local dirty ahead
  dirty="$("$@" status --porcelain "--untracked-files=${untracked}")"
  if [[ -n "${dirty}" ]]; then
    echo "${name} 有未 commit 的變更，請先 commit + push 再 release：" >&2
    echo "${dirty}" >&2
    exit 1
  fi
  if [[ "${SKIP_PUSH:-0}" != "1" ]]; then
    if ! ahead="$("$@" rev-list --count '@{u}..HEAD' 2>/dev/null)"; then
      echo "${name} 的目前分支沒有設定上游，無法確認是否已 push" >&2
      exit 1
    fi
    if [[ "${ahead}" != "0" ]]; then
      echo "${name} 有 ${ahead} 筆 commit 還沒 push，請先 push 再 release" >&2
      exit 1
    fi
  fi
}
if [[ -d .private-git ]]; then
  echo "==> 檢查 .private-git（SPEC / CHANGELOG / 協作規則）"
  # 這個倉庫只追蹤少數幾個檔，untracked 是整個公開 repo 的內容，不看
  check_side_repo ".private-git" no git --git-dir=.private-git --work-tree=.
fi
if [[ -e test/.git ]]; then
  echo "==> 檢查 test/（私有測試 repo）"
  check_side_repo "test/" normal git -C test
fi

echo "==> 目前版本：${VERSION}"

# v2.6.0：web core（JReader 網頁版 host vendor 的產物）。本機先產一份到 dist/ 當早期檢查
# （白名單缺檔會在這裡就失敗）；Release 上的權威版本由 GitHub Actions 產
echo "==> 產出 web core"
node tools/build-web-core.js

# tag 已存在時必須指向 HEAD（2026-12-03 review G-04）。兩條實際會走到的路徑：
# reset --soft 撤掉 bump commit 後 tag 留在孤兒 commit；SKIP_PUSH=1 建了本機 tag
# 之後又多 commit 一筆。舊寫法「已存在就略過」會把指向舊 commit 的 tag 推出去，
# Actions 從錯的 commit 建 Release，而 main 上的 code 是對的、事後很難察覺。
# 不自動 tag -f：那是破壞性操作，要人確認。
HEAD_SHA="$(git rev-parse HEAD)"
if git rev-parse "${TAG}" >/dev/null 2>&1; then
  TAG_SHA="$(git rev-parse "${TAG}^{commit}")"
  if [[ "${TAG_SHA}" != "${HEAD_SHA}" ]]; then
    echo "tag ${TAG} 已存在，但指向的不是 HEAD：" >&2
    echo "  tag  ${TAG_SHA}" >&2
    echo "  HEAD ${HEAD_SHA}" >&2
    echo "這一版若還沒發出去：確認後手動移 tag（git tag -f ${TAG}）再重跑；已發出去就 bump 新版號" >&2
    exit 1
  fi
  echo "tag ${TAG} 已存在且指向 HEAD，略過 tag 動作"
else
  echo "==> 建立 tag ${TAG}"
  git tag "${TAG}"
fi

if [[ "${SKIP_PUSH:-0}" = "1" ]]; then
  echo "==> SKIP_PUSH=1，跳過 push。如要推送：git push --atomic origin HEAD refs/tags/${TAG}"
  exit 0
fi

# 2026-12-26 review R11-02：只推目前分支與這一版的 tag，而且一次推完。
#   - 舊寫法 `git push --tags` 會把本機所有還沒推的 tag 一起推出去（例如某次 SKIP_PUSH=1 試跑留下、後來作廢的
#     tag），任何 v* tag 都會觸發 Actions 建 Release
#   - 兩次 push 不是原子操作：commit 推上去、tag 沒推成功時，main 已經是新版卻沒有 Release
echo "==> 推送 commits + ${TAG} 到 origin"
git push --atomic origin HEAD "refs/tags/${TAG}"

# 推完核對遠端 tag：本機 tag 對、遠端卻留著舊的（之前推過同名 tag）時，
# git push --tags 只會印 rejected、不會失敗在這裡看得到的地方
REMOTE_SHA="$(git ls-remote --tags origin "refs/tags/${TAG}^{}" | cut -f1)"
[[ -n "${REMOTE_SHA}" ]] || REMOTE_SHA="$(git ls-remote --tags origin "refs/tags/${TAG}" | cut -f1)"
if [[ "${REMOTE_SHA}" != "${HEAD_SHA}" ]]; then
  echo "遠端的 tag ${TAG} 指向的不是 HEAD：" >&2
  echo "  遠端 ${REMOTE_SHA:-（沒有這個 tag）}" >&2
  echo "  HEAD ${HEAD_SHA}" >&2
  exit 1
fi

echo ""
echo "==> ${TAG} 已推送。GitHub Release 內容："
echo "   - jread-${TAG}.zip（Chrome，Actions 產）"
echo "   - jread-firefox-${TAG}.zip（Firefox sideload，Actions 產）"
echo "   - jread-firefox-${TAG}-source.zip（AMO source，Actions 產）"
echo "   - jread-web-core-${VERSION}.zip（JReader 網頁版 host 用，Actions 產；本機 dist/ 也有一份）"
echo "   進度：https://github.com/jimmysu0309/JRead/actions"
echo "   Release：https://github.com/jimmysu0309/JRead/releases/tag/${TAG}"
