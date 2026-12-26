// JRead — Options
// 進階設定欄位（主題 / 字級 / 標題字級 / 版心寬度 / 字重 已移到 popup 即時調整）。

// v0.8.16：DEFAULTS 改讀 settings-defaults.js 單一資料源（由 options.html
// `<script src="../content/settings-defaults.js">` 在 options.js 之前載入）。
// 原本 options 自宣告一份預設值 literal、靠 forcing spec 校對防 drift（CLAUDE.md
// 工作流原則 5）。shared 是 superset；options 實際只儲存 `fields` 列出的 9 欄
// + customShortcuts + autoEnableDomains，多出的預設 key 僅作 storage.get fallback、
// 不影響儲存範圍。titleFontSize 等欄位自動齊備（修掉 popup 缺 titleFontSize 的舊 drift）。
const DEFAULTS = window.__JReadSettingsDefaults;

// v3.16.0：介面多語系（lib/i18n.js；晚綁定，沒載入時退回繁中）
function _t(s, p) { var I = globalThis.__JReadI18n; return I ? I.t(s, p) : (p ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return k in p ? p[k] : m; }) : s); }

// v0.8.158：theme / fontSize / titleFontSize / contentWidth / fontWeight 已移到
// popup（工具列圖示選單）即時調整，options 不再列出這幾欄（避免雙入口 drift）。
const fields = ['uiLanguage', 'storageService', 'readwiseToken', 'jreaderUrl', 'jreaderToken', 'readwiseSummary', 'aiProvider', 'geminiApiKey', 'geminiModel', 'claudeApiKey', 'claudeModel', 'openaiApiKey', 'openaiModel', 'compatBaseUrl', 'compatApiKey', 'compatModel', 'debugLog', 'blockPageShortcuts', 'pangu', 'linkFollowReader', 'editModeEnabled', 'idleCursorHide', 'mouseRevealButtons', 'spaceScrollRatio', 'positionMemoryDays', 'threeFingerTap', 'floatingIcon', 'floatingIconSize', 'progressBarStyle', 'feedFontScale', 'feedTitleLines', 'feedSummaryLines', 'feedShowProgress', 'appIcon'];

// v0.8.154：懸浮按鈕啟用旗標的解析（settings-defaults.js 單一資料源）。
// 未設過（非 boolean）時一律預設勾（v0.8.158）——checkbox 顯示初值與
// content/floating-icon.js 走同一個 resolver，不在 options 另寫一份判定。
const resolveFloatingIconEnabled = window.__JReadResolveFloatingIconEnabled || ((v) => v === true);

// v1.7.37：進度條皮膚白名單（settings-defaults.js 單一資料源，不在此另寫一份）
const PROGRESS_BAR_STYLES = window.__JReadProgressBarStyles || ['hairline'];


// v2.2.13：App 圖示白名單（settings-defaults.js 單一資料源）
const APP_ICONS = window.__JReadAppIcons || ['default'];

document.getElementById('version').textContent = browser.runtime.getManifest().version;

// ---- 快速鍵 recorder（v0.7.218）--------------------------------------
// 點 recorder 進入錄製狀態 → window keydown capture 抓組合 → validate →
// 寫回 storage.sync.customShortcuts 整張表。比對 / 驗證 / 格式化邏輯共用
// content/shortcut-utils.js（window.__JReadShortcuts），與 content script
// 的 keydown 比對單一資料源。
const SC = window.__JReadShortcuts;
let shortcutTable = SC.sanitizeTable(null); // 全部 command key 皆 null（key 清單見 SC.COMMANDS）
let recordingCmd = null;                    // 錄製中的 command（null = 沒在錄）

// runtime 偵測（依 extension URL 前綴，非 OS / build flag）：
//   chrome-extension:// → Chrome、moz-extension:// → Firefox、其餘 → Safari
//   （safari-web-extension:// 涵蓋 macOS / iPadOS / iOS Safari）。
// body class 讓「說明文字依引擎切換」純 CSS 完成（不需額外 JS）；
// isSafariRuntime 餵給 validate 的 requireCtrl——Safari 自訂鍵必含 ⌃ Control。
// 2026-11-15 review E-08：scheme 比對讀 settings-defaults.js __JReadPlatform.runtimeKindOf。
// 這裡的 'safari' 是「非 Chrome、非 Firefox」——含 iOS App 內建 JReader（jread-app://），
// 比 NS.isSafariRuntime（只認 safari-web-extension://）寬，刻意保留
const PLATFORM = window.__JReadPlatform;
const runtimeKind = PLATFORM.runtimeKindOf(browser.runtime.getURL(''));
const runtime = (runtimeKind === 'chrome' || runtimeKind === 'firefox') ? runtimeKind : 'safari';
document.body.classList.add('runtime-' + runtime);
const isSafariRuntime = (runtime === 'safari');
// v3.3.0：iOS App 內建 JReader（jread-app://）開的設定頁——body 加 runtime-app，
// options.html 的 [data-app-hide] 區塊（App 用不到的設定）整段隱藏
const isAppRuntime = String(browser.runtime.getURL('')).indexOf('jread-app:') === 0;
if (isAppRuntime) document.body.classList.add('runtime-app');

// v0.8.163：三指輕點切換是觸控裝置（iPhone / iPad，maxTouchPoints >= 3）專屬手勢。
// 桌面 Chrome / macOS Safari（含 iOS build 跑在 Mac，無觸控螢幕 maxTouchPoints=0）
// 顯示這個開關只會誤導——touch-gestures.js 在非觸控裝置根本不安裝辨識器（同門檻
// maxTouchPoints >= 3），開了也無效。門檻與 popup footer 手勢提示一致。非觸控整列隱藏。
if (!PLATFORM.supportsThreeFingerTap(navigator.maxTouchPoints)) {
  const tfField = document.getElementById('threeFingerTap');
  const field = tfField && tfField.closest('.field');
  if (field) field.hidden = true;
}

// v2.2.13：「App 圖示」只在 iPhone / iPad 的 Safari 顯示——換的是 JRead iOS App 的主畫面圖示，
// Chrome / Firefox 沒有 App，iOS build 跑在 Mac（maxTouchPoints=0）不支援替代圖示。
// 門檻同上方三指輕點：Safari runtime + 觸控螢幕。
if (isSafariRuntime && PLATFORM.hasTouchScreen(navigator.maxTouchPoints)) {
  const sec = document.getElementById('appIconSection');
  if (sec) sec.hidden = false;
}

// hint 文字加 ⚠ 前綴（空字串不撐空間，CSS :not(:empty) 才上 amber 底框）
function shortcutHint(msg) {
  document.getElementById('shortcut-hint').textContent = msg ? '⚠ ' + msg : '';
}

// 錄製被拒時讓該 recorder 紅框 + 抖動閃一下（~1.2s 後移除）
function flashRecorderInvalid(cmd) {
  const btn = document.getElementById('sc-' + cmd);
  if (!btn) return;
  btn.classList.remove('invalid'); // 連續被拒時重啟動畫
  // 強制 reflow 讓 animation 重新觸發
  void btn.offsetWidth;
  btn.classList.add('invalid');
  setTimeout(() => btn.classList.remove('invalid'), 1200);
}

function renderShortcuts() {
  SC.COMMANDS.forEach((cmd) => {
    const btn = document.getElementById('sc-' + cmd);
    const clearBtn = document.getElementById('sc-clear-' + cmd);
    if (!btn) return;
    const custom = shortcutTable[cmd];
    const def = SC.MANIFEST_DEFAULTS[cmd];
    if (recordingCmd === cmd) {
      btn.textContent = _t('按下組合鍵…');
    } else if (custom) {
      btn.textContent = SC.format(custom);
    } else {
      btn.textContent = def ? _t('{key}（預設）', { key: SC.format(def) }) : _t('未設定');
    }
    btn.classList.toggle('recording', recordingCmd === cmd);
    btn.classList.toggle('is-default', !custom && recordingCmd !== cmd);
    if (clearBtn) clearBtn.disabled = !custom;
  });
}

function saveShortcuts() {
  showSaving();
  browser.storage.sync.set({ customShortcuts: shortcutTable }).then(flashSaved).catch(flashSaveError);
}

SC.COMMANDS.forEach((cmd) => {
  document.getElementById('sc-' + cmd).addEventListener('click', () => {
    // 再點同一顆 = 取消錄製
    recordingCmd = recordingCmd === cmd ? null : cmd;
    shortcutHint('');
    renderShortcuts();
  });
  document.getElementById('sc-clear-' + cmd).addEventListener('click', () => {
    shortcutTable[cmd] = null;
    recordingCmd = null;
    shortcutHint('');
    saveShortcuts();
    renderShortcuts();
  });
});

// 錄製用 keydown：capture phase 搶在頁面其他 handler 前
window.addEventListener('keydown', (e) => {
  if (!recordingCmd) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.code === 'Escape') { // 取消錄製
    recordingCmd = null;
    renderShortcuts();
    return;
  }
  const s = SC.eventToShortcut(e);
  if (!s) return; // 純 modifier 鍵——組合未完成，等下一鍵
  const rejectedCmd = recordingCmd; // flash 用——下面會把 recordingCmd 清掉
  const v = SC.validate(s, { requireCtrl: isSafariRuntime });
  if (!v.ok) {
    shortcutHint(v.reason);
    recordingCmd = null;
    renderShortcuts();
    flashRecorderInvalid(rejectedCmd);
    return;
  }
  // 與其他指令的「生效鍵」（自訂值 || 內建預設）衝突檢查
  for (const other of SC.COMMANDS) {
    if (other === recordingCmd) continue;
    const effective = shortcutTable[other] || SC.MANIFEST_DEFAULTS[other];
    if (effective && SC.shortcutEquals(s, effective)) {
      shortcutHint(_t('{key} 已指派給其他指令', { key: SC.format(s) }));
      recordingCmd = null;
      renderShortcuts();
      flashRecorderInvalid(rejectedCmd);
      return;
    }
  }
  shortcutTable[recordingCmd] = s;
  recordingCmd = null;
  shortcutHint('');
  saveShortcuts();
  renderShortcuts();
}, true);

