// JRead — harness audit 共用 library（單一資料源）
// -----------------------------------------------------------------------------
// debug-harness.js 與 page-rounds-harness.js 共用的 audit 邏輯。v0.8.39 之前
// 兩支 harness 各自 copy NOISE_AUDIT_KEYWORDS 與 audit 函式，已實際 drift
// （keyword 名單不同步、isVisible 全 repo 11 份 copy）——本檔是修法後的單一
// 資料源。anti-drift forcing function 見 test/regression/harness-audit-lib.spec.js：
// 兩支 harness 不得再自帶 keyword 名單 / isVisible 實作。
//
// 結構約定（重要）：
//   - `pageFns.*` 是 page-world 函式——由 page.evaluate(fn, arg) 序列化後送進
//     瀏覽器執行。**每支函式必須自包含**（不得引用本 module scope 的任何變數
//     或其他函式），所以 isVisible / norm 等 helper 在每支函式內各自 inline
//     一份。這不是疏忽：page.evaluate 只序列化函式本體，閉包引用會在瀏覽器端
//     ReferenceError。自包含性由 regression spec 用 re-eval 驗證。
//   - 對外 API 是 node-side runner（runResidualText(page, ...) 等），call site
//     不直接碰 pageFns。
//   - 訊號層次：各 audit 驗什麼 / 不驗什麼，見各函式頭註解。共通限制：
//     全部跑在 Chromium，綠燈不等於 WebKit（Safari）綠。
// -----------------------------------------------------------------------------

const path = require('path');

// 殘留偵測名單：reader card 內若出現這些字樣 = cleaner rule 漏網（雜訊殘留）。
// 規則：跨站常見的「推薦 / 相關 / 社群 / CTA / 訂閱 / 留言」等非主文字樣。
// 新增字樣請同步維護 cleaner.js 的 NOISE_*_RE regex。
//
// 兩層精度（page rounds verdict 依此分流，2026-06-11 誤報整治）：
//   - STRICT：CTA 專屬措辭，命中即近乎必為雜訊 → page rounds 計 fail 信號。
//   - CONTEXTUAL：常用詞（「最新」「加入」曾命中 36kr / wikipedia 正文，
//     歷史 5 站假陽性），只在可疑 context（短文字、keyword 占比高）下警告，
//     且只計 review 信號（要 Claude 看截圖確認）。「透過」誤報率過高已除名
//     （CTA 場景由「LINE 官方」「官方帳號」等 strict 詞覆蓋）。
//   - 兩層皆含英文詞——舊名單幾乎全中文，英文站 residual audit 形同空轉
//     （chinatalk Subscribe 區塊全靠肉眼，2026-05 報告實證）。拉丁字詞用
//     word-boundary 比對（'share' 不命中 'shareholders'）。
// 名單（合併後）不得有重複項（regression spec 驗）。
const NOISE_KEYWORDS_STRICT = [
  // 中文 CTA 專屬措辭
  '延伸閱讀', '相關文章', '相關新聞', '相關報導', '推薦閱讀', '推薦文章', '推薦新聞',
  '查看原始', '看更多', '看原文', '原始文章',
  // v1.7.57（2026-08-08 page rounds）：原本是裸詞 `其他人`，本意是「其他人也看了」，
  // 但翻譯後的正文裡「其他人」是極普通的詞——quantamagazine「但其他人也同意這一點」、
  // restofworld「和數千名其他人士齊聚」兩站翻譯輪都被誤判成 fail。cleaner.js 那邊
  // 用的是收斂過的 `其他人.{0,3}看`，audit 這條是 drift 出來的裸詞，收斂回 CTA 措辭。
  '其他人也看', '其他人還看', '其他人也在看',
  'LINE 官方', 'LINE官方', '官方帳號', '粉絲專頁',
  'AI 摘要', 'AI摘要', '網友貼文', '建立貼文', '繼續看下去',
  'Google新聞', 'Google 新聞',
  '訂閱電子報', '免費訂閱', '加入會員', '加入好友',
  '聽新聞', '聽書', '想成為', '玩問答', '拿課程', '抽獎', '免費領', '業配',
  // 英文 CTA 專屬措辭
  'subscribe', 'sign up', 'newsletter', 'sponsored', 'advertisement',
  'related articles', 'related stories', 'recommended for you',
  'you may like', 'you might like', 'most read', 'most popular',
  'read more', 'more from', 'read next', 'up next',
  'follow us', 'share this', "don't miss",
  // v0.8.102（Page Rounds 2026-06-18 訊號層補洞）：訂閱/註冊招攬卡高精度措辭。
  // chinatalk「Hundreds of paid subscribers」/ qiita「Register as a new user」
  // 原 residual audit 漏抓（只因 content-img-dropped 連帶進 review）。現 cleaner
  // 已清，這兩條當未來變體的安全網（bare 'subscribe' 已在名單、但這兩句更不會
  // 誤命中正文）。
  'paid subscribers', 'register as a new user',
  // v1.0.10（autocar heycar 文末廣告訊號層補洞）：贊助 / 商業合作推薦 widget 的
  // 品牌掛名措辭。autocar「USED CARS FOR SALE / in partnership with Autotrader」
  // 車輛推薦 carousel 是 client 端晚注入——**本 audit 當初沒抓到不是因為缺這些詞，
  // 而是 headless 時序下該 block 在 toggle 前已注入並被 cleaner 條件 C hide、
  // residual audit 只掃 visible 元素故看不到**（見下方 auditResidualText 的時序層
  // 次說明）。這些詞當「萬一 visible sponsored widget 逃過 cleaner」的安全網，
  // 不誤命中正文（短 direct text 才掃）。
  'in partnership with', 'presented by', 'brought to you by'
];
const NOISE_KEYWORDS_CONTEXTUAL = [
  // 中文常用詞（短文字 / 高占比才警告）
  '更多', '相關', '推薦', '最新', '延伸', '加入', '訂閱', '好友', '貼文', '分享',
  '轉發', '留言', '熱門', '回覆', '廣告', '贊助', '登入', '註冊', '追蹤', '關注',
  // 英文常用詞（<= 5 個字的短句才警告）
  // trending 自 strict 降級（2026-06-11 dev.to 實證：文章主題就是 trends 時
  // 內文 "What's trending now:" 命中 x4 假陽性——主題詞不可當 strict）
  'share', 'follow', 'comments', 'related', 'log in', 'sign in', 'popular', 'recommended',
  'trending',
  // v1.7.60（wikihow page rounds 訊號層補洞）：下載 / 列印 CTA。wikihow
  // 「Download Article」在 reader card 內殘留兩處（標題下 + 方法小標下），
  // **residual audit 完全沒報**——名單裡從來沒有 download 家族，是 Jimmy 看
  // 截圖才發現的（CLAUDE.md 工作流原則 3：該補的不是只修 bug，是補 missing
  // 的那一層 check）。
  // 為什麼放 contextual 不放 strict（與 trending 降級同一個理由）：download /
  // print 對 how-to 站是**主題詞**——wikihow 自己就有「How to Download PDFs on
  // Android」這種標題，strict 無 gate 會把合法 h1/h2 判成 fail。contextual 的
  // 短標籤 gate（拉丁詞 <= 5 個字、CJK <= 12 字或占比 >= 50%）正好做這個區辨：
  // 「Download Article」(2 字) 命中 → review 信號要 Claude 看截圖；
  // 「How to Download PDFs on Android」(6 字) 不命中。
  // 裸 'download' 已覆蓋 download article / pdf / image / the guide 全變體，
  // 不需逐一列舉。'print' 刻意不裸用——python-docs / rust-book 的 `print`
  // 是函式名，短 code span 會每頁誤報；改用多字的 'print this'。
  'download', 'print this', 'save as pdf', '下載', '列印',
  // v1.7.61（cnbc page rounds 訊號層補洞）：ticker / 跳轉目錄 widget 的標題列。
  // CNBC 主文開頭殘留孤零零一行「In this article」（底下股票代號 widget 已被
  // 清掉）——**residual audit 完全沒報**，名單裡沒有這個詞，又是 Jimmy 看截圖
  // 才發現的（同 v1.7.60 wikihow 那輪的教訓）。
  // 放 contextual 不放 strict：「In this article, we explain…」是極常見的正文
  // 開場句。contextual 的拉丁短句 gate（<= 5 個字）正好區辨——孤兒 label
  // 「In this article」（3 字）命中；正文開場句（>= 6 字）不命中。
  'in this article'
];
// v2.5.3：簡體 / 「報道」寫法摺疊。名單全是台灣寫法，簡體站與 Shinkansen 把簡體譯成
// 的「相關報道」都比不到——cn.nytimes.com 文中側欄「相关报道」殘留、residual audit 卻印
// 「無殘留」（Jimmy 看截圖才發現；工作流原則 3：補 missing 的那一層 check）。比對前把
// 受測文字摺成台灣寫法，名單不必逐詞加變體。與 jread/content/cleaner.js 的
// ZH_SIMP_TRAD_PAIRS 是同一份事實的雙實作（forcing：noise-heading-zh-fold.spec.js）。
// 驗：簡體字形與「報道 / 回复」兩個詞；不驗：用語層差異（视频、关注以外的詞彙差）。
const ZH_SIMP_TRAD_PAIRS = '阅閱读讀场場关關闻聞报報导導议議题題贴貼内內来來荐薦选選严嚴编編辑輯长長会會欢歡兴興许許气氣点點网網总總结結标標签籤级級体體设設继繼续續请請号號讨討论論区區应應评評热熱门門与與动動态態踪蹤订訂电電账帳帐帳丝絲专專页頁现現马馬话話领領击擊获獲抢搶购購买買预預约約参參将將为為优優额額赏賞赞讚连連员員脸臉书書团團们們图圖储儲鸟鳥价價转轉项項检檢举舉记記广廣业業销銷么麼这這个個则則奖獎证證处處载載资資时時叠疊两兩万萬译譯讯訊单單';
const NOISE_KEYWORD_TIERS = { strict: NOISE_KEYWORDS_STRICT, contextual: NOISE_KEYWORDS_CONTEXTUAL, fold: ZH_SIMP_TRAD_PAIRS };
// 合併名單（向後相容：舊 call site / 文件以這個名字引用全名單）
const NOISE_AUDIT_KEYWORDS = [...NOISE_KEYWORDS_STRICT, ...NOISE_KEYWORDS_CONTEXTUAL];

const sleep = ms => new Promise(r => setTimeout(r, ms));

// =============================================================================
// page-world 函式（每支自包含，不得引用 module scope——見檔頭註解）
// =============================================================================
const pageFns = {};

// ---- Residual audit（短 direct text 掃描）----
// 驗：reader card 內 visible element 的 direct textNode（<= 60 chars）是否命中
// keyword 名單；不驗：> 60 chars 的長文案雜訊（整段推薦文字會逃過，已知
// tradeoff——keyword 比對對長文誤報率太高）、圖片內文字、iframe 內部。
//
// 訊號層次限制（CLAUDE.md 工作流原則 3，2026-06-26 autocar heycar 廣告實證）：
// 本 audit 是 **visible-only**（isVisible 對祖先 data-jread-hidden=1 回 false），
// 且只驗「toggle + delayed 兩個時間點的 DOM 快照」。因此**驗不到**這兩類：
//   (a) cleaner 已 hide 的雜訊（正確：那就是已清乾淨）——但若該雜訊只在 headless
//       時序下被 hide、real Chrome 時序下沒被 hide，audit 的「乾淨」是 headless
//       DOM 的真值、不代表 real Chrome 乾淨；
//   (b) clean() 跑完之後才 lazy 注入的雜訊，且 headless 的內容載入節奏與 real
//       Chrome 不同——headless 可能在 toggle 前就注入完並被 cleaner 靜態規則 hide，
//       於是 audit 看到的是「已 hide」狀態，永遠抓不到 real Chrome 的 inject-after-
//       clean race（autocar heycar carousel：server 端只空殼、heading/多車 client
//       端注入；headless 注入在 toggle 前、被 sidebar-column 條件 C hide → audit 綠，
//       但 real Chrome 注入在 clean 後 → 殘留可見）。
// 這類「lazy 注入 race」的 forcing function 不在本視覺 harness，而在 jsdom 動態
// observer 重現 spec（如 sponsored-partnership-widget.spec.js 的動態案、
// dynamic-next-article-aside.spec.js）——deterministic 重現 + 斷言 checkDynamicNoise
// 兜底。本 harness 維持「視覺/整合層快照」定位、不嘗試重現非確定性時序。
// 入參 tiers = { strict, contextual }（NOISE_KEYWORD_TIERS）；傳純 array 視為
// 全 strict（向後相容）。命中分兩級 severity：
//   - strict：CTA 專屬措辭直接命中
//   - contextual：常用詞，僅在「短文字（<= 12 字）或 keyword 占比 >= 50%」
//     才算命中（拉丁詞改用「<= 5 個字的短句」判定）
// 命中元素若位於長文段落內（p/li/blockquote 等 ancestor 文字 >= 80 chars），
// 一律降為 contextual——內文裡合法提到「subscribe / 廣告」不該是 fail 信號。
pageFns.auditResidualText = function (tiers, sentenceLinkPred) {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article' };
  // 句中放行連結（v2.5.10）：判定函式由 node 端從 cleaner.js 原始碼取出後傳入
  //（見 buildCleanerSentenceLinkSource），這裡不自帶任何條件。沒傳＝不豁免
  const sentenceLinkChecked = typeof sentenceLinkPred === 'function';
  let sentenceLinkExempt = 0;
  const strict = Array.isArray(tiers) ? tiers : (tiers.strict || []);
  const contextual = Array.isArray(tiers) ? [] : (tiers.contextual || []);
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  // v2.5.3：簡體 / 「報道」寫法先摺成台灣寫法再比（見 ZH_SIMP_TRAD_PAIRS）
  const foldPairs = Array.isArray(tiers) ? '' : (tiers.fold || '');
  const foldMap = {};
  { const cs = Array.from(foldPairs); for (let i = 0; i + 1 < cs.length; i += 2) foldMap[cs[i]] = cs[i + 1]; }
  function foldZh(s) {
    let o = ''; for (const ch of s) o += foldMap[ch] || ch;
    // 逐詞規則與 cleaner 的 ZH_FOLD_WORD_RULES 同一份（forcing：noise-text-zh-fold.spec.js）
    return foldPairs ? o.replace(/報道/g, '報導').replace(/回复/g, '回覆').replace(/轉发/g, '轉發').replace(/发布/g, '發佈').replace(/发表/g, '發表').replace(/讚助/g, '贊助').replace(/發表于/g, '發表於').replace(/發佈于/g, '發佈於').replace(/周前/g, '週前').replace(/分钟/g, '分鐘') : o;
  }
  function norm(s) { return foldZh((s || '').replace(/\s+/g, ' ').trim()); }
  function matchKw(text, lowText, kw) {
    if (/[a-z]/i.test(kw)) {
      // 拉丁詞：word-boundary 比對（允許複數 s），'share' 不命中 'shareholders'
      const esc = kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(^|[^a-z])' + esc + 's?([^a-z]|$)').test(lowText);
    }
    return text.includes(kw);
  }
  function classify(el, text) {
    const lowText = text.toLowerCase();
    const hits = [];
    let severity = null;
    for (const kw of strict) {
      if (matchKw(text, lowText, kw)) { hits.push(kw); severity = 'strict'; }
    }
    for (const kw of contextual) {
      if (!matchKw(text, lowText, kw)) continue;
      const ok = /[a-z]/i.test(kw)
        ? lowText.split(/\s+/).length <= 5
        : (text.length <= 12 || kw.length / text.length >= 0.5);
      if (ok) { hits.push(kw); if (!severity) severity = 'contextual'; }
    }
    if (severity === 'strict') {
      // 長文段落內的命中降級（內文合法提及，不可計 fail）
      const block = el.parentElement && el.parentElement.closest('p, li, blockquote, figcaption, dd, dt');
      if (block && norm(block.textContent).length >= 80) severity = 'contextual';
    }
    return { hits, severity };
  }
  const items = [];
  // 掃 articleEl 內所有 element，列出「自身直接 textNode 有內容 <= 60 chars」
  // 的 element——這些是 heading / button / span / tag / meta 類短文字，
  // 最容易是非主文雜訊。p 含長段落會被 > 60 門檻過濾掉，不會污染 outline。
  for (const el of art.querySelectorAll('*')) {
    if (!isVisible(el)) continue;
    // SVG <title> / <desc> 是 accessibility 補充文字（tooltip），肉眼不可見，
    // audit 不列。HTML <style> / <script> 同理。
    const tagUpper = el.tagName.toUpperCase();
    if (tagUpper === 'TITLE' || tagUpper === 'DESC' || tagUpper === 'STYLE' ||
        tagUpper === 'SCRIPT' || tagUpper === 'NOSCRIPT') continue;
    // 只看 direct text（不抓子孫的），避免「包了主文的 wrapper」產生假 outline
    const direct = Array.from(el.childNodes)
      .filter(n => n.nodeType === 3)
      .map(n => n.textContent).join('');
    const text = norm(direct);
    if (!text || text.length > 60 || text.length < 2) continue;
    let { hits, severity } = classify(el, text);
    let sentenceLink = false;
    if (severity && sentenceLinkChecked) {
      const a = el.closest('a');
      if (a && sentenceLinkPred(a, norm(a.textContent))) { sentenceLink = true; severity = null; sentenceLinkExempt++; }
    }
    items.push({
      tag: el.tagName,
      text: text.slice(0, 60),
      hitKeywords: hits,
      severity,
      sentenceLink,
      elCls: (el.className || '').toString().slice(0, 80),
      parents: hits.length > 0 ? (() => {
        const out = [];
        let p = el.parentElement;
        for (let i = 0; i < 3 && p; i++) {
          const c = ((p.className || '').toString().split(/\s+/).slice(0, 2).join('.')) || '(anon)';
          out.push(`${p.tagName}.${c}`);
          p = p.parentElement;
        }
        return out.join(' > ');
      })() : null
    });
    if (items.length >= 200) break;
  }
  const warnings = items.filter(it => it.severity);
  return {
    total: items.length,
    warnings,
    strictCount: warnings.filter(w => w.severity === 'strict').length,
    sentenceLinkChecked,
    sentenceLinkExempt,
    items: items.slice(0, 60)
  };
};

