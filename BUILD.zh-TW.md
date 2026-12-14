[English](BUILD.md) | **繁體中文**

# JRead Firefox — 給 AMO 審查者的建置說明

這份文件說明怎麼從隨附的 source ZIP（`jread-firefox-vX.Y.Z-source.zip`）重建送審的 Firefox 擴充 ZIP（`jread-firefox-vX.Y.Z.zip`）。

建置過程**非常單純**：只跑一次 `jq`，改寫 `manifest.json` 裡的幾行 JSON。**沒有**壓縮、打包、轉譯或任何其他程式碼轉換。送審 ZIP 裡所有 `.js` / `.css` / `.html` 檔都和原始碼逐位元組相同。

---

## 需要的工具

- bash 3.2+
- [jq](https://jqlang.org/) 1.6+
- `zip`（Linux / macOS 內建；Windows 請透過 WSL 或 Git Bash 安裝）

安裝 jq：

```bash
# macOS
brew install jq

# Ubuntu / Debian
sudo apt-get install jq

# Windows (winget)
winget install jqlang.jq
```

---

## 建置步驟

1. 解開 source ZIP，解開後應該看到：
   ```
   jread/
     manifest.json
     background/
     content/
     popup/
     options/
     assets/
     ...
   tools/
     firefox-build.sh
   BUILD.md  (英文版說明)
   BUILD.zh-TW.md  (本檔)
   LICENSE
   ```

2. 在解開後的根目錄執行建置 script：

   ```bash
   chmod +x tools/firefox-build.sh
   ./tools/firefox-build.sh
   ```

3. 產出：目前目錄下的 `jread-firefox-vX.Y.Z.zip`，和送審的 Firefox ZIP 逐位元組相同（ZIP 時間戳記這類中繼資料除外）

---

## 建置做了什麼

repo 裡的 `jread/manifest.json` 是 **Chrome 版**（宣告 `background.service_worker`）。Chrome MV3 遇到 `background.scripts` 鍵會發出警告拒絕（「requires manifest version 2 or lower」），Firefox MV3 則完全不支援 `background.service_worker`。兩個瀏覽器的規則互相衝突，一份 manifest 無法同時適用。

建置只做一項轉換，用 `jq` 完成：

```bash
jq '.background = {"scripts": ["lib/logger.js", "lib/i18n.js", "lib/instapaper.js", "popup/popup-core.js", "content/settings-defaults.js", "lib/app-sync.js", "background/service-worker.js"]} |
    .browser_specific_settings.gecko.strict_min_version = "140.0" |
    .browser_specific_settings.gecko_android.strict_min_version = "142.0" |
    .browser_specific_settings.gecko.data_collection_permissions = {"required": ["none"], "optional": ["websiteContent", "browsingActivity", "authenticationInfo"]}' \
    jread/manifest.json > firefox-build/manifest.json
```

這會：

1. 把 `background.service_worker` 換成 `background.scripts`（Firefox MV3 event page 形式的背景頁要求的寫法）。script 順序有意義：六個依賴檔（logger、介面字串 `lib/i18n.js`、Instapaper client、`popup/popup-core.js`、設定預設值、app-sync）必須在 `background/service-worker.js` 之前載入，service worker 排最後，因為它用到前面那些檔案定義的函式。在 Chrome 上，同一組檔案是在 service worker 開頭用 `importScripts(...)` 載入（外面包 `typeof importScripts === 'function'` 判斷，在 Firefox 的 event page 環境裡這些呼叫不會執行）
2. 加上 `browser_specific_settings.gecko.strict_min_version: "140.0"`（認得 `data_collection_permissions` 的第一個版本；`world: "MAIN"` 的 content script 需要 128）
3. 加上 `browser_specific_settings.gecko_android.strict_min_version: "142.0"`（Android 版 Firefox 有資料同意機制的第一個版本）
4. 加上 `browser_specific_settings.gecko.data_collection_permissions`：`"required": ["none"]` 與 `"optional": ["websiteContent", "browsingActivity", "authenticationInfo"]`（Mozilla 2025 年起的內建資料同意規則）。安裝後不會傳出任何資料；使用者連結稍後閱讀或 AI 服務之後，JRead 才把文章內容、文章網址與使用者填的憑證從瀏覽器直接送到那個服務，中間沒有任何 JRead 控制的伺服器。設定頁在使用者按下「同意並繼續」時用 `permissions.request()` 要求這項選用權限，同意之前擴充頁面與背景發出的對外 `fetch` 一律被拒（`popup/popup-core.js`「Firefox 資料傳輸同意」）。見[隱私權政策](https://reader.jread.app/privacy.html)

其他所有檔案（`background/*.js`、`content/*.js`、`popup/*`、`options/*`、`lib/*`、圖示、CSS）原樣複製。

### Instapaper（v1.6.0 / v1.9.22）——背景 script 的說明

Instapaper client（`lib/instapaper.js`）和它被 gitignore 的 consumer 金鑰（`lib/instapaper-keys.js`）的載入方式：popup / options / reader 頁面用 `<script>` 標籤；Chrome service worker 用 `importScripts`（金鑰包在 try/catch 裡，缺金鑰檔就什麼都不做）；v1.9.22 起 Firefox 的 `background.scripts` 陣列與 Safari event page（`background/background.html`）也載入——和 SW 的 `importScripts` 是同一組檔案，兩份 event page 清單共用同一個順序（`logger`、`i18n`、`instapaper-keys`、`instapaper`、`popup-core`、`settings-defaults`、`app-sync`、`service-worker`）。v3.26.12 起 Firefox 的清單不列 `instapaper-keys`：金鑰檔從不放進 Firefox 套件，`background.scripts` 指向不存在的檔案在 AMO 是 linter 錯誤（`MANIFEST_BACKGROUND_FILE_NOT_FOUND`），兩份清單只差這一支。商店版缺金鑰檔在每個平台都無害：404 的 `<script src>` 只會被跳過，event page 其餘部分照常載入，`getInstapaperConsumerKeys()` 回傳 `null` → Instapaper 回報 `CONFIG`（「此版本未內建 Instapaper 金鑰」），Readwise 照常可用。v1.9.22 以前 event page 完全沒載 client，所以快速鍵 / 長按送出只有在 Chrome 能送到 Instapaper（Firefox / Safari 就算有金鑰也一律回報 `CONFIG`）。`test/regression/ios-build.spec.js` 強制三份清單（SW `importScripts`、`background.html`、`firefox-build.sh`）保持一致。

---

## 驗證建置產物

跑完 `tools/firefox-build.sh` 後，檢查改寫過的 manifest：

```bash
unzip -p jread-firefox-vX.Y.Z.zip manifest.json | jq '{version, background, browser_specific_settings}'
```

預期輸出：

```json
{
  "version": "X.Y.Z",
  "background": {
    "scripts": [
      "lib/logger.js",
      "lib/i18n.js",
      "lib/instapaper.js",
      "popup/popup-core.js",
      "content/settings-defaults.js",
      "lib/app-sync.js",
      "background/service-worker.js"
    ]
  },
  "browser_specific_settings": {
    "gecko": {
      "id": "jread@jimmy.zm.su",
      "strict_min_version": "140.0",
      "data_collection_permissions": {
        "required": ["none"],
        "optional": ["websiteContent", "browsingActivity", "authenticationInfo"]
      }
    },
    "gecko_android": {
      "strict_min_version": "142.0"
    }
  }
}
```

---

## 原始碼 repo

公開 repo：https://github.com/jimmysu0309/JRead

Chrome 版（原樣的 `jread/manifest.json`）是唯一的權威來源。Firefox 建置 script 在 `tools/firefox-build.sh`，`.github/workflows/release.yml` 也呼叫它，確保 CI 產物可重現。

授權：見 repo 裡的 `LICENSE`。

---

## AMO 原始碼送審問卷——快速答案

方便起見，AMO 原始碼送審表單常見問題的答案：

| 問題 | 答案 |
|---|---|
| 是否用任何工具編譯 / 壓縮 / 處理原始碼？ | 是——只用 `jq` 改寫 `manifest.json` 的幾行 JSON，不轉換任何 JS / CSS / HTML |
| 是否使用第三方函式庫？ | 沒有，所有程式碼都是自己寫的 |
| 建置環境 | bash + jq + zip（任何 Linux / macOS / WSL） |
| 怎麼重現 | `./tools/firefox-build.sh`（見上方步驟） |