// ---- 欄位 ↔ DOM 雙向轉換（單一資料源，load 與 storage.onChanged 共用）------
// v0.8.35：原本 save() 把 9 欄全部從 DOM 讀回整包重寫——options 分頁開著時，
// popup（或另一個 options 分頁）寫入的變更會被本頁 DOM 殘留值無聲蓋回（stale
// overwrite，CLAUDE.md 工作流原則 5 的雙 path drift）。改成：
//   1. 每欄 change 只寫該欄（diff write）
//   2. storage.onChanged 把其他 context 的變更同步回本頁 DOM（全欄位，不只
//      autoEnableDomains）
function readFieldFromDom(id) {
  const el = document.getElementById(id);
  switch (id) {
    case 'spaceScrollRatio': case 'positionMemoryDays': case 'feedFontScale': {
      // v0.8.36：number input 的 min/max 屬性不阻止手動輸入超界值或留空
      // （Number('') = 0 → contentWidth 存 0）。以 input 自身的 min/max 為
      // clamp 範圍（單一資料源在 HTML），空值 / NaN 退回 shared 預設值——
      // 與 popup 端 clamp() 防護對齊（原本兩條寫入 path 驗證不一致）
      let n = Number(el.value);
      if (el.value === '' || !Number.isFinite(n)) n = Number(DEFAULTS[id]);
      if (typeof el.min === 'string' && el.min !== '') n = Math.max(Number(el.min), n);
      if (typeof el.max === 'string' && el.max !== '') n = Math.min(Number(el.max), n);
      // v3.28.8（review 2026-12-26 R10-05）：修正後的值寫回輸入框。原本存的是修正值、框裡留著打的數字；
      // 修正值剛好等於原本存的值時 storage 沒變化、不會有 onChanged 回填，畫面就一直顯示錯的
      if (String(n) !== el.value) el.value = String(n);
      return n;
    }
    case 'threeFingerTap': case 'floatingIcon': case 'mouseRevealButtons':
    // v1.7.62：idleCursorHide 排在 blockPageShortcuts 之前而非接在鏈尾——
    // keyguard.spec.js 用「case 'blockPageShortcuts' 之後 120 字元內要出現
    // .checked」的鄰近性 regex 當 forcing function，接在尾端會把它推出視窗。
    case 'idleCursorHide':
    case 'feedShowProgress':   // v3.20.0
    case 'debugLog':
    case 'blockPageShortcuts': case 'pangu': case 'linkFollowReader': case 'editModeEnabled': case 'readwiseSummary':
      return el.checked;
    case 'floatingIconSize': {
      // v3.7.1：radio 群；未勾選 / 未知值退回預設（settings-defaults 單一資料源）
      const checked = el.querySelector('input[name="floatingIconSize"]:checked');
      const v = checked ? checked.value : null;
      return ['small', 'medium', 'large'].indexOf(v) >= 0 ? v : DEFAULTS.floatingIconSize;
    }
    case 'feedTitleLines': case 'feedSummaryLines': {
      // v3.7.0：radio 群（wrapper id）；數字存數字，'all' 存字串。未勾選 / 未知值退回預設
      const checked = el.querySelector('input[name="' + id + '"]:checked');
      const v = checked ? checked.value : null;
      if (id === 'feedSummaryLines' && v === 'all') return 'all';
      const n = Number(v);
      const ok = id === 'feedTitleLines' ? [1, 2, 3] : [0, 1, 2, 3];
      return v !== null && ok.indexOf(n) !== -1 ? n : DEFAULTS[id];
    }
    case 'progressBarStyle': {
      // v1.7.37：radio 群（細線 / 描邊 / 描邊＋軌道 / 加高）；el 是 wrapper。
      // 白名單取自 settings-defaults.js 單一資料源，未勾選 / 未知值退回預設。
      const checked = el.querySelector('input[name="progressBarStyle"]:checked');
      const v = checked ? checked.value : null;
      return PROGRESS_BAR_STYLES.indexOf(v) >= 0 ? v : DEFAULTS.progressBarStyle;
    }
    case 'appIcon': {
      // v2.2.13：radio 群（wrapper id=appIcon）；未勾選 / 未知值退回預設
      const checked = el.querySelector('input[name="appIcon"]:checked');
      const v = checked ? checked.value : null;
      return APP_ICONS.indexOf(v) >= 0 ? v : DEFAULTS.appIcon;
    }
    case 'jreaderUrl': {
      // v3.4.0：沒寫協定自動補 https://（popup-core.withDefaultScheme 單一資料源），
      // 補完回填輸入框——使用者看得到實際存下的網址
      const P = window.__JReadPopup;
      const v = P && typeof P.withDefaultScheme === 'function' ? P.withDefaultScheme(el.value) : el.value.trim();
      if (el.value !== v) el.value = v;
      return v;
    }
    case 'readwiseToken': case 'geminiApiKey': case 'jreaderToken':
    // v3.13.0：AI 供應商的 key、模型名、相容服務網址（網址的正規化在 popup-core resolveAiConfig，存原樣去空白）
    case 'claudeApiKey': case 'openaiApiKey': case 'compatApiKey':
    case 'geminiModel': case 'claudeModel': case 'openaiModel': case 'compatModel': case 'compatBaseUrl':
      return el.value.trim();
    case 'aiProvider': {
      // v3.13.0：分段 toggle（radio 群，wrapper id=aiProvider）；未知值退回 gemini（popup-core AI_PROVIDERS 單一資料源）
      const checked = el.querySelector('input[name="aiProvider"]:checked');
      return normalizeAiProvider(checked ? checked.value : null);
    }
    case 'storageService': {
      // v1.6.0：分段 toggle（radio 群，wrapper id=storageService）。讀已勾選值；
      // 損壞 / 無勾選退回預設。v2.6.0 三選一，合法值與預設讀 popup-core 單一資料源
      const checked = el.querySelector('input[name="storageService"]:checked');
      return normalizeService(checked ? checked.value : null);
    }
    default:
      return el.value;
  }
}

// v2.6.0：儲存服務合法值讀 popup-core 單一資料源（STORAGE_SERVICES）。popup-core 沒載到
// （不應發生；載入失敗時）退回預設 'jreader'（v3.4.0），不讓整頁 load() 因此中斷
function normalizeService(v) {
  const P = window.__JReadPopup;
  return P && typeof P.normalizeStorageService === 'function' ? P.normalizeStorageService(v) : 'jreader';
}

// v3.13.0：AI 供應商合法值讀 popup-core AI_PROVIDERS；沒載到退回 gemini
function normalizeAiProvider(v) {
  const P = window.__JReadPopup;
  return P && P.AI_PROVIDERS && P.AI_PROVIDERS[v] ? v : 'gemini';
}

// v1.7.37：進度條樣式預覽——把目前勾選的皮膚寫到預覽容器的 data-style，
// CSS 端（options.html .progress-preview[data-style=...]）據此換樣。
function updateProgressPreview() {
  const preview = document.getElementById('progressBarPreview');
  const group = document.getElementById('progressBarStyle');
  if (!preview || !group) return;
  const checked = group.querySelector('input[name="progressBarStyle"]:checked');
  const v = checked && PROGRESS_BAR_STYLES.indexOf(checked.value) >= 0
    ? checked.value
    : DEFAULTS.progressBarStyle;
  preview.setAttribute('data-style', v);
}

function applyFieldToDom(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  // 使用者正在編輯的欄位不回寫（避免打字途中被外部變更清掉）
  if (el === document.activeElement) return;
  // v3.25.2：mouseRevealButtons 改預設 true，併進這組（排在 feedShowProgress 前、行尾不放註解：v3200 spec 用鄰近性比對）
  if (id === 'blockPageShortcuts' || id === 'pangu' || id === 'linkFollowReader' || id === 'editModeEnabled' || id === 'idleCursorHide' || id === 'mouseRevealButtons' || id === 'feedShowProgress') {
    el.checked = value !== false;
  } else if (id === 'debugLog') {
    // v1.8.0：預設 false——只有明確為 true 才勾選（同 threeFingerTap）
    el.checked = value === true;
  } else if (id === 'threeFingerTap') {
    // v0.8.157：預設 false——只有明確為 true 才勾選
    el.checked = value === true;
  } else if (id === 'floatingIcon') {
    // 三態：boolean 尊重使用者設定；未設過（null / undefined）一律預設勾（v0.8.158）
    el.checked = resolveFloatingIconEnabled(value);
  } else if (id === 'floatingIconSize') {
    const v = ['small', 'medium', 'large'].indexOf(value) >= 0 ? value : DEFAULTS.floatingIconSize;
    const radio = el.querySelector('input[name="floatingIconSize"][value="' + v + '"]');
    if (radio) radio.checked = true;
  } else if (id === 'feedTitleLines' || id === 'feedSummaryLines') {
    // v3.7.0：勾選對應 radio；未知值退回預設
    const v = value === undefined || value === null ? DEFAULTS[id] : value;
    const radio = el.querySelector('input[name="' + id + '"][value="' + String(v) + '"]')
      || el.querySelector('input[name="' + id + '"][value="' + String(DEFAULTS[id]) + '"]');
    if (radio) radio.checked = true;
  } else if (id === 'progressBarStyle') {
    // v1.7.37：radio 群；未知 / 舊資料退回預設。同步更新預覽區的 data-style
    //（預覽 CSS 只認 wrapper 上的 data-style，見 options.html progress-preview）
    const v = PROGRESS_BAR_STYLES.indexOf(value) >= 0 ? value : DEFAULTS.progressBarStyle;
    const radio = el.querySelector('input[name="progressBarStyle"][value="' + v + '"]');
    if (radio) radio.checked = true;
    updateProgressPreview();
  } else if (id === 'appIcon') {
    const v = APP_ICONS.indexOf(value) >= 0 ? value : DEFAULTS.appIcon;
    const radio = el.querySelector('input[name="appIcon"][value="' + v + '"]');
    if (radio) radio.checked = true;
  } else if (id === 'readwiseSummary') {
    // 預設 false——只有明確為 true 才勾選
    el.checked = value === true;
  } else if (id === 'storageService') {
    // v1.6.0：分段 toggle radio 群；勾選對應值，舊資料 / 損壞退回 'readwise'
    const v = normalizeService(value);
    const radio = el.querySelector('input[name="storageService"][value="' + v + '"]');
    if (radio) radio.checked = true;
  } else if (id === 'aiProvider') {
    const radio = el.querySelector('input[name="aiProvider"][value="' + normalizeAiProvider(value) + '"]');
    if (radio) radio.checked = true;
  } else if (id === 'uiLanguage') {
    // v3.16.0：介面語言；未知值退回 auto（合法值讀 lib/i18n.js 的 PREFS）
    const I = globalThis.__JReadI18n;
    const prefs = I && I.PREFS ? I.PREFS : ['auto', 'zh-TW', 'en'];
    el.value = prefs.indexOf(value) !== -1 ? value : 'auto';
  } else if (id === 'readwiseToken' || id === 'geminiApiKey' || id === 'jreaderUrl' || id === 'jreaderToken'
    || /^(claude|openai|compat)ApiKey$|^(gemini|claude|openai|compat)Model$|^compatBaseUrl$/.test(id)) {
    el.value = value || '';
  } else {
    el.value = value;
  }
}