// ---- Residual audit（a/button 全量掃描）----
// 驗：reader card 內所有 visible a / button / [role=button]（含空 direct text
// 的 icon button）——用 textContent（整棵子樹）判定，LINE 分享這類
// `<a><svg/><span>分享</span></a>` 才不會漏；class / href 另以 share/social
// 慣用詞與社群網域比對。
// 入參 tiers 同 auditResidualText。長文段落內的 inline 連結（新聞內文常嵌
// 推文 / 社群連結）不做 class / href / contextual 判定——只有 strict keyword
// 才警告（2026-06-11：避免把合法內文連結記成殘留按鈕）。
pageFns.auditResidualLinks = function (tiers, sentenceLinkPred) {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article' };
  // 句中放行連結（v2.5.10）：同 auditResidualText，判定函式由 node 端傳入
  const sentenceLinkChecked = typeof sentenceLinkPred === 'function';
  let sentenceLinkExempt = 0;
  const strict = Array.isArray(tiers) ? tiers : (tiers.strict || []);
  const contextual = Array.isArray(tiers) ? [] : (tiers.contextual || []);
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  // v2.5.3：簡體 / 「報道」寫法先摺成台灣寫法再比（見 ZH_SIMP_TRAD_PAIRS）
  const foldPairs = Array.isArray(tiers) ? '' : (tiers.fold || '');
  const foldMap = {};
  { const cs = Array.from(foldPairs); for (let i = 0; i + 1 < cs.length; i += 2) foldMap[cs[i]] = cs[i + 1]; }
  function foldZh(s) {
    let o = ''; for (const ch of s) o += foldMap[ch] || ch;
    // 逐詞規則與 cleaner 的 ZH_FOLD_WORD_RULES 同一份（forcing：noise-text-zh-fold.spec.js）
    return foldPairs ? o.replace(/報道/g, '報導').replace(/回复/g, '回覆').replace(/轉发/g, '轉發').replace(/发布/g, '發佈').replace(/发表/g, '發表').replace(/讚助/g, '贊助').replace(/發表于/g, '發表於').replace(/發佈于/g, '發佈於').replace(/周前/g, '週前').replace(/分钟/g, '分鐘') : o;
  }
  function norm(s) { return foldZh((s || '').replace(/\s+/g, ' ').trim()); }
  function matchKw(text, lowText, kw) {
    if (/[a-z]/i.test(kw)) {
      const esc = kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(^|[^a-z])' + esc + 's?([^a-z]|$)').test(lowText);
    }
    return text.includes(kw);
  }
  const items = [];
  for (const btn of art.querySelectorAll('a, button, [role="button"]')) {
    if (!isVisible(btn)) continue;
    const text = norm(btn.textContent).slice(0, 60);
    const lowText = text.toLowerCase();
    const cls = (btn.className || '').toString().slice(0, 60);
    const href = btn.getAttribute ? (btn.getAttribute('href') || '') : '';
    const block = btn.parentElement && btn.parentElement.closest('p, li, blockquote, figcaption, dd, dt');
    const inProse = !!(block && norm(block.textContent).length >= 80);
    const strictHits = strict.filter(kw => matchKw(text, lowText, kw));
    const ctxHits = inProse ? [] : contextual.filter(kw => {
      if (!matchKw(text, lowText, kw)) return false;
      return /[a-z]/i.test(kw)
        ? lowText.split(/\s+/).length <= 5
        : (text.length <= 12 || kw.length / text.length >= 0.5);
    });
    // byline 豁免（2026-06-11 調校）：作者社群連結（cnbc byline 的 @twitter
    // 連結 x3 實證誤報）是合法 metadata。結構判定：連結所在的近層 wrapper
    // 含 <time>（發布日期）或語意 author 標記 = byline 區。
    // 第五輪補：cnbc `A.Author-authorTwitter` 的 wrapper 無 <time> 仍誤報——
    // 「純 @handle 文字 + author/byline 命名容器內」也視為 byline metadata。
    const isHandle = /^@[a-z0-9_.]+$/i.test(text);
    const inByline = !!btn.closest('address, [rel="author"]') || (() => {
      const w = btn.closest('p, div, span, section, header, li');
      return !!(w && w.querySelector && w.querySelector('time'));
    })() || (isHandle && !!btn.closest('[class*="author" i], [class*="byline" i]'));
    const clsOrHrefHit = !inProse && !inByline &&
      (/share|social|subscribe|follow/i.test(cls) || /line\.me|twitter|facebook|x\.com/.test(href));
    let suspicious = strictHits.length > 0 || ctxHits.length > 0 || clsOrHrefHit;
    let sentenceLink = false;
    // 只豁免關鍵字命中（class / href 命中是另一種訊號，不歸這條管）
    if (suspicious && !clsOrHrefHit && sentenceLinkChecked && btn.tagName === 'A' &&
        sentenceLinkPred(btn, norm(btn.textContent))) {
      sentenceLink = true; suspicious = false; sentenceLinkExempt++;
    }
    items.push({
      tag: btn.tagName,
      text: text || '(no text)',
      cls, href: href.slice(0, 40),
      hitKeywords: [...strictHits, ...ctxHits],
      sentenceLink,
      suspicious
    });
    if (items.length >= 200) break;
  }
  return {
    total: items.length,
    warnings: items.filter(i => i.suspicious),
    sentenceLinkChecked,
    sentenceLinkExempt,
    items: items.slice(0, 60)
  };
};

// ---- Outside-article audit（翻譯後 body 層殘留）----
// 驗：article 外是否有 visible 短文字（翻譯 extension 在 body 層注入 / 重建
// 元素導致站名等殘留浮現）。v0.7.199 後 body 的非 ancestor 直接子元素應被
// CSS 隱藏，翻譯不該讓任何非主文內容重新可見。
pageFns.auditOutsideArticle = function () {
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  const items = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (!isVisible(el)) continue;
    const tagUpper = el.tagName.toUpperCase();
    if (tagUpper === 'TITLE' || tagUpper === 'DESC' || tagUpper === 'STYLE' ||
        tagUpper === 'SCRIPT' || tagUpper === 'NOSCRIPT') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 5 || rect.height < 5) continue;
    const direct = Array.from(el.childNodes)
      .filter(n => n.nodeType === 3)
      .map(n => n.textContent).join('');
    const text = norm(direct);
    if (!text || text.length > 60 || text.length < 2) continue;
    if (!el.closest('[data-jread-active="1"]')) {
      items.push({
        tag: el.tagName,
        text: text.slice(0, 60),
        rect: `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}`
      });
    }
  }
  const translatedCount = document.querySelectorAll('[data-shinkansen-translated]').length;
  return { outsideArticle: items, translatedCount };
};

// ---- Gap audit（>= 80px 垂直留白）----
// 驗：content anchor（p/h*/figure/img/ul/ol/dl/blockquote/pre/table）按 y 排序
// 後相鄰兩 block 間 gap；>= 80px 警告（未清的 empty wrapper / 廣告 placeholder
// / 塌陷 figure 的型態，techbang 262px 實案）。非 forcing function——h2 前
// 60-80px 是合法 margin。div 故意不收：太通用、會納入 wrapper double-count。
// table / dl 必須收：wikipedia ambox 提示框是 TABLE，selector 漏掉時 H1→IMG
// 被量成 209px 假 gap（其實中間有內容，2026-06-11 實案）。
// 量測 scale 注意：rect 值隨 caller 當下的 body zoom 縮放——debug-harness 在
// zoom 1.0 跑（80px = 真實 80px）；page-rounds 在 zoom 0.5 跑（80/200 門檻
// ≈ 真實 160/400px，歷史校準如此，調門檻前先確認是哪支 harness 的尺度）。
pageFns.auditGap = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', gaps: [], blockCount: 0 };
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  // 被放大的佔位圖（2026-11-16，bbc culture 實案）：「有一張 img 佔著這段空間」≠
  // 「這段空間有圖」。v2.5.4 在 bbc.com/culture 把站方 160×90 的灰色佔位圖拉回版面流、
  // 放大成 608×342 的灰塊，與下方還沒載入的真圖疊成一大片空白；舊 audit 把這張 img
  // 當內容 block，initial / delayed 兩輪都印 `gaps: []`。
  // 判定（純結構，不看 src 字樣）：已載入、渲染高 >= 80px、渲染寬 >= 自然寬 3 倍、
  // 不是 SVG（向量圖放大仍是內容）。rect 會隨 body zoom 縮放，倍率先除回 zoom
  //（page-rounds 在 zoom 0.5 跑）。
  // 這條驗：被放大成版面寬的低解析佔位圖（LQIP / grey placeholder / 1×1 spacer）
  //   不算內容、它佔的空間要報成 gap。
  // 這條不驗：(1) 「可見但還沒載入的 img」——它仍算內容 block。lazy 圖的預留空間在
  //   跳遠捲動後一定是空的（v2.5.5 的 bbc 同樣有），那是載入時序、不是版面缺陷；把它
  //   當空白會讓所有 native lazy 站在 delayed 輪誤報。未載入的數量另列在回傳的
  //   `unloadedImgs` 供參考、不進 gaps。(2) 佔位圖本身解析度夠（>= 渲染寬 1/3）的
  //   情況。(3) 圖的像素內容（跨來源讀不到）——純色的大圖、破圖圖示都不在這層。
  //   (4) page-rounds 流程——它在 audit 前已捲過整頁拍照、佔位圖多半已被站方換掉；
  //   同一頁（v2.5.4 擴充＋bbc culture）debug-harness 三輪都亮、page-rounds 印無 gap。
  // 已知會一起亮的：真的縮圖被 styler 放大 3 倍以上（thewoksoflife 食譜卡 200×200 →
  //   608×608，2026-11-16 抽 26 頁唯一新增）——不是空白、但確實是糊掉的大圖，看截圖判斷。
  const bodyZoom = parseFloat(window.getComputedStyle(document.body).zoom) || 1;
  function isStretchedPlaceholderImg(img) {
    if (!img || img.tagName !== 'IMG') return false;
    if (!img.complete || !(img.naturalWidth > 0)) return false;
    const src = img.currentSrc || img.src || '';
    if (/\.svg(?:[?#]|$)/i.test(src) || /^data:image\/svg/i.test(src)) return false;
    const r = img.getBoundingClientRect();
    if (r.height < 80) return false;
    return (r.width / bodyZoom) >= img.naturalWidth * 3;
  }
  const stretched = [];
  let unloadedImgs = 0;
  for (const img of art.querySelectorAll('img')) {
    if (!isVisible(img)) continue;
    const r = img.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) continue;
    if (!img.complete || !(img.naturalWidth > 0)) { unloadedImgs++; continue; }
    if (isStretchedPlaceholderImg(img)) {
      stretched.push({ top: r.top, bottom: r.bottom,
        note: `${img.naturalWidth}×${img.naturalHeight} → ${Math.round(r.width / bodyZoom)}×${Math.round(r.height / bodyZoom)}` });
    }
  }
  const hasStretchedInside = (el) => {
    for (const img of el.querySelectorAll('img')) {
      if (isStretchedPlaceholderImg(img) && isVisible(img)) return true;
    }
    return false;
  };
  const blocks = [];
  const pushBlock = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    blocks.push({ el, top: r.top, bottom: r.bottom, tag: el.tagName,
      text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) });
  };
  for (const el of art.querySelectorAll('p, h1, h2, h3, h4, h5, h6, figure, img, ul, ol, dl, blockquote, pre, table')) {
    if (!isVisible(el)) continue;
    if (el.tagName === 'IMG') {
      if (isStretchedPlaceholderImg(el)) continue;
    } else if (stretched.length && hasStretchedInside(el)) {
      // 容器裡有被放大的佔位圖：容器整塊不當 block（否則它的 rect 會把佔位圖那段
      // 一起蓋掉）。FIGURE 改由圖說代表；其餘 tag 的文字子塊本來就各自在清單內。
      if (el.tagName === 'FIGURE') {
        for (const fc of el.querySelectorAll('figcaption')) { if (isVisible(fc)) pushBlock(fc); }
      }
      continue;
    }
    pushBlock(el);
  }
  blocks.sort((a, b) => a.top - b.top);
  // gap 用 running max bottom 算，不是相鄰兩塊相減——較早出現的大容器
  // （wikipedia infobox table 包著 IMG）會往下延伸蓋住區間，相鄰相減會把
  // 「有內容、只是內容屬於前面容器」量成假 gap（2026-06-11 實案）
  //
  // 區間覆蓋檢查（2026-06-11 調校）：block 清單只認標準內容 tag，非標準
  // embed 容器（engadget DIV 卡片、ms.now JW Player 的 div/video absolute
  // 結構）的空間會被量成假 gap。gap 候選確立前掃「visible 且實際覆蓋區間
  // >= 50% 的任意元素」——有就代表空間被內容填著、不是真空白。
  // ink 檢查（2026-08-08 BBC 實案）：「有元素佔著這段空間」≠「這段空間有內容」。
  // BBC /news/articles/clyepyy82kxo 文中 `<div data-component="advertisement-block">`
  // 子層全被 cleaner 藏掉、外層自帶 `min-height: 293px` 仍撐著 → 高度 / 寬度 /
  // 重疊三條件全中、389px 純白被判成「有內容」，gap audit 兩輪都印 `gaps: []`。
  // 覆蓋判定改成要求該元素**自己看得到東西**：可見文字、有尺寸的媒體、或背景圖。
  // 空殼佔位不算填著空間。第二條（帶 direct text 的 leaf 聯集）本來就要求真文字、不受影響。
  function hasInk(el) {
    const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) return true;
    const tagUp = el.tagName.toUpperCase();
    // 元素自身就是媒體（video / iframe / canvas / svg）——本體即 ink
    if (tagUp === 'VIDEO' || tagUp === 'IFRAME' || tagUp === 'CANVAS' || tagUp === 'SVG') return true;
    for (const m of el.querySelectorAll('img, video, iframe, canvas, svg, picture, object, embed')) {
      const mr = m.getBoundingClientRect();
      if (isStretchedPlaceholderImg(m)) continue; // 被放大的佔位圖不是 ink
      if (mr.width >= 8 && mr.height >= 8 && isVisible(m)) return true;
    }
    // 背景圖（bg-hero / 裝飾分隔）也算 ink：自身 + 子孫（掃描上限 300 個節點，
    // 避免大容器逐節點 getComputedStyle 拖慢 audit）
    let n = 0;
    for (const d of [el, ...el.querySelectorAll('*')]) {
      if (++n > 300) break;
      let dcs = null;
      try { dcs = window.getComputedStyle(d); } catch (_) { continue; }
      if (dcs && dcs.backgroundImage && dcs.backgroundImage !== 'none') return true;
    }
    return false;
  }
  // 行內文字載體清單：整份 audit 只建一次（每個元素要問 computed style）
  const INLINE_TEXT_LISTED = { DIV: 1, SPAN: 1, P: 1, A: 1, LI: 1, TD: 1 };
  let inlineTextCache = null;
  function inlineTextCarriers() {
    if (inlineTextCache) return inlineTextCache;
    inlineTextCache = [];
    for (const el of art.querySelectorAll('*')) {
      if (INLINE_TEXT_LISTED[el.tagName]) continue;
      let direct = '';
      for (const n of el.childNodes) { if (n.nodeType === 3) direct += n.textContent; }
      if (!direct.replace(/\s+/g, ' ').trim()) continue;
      let disp = '';
      try { disp = window.getComputedStyle(el).display || ''; } catch (_) { continue; }
      if (disp.indexOf('inline') !== 0) continue;
      if (!isVisible(el)) continue;
      let rects = [];
      try { rects = Array.from(el.getClientRects()); } catch (_) {}
      if (!rects.length) rects = [el.getBoundingClientRect()]; // jsdom 沒有逐行框
      rects = rects.filter(r => r.width >= 20);
      if (rects.length) inlineTextCache.push({ el, rects });
    }
    return inlineTextCache;
  }
  function intervalCovered(top, bottom) {
    const span = bottom - top;
    if (span <= 0) return true;
    for (const el of art.querySelectorAll('div, video, iframe, section, aside, span, a, canvas, svg')) {
      const r = el.getBoundingClientRect();
      if (r.height < span * 0.5 || r.width < 50) continue;
      const overlap = Math.min(r.bottom, bottom) - Math.max(r.top, top);
      if (overlap < span * 0.5) continue;
      // wrapper 防誤判：元素高度遠大於區間（> 3x）代表它是跨區大容器、
      // 不是「填著這段空間的內容」
      if (r.height > span * 3) continue;
      if (!isVisible(el)) continue;
      if (!hasInk(el)) continue;
      return true;
    }
    // 裸 div 逐行文字聯集覆蓋（2026-06-11 第五輪調校）：巴哈論壇把每行文字
    // 放獨立裸 <div>（26px 小行），單一元素 >= 50% 覆蓋檢查對它們隱形 →
    // 圖與圖之間整段文字被量成假 gap。改對「帶 direct text 的 leaf rect」
    // 做聯集覆蓋，>= 30% 即視為有內容。
    const ranges = [];
    for (const el of art.querySelectorAll('div, span, p, a, li, td')) {
      const direct = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent).join('');
      if (!direct.replace(/\s+/g, ' ').trim()) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 8 || r.width < 50) continue;
      const t = Math.max(r.top, top), b = Math.min(r.bottom, bottom);
      if (b <= t) continue;
      if (!isVisible(el)) continue;
      ranges.push([t, b]);
    }
    // 行內元素直接帶文字（2026-12-04，paulgraham.com/greatwork.html 實案）：老式頁面整篇
    // 文字放在一個 <font> 裡、用 <br> 分段，頁面沒有任何 <p>。上面那份清單只認
    // div／span／p／a／li／td，<font>（以及 <b>／<i>／<center> 這類舊標籤）裡的文字看不到
    // → 整篇 15.7K px 的內文被報成一段空白。這裡補「不在上面清單裡、computed display 是
    // inline 開頭、直接帶文字」的元素，用 getClientRects（逐行的框）當覆蓋範圍——整個元素的
    // 外框會把 <br><br> 之間真的空白也算成有字。
    // 這條驗：行內元素裡直接放的文字佔著的區間不報成空白。
    // 這條不驗：(1) 區塊層級的非標準容器直接帶文字（<center>、自訂元素設成 block）——用
    //   元素外框會蓋掉裡面真的空白，寧可繼續報。(2) 文字本身看不看得到（透明、同色）。
    for (const { el, rects } of inlineTextCarriers()) {
      for (const r of rects) {
        if (r.height < 8) continue;
        const t = Math.max(r.top, top), b = Math.min(r.bottom, bottom);
        if (b <= t) continue;
        ranges.push([t, b]);
      }
    }
    ranges.sort((a, b) => a[0] - b[0]);
    let covered = 0, curT = null, curB = null;
    for (const [t, b] of ranges) {
      if (curB === null) { curT = t; curB = b; }
      else if (t > curB) { covered += curB - curT; curT = t; curB = b; }
      else if (b > curB) { curB = b; }
    }
    if (curB !== null) covered += curB - curT;
    if (covered >= span * 0.3) return true;
    return false;
  }
  const gaps = [];
  // 「覆蓋檢查說有內容」的大區間（2026-11-20，space.com 實案）：留給 Node 端的
  // verifyCoveredGapsByPixels 拍那一段的畫面確認——元素參照放 window 上、回傳值只帶描述
  const coveredEls = [];
  const coveredCandidates = [];
  let maxBottom = blocks.length ? blocks[0].bottom : 0;
  let maxIdx = 0;
  for (let i = 1; i < blocks.length; i++) {
    const gap = blocks[i].top - maxBottom;
    // 區間內有被放大的佔位圖（重疊 >= 80px）就直接報，不問覆蓋檢查——包著「佔位圖＋
    // 真圖＋圖說」的外層 wrapper 有文字 ink，會讓覆蓋檢查誤判成有內容
    const ph = gap >= 80
      ? stretched.find(s => Math.min(s.bottom, blocks[i].top) - Math.max(s.top, maxBottom) >= 80)
      : null;
    if (gap >= 80 && (ph || !intervalCovered(maxBottom, blocks[i].top))) {
      const g = {
        gap: Math.round(gap),
        prev: `${blocks[maxIdx].tag} "${blocks[maxIdx].text}"`,
        next: `${blocks[i].tag} "${blocks[i].text}"`,
        y: Math.round(maxBottom)
      };
      // kind 寫進 next 字串：兩支 harness 都只印 prev → next，不改 harness 也看得到原因
      if (ph) { g.kind = 'stretched-placeholder-img'; g.next += `〔放大 3 倍以上的小圖（佔位圖或低解析縮圖）${ph.note}〕`; }
      gaps.push(g);
    } else if (gap >= 80) {
      coveredEls.push({ prev: blocks[maxIdx].el, next: blocks[i].el });
      coveredCandidates.push({ gap: Math.round(gap), y: Math.round(maxBottom),
        prev: `${blocks[maxIdx].tag} "${blocks[maxIdx].text}"`, next: `${blocks[i].tag} "${blocks[i].text}"` });
    }
    if (blocks[i].bottom > maxBottom) { maxBottom = blocks[i].bottom; maxIdx = i; }
  }
  // 檢查涵蓋率（2026-11-17，docs.gitbook.com 四欄表頁實案）：上面的迴圈拿每個 block 的
  // top 去比「目前為止最低的 bottom」。一個 block 若把後面的 block 包在自己的範圍裡
  //（v2.5.13 以前 pre-wrap 切段把整份文件包進一個大 <p>；老式排版整篇放在一張 <table>；
  // 整篇是一條 <ol>），裡面每個 block 算出來的 gap 都是負的——裡面的間距一段都沒檢查，
  // 結果照樣印「無 gap」。v2.5.13 → v2.5.14 對跑時多出一條 103px 就是這樣來的：兩版
  // 實量都是 103px，舊版只是沒走訪到。
  // 這條驗：「包住 >= 3 個其他 block 的 block」的垂直範圍聯集占整篇（第一個 block 頂到
  //   最後一個 block 底）的比例；>= 50% 時回傳 coverageWarning，兩支 harness 照印。
  // 這條不驗：(1) 被包住的那段裡面到底有沒有空白——只說「沒檢查」，要看截圖。
  //   (2) 包住 1–2 個 block 的容器（figure 包 img＋圖說、blockquote 包兩段）——範圍小、
  //   每頁都有，算進去每頁都會亮。(3) 不在 block 清單裡的容器（div / section）造成的遮蔽
  //   ——它們本來就不進 running max。
  // 已知會一起亮的：整頁主體是一張大表或一條長清單的頁（wiki 列表條目、listicle）。
  //   那確實沒檢查到，訊息裡印出容器的 tag 與比例，自己判斷要不要看截圖。
  const COVERAGE_MIN_NESTED = 3;
  const COVERAGE_WARN_RATIO = 0.5;
  const swallowers = [];
  let spanTop = 0, spanBottom = 0;
  if (blocks.length) {
    spanTop = blocks[0].top;
    spanBottom = blocks[0].bottom;
    for (const b of blocks) { if (b.bottom > spanBottom) spanBottom = b.bottom; }
    for (let i = 0; i < blocks.length; i++) {
      const a = blocks[i];
      let nested = 0;
      for (let j = i + 1; j < blocks.length; j++) {
        if (blocks[j].top >= a.bottom) break; // 已按 top 排序
        if (blocks[j].bottom <= a.bottom + 1) nested++;
      }
      if (nested >= COVERAGE_MIN_NESTED) swallowers.push({ top: a.top, bottom: a.bottom, tag: a.tag, text: a.text, nested });
    }
  }
  const span = spanBottom - spanTop;
  let uncheckedPx = 0;
  {
    let curT = null, curB = null;
    for (const s of swallowers) { // 沿用 blocks 的 top 排序
      if (curB === null) { curT = s.top; curB = s.bottom; }
      else if (s.top > curB) { uncheckedPx += curB - curT; curT = s.top; curB = s.bottom; }
      else if (s.bottom > curB) { curB = s.bottom; }
    }
    if (curB !== null) uncheckedPx += curB - curT;
  }
  const uncheckedRatio = span > 0 ? Math.min(1, uncheckedPx / span) : 0;
  const topSwallowers = swallowers.slice().sort((a, b) => (b.bottom - b.top) - (a.bottom - a.top)).slice(0, 3)
    .map(s => ({ tag: s.tag, text: s.text, nested: s.nested,
      pct: span > 0 ? Math.round(Math.min(1, (s.bottom - s.top) / span) * 100) : 0 }));
  let coverageWarning = null;
  // 翻頁模式（文章容器是多欄）：被切到多欄的元素，getBoundingClientRect 是各欄片段的
  // 聯集——高度是整欄高、任何跨頁的段落都「包住」同一批欄裡的其他 block。這時 gap
  // 的數字本來就不可信（既有限制），不要套上面那句「某個容器包住 N 個區塊」誤導人
  let multicol = false;
  try { const acs = window.getComputedStyle(art); multicol = (acs.columnWidth && acs.columnWidth !== 'auto') || (acs.columnCount && acs.columnCount !== 'auto'); } catch (_) {}
  if (multicol) {
    coverageWarning = '翻頁模式（多欄版面）下間距檢查不適用：跨頁元素的 rect 是各欄片段的聯集，gap 結果不可信，要看逐頁截圖';
  } else if (uncheckedRatio >= COVERAGE_WARN_RATIO) {
    const s = topSwallowers[0];
    coverageWarning = `間距檢查有 ${Math.round(uncheckedRatio * 100)}% 的範圍沒檢查到：` +
      `${s.tag} "${s.text}" 包住 ${s.nested} 個內容區塊（占整篇 ${s.pct}%），裡面的間距不在這輪結果內，要看截圖`;
  }
  try { window.__jreadGapCovered = coveredEls; } catch (_) {}
  return { gaps, coveredCandidates, blockCount: blocks.length, unloadedImgs, stretchedPlaceholderImgs: stretched.length,
    uncheckedRatio: Math.round(uncheckedRatio * 100) / 100, swallowers: topSwallowers, coverageWarning, multicol: !!multicol };
};

