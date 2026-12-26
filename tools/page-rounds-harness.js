#!/usr/bin/env node
// Page Rounds harness — JRead 批次視覺驗收 Playwright 工具
// -----------------------------------------------------------------------------
// 對單一 URL 執行完整 A-F 視覺驗收流程，產出 5 組分頁截圖 + audit.json。
// Claude 用 Read tool 看截圖做視覺判定——截圖是主角，audit 是輔助信號。
// audit 邏輯與 NOISE_AUDIT_KEYWORDS 在 tools/audit-lib.js（與 debug-harness
// 共用單一資料源，v0.8.39 抽出）。
//
// 用法：
//   JREAD_URL="https://udn.com/..." node tools/page-rounds-harness.js
//   node tools/page-rounds-harness.js --url "https://udn.com/..."
//   node tools/page-rounds-harness.js --keep    # 跑完不關瀏覽器
//   node tools/page-rounds-harness.js --profile miniflux --login --url https://site/  # Tier 2 一次性登入
//   node tools/page-rounds-harness.js --profile miniflux --url https://site/entry/...  # 帶登入態跑驗收
//   node tools/page-rounds-harness.js --url <非中文站>                # 自動跑兩輪（原文 + 翻譯後）
//   node tools/page-rounds-harness.js --url <站> --no-auto-translate  # 只跑原文輪
//   node tools/page-rounds-harness.js --url <站> --translate-first    # 只跑翻譯輪
//   node tools/page-rounds-harness.js --url <站> --html fetch          # 擋 headless 的站：Node 端抓 HTML 回放
//   node tools/page-rounds-harness.js --url <站> --html <存好的.html>   # Node 端也被擋：回放 Jimmy 存的快照
//
// 非中文站自動雙輪（Jimmy 2026-08-07 規則）：偵測 `<html lang>` / 內文字元組成，
// 非中文 → 原文輪跑完自動再跑一輪「先 Shinkansen 翻譯 → 再進閱讀模式」，輸出
// 目錄後綴 `_translated`，最後印一行合併 VERDICT（取兩輪較差者，batch 抓 tail -1）。
//
// --profile <name>（Tier 2，需登入態的站）：用 ~/.jread-debug/profiles/<name>
// 持久 profile 取代預設 /tmp 暫存 profile，登入態跨 run 留存（與 debug-harness
// 共用同一 profile 目錄，登入過一次兩支工具都帶登入態）。不給時維持舊行為。
// --login：搭配 --profile，headed 開站讓 Jimmy 手動登入一次後關視窗，跳過所有驗收。
//
// 輸出：
//   docs/excluded/page-rounds/<pass|review|failed|blocked>/<hostname>_<path-hash>/
//     original-page-01.png   — 原頁面（reader mode 前）
//     light-page-01.png      — reader mode 亮色
//     delayed-page-01.png    — 5s 後（C7 延遲雜訊比對）
//     dark-page-01.png       — 暗色模式（set-theme 經 SW gate 驗證實際套上）
//     restored-page-01.png   — 退出 reader mode 後
//     audit.json             — 輔助信號 + failReasons / reviewReasons
//
// verdict 四態（2026-06-11 誤報 / 誤放整治——舊 binary pass/fail 把高低精度
// 信號混在一起，12 FAIL 內 5 假陽性 + 3 bot-block，fail 桶失去鑑別力）：
//   pass    — 全部信號乾淨（Claude 仍應抽看 light-page-01 首屏）
//   review  — 只命中低精度信號（contextual residual / hero / links /
//             retention），需 Claude 看截圖判定真偽，截圖保留
//   failed  — 命中高精度信號（strict residual / overflow / text-image-overlap /
//             contrast /
//             narrowText / gap>=200(delayed) / theme / restore），近乎必為真 bug
//   blocked — bot challenge / 空頁，環境問題非 JRead bug，改用 cage 重測
// -----------------------------------------------------------------------------

const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, '..', 'node_modules', 'playwright'));

const crypto = require('crypto');
const os = require('os');

const audits = require(path.join(__dirname, 'audit-lib.js'));
// 對比 audit 沒有 < 3:1 時要印的那一行（2026-12-26 review R11b-05）：沒掃完或有顏色解析不了時不可印成綠燈
function contrastOkLine(label, c) {
  const notes = [];
  if (c.truncated) notes.push(`只掃到上限 ${c.scanned} 項，後面的沒驗到`);
  if (c.unparsed > 0) notes.push(`${c.unparsed} 個元素的文字色解析不了、沒驗到`);
  return notes.length
    ? `  ⚠️  contrast (${label}): 掃到的範圍內無 < 3:1，但${notes.join('；')}`
    : `  ✅ contrast (${label}): 無 < 3:1（掃描 ${c.scanned} 項）`;
}
const { NOISE_KEYWORD_TIERS } = audits;

const PROJECT_ROOT = path.join(__dirname, '..');
const EXT_PATH = path.join(PROJECT_ROOT, 'jread');

// ---- CLI 參數 ----
const urlArg = process.argv.find((a, i) => a === '--url' && process.argv[i + 1]);
const TARGET_URL = (urlArg ? process.argv[process.argv.indexOf('--url') + 1] : null)
  || process.env.JREAD_URL
  || 'https://www.chinatalk.media/p/best-books-q1-2026';
const KEEP = process.argv.includes('--keep');

// --profile <name>：用 ~/.jread-debug/profiles/<name> 持久 profile（與 debug-harness
// 共用），登入態跨 run 留存。不給時用 /tmp 暫存 profile（每跑必清，無登入態）。
const profileArgIdx = process.argv.indexOf('--profile');
const PROFILE_NAME = (profileArgIdx >= 0 && process.argv[profileArgIdx + 1]) || null;
// --login：搭配 --profile，headed 開站手動登入一次後關視窗，跳過驗收。
const LOGIN = process.argv.includes('--login');