function load() {
  // floatingIcon 不在 DEFAULTS（三態）——以 null fallback 一併請求，
  // applyFieldToDom 收到 null 時走 resolveFloatingIconEnabled 解析（未設過預設開）。
  // v0.8.164：browser.storage.sync.get 原生 Promise（reject 即不刷新，保留 DOM 預設）。
  browser.storage.sync.get(Object.assign({ floatingIcon: null }, DEFAULTS)).then((values) => {
    fields.forEach((id) => applyFieldToDom(id, values[id]));
    // v3.13.2：J 大小這類本機設定（每台裝置各自記，PROFILES.DEVICE_KEYS）再疊上這台的值
    refreshDeviceFields();
    // autoEnableDomains：array → textarea 多行字串（每行一個正規化過的網域）
    const helper = window.__JReadDomainMatch;
    const list = Array.isArray(values.autoEnableDomains) ? values.autoEnableDomains : [];
    document.getElementById('autoEnableDomains').value =
      helper ? helper.serializeList(list) : list.join('\n');
    // v0.7.218：自訂快速鍵——storage 讀回值消毒後渲染 recorder 顯示
    shortcutTable = SC.sanitizeTable(values.customShortcuts);
    renderShortcuts();
    // v1.6.0：儲存服務顯隱 + Instapaper 連結狀態（instapaperUsername 不在 fields，
    // 由 renderInstapaperLinkState 直接渲染）
    renderInstapaperLinkState(values.instapaperUsername);
    updateServiceVisibility();
    updateAiVisibility();
  }).catch((e) => {
    // v3.7.1：不再默默吞掉——v3.7.0 拿掉透明度設定時這裡留著一行呼叫已刪掉的函式，丟出例外後
    // 服務區塊顯隱、Instapaper 連結狀態都沒跑，畫面卻看不出錯（Jimmy 截圖時才發現 JReader 區塊在 Readwise 下沒藏）
    try { console.warn('[JRead options] 載入設定失敗', e); } catch (_) { /* */ }
  });
}

// v3.13.2：本機設定那幾欄（目前只有 J 大小在設定頁）依「sync ⊕ 本機設定」重畫
function refreshDeviceFields() {
  const PD = window.__JReadProfiles;
  if (!PD) return;
  const ids = fields.filter((id) => PD.DEVICE_KEYS.indexOf(id) !== -1);
  const want = {};
  for (const id of ids) want[id] = DEFAULTS[id];
  Promise.all([browser.storage.sync.get(want), PD.readDevice()]).then(([synced, device]) => {
    const values = PD.overlayDevice(synced, device);
    for (const id of ids) applyFieldToDom(id, values[id]);
  }).catch(() => {});
}

// ---- 儲存狀態提示條（v0.8.162，參考姊妹專案 Shinkansen save-bar）----------
// 固定頂端的提示條，三態：存檔中（紅）→ 已存檔（綠、3s 淡出）／儲存失敗（紅、停留）。
// 任一寫入 path（欄位 change / 快速鍵 / 自動啟動網域）寫入前呼 showSaving()、
// browser.storage.sync.set 的 callback 呼 flashSaved() 收尾。
const saveBarEl = document.getElementById('save-bar');
let saveBarHideTimer = null;
function showSaveBar(state, text) {
  if (!saveBarEl) return;
  saveBarEl.textContent = text;
  saveBarEl.className = 'save-bar ' + state;
  saveBarEl.hidden = false;
  if (saveBarHideTimer) { clearTimeout(saveBarHideTimer); saveBarHideTimer = null; }
  // 成功才自動淡出；存檔中持續顯示等 callback、失敗停久一點讓使用者看清
  if (state === 'saved') {
    saveBarHideTimer = setTimeout(() => { saveBarEl.hidden = true; }, 3000);
  } else if (state === 'error') {
    saveBarHideTimer = setTimeout(() => { saveBarEl.hidden = true; }, 4000);
  }
}
// 寫入前：先亮「存檔中」（紅）。set callback 很快 → 短暫閃過後轉「已存檔」
function showSaving() {
  showSaveBar('saving', _t('存檔中…'));
}
// v0.8.164：set 改用 browser.storage.sync.set 原生 Promise——成功走 flashSaved、
// 失敗（quota / 寫入頻率超限，Promise reject）走 flashSaveError，不再讀 lastError。
function flashSaved() {
  showSaveBar('saved', _t('已存檔'));
}
function flashSaveError() {
  // set 失敗不可閃「已存檔」假訊號（v0.8.35 語意維持）
  showSaveBar('error', _t('儲存失敗，請稍後再試'));
}

// 任何欄位變更即存檔——只寫該欄（diff write，見上方 v0.8.35 註解）
fields.forEach((id) => {
  document.getElementById(id).addEventListener('change', () => {
    showSaving();
    // v3.13.2：本機設定（J 大小）寫這台的 deviceSettings、不進 sync
    const PD = window.__JReadProfiles;
    const write = PD && PD.DEVICE_KEYS.indexOf(id) !== -1
      ? PD.writeDevice({ [id]: readFieldFromDom(id) })
      : browser.storage.sync.set({ [id]: readFieldFromDom(id) });
    // v3.28.2（review 2026-12-26 R7b-08）：懸浮按鈕「關了再開」＝J 回預設位置（v0.8.161）。位置是這台的
    // 本機設定，重設也只寫這台——原本由每個分頁的 content script 在收到同步變更時各自重設，
    // 別台裝置的位置會被一起洗掉
    if (id === 'floatingIcon' && readFieldFromDom(id) === true && PD && typeof PD.writeDevice === 'function') {
      Promise.resolve(write).then(() => PD.writeDevice({ floatingIconY: null })).catch(() => {});
    }
    const saved = write.then(flashSaved).catch(flashSaveError);
    // v3.13.1：AI 設定改了 → 同步到 JReader（存檔完才送，送的是 storage 裡的那份）
    if (AI_SYNC_FIELDS.indexOf(id) !== -1) Promise.resolve(saved).then(() => scheduleAiSync());
    // review 2026-12-03 F-01：服務憑證改了（切到 JReader、填好網址與 token）也是同步時機——先填 AI key、
    // 之後才連 JReader 的人，AI 欄位不會再動，原本永遠不會送
    else if (AI_SYNC_TRIGGER_FIELDS.indexOf(id) !== -1) Promise.resolve(saved).then(() => scheduleAiSync({ onlyIfKeys: true }));
  });
});

// v1.7.37：進度條樣式 radio 群切換即時更新預覽（存檔由 fields 通用 change
// listener 處理，本 listener 只更新預覽——與尺寸 radio 群同 pattern）
const progressGroup = document.getElementById('progressBarStyle');
if (progressGroup) {
  progressGroup.addEventListener('change', updateProgressPreview);
}

// ---- Readwise token 測試（v0.8.64）-----------------------------------
// 讀 input 目前值（含尚未 blur 存檔的輸入）→ 走 popup-core.validateReadwiseToken
// 打官方 auth 端點驗證。fetch 在 options 頁直接發（extension 頁有 <all_urls>
// host_permission，免 CORS）。結果雙通道呈現（色 + ✓ / ✗ 符號）。
const readwiseTestBtn = document.getElementById('readwiseTest');
const readwiseTestResultEl = document.getElementById('readwiseTestResult');

function setReadwiseTestResult(kind, text) {
  readwiseTestResultEl.textContent = text;
  readwiseTestResultEl.className = 'token-test-result is-' + kind;
}