// ---- Contrast audit（WCAG 對比）----
// 驗：reader card 內 visible 文字 vs effective bg（ancestor 爬升 + alpha 合成）
// 的 WCAG 對比，< 3:1（大字 / UI 元件下限）印 ⚠️。「東西在、看不見」類 bug
// （dark scheme 站的色被白卡吃掉）residual / gap audit 都抓不到。
// 不驗：圖片 / iframe 內部（DOM 摸不到）、::before/::after pseudo 文字、
// opacity / filter 造成的視覺淡化。修 styler / theme 類改動後驗收必看本段。
pageFns.auditContrast = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article' };
  function parseColor(s) {
    if (!s) return null;
    let m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) };
    m = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\)$/i);
    if (m) return { r: Math.round(+m[1] * 255), g: Math.round(+m[2] * 255), b: Math.round(+m[3] * 255), a: m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])) };
    return viaCanvas(s);
  }
  // 2026-12-26 review R11b-05：上面兩種寫法以外的顏色（oklch() / lab() / color(display-p3 …)，computed value
  // 會保留原色彩空間；Tailwind v4 的預設色票就是 oklch）交給瀏覽器轉成 sRGB——畫一個 1×1 像素再讀回來。
  // 原本直接回 null：前景色解析不出來整個元素被略過、背景色解析不出來被當成透明，全部照印綠燈。
  // 還是解析不了（沒有 canvas、瀏覽器不認得）回 null，由呼叫端計進 unparsed
  const canvasCache = new Map();
  let canvasCtx;
  function viaCanvas(s) {
    if (canvasCache.has(s)) return canvasCache.get(s);
    let out = null;
    try {
      if (canvasCtx === undefined) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 1;
        canvasCtx = (cv.getContext && cv.getContext('2d', { willReadFrequently: true })) || null;
      }
      if (canvasCtx) {
        canvasCtx.fillStyle = '#010203';
        canvasCtx.fillStyle = s;
        // 不認得的顏色字串：fillStyle 維持上一個值
        if (canvasCtx.fillStyle !== '#010203' || /^#?010203$/i.test(s)) {
          canvasCtx.clearRect(0, 0, 1, 1);
          canvasCtx.fillRect(0, 0, 1, 1);
          const d = canvasCtx.getImageData(0, 0, 1, 1).data;
          out = { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
        }
      }
    } catch (_) { out = null; }
    canvasCache.set(s, out);
    return out;
  }
  function lum(c) {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  }
  function contrast(a, b) {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function blend(fg, bg) {
    const a = fg.a;
    return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
  }
  // shadow DOM（2026-11-17，MDN <mdn-code-example> 實案）：元件裡的文字在 shadow root 內，
  // querySelectorAll 走不進去——系統深色＋淺色主題時程式碼區塊深底深字（對比 1.58）、
  // Copy 按鈕白字落在淺卡片上，audit 兩輪都印綠燈。掃描清單補上 open shadow root 內的
  // 元素（巢狀的一併走），往上找背景 / 判可見時在 shadow root 頂端接回 host。
  // 這條不驗：closed shadow root（讀不到）、iframe 內的文件、canvas 畫出來的字。
  function up(el) {
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode && el.getRootNode();
    return (root && root.host) ? root.host : null;
  }
  function collect(root, out, inShadow) {
    for (const el of root.querySelectorAll('*')) {
      out.push([el, inShadow]);
      if (el.shadowRoot) collect(el.shadowRoot, out, true);
    }
    return out;
  }
  function effBg(el) {
    const layers = [];
    let opaque = false;
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const c = parseColor(getComputedStyle(cur).backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.999) { opaque = true; break; } }
      if (cur === document.body) break;
      cur = up(cur);
    }
    let base = opaque ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = blend(layers[i], base);
    return base;
  }
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = up(cur);
    }
    return true;
  }
  const warnings = [];
  let scanned = 0;
  let shadowScanned = 0;
  let truncated = false;
  let unparsed = 0;
  const SCAN_CAP = 1500;
  for (const [el, inShadow] of collect(art, [], false)) {
    if (warnings.length >= 20) break;
    // 掃滿上限：後面還有元素沒看——回 truncated，呼叫端不可印成綠燈（no silent caps）
    if (scanned >= SCAN_CAP) { truncated = true; break; }
    const tag = el.tagName.toUpperCase();
    if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'NOSCRIPT' || tag === 'TITLE' || tag === 'DESC') continue;
    let direct = '';
    for (const n of el.childNodes) if (n.nodeType === 3) direct += n.textContent;
    direct = direct.replace(/\s+/g, ' ').trim();
    if (direct.length < 4) continue;
    // 看不見的不佔額度（原本 scanned++ 在可見性判斷之前，被藏掉的元素也吃掉 1500 的額度）
    if (!isVisible(el)) continue;
    scanned++;
    if (inShadow) shadowScanned++;
    const r = el.getBoundingClientRect();
    if (r.width < 5 || r.height < 5) continue;
    const fg = parseColor(getComputedStyle(el).color);
    if (!fg) { unparsed++; continue; }
    if (fg.a < 0.5) continue;
    const bg = effBg(el);
    const ratio = contrast(fg, bg);
    if (ratio < 3) {
      warnings.push({
        tag: inShadow ? `${el.tagName}（shadow DOM 內）` : el.tagName,
        cls: (el.className || '').toString().slice(0, 40),
        text: direct.slice(0, 40),
        color: getComputedStyle(el).color,
        bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`,
        ratio: Math.round(ratio * 100) / 100
      });
    }
  }
  return { scanned, shadowScanned, warnings, truncated, unparsed };
};

// ---- Content width audit（內文段落寬 == 版心寬，px 級）----
// 驗「視覺幾何」層：頂層內文 p（非語意縮排容器內）的 content-box 寬若比 card
// 版心窄 > 2px → ⚠️（roomie.tw 中間 wrapper 帶水平 padding 壓窄內文實案；
// styler enforceContentWidth 的 forcing function）。翻頁模式 multicol 下
// clientWidth 含全部欄、量不準——caller 在 --paged 時跳過。
// 與 auditBodyWidthRatio 是同一份事實（內文寬度）的兩種精度：本條抓 px 級
// 微縮（>2px），ratio 版抓比例級縮窄（< 80% cardW）——改其中一條的判定
// 基準時先檢查另一條是否該同步。
pageFns.auditContentWidth = function () {
  const card = document.querySelector('[data-jread-active="1"]');
  if (!card) return { error: 'no card' };
  const ccs = getComputedStyle(card);
  const cardContentW = card.getBoundingClientRect().width
    - parseFloat(ccs.paddingLeft) - parseFloat(ccs.paddingRight)
    - parseFloat(ccs.borderLeftWidth) - parseFloat(ccs.borderRightWidth);
  const INDENT = new Set(['BLOCKQUOTE', 'UL', 'OL', 'DL', 'MENU', 'LI', 'DD', 'DT',
    'FIGURE', 'FIGCAPTION', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'PRE']);
  const narrow = [];
  let checked = 0;
  for (const p of card.querySelectorAll('p')) {
    if (p.closest('[data-jread-hidden="1"]')) continue;
    if ((p.textContent || '').trim().length < 30) continue;
    const cs = getComputedStyle(p);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (cs.float !== 'none' || cs.display.includes('inline')) continue;
    // 在語意縮排容器內 → 縮排刻意，不驗
    let a = p.parentElement, skip = false;
    while (a && a !== card) { if (INDENT.has(a.tagName)) { skip = true; break; } a = a.parentElement; }
    if (skip) continue;
    const pw = p.getBoundingClientRect().width
      - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    checked++;
    if (cardContentW - pw > 2) {
      narrow.push({ text: (p.textContent || '').trim().slice(0, 16), pw: +pw.toFixed(1) });
    }
  }
  return { cardContentW: +cardContentW.toFixed(1), checked, narrow };
};

// ---- Body width audit（內文寬度比例，ratio 級）----
// 補 auditNarrowText（chars/line < 10 極端窄欄）抓不到的中度縮窄（每行字數
// 還正常但只佔 cardW 60-70%）。twreporter.org sidebar-style 雙欄 layout 實案
// （修法前 32/32 個 p 都是 480px = 67% cardW）。與 auditContentWidth 的
// 關係見該函式頭註解。
pageFns.auditBodyWidthRatio = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', narrow: false };
  const cardRect = art.getBoundingClientRect();
  if (cardRect.width < 10) return { narrow: false, reason: 'card width invalid' };
  const ps = Array.from(art.querySelectorAll('p')).filter(p => {
    const text = (p.textContent || '').trim();
    if (text.length < 60) return false;
    const cs = window.getComputedStyle(p);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (p.closest('[data-jread-hidden="1"]')) return false;
    // 排除 figcaption 內 p（有自己的 figcaption audit）
    if (p.closest('figcaption')) return false;
    // 排除 blockquote / aside / footer 內 p（這些有自己的窄寬語意）
    if (p.closest('blockquote, aside, footer')) return false;
    return true;
  });
  if (ps.length < 3) return { narrow: false, reason: 'too few main paragraphs (< 3)', totalP: ps.length };

  const NARROW_RATIO_THRESHOLD = 0.8;  // p width 必須 >= 80% cardW
  const samples = [];
  let narrowCount = 0;
  for (const p of ps) {
    const r = p.getBoundingClientRect();
    const ratio = r.width / cardRect.width;
    if (ratio < NARROW_RATIO_THRESHOLD) {
      narrowCount++;
      if (samples.length < 5) {
        samples.push({
          pWidth: Math.round(r.width),
          ratio: Math.round(ratio * 100),
          text: (p.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 50)
        });
      }
    }
  }
  const narrowFraction = narrowCount / ps.length;
  return {
    narrow: narrowFraction > 0.5,
    cardWidth: Math.round(cardRect.width),
    totalP: ps.length,
    narrowCount,
    narrowFraction: Math.round(narrowFraction * 100),
    samples
  };
};

// ---- Overflow audit（水平溢出）----
// 驗：reader card 內元素 rect 是否超出 card 右緣 > 2px、整頁是否出現水平
// scrollbar。<source> 等非渲染 tag 排除（原站 CSS 可能把 display 改成非
// none 造成 rect 非零的 false positive，cna.com.tw 實測）。
//
// 2026-06-17 scroll-clip 豁免：code block / 寬表格慣例用 overflow-x:auto|scroll
// 內捲——超出內容被祖先的捲軸吸收、使用者捲得到、視覺無破版（rust-book /
// kubernetes 的 hljs code span、k8s YAML 實證：每個超出元素都在 card 內的
// <pre>/<code> overflow-x:auto 裡，docScrollWidth==docClientWidth 整頁無 H-scroll）。
// getBoundingClientRect 回報的是 layout 位置、不管 scroll 裁切，所以這類超出
// 元素會被天真版誤報。豁免條件嚴格限「auto|scroll」（使用者捲得到）且祖先
// 自身在 card 內——「hidden|clip」或被 card 本身裁切的情況不豁免（內容被切掉、
// 看不到也捲不到 = 真破版，arxiv 寬公式被 card overflow:hidden 切掉仍須報）。
pageFns.auditOverflow = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', overflow: false, items: [] };
  const cardRect = art.getBoundingClientRect();
  const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
  const NON_RENDERING_TAGS = new Set(['SOURCE', 'TRACK', 'META', 'LINK', 'STYLE', 'SCRIPT', 'HEAD', 'TITLE', 'TEMPLATE', 'PARAM']);
  // 超出元素是否被一個「可捲到（auto|scroll）且自身在 card 內」的祖先裁切。
  // 從 el 父節點往上走到 card 外為止（含 card 本身）。
  // side（2026-12-26 review R11b-07）：'right'／'left'——祖先自己在 card 的那一側之內才算吸收
  function absorbedByScrollAncestor(el, side) {
    let cur = el.parentElement;
    while (cur && cur !== art.parentElement) {
      const ox = window.getComputedStyle(cur).overflowX;
      if (ox === 'auto' || ox === 'scroll') {
        const cr = cur.getBoundingClientRect();
        if (side === 'left' ? cr.left >= cardRect.left - 2 : cr.right <= cardRect.right + 2) return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }
  const items = [];
  for (const el of art.querySelectorAll('*')) {
    if (NON_RENDERING_TAGS.has(el.tagName)) continue;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    // 2026-12-26 review R11b-07：左緣衝出卡片也報（負 margin-left／translateX(-50%) 做的
    // 寬於內文置中，左半邊伸出卡片、窄螢幕被視窗切掉而且捲不到；整頁 scrollWidth 不會反映
    // 往左的溢出）。項目多一個 side 欄位
    const overRight = r.right > cardRect.right + 2;
    const overLeft = !overRight && r.left < cardRect.left - 2;
    if (overRight || overLeft) {
      if (absorbedByScrollAncestor(el, overLeft ? 'left' : 'right')) continue;
      items.push({
        tag: el.tagName,
        cls: (el.className || '').toString().slice(0, 80),
        width: Math.round(r.width),
        cardWidth: Math.round(cardRect.width),
        side: overLeft ? 'left' : 'right',
        overflowPx: Math.round(overLeft ? cardRect.left - r.left : r.right - cardRect.right),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)
      });
    }
  }
  const unique = [];
  const seen = new Set();
  for (const it of items) {
    const key = `${it.tag}.${it.cls.split(' ')[0]}`;
    if (!seen.has(key)) { seen.add(key); unique.push(it); }
    if (unique.length >= 10) break;
  }
  return { overflow: docOverflow || unique.length > 0, docScrollWidth: document.documentElement.scrollWidth,
    docClientWidth: document.documentElement.clientWidth, cardWidth: Math.round(cardRect.width), items: unique };
};

// ---- Text-image overlap audit（圖疊文，2026-06-25 autocar 作者欄補洞）----
// 動機：reader mode 應是乾淨線性流，content 文字不該疊在圖片上。autocar 作者
// bio 區用 float 圓形頭像裁切容器（DIV.personality.clearfix），reader 攤平
// float 後 608px 頭像溢出 142px 裁切容器、bio 文字落到圖片上 100% 重疊（圖疊
// 文）——既有 overflow / gap / contrast / narrow audit 全測不到這層（文字 rect
// 在 card 內、無水平溢出、對比夠、寬度正常），只有「文字 rect 與 img rect 的
// 幾何重疊面積」能抓。Jimmy 2026-06-25 截圖揭穿（harness 判 review、實際嚴重
// 破版）。
//
// 訊號層次（明確標注，見 CLAUDE.md 工作流原則 3）：本 audit 驗「可見 block
// 文字元素 rect vs 可見大圖 rect 的幾何重疊比例」一層；不驗 z-order（文字疊上
// ＝讀起來髒、疊下＝直接看不見，兩者都是 bug，純幾何即可）、不驗祖孫包含
// （inline emoji / icon 在文字元素內＝合法，排除）、不驗 figcaption overlay
// （部分 hero 設計刻意把圖說疊在圖上，故文字選擇器不含 figcaption）。
// 高精度：reader mode 已清過 overlay，content 段落疊大圖近乎必為真破版。
pageFns.auditTextImageOverlap = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', overlap: false, items: [] };
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  function rectOf(el) { return el.getBoundingClientRect(); }
  function overlapArea(a, b) {
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x * y;
  }
  // 可見大圖（雙維 >= 80px，排除 icon / inline 小圖）
  const imgs = [];
  for (const img of art.querySelectorAll('img, picture, video')) {
    if (!isVisible(img)) continue;
    const r = rectOf(img);
    if (r.width < 80 || r.height < 80) continue;
    imgs.push({ el: img, r });
  }
  if (!imgs.length) return { overlap: false, overlapCount: 0, items: [] };
  const OVERLAP_FRAC = 0.5; // 文字 rect 過半面積落在圖片矩形內 = 圖疊文
  const items = [];
  for (const t of art.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote')) {
    if (items.length >= 8) break;
    if (!isVisible(t)) continue;
    // 只看自身有直接文字的元素（避免 wrapper 重複計數）
    const direct = Array.from(t.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
    if (direct.length < 4) continue;
    const tr = rectOf(t);
    if (tr.width < 10 || tr.height < 8) continue;
    const tArea = tr.width * tr.height;
    if (tArea <= 0) continue;
    for (const im of imgs) {
      // 排除祖孫包含（圖在文字元素內＝inline 合法；文字在圖容器內＝保險）
      if (t.contains(im.el) || im.el.contains(t)) continue;
      const frac = overlapArea(tr, im.r) / tArea;
      if (frac >= OVERLAP_FRAC) {
        items.push({
          text: direct.slice(0, 40),
          textEl: t.tagName + (t.className ? '.' + t.className.toString().split(' ').filter(Boolean)[0] : ''),
          img: im.el.tagName + (im.el.className ? '.' + im.el.className.toString().split(' ').filter(Boolean)[0] : ''),
          imgSize: Math.round(im.r.width) + 'x' + Math.round(im.r.height),
          frac: Math.round(frac * 100) / 100
        });
        break; // 一個文字元素命中一張圖即足夠
      }
    }
  }
  return { overlap: items.length > 0, overlapCount: items.length, items };
};

// ---- Narrow text audit（極端窄欄）----
// 用「平均每行字元數」偵測：正常段落每行 40+ 字元（英文）或 15+ 字元（中文）。
// 每行 < 10 字元 = 文字被壓成窄條。不受 zoom、box model、float 影響。
pageFns.auditNarrowText = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', narrow: false, items: [] };
  const cardRect = art.getBoundingClientRect();
  const ps = Array.from(art.querySelectorAll('p')).filter(p => {
    const text = (p.textContent || '').trim();
    if (text.length < 60) return false;
    const cs = window.getComputedStyle(p);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (p.closest('[data-jread-hidden="1"]')) return false;
    return true;
  });
  const items = [];
  for (const p of ps) {
    const r = p.getBoundingClientRect();
    if (r.height < 10) continue;
    const cs = window.getComputedStyle(p);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4 || 20;
    const lines = Math.max(1, Math.round(r.height / lh));
    const chars = (p.textContent || '').trim().length;
    const charsPerLine = chars / lines;
    if (charsPerLine < 10) {
      items.push({
        charsPerLine: Math.round(charsPerLine * 10) / 10,
        lines, chars,
        boxWidth: Math.round(r.width),
        text: (p.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)
      });
    }
    if (items.length >= 5) break;
  }
  return { narrow: items.length > 0, cardWidth: Math.round(cardRect.width),
    narrowCount: items.length, totalP: ps.length, items };
};

// ---- Figcaption width audit（圖說過窄）----
// 偵測 figcaption 被原站 CSS 限制成遠比 figure/img 窄：可見寬 < 參考寬 50%。
pageFns.auditFigcaption = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', cramped: false, items: [] };
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  const items = [];
  for (const fc of art.querySelectorAll('figcaption')) {
    if (!isVisible(fc)) continue;
    const fcRect = fc.getBoundingClientRect();
    if (fcRect.width < 1 || fcRect.height < 1) continue;
    const figure = fc.closest('figure');
    if (!figure) continue;
    const figRect = figure.getBoundingClientRect();
    if (figRect.width < 10) continue;
    const img = figure.querySelector('img');
    const imgRect = img ? img.getBoundingClientRect() : null;
    const refWidth = imgRect && imgRect.width > 10 ? imgRect.width : figRect.width;
    const ratio = Math.round(fcRect.width / refWidth * 100);
    if (ratio < 50) {
      items.push({
        fcWidth: Math.round(fcRect.width),
        refWidth: Math.round(refWidth),
        figWidth: Math.round(figRect.width),
        ratio,
        text: (fc.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)
      });
    }
    if (items.length >= 5) break;
  }
  return { cramped: items.length > 0, crampedCount: items.length, items };
};

// ---- Tail audit（文末元素 dump）----
// dump reader card 內按 y 排序後最後 20% 的 visible 元素——「內文以下殘留」
// 雜訊（延伸閱讀 / 訂閱 CTA）慣性聚集在文末，這段 outline 給 Claude 肉眼巡。
pageFns.auditTail = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { error: 'no article', items: [] };
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  const sel = 'p, h1, h2, h3, h4, h5, h6, figure, img, ul, ol, blockquote, pre, form, input, button, a, div, span, section, aside, nav, footer';
  const all = [];
  for (const el of art.querySelectorAll(sel)) {
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 5) continue;
    const direct = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
    if (!direct && !['IMG', 'FORM', 'INPUT', 'BUTTON', 'FIGURE'].includes(el.tagName)) continue;
    all.push({ tag: el.tagName, cls: (el.className || '').toString().slice(0, 80), text: direct.slice(0, 60), top: Math.round(r.top) });
  }
  all.sort((a, b) => a.top - b.top);
  const cutoff = Math.floor(all.length * 0.8);
  return { total: all.length, items: all.slice(cutoff) };
};

// ---- Content stats（輔助信號）----
pageFns.auditContentStats = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return null;
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  const visibleEls = (sel) => [...art.querySelectorAll(sel)].filter(isVisible);
  const h1s = visibleEls('h1, h2');
  const imgs = visibleEls('img').filter(el => { const r = el.getBoundingClientRect(); return r.width > 100 && r.height > 100; });
  const ps = visibleEls('p');
  const totalText = ps.reduce((sum, p) => sum + (p.textContent || '').trim().length, 0);
  const links = visibleEls('a[href]');
  const blockquotes = visibleEls('blockquote');
  const videos = visibleEls('video, iframe[src*="youtube"], iframe[src*="youtu.be"], iframe[src*="vimeo"]');
  let visibleTextLength = 0;
  const walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (isVisible(node.parentElement)) visibleTextLength += (node.textContent || '').trim().length;
  }
  return { h1Count: h1s.length, imgCount: imgs.length, pTextLength: totalText, visibleTextLength,
    linkCount: links.length, blockquoteCount: blockquotes.length, videoCount: videos.length };
};

// ---- 原頁文字量（toggle 前呼叫，B3 內文消失的基準）----
// 驗：原頁 visible <p> 文字總量。進 reader 後與 contentStats.pTextLength 比，
// retention ratio 過低 = detector 可能選錯容器 / cleaner 誤殺主文（B3，
// thenewslens pTextLength 偏低實案——舊 harness 對 B3 完全沒有 audit 信號，
// 只能靠 Claude 事後起疑）。不驗：主文不放 <p> 的站（論壇 div 排版）——
// 原頁 p 文字 < 800 chars 時 caller 跳過判定。留言 / 推薦段落也是 p，被
// cleaner 合法清掉會拉低 ratio，所以這條只能當 review 信號、不可 fail。
pageFns.collectOriginalTextStats = function () {
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  let pTextLength = 0;
  let pCount = 0;
  for (const p of document.querySelectorAll('p')) {
    if (!isVisible(p)) continue;
    const len = (p.textContent || '').trim().length;
    if (len < 20) continue;
    pTextLength += len;
    pCount++;
    if (pCount >= 800) break;
  }
  return { pTextLength, pCount };
};

// ---- Hero image：原頁擷取（toggle 前呼叫）----
// 雙重過濾：渲染 size + natural size 都要夠大（100x100 avatar 被 CSS 撐大
// 誤判 hero，newtalk 實測）；長寬比 >= 4:1 排除（裝飾性版頭 banner，cnbc
// 1497x160 實測——純閱讀本來就該清，不該當 hero 誤判 missing）。
pageFns.captureOriginalHeroImages = function () {
  const MAX_ASPECT = 4; // 寬/高 或 高/寬 超過此值視為裝飾性細長條，非 hero
  // promo / popup 圖排除（2026-06-11 twreporter 實證：會員推廣 popup 的圖
  // 被當 hero 候選，reader 正確清掉後誤報 missing）。src pattern 是 audit
  // 端 heuristic（非 extension 規則，誤放代價只是少一個 hero 候選）。
  const PROMO_SRC_RE = /promo|popup|membership|advert|banner|campaign/i;
  // CTA / widget 容器內的圖排除（2026-06-14 myartbroker 實證：頁面級「Buy/Sell
  // Hockney prints」促銷 widget `WidgetCta_base` 內含 3800x2800 藝術圖，src 是
  // CDN hash（無 promo/popup 關鍵字）躲過 PROMO_SRC_RE，reader 正確清掉 CTA 後
  // 被誤報 hero-missing）。promo 圖常見載體是 class 帶 cta/widget/promo/popup
  // 的容器——祖先 class 比 src 關鍵字更穩。同 src-pattern 一樣是 audit 端
  // heuristic（非 extension 規則，誤放代價只是少一個 hero 候選）。
  const CTA_WIDGET_SEL = '[class*="cta" i],[class*="widget" i],[class*="promo" i],[class*="popup" i],[class*="advert" i],[class*="banner" i]';
  const inCtaWidget = (img) => { try { return !!img.closest(CTA_WIDGET_SEL); } catch (e) { return false; } };
  // src 截 300（原 120）：dev.to 類 image proxy 把尺寸參數放 pathname、原圖
  // URL encode 在尾段，120 截斷讓變體比對的尾段全失效。
  return Array.from(document.querySelectorAll('img')).map(img => {
    const r = img.getBoundingClientRect();
    return { src: img.src ? img.src.slice(0, 300) : '', w: r.width, h: r.height,
      naturalW: img.naturalWidth, naturalH: img.naturalHeight, top: r.top,
      inCtaWidget: inCtaWidget(img) };
  }).filter(i => i.w >= 300 && i.h >= 150
    && i.naturalW >= 300 && i.naturalH >= 150
    && i.naturalW / i.naturalH < MAX_ASPECT
    && i.naturalH / i.naturalW < MAX_ASPECT
    && i.top < 800
    && !PROMO_SRC_RE.test(i.src)
    && !i.inCtaWidget)
    .sort((a, b) => a.top - b.top)
    .slice(0, 3);
};

// ---- Hero image：reader 內存活清單（與原頁清單比對在 node 側做）----
pageFns.collectReaderImages = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return [];
  // 兩類都收（2026-06-11 調校）：
  //   loaded — 已渲染的圖（natural + rect 過門檻），原行為
  //   present — 元素在 DOM、未被 jread hide、但尚未載入 / 渲染（lazy 時序）。
  //     hero audit 的目的是抓「cleaner 誤殺」（元素被 hide / 移除）；dev.to
  //     cover 在 harness 的 original 捲動 + zoom 序列下 lazyload 永不觸發，
  //     但元素完好、Jimmy 實機（cage 2026-06-11）confirmed 正常渲染——
  //     渲染狀態是時序問題，不可計 missing。
  return Array.from(art.querySelectorAll('img')).map(img => {
    const r = img.getBoundingClientRect();
    return { src: img.src ? img.src.slice(0, 300) : '', w: r.width, h: r.height,
      naturalW: img.naturalWidth, naturalH: img.naturalHeight,
      hidden: !!(img.closest('[data-jread-hidden="1"]')) };
  }).filter(i => !i.hidden && i.src)
    .map(i => ({ ...i,
      loaded: i.naturalW >= 200 && i.naturalH >= 100 && i.w >= 100 && i.h >= 50 }));
};

// ---- 內文掉圖 audit（高精度窄版，2026-06-14 myartbroker 修法後補洞）----
// 動機：hero audit 只驗頁面頂端 top<800 的前 3 張 hero，文章深處的內容圖被
// cleaner 誤殺抓不到（myartbroker「Christopher Isherwood and Don Bachardy」那
// 幅畫 y≈6800 被 hide，hero audit silent）。本 audit 補「文章內單張內容圖被
// 誤殺」這一層。
//
// 為何窄：實測通用「原頁 vs reader 大圖 diff」先天低精度——相關文章縮圖與
// 內容圖結構幾乎相同（同樣 img 包 <a>、標題在 <a> 外），myartbroker 天真版報
// 5 張其中 4 張是 RelatedArticles 卡片 FP。高精度靠「排除 widget / 推薦 / 卡片
// / 輪播 / 列表 / chrome 容器」把 FP 壓到 0（myartbroker 實測修好版 0 dropped、
// 破壞修法版正中 Isherwood 1 張）。
//
// 驗的訊號層：「原頁的單張內容圖（非 widget 容器內），toggle 後落在 reader
// article 內卻被標 data-jread-hidden / display:none」= cleaner 誤殺。
// 不驗：① widget / 推薦 / 卡片 / 輪播容器內的圖（reader 本來就該清，排除）；
// ② article 外被清的圖（正確行為，不算掉圖）；③ < 300×150 且無 srcset 的小圖
// （icon / avatar / spacer，非內容圖）；④ 圖「呈現是否正確」（尺寸 / 對齊 /
// lazy 載入時序）——那是 hero / gap / styler 層的事。
//
// 節點識別：reader 就地套用（NS.state.articleEl = 原 article 元素、非 clone），
// 原 img 節點留存 → 用 data-pr-cfig 標記回找同一節點（src 會因 srcset 變、節點
// identity 穩定）。data-pr-* 命名避開 cleaner 的 data-jread-* 處理。
// module 層級 const（非 pageFns——pageFns 命名空間只放 browser 端 evaluate
// 的函式，放陣列會踩「每支 pageFns 須 toString round-trip 成函式」的合約）。
// node runner 透過 page.evaluate 第二參數送進瀏覽器。
const CFIG_NOISE_TOKENS = ['related', 'recommend', 'swiper', 'slider', 'carousel',
  'card', 'preview', 'popular', 'trending', 'readnext', 'upnext', 'up-next',
  'widget', 'promo', 'popup', 'sidebar', 'share', 'social', 'author', 'byline',
  'comment', 'sponsor', 'advert', 'banner', 'cta', 'thumb', 'header', 'footer'];

// toggle 前呼叫：標記內容圖候選，回標記數。
pageFns.tagOriginalContentFigures = function (noiseTokens) {
  const MAX_ASPECT = 4;
  const SPACER_RE = /^data:|spacer|placeholder|blank\.|1x1\./i;
  const NOISE_SEL = noiseTokens.map(t => `[class*="${t}" i]`).join(',') +
    ',nav,aside,footer,header,li';
  let n = 0;
  for (const img of document.querySelectorAll('img')) {
    if (img.hasAttribute('data-pr-cfig')) continue;
    const src = img.src || '';
    if (SPACER_RE.test(src)) continue;
    // 內容尺寸訊號：已載入大圖 OR 有 srcset（lazy 內容圖，toggle 前常 0×0）
    const nw = img.naturalWidth, nh = img.naturalHeight;
    const loadedBig = nw >= 300 && nh >= 150 && nw / nh < MAX_ASPECT && nh / nw < MAX_ASPECT;
    const hasSrcset = !!(img.getAttribute('srcset') || img.getAttribute('data-srcset'));
    if (!loadedBig && !hasSrcset) continue;
    // widget / 推薦 / 卡片 / 列表 / chrome 容器內 → 非內容圖
    try { if (img.closest(NOISE_SEL)) continue; } catch (e) {}
    img.setAttribute('data-pr-cfig', String(n));
    n++;
  }
  return n;
};

// toggle 後呼叫：分類每張 tagged 內容圖，回 dropped 清單。
pageFns.collectDroppedContentFigures = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  const res = { tagged: 0, insideVisible: 0, outside: 0, dropped: [] };
  for (const img of document.querySelectorAll('img[data-pr-cfig]')) {
    res.tagged++;
    const inside = art ? art.contains(img) : false;
    let hidden = false;
    try {
      // 2026-12-26 review R11b-06：看「實際有沒有畫出來」——祖先被樣式規則 display:none
      //（不是經 hide() 掛屬性）時自己的 display 不是 none、但沒有任何框；visibility:hidden 也算
      const cs = getComputedStyle(img);
      hidden = !!(img.closest('[data-jread-hidden="1"]')) ||
        cs.display === 'none' || cs.visibility === 'hidden' || !img.getClientRects().length;
    } catch (e) {}
    if (!inside) { res.outside++; continue; }
    if (hidden) res.dropped.push({
      id: img.getAttribute('data-pr-cfig'),
      alt: (img.alt || '').slice(0, 80),
      src: img.src ? img.src.slice(0, 120) : ''
    });
    else res.insideVisible++;
  }
  return res;
};

// ---- 誤殺長段落 audit（2026-06-23（v0.8.168 漏抓後補 harness），Miniflux 開頭段落消失修法後補洞）-----------
// 動機：retention ratio 是全域純量、位置盲——掉文末 RSS footer（正常）與掉文章
// 開頭標題+前三段（災難）同樣只是把 ratio 拉低，且留言/推薦也是 <p> 被合法清掉
// 會降 ratio，所以 retention 只能當 < 0.3 的粗 review 信號。v0.8.168 Miniflux
// Ineos 案：cleaner pre-title 規則誤殺開頭 502 chars 正文，retention 仍 76% 印綠燈
// 漏抓（Jimmy 2026-06-23 截圖打臉）。
//
// 本 audit 補「cleaner 誤殺 article 內長散文」這一層，高精度位置無關：
//   toggle 前標記「可見的 leaf 長散文塊」（own text >= 100 chars、無 >= 100 子塊、
//   非 chrome/comment/related 容器內）；toggle 後若該塊落在 reader article 內卻
//   被 data-jread-hidden / display:none = cleaner 誤殺主文。
// 門檻 100 與 cleaner 的 wrapperContainsMainContentP「單一 p >= 100」同源——
// cleaner 的職責是清雜訊不是清長散文，藏掉一塊 >= 100 字散文幾乎必是 bug。
//
// 為何低 FP：① 只標 toggle 前「可見」塊 → 站點響應式重複版（mobile/desktop 各一、
// 隱藏那份 display:none）天生被濾掉；② 排除 chrome/comment/related/sidebar 容器
// → 留言/推薦長段（合法清除）不誤報；③ leaf 限定（無 >= 100 子塊）→ 不數整個
// article wrapper、只數實際段落。
// 驗的訊號層：「cleaner 沒誤殺 article 內長散文」。不驗：styler 排版、視覺對齊。
pageFns.tagOriginalLongProse = function (noiseTokens) {
  function isVisible(el) {
    let cur = el;
    while (cur) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') return false;
      const cs = window.getComputedStyle(cur);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    return true;
  }
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const NOISE_SEL = noiseTokens.map(t => `[class*="${t}" i]`).join(',') +
    ',nav,aside,footer,header';
  // 2026-11-20：結構上不是主文段落的長散文（class token 抓不到、hash class 站最常見）。
  // 2026-11-20 page rounds 誤報 6 站：tvbs 九則別篇摘要、netflix 片名推廣卡（整段包在 <a>
  // 卡片裡）；ms.now、quantamagazine 同意聲明（position:fixed 的矮浮層）；nirbanroy 文末
  // 作者簡介（小卡：頭像＋作者頁連結）。這三類被 cleaner 清掉是對的，不該報 prose-dropped
  function notArticleProse(el, len) {
    // ① 整段在連結裡＝卡片摘要（主文段落不會整段是一個連結）
    if (el.closest('a')) return true;
    // ② 在 fixed / sticky 的矮浮層裡＝同意視窗、橫幅（整篇放在 fixed 捲動容器的站，
    //    容器比視窗高 60% 以上，不算）
    for (let cur = el.parentElement; cur && cur !== document.body; cur = cur.parentElement) {
      let pos = '';
      try { pos = window.getComputedStyle(cur).position; } catch (e) {}
      if (pos === 'fixed' || pos === 'sticky') {
        const h = cur.getBoundingClientRect().height;
        if (h < window.innerHeight * 0.6) return true;
        break;
      }
    }
    // ③ 作者簡介小卡：往上三層內，字數不超過這段＋200 的小容器裡有頭像與作者頁連結
    const AUTHOR_HREF = /\/(@[\w.-]+|authors?|profiles?|people|users?|staff|contributors?)(\/|$|\?)/i;
    let cur = el.parentElement;
    for (let i = 0; i < 3 && cur && cur !== document.body; i++, cur = cur.parentElement) {
      if (norm(cur.textContent).length > len + 200) break;
      if (!cur.querySelector('img')) continue;
      for (const a of cur.querySelectorAll('a[href]')) {
        if (el.contains(a)) continue;
        let path = '';
        try { path = new URL(a.getAttribute('href'), location.href).pathname; } catch (e) {}
        if (AUTHOR_HREF.test(path)) return true;
      }
    }
    return false;
  }
  let n = 0;
  for (const el of document.querySelectorAll('p, li, blockquote')) {
    if (el.hasAttribute('data-pr-prose')) continue;
    const t = norm(el.textContent);
    if (t.length < 100) continue;
    // leaf 限定：任一子元素自己就 >= 100 chars → 這是 wrapper、不是段落本身
    let hasLongChild = false;
    for (const c of el.children) {
      if (norm(c.textContent).length >= 100) { hasLongChild = true; break; }
    }
    if (hasLongChild) continue;
    if (!isVisible(el)) continue;
    try { if (el.closest(NOISE_SEL)) continue; } catch (e) {}
    if (notArticleProse(el, t.length)) continue;
    el.setAttribute('data-pr-prose', String(n));
    n++;
  }
  return n;
};

// toggle 後呼叫：分類每塊 tagged 長散文，回 dropped 清單（reader article 內被 hide）。
pageFns.collectDroppedProse = function () {
  const art = document.querySelector('[data-jread-active="1"]');
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const res = { tagged: 0, insideVisible: 0, outside: 0, dropped: [] };
  for (const el of document.querySelectorAll('[data-pr-prose]')) {
    res.tagged++;
    const inside = art ? art.contains(el) : false;
    let hidden = false;
    try {
      // 2026-12-26 review R11b-06：同上面掉圖那支，看實際有沒有畫出來
      const cs = getComputedStyle(el);
      hidden = !!(el.closest('[data-jread-hidden="1"]')) ||
        cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length;
    } catch (e) {}
    if (!inside) { res.outside++; continue; }
    if (hidden) res.dropped.push({
      id: el.getAttribute('data-pr-prose'),
      tag: el.tagName.toLowerCase(),
      text: norm(el.textContent).slice(0, 60)
    });
    else res.insideVisible++;
  }
  return res;
};

// ---- Byline（作者 + 日期）進 reader card audit（v1.5.1，Medium byline 消失修法後補洞）----
// 動機：v1.5 Medium 案文章頭部作者 + 日期被兩條 cleaner 規則（author-bio-card /
//   button-cluster）各自誤殺，Page Rounds 卻全綠漏抓——既有 audit 只覆蓋標題
//   （auditTitlePresence）與長散文（droppedProse，>= 80 chars），byline 是短文字、
//   兩層都不驗。命中 CLAUDE.md 工作流原則 3「綠燈 ≠ 品質沒問題，補 missing 那層 check」。
//
// 兩相位（比照 droppedProse 的 tag→toggle→collect）：
//   tagOriginalByline（toggle 前）：用 JSON-LD / meta 的作者名 + 發表日期當 ground
//     truth，在「首個長段落之前」的 masthead 區，找文字緊貼作者名 / 日期的最深 carrier
//     元素標記之。限定 masthead 是為了排掉文末作者 bio 卡——它在 body 之後、本就該被
//     清，不該誤判成 byline 掉失（負控制）。短文章無長段落基準 → 不標記、跳過（保守）。
//   collectDroppedByline（toggle 後）：某維度的 carrier 全部被 hide（data-jread-hidden
//     祖先 / 無 client rect / visibility hidden）→ 該維度判定掉失。
// review-tier（strict 字串存在性、meta 與頁面顯示用字可能差異）：由 Claude 看截圖確認。
//
// 為什麼用 ground truth + 最深 carrier 而非「名字有出現在可見文字」：作者名可能也
// 出現在內文句子裡（false negative）；鎖定 masthead 那顆 carrier 元素是否存活才精準。
pageFns.tagOriginalByline = function () {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  // 發表日期 → 頁面可能顯示的多種字面（meta 是 ISO、畫面常是 "Jun 3, 2026"）
  function dateForms(iso) {
    const m = String(iso || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return [];
    const y = m[1], mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return [];
    const MON = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const FULL = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return [
      MON[mo] + ' ' + d + ', ' + y,
      FULL[mo] + ' ' + d + ', ' + y,
      d + ' ' + MON[mo] + ' ' + y,
      d + ' ' + FULL[mo] + ' ' + y,
      y + '-' + m[2] + '-' + m[3],
      y + '年' + mo + '月' + d + '日',
      // v2.5.31：補零寫法（上報「2026年04月22日」）
      y + '年' + m[2] + '月' + m[3] + '日',
      y + '/' + m[2] + '/' + m[3],
      y + '.' + m[2] + '.' + m[3]
    ];
  }
  // --- 1. ground truth：作者名 + 發表日期字面（來源在 <head>，toggle 後仍在）---
  let author = '';
  let forms = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    let data; try { data = JSON.parse(s.textContent); } catch (e) { continue; }
    const arr = Array.isArray(data) ? data : (data && data['@graph'] ? data['@graph'] : [data]);
    for (const node of arr) {
      if (!node || typeof node !== 'object') continue;
      if (!author && node.author) {
        const a = Array.isArray(node.author) ? node.author[0] : node.author;
        const name = a && (typeof a === 'string' ? a : a.name);
        if (name && typeof name === 'string') author = norm(name);
      }
      if (!forms.length && (node.datePublished || node.dateCreated)) {
        forms = dateForms(node.datePublished || node.dateCreated);
      }
    }
  }
  if (!author) {
    const m = document.querySelector('meta[name="author"], meta[property="article:author"]');
    if (m && m.content && !/^https?:/i.test(m.content)) author = norm(m.content);
  }
  if (!forms.length) {
    const m = document.querySelector('meta[property="article:published_time"], meta[itemprop="datePublished"]');
    if (m && m.content) forms = dateForms(m.content);
  }
  if (author && (author.length < 2 || author.length > 60 || /https?:|\/@/.test(author))) author = '';
  // --- 2. masthead 邊界：首個 >= 200 chars 的段落（lead paragraph）---
  let bodyStartEl = null;
  for (const el of document.querySelectorAll('p, li, blockquote')) {
    if (norm(el.textContent).length >= 200) { bodyStartEl = el; break; }
  }
  // v2.5.31：找不到 <p> 段落時，退一步認「直屬文字 >= 200 字（CJK 加權）的 <div>」（上報的內文段落
  // 是裸 <div dir="ltr">，沒有 <p>）。只在第一輪沒找到時才用，原本找得到的頁面邊界不變
  if (!bodyStartEl) {
    for (const el of document.querySelectorAll('div')) {
      const own = norm(Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(''));
      // 中文段落字數短（上報首段約 150 字）：CJK 字算 2（與 cleaner 的 cjkWeightedLen 同一把尺）
      const weighted = own.length + (own.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
      if (weighted >= 200) { bodyStartEl = el; break; }
    }
  }
  if (!bodyStartEl) return { tagged: 0, reason: 'no-body-anchor' };
  const isBeforeBody = el => el !== bodyStartEl && !el.contains(bodyStartEl) &&
    !!(el.compareDocumentPosition(bodyStartEl) & Node.DOCUMENT_POSITION_FOLLOWING);
  const tightlyContains = (el, needle) => {
    const t = norm(el.textContent);
    return t.includes(needle) && t.length <= needle.length + 40;
  };
  const SEL = 'a,span,p,h1,h2,h3,h4,h5,h6,div,header,address,time,em,strong,small,li,figcaption,b';
  // --- 3. 標記最深 carrier（任一後代也 tight → 讓後代來標）---
  function tagCarriers(needles, kind) {
    let count = 0;
    for (const el of document.querySelectorAll(SEL)) {
      if (!isBeforeBody(el)) continue;
      const hit = needles.find(n => n && tightlyContains(el, n));
      if (!hit) continue;
      let deeper = false;
      for (const c of el.querySelectorAll(SEL)) {
        if (tightlyContains(c, hit)) { deeper = true; break; }
      }
      if (deeper) continue;
      el.setAttribute('data-pr-byline', kind);
      count++;
    }
    return count;
  }
  let tagged = 0;
  // v2.5.31：多位作者的 meta 寫成一串（上報「上報快訊／徐瑋璐」），頁面卻是兩個連結 →
  // 整串比對不到。整串找不到時改用拆開的每個名字
  let authorTagged = author ? tagCarriers([author], 'author') : 0;
  if (author && !authorTagged) {
    const parts = author.split(/\s*(?:[／/,，、&]|\band\b)\s*/i).filter(x => x.length >= 2);
    if (parts.length > 1) authorTagged = tagCarriers(parts, 'author');
  }
  const dateTagged = forms.length ? tagCarriers(forms, 'date') : 0;
  tagged += authorTagged + dateTagged;
  // --- 4. v2.5.31 meta 基準標不到 carrier 時的結構 fallback（上報實證：meta 作者
  //   「上報快訊／徐瑋璐」頁面是兩個連結、日期 meta 沒補零頁面有補零 → 兩個維度都沒標，
  //   作者＋日期整塊被清也報不出來）。範圍收窄到「第一個 h1 之後、首個長段落之前」——站頭的今日日期、
  //   導覽列的作者專欄連結都在 h1 之前，不會被當成 byline。
  //   作者：連結 href 路徑帶 /author/ 或 rel=author、或 itemprop=author 的元素
  //   日期：最深一層、文字 <= 40 字、整段就是一個日期字樣的元素
  //   這條驗「標題下的作者／日期還在不在」、不驗「作者名對不對」
  const h1 = document.querySelector('h1');
  const afterTitle = el => !!h1 && el !== h1 && !h1.contains(el) && !el.contains(h1) &&
    !!(h1.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  let fallback = '';
  if (!authorTagged && h1) {
    let n = 0;
    for (const el of document.querySelectorAll('a[href], [rel~="author"], [itemprop="author"]')) {
      if (!afterTitle(el) || !isBeforeBody(el)) continue;
      const href = el.getAttribute('href') || '';
      const isAuthor = /(^|\/)authors?\//i.test(href) || /(^|\s)author(\s|$)/i.test(el.getAttribute('rel') || '') ||
        el.getAttribute('itemprop') === 'author';
      if (!isAuthor || !norm(el.textContent)) continue;
      el.setAttribute('data-pr-byline', 'author');
      n++;
    }
    if (n) { tagged += n; fallback += 'author'; }
  }
  if (!dateTagged && h1) {
    const DATE_ONLY_RE = /^(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-./]\d{1,2}[-./]\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{4})(?:[\sT,]+\d{1,2}:\d{2}(?::\d{2})?)?\s*$/i;
    let n = 0;
    for (const el of document.querySelectorAll(SEL)) {
      if (!afterTitle(el) || !isBeforeBody(el)) continue;
      const t = norm(el.textContent);
      if (!t || t.length > 40 || !DATE_ONLY_RE.test(t)) continue;
      let deeper = false;
      for (const c of el.querySelectorAll(SEL)) {
        if (DATE_ONLY_RE.test(norm(c.textContent))) { deeper = true; break; }
      }
      if (deeper) continue;
      el.setAttribute('data-pr-byline', 'date');
      n++;
    }
    if (n) { tagged += n; fallback += (fallback ? '+' : '') + 'date'; }
  }
  return { tagged, author: author || null, dateExpected: forms.length > 0, fallback: fallback || null };
};

// toggle 後呼叫：tagged byline carrier 哪些被 hide。某維度 carrier 全 hide → 該維度掉失。
pageFns.collectDroppedByline = function () {
  const res = { checked: false, author: { tagged: 0, dropped: 0 },
    date: { tagged: 0, dropped: 0 }, missing: false, authorDropped: false, dateDropped: false };
  const tagged = document.querySelectorAll('[data-pr-byline]');
  if (!tagged.length) return res;
  res.checked = true;
  for (const el of tagged) {
    const bucket = el.getAttribute('data-pr-byline') === 'date' ? res.date : res.author;
    bucket.tagged++;
    let hidden = false;
    try {
      if (el.closest('[data-jread-hidden="1"]')) hidden = true;
      else if (!el.getClientRects().length) hidden = true;
      else if (getComputedStyle(el).visibility === 'hidden') hidden = true;
    } catch (e) { hidden = true; }
    if (hidden) bucket.dropped++;
  }
  res.authorDropped = res.author.tagged > 0 && res.author.dropped === res.author.tagged;
  res.dateDropped = res.date.tagged > 0 && res.date.dropped === res.date.tagged;
  res.missing = res.authorDropped || res.dateDropped;
  return res;
};

// ---- 標題進 reader card audit（2026-06-23（v0.8.168 漏抓後補 harness），Miniflux 標題消失修法後補洞）---------
// 動機：v0.8.168 Ineos 案標題（feed 容器外的 .entry-title）整個沒進 reader card，
// harness 無任何信號。本 audit 驗「article 標題文字有出現在 reader 可見內容」。
//   baseTitle = og:title 或 stripSiteSuffix(document.title)；在 reader article 的
//   可見文字（排除 data-jread-hidden 子樹）裡找不到 → missing。
// review-tier（低 stakes、strict 字串存在性）：少數站 reader 刻意不重複標題、或
// og/doc title 與頁面標題用字不同 → 由 Claude 看截圖確認。為壓 FP，og 與 doc 兩個
// 候選任一命中即算 found。
// toggle（與翻譯）**之前**標記標題載體：用 og:title / document.title 去尾綴後的
// 字串找出承載它的 heading，掛 `data-jread-audit-title`。
// 動機（2026-08-07 非中文站雙輪驗收）：auditTitlePresence 是純字串比對，翻譯輪
// 的 DOM 文字已變中文、meta 仍是英文 → 每個翻譯輪都固定誤報 title-missing。
// 元素身份（標記）不隨翻譯改變，是翻譯無關的判定基礎；標記在 toggle 前打，
// JRead 若把標題 clone 進 card，clone 也會帶著這個 attr（cloneNode(true)）。
// v1.7.57（2026-08-08 page rounds）：比對前多做兩步正規化，否則真標題標不到、
// 反而標到站台 chrome 裡的重複標題：
//   1. 全形 ASCII 標點折半形——newtalk 實測 og:title 是半形 `!`、渲染 h1 是全形
//      `！`，squash 空白後兩邊仍互不 includes → 真標題 miss；同頁 <header> 內的
//      站台導覽 h1 文字與 og:title 逐字相同反而命中，被標成唯一載體，reader mode
//      藏 header 後就固定誤報 title-missing（12/106 站命中同款）。
//   2. 剝開頭的 `[站名]` / 【站名】 前綴（og:title 常帶、渲染標題不帶）。
// 兩步都只是放寬「同一標題的不同寫法」比對，不會讓不相干 heading 命中（length>=4
// 門檻 + 雙向 includes 仍在）。
pageFns.tagOriginalTitle = function () {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  // 全形 ASCII 標點（U+FF01-U+FF5E）→ 半形，並統一常見全形括號 / 引號的對應
  const foldWidth = s => (s || '').replace(/[！-～]/g,
    c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const stripSitePrefix = s => norm(s).replace(/^\s*[\[【(（][^\]】)）]{1,20}[\]】)）]\s*/, '');
  const squash = s => foldWidth(norm(s)).replace(/\s+/g, '');
  const stripSuffix = s => {
    let r = norm(s), prev;
    do { prev = r; r = r.replace(/\s*[|\-–—·»]\s*[^|\-–—·»]{1,40}$/, ''); }
    while (r !== prev && r.length >= 4);
    return r;
  };
  const og = document.querySelector('meta[property="og:title"]');
  const cands = [stripSuffix(og && og.content ? og.content : ''), stripSuffix(document.title || '')]
    .flatMap(c => [c, stripSitePrefix(c)])
    .filter(c => c && c.length >= 4).map(squash);
  if (!cands.length) return { tagged: 0 };
  let n = 0;
  for (const h of document.querySelectorAll('h1, h2, h3, [role="heading"]')) {
    const t = squash(h.textContent || '');
    if (!t || t.length < 4) continue;
    // 2026-12-26 review R11b-08：反向包含（heading 的字是標題的一部分）要佔標題六成以上。
    // 原本 4 個字以上就算，標題「台積電法說會重點整理」的內文小標「台積電法說會」會被標成
    // 標題載體，真正的 h1 沒進卡片也判 found
    if (!cands.some(c => t.includes(c) || (c.includes(t) && t.length >= c.length * 0.6))) continue;
    h.setAttribute('data-jread-audit-title', '1');
    n++;
    if (n >= 3) break; // 同一標題常有響應式重複版本，標前幾個就夠
  }
  return { tagged: n };
};

pageFns.auditTitlePresence = function () {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  // 優先走「標記元素還在不在」——翻譯無關（見 tagOriginalTitle 註解）。
  // 任一標記元素可見即通過：原標題留在 card 內、或 JRead 把它 clone /
  // 搬進 card、或翻譯頁的外置 clone（data-jread-promoted-outside）都算。
  const tagged = Array.prototype.slice.call(
    document.querySelectorAll('[data-jread-audit-title="1"]'));
  // v1.7.57：tag 路徑改成**只做正向判定**。標記可能標錯載體（站台 chrome 裡與
  // og:title 逐字相同的重複標題），此時「標記元素不可見」不等於「標題沒進 card」
  // ——newtalk / bbc / cnbc 等 12 站實證。標記可見 → 直接 found；標記全不可見 →
  // **不下結論**，往下退回字串比對路徑再判一次（該路徑看的是 card 內可見文字，
  // 與標記元素身份無關）。
  if (tagged.length) {
    const artEl = document.querySelector('[data-jread-active="1"]');
    const visible = tagged.some(el => {
      if (el.closest('[data-jread-hidden="1"]')) return false;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return false;
      if (!artEl) return true;
      return artEl.contains(el) || !!el.closest('[data-jread-promoted-outside="1"]');
    });
    if (visible) {
      return { checked: true, missing: false, found: true, via: 'tag',
        taggedCount: tagged.length };
    }
  }
  // 站名 / 麵包屑尾綴剝除：反覆砍掉每一段 ` <sep> 短字串`（<=40 chars）尾綴。
  // 兩個修正（2026-07-02 page rounds title-missing 幾乎每站誤報）：
  //   1. 原本只砍「一段」，但很多站 document.title 是多段麵包屑
  //      （udn:「標題 | 賴總統暫緩出訪 | 要聞 | 聯合新聞網」）→ 砍一段還剩兩段。
  //   2. 原本只對 document.title 砍尾綴、og:title 只 norm 沒砍
  //      → og:title 帶「 | 聯合新聞網」永遠不 match。兩候選都必須砍。
  // 過度砍只會得到更短前綴，仍是完整可見標題的子字串 → 仍 found（安全）；
  // 只在低精度 review 層有極小誤配風險，length>=4 門檻擋掉。
  const stripSuffix = s => {
    let r = norm(s), prev;
    do { prev = r; r = r.replace(/\s*[|\-–—·»]\s*[^|\-–—·»]{1,40}$/, ''); }
    while (r !== prev && r.length >= 4);
    return r;
  };
  // v1.7.57：剝開頭的 `[站名]` / 【站名】 前綴（og:title 常帶、渲染標題不帶），
  // 與 tagOriginalTitle 同款。原字串也留著當候選（帶前綴的站仍能命中）。
  const stripSitePrefix = s => norm(s).replace(/^\s*[\[【(（][^\]】)）]{1,20}[\]】)）]\s*/, '');
  const og = document.querySelector('meta[property="og:title"]');
  const ogTitle = stripSuffix(og && og.content ? og.content : '');
  const docTitle = stripSuffix(document.title || '');
  const candidates = [ogTitle, docTitle]
    .flatMap(c => [c, stripSitePrefix(c)])
    .filter(c => c && c.length >= 4);
  if (!candidates.length) return { checked: false };
  const art = document.querySelector('[data-jread-active="1"]');
  if (!art) return { checked: false };
  // reader 可見文字：clone 後移除 data-jread-hidden 子樹（textContent 不管 display）
  const clone = art.cloneNode(true);
  for (const h of clone.querySelectorAll('[data-jread-hidden="1"]')) h.remove();
  const visText = norm(clone.textContent);
  // 比對時把兩邊所有空白去掉（2026-07-02 chinatimes 實測）：中文站的 rendered
  // H1 常用 pangu 式 CJK↔Latin/數字間距（「收紅 340 點」），但 og:title /
  // document.title 沒補空格（「收紅340點」）→ 一般 includes() 因空白差異永遠 miss。
  // 標題是長字串、去空白後跨字串碰撞風險可忽略；且只影響低精度 review 信號、
  // 目標是抓「標題整個沒進 card」。
  // v1.7.57：一併折全形 ASCII 標點（og:title 半形 `!` vs 渲染 h1 全形 `！`，
  // newtalk 實證），理由同 tagOriginalTitle。
  const foldWidth = s => (s || '').replace(/[！-～]/g,
    c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const squash = s => foldWidth(s).replace(/\s+/g, '');
  const vis = squash(visText);
  const found = candidates.some(c => vis.includes(squash(c)));
  return { checked: true, missing: !found, found,
    title: (ogTitle || docTitle).slice(0, 80) };
};

// =============================================================================
// node-side runner（對外 API——call site 用這層，不直接碰 pageFns）
// =============================================================================

// ---- 句中放行連結：與 cleaner 共用同一份判定（v2.5.10）----
// cleaner v2.5.9 起放行「句子裡的動作詞連結」（isInSentenceActionLink：supabase
// 「To get your Project URL, log in.」），residual audit 的關鍵字卻照樣把它報成殘留。
// audit 跑在 main world、拿不到 isolated world 的 window.__JRead，所以由 node 端
// **直接讀 jread/content/cleaner.js 與 namespace.js 的原始碼**，把判定函式與它的
// 依賴原文取出、組成一個回傳判定函式的運算式，跟著 audit 一起送進頁面。
// audit-lib 本身不含任何放行條件——cleaner 改條件 audit 自動跟著變；cleaner 把
// 函式改名 / 搬走 → 取不到 → 每次 audit 印警告且不豁免（結果的 sentenceLinkChecked
// = false），不會靜默假裝有驗。forcing：harness-audit-lib.spec.js。
// 取出的片段（都是原文，不改寫）：
//   cleaner.js   NOISE_LINK_TEXT_RE 那一行、norm()、
//                「function sliceRegexGroup」到「isInSentenceActionLink 結尾」整段
//   namespace.js cjkWeightedLen()
// 這條驗的是「這個可見連結符不符合 cleaner 的句中放行形狀」；**不驗** cleaner 呼叫端
//（hideInsideArticleByLinkText）另外兩個前提 `!strictHit && !hrefHit`——那兩種連結
// cleaner 會直接藏掉、正常情況不會以可見狀態走到 audit——也不驗 cleaner 當下實際
// 有沒有走到這條。
// 傳給判定的文字是 audit 自己的 norm（含簡體摺疊），與 cleaner 的
// foldZhVariants(norm()) 是既有的雙實作（forcing：noise-text-zh-fold.spec.js）。
const CLEANER_SRC_PATH = path.join(__dirname, '..', 'jread', 'content', 'cleaner.js');
const NAMESPACE_SRC_PATH = path.join(__dirname, '..', 'jread', 'content', 'namespace.js');
const SENTENCE_LINK_FN = 'isInSentenceActionLink';

function sliceSource(src, startMarker, endMarker, label) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error(`找不到 ${label} 的起點`);
  if (src.indexOf(startMarker, i + 1) >= 0) throw new Error(`${label} 的起點不唯一`);
  const j = src.indexOf(endMarker, i);
  if (j < 0) throw new Error(`找不到 ${label} 的結尾`);
  return src.slice(i, j + endMarker.length);
}

// 回傳「求值後得到判定函式 (a, text) => boolean」的運算式原始碼；取不到就 throw。
// opts.cleanerSrc / opts.namespaceSrc 供 spec 餵改過的原始碼（驗改名 / 消失會失敗）。
function buildCleanerSentenceLinkSource(opts = {}) {
  const fs = require('fs');
  const cleaner = opts.cleanerSrc != null ? opts.cleanerSrc : fs.readFileSync(CLEANER_SRC_PATH, 'utf8');
  const ns = opts.namespaceSrc != null ? opts.namespaceSrc : fs.readFileSync(NAMESPACE_SRC_PATH, 'utf8');
  const linkRe = sliceSource(cleaner, '\n  const NOISE_LINK_TEXT_RE = /', '/i;\n', 'NOISE_LINK_TEXT_RE');
  const normFn = sliceSource(cleaner, '\n  function norm(s) {', '\n  }\n', 'norm()');
  // 從 sliceRegexGroup 到 isInSentenceActionLink 的結尾（中間是 INLINE_ACTION_WORD_RE
  // 與幾個常數，cleaner 內相鄰）。中間若被插進依賴別處的東西，下面 node 端求值會炸
  const fnHead = `\n  function ${SENTENCE_LINK_FN}(`;
  const block = sliceSource(cleaner, '\n  function sliceRegexGroup(', fnHead, SENTENCE_LINK_FN);
  const fnStart = cleaner.indexOf(fnHead) + fnHead.length;
  const fnEnd = cleaner.indexOf('\n  }\n', fnStart);
  if (fnEnd < 0) throw new Error(`找不到 ${SENTENCE_LINK_FN} 的結尾`);
  const fnRest = cleaner.slice(fnStart, fnEnd + '\n  }\n'.length);
  const cjk = sliceSource(ns, '\n    cjkWeightedLen(str) {', '\n    },', 'NS.cjkWeightedLen').replace(/,$/, '');
  // v3.28.7：cjkWeightedLen 的字元範圍搬到函式外的常數（CJK 字的單一定義），一起取
  const cjkRe = sliceSource(ns, '\n  const CJK_CHAR_RE = /', '/u;\n', 'CJK_CHAR_RE');
  const expr = `(function () {${cjkRe}
  const NS = {${cjk}
  };
${linkRe}${normFn}${block}${fnRest}
  if (INLINE_ACTION_WORD_RE.source === '(?!)') throw new Error('INLINE_ACTION_WORD_RE 取不到動作詞表');
  return ${SENTENCE_LINK_FN};
})()`;
  // node 端先求值一次：語法錯、缺依賴（ReferenceError）、動作詞表取不到都在這裡炸
  const fn = new Function(`return ${expr};`)();
  if (typeof fn !== 'function') throw new Error('組出來的不是函式');
  return expr;
}

// 每次呼叫重讀原始碼（兩支檔合計讀取數毫秒）。
// 取不到：印警告、回 null → audit 不豁免、結果 sentenceLinkChecked = false。
function cleanerSentenceLinkSourceOrWarn() {
  try { return buildCleanerSentenceLinkSource(); } catch (e) {
    console.warn(`⚠️  RESIDUAL AUDIT：取不到 cleaner 的 ${SENTENCE_LINK_FN}（${e.message}）——句中放行的連結這輪會被報成殘留，audit-lib 的取法要跟著 cleaner 更新`);
    return null;
  }
}

// 用字串運算式送進頁面（CDP Runtime.evaluate，不受站方 CSP 的 unsafe-eval 限制；
// 在頁面內 new Function 會被 CSP 擋）。pageFns 仍然自包含——判定函式是第二個引數。
function evalResidual(page, fn, keywords) {
  const pred = cleanerSentenceLinkSourceOrWarn();
  return page.evaluate(`(${fn.toString()})(${JSON.stringify(keywords)}, ${pred || 'null'})`);
}
const runResidualText = (page, keywords) => evalResidual(page, pageFns.auditResidualText, keywords);
const runResidualLinks = (page, keywords) => evalResidual(page, pageFns.auditResidualLinks, keywords);
const runOutsideArticle = (page) => page.evaluate(pageFns.auditOutsideArticle);
// ---- Gap audit 第二層：覆蓋檢查說「有內容」的區間，拍畫面確認真的畫了東西 ----
// 2026-11-20（v2.5.29）space.com 實案：第三段後 375px 空白，initial / delayed 兩輪都印
// 「無 gap」。那段空間被站方的影片播放器佔著——DOM 上有標題文字（innerText 非空、
// color / opacity / visibility 全正常）、有一支 readyState 4 的 <video>，hasInk 每一條
// 都成立；實際畫面是一整片卡片底色。「元素有文字／有媒體」是 DOM 層的訊號，播放器這類
// 多層 absolute 疊放的結構，畫不畫得出來只有畫面知道。
// 做法：auditGap 把「>= 80px 且被覆蓋檢查放行」的區間列成 coveredCandidates；這裡逐段
// 捲到畫面內、拍那一段（寬度取下一個 block 的左右緣），解 PNG 算主色占比——
// >= BLANK_PIXEL_RATIO 就是一片單色，補進 gaps（kind: 'blank-pixels'）。
// 這條驗：覆蓋檢查放行的區間，畫面上是不是一片單色
// 這條不驗：(1) < 80px 的區間、原本就報成 gap 的區間（已經報了）。(2) 翻頁模式（多欄
//   下 rect 不可信，整段跳過）。(3) 區間比視窗高時只拍視窗內的那一段。(4) 「畫了東西
//   但不是內容」（廣告圖、載入中的轉圈）——有墨水就放行。(5) 一片單色但確實是內容的
//   情況（純色圖、全黑的影片第一格）會被報出來，看截圖判斷。(6) 每輪最多驗
//   GAP_PIXEL_MAX_CANDIDATES 段，超過的列在 pixelUnchecked。
// 副作用：驗的時候會捲動頁面（驗完捲回原位）。沒有候選時完全不動頁面。
// 關掉：環境變數 JREAD_GAP_NO_PIXELS=1（懷疑捲動影響別的量測時對照用）。
const BLANK_PIXEL_RATIO = 0.995;
// 2026-11-20：12 → 40。page rounds 實跑 178 輪，候選最多的是圖文交錯的長文（forum.gamer 15 段、
// vocus 14 段），12 的上限讓這兩站只因「超過每輪上限」進 review；每段成本約 0.4 秒。
const GAP_PIXEL_MAX_CANDIDATES = 40;

// 最小 PNG 解碼（8-bit、RGB / RGBA / 灰階、非交錯——Playwright 截圖的格式）→ 主色占比。
// 顏色先量化到每色版 32 階再計數：抗鋸齒與 JPEG 類雜訊不會把單色背景打散。
function pngDominantColorRatio(buf) {
  const zlib = require('zlib');
  if (!buf || buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; ctype = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const bppMap = { 0: 1, 2: 3, 4: 2, 6: 4 };
  const bpp = bppMap[ctype];
  if (depth !== 8 || !bpp || interlace !== 0 || !w || !h) throw new Error(`unsupported PNG (depth ${depth}, type ${ctype}, interlace ${interlace})`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const cur = Buffer.alloc(stride);
  let prev = Buffer.alloc(stride);
  const counts = new Map();
  let p = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[p++];
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = raw[p++];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
      cur[x] = v & 255;
    }
    for (let x = 0; x < stride; x += bpp) {
      const r = cur[x], g = bpp >= 3 ? cur[x + 1] : r, bl = bpp >= 3 ? cur[x + 2] : r;
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (bl >> 3);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    cur.copy(prev);
  }
  let max = 0;
  for (const n of counts.values()) if (n > max) max = n;
  return max / (w * h);
}

// 頁內兩步：先把第 i 個候選捲到畫面中央（instant——站方設 scroll-behavior: smooth 時
// 同一個 tick 量到的還是捲動前的位置），等版面穩定後再量要拍的那一段（viewport 座標）。
// measure 回 null＝量不到
pageFns.scrollToCoveredGap = function (i) {
  const c = (window.__jreadGapCovered || [])[i];
  if (!c || !c.prev || !c.next || !c.prev.isConnected || !c.next.isConnected) return false;
  // 2026-11-20：捲動的不一定是 window——文件本身只有一個視窗高、內容在內層捲動容器裡時
  //（theguardian 800 寬實測：scrollY 恆 0、documentElement.scrollHeight＝視窗高），
  // window.scrollBy 沒有作用，區間落在視窗外就被記成「捲不到畫面內」。改成往上找實際會捲的
  // 祖先（overflow-y 可捲且內容比框高），找不到才捲 window；捲過的容器記下原位置，驗完還原
  let scroller = null;
  for (let p = c.next.parentElement; p && p !== document.documentElement; p = p.parentElement) {
    if (p === document.body) continue;
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && p.scrollHeight > p.clientHeight + 1) { scroller = p; break; }
  }
  const pr = c.prev.getBoundingClientRect(), nr = c.next.getBoundingClientRect();
  const mid = (pr.bottom + nr.top) / 2;
  try {
    if (scroller) {
      const sr = scroller.getBoundingClientRect();
      const visTop = Math.max(0, sr.top), visBottom = Math.min(window.innerHeight, sr.bottom);
      if (!window.__jreadGapScrollers) window.__jreadGapScrollers = new Map();
      if (!window.__jreadGapScrollers.has(scroller)) window.__jreadGapScrollers.set(scroller, scroller.scrollTop);
      scroller.scrollBy({ top: mid - (visTop + visBottom) / 2, left: 0, behavior: 'instant' });
    } else {
      window.scrollBy({ top: mid - window.innerHeight / 2, left: 0, behavior: 'instant' });
    }
  } catch (_) { return false; }
  return true;
};
pageFns.restoreCoveredGapScrollers = function () {
  const m = window.__jreadGapScrollers;
  if (!m) return 0;
  let n = 0;
  for (const [el, top] of m) { try { el.scrollTo({ top, left: el.scrollLeft, behavior: 'instant' }); n++; } catch (_) {} }
  window.__jreadGapScrollers = null;
  return n;
};
pageFns.measureCoveredGap = function (i) {
  const c = (window.__jreadGapCovered || [])[i];
  if (!c || !c.prev || !c.next) return null;
  const pr = c.prev.getBoundingClientRect(), nr = c.next.getBoundingClientRect();
  const inset = 6; // 避開上下兩個 block 自己的邊（底線、陰影）
  const top = Math.max(0, pr.bottom + inset), bottom = Math.min(window.innerHeight, nr.top - inset);
  // 2026-11-20：寬度取上下兩塊的聯集，不只看下一塊——下一塊是還沒載入的圖（寬 0）或窄元素時
  // 原本整段記成沒拍到（vocus initial 輪 12 段全中）；區間的內容欄寬以較寬的那一塊為準
  const left = Math.max(0, Math.min(pr.left, nr.left)), right = Math.min(window.innerWidth, Math.max(pr.right, nr.right));
  if (bottom - top < 40 || right - left < 50) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
};

// 拍不到時說明原因（2026-11-20）。「捲不到畫面內」一句話分不出兩種完全不同的情況：
//   (1) 頁面根本捲不動（文件高＝視窗高，內容卻排到視窗外——常見是站方的捲動鎖：
//       body position: fixed／overflow: hidden）。這不是工具拍不到，是使用者也捲不到，
//       要當成真問題去查
//   (2) 捲得動、但區間在畫面內的部分太小（上下兩個區塊的 rect 與量 gap 時不同）
pageFns.explainUncheckedGap = function (i) {
  const c = (window.__jreadGapCovered || [])[i];
  if (!c || !c.prev || !c.next) return '元素參照不見了';
  const pr = c.prev.getBoundingClientRect(), nr = c.next.getBoundingClientRect();
  const ih = window.innerHeight, docH = document.documentElement.scrollHeight;
  const bcs = getComputedStyle(document.body);
  if (docH <= ih + 1 && (nr.top > ih || pr.bottom < 0 || Math.min(ih, nr.top) - Math.max(0, pr.bottom) < 52)) {
    return `頁面捲不動：文件高 ${docH}＝視窗高、區間在視窗外（body position: ${bcs.position}、overflow-y: ${bcs.overflowY}）——使用者也捲不到，先查捲動鎖`;
  }
  if (Math.min(window.innerWidth, Math.max(pr.right, nr.right)) - Math.max(0, Math.min(pr.left, nr.left)) < 50) return '上下兩個區塊在畫面內的寬度都不到 50px';
  return `捲動後區間在畫面內的部分不到 40px（上一塊底 ${Math.round(pr.bottom)}、下一塊頂 ${Math.round(nr.top)}、視窗高 ${ih}）`;
};

async function verifyCoveredGapsByPixels(page, g) {
  if (!g || g.error || g.multicol || !Array.isArray(g.coveredCandidates) || !g.coveredCandidates.length) return g;
  if (process.env.JREAD_GAP_NO_PIXELS) return g;
  const start = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));
  g.pixelChecked = 0;
  g.pixelUnchecked = [];
  for (let i = 0; i < g.coveredCandidates.length; i++) {
    const c = g.coveredCandidates[i];
    if (i >= GAP_PIXEL_MAX_CANDIDATES) { g.pixelUnchecked.push(`${c.gap}px @ y=${c.y}（超過每輪上限）`); continue; }
    try {
      const scrolled = await page.evaluate(pageFns.scrollToCoveredGap, i);
      await page.waitForTimeout(300);
      const clip = scrolled ? await page.evaluate(pageFns.measureCoveredGap, i) : null;
      if (!clip) {
        let why = '捲不到畫面內';
        try { const w = await page.evaluate(pageFns.explainUncheckedGap, i); if (typeof w === 'string' && w) why = w; } catch (_) {}
        g.pixelUnchecked.push(`${c.gap}px @ y=${c.y}（${why}）`);
        continue;
      }
      const shot = await page.screenshot({ clip, type: 'png' });
      // JREAD_GAP_PIXEL_DUMP=<目錄>：把每段實際拿去算的那張圖存下來（判讀「單色」報告時對照用）
      if (process.env.JREAD_GAP_PIXEL_DUMP) {
        try {
          const fs = require('fs');
          fs.mkdirSync(process.env.JREAD_GAP_PIXEL_DUMP, { recursive: true });
          fs.writeFileSync(path.join(process.env.JREAD_GAP_PIXEL_DUMP, `gap-${Date.now()}-${i}-y${c.y}-${c.gap}px.png`), shot);
        } catch (_) { /* 只是除錯輸出 */ }
      }
      const ratio = pngDominantColorRatio(shot);
      g.pixelChecked++;
      if (ratio >= BLANK_PIXEL_RATIO) {
        g.gaps.push({ gap: c.gap, y: c.y, prev: c.prev, kind: 'blank-pixels',
          next: c.next + `〔這段有元素佔著、畫面上是一片單色（主色占 ${(ratio * 100).toFixed(1)}%）〕` });
      }
    } catch (e) {
      g.pixelUnchecked.push(`${c.gap}px @ y=${c.y}（${String(e && e.message || e).slice(0, 60)}）`);
    }
  }
  try { await page.evaluate(pageFns.restoreCoveredGapScrollers); } catch (_) {}
  try { await page.evaluate((p) => window.scrollTo({ left: p.x, top: p.y, behavior: 'instant' }), start); } catch (_) {}
  g.gaps.sort((a, b) => a.y - b.y);
  return g;
}
const runGapAudit = async (page) => verifyCoveredGapsByPixels(page, await page.evaluate(pageFns.auditGap));
const runContrastAudit = (page) => page.evaluate(pageFns.auditContrast);
const runContentWidthAudit = (page) => page.evaluate(pageFns.auditContentWidth);
const runBodyWidthAudit = (page) => page.evaluate(pageFns.auditBodyWidthRatio);
const runOverflowAudit = (page) => page.evaluate(pageFns.auditOverflow);
const runTextImageOverlapAudit = (page) => page.evaluate(pageFns.auditTextImageOverlap);
const runNarrowTextAudit = (page) => page.evaluate(pageFns.auditNarrowText);
const runFigcaptionAudit = (page) => page.evaluate(pageFns.auditFigcaption);
const runTailAudit = (page) => page.evaluate(pageFns.auditTail);
const runContentStats = (page) => page.evaluate(pageFns.auditContentStats);
const captureOriginalHeroImages = (page) => page.evaluate(pageFns.captureOriginalHeroImages);
const collectOriginalTextStats = (page) => page.evaluate(pageFns.collectOriginalTextStats);
// 內文掉圖 audit：tag 在 toggle 前、collect 在 toggle 後（兩段呼叫）。
const tagOriginalContentFigures = (page) => page.evaluate(pageFns.tagOriginalContentFigures, CFIG_NOISE_TOKENS);
const runDroppedFigureAudit = (page) => page.evaluate(pageFns.collectDroppedContentFigures);
// 誤殺長段落 audit：tag 在 toggle 前、collect 在 toggle 後（兩段呼叫）。
// 共用 CFIG_NOISE_TOKENS 排除 chrome/comment/related 容器。
const tagOriginalLongProse = (page) => page.evaluate(pageFns.tagOriginalLongProse, CFIG_NOISE_TOKENS);
const runDroppedProseAudit = (page) => page.evaluate(pageFns.collectDroppedProse);
// 標題進 reader card audit（toggle 後單段呼叫）。
const runTitlePresenceAudit = (page) => page.evaluate(pageFns.auditTitlePresence);
// 標題載體標記（toggle / 翻譯前跑）——見 pageFns.tagOriginalTitle 註解
const tagOriginalTitle = (page) => page.evaluate(pageFns.tagOriginalTitle);
// Byline（作者 + 日期）audit：tag 在 toggle 前、collect 在 toggle 後（兩段呼叫）。
const tagOriginalByline = (page) => page.evaluate(pageFns.tagOriginalByline);
const runDroppedBylineAudit = (page) => page.evaluate(pageFns.collectDroppedByline);

// Hero image audit：原頁 top-3 大圖是否在 reader mode 中存活。
// 比對三軌：src 全等、URL pathname 相同（srcset / CDN 變體切換會換 query
// 或解析度後綴、natural 尺寸跟著變，twreporter 假 missing 實案）、natural
// 尺寸全等。
async function runHeroImageAudit(page, originalHeroImages) {
  const readerImgs = await page.evaluate(pageFns.collectReaderImages);
  const pathnameOf = (src) => {
    try { return new URL(src).pathname; } catch { return null; }
  };
  // pathname 尾段（檔名 / encoded 原圖 URL）——dev.to 類 image proxy 把尺寸
  // 參數放 pathname（width=1000,... 是 path segment），reader 縮窄後響應式
  // srcset 換變體 → src / pathname / naturalW 三條全 miss 誤報 missing
  // （2026-06-11 實證）。同一張圖的所有變體共享尾段（encoded 原圖 URL）。
  const lastSegOf = (src) => {
    const p = pathnameOf(src);
    if (!p) return null;
    const seg = p.split('/').filter(Boolean).pop();
    return seg && seg.length >= 8 ? seg : null; // 過短尾段（'1.jpg' 類）跨圖撞名，不採用
  };
  const missing = [];
  for (const orig of originalHeroImages) {
    const origPath = pathnameOf(orig.src);
    const origSeg = lastSegOf(orig.src);
    // src 系比對對 loaded / present 都成立（present = 元素在 DOM 未被 hide、
    // 只是 lazy 未載——不是誤殺）；natural 尺寸比對只對 loaded 有意義。
    const found = readerImgs.some(ri =>
      ri.src === orig.src ||
      (origPath && pathnameOf(ri.src) === origPath) ||
      (origSeg && lastSegOf(ri.src) === origSeg) ||
      (ri.loaded && ri.naturalW === orig.naturalW && ri.naturalH === orig.naturalH));
    if (!found) missing.push(orig);
  }
  return {
    originalCount: originalHeroImages.length,
    readerCount: readerImgs.filter(ri => ri.loaded).length,
    missing
  };
}

// 等 reader card 內 hero-sized img naturalWidth > 0。
// 解 lazy-load race：reader mode 重新 mount img 後 IntersectionObserver
// 還沒觸發、或網路慢時 naturalW=0 會被 audit filter 過濾掉誤判為 missing。
async function waitForReaderImagesLoaded(page, timeoutMs = 3000) {
  await page.evaluate(() => {
    const art = document.querySelector('[data-jread-active="1"]');
    if (!art) return;
    art.scrollIntoView({ block: 'start' });
    window.scrollTo({ top: document.body.scrollHeight, left: 0, behavior: 'instant' });
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  });
  try {
    await page.waitForFunction(() => {
      const art = document.querySelector('[data-jread-active="1"]');
      if (!art) return true;
      const imgs = Array.from(art.querySelectorAll('img')).filter(img => {
        const r = img.getBoundingClientRect();
        return r.width >= 100 && r.height >= 50
          && !img.closest('[data-jread-hidden="1"]');
      });
      return imgs.every(img => img.naturalWidth > 0);
    }, { timeout: timeoutMs, polling: 200 });
  } catch (e) { /* timeout — 留給 audit 自行判定 */ }
}

// ---- 分頁滾動截圖（共用版）----
// fullPage:true 對某些 SPA 站不可靠（cnyes：Next.js reconciliation 在 reader
// mode 下噴 NotFoundError、拍出整張白圖）。改每次滑 viewport × 0.9（留 10%
// 重疊）截一張。maxPages 上限防超長頁拍幾十張；截斷時明確 log 被丟掉的頁數
//（no silent caps——沉默截斷會被讀成「整頁都看過了」）。
// opts.ensure：每頁截圖前的非同步 callback（第五輪調校）。dark 分頁截圖時序
// bug——cnbc 實證 dark-page-02 起卡片回亮色（SPA 捲動觸發 re-render 把主題
// 弄掉），audit theme 欄位只在切換當下驗一次、之後各頁 silent 失真。caller
// 傳 ensure 在每頁前重驗 / 重套狀態（page-rounds dark phase 用）。
// opts.tailPages（2026-11-23）：達上限時另拍最後 N 屏——長文文末原本完全沒拍到，
// 語料庫審查看不到文末（chinatalk、wiki、kubernetes…）。檔名用實際屏號（page-37），
// 中間跳過的屏數照樣 log。maxPages: Infinity＝整頁拍完
function shotIndices(fullCount, maxPages, tailPages) {
  const head = Math.min(fullCount, maxPages);
  const idx = [];
  for (let i = 0; i < head; i++) idx.push(i);
  const tail = Math.max(0, tailPages || 0);
  for (let i = Math.max(head, fullCount - tail); i < fullCount; i++) idx.push(i);
  return idx;
}

async function takePagedScreenshots(page, opts) {
  const { dir, prefix, maxPages = 40, ensure, tailPages = 0 } = opts;
  // 2026-11-23：等頁長穩定再算屏數（連兩次讀到相同值，最多 2 秒）——呼叫端剛套完
  // zoom 0.5 時版面還在變，wikihow 430 寬量到的頁長少一屏、文末沒拍到
  const readInfo = () => page.evaluate(() => ({
    docHeight: document.documentElement.scrollHeight,
    viewportHeight: window.innerHeight
  }));
  let info = await readInfo();
  for (let k = 0; k < 7; k++) {
    await sleep(300);
    const again = await readInfo();
    if (again.docHeight === info.docHeight) break;
    info = again;
  }
  const step = Math.floor(info.viewportHeight * 0.9);
  const fullCount = Math.max(1, Math.ceil(info.docHeight / step));
  const indices = shotIndices(fullCount, maxPages, tailPages);
  const count = indices.length;
  const paths = [];
  for (const i of indices) {
    // v2.5.17：behavior: 'instant'。站方 html { scroll-behavior: smooth }（GitHub、MDN）會讓
    // scrollTo 跑動畫，400ms 後 scrollY 還差目標 7–59px——同版重跑截圖有 4px 位移、等待更短
    // 的 probe 會拍到上方一段頁面底色空帶（v2.5.15 記的現象，2026-11-17 查明是截圖時機）
    // 2026-11-23：捲完核對位置，沒到就重捲（最多 3 次）。zoom 0.5 的長頁（he 維基）實測
    // scrollTo(9720) 會被拉回固定的 8734、之後每一屏都停在那裡——尾段截圖拍到的是中段，
    // 舊版沒核對、靜默拍錯。從頂端直接跳過去則正常，所以失敗時先回頂端再跳
    const target = i * step;
    let landed = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) { await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' })); await sleep(150); }
      await page.evaluate(y => window.scrollTo({ top: y, left: 0, behavior: 'instant' }), target);
      await sleep(400);
      landed = await page.evaluate((y) => ({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight }), target);
      if (Math.abs(landed.y - Math.min(target, landed.max)) <= 2) break;
    }
    if (landed && Math.abs(landed.y - Math.min(target, landed.max)) > 2) {
      console.log(`  ⚠️ ${prefix}: 第 ${i + 1} 屏捲不到 ${target}（停在 ${Math.round(landed.y)}），這張截圖位置不對`);
    }
    if (ensure) {
      try { await ensure(i); } catch (_) { /* ensure 失敗不擋截圖 */ }
    }
    const p = path.join(dir, `${prefix}-page-${String(i + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: p });
    paths.push(p);
  }
  // 2026-11-23：拍完再核對一次——頁長在拍攝途中長高（lazy 版面、zoom 後延遲排版）時，
  // 最後一屏沒到底（wikihow 430 寬：算 7 屏、實際捲軸停在 85%）。還沒到底就往下補拍，最多 4 屏
  let lastIdx = indices.length ? indices[indices.length - 1] : 0;
  for (let extra = 0; extra < 4; extra++) {
    const st = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight }));
    if (st.y >= st.max - 2) break;
    lastIdx++;
    await page.evaluate(y => window.scrollTo({ top: y, left: 0, behavior: 'instant' }), Math.min(lastIdx * step, st.max));
    await sleep(400);
    const p2 = path.join(dir, `${prefix}-page-${String(lastIdx + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: p2 });
    paths.push(p2);
    console.log(`  ${prefix}: 頁長拍攝途中變長，補拍第 ${lastIdx + 1} 屏`);
  }
  if (fullCount > count) {
    console.log(`  ⚠️ ${prefix}: 截圖頁數達上限 ${maxPages}${tailPages ? `（另拍最後 ${count - Math.min(fullCount, maxPages)} 屏）` : ''}，中間／尾端 ${fullCount - count} 屏未拍（docHeight=${info.docHeight}）`);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await sleep(200);
  console.log(`  ${prefix}: ${count}/${fullCount} pages`);
  return paths;
}

// ---- 翻頁模式逐頁截圖（--paged 專用，2026-10-01）----
// 翻頁模式的 reader card 是 fixed 滿版 multicol 容器、內容往「水平」長，文件
// 本身只有一個視窗大——takePagedScreenshots 的垂直捲動拍出來每張都一樣，
// fullPage:true 更會卡死：body 套 zoom 0.5 後 scrollWidth/Height 變成視窗的
// 2 倍，Playwright 判定「超出視窗」改走 Chromium captureBeyondViewport，長文
// （zh 維基台北101、68 頁）renderer 滿載不返回（對照實驗：不縮放的 fullPage
// 0.1s 完成、縮放後手動 setViewportSize 2560×1800 也正常，只有「縮放＋
// fullPage」卡）。改成：Home 回第一頁 → 每頁截一張 → 按 → 翻下一頁。
// **一律 zoom 1.0**（Jimmy 2026-10-01 裁定，「截圖一律 zoom 0.5」的翻頁模式
// 例外）：zoom 0.5 會讓每頁變 2 倍高、分頁結果與實機不同（商周頁實際 5 頁、
// zoom 0.5 截圖裡變 3 頁），「圖跨頁被切」這類 bug 驗不準。
// 驗的訊號層次：每頁在真實分頁下的視覺。不驗：swipe 手勢、WebKit 軌。
// maxPages 截斷時明確 log（no silent caps）。
async function takePageFlipScreenshots(page, opts) {
  const { dir, prefix, maxPages = 40, tailPages = 0 } = opts;
  // 2026-11-23：翻頁用 PageDown / PageUp，不用 ← →——右到左頁面（ar / he / fa 維基、
  // aljazeera）的 → 是「上一頁」，舊版一直停在第 1 頁、後面每張都拍同一畫面
  //（paged-mode.js keyToAction：PageDown / PageUp 不分方向）
  const readState = () => page.evaluate(() => {
    const art = document.querySelector('[data-jread-active="1"]');
    const ind = (document.getElementById('__jread-page-indicator') || {}).textContent || '';
    const m = ind.match(/(\d+)\s*\/\s*(\d+)/);
    return { scrollLeft: art ? art.scrollLeft : 0, total: m ? parseInt(m[2], 10) : 0, cur: m ? parseInt(m[1], 10) : 0 };
  });
  // 等翻頁動畫停：scrollLeft 連續兩次讀值相同（上限 2s）
  const settle = async () => {
    let prev = -1;
    for (let i = 0; i < 20; i++) {
      await sleep(100);
      const { scrollLeft } = await readState();
      if (scrollLeft === prev) return;
      prev = scrollLeft;
    }
  };
  await page.keyboard.press('Home');
  await settle();
  const { total } = await readState();
  const fullCount = Math.max(1, total);
  const indices = shotIndices(fullCount, maxPages, tailPages);
  const count = indices.length;
  const paths = [];
  const flipMismatch = [];
  let cur = 0;
  for (let k = 0; k < indices.length; k++) {
    const i = indices[k];
    if (i !== cur) {
      // 跳到尾段：End 到最後一頁再往回翻（逐頁按右鍵翻幾千頁太慢）
      if (i > cur + 1) {
        await page.keyboard.press('End');
        await settle();
        for (let b = fullCount - 1; b > i; b--) { await page.keyboard.press('PageUp'); await settle(); }
      } else {
        await page.keyboard.press('PageDown');
        await settle();
      }
      cur = i;
    }
    // 2026-12-26 review R11b-09：按完鍵核對頁碼指示器真的到了第 i+1 頁。原本只「按鍵→等」——按鍵被焦點中的
    // 站方元素吃掉、或翻頁鍵方向不對時，N 張全是同一頁，檔名卻是 page-01…page-N（垂直版 takePagedScreenshots
    // 同樣的核對 2026-11-23 已補）。讀不到指示器（total 0）時不核對，下面另有一行 ⚠️
    if (total) {
      const st = await readState();
      if (st.cur !== i + 1) {
        flipMismatch.push({ expected: i + 1, actual: st.cur });
        console.log(`  ⚠️ ${prefix}: 第 ${i + 1} 張截圖時頁碼指示器是第 ${st.cur} 頁——翻頁鍵沒生效，這張拍到的不是第 ${i + 1} 頁`);
      }
    }
    const p = path.join(dir, `${prefix}-page-${String(i + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: p });
    paths.push(p);
  }
  // 呼叫端要判定「截圖不可信」時讀這兩個屬性（回傳值仍是路徑陣列，既有呼叫端不用改）
  paths.flipMismatch = flipMismatch;
  paths.noIndicator = !total;
  if (fullCount > count) {
    console.log(`  ⚠️ ${prefix}: 截圖頁數達上限 ${maxPages}${tailPages ? '（另拍最後幾頁）' : ''}，中間／尾端 ${fullCount - count} 頁未拍（共 ${fullCount} 頁）`);
  }
  if (!total) console.log(`  ⚠️ ${prefix}: 讀不到頁碼指示器，只拍了目前這一頁`);
  await page.keyboard.press('Home');
  await settle();
  console.log(`  ${prefix}: ${count}/${fullCount} pages（翻頁模式逐頁、zoom 1.0）`);
  return paths;
}