// ---- 非中文站自動雙輪（Jimmy 2026-08-07 規則）----------------------------
// 「非中文網頁測試時必須測 Shinkansen 翻譯，page rounds 也一樣」。做成**工具
// 強制**而非紀律：偵測到頁面語言非中文時，第一輪（原文）跑完後自動再跑第二輪
// （先翻譯 → 再進閱讀模式，對應 Jimmy 實機順序），兩輪各自出 5 組截圖與 verdict。
// 第二輪用 child process 重跑本腳本 + `--translate-first`（不是把 400 行主流程
// 抽成 round function）：diff 小、且兩輪各自拿到全新 profile / 瀏覽器，第一輪的
// 基準不會被 Shinkansen 的 content script 汙染。
//   --translate-first     本輪自己就是翻譯輪（載入 Shinkansen、toggle 前先翻譯）
//   --no-auto-translate   關掉自動第二輪（只想快看原文輪時用）
const TRANSLATE_FIRST = process.argv.includes('--translate-first');
// --html <檔案|fetch>：擋 headless 的站改回放 HTML 快照（見 audit-lib installHtmlSnapshotReplay）
const htmlArgIdx = process.argv.indexOf('--html');
const HTML_SNAPSHOT = htmlArgIdx > 0 ? process.argv[htmlArgIdx + 1] : null;
const NO_AUTO_TRANSLATE = process.argv.includes('--no-auto-translate');
const SHINKANSEN_EXT = path.resolve(PROJECT_ROOT, '..', 'Shinkansen', 'shinkansen');
const SHINKANSEN_AVAILABLE = fs.existsSync(path.join(SHINKANSEN_EXT, 'manifest.json'));

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 整體期限 + 心跳檔（tools/watchdog.js）：卡住時自動中止（exit 124），不再無限等待。
// 期限是「單輪」：翻譯輪是另一個行程、有自己的期限。互動模式（--keep / --login）不設期限。
const ROUND_LIMIT_SEC = 600;
const watchdog = require(path.join(__dirname, 'watchdog.js')).install({
  name: TRANSLATE_FIRST ? 'page-rounds（翻譯輪）' : 'page-rounds', target: TARGET_URL, limitSec: ROUND_LIMIT_SEC
});
if (KEEP || LOGIN) watchdog.stop();

// bot challenge / 封鎖頁標記：清單與比對住 audit-lib（BLOCK_PAGE_MARKERS / matchBlockMarkers，
// forcing function：test/regression/harness-html-snapshot.spec.js）。這裡只負責從頁面取文字。
// 偵測目前頁面是否為 bot challenge / 封鎖頁（toggle 前 + reader 未啟動時各跑一次）
async function checkBlockSignal(page) {
  const got = await page.evaluate(() => ({
    text: (document.title || '') + ' ' + (document.body ? document.body.innerText.slice(0, 3000) : ''),
    bodyTextLen: document.body ? document.body.innerText.replace(/\s+/g, '').length : 0
  }));
  return { hits: audits.matchBlockMarkers(got.text), bodyTextLen: got.bodyTextLen };
}

function hostnameOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'unknown'; }
}

function outDirName(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    // 2026-12-26 review R11-08：與 corpus.js pageId 同一個算法（pathname＋query）。原本只用
    // pathname，同 path 只差 query 的兩個網址會得到同一個目錄、後跑的把先跑的結果刪掉；
    // 沒有 query 的網址雜湊不變，既有目錄名不受影響
    const hash = crypto.createHash('md5').update(u.pathname + u.search).digest('hex').slice(0, 6);
    // 翻譯輪獨立目錄——兩輪截圖不可互相覆蓋（Claude 要能逐輪對照看）
    return `${host}_${hash}${TRANSLATE_FIRST ? '_translated' : ''}`;
  } catch { return 'unknown'; }
}

// zoom 切換 helper：量 rect 的 audit 必須在 zoom 1.0 下跑（0.5 會把 rect 全
// 砍半）；截圖在 0.5 下拍。v0.8.39 起需要 zoom 1.0 的 audit 集中在同一個
// block 跑（舊版 hero / narrowText / figcaption / bodyWidth 各自切一輪，
// 來回 5 次白吃 reflow）。
async function setZoom(page, z) {
  await page.evaluate((v) => { document.body.style.zoom = v; window.dispatchEvent(new Event('resize')); }, String(z)); // 2026-11-19：補發 resize，同 corpus.js
  await sleep(200);
}