if (readwiseTestBtn && readwiseTestResultEl) {
  readwiseTestBtn.addEventListener('click', async () => {
    const token = document.getElementById('readwiseToken').value.trim();
    if (!token) {
      setReadwiseTestResult('error', _t('✗ 請先貼上 token'));
      return;
    }
    const PopupAPI = window.__JReadPopup;
    if (!PopupAPI || typeof PopupAPI.validateReadwiseToken !== 'function') {
      setReadwiseTestResult('error', _t('✗ 無法載入驗證模組'));
      return;
    }
    setReadwiseTestResult('pending', _t('測試中…'));
    readwiseTestBtn.disabled = true;
    let result;
    try {
      result = await PopupAPI.validateReadwiseToken({ token });
    } catch (_) {
      result = { ok: false, error: 'NETWORK' };
    }
    readwiseTestBtn.disabled = false;
    if (result.ok) {
      setReadwiseTestResult('ok', _t('✓ Token 有效'));
    } else if (result.error === 'AUTH') {
      setReadwiseTestResult('error', _t('✗ Token 無效或已過期'));
    } else if (result.error === 'TIMEOUT') {
      setReadwiseTestResult('error', _t('✗ Readwise 沒有回應，請再試一次'));
    } else if (result.error === 'NETWORK') {
      setReadwiseTestResult('error', _t('✗ 無法連線，請檢查網路'));
    } else {
      setReadwiseTestResult('error', _t('✗ 測試失敗（{reason}）', { reason: result.status || result.error || _t('未知') }));
    }
  });

  // 使用者重新編輯 token 時清掉上次測試結果（避免舊結果誤導）
  document.getElementById('readwiseToken').addEventListener('input', () => {
    setReadwiseTestResult('', '');
  });
}

// ---- JReader 網址＋token 測試（v2.6.0）------------------------------
// 讀兩個 input 目前值 → popup-core.validateJReaderToken 打 GET <網址>/api/v1/auth
//（204 有效 / 401 無效）。呈現與 Readwise 測試同一套（色 + ✓ / ✗ 雙通道）
const jreaderTestBtn = document.getElementById('jreaderTest');
const jreaderTestResultEl = document.getElementById('jreaderTestResult');

function setJReaderTestResult(kind, text) {
  jreaderTestResultEl.textContent = text;
  jreaderTestResultEl.className = 'token-test-result is-' + kind;
}

if (jreaderTestBtn && jreaderTestResultEl) {
  jreaderTestBtn.addEventListener('click', async () => {
    const PopupAPI = window.__JReadPopup;
    // v3.4.0：測試也照存檔的規則補 https://（還沒 blur 存檔就按測試時）
    const base = PopupAPI && typeof PopupAPI.withDefaultScheme === 'function'
      ? PopupAPI.withDefaultScheme(document.getElementById('jreaderUrl').value)
      : document.getElementById('jreaderUrl').value.trim();
    const token = document.getElementById('jreaderToken').value.trim();
    if (!PopupAPI || typeof PopupAPI.validateJReaderToken !== 'function') {
      setJReaderTestResult('error', _t('✗ 無法載入驗證模組'));
      return;
    }
    if (!PopupAPI.normalizeApiBase(base)) {
      setJReaderTestResult('error', _t('✗ 請先填入 JReader 網址'));
      return;
    }
    if (!token) {
      setJReaderTestResult('error', _t('✗ 請先貼上 token'));
      return;
    }
    setJReaderTestResult('pending', _t('測試中…'));
    jreaderTestBtn.disabled = true;
    let result;
    try {
      result = await PopupAPI.validateJReaderToken({ token, base });
    } catch (_) {
      result = { ok: false, error: 'NETWORK' };
    }
    jreaderTestBtn.disabled = false;
    if (result.ok) {
      setJReaderTestResult('ok', _t('✓ Token 有效'));
    } else if (result.error === 'AUTH') {
      setJReaderTestResult('error', _t('✗ Token 無效或已過期'));
    } else if (result.error === 'TIMEOUT') {
      setJReaderTestResult('error', _t('✗ JReader 沒有回應，請再試一次'));
    } else if (result.error === 'NETWORK') {
      setJReaderTestResult('error', _t('✗ 無法連線，請檢查網址與網路'));
    } else {
      setJReaderTestResult('error', _t('✗ 測試失敗（{reason}）', { reason: result.status || result.error || _t('未知') }));
    }
  });

  // 重新編輯網址或 token 時清掉上次測試結果
  for (const id of ['jreaderUrl', 'jreaderToken']) {
    document.getElementById(id).addEventListener('input', () => setJReaderTestResult('', ''));
  }
}

// ---- AI 供應商（v3.13.0）：顯隱＋API key 測試 ---------------------------
// 分段 toggle 決定顯示哪一家的 key / 模型區（data-ai-block），四家的值各自保留、切回來還在。
// 「測試」讀該區 input 目前值 → popup-core.validateAiKey 打各家 models 清單（GET、零 token 成本；v0.8.74 起的
// Gemini 測試同一套）。與 Readwise 測試同一套呈現（色 + ✓ / ✗ 雙通道）
function updateAiVisibility() {
  const group = document.getElementById('aiProvider');
  const checked = group && group.querySelector('input[name="aiProvider"]:checked');
  const p = normalizeAiProvider(checked && checked.value);
  for (const el of document.querySelectorAll('[data-ai-block]')) el.hidden = el.getAttribute('data-ai-block') !== p;
}
const aiProviderGroup = document.getElementById('aiProvider');
if (aiProviderGroup) aiProviderGroup.addEventListener('change', updateAiVisibility);

// ---- AI 設定同步到 JReader（v3.13.1，Jimmy 2026-12-01「要，設定頁的設定同步到 JReader」）----------
// 稍後閱讀服務是 JReader（有網址與 token）時，AI 欄位一改就把整份 AI 設定送到 JReader（popup-core.syncAiSettingsJReader），
// 停頓 AI_SYNC_DELAY_MS 再送（連改幾欄只送一次）。結果顯示在「AI 供應商」下方；服務不是 JReader 就不送、不顯示
const AI_SYNC_FIELDS = ['aiProvider', 'geminiApiKey', 'geminiModel', 'claudeApiKey', 'claudeModel', 'openaiApiKey', 'openaiModel', 'compatBaseUrl', 'compatApiKey', 'compatModel'];
// F-01：這幾欄決定「服務是不是 JReader、憑證齊不齊」，改了就補送一次。只在這台有填 AI key 時才送
//（onlyIfKeys）：沒有 key 的新裝置連上 JReader 不該把一份空設定送上去
const AI_SYNC_TRIGGER_FIELDS = ['storageService', 'jreaderUrl', 'jreaderToken'];
const AI_SYNC_DELAY_MS = 800;
let aiSyncTimer = null;
function setAiSyncStatus(kind, text) {
  const el = document.getElementById('aiSyncStatus');
  if (!el) return;
  el.textContent = text;
  el.className = 'token-test-result' + (kind ? ' is-' + kind : '');
}
function scheduleAiSync(opts) {
  if (aiSyncTimer) clearTimeout(aiSyncTimer);
  aiSyncTimer = setTimeout(() => { aiSyncTimer = null; syncAiToJReader(opts); }, AI_SYNC_DELAY_MS);
}
function hasAnyAiKey(s) {
  return AI_SYNC_FIELDS.some((f) => /ApiKey$/.test(f) && typeof (s || {})[f] === 'string' && s[f].trim());
}
async function syncAiToJReader(opts) {
  const P = window.__JReadPopup;
  if (!P || typeof P.syncAiSettingsJReader !== 'function' || typeof P.saveSettingsQuery !== 'function') return;
  let s;
  try { s = await browser.storage.sync.get(P.saveSettingsQuery()); } catch (_) { return; }
  const c = P.resolveServiceCredentials(s || {});
  if (c.service !== 'jreader' || !c.ok) { setAiSyncStatus('', ''); return; }
  if (opts && opts.onlyIfKeys && !hasAnyAiKey(s)) return;
  setAiSyncStatus('pending', _t('同步到 JReader 中…'));
  let r;
  try { r = await P.syncAiSettingsJReader({ token: c.creds.token, base: c.creds.base, settings: s }); } catch (_) { r = { ok: false, error: 'NETWORK' }; }
  if (r && r.ok) { setAiSyncStatus('ok', _t('✓ 已同步到 JReader')); return; }
  const who = r && r.provider && typeof P.aiLabel === 'function' ? P.aiLabel(r.provider) : '';
  const msg = !r ? _t('同步失敗')
    : r.error === 'INVALID_KEY' ? _t('{who} API key 無效，JReader 沒有更新', { who: who || 'AI' })
    : r.error === 'NO_STORAGE' ? _t('JReader 伺服器還沒設定加密金鑰，不能存 key')
    : r.error === 'NO_SERVER' ? _t('JReader 伺服器版本太舊，請先更新伺服器')
    : r.error === 'JREADER_AUTH' ? _t('JReader token 無效')
    : r.error === 'TIMEOUT' ? _t('JReader 沒有回應，請再試一次')
    : r.error === 'NETWORK' ? _t('連不上 JReader')
    : (r.status ? _t('同步失敗（HTTP {status}）', { status: r.status }) : _t('同步失敗'));
  setAiSyncStatus('error', '✗ ' + msg);
}