// ---- set-theme（dispatch + 驗證實際套上）----
// v0.8.36 起 set-theme 走 SW 中繼 + development install gate——dispatch 不保證
// 生效（gate 拒絕 / SW 掛掉 / storage race 都 silent）。本 helper dispatch 後
// poll reader card 的 computed background-color，變色才算 applied；逾時回報
// applied:false 讓 caller 決定 fail——防「dark 截圖 silently 拍成亮色」的
// 偽陰性（v0.8.39 harness review 抓到的盲點）。
// 等 extension 的安裝初始化寫完預設設定（2026-11-18）。全新 profile 下 SW 的 onInstalled
// 會「讀出現有設定 → 缺的 key 補預設值 → 一次寫回」；工具若在那一讀一寫之間寫入設定
//（例如 pagedMode: true），會被補回來的預設值蓋掉。corpus.js 實測：多個瀏覽器同時啟動時
// 約 12 次 1 次，症狀是「翻頁模式沒生效」而且只發生在每個瀏覽器的第一頁。
// 判定：預設 key 已經存在＝那一次寫回已完成（補預設是單一 set）。舊 profile 本來就有
// key，立刻返回。逾時不丟錯（回 false），由呼叫端決定要不要當成問題。
async function waitSettingsInitialized(sw, timeoutMs = 5000) {
  const t0 = Date.now();
  for (;;) {
    const ready = await sw.evaluate(async () => 'pagedMode' in (await chrome.storage.sync.get('pagedMode'))).catch(() => false);
    if (ready) return true;
    if (Date.now() - t0 > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function setThemeAndVerify(page, theme, timeoutMs = 4000) {
  const readCardBg = () => page.evaluate(() => {
    const art = document.querySelector('[data-jread-active="1"]');
    return art ? getComputedStyle(art).backgroundColor : null;
  });
  const before = await readCardBg();
  await page.evaluate((t) => {
    window.dispatchEvent(new CustomEvent('__jread_debug', { detail: { type: 'set-theme', theme: t } }));
  }, theme);
  if (!before) return { applied: false, reason: 'no reader card', before, after: null };
  try {
    await page.waitForFunction((prev) => {
      const art = document.querySelector('[data-jread-active="1"]');
      return !!art && getComputedStyle(art).backgroundColor !== prev;
    }, before, { timeout: timeoutMs, polling: 200 });
  } catch (e) { /* 逾時——下面以 before/after 比對回報 */ }
  const after = await readCardBg();
  return { applied: after !== before, before, after };
}

// ---------------------------------------------------------------------------
// 頁面語言判定 + Shinkansen 翻譯觸發（兩支 harness 共用單一資料源，2026-08-07）
//
// 動機（Jimmy 2026-08-07 規則）：**非中文網頁的驗收必須連 Shinkansen 翻譯後
// 一起測**——translate-first 是整整一個 bug family 的溫床（v1.6.12 iOS CJK
// justify / v1.7.38 CJK linkDensity / v1.7.52 CJK 標題 spacer / v1.7.56 canonical
// 文字比對），共同機制是「翻譯改寫 DOM 文字，但 meta / class / 門檻是按原文
// 校準的」。只驗英文原頁＝系統性漏掉這一整類。
// ---------------------------------------------------------------------------

// 判定「這頁是中文頁」——中文頁不需要跑翻譯輪。純函式（可單測、forcing 見
// page-rounds-translate-round.spec.js）。
//
// **內容才是權威，`<html lang>` 只當正向訊號**——站方的 lang 常常是樣板殘留：
// cw.com.tw（天下雜誌，全中文）實測宣告 `lang="en-US"`，若讓 lang 說了算就會
// 把中文站當非中文、每次多跑一輪沒意義的翻譯。判定順序：
//   1. lang 是 zh* → 中文（正向訊號可信）
//   2. lang 是 ja / ko → 非中文（日文站滿是漢字，字元比例法會誤判成中文，
//      這兩個語言碼要先攔）
//   3. 其餘（含錯誤 / 缺失的 lang）看字元組成：假名 / 諺文 → 非中文；
//      漢字比例 >= 0.2 → 中文；都不是 → 非中文
// 誤判成本不對稱：把中文站當非中文只是多跑一輪（浪費時間），把非中文站當中文
// 會漏掉整個翻譯驗收（違反規則）→ 拿不準時一律回 false。
function pageLooksChinese({ lang, sample } = {}) {
  const l = String(lang || '').trim().toLowerCase();
  if (/^zh\b|^zh-/.test(l)) return true;
  if (/^(ja|ko)\b|^(ja|ko)-/.test(l)) return false;
  const s = String(sample || '');
  if (!s) return false;
  if (/[぀-ヿ가-힯]/.test(s)) return false; // 假名 / 諺文 → 日文 / 韓文
  const han = (s.match(/[㐀-䶿一-鿿]/g) || []).length;
  return han / s.length >= 0.2;
}

// 從真實頁面取 lang + 內文樣本，回 { lang, isChinese }
async function runLangDetect(page) {
  const info = await page.evaluate(() => ({
    lang: document.documentElement.getAttribute('lang') || '',
    sample: (document.body ? document.body.innerText || '' : '')
      .replace(/\s+/g, '').slice(0, 2000)
  }));
  return { lang: info.lang, isChinese: pageLooksChinese(info) };
}

// 把測試用 Gemini 金鑰寫進 Shinkansen 的 storage.local（每個 context 只做一次）。
const _geminiSeeded = new WeakSet();
async function seedShinkansenGeminiKey(ctx) {
  if (_geminiSeeded.has(ctx)) return { ok: true };
  let key = '';
  try { key = require('fs').readFileSync(path.join(require('os').homedir(), '.shinkansen-test-key'), 'utf8').trim(); } catch (_) { key = ''; }
  if (!key) return { ok: false, error: '讀不到 ~/.shinkansen-test-key' };
  const findSw = async () => {
    for (const w of ctx.serviceWorkers()) {
      const name = await w.evaluate(() => chrome.runtime.getManifest().name).catch(() => '');
      if (/shinkansen/i.test(name)) return w;
    }
    return null;
  };
  let sk = null;
  for (let i = 0; !sk && i < 40; i++) { sk = await findSw(); if (!sk) await new Promise((r) => setTimeout(r, 250)); }
  if (!sk) return { ok: false, error: '找不到 Shinkansen 的 Service Worker' };
  await sk.evaluate((k) => chrome.storage.local.set({ apiKey: k }), key);
  _geminiSeeded.add(ctx);
  return { ok: true };
}

// 觸發 Shinkansen 翻譯（跨 extension custom event；預設 Gemini Flash Lite，見函式內說明）並等穩定。
// 回傳翻譯元素數；0 = 沒翻到（呼叫端須當成訊號回報，不可靜默當成「翻過了」）。
async function triggerShinkansenTranslate(page, opts = {}) {
  const log = opts.log || console.log;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // 翻譯引擎：預設 Shinkansen 的 Gemini（模型是 Shinkansen 的預設 Flash Lite——Jimmy
  // 2026-11-18 裁定，驗收用的譯文要跟實際在用的一致）。Google MT 的譯文會有佔位符外漏、
  // 簡體混入、整段沒翻（同日語料庫逐頁審查實證：四頁改 Gemini 後佔位符 54 → 0、
  // 簡體字 545 → 1），那些假象會被當成 JRead 的問題。
  // Gemini 要金鑰：從 ~/.shinkansen-test-key 讀進 Shinkansen 的 storage.local（與
  // Shinkansen 自己的 probe 同一個來源；金鑰不印出、不進 repo）。會花 API 費用（單頁
  // 遠低於 1 美分）。opts.engine 或環境變數 JREAD_TRANSLATE_ENGINE=google 改回 Google MT。
  // 金鑰讀不到時退回 Google MT 並明講——呼叫端的回報要帶上這一行。
  let engine = opts.engine || process.env.JREAD_TRANSLATE_ENGINE || 'gemini';
  if (engine === 'gemini') {
    // page.context 不存在＝測試用的假 page（沒有真的 Shinkansen 可寫金鑰），當成寫入失敗處理
    const seeded = typeof page.context === 'function'
      ? await seedShinkansenGeminiKey(page.context())
      : { ok: false, error: '這個 page 沒有 browser context' };
    if (!seeded.ok) {
      log('⚠️ Gemini 金鑰寫入失敗（' + seeded.error + '）→ 退回 Google MT；譯文會有佔位符外漏與簡體混入，不代表實際使用的樣子');
      engine = 'google';
    }
  }
  // 呼叫端要知道實際用了哪個引擎（含退回 Google MT 的情況）時傳 opts.report，這裡填 engine
  if (opts.report && typeof opts.report === 'object') opts.report.engine = engine;
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await sleep(300);
  const res = await page.evaluate((engine) => new Promise((resolve) => {
    const to = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 30000);
    window.addEventListener('shinkansen-debug-response', (e) => {
      clearTimeout(to);
      resolve({ ok: true, detail: e.detail });
    }, { once: true });
    window.dispatchEvent(new CustomEvent('__jread_debug', {
      detail: { type: 'translate', engine }
    }));
  }), engine);
  log('translate trigger (' + engine + '): ' + JSON.stringify(res));
  log('waiting for translation to settle...');
  // 2026-11-01（Jimmy 核可）：主訊號改為 Shinkansen debug bridge 的 GET_STATE.translating
  // ——舊邏輯「元素數連兩次（間隔 1.5s）不變、上限 20s」在長文會提早收手：翻譯分批送，
  // 批次之間元素數會停住，harness 誤判翻完就進閱讀模式（note.com / el・fa・he wiki /
  // kubernetes 截圖上浮層還顯示「翻譯中 11/1000」＝翻譯輪沒驗到）。
  // 現在：translating === false 且已有翻譯元素才算完成，上限 opts.maxWaitMs（預設 120s）。
  // GET_STATE 沒回應（bridge 不可用）時退回舊的元素數穩定判斷。
  const getState = () => page.evaluate(() => new Promise((resolve) => {
    // 2026-11-15 review E-11：每 1.5s poll 一次，listener 用完（收到回應或 2s 逾時）
    // 一律移除，否則最長 120s 的等待會在頁面上累積約 80 個。不用 { once: true }——
    // 別的 action 的回應會先到，once 會在那一發就把 listener 用掉、漏接真正的回應。
    const onResp = (e) => {
      const d = e.detail || {};
      if (!('translating' in d)) return; // 別的 action 的回應
      clearTimeout(to);
      window.removeEventListener('shinkansen-debug-response', onResp);
      resolve({ translating: !!d.translating });
    };
    const to = setTimeout(() => {
      window.removeEventListener('shinkansen-debug-response', onResp);
      resolve(null);
    }, 2000);
    window.addEventListener('shinkansen-debug-response', onResp);
    window.dispatchEvent(new CustomEvent('shinkansen-debug-request', { detail: { action: 'GET_STATE' } }));
  })).catch(() => null);
  const maxWait = opts.maxWaitMs || (engine === 'gemini' ? 300000 : 120000);
  const pollMs = opts.pollMs || 1500;
  const start = Date.now();
  let n = 0, prev = -1, stable = 0, bridgeOk = false, idleSeen = 0;
  // 2026-12-26 review R11-04：settled＝「確認翻完才離開迴圈」。等到 maxWait 還在翻時 n 多半已大於 0，
  // 原本照樣回 n、呼叫端分不出「翻完」與「還在翻就被放行」——後面的 audit 與截圖跑在一半原文一半譯文的 DOM 上，
  // 語料庫則把半翻譯的頁面存成「翻譯後快照」
  let settled = false;
  while (Date.now() - start < maxWait) {
    await sleep(pollMs);
    n = await page.evaluate(() => document.querySelectorAll('[data-shinkansen-translated]').length);
    const st = await getState();
    if (st) {
      bridgeOk = true;
      // 連兩次 translating=false 才收（剛觸發時旗標可能還沒立起來）
      if (!st.translating && n > 0) { if (++idleSeen >= 2) { settled = true; break; } } else idleSeen = 0;
      // 一直沒開始翻（沒元素、旗標也沒立）→ 20s 放棄，交給呼叫端判「沒驗到」
      if (!st.translating && n === 0 && Date.now() - start >= 20000) break;
      continue;
    }
    // fallback：舊判斷（bridge 不可用時，上限仍 20s，避免無翻譯時乾等 120s）
    if (n > 0 && n === prev) { if (++stable >= 2) { settled = true; break; } } else stable = 0;
    prev = n;
    if (!bridgeOk && Date.now() - start >= 20000) break;
  }
  if (!bridgeOk) log('（Shinkansen GET_STATE 無回應，改用元素數穩定判斷）');
  const waitedMs = Date.now() - start;
  log(`Shinkansen 翻譯元素數: ${n}（${(waitedMs / 1000).toFixed(1)}s）`);
  if (n > 0 && !settled) log(`⛔ 等了 ${(waitedMs / 1000).toFixed(0)} 秒翻譯還沒結束——頁面可能是一半原文一半譯文，這一輪不算驗過翻譯後`);
  if (opts.report && typeof opts.report === 'object') Object.assign(opts.report, { count: n, settled, waitedMs });
  return n;
}

// 翻譯輪的結果算不算「驗到了」（三支工具共用的判讀，R11-04 / R11b-01）。
// 回 null＝可以用；否則回一句原因。report 是 triggerShinkansenTranslate 填的 opts.report
function translateRoundProblem(n, report) {
  if (!n) return '翻譯輪沒翻到任何元素——接下來的結果跑在原文 DOM 上，這一輪不算驗過翻譯後';
  if (report && report.settled === false) return `翻譯等到上限還沒結束（已翻 ${n} 個元素）——頁面可能一半原文一半譯文，這一輪不算驗過翻譯後`;
  return null;
}

// 「標記 → 比對」三支 audit（長散文、內文圖、byline）的判讀，兩支 harness 共用（2026-12-26 review R11b-02）。
// 原本只有「在卡片內且被藏」才算 dropped：
//   - 落在卡片外的只累加 outside、沒有任何地方讀它，訊息卻印「N 塊主文散文全保留」（N 是標記總數）——
//     detector 選到太小的容器、一半的主文在卡片外時整輪 pass
//   - toggle 後找得到的標記比 toggle 前少（帶標記的節點被換掉）也不判定，byline 兩個維度都 0/0 仍印 ✅
// before＝toggle 前各支 tag 函式的回傳（數字或 { tagged }）；after＝toggle 後各支 collect 的結果（沒跑的給 null）。
// 回 { lines: [要印的字], review: [review 訊號], warn: 幾行帶 ⚠️ }——fail 級的判定（prose-dropped 等）不在這裡，
// 維持在各 harness 原本的位置
function judgeTagAudits(before, after) {
  const lines = [];
  const review = [];
  const num = (v) => (v && typeof v === 'object' ? (v.tagged || 0) : (v || 0));
  const part = (label, unit, tagged, r, reviewKey, outsideIsSignal) => {
    if (!tagged) { lines.push(`  ℹ️  ${label}: 原頁無候選`); return; }
    if (!r) { lines.push(`  ⚠️  ${label}: 標了 ${tagged} ${unit}但沒有比對結果`); review.push(`${reviewKey}-tag-lost x${tagged}`); return; }
    const lost = Math.max(0, tagged - (r.tagged || 0));
    const dropped = (r.dropped || []).length;
    const outside = r.outside || 0;
    const counts = `卡片內可見 ${r.insideVisible || 0}／卡片外 ${outside}／被藏 ${dropped}${lost ? `／標記不見 ${lost}` : ''}（toggle 前標了 ${tagged} ${unit}）`;
    const outsideBad = outsideIsSignal && outside >= 3 && outside / Math.max(1, r.tagged) >= 0.3;
    if (lost) review.push(`${reviewKey}-tag-lost x${lost}`);
    if (outsideBad) review.push(`${reviewKey}-outside-card x${outside}/${r.tagged}`);
    if (dropped || lost || outsideBad) lines.push(`  ⚠️  ${label}: ${counts}${outsideBad ? '——卡片外的比例偏高，可能是主文容器選小了（留言沒被濾掉也會這樣，看截圖）' : ''}`);
    else if (outside) lines.push(`  ✅ ${label}: ${counts}`);
    else lines.push(`  ✅ ${label}: ${r.insideVisible || 0} ${unit}全在卡片內且可見`);
  };
  part('長段落', '塊', num(before.prose), after.prose, 'prose', true);
  part('內文圖', '張', num(before.figures), after.figures, 'figure', false);
  const bTagged = num(before.byline);
  if (!bTagged) lines.push('  ℹ️  byline: 無 JSON-LD/meta 作者+日期基準或無 masthead 錨，跳過');
  else {
    const b = after.byline;
    const found = b ? (b.author.tagged + b.date.tagged) : 0;
    const lost = Math.max(0, bTagged - found);
    if (lost) review.push(`byline-tag-lost x${lost}`);
    if (!b || !found) lines.push(`  ⚠️  byline: toggle 前標了 ${bTagged} 個 carrier，toggle 後一個都找不到（節點被換掉？）——沒驗到`);
    else if (b.missing) {
      const what = [b.authorDropped && '作者', b.dateDropped && '日期'].filter(Boolean).join('+');
      lines.push(`  ⚠️  byline 缺失: ${what}被 cleaner 整塊砍（masthead carrier 全 hide）`);
    } else {
      lines.push(`  ${lost ? '⚠️ ' : '✅'} byline: 作者/日期 carrier 存活（author ${b.author.dropped}/${b.author.tagged} hide, date ${b.date.dropped}/${b.date.tagged} hide${lost ? `；另有 ${lost} 個標記不見` : ''}）`);
    }
  }
  return { lines, review, warn: lines.filter((l) => l.includes('⚠️')).length };
}

// audit 結果裡帶 error 的（多半是 { error: 'no article' }＝量的當下閱讀模式已經不在了）。
// 2026-12-26 review R11b-04：原本 debug-harness 把這種結果印成 ✅、page rounds 的判定段完全不看 .error
//（帶著 narrow:false 這類預設值當成通過，或在 .warnings.length 丟 TypeError）。回 ['residual.delayed: no article', …]
function findAuditErrors(audit, prefix, depth) {
  const out = [];
  if (!audit || typeof audit !== 'object' || Array.isArray(audit) || (depth || 0) > 3) return out;
  for (const k of Object.keys(audit)) {
    const v = audit[k];
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const name = prefix ? `${prefix}.${k}` : k;
    if (typeof v.error === 'string' && v.error) out.push(`${name}: ${v.error}`);
    else out.push(...findAuditErrors(v, name, (depth || 0) + 1));
  }
  return out;
}

// Shinkansen 載入路徑解析（2026-09-17）。Shinkansen 2026-09-11 起把 debug bridge 的
// 所有 action（含 harness 用的 TRANSLATE_ENGINE）gate 在「dev tail 四段版本」build
// 才啟用，商店版（三段）一律回 `disabled in release build (dev tail only)`。
// Shinkansen working tree 在非動工期間就是三段版本 → JRead 的 --translate-first
// 與 page rounds 翻譯輪整個變成「觸發失敗但 harness 照跑」的偽驗收（翻譯元素數
// 0，audit 全跑在英文 DOM 上）。這裡在 harness 端自救：manifest 是三段版本時把
// 整個 extension 目錄複製到快取目錄、version 補 `.1` dev tail 後回傳副本路徑；
// 已是四段版本就直接回傳原路徑。副本每次呼叫都重建（22M 複製 < 1s），保證
// 跟 Shinkansen working tree 同步，不會用到舊 code。**不動 Shinkansen repo 本身**。
// 呼叫端（debug-harness / page-rounds-harness）共用這一份，避免兩支 drift。
function resolveShinkansenExtPath(srcDir, opts = {}) {
  const fs = require('fs');
  const os = require('os');
  const log = opts.log || console.log;
  const manifestPath = path.join(srcDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return srcDir;
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch (_) { return srcDir; }
  const version = String(manifest.version || '');
  if (version.split('.').length >= 4) return srcDir; // 已是 dev tail
  // 2026-11-20：副本每次重建（先刪再複製），兩條翻譯輪同時跑會互刪對方正在載入的
  // 副本。並行時各自設環境變數 JREAD_SHINKANSEN_CACHE 指到不同目錄。
  const cacheDir = opts.cacheDir || process.env.JREAD_SHINKANSEN_CACHE
    || path.join(os.homedir(), '.jread-debug', 'shinkansen-devtail');
  fs.rmSync(cacheDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(cacheDir), { recursive: true });
  fs.cpSync(srcDir, cacheDir, {
    recursive: true,
    filter: (src) => !/(^|\/)(node_modules|\.git|test|tests)(\/|$)/.test(src)
  });
  const devVersion = version + '.1';
  manifest.version = devVersion;
  fs.writeFileSync(path.join(cacheDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  log(`shinkansen: 商店版 ${version} 的 debug bridge 不啟用，改載 dev tail 副本 ${devVersion}（${cacheDir}）`);
  return cacheDir;
}

// ---- HTML 快照回放（--html <檔案|fetch>，2026-11-01）---------------------------
// 擋 headless 的站（Client Challenge / Cloudflare「Just a moment」）：主文件改由
// Playwright 攔截、回放一份 HTML 快照；子資源（script / CSS / 圖片 / 字型 / XHR）同樣
// 常被 headless 偵測擋（回 challenge HTML、200 但破圖 / `Unexpected token '<'`）→ 一律
// 改用桌面 UA 經 Node 端抓（wikiHow 實測：只改圖片時站方 JS 全拿到 challenge 頁）。
// 快照來源：
//   - `fetch`：Node 端用桌面 UA 直接抓（wikiHow / autocar 實測可行）
//   - 檔案路徑：Node 端也被擋時（Stack Exchange 全站連 curl 都 403），請 Jimmy 在
//     Chrome 按 Cmd+S 存「網頁，僅限 HTML」——存的是伺服器原始碼，頁面有沒有被翻譯
//     都沒差
// 訊號層次：回放驗的是「這份 HTML + 站方 JS 在 Chromium 跑起來」的結果。站方 JS 若依
// 賴 cookie / 驗證後才載入的內容（晚注入的 widget），回放頁可能比真機少——與真機
// 對不上時仍要上 cage。
const SNAPSHOT_DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const BOT_CHALLENGE_TITLE_RE = /^(just a moment|client challenge|attention required|access denied|verifying you are human|please wait|let'?s confirm you are human)/i;

// 頁面上的 bot challenge / 封鎖頁標記（page-rounds-harness 在 toggle 前與 reader 未啟動時比對
// title + innerText 前 3000 字，lowercase）。用高特異性片語——bare 'cloudflare' 不行，談
// Cloudflare 的文章會誤中。
// 2026-11-20：autocar 改用 AWS WAF 驗證頁（標題「Let's confirm you are human」），而且依瀏覽器
// 語系顯示——harness 是中文語系，畫面文字是簡體「在继续操作之前，请完成安全检查。此步骤将验证
// 您不是机器人」，英文與繁體標記都沒命中，整頁 185 字的驗證頁被判 pass。語系版本各補一條
const BLOCK_PAGE_MARKERS = [
  'just a moment', 'checking your browser', 'verify you are human',
  'you have been blocked', 'attention required', 'access denied',
  'enable javascript and cookies', 'pardon our interruption',
  'cloudflare ray id', 'performance & security by cloudflare',
  // CloudFront CDN 403 錯誤頁（engadget 2026-08-03 實測：被當一般頁跑出
  // reader-mode-inactive 假 FAIL）——兩句都是 CloudFront 錯誤頁固定文案
  'generated by cloudfront', 'the request could not be satisfied',
  '請完成驗證', '安全驗證',
  // AWS WAF 驗證頁（英文／簡體／繁體）
  "let's confirm you are human", 'complete the security check before continuing',
  '请完成安全检查', '請完成安全檢查', '验证您不是机器人', '驗證您不是機器人'
];
function matchBlockMarkers(text) {
  const t = String(text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
  return BLOCK_PAGE_MARKERS.filter((m) => t.includes(m));
}

// 純函式：HTML 是不是 bot 驗證頁（看 <title>）
// 沒有標題的頁面：驗證頁通常是一個幾乎沒有內文的空殼，所以「沒標題＋內文很少」才算。
// 電子報的網頁版（email HTML）常常沒有 <title> 或留空，但有幾千字內文（trk.wsj.com/view 實測
// 7K 字），原本一律當成驗證頁、收不進語料庫
const UNTITLED_REAL_PAGE_MIN_TEXT = 1500;
function looksLikeBotChallengeHtml(html) {
  const src = html || '';
  const m = /<title[^>]*>([^<]*)<\/title>/i.exec(src);
  const title = m ? m[1].trim() : '';
  if (title) return BOT_CHALLENGE_TITLE_RE.test(title);
  const text = src.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
  return text.length < UNTITLED_REAL_PAGE_MIN_TEXT;
}

async function fetchHtmlSnapshot(url) {
  const res = await fetch(url, { headers: {
    'user-agent': SNAPSHOT_DESKTOP_UA, 'accept': 'text/html', 'accept-language': 'en-US,en;q=0.9'
  }, redirect: 'follow' });
  const body = await res.text();
  if (!res.ok || looksLikeBotChallengeHtml(body)) {
    throw new Error(`--html fetch 被擋（HTTP ${res.status}）。請 Jimmy 在 Chrome 開該頁按 Cmd+S 存「網頁，僅限 HTML」，改用 --html <檔案路徑>`);
  }
  return body;
}

// source：'fetch' 或檔案路徑。回傳實際使用的 HTML 長度（log 用）
async function installHtmlSnapshotReplay(page, url, source) {
  const fs = require('fs');
  const body = source === 'fetch' ? await fetchHtmlSnapshot(url) : fs.readFileSync(source, 'utf8');
  if (looksLikeBotChallengeHtml(body)) throw new Error('--html 快照本身是 bot 驗證頁，請重存一份');
  const target = url.split('#')[0];
  await page.route(u => u.href.split('#')[0] === target,
    r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
  await page.route(() => true, async r => {
    if (r.request().resourceType() === 'document') return r.fallback();
    try {
      const resp = await r.fetch({ headers: { ...r.request().headers(), 'user-agent': SNAPSHOT_DESKTOP_UA } });
      return r.fulfill({ response: resp });
    } catch { return r.fallback(); }
  });
  return body.length;
}

// page rounds 原文輪與翻譯輪的 verdict 合併（純函式）。回傳 { verdict, line }，line 是
// batch-page-rounds.sh 讀的那行 `VERDICT: <verdict> (...)`（它只取第二欄）。
//   translated：翻譯輪的 verdict（pass / review / blocked / failed / error）
//   skipped：翻譯輪沒跑的原因（'no-shinkansen' / 'no-auto-translate'），有值時忽略 translated
// 翻譯輪沒跑＝沒驗到，合併結果至少是 review（2026-12-03 review G-13）：原本第二欄照舊印
// 原文輪的 pass，批次腳本就把這一站計為 PASS、輸出與進度檔都看不出翻譯輪沒跑。
const ROUND_VERDICT_RANK = { pass: 0, review: 1, blocked: 2, failed: 3, error: 4 };
function mergeRoundVerdicts({ original, translated, skipped } = {}) {
  const worse = (a, b) => (ROUND_VERDICT_RANK[b] > ROUND_VERDICT_RANK[a] ? b : a);
  if (skipped) {
    const verdict = worse(original, 'review');
    return { verdict, line: `VERDICT: ${verdict} (original=${original}, translated=skipped:${skipped})` };
  }
  const verdict = worse(original, translated);
  return { verdict, line: `VERDICT: ${verdict} (original=${original}, translated=${translated})` };
}

module.exports = {
  mergeRoundVerdicts,
  looksLikeBotChallengeHtml,
  BLOCK_PAGE_MARKERS,
  matchBlockMarkers,
  installHtmlSnapshotReplay,
  resolveShinkansenExtPath,
  pageLooksChinese,
  runLangDetect,
  triggerShinkansenTranslate,
  translateRoundProblem,
  judgeTagAudits,
  findAuditErrors,
  NOISE_AUDIT_KEYWORDS,
  NOISE_KEYWORDS_STRICT,
  NOISE_KEYWORDS_CONTEXTUAL,
  NOISE_KEYWORD_TIERS,
  ZH_SIMP_TRAD_PAIRS,
  CFIG_NOISE_TOKENS,
  pageFns,
  runResidualText,
  runResidualLinks,
  buildCleanerSentenceLinkSource,
  runOutsideArticle,
  runGapAudit,
  verifyCoveredGapsByPixels,
  pngDominantColorRatio,
  runContrastAudit,
  runContentWidthAudit,
  runBodyWidthAudit,
  runOverflowAudit,
  runTextImageOverlapAudit,
  runNarrowTextAudit,
  runFigcaptionAudit,
  runTailAudit,
  runContentStats,
  captureOriginalHeroImages,
  collectOriginalTextStats,
  runHeroImageAudit,
  tagOriginalContentFigures,
  runDroppedFigureAudit,
  tagOriginalLongProse,
  runDroppedProseAudit,
  runTitlePresenceAudit,
  tagOriginalTitle,
  tagOriginalByline,
  runDroppedBylineAudit,
  waitForReaderImagesLoaded,
  takePagedScreenshots,
  takePageFlipScreenshots,
  shotIndices,
  waitSettingsInitialized,
  setThemeAndVerify
};