(async () => {
  const hostname = hostnameOf(TARGET_URL);
  const dirName = outDirName(TARGET_URL);
  const PR_ROOT = path.join(PROJECT_ROOT, 'docs', 'excluded', 'page-rounds');

  // 清舊截圖（可能在任一 verdict 目錄下）
  for (const sub of ['pass', 'review', 'failed', 'blocked']) {
    const old = path.join(PR_ROOT, sub, dirName);
    if (fs.existsSync(old)) fs.rmSync(old, { recursive: true });
  }
  // 暫存到 _wip/ 下，跑完 audit 後再移到 pass/ 或 failed/
  const outDir = path.join(PR_ROOT, '_wip', dirName);
  if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const PROFILE_DIR = PROFILE_NAME
    ? path.join(os.homedir(), '.jread-debug', 'profiles', PROFILE_NAME)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'jread-pr-'));
  if (PROFILE_NAME) fs.mkdirSync(PROFILE_DIR, { recursive: true });

  console.log(`Page Rounds: ${TARGET_URL}`);
  console.log(`Output: ${outDir}`);

  // ---- 1. 啟動 Chromium + extension ----
  // --login 必須 headed + 視窗上螢幕讓 Jimmy 登入；其餘推到螢幕外背景跑。
  // 翻譯輪才載 Shinkansen——原文輪保持乾淨基準（不讓它的 content script 進場）
  if (TRANSLATE_FIRST && !SHINKANSEN_AVAILABLE) {
    console.error('ERROR: --translate-first 需要 Shinkansen extension，找不到:', SHINKANSEN_EXT);
    process.exit(1);
  }
  // 三段商店版的 debug bridge 不接 translate 觸發 → 改載自動產生的 dev tail 副本
  //（audit-lib.resolveShinkansenExtPath，與 debug-harness 共用）。
  const extList = (TRANSLATE_FIRST
    ? [EXT_PATH, audits.resolveShinkansenExtPath(SHINKANSEN_EXT)]
    : [EXT_PATH]).join(',');
  if (TRANSLATE_FIRST) console.log('shinkansen: enabled（翻譯輪）');
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chromium',
    headless: false,
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 2,
    args: [
      `--disable-extensions-except=${extList}`,
      `--load-extension=${extList}`,
      '--no-first-run',
      '--no-default-browser-check',
      LOGIN ? '--window-position=40,40' : '--window-position=-2400,-2400',
      ...(LOGIN ? [] : ['--headless=new'])
    ]
  });

  // v2.5.13：只認 JRead 自己的 SW。同時載入 Shinkansen（--shinkansen / --translate-first）
  // 時 ctx.serviceWorkers()[0] 可能拿到它的 background.js——對它送 TOGGLE_READER_MODE
  // 回 undefined、閱讀模式沒進（2026-11-17 對跑實測：72 次翻譯輪中 13 次，全部是選錯
  // SW；之前誤以為是並行造成）。JRead 的 SW 還沒起來就輪詢等它
  const isJreadSw = (w) => /\/background\/service-worker\.js$/.test(w.url());
  let sw = ctx.serviceWorkers().find(isJreadSw);
  for (let i = 0; !sw && i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    sw = ctx.serviceWorkers().find(isJreadSw);
  }
  if (!sw) { console.error('ERROR: service worker 未啟動'); process.exit(1); }
  console.log('SW ready:', sw.url());

  // 關掉 about:blank
  for (const p of ctx.pages()) { try { await p.close(); } catch {} }
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('PAGE ERROR:', e.message.slice(0, 200)));

  // ---- 2. 開頁面 ----
  if (HTML_SNAPSHOT) {
    const n = await audits.installHtmlSnapshotReplay(page, TARGET_URL, HTML_SNAPSHOT);
    console.log(`HTML 快照回放：${HTML_SNAPSHOT}（${n} chars）`);
  }
  console.log('Loading:', TARGET_URL);
  try {
    await page.goto(TARGET_URL, { waitUntil: 'load', timeout: 60000 });
  } catch (e) {
    console.log('load timeout, fallback domcontentloaded:', e.message.slice(0, 80));
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  }
  await sleep(2500);

  // ===== --login 短路（Tier 2 一次性登入）=====
  // 純粹開站讓 Jimmy 在螢幕上手動登入，跳過 toggle + 所有 audit + 截圖。
  // 登入完成後關閉視窗即可——session 寫進該 --profile，之後同 --profile 的
  // 背景跑（螢幕外）會自動帶登入態。
  if (LOGIN) {
    if (!PROFILE_NAME) {
      console.error('⚠️  --login 必須搭配 --profile <name>，否則登入態存進 /tmp 重開機就沒了');
    }
    console.log('\n===== LOGIN 模式 =====');
    console.log(`profile: ${PROFILE_DIR}`);
    console.log('視窗已開在螢幕左上角，請在裡面手動登入這個站台。');
    console.log('登入完成後直接關閉該 Chromium 視窗即可（session 會留存）。');
    console.log(`之後驗收跑：node tools/page-rounds-harness.js --profile ${PROFILE_NAME || '<name>'} --url <文章URL>`);
    console.log('======================\n');
    await new Promise((resolve) => ctx.on('close', resolve));
    console.log('視窗已關閉，登入態已存入 profile。');
    return;
  }

  // ---- 2.5. 頁面語言偵測（決定要不要跑第二輪翻譯驗收）----
  const langInfo = await audits.runLangDetect(page);
  console.log(`language: lang="${langInfo.lang}" → ${langInfo.isChinese ? '中文（不需翻譯輪）' : '非中文（必跑翻譯輪）'}`);

  // ---- 3. 原頁截圖 ----
  console.log('Phase: original');
  await setZoom(page, 0.5);
  await sleep(100);
  await audits.takePagedScreenshots(page, { dir: outDir, prefix: 'original' });

  // ---- 3.5. 擷取原頁 hero images（zoom 還原到 1.0 量原始 rect）+ 原頁文字量 ----
  await setZoom(page, 1);
  const originalHeroImages = await audits.captureOriginalHeroImages(page);
  console.log(`  hero images found: ${originalHeroImages.length}`);
  // 內文掉圖 audit：toggle 前標記內容圖候選（高精度窄版，見 audit-lib 頭註解）。
  // 補 hero audit 的洞——hero 只驗頂端前 3 張，文章深處內容圖被誤殺抓不到。
  const taggedFigures = await audits.tagOriginalContentFigures(page);
  console.log(`  content figures tagged: ${taggedFigures}`);
  // 誤殺長段落 audit：toggle 前標記可見 leaf 長散文塊（高精度位置無關，補 retention
  // 全域純量的洞——v0.8.168 Miniflux 開頭 502 chars 被誤殺仍 retention 76% 漏抓）。
  const taggedProse = await audits.tagOriginalLongProse(page);
  console.log(`  long-prose blocks tagged: ${taggedProse}`);
  // Byline audit：toggle 前用 JSON-LD/meta 作者+日期當 ground truth，標記 masthead
  //（首個長段落之前）緊貼作者名/日期的 carrier。補 byline 短文字被誤殺的洞
  //（v1.5 Medium 作者+日期消失，標題/長散文 audit 都不覆蓋）。
  // 標題 audit 的標記：必須在 toggle **與翻譯**之前打，之後靠元素身份判定
  //（純字串比對在翻譯輪必然誤報 title-missing，見 audit-lib 註解）
  const taggedTitle = await audits.tagOriginalTitle(page);
  console.log(`  title carriers tagged: ${taggedTitle.tagged}`);
  const taggedByline = await audits.tagOriginalByline(page);
  console.log(`  byline carriers tagged: ${taggedByline.tagged}${taggedByline.author ? ' (author: ' + taggedByline.author + ')' : ''}`);
  // B3 基準：原頁 visible p 文字總量（retention ratio 用，見 audit-lib 頭註解）
  const originalTextStats = await audits.collectOriginalTextStats(page);
  console.log(`  original p text: ${originalTextStats.pTextLength} chars (${originalTextStats.pCount} p)`);
  await setZoom(page, 0.5);

  const audit = { url: TARGET_URL, hostname, dirName, readerModeActive: false,
    language: langInfo, round: TRANSLATE_FIRST ? 'translated' : 'original', translatedEls: null,
    originalTextStats, blockSignal: null,
    contentStats: null, residual: { initial: null, delayed: null },
    links: null, retention: null,
    gaps: { initial: null, delayed: null },
    contrast: { light: null, dark: null },
    theme: { dark: null, lightRestore: null },
    overflow: null, textImageOverlap: null, tail: null, restored: null, droppedFigures: null,
    droppedProse: null, titlePresence: null, bylinePresence: null,
    failReasons: [], reviewReasons: [] };

  // verdict 收尾共用：寫 audit.json、移目錄、印 VERDICT 行（batch script 解析這行）
  function finalize(verdict) {
    audit.verdict = verdict;
    fs.writeFileSync(path.join(outDir, 'audit.json'), JSON.stringify(audit, null, 2));
    const finalDir = path.join(PR_ROOT, verdict, dirName);
    fs.mkdirSync(path.join(PR_ROOT, verdict), { recursive: true });
    fs.renameSync(outDir, finalDir);
    try { fs.rmdirSync(path.join(PR_ROOT, '_wip')); } catch {}
    const mark = { pass: '✅ PASS', review: '🔍 REVIEW', failed: '❌ FAIL', blocked: '⛔ BLOCKED' }[verdict];
    console.log(`\nVERDICT: ${verdict}${audit.failReasons.length ? ' fail=[' + audit.failReasons.join(', ') + ']' : ''}${audit.reviewReasons.length ? ' review=[' + audit.reviewReasons.join(', ') + ']' : ''}`);
    console.log(`${mark}\nDone. Screenshots in: ${finalDir}`);
    return finalDir;
  }

  // ---- 3.7. 封鎖頁偵測（toggle 前）----
  // 必須在 toggle 前跑：封鎖頁也有標題 + 段落，detector 會把它當主文、
  // reader mode 照樣啟動且全信號乾淨直接 pass（thenewslens Cloudflare
  // 封鎖頁判 pass 的誤放實案）。這裡只看 marker、不看文字量——SPA 慢 render
  // 的低文字量不該在這層誤判成 blocked
  audit.blockSignal = await checkBlockSignal(page);
  if (audit.blockSignal.hits.length > 0) {
    console.log(`WARNING: 封鎖頁標記命中 [${audit.blockSignal.hits.join(', ')}]——bot challenge / 封鎖頁，不進 reader mode`);
    audit.reviewReasons.push(`bot-block: ${audit.blockSignal.hits.join(',')}`);
    finalize('blocked');
    if (!KEEP) await ctx.close();
    // 這裡 return 也一併跳過翻譯輪——bot challenge 頁沒有主文可驗，翻它沒意義
    // （blocked 本身就是「改用 cage 重測」的指示，兩輪都要在 cage 那邊補）
    return;
  }

  // ---- 4. 進入 reader mode ----
  const tabId = await sw.evaluate(async (u) => {
    const ts = await chrome.tabs.query({});
    return (ts.find(t => t.url === u) || ts.find(t => t.url && !t.url.startsWith('chrome')))?.id;
  }, TARGET_URL);

  if (!tabId) { console.error('ERROR: 找不到 tab'); process.exit(1); }

  // v0.8.40：清掉閱讀位置記憶——profile 跨 run 重用，上一輪同 URL 的記錄會讓
  // enter 直接跳回上次位置（分頁截圖預期從第 1 頁起、audit 預期從頁首掃起）
  await sw.evaluate(() => chrome.storage.local.remove('readingPositions'));

  // 翻譯輪：toggle **之前**先翻譯（對應 Jimmy 實機順序），之後所有 audit 與
  // 截圖都跑在翻譯後 DOM 上。翻不到（0 元素）不當成翻過了——標成 fail 訊號，
  // 否則會拿「其實沒翻」的一輪冒充翻譯驗收（偽陰性）。
  if (TRANSLATE_FIRST) {
    console.log('\n===== SHINKANSEN TRANSLATE-FIRST（toggle 前翻譯） =====');
    await setZoom(page, 1);
    // 2026-12-26 review R11-04：report.settled＝有沒有等到翻完（等到上限還在翻時元素數已大於 0，光看數字分不出來）
    audit.translateReport = {};
    audit.translatedEls = await audits.triggerShinkansenTranslate(page, { report: audit.translateReport });
    await setZoom(page, 0.5);
  }

  // 2026-06-11：enter 前必須還原 zoom 1.0——cleaner / styler 的所有 rect 判定
  // （icon-link 門檻、content-img 200px、header zone 32px、sidebar 高度等）
  // 會在 body zoom 0.5 下全部減半失真。dev.to 實證：cover（zoom 0.5 下高
  // 128 < content-img 門檻 200）被當 icon link 誤殺、hero audit 報 missing
  // ——Jimmy 實機（zoom 1.0 enter）完全正常。真實使用者不會在 body zoom
  // 0.5 下 enter，harness 必須在同條件下觸發。light 截圖前再切回 0.5。
  await setZoom(page, 1);

  const toggle = await sw.evaluate(async (id) => {
    try { return { ok: true, res: await chrome.tabs.sendMessage(id, { type: 'TOGGLE_READER_MODE' }) }; }
    catch (e) { return { ok: false, err: e.message }; }
  }, tabId);
  console.log('toggle enter:', JSON.stringify(toggle));
  await sleep(1200);

  // ---- 5. 確認 reader mode 啟動 ----
  const readerActive = await page.evaluate(() => !!document.querySelector('[data-jread-active="1"]'));
  console.log('reader mode active:', readerActive);

  audit.readerModeActive = readerActive;

  if (!readerActive) {
    // 分流：bot challenge（toggle 後才 redirect / render 出來的）或空頁 =
    // 環境問題（blocked，非 JRead bug），其餘才是真 fail（detector no-op /
    // content script 沒起來）。舊版一律記 failed，Cloudflare 站混進真 bug
    // 堆要人工 triage（2026-05-27 報告 3 站）。
    const blockSignal = await checkBlockSignal(page);
    audit.blockSignal = blockSignal;
    const isBlocked = blockSignal.hits.length > 0 || blockSignal.bodyTextLen < 200;
    console.log(`WARNING: reader mode 未啟動（${isBlocked ? 'bot-block/空頁：' + (blockSignal.hits.join(',') || `bodyText=${blockSignal.bodyTextLen}`) : '頁面正常但 detector no-op'}），截圖供 Claude 判定`);
    await audits.takePagedScreenshots(page, { dir: outDir, prefix: 'light' });
    if (isBlocked) audit.reviewReasons.push('bot-block-or-empty-page');
    else audit.failReasons.push('reader-mode-inactive');
    finalize(isBlocked ? 'blocked' : 'failed');
    if (!KEEP) await ctx.close();
    return;
  }

  // ---- 6. 亮色截圖 ----
  console.log('Phase: light');
  await setZoom(page, 0.5); // enter 在 zoom 1.0 跑（rect 判定不可失真），截圖回 0.5
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await sleep(200);
  await audits.takePagedScreenshots(page, { dir: outDir, prefix: 'light' });

  // ---- 7. Residual + links + gap + contrast audit（輔助信號）----
  audit.contentStats = await audits.runContentStats(page);
  audit.residual.initial = await audits.runResidualText(page, NOISE_KEYWORD_TIERS);
  audit.gaps.initial = await audits.runGapAudit(page);

  if (audit.residual.initial.error) {
    console.log(`  ⛔ residual: 沒有結果（${audit.residual.initial.error}）`);
  } else if (audit.residual.initial.warnings.length > 0) {
    console.log(`  ⚠️  residual warnings: ${audit.residual.initial.warnings.length}（strict ${audit.residual.initial.strictCount}）`);
    for (const w of audit.residual.initial.warnings.slice(0, 5)) {
      console.log(`    [${w.severity}] ${w.tag} "${w.text}" [${w.hitKeywords.join(', ')}]`);
    }
  } else {
    console.log('  ✅ residual: 無命中');
  }

  // 連結 / 按鈕殘留（C1）——debug-harness 一直有、page rounds 漏接的訊號層
  // （share/social class、社群 href、icon button 文字）。低精度 → review 信號
  audit.links = await audits.runResidualLinks(page, NOISE_KEYWORD_TIERS);
  if (audit.links.error) {
    console.log(`  ⛔ links/buttons: 沒有結果（${audit.links.error}）`);
  } else if (audit.links.warnings.length > 0) {
    console.log(`  ⚠️  links/buttons 可疑: ${audit.links.warnings.length}`);
    for (const w of audit.links.warnings.slice(0, 5)) {
      console.log(`    ${w.tag} "${w.text}" cls="${w.cls.slice(0, 30)}" href="${w.href}"`);
    }
  } else {
    console.log('  ✅ links/buttons: 無可疑項');
  }

  // Retention（B3 信號）：reader 內 p 文字量 / 原頁 p 文字量。過低 = detector
  // 選錯容器 / cleaner 誤殺主文的疑點。留言 / 推薦也是 p、被合法清掉會拉低
  // ratio，所以是 review 信號不 fail；原頁 p 文字 < 800 chars（論壇 div 排版）跳過
  if (originalTextStats.pTextLength >= 800 && audit.contentStats) {
    const ratio = audit.contentStats.pTextLength / originalTextStats.pTextLength;
    audit.retention = { ratio: Math.round(ratio * 100) / 100,
      readerPText: audit.contentStats.pTextLength, originalPText: originalTextStats.pTextLength };
    if (ratio < 0.3) {
      console.log(`  ⚠️  retention: reader 僅保留原頁 ${Math.round(ratio * 100)}% p 文字（${audit.contentStats.pTextLength}/${originalTextStats.pTextLength}）——B3 疑點，看截圖確認主文完整`);
    } else {
      console.log(`  ✅ retention: ${Math.round(ratio * 100)}%（${audit.contentStats.pTextLength}/${originalTextStats.pTextLength}）`);
    }
  } else {
    console.log('  ℹ️  retention: 原頁 p 文字量不足，跳過判定');
  }
  if (audit.gaps.initial.gaps.length > 0) {
    console.log(`  ⚠️  gap warnings: ${audit.gaps.initial.gaps.length}`);
    for (const g of audit.gaps.initial.gaps.slice(0, 3)) {
      console.log(`    ${g.gap}px: ${g.prev} → ${g.next}`);
    }
  } else if (!audit.gaps.initial.coverageWarning) {
    console.log('  ✅ gaps: 無 >= 80px');
  }
  if (audit.gaps.initial.coverageWarning) console.log(`  ⚠️  ${audit.gaps.initial.coverageWarning}`);
  console.log('  content stats:', JSON.stringify(audit.contentStats));

  // 亮色 contrast audit（v0.8.39 新增——「東西在、看不見」類 bug residual /
  // gap / 截圖肉眼都容易漏，page rounds verdict 從此含對比訊號）
  audit.contrast.light = await audits.runContrastAudit(page);
  if (audit.contrast.light.warnings && audit.contrast.light.warnings.length > 0) {
    console.log(`  ⚠️  contrast (light): ${audit.contrast.light.warnings.length} 項 < 3:1`);
    for (const w of audit.contrast.light.warnings.slice(0, 3)) {
      console.log(`    ${w.ratio}:1 ${w.tag} fg=${w.color} bg=${w.bg} "${w.text}"`);
    }
  } else {
    console.log(contrastOkLine('light', audit.contrast.light));
  }

  // ---- 7b. Overflow audit（水平溢出）----
  audit.overflow = await audits.runOverflowAudit(page);
  if (audit.overflow.overflow) {
    const docOverflow = audit.overflow.docScrollWidth > audit.overflow.docClientWidth;
    if (docOverflow) {
      console.log(`  ⚠️  OVERFLOW (page): doc ${audit.overflow.docScrollWidth}px > viewport ${audit.overflow.docClientWidth}px, card ${audit.overflow.cardWidth}px`);
    } else {
      console.log(`  ⚠️  OVERFLOW (${audit.overflow.items.length} elements outside card): card ${audit.overflow.cardWidth}px`);
    }
    for (const it of audit.overflow.items.slice(0, 5)) {
      console.log(`    ${it.tag}.${it.cls.split(' ')[0]} width=${it.width}px overflow=${it.overflowPx}px${it.side === 'left' ? '（左緣）' : ''} "${it.text}"`);
    }
  } else {
    console.log('  ✅ overflow: 無水平溢出');
  }

  // ---- 7c. 需要 zoom 1.0 的 audit 集中跑（hero / narrowText / figcaption /
  // bodyWidth / text-image-overlap；v0.8.39 合併——舊版各自切 zoom 來回 5 次）----
  await setZoom(page, 1);

  // Text-image overlap audit（圖疊文）：跑在 zoom 1.0 讓 imgSize 報告為真實尺寸
  // （frac 是 zoom 無關，偵測本就正確；只有顯示尺寸需真值）
  audit.textImageOverlap = await audits.runTextImageOverlapAudit(page);
  if (audit.textImageOverlap.overlap) {
    console.log(`  ⚠️  TEXT-IMAGE OVERLAP (${audit.textImageOverlap.overlapCount} 段文字疊在圖片上):`);
    for (const it of audit.textImageOverlap.items.slice(0, 5)) {
      console.log(`    ${it.textEl} 疊 ${it.img}(${it.imgSize}) frac=${it.frac} "${it.text}"`);
    }
  } else {
    console.log('  ✅ text-image overlap: 無圖疊文');
  }

  if (originalHeroImages.length > 0) {
    await audits.waitForReaderImagesLoaded(page);
    audit.heroImage = await audits.runHeroImageAudit(page, originalHeroImages);
    if (audit.heroImage.missing.length > 0) {
      console.log(`  ⚠️  hero image missing: ${audit.heroImage.missing.length}/${audit.heroImage.originalCount}`);
      for (const m of audit.heroImage.missing) {
        console.log(`    MISSING: ${m.naturalW}x${m.naturalH} ${m.src?.slice(0, 80)}`);
      }
    } else {
      console.log(`  ✅ hero images: ${audit.heroImage.originalCount} found, all preserved`);
    }
  } else {
    console.log('  ℹ️  hero images: none detected on original page');
  }

  // 內文掉圖 audit（toggle 後 collect；tag 已在 toggle 前做）
  // 2026-12-26 review R11b-02：三支「標記→比對」的列印與 review 訊號改由 audit-lib.judgeTagAudits 統一判讀
  //（卡片外、標記不見都要報；原本只印「全保留」）。這裡先各自 collect、逐筆列出被藏的，摘要行在 byline 之後一起印
  if (taggedFigures > 0) {
    audit.droppedFigures = await audits.runDroppedFigureAudit(page);
    for (const d of (audit.droppedFigures.dropped || [])) {
      console.log(`    DROPPED: "${d.alt}" ${d.src?.slice(0, 70)}`);
    }
  }

  // 誤殺長段落（A，high-precision → fail）：cleaner 把 article 內可見長散文藏掉
  if (taggedProse > 0) {
    audit.droppedProse = await audits.runDroppedProseAudit(page);
    for (const d of (audit.droppedProse.dropped || [])) {
      console.log(`    DROPPED-PROSE <${d.tag}> "${d.text}"`);
    }
  }

  // 標題進 reader card（B，review-tier）：article 標題文字要出現在 reader 可見內容
  audit.titlePresence = await audits.runTitlePresenceAudit(page);
  if (audit.titlePresence.checked) {
    if (audit.titlePresence.missing) {
      console.log(`  ⚠️  標題缺失: reader 可見內容找不到標題「${audit.titlePresence.title}」`);
    } else {
      console.log('  ✅ 標題: 已出現在 reader card');
    }
  } else {
    console.log('  ℹ️  標題: 無 og/doc title 基準或 reader 未啟動，跳過');
  }

  // Byline（作者+日期）進 reader card（B，review-tier）：masthead carrier 要存活
  if (taggedByline.tagged > 0) audit.bylinePresence = await audits.runDroppedBylineAudit(page);
  audit.tagJudge = audits.judgeTagAudits(
    { prose: taggedProse, figures: taggedFigures, byline: taggedByline },
    { prose: audit.droppedProse || null, figures: audit.droppedFigures || null, byline: audit.bylinePresence || null });
  for (const l of audit.tagJudge.lines) console.log(l);

  audit.narrowText = await audits.runNarrowTextAudit(page);
  if (audit.narrowText.narrow) {
    console.log(`  ⚠️  narrow text: ${audit.narrowText.narrowCount} paragraphs with < 10 chars/line`);
    for (const it of audit.narrowText.items.slice(0, 3)) {
      console.log(`    ${it.charsPerLine} chars/line (${it.lines} lines, ${it.chars} chars): "${it.text}"`);
    }
  } else {
    console.log('  ✅ narrow text: 無過窄段落');
  }

  audit.figcaption = await audits.runFigcaptionAudit(page);
  if (audit.figcaption.cramped) {
    console.log(`  ⚠️  figcaption cramped: ${audit.figcaption.crampedCount} captions < 50% of image width`);
    for (const it of audit.figcaption.items.slice(0, 3)) {
      console.log(`    ${it.fcWidth}px / ${it.refWidth}px = ${it.ratio}%: "${it.text}"`);
    }
  } else {
    console.log('  ✅ figcaption: 無過窄圖說');
  }

  // bodyWidth：補 narrowText 抓不到的中度縮窄（twreporter sidebar layout 實案）
  audit.bodyWidth = await audits.runBodyWidthAudit(page);
  if (audit.bodyWidth.narrow) {
    console.log(`  ⚠️  body width narrow: ${audit.bodyWidth.narrowCount}/${audit.bodyWidth.totalP} paragraphs < 80% of card (${audit.bodyWidth.narrowFraction}%)`);
    for (const s of (audit.bodyWidth.samples || []).slice(0, 3)) {
      console.log(`    ${s.pWidth}px (${s.ratio}% of ${audit.bodyWidth.cardWidth}px card): "${s.text}"`);
    }
  } else {
    console.log('  ✅ body width: 內文寬度正常');
  }

  await setZoom(page, 0.5);

  // ---- 7e. Tail audit（文末元素 dump）----
  audit.tail = await audits.runTailAudit(page);
  const tailItems = audit.tail.items;
  const tailLast = tailItems.slice(-10);
  console.log(`  tail audit: ${tailItems.length} items (last 20% of ${audit.tail.total}), showing last ${tailLast.length}:`);
  for (const t of tailLast) {
    console.log(`    ${t.tag}${t.cls ? '.' + t.cls.split(' ')[0] : ''} "${t.text}"`);
  }

  // ---- 8. 等 5s + scroll 觸發 lazy-load ----
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(2500);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(2500);
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await sleep(1000);

  // ---- 9. 延遲截圖（C7）----
  console.log('Phase: delayed');
  await audits.takePagedScreenshots(page, { dir: outDir, prefix: 'delayed' });
  audit.residual.delayed = await audits.runResidualText(page, NOISE_KEYWORD_TIERS);
  audit.gaps.delayed = await audits.runGapAudit(page);

  if (audit.residual.delayed.error) {
    console.log(`  ⛔ delayed residual: 沒有結果（${audit.residual.delayed.error}）`);
  } else if (audit.residual.delayed.warnings.length > 0) {
    console.log(`  ⚠️  delayed residual warnings: ${audit.residual.delayed.warnings.length}（strict ${audit.residual.delayed.strictCount}）`);
    for (const w of audit.residual.delayed.warnings.slice(0, 5)) {
      console.log(`    [${w.severity}] ${w.tag} "${w.text}" [${w.hitKeywords.join(', ')}]`);
    }
  } else {
    console.log('  ✅ delayed residual: 無命中');
  }

  // ---- 10. 暗色模式 ----
  // v0.8.36 起 set-theme 走 SW 中繼 + development install gate——dispatch 不
  // 保證生效。setThemeAndVerify poll card bg 變色才算 applied；沒套上仍照拍
  // 截圖（留證據）但 verdict 直接 fail——防「dark 截圖 silently 拍成亮色、
  // 五張全錯而綠燈」的偽陰性（v0.8.39 harness review 抓到的盲點）。
  console.log('Phase: dark');
  audit.theme.dark = await audits.setThemeAndVerify(page, 'dark');
  if (!audit.theme.dark.applied) {
    // SW gate / storage race 偶發——重試一次再定罪，避免環境抖動記成站點 FAIL
    console.log('  dark theme 第一次未套上，重試一次…');
    await sleep(800);
    audit.theme.dark = await audits.setThemeAndVerify(page, 'dark');
    audit.theme.dark.retried = true;
  }
  if (!audit.theme.dark.applied) {
    console.log(`  ⚠️  dark theme 未套上（bg ${audit.theme.dark.before} → ${audit.theme.dark.after}）——SW gate 拒絕或 storage race，dark 截圖不可信`);
  } else {
    console.log(`  ✅ dark theme applied（bg ${audit.theme.dark.before} → ${audit.theme.dark.after}）`);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await sleep(300);
  // 第五輪調校：每頁截圖前重驗 theme 還在（cnbc 實證 SPA 捲動 re-render 把
  // dark 弄掉、page-02 起拍成亮色而 audit 全綠——E 層實際只驗到第一屏）。
  // 掉了就重套並記 reasserts，audit.json 留痕。
  audit.theme.dark.reasserts = 0;
  const darkBg = audit.theme.dark.after;
  await audits.takePagedScreenshots(page, {
    dir: outDir, prefix: 'dark',
    ensure: audit.theme.dark.applied ? (async () => {
      const bg = await page.evaluate(() => {
        const art = document.querySelector('[data-jread-active="1"]');
        return art ? getComputedStyle(art).backgroundColor : null;
      });
      if (bg && darkBg && bg !== darkBg) {
        audit.theme.dark.reasserts++;
        await audits.setThemeAndVerify(page, 'dark', 2500);
      }
    }) : undefined
  });
  if (audit.theme.dark.reasserts > 0) {
    console.log(`  ⚠️  dark theme 在分頁截圖期間掉了 ${audit.theme.dark.reasserts} 次，已重套（SPA re-render 競態）`);
  }

  // 暗色 contrast audit（v0.8.39 新增——對比 bug 常只在 dark 重現，tymscar
  // 教訓；dark theme 沒套上時跳過，量到的會是亮色數據沒意義）
  if (audit.theme.dark.applied) {
    audit.contrast.dark = await audits.runContrastAudit(page);
    if (audit.contrast.dark.warnings && audit.contrast.dark.warnings.length > 0) {
      console.log(`  ⚠️  contrast (dark): ${audit.contrast.dark.warnings.length} 項 < 3:1`);
      for (const w of audit.contrast.dark.warnings.slice(0, 3)) {
        console.log(`    ${w.ratio}:1 ${w.tag} fg=${w.color} bg=${w.bg} "${w.text}"`);
      }
    } else {
      console.log(contrastOkLine('dark', audit.contrast.dark));
    }
  }

  // ---- 11. 還原 ----
  console.log('Phase: restored');
  // 切回亮色（applied 與否只記錄不 fail——dark 沒套上時這裡本來就不會變色）
  audit.theme.lightRestore = await audits.setThemeAndVerify(page, 'light');
  // 退出 reader mode
  const toggleOff = await sw.evaluate(async (id) => {
    try { return { ok: true, res: await chrome.tabs.sendMessage(id, { type: 'TOGGLE_READER_MODE' }) }; }
    catch (e) { return { ok: false, err: e.message }; }
  }, tabId);
  console.log('toggle exit:', JSON.stringify(toggleOff));
  await sleep(800);

  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await sleep(300);
  await audits.takePagedScreenshots(page, { dir: outDir, prefix: 'restored' });

  // 確認還原
  audit.restored = await page.evaluate(() => ({
    jreadActive: !!document.querySelector('[data-jread-active]'),
    jreadStyle: !!document.getElementById('__jread-style'),
    // 2026-12-26 review R11b-14：退出後還留著的隱藏標記＝某條 cleaner 規則的還原漏了一類元素
    //（原頁少一塊），兩個主標記都清乾淨時原本不會記 fail。這條不驗：被改過沒還原的 inline 樣式
    //（真站自己的 script 也會改 style，逐元素比對在真站上分不出是誰改的；webkit-paged-probe 的
    // --exit 在快照上有這層）
    hiddenLeft: document.querySelectorAll('[data-jread-hidden]').length
  }));
  console.log('restored state:', JSON.stringify(audit.restored));

  // ---- 12. 判定 verdict + 寫 audit.json + 移目錄 ----
  // 高精度信號 → failReasons（近乎必為真 bug）；低精度信號 → reviewReasons
  //（需 Claude 看截圖判定真偽）。分層依據：2026-05-27 報告的假陽性盤點
  //（contextual keyword / hero missing 是 FP 慣犯；overflow / contrast /
  // narrowText / strict keyword 無 FP 紀錄）。
  const fail = audit.failReasons;
  const review = audit.reviewReasons;

  // residual：strict 命中 = fail，contextual-only = review
  for (const [label, r] of [['initial', audit.residual.initial], ['delayed', audit.residual.delayed]]) {
    if (!r || !r.warnings) continue;
    if (r.strictCount > 0) fail.push(`residual-strict(${label})x${r.strictCount}`);
    else if (r.warnings.length > 0) review.push(`residual-contextual(${label})x${r.warnings.length}`);
  }
  if (audit.links?.warnings?.length > 0) review.push(`links-suspicious x${audit.links.warnings.length}`);
  if (audit.retention && audit.retention.ratio < 0.3) review.push(`retention ${Math.round(audit.retention.ratio * 100)}%`);
  // gap：只用 delayed（lazy-load 展開後）量測——initial 的 placeholder 假 gap
  // 在 delayed 會消失；>= 200px 視為異常空白（80-199px 只 warn）
  const largeGapsDelayed = (audit.gaps?.delayed?.gaps || []).filter(g => g.gap >= 200);
  if (largeGapsDelayed.length > 0) fail.push(`gap>=200(delayed)x${largeGapsDelayed.length}`);
  // 間距檢查涵蓋率不足（audit-lib auditGap 的 coverageWarning）：review-tier——不是
  // 「有空白」，是「這頁大半沒檢查到」，不可讓它以 pass 放行；由 Claude 看截圖
  // 畫面確認層（audit-lib verifyCoveredGapsByPixels）沒拍到的區間：review-tier——「有元素
  // 佔著」但沒確認畫面上有東西，不可讓它以 pass 放行
  const pixelUnchecked = audit.gaps?.delayed?.pixelUnchecked || [];
  if (pixelUnchecked.length > 0) {
    console.log(`  ⚠️  ${pixelUnchecked.length} 段「有元素佔著」的區間沒拍到畫面確認：${pixelUnchecked.join('；')}`);
    review.push(`gap-pixel-unchecked x${pixelUnchecked.length}`);
  }
  if (audit.gaps?.delayed?.coverageWarning) {
    console.log(`  ⚠️  ${audit.gaps.delayed.coverageWarning}`);
    review.push(`gap-unchecked ${Math.round(audit.gaps.delayed.uncheckedRatio * 100)}%`);
  }
  // 2026-12-26 review R11b-04：任何一支 audit 回 error（多半是量的當下閱讀模式已經不在了）＝那一段沒驗到。
  // 原本帶著 narrow:false 這類預設值當成通過。高精度訊號 → fail
  const auditErrors = audits.findAuditErrors(audit);
  if (auditErrors.length) {
    console.log(`  ⛔ ${auditErrors.length} 支 audit 沒有結果（閱讀模式中途掉了？）：${auditErrors.join('；')}`);
    fail.push(`audit-error x${auditErrors.length}`);
  }
  // R11b-02：卡片外比例偏高、標記不見（review-tier，留言沒被濾掉會誤報所以不放 fail）
  for (const r of (audit.tagJudge?.review || [])) review.push(r);
  // R11b-05：對比 audit 沒掃完或有顏色解析不了＝有元素沒驗到
  for (const k of ['light', 'dark']) {
    const c = audit.contrast?.[k];
    if (c?.truncated) review.push(`contrast-truncated(${k})`);
    if (c?.unparsed > 0) review.push(`contrast-unparsed(${k})x${c.unparsed}`);
  }
  if (audit.contrast?.light?.warnings?.length > 0) fail.push(`contrast(light)x${audit.contrast.light.warnings.length}`);
  if (audit.contrast?.dark?.warnings?.length > 0) fail.push(`contrast(dark)x${audit.contrast.dark.warnings.length}`);
  if (!audit.theme?.dark?.applied) fail.push('dark-theme-not-applied');
  if (audit.overflow?.overflow) fail.push('overflow');
  // 圖疊文：high-precision → fail（reader mode 清過 overlay，content 文字疊大圖
  // 近乎必為真破版——autocar 作者欄 float 頭像溢出實案，2026-06-25 補洞）
  if (audit.textImageOverlap?.overlap) fail.push(`text-image-overlap x${audit.textImageOverlap.overlapCount}`);
  if (audit.heroImage?.missing?.length > 0) review.push(`hero-missing x${audit.heroImage.missing.length}`);
  // 內文掉圖：review-tier（高精度窄版，FP 已壓到近 0，但仍歸低精度由 Claude
  // 看截圖確認——保守不 fail build，與 hero-missing 同層）
  if (audit.droppedFigures?.dropped?.length > 0) review.push(`content-img-dropped x${audit.droppedFigures.dropped.length}`);
  // 誤殺長段落（A）：high-precision → fail（cleaner 吃掉 article 內可見長散文，
  // 近乎必為真 bug——v0.8.168 Miniflux 開頭段落消失正是此 family）
  if (audit.droppedProse?.dropped?.length > 0) fail.push(`prose-dropped x${audit.droppedProse.dropped.length}`);
  // 標題缺失（B）：review-tier（strict 字串存在性、低 stakes，由 Claude 看截圖確認）
  if (audit.titlePresence?.missing) review.push('title-missing');
  // Byline 缺失（B）：review-tier（masthead carrier 全 hide；meta 與顯示用字可能差異）
  if (audit.bylinePresence?.missing) {
    review.push([audit.bylinePresence.authorDropped && 'author', audit.bylinePresence.dateDropped && 'date'].filter(Boolean).map(k => `byline-${k}-missing`).join(', '));
  }
  if (audit.narrowText?.narrow) fail.push('narrow-text');
  if (audit.figcaption?.cramped) fail.push('figcaption-cramped');
  if (audit.bodyWidth?.narrow) fail.push('body-width-narrow');
  // F1 還原失敗（舊版只記錄不判定——誤放）
  if (audit.restored && (audit.restored.jreadActive || audit.restored.jreadStyle || audit.restored.hiddenLeft > 0)) fail.push('restore-failed');
  // 翻譯輪卻沒翻到東西 = 這一輪根本沒驗到翻譯後 DOM，必須當高精度信號報出來
  // （靜默放行等於拿原文輪冒充翻譯驗收）
  if (TRANSLATE_FIRST && !audit.translatedEls) fail.push('translate-round-not-translated');
  // R11-04：翻到一半就被放行（等到上限還在翻）同樣是沒驗到
  else if (TRANSLATE_FIRST && audits.translateRoundProblem(audit.translatedEls, audit.translateReport)) fail.push('translate-round-not-settled');

  const myVerdict = fail.length > 0 ? 'failed' : (review.length > 0 ? 'review' : 'pass');
  finalize(myVerdict);
  console.log('audit.json written.');

  if (!KEEP) {
    await ctx.close();
    // 持久 profile（--profile）保留登入態，不刪；只清暫存 profile
    if (!PROFILE_NAME) fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
  } else {
    console.log('--keep, leaving browser open');
  }

  // ---- 13. 非中文站自動跑第二輪（翻譯後）----
  // 見檔頭 --translate-first 註解。batch script 抓 `tail -1` 的 VERDICT 行，
  // 所以父行程在子行程之後再印一行合併 verdict（取兩輪較差者）。
  if (!TRANSLATE_FIRST && !langInfo.isChinese) {
    if (NO_AUTO_TRANSLATE || !SHINKANSEN_AVAILABLE) {
      // 不可靜默略過——沒跑的輪次必須說出來（否則 pass 會被讀成「翻譯後也 OK」）。
      // 機器讀的 VERDICT 行也要反映：合併結果至少降為 review（audits.mergeRoundVerdicts）
      console.log(NO_AUTO_TRANSLATE
        ? `\n⚠️  非中文站但帶了 --no-auto-translate，翻譯輪 SKIPPED（沒驗到翻譯後）`
        : `\n⚠️  非中文站但找不到 Shinkansen extension（${SHINKANSEN_EXT}），翻譯輪 SKIPPED（沒驗到翻譯後）`);
      console.log(audits.mergeRoundVerdicts({ original: myVerdict, skipped: NO_AUTO_TRANSLATE ? 'no-auto-translate' : 'no-shinkansen' }).line);
    } else {
      console.log('\n===== 非中文站 → 自動跑第二輪（翻譯後）=====');
      const args = [__filename, '--url', TARGET_URL, '--translate-first'];
      if (HTML_SNAPSHOT) args.push('--html', HTML_SNAPSHOT);
      if (PROFILE_NAME) args.push('--profile', PROFILE_NAME);
      if (KEEP) args.push('--keep');
      // spawnSync 進行中本行程的 timer 不會跑：原文輪已結束，先停掉自己的期限
      //（否則子行程一回來就被過期的 timer 中止、印不出合併 verdict），改用
      // spawnSync 自己的 timeout 當子行程的第二道保險（子行程另有自己的看門狗）
      watchdog.stop();
      const r = require('child_process').spawnSync(process.execPath, args, {
        stdio: 'inherit',
        timeout: (!KEEP && watchdog.limitSec > 0) ? (watchdog.limitSec + 60) * 1000 : undefined,
        killSignal: 'SIGKILL'
      });
      const childDir = `${dirName}_translated`;
      let childVerdict = 'error';
      for (const sub of ['failed', 'review', 'pass', 'blocked']) {
        if (fs.existsSync(path.join(PR_ROOT, sub, childDir))) { childVerdict = sub; break; }
      }
      const merged = audits.mergeRoundVerdicts({ original: myVerdict, translated: childVerdict });
      console.log(`\n===== 兩輪合計 =====`);
      console.log(`  原文輪:   ${myVerdict}  → ${path.join(PR_ROOT, myVerdict, dirName)}`);
      console.log(`  翻譯輪:   ${childVerdict}  → ${path.join(PR_ROOT, childVerdict === 'error' ? '?' : childVerdict, childDir)}`);
      console.log(merged.line);
    }
  }
})().catch(e => { console.error('ERR:', e.message, e.stack); process.exit(1); });