const AI_KEY_INPUT = { gemini: 'geminiApiKey', claude: 'claudeApiKey', openai: 'openaiApiKey', compatible: 'compatApiKey' };
const AI_VENDOR_NAME = { gemini: 'Google', claude: 'Anthropic', openai: 'OpenAI' };
const aiVendorName = (p) => AI_VENDOR_NAME[p] || _t('服務商');
for (const btn of document.querySelectorAll('[data-ai-test]')) {
  const provider = btn.getAttribute('data-ai-test');
  const resultEl = document.querySelector('[data-ai-test-result="' + provider + '"]');
  const keyEl = document.getElementById(AI_KEY_INPUT[provider]);
  if (!resultEl || !keyEl) continue;
  const setResult = (kind, text) => {
    resultEl.textContent = text;
    resultEl.className = 'token-test-result is-' + kind;
  };
  btn.addEventListener('click', async () => {
    const apiKey = keyEl.value.trim();
    if (!apiKey) { setResult('error', _t('✗ 請先貼上 API key')); return; }
    const PopupAPI = window.__JReadPopup;
    if (!PopupAPI || typeof PopupAPI.validateAiKey !== 'function') { setResult('error', _t('✗ 無法載入驗證模組')); return; }
    setResult('pending', _t('測試中…'));
    btn.disabled = true;
    let result;
    try {
      const baseUrl = provider === 'compatible' ? (document.getElementById('compatBaseUrl').value || '') : '';
      result = await PopupAPI.validateAiKey({ provider, apiKey, baseUrl });
    } catch (_) {
      result = { ok: false, error: 'NETWORK' };
    }
    btn.disabled = false;
    if (result.ok && result.unverified) setResult('ok', _t('✓ 連得上，但這個服務不提供驗證，實際使用時才知道 key 是否有效'));
    else if (result.ok) setResult('ok', _t('✓ API key 有效'));
    else if (result.error === 'AUTH') setResult('error', _t('✗ API key 無效'));
    else if (result.error === 'NO_BASE') setResult('error', _t('✗ 請先填 https 開頭的 Base URL'));
    else if (result.error === 'TIMEOUT') setResult('error', _t('✗ {vendor} 沒有回應，請再試一次', { vendor: aiVendorName(provider) }));
    else if (result.error === 'NETWORK') setResult('error', _t('✗ 無法連線，請檢查網路'));
    else setResult('error', _t('✗ 測試失敗（{reason}）', { reason: result.status || result.error || _t('未知') }));
  });
  // 重新編輯 key（相容服務含網址）時清掉上次測試結果
  keyEl.addEventListener('input', () => setResult('', ''));
  if (provider === 'compatible') document.getElementById('compatBaseUrl').addEventListener('input', () => setResult('', ''));
}

// ---- 儲存服務二擇一：顯隱 + Instapaper 連結（v1.6.0）----------------------
// storageService select 決定顯示哪個服務的憑證區（摘要 / AI 供應商各服務共用、
// 永遠顯示）。Instapaper 走 xAuth（email + 密碼換 OAuth token），密碼用完即丟；
// 已連結顯示帳號 + 解除連結。__JReadInstapaper 由 lib/instapaper.js 掛（keys 缺檔
// 時 hasInstapaperConsumerKeys() 回 false → 顯示「未內建金鑰」）。
const IP = window.__JReadInstapaper;

function updateServiceVisibility() {
  const sel = document.getElementById('storageService');
  const checked = sel && sel.querySelector('input[name="storageService"]:checked');
  const svc = normalizeService(checked && checked.value);
  const blocks = document.querySelectorAll('[data-service-block]');
  for (const el of blocks) el.hidden = el.getAttribute('data-service-block') !== svc;
  updateInstapaperOptionVisibility(svc);
}

// v3.26.13：這個版本沒有內建 Instapaper 金鑰（Chrome / Firefox 商店版）就不顯示這個選項——
// 選了也連不上（Jimmy 2026-12-14 裁定）。已經選著 Instapaper 的（從有金鑰的裝置同步過來）
// 照樣顯示，讓使用者看得到目前的狀態與「未內建金鑰」說明、能自己切走
function instapaperOptionHidden(hasKeys, currentService) {
  return !hasKeys && currentService !== 'instapaper';
}
function updateInstapaperOptionVisibility(svc) {
  const radio = document.querySelector('input[name="storageService"][value="instapaper"]');
  const label = radio && radio.closest('label');
  if (!label) return;
  const hasKeys = !!(IP && typeof IP.hasInstapaperConsumerKeys === 'function' && IP.hasInstapaperConsumerKeys());
  label.hidden = instapaperOptionHidden(hasKeys, svc);
}

// v3.26.13：Firefox 資料傳輸同意（機制見 popup-core.js「Firefox 資料傳輸同意」）。
// 還沒同意時顯示提示、鎖住這個分頁其餘內容；按鈕的 click 裡直接 request（Firefox 要求使用者手勢）
function renderDataConsent(state) {
  const banner = document.getElementById('data-consent-banner');
  const panel = document.getElementById('panel-services');
  if (!banner || !panel) return;
  const locked = state === 'missing';
  banner.hidden = !locked;
  for (const el of panel.children) {
    if (el === banner) continue;
    if (locked) el.setAttribute('inert', ''); else el.removeAttribute('inert');
  }
}
function initDataConsent() {
  const API = window.__JReadPopup;
  if (!API || typeof API.readDataConsentState !== 'function') return;
  const refresh = () => API.readDataConsentState().then(renderDataConsent, () => {});
  refresh();
  const btn = document.getElementById('data-consent-grant');
  const result = document.getElementById('data-consent-result');
  if (btn) {
    btn.addEventListener('click', () => {
      API.requestDataConsent().then((ok) => {
        if (result) {
          result.textContent = ok ? '' : _t('✗ 尚未同意，無法連結服務');
          result.className = 'token-test-result' + (ok ? '' : ' is-error');
        }
        return refresh();
      });
    });
  }
  try {
    browser.permissions.onAdded.addListener(refresh);
    browser.permissions.onRemoved.addListener(refresh);
  } catch (_e) { /* 沒有 permissions 事件的環境（App / 網頁版）本來就不需要 */ }
}
initDataConsent();

// 依「有無 username」切換 Instapaper 未連結（填帳密）/ 已連結（顯示帳號）兩態。
// 無內建金鑰時兩態都收、只露「未內建金鑰」提示。
function renderInstapaperLinkState(username) {
  const form = document.getElementById('instapaper-link-form');
  const linked = document.getElementById('instapaper-linked');
  const noKeys = document.getElementById('instapaper-no-keys');
  const linkedUser = document.getElementById('instapaper-linked-user');
  const hasKeys = !!(IP && typeof IP.hasInstapaperConsumerKeys === 'function' && IP.hasInstapaperConsumerKeys());
  if (noKeys) noKeys.hidden = hasKeys;
  const isLinked = !!(username && String(username).trim());
  if (form) form.hidden = !hasKeys || isLinked;
  if (linked) linked.hidden = !isLinked;
  if (isLinked && linkedUser) linkedUser.value = String(username);
}

// storageService 切換：存檔由通用 change listener 處理，本 listener 只更新顯隱
const serviceSel = document.getElementById('storageService');
if (serviceSel) serviceSel.addEventListener('change', updateServiceVisibility);

// 連結：email + 密碼 → instapaperXAuth → 存 token/secret/username、密碼清空
const ipConnectBtn = document.getElementById('instapaper-connect');
const ipConnectResultEl = document.getElementById('instapaper-connect-result');
function setIpConnectResult(kind, text) {
  if (!ipConnectResultEl) return;
  ipConnectResultEl.textContent = text;
  ipConnectResultEl.className = 'token-test-result is-' + kind;
}
if (ipConnectBtn) {
  ipConnectBtn.addEventListener('click', async () => {
    const email = (document.getElementById('instapaper-email').value || '').trim();
    const password = document.getElementById('instapaper-password').value || '';
    if (!email || !password) { setIpConnectResult('error', _t('✗ 請輸入帳號與密碼')); return; }
    if (!IP || typeof IP.instapaperXAuth !== 'function') { setIpConnectResult('error', _t('✗ 無法載入 Instapaper 模組')); return; }
    setIpConnectResult('pending', _t('連結中…'));
    ipConnectBtn.disabled = true;
    let r;
    // v1.9.22（review E-3）：xAuth 走 lib 內部 fetch、沒有時限——對端不回應時按鈕永久
    // disabled + 卡「連結中…」要重整頁面才解。把 AUTH_FETCH_TIMEOUT_MS 包進 fetchImpl
    //（同 popup-core 送出端的作法；lib 把 abort 歸類成 NETWORK、message 帶 TIMEOUT）
    const PopupAPI = window.__JReadPopup;
    const ipFetch = (PopupAPI && typeof PopupAPI.withFetchTimeout === 'function' && typeof fetch === 'function')
      ? PopupAPI.withFetchTimeout(fetch, PopupAPI.AUTH_FETCH_TIMEOUT_MS) : undefined;
    try { r = await IP.instapaperXAuth(ipFetch ? { email, password, fetchImpl: ipFetch } : { email, password }); }
    catch (_) { r = { ok: false, error: 'NETWORK' }; }
    ipConnectBtn.disabled = false;
    if (r && r.ok) {
      showSaving();
      browser.storage.sync.set({
        instapaperToken: r.token,
        instapaperTokenSecret: r.tokenSecret,
        instapaperUsername: email
      }).then(flashSaved).catch(flashSaveError);
      document.getElementById('instapaper-password').value = '';  // 密碼用完即丟
      setIpConnectResult('', '');
      renderInstapaperLinkState(email);
    } else if (r && r.error === 'AUTH') {
      setIpConnectResult('error', _t('✗ 帳號或密碼錯誤'));
    } else if (r && r.error === 'CONFIG') {
      setIpConnectResult('error', _t('✗ 此版本未內建 Instapaper 金鑰'));
    } else if (PopupAPI && PopupAPI.isTimeoutResult(r)) { // review E-05：逾時判定單一資料源在 popup-core
      setIpConnectResult('error', _t('✗ Instapaper 沒有回應，請再試一次'));
    } else if (r && r.error === 'NETWORK') {
      setIpConnectResult('error', _t('✗ 無法連線，請檢查網路'));
    } else {
      setIpConnectResult('error', _t('✗ 連結失敗（{reason}）', { reason: (r && (r.status || r.error)) || _t('未知') }));
    }
  });
}

// 解除連結：清 token/secret/username，回未連結態
const ipUnlinkBtn = document.getElementById('instapaper-unlink');
if (ipUnlinkBtn) {
  ipUnlinkBtn.addEventListener('click', () => {
    showSaving();
    browser.storage.sync.set({ instapaperToken: '', instapaperTokenSecret: '', instapaperUsername: '' })
      .then(flashSaved).catch(flashSaveError);
    renderInstapaperLinkState('');
  });
}

