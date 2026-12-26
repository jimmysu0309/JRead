// JRead — 自訂快速鍵 content script（v0.7.218）
//
// 動機：Safari（含 iOS / iPadOS）沒有使用者自訂快速鍵入口（Chrome 有
// chrome://extensions/shortcuts），iPad 外接鍵盤使用者完全無法改鍵。
// Safari 也不支援 commands.update()——manifest suggested_key 是死的。
// 唯一通用解是 content script 層自己攔 keydown：options 錄製的組合存
// storage.sync.customShortcuts，這裡比對命中後 dispatch。
// v0.7.228：toggle 類指令走 main.js dispatchLocalCommand（content 端本地
// dispatch，含 YouTube 模式重導；與 3 指手勢 / manifest 預設鍵同一條決策，
// 單一資料源）——iOS Safari SW 被回收後不再喚醒（Apple Forums 758346），
// 繞 SW 的觸發在 iOS 會隨時間失效。send-to-readwise 仍送 CUSTOM_COMMAND
// 給 SW（Readwise API 呼叫住在 SW）。
//
// 與 manifest 預設鍵的關係：預設鍵在 browser 層、程式停不掉，兩者並存。
// shortcut-utils.validate 拒絕「自訂值 == 預設值」避免同一按鍵雙觸發。
//
// 已知限制（與 browser 層快速鍵的差異）：
//   - 位址列 / devtools focus 時頁面收不到 keydown，自訂鍵無效
//   - content script 沒注入的頁（chrome:// 等）無效
//   這些情境 manifest 預設鍵（browser 層）仍然有效，作為 fallback。
//
// v3.28.1：Safari 上預設鍵也在這裡接（fallback）。macOS 27.3.1 的「加入 Dock」網頁 App
// 沒有「編輯 → 延伸功能動作」選單、不派送 commands.onCommand，⌥ 預設鍵整組失效；同一個
// 按鍵則會以 keydown 傳進網頁（Jimmy 2026-12-22 在 YouTube 網頁 App 搜尋框按 ⌥Y 出現 ¥）。
// 一般 Safari 分頁由瀏覽器層先吃掉，頁面收不到，這條不會跑。萬一兩層都收到同一次按鍵，
// claimCommand 保證 toggle 類指令只執行一次（main.js 的 DISPATCH_COMMAND 也來問）。
// 只看 runtime 是不是 Safari、不看 display-mode。Chrome / Firefox 的 commands 可靠，不開。
//
// 順序 invariant：keydown listener 在 content script 載入時註冊——早於
// main.js 的 keyguardHandler（enterReaderMode 時才動態 addEventListener）。
// capture phase 同 phase listener 按註冊順序執行，所以 keyguard 的
// stopImmediatePropagation 擋不到這裡；反向（本檔命中後 stopImmediate-
// Propagation）會擋掉 keyguard / space-scroll，但命中 = 使用者按了含
// ⌥/⌃ 的自訂組合，本來就該被本檔獨佔。
(function () {
  'use strict';

  const NS = window.__JRead;
  const SC = window.__JReadShortcuts;
  if (!NS || !SC) return;
  if (NS.customShortcuts) return; // 防重複注入（SPA 導航再注入保險）

  // command → shortcut 物件（null = 未自訂）。storage 載回前是 null（整張表
  // 還沒到，keydown 全放行——不能用空表代替，否則載入競態時誤判「未設定」）。
  let table = null;

  function loadTable() {
    // context invalidated guard（extension reload 後舊 content script 殘留）
    if (!browser || !browser.runtime || !browser.runtime.id || !browser.storage || !browser.storage.sync) return;
    try {
      // v0.8.164：browser.storage.sync.get 原生 Promise（reject 即 no-op，保留舊 table）
      browser.storage.sync.get({ customShortcuts: {} }).then((values) => {
        table = SC.sanitizeTable(values && values.customShortcuts);
      }).catch(() => {});
    } catch (_) { /* context 失效 race，silently no-op */ }
  }

  // options 改鍵即時生效（不必 reload 頁面）
  if (browser.storage && browser.storage.onChanged) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' || !('customShortcuts' in changes)) return;
      table = SC.sanitizeTable(changes.customShortcuts.newValue);
    });
  }

  // 同一次按鍵可能從兩層進來（'key'＝網頁 keydown、'browser'＝commands → SW →
  // DISPATCH_COMMAND）：先到的執行，另一層在 CLAIM_MS 內送來同一個指令就略過。
  // 同一層連按不擋（使用者真的按了兩次）。
  const CLAIM_MS = 600;
  let lastClaim = null;
  function claimCommand(cmd, source) {
    const now = Date.now();
    if (lastClaim && lastClaim.cmd === cmd && lastClaim.source !== source && now - lastClaim.at < CLAIM_MS) return false;
    lastClaim = { cmd, source, at: now };
    return true;
  }

  // 預設鍵 fallback：命中回 true（按鍵已處理）
  function handleDefaultKey(e) {
    if (!(NS.isSafariRuntime && NS.isSafariRuntime())) return false;
    if (typeof NS.dispatchLocalCommand !== 'function') return false;
    const cmd = SC.COMMANDS.find((c) => SC.matches(e, SC.MANIFEST_DEFAULTS[c]));
    if (!cmd) return false;
    // preventDefault 擋掉 ⌥+字母的字元輸入（¥ / ® / π）
    e.preventDefault();
    e.stopImmediatePropagation();
    // 按住不放只算一次（瀏覽器層指令也不會連發 toggle）
    if (e.repeat) return true;
    if (NS.imageViewer && NS.imageViewer.isOpen()) return true;
    if (!claimCommand(cmd, 'key')) return true;
    // 送出走頁面自己的送出流程：網頁 App 的背景程式不一定叫得醒，不經 SW
    NS.dispatchLocalCommand(cmd === 'send-to-readwise' ? 'send-to-service' : cmd);
    return true;
  }

  function onKeyDown(e) {
    // IME 中文輸入第一階段不攔（與 keyguard 同規則）——但僅在「沒按 ⌥/⌃」時
    // 才當輸入跳過。macOS / Chrome 的 dead-key 字母（⌥E / ⌥U / ⌥I / ⌥N / ⌥`）
    // 會帶 isComposing / keyCode 229，但那其實是使用者按了含 ⌥ 的快速鍵，不能漏掉。
    if ((e.isComposing || e.keyCode === 229) && !e.altKey && !e.ctrlKey) return;
    if (handleDefaultKey(e)) return;
    if (!table) return;
    for (const cmd of SC.COMMANDS) {
      const s = table[cmd];
      if (s && SC.matches(e, s)) {
        // preventDefault：擋掉 macOS ⌥+字母的 dead-key 字元輸入（® 等）；
        // stopImmediatePropagation：擋掉 page JS 同 phase listener（與
        // browser 層快速鍵「頁面收不到」的行為對齊）。
        e.preventDefault();
        e.stopImmediatePropagation();
        // v3.28.6（review 2026-12-26 R7-02）：按住不放只算一次（按鍵照樣吃掉）。預設鍵那條 v3.28.1
        // 就有擋，自訂鍵這條漏了——自訂成 ⌃R 按住半秒以上，閱讀模式會以按鍵重複的速率反覆進出
        if (e.repeat) return;
        // v2.5.27：圖片預覽開著時自訂快速鍵不作用在底下的文章（按鍵照樣吃掉）
        if (NS.imageViewer && NS.imageViewer.isOpen()) return;
        // v0.7.228：toggle 類指令直接本地 dispatch（main.js dispatchLocalCommand，
        // 含 cross-mode 重導）——iOS Safari SW 被系統回收後不再喚醒（Apple Forums
        // thread 758346），round-trip SW 的觸發會隨時間失效。send-to-readwise
        // 的 Readwise API 呼叫住在 SW、無法本地化，仍走 CUSTOM_COMMAND（SW 死亡
        // 時失效，靠 manifest 雙宣告 event page 修法兜底）。
        if (cmd !== 'send-to-readwise' && typeof NS.dispatchLocalCommand === 'function') {
          NS.dispatchLocalCommand(cmd);
          return;
        }
        NS.safeSendMessage({ type: NS.MSG.CUSTOM_COMMAND, payload: { command: cmd } });
        return;
      }
    }
  }
  // 注意：input / textarea focus 時也觸發——與 browser 層 commands 行為一致
  // （組合必含 ⌥/⌃，validate 已擋掉會干擾打字的單鍵 / ⇧ 組合）。
  window.addEventListener('keydown', onKeyDown, true);

  NS.customShortcuts = { installed: true, claimCommand };
  loadTable();
})();