// autoEnableDomains 走獨立路徑：textarea 多行字串 → parseList → 寫回 sync。
// 用 'change'（blur 觸發）而非 'input'，避免使用者打字途中每按一鍵就 set
// 觸發 browser.storage.sync 寫入配額 + 跨 tab broadcast。
document.getElementById('autoEnableDomains').addEventListener('change', (e) => {
  const helper = window.__JReadDomainMatch;
  const raw = e.target.value;
  const list = helper ? helper.parseList(raw) : raw.split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean);
  showSaving();
  browser.storage.sync.set({ autoEnableDomains: list }).then(() => {
    // 把正規化結果寫回 textarea（含 lowercase / 去 scheme / 去 path / 去重），
    // 讓使用者立刻看到實際生效的清單
    if (helper) e.target.value = helper.serializeList(list);
    flashSaved();
  }).catch(flashSaveError);
});

// 其他 context（popup / 另一個 options 分頁）寫入時，options 開著要跟著刷新。
// v0.8.35：從只同步 autoEnableDomains 擴成全欄位 + customShortcuts——這是
// diff-write 修法的另一半（DOM 永遠反映 storage 最新值，殘留 stale 值的面消失）
if (browser.storage && browser.storage.onChanged) {
  browser.storage.onChanged.addListener((changes, area) => {
    // v3.13.2：本機設定變了（別的 context 改 J 大小）→ 只重讀本機設定那幾欄（本機沒有的項目退回 sync 值）
    const PD = window.__JReadProfiles;
    if (PD && PD.deviceChangeOf(changes, area)) refreshDeviceFields();
    if (area !== 'sync') return;
    const deviceKeys = PD ? PD.DEVICE_KEYS : [];
    for (const id of fields) {
      // 本機設定項目的 sync 值只是共用的退路，這台有本機值時不能拿它蓋畫面
      if (id in changes && deviceKeys.indexOf(id) === -1) applyFieldToDom(id, changes[id].newValue);
    }
    if (deviceKeys.some((k) => k in changes)) refreshDeviceFields();
    if ('customShortcuts' in changes && !recordingCmd) {
      shortcutTable = SC.sanitizeTable(changes.customShortcuts.newValue);
      renderShortcuts();
    }
    if ('autoEnableDomains' in changes) {
      const helper = window.__JReadDomainMatch;
      const next = changes.autoEnableDomains.newValue;
      const list = Array.isArray(next) ? next : [];
      const ta = document.getElementById('autoEnableDomains');
      if (ta !== document.activeElement) {
        ta.value = helper ? helper.serializeList(list) : list.join('\n');
      }
    }
    // v1.6.0：跨 context 切服務 / 連結變更 → 同步顯隱與 Instapaper 連結狀態
    if ('storageService' in changes) updateServiceVisibility();
    if ('aiProvider' in changes) updateAiVisibility();
    if ('instapaperUsername' in changes) renderInstapaperLinkState(changes.instapaperUsername.newValue);
  });
}

// ---- 回復預設設定（v0.8.157）-----------------------------------------
// 把所有設定複寫回 settings-defaults.js 的預設值，但保留兩個 API key
//（各服務 token 與各家 AI API key——使用者貼過的憑證，重 reset 不該被洗掉；清單見 CREDENTIAL_SETTINGS_KEYS）。
// 設定檔、自動啟動網域、自訂快速鍵都會清（v1.9.24 起三者同政策，說明文字點名）。
// floatingIcon 三態回復為「未設過」（null → resolveFloatingIconEnabled 走預設開）、
// 已退役的設定欄位（settings-defaults RETIRED_SETTING_KEYS）一併移除；這台的本機設定（字級、J 大小 / 位置，v3.13.2）也清。danger 雙態：第一次點進入確認狀態，
// 4s 未再點自動還原，避免誤觸。
const resetBtn = document.getElementById('resetDefaults');
const resetStatusEl = document.getElementById('reset-status');
let resetConfirming = false;
let resetConfirmTimer = null;

function exitResetConfirm() {
  resetConfirming = false;
  if (resetConfirmTimer) { clearTimeout(resetConfirmTimer); resetConfirmTimer = null; }
  if (resetBtn) {
    resetBtn.classList.remove('confirming');
    resetBtn.textContent = _t('回復預設');
  }
}

if (resetBtn) {
  resetBtn.addEventListener('click', () => {
    if (!resetConfirming) {
      // 第一次點：進入確認狀態
      resetConfirming = true;
      resetBtn.classList.add('confirming');
      resetBtn.textContent = _t('再按一次確認');
      resetConfirmTimer = setTimeout(exitResetConfirm, 4000);
      return;
    }
    // 第二次點：執行回復
    exitResetConfirm();
    const payload = Object.assign({}, DEFAULTS);
    // 保留使用者憑證（Readwise / 各家 AI key / Instapaper 連結）。2026-11-15 review E-08：
    // 清單讀 settings-defaults.js CREDENTIAL_SETTINGS_KEYS 單一資料源——原本手寫五行
    // delete，加第六個憑證欄位時會被回復預設洗掉
    // v3.28.2（review 2026-12-26 R10-01）：連「用哪個服務」的選擇一起保留（storageService／aiProvider／
    // readwiseSummary）——只留憑證、選擇切回預設，送出入口會全部失效
    for (const k of window.__JReadResetKeepSettingsKeys) delete payload[k];
    // v1.9.24（review E-8，Jimmy 2026-10-12 裁定「全部都清」）：設定檔清單也一起
    // 清——回復預設＝回到剛安裝的狀態，與自動啟動網域、自訂快速鍵同一政策
    //（v1.9.0–v1.9.23 以「使用者資產」豁免 profiles，保留政策不一致）。payload
    // 直接帶 DEFAULTS 的 profiles: [] 與 activeProfile: null：舊欄位平時只讀不寫，
    // 但清單清空後它若還留著名字就是指向不存在設定檔的殘值，回復時一併歸零。
    // 這台裝置的套用狀態（storage.local profileState）同時設 null＝明確「自訂」；
    // 別台裝置殘留的 profileState 指到已不存在的名稱時 resolveProfileState 視同
    // 自訂（既有行為），不需跨裝置清。
    const PROFILES = window.__JReadProfiles;
    payload.floatingIcon = null;  // 回復三態（未設過 → 預設開）
    // v0.8.164：browser.storage.sync.set 原生 Promise——reject（失敗）走錯誤訊息。
    browser.storage.sync.set(payload).then(() => {
      // v3.28.10：舊懸浮按鈕留下的兩個欄位已不是設定，回復預設時順手從同步儲存移除（沒有也無妨）
      try { browser.storage.sync.remove(Array.from(window.__JReadRetiredSettingKeys || [])).catch(() => {}); } catch (_e) {}
      // review 2026-12-03 F-06：這台的套用狀態與本機設定（字級、J 大小 / 位置）等 sync 寫成功才清——
      // 原本先清，sync 寫入失敗時畫面顯示「回復失敗」但這台的本機設定已經沒了
      if (PROFILES && browser.storage.local) {
        browser.storage.local.set({ [PROFILES.STATE_KEY]: null }).catch(() => {});
      }
      if (PROFILES) PROFILES.clearDevice();
      load(); // 重讀 storage 刷新整個表單顯示
      resetStatusEl.textContent = _t('已回復預設設定');
      setTimeout(() => { resetStatusEl.textContent = ''; }, 2000);
    }).catch(() => {
      resetStatusEl.textContent = _t('回復失敗，請稍後再試');
      setTimeout(() => { resetStatusEl.textContent = ''; }, 3000);
    });
  });
}

// ---- 匯出 / 匯入設定（v3.4.0，Jimmy 2026-11-25）---------------------------
// 白名單、檔案格式與驗證住 settings-defaults.js（__JReadSettingsTransfer 單一資料源）：
// 不含任何憑證。匯出＝storage.sync 全部偏好 → JSON 檔下載；匯入＝讀檔 → 逐欄驗證 →
// 只寫檔案裡有的欄位（合併、不清掉檔案沒有的欄位）→ 重讀表單
const TRANSFER = window.__JReadSettingsTransfer;
const transferStatusEl = document.getElementById('transfer-status');
let transferStatusTimer = null;
function setTransferStatus(text, ms) {
  if (!transferStatusEl) return;
  transferStatusEl.textContent = text || '';
  if (transferStatusTimer) clearTimeout(transferStatusTimer);
  transferStatusTimer = ms ? setTimeout(() => { transferStatusEl.textContent = ''; }, ms) : null;
}
function localDateStamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
// v3.4.5：iOS（Safari 擴充設定頁、App 設定頁）改走系統分享面板（Jimmy 2026-11-25：iOS Safari 匯出跳
//「Safari 無法打開網頁／WebKitBlobResource 錯誤 1」，App 原本整列藏起來）。WebKit 在擴充頁不認
// <a download>、改成整頁導到 blob 網址，blob 網址又在 1 秒後撤銷 → 錯誤頁（WebKit bug 211234）。
// 分享面板（navigator.share＋File）可選「儲存到檔案」/ AirDrop，App 的 WKWebView 也支援（模擬器探測）。
// 分享必須在點擊當下呼叫（WebKit 要使用者手勢，中間 await storage 會失效）→ 設定先預讀成快照，
// storage 一變就更新。只在觸控裝置走這條：桌面 Safari 也有 navigator.share，但下載比較直覺
let transferSnapshot = null;
// v3.13.2：匯出＝這台看到的值——字級、J 大小疊上本機設定（J 位置是螢幕相關、不匯出）
function readExportSettings() {
  const PD = window.__JReadProfiles;
  return Promise.all([browser.storage.sync.get(null), PD ? PD.readDevice() : Promise.resolve(undefined)])
    .then(([all, device]) => {
      const d = PD ? PD.sanitizeDevice(device) : {};
      delete d.floatingIconY;
      return Object.assign({}, all || {}, d);
    });
}
function refreshTransferSnapshot() {
  try { readExportSettings().then((all) => { transferSnapshot = all; }).catch(() => {}); } catch (_e) {}
}
function settingsFileFor(all, now) {
  const data = TRANSFER.build(all, { version: browser.runtime.getManifest().version, exportedAt: now.toISOString() });
  return { data, name: 'jread-settings-' + localDateStamp(now) + '.json', text: JSON.stringify(data, null, 2) + '\n' };
}
// 回分享用的 File；不適用（非觸控、沒有 Web Share、不收這種檔案）回 null
function shareableFile(file) {
  try {
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!coarse || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function' || typeof File !== 'function') return null;
    const f = new File([file.text], file.name, { type: 'application/json' });
    return navigator.canShare({ files: [f] }) ? f : null;
  } catch (_e) { return null; }
}
function downloadFile(file) {
  const blob = new Blob([file.text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// 存一個 JSON 檔（file：{ name, text }）：觸控＋可分享 → 分享面板，否則下載。必須在點擊當下同步呼叫。
// 回 Promise<'shared' | 'downloaded' | 'cancelled'>；分享失敗 reject。設定匯出與除錯記錄匯出共用（v3.4.7）
function saveJsonFile(file) {
  const f = shareableFile(file);
  if (f) {
    return navigator.share({ files: [f] }).then(() => 'shared', (err) => {
      if (err && err.name === 'AbortError') return 'cancelled'; // 使用者關掉分享面板
      throw err;
    });
  }
  downloadFile(file);
  return Promise.resolve('downloaded');
}
const exportBtn = document.getElementById('exportSettings');
if (exportBtn && TRANSFER) {
  refreshTransferSnapshot();
  try { browser.storage.onChanged.addListener((c, area) => { if (area === 'sync' || (window.__JReadProfiles && window.__JReadProfiles.deviceChangeOf(c, area))) refreshTransferSnapshot(); }); } catch (_e) {}
  exportBtn.addEventListener('click', () => {
    const now = new Date();
    // 觸控＋分享面板：用快照同步組檔、當下呼叫 share
    if (transferSnapshot) {
      const file = settingsFileFor(transferSnapshot, now);
      if (shareableFile(file)) {
        saveJsonFile(file).then((how) => {
          if (how !== 'cancelled') setTransferStatus(_t('已匯出 {n} 項設定', { n: Object.keys(file.data.settings).length }), 3000);
        }, () => setTransferStatus(_t('匯出失敗，請稍後再試'), 4000));
        return;
      }
    }
    readExportSettings().then((all) => {
      const file = settingsFileFor(all, now);
      downloadFile(file);
      setTransferStatus(_t('已匯出 {n} 項設定', { n: Object.keys(file.data.settings).length }), 3000);
    }).catch(() => setTransferStatus(_t('匯出失敗，請稍後再試'), 4000));
  });
}
const importBtn = document.getElementById('importSettings');
const importFile = document.getElementById('importSettingsFile');
if (importBtn && importFile && TRANSFER) {
  importBtn.addEventListener('click', () => { importFile.value = ''; importFile.click(); });
  importFile.addEventListener('change', () => {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    file.text().then((text) => {
      const r = TRANSFER.parse(text);
      if (!r.ok) {
        setTransferStatus(r.error === 'PARSE' ? _t('匯入失敗：檔案不是 JSON 格式')
          : r.error === 'KIND' ? _t('匯入失敗：這不是 JRead 匯出的設定檔')
            : _t('匯入失敗：檔案裡沒有可用的設定'), 5000);
        return null;
      }
      showSaving();
      return browser.storage.sync.set(r.settings).then(() => {
        // 版面欄位在這台裝置套用設定檔時讀 storage.local 草稿、不讀 sync——匯入後改成
        //「自訂」，匯入的版面才看得到（與回復預設同一處理）
        // review 2026-12-03 F-06：只清檔案裡有的——原本不看內容一律清，匯入一份只含主題的檔，這台自己的
        // 字級、J 位置、套用中的設定檔都被洗掉
        const PROFILES = window.__JReadProfiles;
        const plan = PROFILES && typeof PROFILES.importResetPlan === 'function' ? PROFILES.importResetPlan(r.settings) : null;
        if (plan && plan.profileState && browser.storage.local) {
          browser.storage.local.set({ [PROFILES.STATE_KEY]: null }).catch(() => {});
        }
        // v3.13.2：字級、J 大小在這台讀本機設定——清掉對應的那幾項，匯入的值才看得到
        if (plan && plan.device) PROFILES.writeDevice(plan.device).catch(() => {});
        flashSaved();
        load();
        const n = Object.keys(r.settings).length;
        setTransferStatus(r.skipped.length
          ? _t('已匯入 {n} 項設定（略過 {skipped} 項無法套用的欄位）', { n, skipped: r.skipped.length })
          : _t('已匯入 {n} 項設定', { n }), 4000);
      });
    }).catch(() => {
      flashSaveError();
      setTransferStatus(_t('匯入失敗，請稍後再試'), 5000);
    });
  });
}

// ---- 本機快取除錯（v1.0.13）-----------------------------------------
// storage.local 的 readingPositions（閱讀位置記憶，見 content/position-memory.js）；
// v2.0.1 起一併處理 JReader 快取（feed 清單 readerFeedCache + 文章 IndexedDB，見
// reader/reader-cache.js）。
// 位置記憶忽然失效時，這裡顯示用量 / 筆數方便判斷是否 storage 滿了，並提供一鍵
// 清除。清 local 不動任何偏好——所有偏好都在 storage.sync。danger 雙態同
// resetDefaults：第一次點進入確認、4s 未再點自動還原、第二次點才真正清除。
const storageInfoEl = document.getElementById('storage-info');
const READER_CACHE = window.__JReadReaderCache || null;
const clearCacheBtn = document.getElementById('clearLocalCache');
const clearCacheStatusEl = document.getElementById('clear-cache-status');
let clearCacheConfirming = false;
let clearCacheConfirmTimer = null;

function formatBytes(n) {
  if (!Number.isFinite(n)) return '?';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

// 讀本機快取現況顯示。storage.local 不存在（既有 spec stub 只給 sync）→ 直接
// 返回，不可讓載入期 throw 波及其他 options 測試。getBytesInUse 在 Safari / iOS
// 可能不支援 → 退回用 readingPositions 的 JSON byte 長度估算。
function refreshStorageInfo() {
  if (!storageInfoEl) return;
  let local;
  try { local = browser.storage && browser.storage.local; } catch (_) { local = null; }
  if (!local || typeof local.get !== 'function') { storageInfoEl.textContent = ''; return; }
  storageInfoEl.textContent = _t('計算中…');
  // 兩段資料各自回來各自重畫：storage.local 那段（同步 stub 也能立即顯示）＋
  // JReader 文章 IndexedDB 那段（不可用 / 卡住 → null，只是不顯示）
  let localText = null;
  let articleText = '';
  const render = () => {
    if (localText == null) return;
    storageInfoEl.textContent = localText.line + (articleText ? '　|　' + articleText : '') + localText.suffix;
  };
  // v1.7.42：readingPositionsRestoreDiag（v1.5.10 restore 診斷儀器）已移除，
  // 不再讀取顯示（position-memory.js 端同步移除，Jimmy 2026-08-05 裁定觀察期結束）
  local.get({ readingPositions: {}, readingPositionsDiag: null }).then((v) => {
    const map = (v && v.readingPositions) || {};
    const diag = v && v.readingPositionsDiag;
    const count = Object.keys(map).length;
    let bytes = NaN;
    try { bytes = new TextEncoder().encode(JSON.stringify(map)).length; } catch (_) {}
    const line = _t('閱讀位置記憶：{n} 筆，約 {size}', { n: count, size: formatBytes(bytes) });
    // 寫入失敗診斷（position-memory recordWriteError 寫入）——有就附在後面
    const diagSuffix = (diag && diag.error) ? _t('　⚠ 上次寫入失敗：{error}', { error: diag.error }) : '';
    localText = { line, suffix: diagSuffix };
    render();
    let probe = null;
    try { probe = local.getBytesInUse ? local.getBytesInUse(null) : null; } catch (_) { probe = null; }
    if (probe && typeof probe.then === 'function') {
      probe.then((b) => {
        if (Number.isFinite(b)) localText = { line: line + _t('　|　本機快取總用量 {size}', { size: formatBytes(b) }), suffix: diagSuffix };
        render();
      }).catch(() => {});
    }
  }).catch(() => { storageInfoEl.textContent = _t('無法讀取本機快取'); });
  if (READER_CACHE && READER_CACHE.articleStoreUsage) {
    READER_CACHE.articleStoreUsage().then((u) => {
      if (u) { articleText = _t('JReader 文章：{n} 篇，約 {size}', { n: u.count, size: formatBytes(u.bytes) }); render(); }
    }, () => {});
  }
}

function exitClearCacheConfirm() {
  clearCacheConfirming = false;
  if (clearCacheConfirmTimer) { clearTimeout(clearCacheConfirmTimer); clearCacheConfirmTimer = null; }
  if (clearCacheBtn) { clearCacheBtn.classList.remove('confirming'); clearCacheBtn.textContent = _t('清除快取'); }
}

if (clearCacheBtn) {
  clearCacheBtn.addEventListener('click', () => {
    if (!clearCacheConfirming) {
      clearCacheConfirming = true;
      clearCacheBtn.classList.add('confirming');
      clearCacheBtn.textContent = _t('再按一次確認');
      clearCacheConfirmTimer = setTimeout(exitClearCacheConfirm, 4000);
      return;
    }
    exitClearCacheConfirm();
    // v1.8.0：改成只移除 readingPositions——原本 clear() 會連 v1.8.0 的除錯記錄
    // 一起清掉（與按鈕說明「不影響任何偏好設定、只清閱讀位置」名實不符，也等於
    // 使用者想回報 bug 前先把證據刪了）。除錯記錄有自己的清除鈕
    // v2.0.1：一併清 JReader feed 清單快取與文章 IndexedDB（Jimmy 2026-10-27）
    // v2.4.11（2026-11-15 review D-04）：一併清 JReader 重點快取（v1.10.0 加的
    // readerHighlightCache，帳號下所有 Reader 文件的重點全文）——v2.0.1 列清單時漏了。
    // key 清單單一資料源在 reader-cache.js 的 LOCAL_CACHE_KEYS
    const localKeys = ['readingPositions'];
    if (READER_CACHE) localKeys.push(...(READER_CACHE.LOCAL_CACHE_KEYS || [READER_CACHE.FEED_KEY]));
    browser.storage.local.remove(localKeys).then(() => (
      (READER_CACHE && READER_CACHE.clearArticleStore) ? READER_CACHE.clearArticleStore() : true
    )).then(() => {
      if (clearCacheStatusEl) {
        clearCacheStatusEl.textContent = _t('已清除本機快取');
        setTimeout(() => { clearCacheStatusEl.textContent = ''; }, 2000);
      }
      refreshStorageInfo();
    }).catch(() => {
      if (clearCacheStatusEl) {
        clearCacheStatusEl.textContent = _t('清除失敗，請稍後再試');
        setTimeout(() => { clearCacheStatusEl.textContent = ''; }, 3000);
      }
    });
  });
}

refreshStorageInfo();

// ---- 除錯記錄檢視（v1.8.0）-------------------------------------------
// 資料來源是 lib/logger.js 的持久化 ring——v1.9.22（review E-6）起每個 context 一把
// key（storage.local[jreadDebugLog:<ctx>]，舊版單一 key jreadDebugLog 也認），這裡讀
// 整包 local、挑出全部 ring 照時間合流顯示。純唯讀 + 篩選 + 複製 + 清除，不做即時
// polling（storage.onChanged 已足夠，且避免設定頁長開時空轉）。
const LOGGER = window.__JReadLogger || null;
const DEBUG_LOG_PREFIX = (LOGGER && LOGGER.PERSIST_KEY_PREFIX) || 'jreadDebugLog';
const isDebugLogKey = (LOGGER && LOGGER.isPersistKey)
  || ((k) => typeof k === 'string' && (k === DEBUG_LOG_PREFIX || k.indexOf(DEBUG_LOG_PREFIX + ':') === 0));
const collectDebugLogs = (LOGGER && LOGGER.collectPersisted) || ((got) => {
  const all = [];
  for (const k of Object.keys(got || {})) if (isDebugLogKey(k) && Array.isArray(got[k])) all.push(...got[k]);
  return all.sort((a, b) => String(a.t || '').localeCompare(String(b.t || '')));
});
const debugLogListEl = document.getElementById('debug-log-list');
const debugLogStatusEl = document.getElementById('debug-log-status');
const debugLogCatEl = document.getElementById('debugLogCategory');
const debugLogLevelEl = document.getElementById('debugLogLevel');
let debugLogEntries = [];

// v3.16.0：用到時才查（語言可能在載入後才從 storage 讀到）
function categoryLabel(c) {
  switch (c) {
    case 'save': return _t('送出');
    case 'detect': return _t('偵測');
    case 'clean': return _t('清除');
    case 'style': return _t('排版');
    case 'paged': return _t('翻頁');
    case 'system': return _t('系統');
    default: return c || '';
  }
}

function debugLogStatus(text, ms) {
  if (!debugLogStatusEl) return;
  debugLogStatusEl.textContent = text;
  if (ms) setTimeout(() => { debugLogStatusEl.textContent = ''; }, ms);
}

function filteredDebugLogs() {
  const cat = debugLogCatEl ? debugLogCatEl.value : '';
  const lvl = debugLogLevelEl ? debugLogLevelEl.value : '';
  return debugLogEntries.filter((e) => (!cat || e.category === cat) && (!lvl || e.level === lvl));
}

function renderDebugLogs() {
  if (!debugLogListEl) return;
  const rows = filteredDebugLogs();
  debugLogListEl.textContent = '';
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'debug-log-empty';
    empty.textContent = debugLogEntries.length
      ? _t('目前篩選條件沒有記錄')
      : _t('尚無記錄。送出一篇文章後，流程記錄會出現在這裡');
    debugLogListEl.appendChild(empty);
    debugLogStatus('');
    return;
  }
  // 逐筆建 DOM（不用 innerHTML——log 內含使用者頁面的標題 / URL 等外部字串）
  for (const e of rows) {
    const row = document.createElement('div');
    row.className = 'debug-log-row lvl-' + (e.level || 'info');
    const time = document.createElement('span');
    time.className = 'col-muted';
    time.textContent = String(e.t || '').slice(11, 19) || '--:--:--';
    const ctx = document.createElement('span');
    ctx.className = 'col-muted';
    ctx.textContent = e.ctx || '';
    const cat = document.createElement('span');
    cat.className = 'col-muted';
    cat.textContent = categoryLabel(e.category);
    const msg = document.createElement('span');
    msg.className = 'col-msg';
    msg.textContent = e.message || '';
    if (e.data !== undefined) {
      const data = document.createElement('span');
      data.className = 'log-data';
      try { data.textContent = JSON.stringify(e.data); } catch (_) { data.textContent = String(e.data); }
      msg.appendChild(data);
    }
    row.append(time, ctx, cat, msg);
    debugLogListEl.appendChild(row);
  }
  const total = debugLogEntries.length;
  debugLogStatus(rows.length === total ? _t('{total} 筆', { total }) : _t('{n} / {total} 筆', { n: rows.length, total }));
}

function loadDebugLogs() {
  let local;
  try { local = browser.storage && browser.storage.local; } catch (_) { local = null; }
  if (!local || !debugLogListEl) return;
  // 直接串 .then（不用 Promise.resolve 包）——與 refreshStorageInfo 同款：
  // 包一層會把同步 thenable 轉成 microtask，jsdom spec 的同步斷言就看不到渲染結果
  // get(null) 整包：ring 的 key 數依 context 而定（sw / content / popup…），不可硬寫；
  // 兩端各自的 seq 不可跨 context 比較，collectDebugLogs 一律照時間排（同毫秒維持原順序）
  local.get(null).then((got) => {
    debugLogEntries = collectDebugLogs(got);
    renderDebugLogs();
  }).catch(() => { debugLogStatus(_t('無法讀取除錯記錄'), 3000); });
}

if (debugLogListEl) {
  if (debugLogCatEl) debugLogCatEl.addEventListener('change', renderDebugLogs);
  if (debugLogLevelEl) debugLogLevelEl.addEventListener('change', renderDebugLogs);
  const refreshBtn = document.getElementById('debugLogRefresh');
  if (refreshBtn) refreshBtn.addEventListener('click', loadDebugLogs);
  const copyBtn = document.getElementById('debugLogCopy');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      const json = JSON.stringify(filteredDebugLogs(), null, 2);
      const done = () => debugLogStatus(_t('已複製到剪貼簿'), 2000);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(json).then(done).catch(() => debugLogStatus(_t('複製失敗'), 3000));
        } else {
          debugLogStatus(_t('此瀏覽器不支援複製'), 3000);
        }
      } catch (_) { debugLogStatus(_t('複製失敗'), 3000); }
    });
  }
  // v3.4.7：匯出成 JSON 檔（Jimmy 2026-11-25「除錯紀錄也加上匯出功能」）。範圍與「複製 JSON」相同
  //（目前的篩選結果）；觸控走分享面板、桌面下載（saveJsonFile，與設定匯出同一套）
  const exportLogBtn = document.getElementById('debugLogExport');
  if (exportLogBtn) {
    exportLogBtn.addEventListener('click', () => {
      const logs = filteredDebugLogs();
      if (!logs.length) { debugLogStatus(_t('沒有可匯出的記錄'), 2500); return; }
      const now = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const file = {
        name: 'jread-debug-log-' + localDateStamp(now) + '-' + p(now.getHours()) + p(now.getMinutes()) + '.json',
        text: JSON.stringify({ kind: 'jread-debug-log', version: browser.runtime.getManifest().version, exportedAt: now.toISOString(), entries: logs }, null, 2) + '\n'
      };
      saveJsonFile(file).then((how) => {
        if (how !== 'cancelled') debugLogStatus(_t('已匯出 {n} 筆記錄', { n: logs.length }), 2500);
      }, () => debugLogStatus(_t('匯出失敗，請稍後再試'), 3000));
    });
  }
  const clearBtn = document.getElementById('debugLogClear');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      let local;
      try { local = browser.storage && browser.storage.local; } catch (_) { local = null; }
      if (!local) return;
      // 清全部 ring key（各 context + 舊版單一 key），只動除錯記錄、不碰 readingPositions
      local.get(null).then((got) => {
        const keys = Object.keys(got || {}).filter(isDebugLogKey);
        return keys.length ? local.remove(keys) : undefined;
      }).then(() => {
        debugLogEntries = [];
        renderDebugLogs();
        debugLogStatus(_t('已清除除錯記錄'), 2000);
      }).catch(() => debugLogStatus(_t('清除失敗，請稍後再試'), 3000));
    });
  }
  // 記錄是別的 context（SW / content script）寫進來的——onChanged 是唯一的即時訊號
  if (browser.storage && browser.storage.onChanged) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes && Object.keys(changes).some(isDebugLogKey)) loadDebugLogs();
    });
  }
  loadDebugLogs();
}

load();
