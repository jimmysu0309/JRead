// JRead — 雜訊隱藏
// 規則來源：SPEC.md「雜訊隱藏規則」章節。
// i18n-ignore-file：本檔的中文全是比對網頁用的關鍵字（訂閱、作者、發佈日期…），不是介面文字，不翻譯
// 所有規則皆為 DOM / CSS 結構特徵通則，不綁站點 hostname 或特定 class。
// 站點特判一律放 site-overrides/，不得混入此檔。
(function () {
  'use strict';

  const NS = window.__JRead;
  if (!NS) return;

  // ---- 連結目的地規則表（2026-11-15 review A-13 / A-09）-------------------
  // 這兩張表描述的是「連結指向哪一類端點」，不是「目前在哪個站」——性質同
  // KNOWN_MEDIA_EMBED_URL_PARTS 白名單，不屬於硬規則 3 的站點特判（站點特判一律在
  // site-overrides.js）。要加新平台只改表，不往函式體加 if。
  //
  // (1) 平台「追蹤 / 偏好來源」端點（isPlatformFollowHref 用）。host 去掉 www. 後
  //     完全相等、且 pathname 命中 path。
  const PLATFORM_FOLLOW_HREF_RULES = [
    { host: 'profile.google.com', path: /^\/@/ },               // Google Discover 追蹤頁
    { host: 'google.com', path: /^\/preferences\/source/ },     // 偏好來源設定
    { host: 'news.google.com', path: /^\/publications\// },     // Google 新聞追蹤
  ];
  function matchesPlatformFollowUrl(hostname, pathname) {
    const host = String(hostname || '').replace(/^www\./, '');
    const path = String(pathname || '');
    return PLATFORM_FOLLOW_HREF_RULES.some(r => r.host === host && r.path.test(path));
  }
  // (3) 社群平台與創作者平台的 host（review 2026-12-03 A2-07：原本兩條規則各列一份、內容已
  //     不同）。每項是 regex 片段，比對 hostname 結尾（含子網域）。
  //     - SOCIAL_PLATFORM_HOST_PARTS：個人頁就是「社群帳號」的平台——作者名底下的「@帳號」
  //       連結（hideSocialHandleLinks）只認這一組
  //     - CREATOR_PLATFORM_HOST_PARTS：追蹤列另外會出現的短網址、電子報、贊助、聊天室平台
  //       ——文末「追蹤我：YouTube | Substack | Gumroad」那種列（hideTailSocialFollowRows）認兩組
  //       合起來。這一組不進「@帳號」規則：medium.com/@name、name.substack.com 是文章出處，
  //       不是社群帳號
  //     要加新平台只改這兩個陣列。
  const SOCIAL_PLATFORM_HOST_PARTS = [
    'twitter\\.com', 'x\\.com', 'linkedin\\.com', 'instagram\\.com', 'facebook\\.com',
    'threads\\.(?:net|com)', 'bsky\\.app', 'tiktok\\.com', 'youtube\\.com', 'mastodon\\.[a-z]+',
  ];
  const CREATOR_PLATFORM_HOST_PARTS = [
    'youtu\\.be', 'substack\\.com', 'patreon\\.com', 'gumroad\\.com', 'ko-fi\\.com',
    'buymeacoffee\\.com', 'twitch\\.tv', 'pinterest\\.com', 't\\.me', 'discord\\.(?:gg|com)', 'medium\\.com',
  ];
  const buildHostSuffixRe = (parts) => new RegExp('(?:^|\\.)(?:' + parts.join('|') + ')$', 'i');
  // (2) 共用主機平台：子網域各是不同作者的站（foo.substack.com 與 bar.substack.com
  //     沒有關係），「主網域品牌段相同＝同一家媒體」在這裡不成立。urlIsSameSiteArticle
  //     的 brand 政策遇到任一端落在這些尾碼下，就退回 hostname 完全相等。
  const SHARED_HOST_PLATFORM_SUFFIXES = [
    'substack.com', 'medium.com', 'wordpress.com', 'blogspot.com', 'tumblr.com',
    'github.io', 'gitlab.io', 'netlify.app', 'vercel.app', 'pages.dev', 'web.app',
    'ghost.io', 'beehiiv.com', 'hashnode.dev', 'neocities.org', 'notion.site',
    'wixsite.com', 'weebly.com', 'typepad.com', 'livejournal.com',
    'hatenablog.com', 'pixnet.net', 'fc2.com',
  ];
  function isSharedHostPlatformHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return SHARED_HOST_PLATFORM_SUFFIXES.some(sfx => host === sfx || host.endsWith('.' + sfx));
  }

  // ---- Keyword 名單（主文內雜訊 heuristic） -----------------------------
  // 邊界檢查：class/id 通常是 kebab-case 或 snake_case，用非字母數字作邊界，
  // 避免 sharepoint / headset 這類誤殺。
  // 跨 CMS 命名慣例的雜訊 class/id keyword 名單。每組為語意 family：
  //   paywall / subscribe / newsletter / signup：訂閱 / 付費牆
  //   promo / promotion / advertisement / sponsor(ed) / cta / call-to-action：廣告 / 贊助
  //     - sponsored（形容詞，覆蓋 sponsored-content 類）+ sponsor（動詞詞根，
  //       覆蓋 udn `.sponsor-ads` / `.sponsor-links` 類——實測）
  //   related-(articles|news|posts|stories)：相關閱讀 section family
  //   more-(news|stories|posts|articles)：「延伸閱讀」section family（udn
  //     `section.more-news` 實測，跨聯合 / 中時 / 各種新聞 CMS 的慣例命名）
  //   recommend(ed) / read-more：推薦 / 更多（popIn / dable / Taboola widget 命名）
  //   taboola：Taboola 第三方推薦 widget 的 id / class 前綴
  //     （`taboola-below-article-thumbnails` 等跨站 embed 命名）
  //   share / social：分享按鈕
  //   comment(s) / discuss(ion) / disqus：留言 / 討論（udn `.discuss-board`
  //     實測——`discussion` 名詞不 match `discuss-board`；加 `discuss` 動詞
  //     詞根覆蓋 board / form 類 CMS module）
  //   article-sidebar / sidebar-(wrapper|column|content|widget|primary|secondary)：
  //     CMS 慣例 article 內 sidebar wrapper 命名。twz.com 實測 sidebar 是
  //     `<aside id="article-sidebar" class="article-sidebar pb-5">`，包在
  //     `<div class="featured-template-sidebar-wrapper article-sidebar-wrapper">`
  //     內，跟主文 paywall wrapper 是 flex-row siblings。既有
  //     hideInsideArticleSidebarColumns 條件 B（aside tag + rectH > 400）只
  //     檢查 direct child，aside 在 sibling div wrapper 內漏網；條件 A
  //     （linkDensity > 0.5）也因 sidebar 內 11 個 a 累計 textContent 不及
  //     描述文字 0.5 比值漏網。直接靠 class token 命中比 layout 啟發式穩。
  //     不裸用 `sidebar` token——會誤殺 `sidebar-icon` / `sidebar-toggle` /
  //     `mobile-sidebar-button` 等明顯非 sidebar 的 button class。只用明確
  //     語意的 alternation（CMS / WordPress / news 站慣例命名）。
  // alternation 順序不影響：regex 會依 boundary `(^|[^a-z0-9])...([^a-z0-9]|$)`
  // 逐一 try。動詞詞根不會誤殺既有的形容詞 `recommended` / `sponsored` /
  // `discussion`——後者各自有自己的 alternation 先行。
  // `newsletter[\w-]*`（v0.7.25 techbang 修法）：原本 `newsletter` 要求後綴 word
  // boundary，對 techbang 的 `<div class="newsletter2in1">` 失效——`newsletter2in1`
  // 中 `newsletter` 後面接 `2`（數字），boundary `[^a-z0-9]|$` 要求非字母數字
  // 或字串結束都不滿足。改成 `newsletter` 後接任意 word 字元（含數字 / 連字元），
  // 配合外層的 `[^a-z0-9]|$` boundary 對整個匹配 token 的末尾做檢查——能吃
  // `newsletter` / `newsletter2in1` / `newsletter-form` / `newsletterBox` 等所有
  // 以 `newsletter` 開頭的 class 變體。
  // v0.7.85：對標業界開源專案（Mozilla Readability / Postlight Parser /
  // Unclutter / EasyList / uBlock）的 noise keyword 最佳實踐補強。新加 token
  // 都已過 word-boundary 安全評估（不誤殺主文常見 class）。完整研究紀錄
  // 與來源見 docs/NOISE_KEYWORD_RESEARCH.md（不存在則待後續補檔）。
  // 加入分類（按來源）：
  //   - 品牌/服務名（零誤殺，命中即必然雜訊）：
  //       addthis, sharedaddy, ai2html, sociable, dianomi, adsense, adslot,
  //       onesignal, intercom, printfriendly, instapaper_ignore, blogger-labels,
  //       smartfeed, mpu
  //   - 廣告/付費牆變體：advert, adbox, adhesion, metered, interstitial, takeover
  //   - 留言/社群：replies, remark, shoutbox, respond, composer, combx
  //   - 結構雜訊：supplemental, cover-wrap, entry-unrelated, crumb (補
  //       breadcrumb 變體), recirc, nag, backdrop, topbar, announcement,
  //       popover, drawer, loader, contact, shopping, plea
  //   - 「相關文章 / 推薦」變體：next-article, latest-posts, mostread, most-read
  //   - 導覽 / 站點結構：menu（navigation menu container，跨 CMS 慣例命名
  //       main-menu / nav-menu / mobile-menu / menu-bar 等；word boundary
  //       防止 menuitem 誤命中）
  // 刻意不加（誤殺風險）：gate (太短/tailgate)、wall (firewall)、media、
  //   meta、info、tags、widget 單字、scroll 單字、disclaimer、dialog、
  //   alert、prompt、commercial、tease、splash、bookmark、tools、legends、
  //   dateline (主文署名)、marketing (主題詞會誤命)、aux、yom-remote (站特定)
  // v0.8.18 C4：原本 NOISE_KEYWORD_RE / STRONG_NOISE_KEYWORD_RE 是兩條 ~1.5K
  // 字元的手寫單行 regex，strong set 的 token 全是 noise set 的子集、靠人工
  // 抄第二份維護——一邊加 token 另一邊忘了同步就 drift（v0.7.184 udn
  // related-news 殘留就是漏抄 strong 的後果）。改成單一 token 名單
  // NOISE_TOKEN_DEFS（每筆 `{ t, strong? }`）：NOISE set 用全部 token、STRONG
  // set 由 `strong:true` 的子集**衍生**，build-time 用 buildKeywordRe 組正則。
  // 兩 set 永遠同源，結構上不可能 drift。token 片段（含 `newsletter[\w-]*`
  // 等帶 quantifier 的）原樣保留，buildKeywordRe 套回原本的邊界 wrapper
  // `(^|[^a-z0-9])(...)([^a-z0-9]|$)` + `/i`——產出與舊 literal 逐字相等的
  // NOISE source（tools/probe-c4-noise-tokens.js 驗過 byte-identical）。
  // review 2026-12-03 A1-08（Jimmy 裁定：留在 cleaner、收成一張表）：「站方自我聲明非內容」的 class 字樣。
  // 原本手抄三處（NOISE_TOKEN_DEFS、DECLARED_CHROME_RE、DECLARED_CHROME_PREFILTER_SEL），加一個模板名
  // 要改三個地方；現在三處都由這張表產生。pre＝querySelectorAll 先篩用的 class 片段
  //（先篩是子字串比對，寧可寬；真正的判定在 DECLARED_CHROME_RE）。各字樣的來歷見 NOISE_TOKEN_DEFS 裡的註解
  const DECLARED_CHROME_TOKENS = [
    { t: 'noprint', pre: 'print' },
    { t: 'print[-_]?hide', strong: true, pre: 'print' }, { t: 'hidden?[-_]?print', strong: true, pre: 'print' },
    { t: 'navbox', strong: true, pre: 'navbox' },
    { t: 'sistersitebox', strong: true, pre: 'sister' }, { t: 'sister-?project', strong: true, pre: 'sister' },
    { t: 'ambox', strong: true, pre: 'ambox' }, { t: 'asbox', strong: true, pre: 'asbox' }
  ];
  function declaredChromeDefs(...names) {
    return names.map((n) => {
      const d = DECLARED_CHROME_TOKENS.find((x) => x.t === n);
      if (!d) throw new Error('DECLARED_CHROME_TOKENS 沒有 ' + n);
      return d.strong ? { t: d.t, strong: true } : { t: d.t };
    });
  }
  const NOISE_TOKEN_DEFS = [
    { t: 'paywall' }, { t: 'subscribe' }, { t: 'subscription' }, { t: 'newsletter[\\w-]*' },
    // v1.6.31 culpium（Substack）實測：文末訂閱 widget wrapper
    // `subscription-widget-wrap` > `subscription-widget` 內含一段 113 chars 的招攬
    // 文案 p（「Join Fortune 500 CEOs, investment professionals, …. Subscribe now.」）
    // → 觸發 wrapperContainsMainContentP 的「>= 100 chars 單一 p」guard，bare
    // `subscription` weak token 命中卻被誤豁免殘留。與 related-* / more-* / discuss
    // 家族同因（widget 招攬 p 過長誤觸內容保護）——「subscription widget」定義上就是
    // 訂閱元件、絕非主文容器，標 strong 跳過內容保護 guard。通用（任何 subscription-
    // widget 命名的站都清，非 hostname 特判）。
    { t: 'subscription[-_]?widget', strong: true },
    { t: 'signup' }, { t: 'sign-up' }, { t: 'signin' }, { t: 'sign-in' }, { t: 'login' }, { t: 'register' },
    { t: 'promo' }, { t: 'promotion' }, { t: 'promote' },
    { t: 'advertisement' }, { t: 'advert' }, { t: 'adbox' }, { t: 'adsense' }, { t: 'adslot' },
    { t: 'adhesion' }, { t: 'metered' }, { t: 'interstitial' }, { t: 'takeover' },
    { t: 'sponsored' }, { t: 'sponsor' }, { t: 'donation' }, { t: 'donate' },
    // v0.8.88 mirrormedia 實測：文末「支持鏡週刊／小額贊助／贊助本文／每期 $35
    // 元」募款 banner，wrapper class `support-mirrormedia-banner__Container`。
    // bare `donate` token 只命中內部 `donate-link` anchor（被個別 hide）、整塊
    // banner 容器（含「支持鏡週刊」標題 + 募款描述 p）因容器 class 無 noise
    // token 而殘留。「support/donate/membership … banner」是募款／會員制媒體跨站
    // 慣例命名（Guardian「Support the Guardian」/ Wikipedia「Support Wikipedia」
    // 同型），主文 wrapper 絕不會這樣命名；中間 `{0,2}` 容許品牌名 / 描述詞 infix
    //（support-mirrormedia-banner），不綁站點。
    { t: '(?:support|donate|donation|membership|pledge|patreon|contribut\\w*)[-_](?:[a-z]+[-_]){0,2}banner' },
    { t: 'call-to-action' }, { t: 'cta' }, { t: 'callout' },
    // v0.8.112：補 `block` 變體——womany 文末塔羅 app 跨宣傳 banner 是
    // `<a class="related-block" href="/redirects/...">`（圖片式廣告），`related[-_]?block`
    // 是 CMS「相關/推薦內容區塊」通用命名（boundary 後置 → 不誤中 related-blockquote）。
    // v1.7.26 NYT 實測：補 `links?` 變體——文中 lazy 注入的相關報導卡群
    // `<div class="related-links-block ...">`（data-testid="RelatedLinksBlock"），
    // 原 alternation 無 links → `related-block` 因中間隔 `links-` 也不命中。
    // `related-links` 是 CMS「相關連結區塊」通用命名，非站點特判。
    { t: 'related[-_]?(?:articles?|news|posts|stories|content|block|links?)', strong: true },
    // v0.8.44 eettaiwan 實測：CMS 也用名詞在前的反序命名（`post-related` /
    // `article-related`），原 token 只涵蓋 `related-posts` 順序 → 漏網。
    { t: '(?:posts?|articles?|news|stor(?:y|ies))[-_]related', strong: true },
    { t: 'more[-_]?(?:news|stories|posts|articles?)', strong: true },
    // v0.8.44：`tags-list`（複數）變體——eettaiwan 文末 tag 列 class 用複數，
    // 原 `tag[-_]?list` 不命中（`tag` 後接 `s` 非邊界）。
    { t: 'hash[-_]?tag' }, { t: 'tags?[-_]?list' },
    { t: 'premium[-_]?(?:widget|content|trial|banner|box)' },
    // v0.8.45 chinatimes 實測：圖說下方「字級設定：」原站字級調整 UI 殘留
    // （DIV.font-size-setting < DIV.article-function）。CMS 慣例命名通則，
    // 不綁站點。
    { t: 'font-?size-?(?:setting|switcher|control|adjuster?)' },
    { t: 'article-function' },
    // v0.8.45 businessweekly 實測：文末「商周大調查」投票 widget 殘留
    // （DIV.investigate < DIV.bwvoteModulev1，y=1640 IMG↔IMG 207px gap
    // 來源）。investigate（調查 widget）與 vote-module 系都是互動投票
    // 模組的慣例命名；investigative（調查報導）因 token 邊界不會誤命中。
    { t: 'investigate' }, { t: 'vote[-_]?(?:module|widget|box|panel|section)' },
    // v0.8.48 dev.to 實測：`billboard` 是業界廣告位慣例命名（Google ad size
    // 名稱 billboard 970×250；dev.to `body-billboard-container` / `js-billboard`）。
    // strong：廣告文案常含 100+ chars 長 p，普通 path 會被主文 guard 誤豁免；
    // 主文 wrapper 絕不會命名 billboard。
    { t: 'billboard', strong: true },
    // v0.8.48 theregister 實測：「MORE CONTEXT」相關文章列 wrapper class
    // `articleList`（lowercase 後 articlelist）。article-list 系 = 文章列表
    // 容器，出現在單篇文章內必為相關推薦列，跨 CMS 慣例命名（對齊既有
    // postlisting / post-listing）。
    { t: 'article[-_]?list(?:ing)?s?' },
    { t: 'next-article', strong: true }, { t: 'latest-posts', strong: true },
    { t: 'mostread', strong: true }, { t: 'most-read', strong: true },
    { t: 'recommended', strong: true }, { t: 'recommend', strong: true }, { t: 'recommendation', strong: true },
    { t: 'read-more', strong: true }, { t: 'read-next', strong: true }, { t: 'up-next', strong: true },
    { t: 'recirc', strong: true }, { t: 'smartfeed', strong: true }, { t: 'taboola', strong: true },
    { t: 'trc_[a-z_]+' }, { t: 'outbrain', strong: true }, { t: 'zergnet', strong: true },
    { t: 'revcontent', strong: true }, { t: 'popin', strong: true }, { t: 'dianomi', strong: true },
    // v1.6.11 chinatimes 實測：文末「Prism intelligence」AI 推薦 widget
    //（DIV#prism-widget-container，含「您的專屬推薦：深度解析」+ AI Q&A ↗ 連結）殘留。
    // 「Prism」是中時的 AI 推薦 widget 產品名，與上方 taboola / outbrain / popin /
    // dianomi 同屬「第三方推薦 widget 產品名 token」慣例——比對的是 widget 產品的
    // 容器命名（prism-widget-*），非站點 hostname 特判。必帶 `-widget` 後綴：
    // 裸 `prism` 會誤中 PrismJS 語法高亮的 `prism` / `language-* prism` code class。
    { t: 'prism-widget', strong: true },
    { t: 'addthis', strong: true }, { t: 'sharedaddy', strong: true },
    { t: 'sociable' }, { t: 'ai2html' }, { t: 'onesignal' }, { t: 'intercom' },
    { t: 'printfriendly' }, { t: 'instapaper_ignore' }, { t: 'blogger-labels' }, { t: 'mpu' },
    // v1.6.18：文章朗讀（TTS）廠商品牌名——「聆聽本文」音訊播放器 / 促銷提示。
    // Fox News 實測：`<div class="beyondwords-wrapper">`（含直排「NEW」badge +「You can
    // now listen to Fox News articles!」促銷）+ `.beyondwords-player`（播放器）+
    // `<script class="beyondwords">`，`beyondwords` 廠商名命中即整組清（Jimmy 2026-07-08
    // 譯後截圖回報「新功能／您現在可以聆聽…」）。beyondwords / trinity-audio / speechkit
    // 是文章朗讀 TTS 業界品牌名（同 taboola / disqus / addthis 的零誤殺 brand token），
    // 閱讀模式不需要「聽文章」widget；標 strong 跳過內容保護 guard（播放器內常含
    // play 按鈕 img / 波形，避免誤觸 containsStandaloneContentImg）。通用（任何用這些
    // 廠商的站都清，非 hostname 特判）。
    { t: 'beyondwords', strong: true }, { t: 'trinity-audio', strong: true }, { t: 'speechkit', strong: true },
    { t: 'share' }, { t: 'social' }, { t: 'social-(?:bar|links|icons|share|media)' },
    { t: 'comment' }, { t: 'comments' }, { t: 'comment-form' },
    // v1.6.17：`discussion` / `discuss` 標 strong——「討論區」widget 的 class 命名
    // （discuss-board / discussion-thread 等）永遠不是主文容器，且結構上常含 emoji
    // picker / 頭像 / 大量使用者留言，會誤觸內容保護 guard → 非 strong 路徑被豁免
    // 殘留。udn `.discuss-board` 實測：內含 6+ 張未載入的 emoji gif（naturalWidth=0）
    // 觸發 containsStandaloneContentImg 的「w<=8 未載入圖保守保護」、整塊留言板存活
    //（Chrome 多半在 clean 時 emoji 已載入不觸發、iOS/慢速時未載入觸發 → 只在 iOS
    // 殘留的 load-timing flaky）。與 related-* / more-* strong 同型（v0.7.184 同因）。
    // 刻意不連 `comment(s)` 一起 strong：`comment`/`comments` token 會出現在「真的
    // 包住多數主文的 wrapper」class（article-with-comments-wrapper 類），須保留 50%
    // 比例 guard 保護，見 content-bearing-noise-guard.spec / noise-token-defs spec。
    { t: 'discussion', strong: true }, { t: 'discuss', strong: true }, { t: 'disqus', strong: true },
    { t: 'livefyre' }, { t: 'hyvor' }, { t: 'replies' }, { t: 'remark' }, { t: 'shoutbox' },
    { t: 'respond' }, { t: 'composer' }, { t: 'combx' },
    { t: 'article-sidebar', strong: true }, { t: 'article[-_]?others?', strong: true },
    { t: 'sidebar-wrapper', strong: true }, { t: 'sidebar-column', strong: true },
    { t: 'sidebar-content', strong: true }, { t: 'sidebar-widget', strong: true },
    { t: 'sidebar-primary', strong: true }, { t: 'sidebar-secondary', strong: true },
    { t: 'supplemental' }, { t: 'cover-wrap' }, { t: 'entry-unrelated' },
    { t: 'breadcrumb' }, { t: 'breadcrumbs' }, { t: 'crumb' },
    // v0.8.45：audio 系 token 放寬分隔符——cw.com.tw 用 BEM 雙底線
    // `audio__player`（「文章語音朗讀」player 文字殘留實測），原 `audio-player`
    // 只認單連字號。[-_]* 同時涵蓋 audio-player / audio__player / audioplayer。
    // v0.8.61 theatlantic 實測：「Listen to this article」TTS 播放器 wrapper
    // 為 CSS module camelCase 連寫 `ArticleAudio_root`（article 與 audio 間無
    // 分隔符），原 `article[-_]+audio` 要求至少一個分隔符 → 漏網；該 widget
    // 內含一張與 hero 同源的 80×80 縮圖，被 styler 放大成滿版 → 重複 hero。
    // 放寬為 [-_]* 同時涵蓋 articleaudio / article-audio / article_audio，與
    // 上方 audio[-_]*player 同一手法（CMS 命名慣例通則，非站點特判）。
    // v1.5.28 NPR 實測：主文前的音訊播放器 wrapper class `audio-module`
    // （Listen 鈕 + 「2-Minute Listen」時長 + queue + Transcript/download/embed
    // 工具列）——閱讀模式是雜訊、真實 Chrome 會撐開播放器造成大片空白 +
    // 殘留 Transcript 連結。`module` 是 CMS 對 widget 區塊的通用命名，配 audio
    // 前綴即音訊播放器模組，與下方 audio-player/widget 同 family（非站點特判）。
    { t: 'audio[-_]*player' }, { t: 'audio[-_]*widget' }, { t: 'audio[-_]*module' }, { t: 'article[-_]*audio' },
    { t: 'controls' }, { t: 'partner' },
    { t: 'postlisting' }, { t: 'post-listing' }, { t: 'thread' }, { t: 'threads' },
    { t: 'reposted' }, { t: 'repost' }, { t: 'follow' }, { t: 'follow-us' }, { t: 'following' },
    { t: 'cookie-(?:banner|notice|consent|bar|message)' }, { t: 'gdpr' }, { t: 'consent' },
    { t: 'privacy-(?:banner|notice)' }, { t: 'email-(?:signup|capture|subscribe)' },
    { t: 'pagination' }, { t: 'page-nav' }, { t: 'pager' }, { t: 'page-navigation' },
    { t: 'author-(?:bio|card|info|box|meta|widget)' }, { t: 'about-(?:author|the-author)' },
    // v0.8.48 zh.wikipedia 實測：語言切換 DIV.vector-dropdown（checkbox-hack
    // disclosure widget）殘留。dropdown 是跨框架 UI chrome 慣例命名（Vector /
    // Bootstrap dropdown-menu / 各 CMS nav dropdown），主文內容不會這樣命名。
    { t: 'dropdown' },
    // v0.8.48：noprint = MediaWiki 與多數 CMS 的「列印時不顯示」語意標記
    // （zh.wikipedia #siteSub 站台標語實測殘留）。閱讀模式語意 ≈ 列印視圖，
    // 站方自己標 noprint 的元素必然非內容。
    ...declaredChromeDefs('noprint'),
    // v1.7.26 NYT 實測：`printHide` / `hidden-print` = noprint 的 camelCase /
    // Bootstrap 慣例變體（emotion 合成 class `css-8tdf5q-printHide-guideContainerClass`
    // 的「Explore Our Coverage of X」文末連結包、`css-1smpwg-printHide` 的
    // 「See more on:」tag 列、`StyledRelatedLinks-printHide` 相關報導卡群）。
    // 語意同 noprint：站方自標「列印時隱藏」＝自我聲明非內容。標 strong 是因為
    // 這類連結包內含 100+ chars 編輯摘要 p，會誤觸主文長段 guard 被豁免——
    // 站方既已宣告 print-hide，主文 wrapper 絕不會帶此標記，跳 guard 零誤殺。
    // 注意不可用裸 `print` token：NYT 主文段落 wrapper class 即 `css-8nuh3b-print`。
    ...declaredChromeDefs('print[-_]?hide', 'hidden?[-_]?print'),
    // v2.5.26 MediaWiki 平台（維基百科各語言版、Fandom 與上千個自架 wiki 共用）的
    // 兩種非內文模板，站方自己的列印樣式也把它們藏掉（@media print { .navbox,
    // .sistersitebox { display: none } }，en / zh / th 快照實證）：
    //   navbox —— 文末導覽模板（同系列條目的連結表）。el / hi / ko / th / zh 維基
    //     實測殘留；en 那頁沒殘留只是剛好整節被「External links」標題規則帶走
    //   sistersitebox / sisterproject —— 姊妹計畫框（「維基共享資源有相關媒體」）
    // 標 strong：navbox 內常是「·」分隔的超長連結段落（hi 維基單段 700 字），會
    // 觸發主文長段 guard 被豁免；主文容器不會用這些名字。
    ...declaredChromeDefs('navbox', 'sistersitebox', 'sister-?project'),
    // v2.5.28 MediaWiki 的訊息框模板（Jimmy 2026-11-19 裁定：維護告示與保護告示清掉）：
    //   ambox —— 條目訊息框（「本條目存在以下問題」「本節尚待補充」、頁面保護告示）。
    //     zh 頁首、th 頁首與小節、he 文末實測殘留
    //   asbox —— 小作品（stub）告示（「這篇條目尚在草稿階段，您可以協助補充」）
    // 兩者都是寫給編輯者看的，站方自己的列印樣式也藏掉（@media print { .ambox,
    // .asbox … { display: none } }，th / zh 快照實證）。標 strong：多重問題框裡是整段
    // 說明文字（zh 213px 高），會觸發主文長段 guard 被豁免；主文容器不會用這些名字。
    // 姊妹計畫小框的 `mbox-small` 不是這個 token（要整字 ambox / asbox 才算）
    ...declaredChromeDefs('ambox', 'asbox'),
    { t: 'powered[-_]?by' }, { t: 'popup' }, { t: 'popover' }, { t: 'overlay' },
    { t: 'modal-(?:content|dialog|box|wrapper)' }, { t: 'backdrop' }, { t: 'drawer' },
    { t: 'floating-(?:bar|cta|widget)' }, { t: 'sticky-(?:bar|cta|banner|subscribe)' },
    { t: 'topbar' }, { t: 'announcement' }, { t: 'nag' }, { t: 'plea' }, { t: 'contact' },
    { t: 'shopping' }, { t: 'loader' }, { t: 'toast' }, { t: 'snackbar' },
    { t: 'notification-(?:bar|banner)' }, { t: 'marker' },
    { t: 'weixin' }, { t: 'wechat' }, { t: 'weibo' }, { t: 'qrcode' }, { t: 'qr-code' }, { t: 'qrcoode' },
    { t: 'app-?download' }, { t: 'app-?promo' }, { t: 'app-?banner' }, { t: 'appdownload' },
    { t: 'app-?store-?banner' }, { t: 'google[-_]?(?:add|news)' }, { t: 'menu', strong: true }
  ];
  function buildKeywordRe(tokens) {
    return new RegExp('(^|[^a-z0-9])(' + tokens.join('|') + ')([^a-z0-9]|$)', 'i');
  }
  const NOISE_KEYWORD_RE = buildKeywordRe(NOISE_TOKEN_DEFS.map(d => d.t));
  // ad- / -ad 邊界特例（不可直接放進上面 alternation，否則 2 字母太短會大量誤殺）
  const AD_BOUNDARY_RE = /(^|[-_\s])ad([-_\s]|$)/i;

  // camelCase / 連寫 ad 後綴（`lineAd` lowercase 為 `linead`，AD_BOUNDARY_RE 攔
  // 不到——`ad` 前是 `e` 不是邊界字元）。CMS 廣告命名慣例：layout/position/
  // content-type prefix + Ad 後綴（`lineAd` / `articleAd` / `topAd` / `sideAd`
  // / `bannerAd` / `inlineAd` 等），跨 CMS pattern。明確列舉前綴避免誤殺
  // `head` / `load` / `bread` / `glad` 等英文單詞。
  // cna.com.tw 實測：<div class="lineAd"> 廣告 wrapper 高 571px 殘留主文中。
  const AD_SUFFIX_RE = /(line|inline|article|page|main|single|banner|display|video|side|top|bottom|left|right|header|footer|content|sticky|float|wrapper|container|block|widget|module|slot|unit|infinite|leader|skyscraper|rectangle|square|tall|wide|preroll|postroll|midroll)ad(s?)([-_\s\d]|$)/i;

  // 永不隱藏的保留元素 selector（即使命中 keyword 也跳過，避免 Unclutter 把 <summary> 外移的坑）
  const PRESERVE_SEL = 'summary, figure, figcaption, blockquote';

  // Heading 文字 heuristic：跨站點文末列表 / 推薦 / 延伸閱讀 section 的 h2/h3
  // 標題字樣命名極固定（中文新聞站、部落格、Medium 中文化等通用）。SPA
  // 框架站點（LINE Today / Next.js emotion-style hash class）的 class 全無
  // 語意命名、NOISE_KEYWORD_RE 無法命中，只能靠 heading content 匹配。
  // 字詞 family：
  //   延伸閱讀 / 相關新聞 / 相關文章 / 相關報導 / 推薦閱讀 / 推薦文章
  //     （v2.5.3：簡體與「報道」寫法不寫進 regex——比對前先過 foldZhVariants 摺成本表的
  //      台灣寫法，所有家族一次涵蓋；見下方 ZH_SIMP_TRAD_PAIRS）
  //   熱門新聞 / 熱門文章 / 最新消息 / 最新新聞
  //   更多相關 / 更多...文章 / 更多...新聞 / 查看更多 / 看更多
  //   其他人也看 / 你可能也喜歡 / 也許您(會|也會)(感興趣|喜歡)
  //   繼續閱讀（v0.8.95 GQ / Condé Nast 實證：文中 + 文末插播「繼續閱讀：
  //     <相關文章>」inline embed 卡片，rubric 是 <div> 非 heading tag、class
  //     全 styled-components hash。錨定 ^繼續閱讀[：:]?$ 只命中 rubric 本身、
  //     不誤殺正文句中「繼續閱讀」；walk-up 把整張 embed 卡片連坐 hide）
  // 為避免誤殺主文的正當副標題（例如「案情分析」「後續發展」），要求：
  //   - heading text 長度 <= NOISE_HEADING_MAX_LEN（20 chars）
  //   - 命中的是 h2 / h3 / h4（h5/h6 罕用為推薦 section heading）
  // 命中後 hide「heading 所在、articleEl 之下的 direct child 容器」——通常
  // 是 section wrapper，整塊清掉。
  // v2.5.51：站方簡介框標題。NOISE_HEADING_TEXT_RE 結尾的 about 一組是同一份字樣（命中才進得了
  // 標題規則），這支另給 resolveHeadingNoiseTarget 決定「擴到整個簡介框」——兩處要一起改
  //（forcing：v2551-cleaner-residue.spec.js 逐一驗兩支都命中）
  const SITE_ABOUT_HEADING_RE = /^(?:about\s+(?:this\s+(?:site|website|blog)|us)|關於(?:本站|本網站|我們))$/i;
  // v3.7.5：補英文「數字在前」的留言數標題（「2 Comments」「1 Response」），與中文「2 則留言」
  // 對齊——Stack Overflow 原文 1–2 則的留言串留著、翻譯後被藏（Jimmy 2026-11-27 裁定兩邊都藏）
  const NOISE_HEADING_TEXT_RE = /(延伸閱讀|同場加映|相關(?:新聞|文章|報導|行情|議題|貼文|影片|內容)|新聞來源|推薦閱讀|推薦(?:文章|故事|報導|新聞)|最新消息|最新新聞|更多相關|更多來自|更多.{0,4}(文章|新聞|報導)|(全站|編輯|站長|本日|今日)(首選|精選|嚴選)|看更多|查看更多|其他人.{0,3}看|你可能(也|會)?(喜歡|感興趣|想看)|(?:^|的)其他(?:內容|文章|作品)$|也許您?(會|也會)?(感興趣|喜歡)|人氣(精選|點閱榜|排行榜|推薦)|在.{0,6}Google.{0,6}新聞.{0,6}(關注|追蹤)|網友貼文.{0,4}AI|AI.{0,4}(摘要|總結|整理|生成|來回答|回答)|.{0,6}AI摘要|文章標籤|^◤.+◢$|^(?:👉|►|▶|➤|⏩)+$|^字(級|體)(設定|大小)$|想知道更多|繼續看下去|^繼續閱讀[：:]?$|請繼續下滑(閱讀)?|.{2,4}號貼文|^討論區|^(回應|回覆|留言|評論|댓글|コメント)\s*(?:\d+|[（(][^)）]*[)）])?$|^\d+\s*[則條個]?\s*(回應|回覆|留言|評論)$|^我要(登入|留言|分享|看法)|^貼文(\s*\(\d+\))?$|^(熱門|最新)$|^(下一篇|上一篇)$|^(prev(ious)?|next)\s*(article|post|story)?$|^(related|recommended|popular|trending|latest|featured)(\s+\S+){0,3}$|^top\s+stories?$|^most\s+(popular|read|viewed|shared|commented|recent)(\s+\S+){0,2}$|^more\s+(in|from|on|stories|articles|news|posts|like\s+this)(\s+\S+){0,3}$|^you\s+(may|might)\s+(also\s+)?(like|enjoy|be\s+interested)|^read\s+(more|next|also)|^what\s+to\s+read\s+next$|^up\s+next$|^continue\s+reading|^see\s+also|^see\s+more\s+on$|^further\s+reading|editor[‘’']?s[‘’']?\s+picks?|^(sponsored|promoted)\s+(content|stories|posts)|^comments?(\s*\(\d+\))?$|^\d+\s+(comments?|responses?|replies)$|^discussion(\s*\(\d+\))?$|^responses?(\s*\(\d+\))?$|^replies(\s*\(\d+\))?$|^newsletter$|^subscribe$|^follow\s+us|^join\s+us|^sign\s+up$|^support\s+us|^(hot|new|top)$|AI\s+(summary|digest|overview|takeaways?)|^community\s+q\s*&\s*a$|^about\s+(this\s+(site|website|blog)|us)$|^關於(本站|本網站|我們)$)/i;
  const NOISE_HEADING_MAX_LEN = 20;
  // v2.5.3：簡體 / 「報道」寫法摺疊（Jimmy 2026-11-15：其他家族的簡體寫法一次補齊）。
  // NOISE_HEADING_TEXT_RE / EXT 的中文詞全是台灣寫法，簡體站（cn.nytimes.com
  // 「相关报道」）與 Shinkansen 把簡體譯成的「相關報道」都 miss。不逐詞補變體
  //（v2.5.2 只補了「相關」一族、其餘家族照漏），改在比對前把標題文字摺成台灣寫法：
  //   - 逐字：本表「簡→繁」成對列出，只收兩條 regex 用得到的字，且只收「簡體專用
  //     字形」——不收在繁體文裡另有其字的（后 / 里 / 周 / 复 / 干 / 云…），
  //     所以繁體站的標題文字經過摺疊不會變
  //   - 逐詞：報道→報導、回复→回覆（「复」「道」單字有歧義，只認這兩個詞）
  // 摺疊只用於「這段短標題是不是雜訊標題用語」的比對，不改 DOM、不影響長度門檻
  //（一字換一字）。用語層的兩岸差異（视频 / 关注 以外的詞彙差）不在此列。
  // 與 tools/audit-lib.js 的 ZH_SIMP_TRAD_PAIRS 是同一份事實的雙實作（extension 與
  // node 工具無法共用模組）——forcing：noise-heading-zh-fold.spec.js 逐字比對兩份。
  const ZH_SIMP_TRAD_PAIRS = '阅閱读讀场場关關闻聞报報导導议議题題贴貼内內来來荐薦选選严嚴编編辑輯长長会會欢歡兴興许許气氣点點网網总總结結标標签籤级級体體设設继繼续續请請号號讨討论論区區应應评評热熱门門与與动動态態踪蹤订訂电電账帳帐帳丝絲专專页頁现現马馬话話领領击擊获獲抢搶购購买買预預约約参參将將为為优優额額赏賞赞讚连連员員脸臉书書团團们們图圖储儲鸟鳥价價转轉项項检檢举舉记記广廣业業销銷么麼这這个個则則奖獎证證处處载載资資时時叠疊两兩万萬译譯讯訊单單';
  // v2.5.4：摺疊擴到連結 CTA（NOISE_LINK_TEXT_RE / STRICT）、CTA 推廣段落
  //（CTA_PROMO_P_RE）、文中插播（NOISE_INLINE_AD_TEXT_RE）、文中推薦行前綴
  //（INLINE_RELATED_*_PREFIX_RE）——Jimmy 2026-11-15 同意。表補這幾條 regex 用得到
  // 的字；那幾條 regex 原本寫死的簡體字面值（报名 / 关注 / 广告…）撤掉，regex 內
  // 一律只寫台灣寫法。逐詞規則（單字有歧義、只認整個詞；套在逐字摺疊之後）：
  //   報道→報導、回复→回覆（v2.5.3）
  //   轉发→轉發、发布→發佈、发表→發表（「发」是 發 / 髮 兩字的簡體，不進逐字表）
  //   讚助→贊助（「赞」逐字摺成「讚」——按赞 / 已赞 是多數；只有「赞助」是 贊）
  // v2.5.5：摺疊接到 REACTION_COUNT_RE（原本自帶的簡體字面值撤掉）、NOISE_CTA_PARA_RE、
  // ORPHAN_PROMPT_CTA_RE、RELATIVE_TIME_RE、byline 家族。表補這幾條用得到的字
  //（时 叠 两 万 译 讯 单），逐詞規則補：
  //   發表于→發表於、發佈于→發佈於（「于」在繁體文是姓氏，不進逐字表；套在
  //     发表→發表 / 发布→發佈 之後，所以簡體「发表于」兩步摺到「發表於」）
  //   周前→週前、分钟→分鐘（「周」在繁體文另有其字、「钟」是 鐘 / 鍾 兩字的簡體，
  //     都不進逐字表；只認相對時間用得到的這兩個詞）
  // 逐詞規則一律等長替換——各消費點的長度門檻與 slice 位置不受摺疊影響。
  // 分側（方向原則：新形狀只加在「命中就保留」側）：
  //   hide 側（摺疊後命中才藏；只認既有詞的簡體寫法、沒有新增詞）：REACTION_COUNT_RE、
  //     NOISE_CTA_PARA_RE、ORPHAN_PROMPT_CTA_RE、hideInsideArticleCommentPanels 的
  //     RELATIVE_TIME_RE 計數
  //   保護側（摺疊後命中就保留）：bylineTextProtects（合成的 BYLINE_TEXT_RE 十處）、
  //     blockIsBylineOrTitleMeta / pre-title 保護的 RELATIVE_TIME_RE、SIBLING_BYLINE_RE
  //   刻意不接（hide 側、真站 43 頁沒有受害樣本）：hideBylineAvatarImgs 的
  //     BYLINE_TEXT_STRONG_RE / WEAK_RE、hideBylineCategoryChips 的 BYLINE_AUTHOR_PREFIX_RE
  //     ——簡體「编辑：」「报道」不會讓頭像 / 分類 chip 多藏（批 5 教訓：WEAK 多認一種
  //     形狀就藏掉 dev.to 封面圖）
  // 仍未接：NOISE_SIGNUP_CTA_RE（僅英文）。用語層差異（注册 / 关注 / 视频…）不進表。
  const ZH_FOLD_WORD_RULES = [
    [/報道/g, '報導'], [/回复/g, '回覆'],
    [/轉发/g, '轉發'], [/发布/g, '發佈'], [/发表/g, '發表'],
    [/讚助/g, '贊助'],
    [/發表于/g, '發表於'], [/發佈于/g, '發佈於'], [/周前/g, '週前'], [/分钟/g, '分鐘']
  ];
  const ZH_SIMP_TRAD_MAP = (() => {
    const m = new Map();
    const cs = Array.from(ZH_SIMP_TRAD_PAIRS);
    for (let i = 0; i + 1 < cs.length; i += 2) m.set(cs[i], cs[i + 1]);
    return m;
  })();
  // v2.5.5：快速路徑。摺疊接到 hideInsideArticleCommentPanels 後會對每個容器的整段
  // textContent 呼叫；文字不含任何表內簡體字、也不含任何逐詞規則的字樣時輸出必等於
  // 輸入（逐詞規則的來源字樣要嘛原文就有、要嘛由表內的字摺出來），直接回傳原字串
  const ZH_FOLD_NEEDED_RE = new RegExp('[' + Array.from(ZH_SIMP_TRAD_MAP.keys()).join('') + ']|' +
    ZH_FOLD_WORD_RULES.map(r => r[0].source).join('|'));
  function foldZhVariants(s) {
    if (!s || !ZH_FOLD_NEEDED_RE.test(s)) return s;
    let out = '';
    for (const ch of s) out += ZH_SIMP_TRAD_MAP.get(ch) || ch;
    for (const [re, to] of ZH_FOLD_WORD_RULES) out = out.replace(re, to);
    return out;
  }
  // v0.7.190 extended pattern（Page Rounds C2 FAIL 批次修正）：
  // 21-40 chars 的 heading 只對下面這些 multi-word / anchored pattern 檢查。
  // 既有 pattern（延伸閱讀 等）維持 max_len=20 不提升——upmedia.mg 把
  // 「延伸閱讀：＋連結文字」包在 H3（29 chars），提升後 heading rule walk-up
  // 因該站主文用 <div> 不用 <p>、wrapperContainsMainContentP guard 全 miss、
  // 一路 walk 到含整篇主文的 wrapper hide 掉 → 主文消失。
  // v0.8.4：subscribe / follow 社群 CTA heading（roomie.tw footer 實證）。
  // 跨站慣例的「訂閱…電子報，看更多」「現在就追蹤 X，看更多」「追蹤 X，看更多」
  // CTA 句式常做成 heading tag（roomie 用 H5 / H3），但長度 21-40 字超過 base
  // max_len（20）漏網。這些 pattern 語意強綁訂閱/追蹤社群 CTA，主文副標幾乎不
  // 會這樣寫，誤殺風險低（且 walk-up「含主文長 p 才保護」與 max_len 40 仍兜底）。
  // v0.8.45 新增三條（2026-06-11 page rounds C2）：
  //   ^explore\s+more — github.blog「Explore more from GitHub」推薦區 heading
  //     （24 chars 超過 base 的 20、且 ^more 錨定不容忍前綴動詞）
  //   ^sign\s+up\s+for — slate「Sign up for Executive Dysfunction」newsletter
  //     headline（base 只有完全等於 ^sign\s+up$ 的版本）
  //   ^follow\s+topics — theverge「Follow topics and authors」follow CTA 區
  // v0.8.53 新增（theverge translate-first 實證）：
  //   ^(追蹤|關注).{0,12}(主題|話題|作者) — ^follow\s+topics 的譯文變體。頁面先被
  //     翻譯擴充翻成中文再進閱讀模式時，英文 CTA pattern 全失效；譯文措辭隨引擎
  //     浮動（「追蹤本則報導的主題」/「追蹤此故事中的主題和作者」實測兩款），
  //     共同句式 = 開頭「追蹤/關注」+ 短距離內出現「主題/話題/作者」。^ 錨定 +
  //     距離上限 12 避免吃到「追蹤報導：…」這類合法新聞副標（無主題/作者字眼）
  // v0.8.54 新增（nytimes 文末推薦區實證）：
  //   ^(related|recommended|popular|trending|latest|featured)(\s+\S+){0,3}$ —
  //     與 base 同款錨定 pattern 抄進 EXT 層。「Trending in The Times」21 chars
  //     剛好超過 base max_len（20）漏網；pattern 本身 ^$ 錨定 + 後綴字數上限
  //     {0,3}，主文副標以推薦字樣開頭又整句收束在四個字內的機率極低，放寬到
  //     40 chars 誤殺風險可控（walk-up 主文保護仍兜底）
  // v0.8.113 新增（theatlantic 文中雜誌期數推廣區實證）：
  //   ^explore\s+the\b.*\bissue$ — The Atlantic「Explore the December 2024 Issue」
  //     文章中段插入的「本期雜誌」推廣 section（封面圖被 styler 撐成整頁大 +
  //     「View More」連到該期 TOC）。pattern 描述 CTA 句式「Explore the〔某期〕
  //     Issue」而非綁站點 class；^ 錨定開頭動詞 explore、$ 錨定收尾 issue，主文
  //     副標極少以「Explore the」開頭又恰好以「Issue」收束（walk-up 主文保護兜底）
  //   (?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*(?:號|刊)$ — 上面 explore-issue 的譯文變體
  //     （v0.8.114，Shinkansen translate-first 實證）。頁面先被翻譯再進閱讀模式
  //     時英文 pattern 全失效，譯文措辭隨引擎浮動（「探索 2024 年 12 月號」實測
  //     Google / 預設引擎兩款）。錨定「翻譯無關的語意核心」而非賭動詞譯法：
  //     「〔年〕年〔月〕月(號|刊)」是雜誌期數出版標記——日期不翻譯、號/刊是出版
  //     用語，跨引擎穩定。$ 錨定收尾「月號/月刊」，主文副標恰好以「N月號」收束
  //     的機率極低（純日期「2024年12月」無號/刊不命中，walk-up 主文保護仍兜底）
  // v1.7.13 新增（gvm 城市學實證）：
  //   加入.{0,10}(LINE|官方帳號|好友|粉絲專頁) / (LINE|官方帳號).{0,10}(加入|訂閱)
  //     ——NOISE_LINK_TEXT_RE 既有的社群 join 句式抄進 heading 層。站方把
  //     「👉 加入城市學 LINE 官方帳號，追蹤 IG…」做成 <h4><strong> 純文字
  //     heading（LINE / IG 是 inline <a>，但載體不是 a/button，link 規則掃
  //     不到）。CTA 句式與 link 層同款、主文副標不會這樣寫，max_len 40 +
  //     walk-up 主文保護仍兜底
  // v2.2.19 新增（stratechery 翻譯輪實證，Jimmy 2026-11-01 裁定文末清單是雜訊）：
  //   文章(和|與|及|以及|&)(最新)?(更新|動態) — 上面 articles and updates 的譯文變體。
  //     「Stratechery Articles and Updates」翻成「策略文章和更新」後英文 pattern 失效，
  //     原文輪清、翻譯輪留。不錨定開頭（站名在前、譯法不定），核心詞組「文章和更新」
  //     本身就是站方自我推廣清單的標題句式，主文副標很少這樣寫；walk-up 主文保護兜底
  const NOISE_HEADING_TEXT_EXT_RE = /(\bnewsletters?$|^subscribe\b|^don.?t\s+miss\b|^help\s+improve\b|^(?:協助|幫助|幫忙)(?:我們)?(?:改善|改進)\s*[A-Za-z0-9 .]{1,20}$|\barticles?\s+and\s+updates?\b|文章\s*(?:和|與|及|以及|&)\s*(?:最新)?(?:更新|動態)|^explore\s+more\b|^explore\s+the\b.*\bissue$|(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*(?:號|刊)$|^sign\s+up\s+for\b|^sign\s+up\s+now$|^subscribe\s+to\b|^follow\s+topics\b|^(related|recommended|popular|trending|latest|featured)(\s+\S+){0,3}$|^(追蹤|關注).{0,12}(主題|話題|作者)|延伸閱讀|相關新聞|相關文章|相關報導|相關議題|新聞來源|推薦閱讀|推薦文章|(現在|立即|馬上)\s*就?\s*(追蹤|訂閱|關注)|訂閱.{0,20}(電子報|電子刊|電子週報|電子月刊|看更多)|(追蹤|關注).{0,18}看更多|加入.{0,10}(LINE|官方帳號|好友|粉絲專頁)|(LINE|官方帳號).{0,10}(加入|訂閱)|^interested\s+in\s+(buying|selling|purchasing|acquiring)\b)/i;
  const NOISE_HEADING_MAX_LEN_EXT = 40;

  // 主文內「CTA / 外連 / 訂閱推廣」連結 text heuristic：LINE Today / 新聞聚合
  // 站在文末常塞「查看原始文章」（連回發布站）、主文中段塞「點開加入…LINE
  // 官方帳號」（訂閱推廣）—— class 都是 emotion-style hash / 跨 SPA 命名，
  // keyword / heading rule 都攔不到。走 `<a>` text 跨站通用慣用語匹配 hide。
  // 字詞 family：
  //   查看原始文章 / 看原文 / 回到原文 / 閱讀原文 / 原文連結
  //   加入.{0,10}(LINE|官方帳號|好友|粉絲專頁)
  //   (LINE|官方帳號).{0,10}(加入|訂閱)
  //   訂閱(我們|本報|電子報)
  // v1.7.60（wikihow page rounds 實證）：下載 / 列印 CTA family。wikihow
  //   「Download Article」是 `<a class="pdf_link" href="#">` 內含 PDF icon
  //   `<img>` + `<span>Download Article</span>`，同頁出現 4 處（標題下 + 每個
  //   方法小標下）。既有名單只有 `download\s+(the\s+)?app`（app promo），
  //   下載本文 / 存成 PDF / 列印本頁這類「把當前文章轉成檔案」的動作按鈕
  //   全數漏網。這類 CTA 是**動作**不是內容，跨站慣例措辭固定：
  //     download (this|the) (article|pdf|image|summary|guide|worksheet|…)
  //     save as pdf / print this (article|page|story|recipe)
  //     下載(PDF|文章|圖片) / 另存(為)PDF / 列印本文
  //   刻意不收裸 `download` / `print`：技術文件站的合法內容連結（python-docs
  //   的 `print`、各 docs 站的「Download」下載頁）會被誤殺——必須帶受詞才算
  //   CTA。同理 audit 端 `download` 只放 contextual 層（見 tools/audit-lib.js）。
  // 命中後 hide 的目標：a → 若 parent 是 p/div 且只含這個 a（或 a 的文字占
  // parent text 80%+）則 hide parent，否則 hide a 本身。避免把含有少量 a
  // 的 legit p 誤殺。
  // v1.8.1（Guardian long read 實證）：平台「偏好來源 / 追蹤本站」CTA family。
  //   Google 2025 起把 Preferred Sources 按鈕發給所有新聞站，措辭是固定句式
  //   「<動詞> <本站名> on <平台>」——Guardian 是 `Prefer the Guardian on
  //   Google`、Engadget 是 `Add Engadget on Google`，DOM 上都是純
  //   `<a href="google.com/preferences/source?q=…">` 內含短文字 + 平台 logo
  //   svg（沒有 button tag、沒有 role=button）。既有名單只收「follow us on
  //   <平台>」——主詞換成站名（us → the Guardian）就整條漏網。
  //   句式收斂條件：^動詞 + 1-40 chars 站名 + on + 平台$ 全字串錨定，動詞限
  //   prefer/add/follow。內文行文的連結（「reported that」「Silicon Valley」）
  //   與 `Google Scholar page` 這類合法連結都不會命中（結尾必須是平台名）。
  // 2026-10-07 review 批 4 收尾：`^powered\s+by\b`——頁面產生器 / 平台的
  // 文末署名連結（商周 campaign 頁「powered by feversocial」實證：class 是
  // emotion hash、href 只在 utm 參數帶 poweredby，既有 `powered[-_]?by`
  // class/id token 規則掃不到）。行首錨定：內文「…is powered by X」這類
  // 敘述連結不會以 powered by 起頭。
  const NOISE_LINK_TEXT_RE = /(查看原始文章|看原文|回到原文|閱讀原文|原文連結|原始文章|加入.{0,10}(LINE|官方帳號|好友|粉絲專頁)|加入.{0,4}會員|臉書粉絲(專頁|團)|fb粉絲(專頁|團)|(LINE|官方帳號).{0,10}(加入|訂閱)|訂閱.{0,4}(電子報|本報|我們|粉絲團)|(點|按)我.{0,8}(下載|訂閱|加入|看|了解|查看)|下載\s*(APP|app|PDF|pdf|文章|本文|圖片)|另存\s*(為\s*)?(PDF|pdf)|儲存\s*(為\s*)?(PDF|pdf)|^列印(本文|本頁|此頁|文章)?$|^(看更多|查看更多)$|^我要(登入|留言|分享)|^領取優惠$|^早鳥(優惠|價|票|方案|報名)?$|^order\s+reprints?$|^today[‘’']?s\s+paper$|^發佈$|^在新(分頁|視窗|標籤頁?)中?(開啟|打開)$|^標記股票$|^(小額)?(贊助|抖內|斗內|打賞)$|^(訂閱|已訂閱|追蹤|已追蹤|關注|已關注|訂閱中|追蹤中|建立貼文|發佈貼文|發表貼文|轉發|轉貼|留言|分享|收藏|更多選項|檢舉|舉報|回覆|讚|喜歡|已讚)$|^轉發\s*\(\d+\)$|^貼文\s*\(\d+\)$|^(view\s+(original|source)|read\s+(the\s+)?(original|full\s+article|more|next|on\s+\w+)|back\s+to\s+(top|article|original)|visit\s+(original|source|site)|show\s+(more|less)|load\s+more|see\s+more|learn\s+more|get\s+(started|the\s+app)|download\s+(the\s+|this\s+)?(app|article|pdf|image|summary|guide|worksheet|template|transcript|checklist|e-?book)(\s+as\s+(an?\s+)?(pdf|image))?|open\s+(in\s+)?app|open\s+in\s+(a\s+)?new\s+(tab|window)|subscribe|subscribed|follow|following|unfollow|like|liked|dislike|share|repost|retweet|reply|comment|save|saved|bookmark|bookmarked|report|flag|join|joined|sign\s+(in|up|out)|log\s+(in|out)|register|create\s+(an\s+)?account|new\s+post|post|reblog|upvote|downvote|clap|applaud|watch\s+live|print(\s+recipe)?)(\s*\(\d+\))?$|^(觀看|收看|看)?\s*(現場)?直播中?$|join\s+(our\s+)?(newsletter|mailing\s+list|community|telegram|discord|slack|line|whatsapp)|follow\s+(us\s+)?on\s+(twitter|x|facebook|instagram|tiktok|youtube|linkedin|threads|line|google\s+news)|^(prefer|add|follow)\s+[\w .&'\u2019-]{1,40}\s+on\s+(google(\s+news)?|apple\s+news|msn|flipboard|smartnews)$|(Google|谷歌).{0,4}(新聞|News).{0,8}(關注|追蹤)|(關注|追蹤).{0,10}(Google|谷歌).{0,4}(新聞|News)|subscribe\s+(to\s+)?(our\s+)?(newsletter|channel|podcast|feed|email)|^subscribe\s+to\b|^訂閱\s*[A-Za-z][\w .&'\u2019-]{0,30}$|^sign\s+up\s+now$|^powered\s+by\b|save\s+(this\s+(article|page)\s+)?as\s+(an?\s+)?pdf|print\s+this\s+(article|page|story|recipe|guide)|^(?:(?:\d+|an?|one|a\s+few|several)\s+)?(?:min(?:ute)?s?|hours?|days?|weeks?|months?|years?)\s+ago$)/i;
  // v3.28.5（review 2026-12-26 R1-01）：最後一個分支（相對時間戳連結「3 hours ago」）改成整串比對。
  // 原本是 `(\d+\s+)?(min(ute)?s?|hour?s?|day?s?|…)\s+ago`：沒有錨定、數字可省、單位的字尾被寫成可省
  //（`hour?s?` 連「hou ago」都中），內文句子裡的連結「As I wrote <a>a few years ago</a>」
  //「<a>we covered two weeks ago</a>」整條被藏、句子被挖洞。這個分支要清的是推薦清單、留言串的
  // 時間戳連結——那種連結整串就是時間。語料庫 195 頁普查：命中寬鬆寫法而不是整串時間的被藏連結 0 條
  // v2.5.39：「watch live」與翻譯後的「直播中／觀看直播／收看現場直播」這類（整條連結只有這幾個字；
  // Gemini 實際譯成「直播中」）——
  // 站方直播頻道入口。cnbc 窄版把它排進標題下的作者列（Jimmy 2026-11-22 iPhone 回報）；
  // 整串比對，內文句子裡提到直播的連結不會中
  const NOISE_LINK_TEXT_MAX_LEN = 60;

  // Strict CTA token list：強廣告 CTA 詞，主文新聞極少自然出現（主文不會自己
  // 叫使用者「立即報名」/「立即下載」），所以對含此 token 的 link/button **不
  // 受 NOISE_LINK_TEXT_MAX_LEN 限制**——常見場景：esmchina 主文末嵌的活動
  // 推廣 `<a>` 整段 80+ chars 包含完整描述 + 結尾「立即报名>>」CTA，被 60 chars
  // 上限 skip 漏網。將此類 strict CTA 拆出獨立 regex，hideInsideArticleByLinkText
  // 對 strict CTA 命中時跳過 length cap，僅保留 PRESERVE_SEL 與 article-self 保護。
  // v1.7.15：英文祈使 CTA 補進 strict 家族（錨定 ^$ 全文比對、只吃完整按鈕
  // 文字，不吃句中片語）——Netflix Tudum 主文內 promo banner（標題文字烙在
  // 背景圖裡 + 「Discover Now」CTA 連到 topic 頁）唯一可抓的文字訊號就是
  // CTA 本身；strict 軌走 hideStrictCtaPromoBlock 整塊清（只清連結會留下
  // 圖卡殘殼）。主文敘述不會用「discover now/more」當完整連結文字，
  // walk-up 又有主文長段落保護，誤殺面窄
  // v1.7.73：搜尋引擎 / 平台「偏好來源」CTA 併入 strict 家族（latimes.com
  // 實證：`<ps-google-preferred-sources>` 內「See more from the L.A. Times in
  // Google Search.」＋ `Set us as preferred` 連結 ＋ 一顆關閉 button；button 被
  // 既有 rule 清掉後，說明句與 CTA 連結整條殘留在內文中段）。是 Google
  // Preferred Sources 這類平台功能推出後各家新聞站共通的 service strip，文案
  // 由站方寫，故用 alternation 吃「set / add / make ＋ 對象 ＋ preferred
  // (source)」的祈使句型與中文「設為偏好 / 優先 / 首選來源」。
  // 為何進 strict 而非一般 NOISE_LINK_TEXT_RE：只 hide 連結會留下說明句 + 站方
  // logo svg 的空殼，要走 hideStrictCtaPromoBlock 從 CTA walk-up 整塊清（實測
  // walk-up 停在該 strip 容器，再上一層 `<article>` 含 55 個長段落、被主文
  // 保護擋住）。主文敘述不會整條連結只寫「把我們設為偏好來源」，^$ 全文比對
  // 誤殺面窄。
  // review 2026-12-03 A1-10：「請點我／請點此」獨立成一條，嚴格 CTA 由兩條合成。原本反過來——
  // 從合成後的原始碼用字串取代把它拿掉，之後有人調整分支順序取代就落空、兩條變成同一條而且沒有任何錯誤
  const BARE_CLICK_HERE_RE = /請點(我|此)/i;
  const NOISE_LINK_TEXT_STRICT_NO_BARE_CLICK_RE = /(立即|立刻)\s*(報名|領取|下載|預約|參與|加入|獲取|查看|了解|搶購|購買)|馬上\s*(報名|領取|下載|預約)|點擊\s*(報名|領取|下載|了解|查看|閱讀|加入)|^discover\s+(now|more)$|^(set|add|make)\s+(us|this\s+site|[\w'’.&\- ]{2,30}?)\s+(as\s+)?(your\s+|an?\s+)?(preferred|favou?rite)(\s+source)?$|^(將|把)?.{0,20}?設為(偏好|優先|首選)(來源|新聞來源)?$|^(將|把).{1,20}?(加入|新增為?).{0,10}?(偏好|優先|首選)(來源|新聞來源)$/i;
  const NOISE_LINK_TEXT_STRICT_RE = new RegExp(NOISE_LINK_TEXT_STRICT_NO_BARE_CLICK_RE.source + '|' + BARE_CLICK_HERE_RE.source, 'i');
  // v3.7.5：只命中「請點我／請點此」、沒有其他推廣句型時，要看連結所在的段落：段落裡
  // 除了連結還有自己的說明文字＝參照連結（qiita 翻譯後提示框「Firefox 可能無法正常顯示
  // GIF 動畫。詳情請點此」，原文「詳細はこちら」不命中，翻譯後整個提示框被藏），不當
  // 推廣整塊清；只有連結、或連結外沒幾個字（推廣橫幅「活動詳情請點此」）照舊。
  // 語料庫普查（2026-11-27，182 頁）：靠這個字樣整塊清的只有 qiita 這一處
  const BARE_CLICK_HERE_HOST_MIN_TEXT = 10; // 連結外的說明文字（CJK 權重）
  function isStrictCtaLink(a, text) {
    if (!NOISE_LINK_TEXT_STRICT_RE.test(text)) return false;
    if (NOISE_LINK_TEXT_STRICT_NO_BARE_CLICK_RE.test(text)) return true;
    let host = a.parentElement;
    while (host && INLINE_WRAPPER_TAGS.has(host.tagName)) host = host.parentElement;
    if (!host) return true;
    let own = '';
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const h = n.parentElement;
      if (h && h.closest && h.closest('a, button')) continue;
      own += n.nodeValue;
    }
    return NS.cjkWeightedLen(norm(own)) < BARE_CLICK_HERE_HOST_MIN_TEXT;
  }

  // 主文中段「廣告插播」inline 文字 heuristic：自由時報 / 聯合 / ETtoday 等
  // 台灣新聞站在主文段落中段插播「廣告（請繼續閱讀本文）」類 placeholder
  // 文字——單獨 span 內文、無可識別 class。keyword / heading rule 都攔不到，
  // 走 inline text 匹配：
  //   廣告 / AD / 業配 + 各種變體括號 + 「請繼續 / 接下來 / 以下內容」等
  //   續文指示字樣
  // v0.8.48 vocus 實測：廣告位清掉後殘留「為什麼會看到廣告❓」說明 label
  // （hash class SPA、僅 text 可辨識）。「為什麼(會)看到(這則)廣告」是廣告
  // 平台通用的 ad-transparency 標籤（Facebook / Google / vocus 同款句式），
  // 主文段落不會以此開頭——direct textNode + 40 chars 上限雙保險。
  // v0.8.102（cw.com.tw C4，cage 揪出）末段 alternation：廣告槽 placeholder
  // 指令文字洩漏。天下雜誌 article__body 內 `<div id="bpc_nofix">BPC > no
  // fix</div>`——廣告系統的 slot 定位指令（`<slot> > no fix`）原頁也 visible
  // （12px），JRead 抽 article__body 一起帶進閱讀模式。結構通則（非綁 id）：
  // 葉節點短文字呈 ad-slot 定位指令格式（`XXX > no fix`）或 ad 程式庫 token
  // （googletag / adsbygoogle）= 廣告槽殘渣，非 prose。
  // v1.7.24：加「整個元素文字＝單獨 Advertisement / 廣告」alternative——
  // NYT / Wirecutter / Guardian 等站廣告位上方的純 label（無任何後綴），
  // hash-class 站 keyword rule 靠不上、原 regex 要求後接 continue 類字樣
  // 也不命中。完全等值比對（^…$）誤殺風險趨近零：正文段落不會整段只有
  // 「Advertisement」一詞。「AD」縮寫刻意不收（內文年代縮寫 AD 誤殺）
  const NOISE_INLINE_AD_TEXT_RE = /^(廣告|AD|業配|促銷|贊助|廣編|advertisement|sponsored|promotion|advertorial)\s*[（(:：\-]\s*.{0,40}?(請繼續|繼續|接下來|以下內容|下方|continue|please|below|article\s+continues|story\s+continues|more\s+below)|^為什麼(我)?(會|你會)?看到(這個|這則|此)?廣告|^why\s+am\s+i\s+seeing\s+this\s+ad|^[a-z0-9_]{2,8}\s*[>＞]\s*no[\s_-]*fix$|^(googletag|adsbygoogle)\b|^(advertisement|廣告)$/i;
  const NOISE_INLINE_AD_MAX_LEN = 40;

  // CTA 推廣段落 heuristic：當 hideInsideArticleByLinkText 命中 noise link
  // 後，若 parent P/DIV 文字匹配此 pattern，視為整段推廣內容（非主文），
  // 升級 hide parent 而非僅 hide link 本身。跨站結構性 CTA 字樣：
  //   - 加入...會員：thenewslens「【加入關鍵評論網會員】」等會員推廣 P
  //   - 訂閱...電子報：newsletter 訂閱推廣
  //   - 下載...APP / 用 APP 看：LTN / ETtoday 等台灣新聞站 APP 推廣
  //   - 中獎 / 天天中獎：APP 抽獎推廣（LTN「保證天天中獎」）
  //   - download...app / get the app：英文站 app promo
  // 僅在 parent 內已有 child link 命中 NOISE_LINK_TEXT_RE 時才觸發——雙
  // 條件交叉降低誤殺風險（主文段落不會同時含 CTA link + CTA P 字樣）。
  // v0.8.48 cw.com.tw 實測：byline 下方「首次訂閱 3 個月只要$499(原價$790)
  // 領取優惠」訂閱促銷行——「首次訂閱 / 訂閱…只要$N / 原價…優惠」是訂閱制
  // 媒體跨站促銷句式，主文段落不會這樣寫。「早鳥優惠」同型（cage 重驗時
  // cw 換檔成「AI 時代下…提升競爭力？早鳥優惠」課程促銷行，同位置同結構）。
  // v0.8.88 mirrormedia 實測：文末主文內「按讚加入《鏡文化》臉書粉絲專頁，
  // 關注最新貼文動態！」社群追蹤 CTA 段落（Draft.js block div，內嵌 facebook
  // fan page anchor）。anchor 文字「臉書粉絲專頁」命中 NOISE_LINK_TEXT_RE 但占
  // parent 文字 < 80%，需 CTA_PROMO_P_RE 升級 hide 整段。「按讚加入…粉絲專頁」
  //「關注…貼文/動態」是社群追蹤 CTA 跨站句式，主文敘述段落不會這樣寫。
  const CTA_PROMO_P_RE = /(加入.{0,15}會員|訂閱.{0,15}電子報|下載.{0,8}(APP|app)|現在用\s*APP|用\s*APP\s*看|天天中獎|保證.{0,6}中獎|首次訂閱|訂閱.{0,12}(只要|優惠)|原價.{0,12}優惠|早鳥(優惠|價|票|方案|報名)|按讚加入|加入.{0,12}粉絲(專頁|團)|關注.{0,8}(最新)?(貼文|動態)|download\s+(the\s+)?app|get\s+the\s+app|install\s+(the\s+)?app)/i;

  // v0.7.109：byline 文字 pattern——hideInsideArticleSidebarColumns
  // 條件 A（textLen < main × 10% + linkDensity > 0.5）會誤殺短篇 byline
  // wrapper（healthsystemtracker `.entry-meta` 實測：author 名都包 `<a>`
  // 連結 link density > 0.5 + 總文字 ~80 chars 遠 < 主文 14K × 10% 1400
  // chars → 命中 A 砍掉作者 + 日期）。byline 結構特徵是「短文 + author
  // 識別字串 + date」，下面 regex 涵蓋常見 byline pattern：
  //   - 英文 byline 前綴："By X" / "Written by X" / "Posted by X"
  //     / "Author: X" / "Authors: X"
  //   - 英文日期：月份英文+日+年（"August 2, 2024" / "Aug 2 2024"
  //     / "2 August 2024" / ISO "2024-08-02"）
  //   - 中文 byline："撰文：" / "作者：" / "編輯：" / "整理：" / "報導："
  //     / "發布日期" / "更新日期" / "刊出日期"
  // 通則：byline 跨站文字 pattern 高度收斂，誤判風險低；搭配 textLen <
  // BYLINE_MAX_TEXT_LEN 雙條件避免廣告 / sidebar widget 偶含日期片段誤觸發。
  // v0.7.181：BYLINE_TEXT_RE 擴充：
  //   1. `\bby\s` 不限於行首——MSNBC "May. 24, 2026... By Marc Santia" 的 "By"
  //      在日期之後、舊版 `^\s*by` 不命中。新增 `\bby\s` 作為獨立 alternation，
  //      word boundary 避免 "nearby" / "standby" 誤命中。
  //   2. 月份縮寫加 `\.?` 容許 AP style "May." / "Jan." / "Feb." 等帶點格式。
  //      AP stylebook 慣例：三字母以下月份不縮（May 原本就三字母不帶點），
  //      但實務 CMS 各自表述（MSNBC 用 "May."），`\.?` 一律相容。
  // v0.8.48：補中文 / 台灣慣用日期 pattern——upmedia「徐瑋璐 2026年04月22日
  // 18:20:00」（年月日格式）與 vocus「2026/04/24 發佈」（slash 格式）的 byline
  // 都不含英文月份 / ISO 連字號日期，舊 regex 全 miss。4 位年開頭限定，不會
  // 誤命中版本號（1.2.3）或一般數字。
  // v0.8.128：翻譯後裸 byline 前綴——theverge translate-first 實測（cage real
  // Chrome 預設引擎）：英文 byline 前綴 "by" 被翻成「作者」（Google MT 則翻
  // 「透過」，各引擎不一），但既有中文 byline pattern `作者[:：]` 強制冒號、
  // 翻譯產出的是「作者 Andrew Liszewski」（裸詞 + 空格，無冒號）→ 全 miss →
  // isBylineNameChip / 條件 A 等所有 byline 保護路徑連坐失效、作者名 chip 被清。
  // 連日期 fallback 也救不回：站點 byline 名字與日期間無空格（"LiszewskiJun
  // 16, 2026"），英文月份 pattern 的 `\bjun` word-boundary 在 i→J 之間不成立。
  // 修法：新增「行首裸 CJK byline 前綴詞」alternative——作者/撰文/編輯/整理/
  // 報導/編譯 出現在字串開頭、後接空白 / 冒號 / 拉丁字母（= 後面是名字）時即
  // 命中，不強制冒號。lookahead 後接 CJK 字（作者群 / 作者的話 / 作者簡介）則不
  // 命中，避免吃到一般正文。`^\s*` 錨定 + 短 textLen 雙閘，誤判風險低。
  // 2026-10-07 review A-17：拆成「強 / 弱」兩層再合成——所有既有消費者照用合成的
  // BYLINE_TEXT_RE（alternation 集合逐字不變、只是順序重排，.test 結果相同）；
  // hideBylineAvatarImgs 是唯一拿它當 **hide 條件**的規則，改成強訊號直接命中、
  // 弱訊號（句中 by / 裸日期）要再有頭像結構訊號佐證。
  // 2026-11-15 review A-03(b)：前綴詞與日期形狀原本三份互不包含——本常數、
  // preTitleBranchIsProtected 內一條 inline regex（發表於 / 無年份月日）、
  // SIBLING_BYLINE_RE（文／）。譯文形狀每踩一站就地補一處，其他吃 BYLINE_TEXT_RE 的
  // 規則遇到同一句照樣 miss。收成這一份：
  //   - STRONG 新增行首「文／X」「文：X」（中文媒體署名慣例，原本只有 SIBLING_BYLINE_RE 認）
  //   - 新增 BYLINE_TEXT_PROTECT_ONLY_RE：「發表於 / 發佈於 / 發布於」與無年份的「1 月 6 日」
  //     （譯文把 <time> 攤平後的形狀，dev.to「Posted on Jan 6」→「發表於 1月6日」）；
  //     只併進合成的 BYLINE_TEXT_RE（保護用），不進 WEAK（見該常數上方說明）
  //   - SIBLING_BYLINE_RE 改由 STRONG.source 推導（見該常數）
  // 「由 X」（"by X" 的另一種譯法）**沒有**收進來：「由於…」「由 OpenAI 開發的…」這類
  // 內文開頭太常見，而 STRONG 是 hideBylineAvatarImgs 的直接 hide 條件、WEAK 依
  // review A-17 的約定不放行首錨定。它留在 SIBLING_BYLINE_RE 本地（那條另有結構閘）。
  // 方向：本檔消費端除 hideBylineAvatarImgs 外都是「命中就保留」，新增形狀只會少清；
  // 中文 22 站＋翻譯輪 6 站＋英文 11 站快照回放，新舊規則的 hide 結果相同（無受害樣本，
  // 屬預防性收斂）
  // v3.28.8（review 2026-12-26 R1-05）：行首的 by 要有字界（原本「Bypass…」「Bytes…」也算強署名，
  // 短區塊裡的行內小圖會被 hideBylineAvatarImgs 當作者頭像藏掉）；「author of the book」不算署名標籤
  const BYLINE_TEXT_STRONG_RE = /^\s*(by\b|written\s+by\b|posted\s+by\b|authors?:|authors?\s+(?!of\b))|^\s*(?:作者|撰文|編輯|整理|報導|編譯)(?=[\s:：]|[A-Za-z])|^\s*文\s*[／/|｜:：]|撰文[:：]|作者[:：]|編輯[:：]|整理[:：]|報導[:：]|發[佈布][日時]期|更新[日時]期|刊出[日時]期/i;
  // v3.7.9：「日 月 年」前面的 \b 改 (?<!\d)——相鄰兩格沒空白（「Last updated23 Dec 2025」）
  // 時 \b 不成立（同 ARTICLE_META_RE 註解；myartbroker 原文文末作者卡頭像因此沒被藏）
  // review 2026-12-03 A2-06：日期那一段獨立成具名常數。PRE_TITLE_DATE_RE、CARD_BYLINE_DATE_RE 原本用
  // 字串取代把開頭的「by」從這條的原始碼拿掉，這條一調整分支順序就落空、「by」悄悄回到日期判定裡
  const BYLINE_DATE_TEXT_RE = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|jun(e)?|jul(y)?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\.?\s+\d{1,2},?\s+\d{4}\b|(?<!\d)\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\b\d{4}[./]\d{1,2}[./]\d{1,2}\b/i;
  const BYLINE_TEXT_WEAK_RE = new RegExp('\\bby\\s|' + BYLINE_DATE_TEXT_RE.source, 'i');
  // 2026-11-15 review A-03(b) 整合修正：「發表於」與無年份月日只進**保護用**的合成
  // BYLINE_TEXT_RE，不進 WEAK——WEAK 是 hideBylineAvatarImgs 的 hide 條件之一。併進
  // WEAK 的試作版在 dev.to 真站實證誤殺：header 文字「Abhijeet Bhale Posted on 1月6日 …」
  // 命中無年份月日、同塊有 <time> 與作者頁連結（頭像結構訊號成立），文章封面圖在 clean
  // 當下的 rect 只有 64×27（落在頭像尺寸帶內）→ 封面圖被當頭像藏掉（HEAD 3/3 有圖、
  // 試作版 3/3 沒圖）。方向原則：新形狀只加在「命中就保留」的那一側。
  // v2.5.29：年份在前的英文日期「2017 Feb 28」（期刊引用列的寫法，PubMed / NLM 引用格式）
  // 也只進保護用的這一份。pmc 原文頁標題上方的引用列「World J Radiol. 2017 Feb 28;9(2):
  // 27–33. doi: …」整行不見：WEAK 的英文日期只認「Feb 28, 2017」「28 Feb 2017」兩種順序，
  // 這一行沒有任何日期形狀 → 側欄判定條件 A（短＋連結密度高）與標題前雜訊兩條規則的
  // 作者列保護都沒接住；翻譯後變成「2017 年 2 月 28 日」命中年月日才留著（同一頁原文
  // 與翻譯後不一致）。月份後面必須緊跟 1–2 位數的日，「2017 March Madness」這類不算
  // v2.5.55：歐陸「日. 月. 年」日期（telefoncek「Objavljeno: 10. 02. 2025」；德、斯洛維尼亞、捷克、
  // 俄文站慣用，點後可有空格）。只加在保護側：標題旁的日期列不被「分類標籤微型欄」當標籤清掉
  const BYLINE_TEXT_PROTECT_ONLY_RE = /發[表佈布]於|\d{1,2}\s*月\s*\d{1,2}\s*日|\b\d{4}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?!\d)|\b\d{1,2}\.\s?\d{1,2}\.\s?\d{4}\b/;
  const BYLINE_TEXT_RE = new RegExp(BYLINE_TEXT_STRONG_RE.source + '|' + BYLINE_TEXT_WEAK_RE.source + '|' + BYLINE_TEXT_PROTECT_ONLY_RE.source, 'i');
  const BYLINE_MAX_TEXT_LEN = 200;
  // v2.5.5：保護側專用入口——簡體「编辑：」「报道：」「发布日期」「发表于」摺成台灣
  // 寫法再比（caixin 文末「版面编辑：X 图片编辑：Y」實證：摺疊前被當雜訊藏掉）。
  // hide 側（hideBylineAvatarImgs）不可改用本函式，仍直接比 STRONG / WEAK 原文
  function bylineTextProtects(t) { return BYLINE_TEXT_RE.test(foldZhVariants(t)); }

  // 主文內 keyword heuristic 只作用於「容器型」元素。
  // 理由：真實世界的廣告/paywall/subscribe 區塊都是容器包裝，
  // 不會是單一 <h1-6> / <p> / <img> / <a>。
  // Wikipedia 曾出現 h4 id="_ad_blocking" / h3 id="Market_share" 這類
  // 內容標題被 keyword 誤殺，限定容器型元素可解此問題。
  // ul / ol 加入：esmchina 把分享 widget（QR + 微信）包在 <ul class="article-weixin">
  // 內，class 命中 NOISE_KEYWORD_RE 的 `weixin` token 但 ul 不在容器名單就漏掃。
  // 主文列表通常 class 不含 noise keyword，命中的 ul/ol 幾乎都是 widget。
  const CONTAINER_SEL = 'div, section, aside, iframe, form, nav, header, footer, ul, ol';

  // Fixed/sticky 結構判斷門檻
  const TOP_BAR_WIDTH_RATIO = 0.8;   // 寬度 ≥ viewport 80% 視為 top bar
  const TOP_BAR_MAX_HEIGHT = 100;    // 高度 < 100px
  const SIDE_TOOL_MAX_WIDTH = 100;   // 寬度 < 100px 視為側邊浮動工具列
  const SIDE_TOOL_MIN_HEIGHT = 200;  // 高度 > 200px

  // 社群分享 cluster 門檻：同 parent 下 3+ 個社群連結
  const SHARE_CLUSTER_MIN = 3;
  // v1.7.39：share 服務網域單一資料源。CSS attr selector 只能做子字串比對——
  // `href*="x.com"` 會誤中 netflix.com / dropbox.com / xbox.com 一整族域名
  //（"netflix.com".includes("x.com") === true，真 Chromium probe 實證正文段落
  // 含 3 個 Netflix 連結整段被 hide）。selector 只當便宜 pre-filter（superset），
  // 實際判定走 isShareServiceLink 的 hostname 邊界比對。
  const SHARE_HOSTS = ['twitter.com', 'x.com', 'facebook.com', 'linkedin.com',
    'line.me', 'weibo.com', 'reddit.com', 'pinterest.com', 't.me', 'wa.me'];
  const SHARE_LINK_SEL = SHARE_HOSTS.map((d) => `a[href*="${d}"]`).join(', ');

  // hostname 邊界比對：host 恰為服務網域、或以 `.<網域>` 結尾（涵蓋 www. /
  // social-plugins.line.me / service.weibo.com 等子網域）。netflix.com 這類
  // 「字尾撞名」域名不會通過（"netflix.com".endsWith(".x.com") === false）。
  function isShareServiceLink(a) {
    let host = '';
    try {
      host = new URL(a.getAttribute('href') || '', location.href).hostname.toLowerCase();
    } catch (_) { return false; }
    if (!host) return false;
    return SHARE_HOSTS.some((d) => host === d || host.endsWith('.' + d));
  }
  // v3.28.5（review 2026-12-26 R1-04）：連到「某一則貼文」的連結是內容引用，不是分享鈕也不是「追蹤我們」。
  // 分享鈕連的是分享端點（/intent/tweet、/sharer.php、/submit?url=…），追蹤鈕連的是帳號首頁；
  // 內文引用連的是貼文本身——路徑裡有平台的貼文段（x 的 /status/、reddit 的 /comments/、
  // facebook 的 /posts/ /videos/ /photos/ /permalink、linkedin 的 /posts/ /pulse/ /feed/update、
  // pinterest 的 /pin/、telegram 的 /<頻道>/<數字>）。只給社群分享叢集規則用
  const SOCIAL_POST_PERMALINK_RE = /\/(?:status|statuses)\/\d+|\/comments\/[a-z0-9]+|\/(?:posts|videos|photos|reel|pulse|pin)\/[^/?#]+|\/permalink(?:\.php|\/)|\/feed\/update\/|\/story\.php|\/watch\/?\?v=/i;
  function isSocialPostPermalink(a) {
    let u;
    try { u = new URL(a.getAttribute('href') || '', location.href); } catch (_) { return false; }
    if (SOCIAL_POST_PERMALINK_RE.test(u.pathname + u.search)) return true;
    return /(^|\.)t\.me$/i.test(u.hostname) && /^\/[\w.-]+\/\d+\/?$/.test(u.pathname);
  }

  // ---- 工具 -------------------------------------------------------------
  // v3.29.2：工具類 CSS 框架（Tailwind / UnoCSS / Windi）的「變體前綴」不是元件命名。
  // `marker:text-current/50` 的 `marker` 指的是 `::marker` 偽元素、`md:` 是斷點、
  // `hover:` 是狀態——冒號前面那段只說明「什麼情況下套用」，後面才是樣式本身，兩者
  // 都不描述這個元素是什麼。拿前綴去比雜訊關鍵字會誤中：X 新版前端（Tailwind）長文
  // 的編號清單 `<ol class="… list-decimal marker:text-current/50">` 命中 `marker`
  // token，15 條預測（全文四分之三）整個被藏（Jimmy 2026-12-30 回報
  // x.com/mustafasuleyman/status/2137942334503370810「只收到第一頁」）。
  // 做法：class token 只留最後一個「不在括號裡的冒號」之後那段（`[&>li]:mt-2` → `mt-2`；
  // `bg-[url(https://…)]` 的冒號在括號裡、不動）。沒有冒號的 token 原樣回傳。
  function stripUtilityVariant(tok) {
    if (tok.indexOf(':') < 0) return tok;
    let depth = 0;
    let cut = -1;
    for (let i = 0; i < tok.length; i++) {
      const c = tok[i];
      if (c === '[' || c === '(') depth++;
      else if (c === ']' || c === ')') depth--;
      else if (c === ':' && depth <= 0) cut = i;
    }
    return cut >= 0 ? tok.slice(cut + 1) : tok;
  }

  function markerOf(el) {
    // el.className 在 SVG 是 SVGAnimatedString，不是 string；用 classList 保險
    const classList = Array.from(el.classList || []).map(stripUtilityVariant).join(' ');
    const id = el.id || '';
    return (classList + ' ' + id).toLowerCase();
  }

  // v1.7.43 T11：class 字串讀取統一（與 markerOf 同理由——SVG 的 className 是
  // SVGAnimatedString，`(el.className || '').toString()` 會得 "[object ...]"
  // 垃圾字串；一律走 classList）。不含 id、不轉小寫（供 regex 比對原樣 class）。
  function classStrOf(el) {
    return Array.from((el && el.classList) || []).join(' ');
  }

  function shouldHideByKeyword(el) {
    const m = markerOf(el);
    if (!m.trim()) return false;
    return NOISE_KEYWORD_RE.test(m) || AD_BOUNDARY_RE.test(m) || AD_SUFFIX_RE.test(m);
  }

  // v0.7.84：strong noise keyword——CMS / news 站慣例命名 sidebar wrapper 的
  // 強語意 token list，主文 wrapper 絕不會這樣命名。命中時跳過 v0.7.83 加的
  // wrapperContainsArticleAnchor guard 直接 hide，避免 sidebar 內若含 100+
  // chars description p（典型相關文章 card 的描述）觸發 guard 被豁免。
  // twz.com 實機 case：ASIDE#article-sidebar 內含 latest-posts-widget，每張
  // 卡片是「短 link + 140 chars 描述 p」，描述 p 超 100 chars → 普通 keyword
  // hide path 被 anchor guard 豁免；strong path 跳過 guard 直接 hide。
  // v0.7.85：strong path 加品牌名——這些 widget 內容常含長文字（評論 /
  // recommendation 描述 / 分享配文）會觸發 wrapperContainsArticleAnchor
  // guard 被豁免。明確品牌名命中即必然雜訊、零誤殺，安全跳過 guard。
  // v0.7.184：strong path 加「相關/推薦文章 section」命名家族——CMS 慣例
  // `related-news` / `more-news` / `recommended` 等 section wrapper 內含
  // 推薦文章摘要 p（>= 100 chars），觸發 wrapperContainsMainContentP guard
  // 被豁免。主文 wrapper 絕不會命名為這些 token，safe to force-hide。
  // udn 實測：`section.related-news.more-news` 內 6 篇推薦文章各有 100+ chars
  // 摘要 p → anchor guard 誤豁免 → 推薦區殘留。
  // v0.8.18 C4：strong set 從 NOISE_TOKEN_DEFS 的 `strong:true` 子集衍生（同源、
  // 不再手抄第二份 → 消 drift）。順序與舊 literal 不同但 .test() 布林等價
  // （end boundary 已 anchor，alternation 順序不影響命中結果，probe 驗過）。
  const STRONG_NOISE_KEYWORD_RE = buildKeywordRe(NOISE_TOKEN_DEFS.filter(d => d.strong).map(d => d.t));
  function shouldHideByStrongKeyword(el) {
    const m = markerOf(el);
    if (!m.trim()) return false;
    return STRONG_NOISE_KEYWORD_RE.test(m);
  }

  // v0.8.99：keyword 命中是否「僅來自自動產生的標題錨點 id（= 標題文字 slug）」。
  // theverge / Chorus 等 CMS 給每個 section 標題 wrapper 自動產生 id = 標題文字
  // slug；slug 裡的主題用字（…-based-on-comments）會被 markerOf（查 class + id）
  // 當留言區雜訊命中。但這是內容標題的自身 slug、非 widget class 訊號。判定：
  //   - class 自身**不含**任何雜訊 token（純 id 命中）
  //   - 元素內 heading 文字（去除所有非英數字後）== id（同樣處理）
  // 兩者皆成立 → spurious，放行。只要 class 本身帶雜訊 token（newsletter-marquee
  // / related-news / ad-slot 等真 widget 命名）就回 false、照常 hide——避免把
  // 「class 是真噪、內容剛好只有一個 heading」的 widget 誤豁免（newtalk 實測）。
  function keywordHitIsOnlyHeadingSlugId(el) {
    const id = (el.id || '').toLowerCase();
    if (!id) return false;
    const clsMarker = Array.from(el.classList || []).map(stripUtilityVariant).join(' ').toLowerCase();
    if (clsMarker && (NOISE_KEYWORD_RE.test(clsMarker) ||
        AD_BOUNDARY_RE.test(clsMarker) || AD_SUFFIX_RE.test(clsMarker))) return false;
    // 2026-10-07 review A-08：heading 自己掛 slug id（<h2 id="ad-hoc-workflows">）
    // 也算——querySelector 不含自身，原本永遠 miss
    const h = (/^H[1-6]$/.test(el.tagName) ? el : null) ||
      (el.querySelector && el.querySelector('h1, h2, h3, h4, h5, h6'));
    if (!h) return false;
    const alnum = (s) => norm(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const idAlnum = alnum(id);
    const hAlnum = alnum(h.textContent);
    if (!idAlnum || !hAlnum) return false;
    return idAlnum === hAlnum;
  }

  // whitespace-normalize：jsdom textContent 保留 HTML 縮排 `\n    `，真實
  // Chrome innerText 會 collapse——兩端統一 collapse `\s+` → 單一空格並 trim，
  // 讓 fixture 與真實站點量到同一個 textLen。sidebar / button-cluster 規則共用。
  function norm(s) {
    return (s || '').replace(/\s+/g, ' ').trim();
  }

  // v0.8.45：heading 比對專用——norm 之上再剝尾隨標點。推薦 / 訂閱 section
  // heading 常帶冒號等收尾標點（bbc「More like this:」實測），錨定 `$` 的
  // pattern（^more\s+like\s+this$ 類）會因標點 miss。只剝結尾、不動句中。
  function normHeading(s) {
    return norm(s).replace(/[\s:：;；!！…⋯.。?？▼▾›»>-]+$/, '');
  }

  // v1.7.76：URL / 網域形態的文字不是 section heading。
  // 主文裡引用網址（`varickagents.com/newsletter`、`https://example.com/subscribe`）
  // 是內容不是導覽標題，卻很容易撞到 heading 雜訊 pattern 的字尾錨定
  // （`\bnewsletters?$` / `^subscribe\b` 等）。結構性訊號：無空白、含網域點分
  // 段或 protocol 前綴 = URL。真 section heading 幾乎不會長這樣（少數縮寫如
  // 「U.S」被擋下的代價僅是少清一個雜訊標題，方向安全）。
  const URL_LIKE_TEXT_RE = /^(?:https?:\/\/|\/\/|www\.)\S+$|^[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/i;

  function isUrlLikeText(text) {
    return !!text && !/\s/.test(text) && URL_LIKE_TEXT_RE.test(text);
  }

  // v0.7.251：標題比對專用正規化——在 norm（collapse 空白）之上再折疊
  // typographic 引號/撇號/刪節號到 ASCII。canonical title（og:title /
  // document.title）對「可見 heading direct text」的 strict `===` 比對，
  // 兩端字串來源不同（meta 標籤常 ASCII、渲染 h1 常 smart-quote），必須
  // 同折疊才不會因 ' vs ' 假性不等。詳見 namespace.js foldTitlePunct。
  const normTitle = (s) => (NS && NS.foldTitlePunct ? NS.foldTitlePunct(s) : norm(s));

  // 標題「夠不夠長到像主文標題」的最小長度門檻——CJK 加權版（v0.8.141 起）。
  // 動機：title-promote 機制原本一律用 `text.length < 5` 過濾「太短的 site-logo
  // 垃圾 h1」（"Home" / "News" 之類），但這門檻是按拉丁文字校準的。中文是
  // 表意文字，每字 ≈ 一個拉丁單詞的資訊量，4 字的「儲存空間」是完全正常的
  // 主文標題，卻被 `< 5` 誤殺 → reader card 內無標題（Jimmy 2026-06-20 Miniflux
  // 「儲存空間」entry 回報）。
  //
  // 通則：CJK 字元（漢字 + 擴充 A + 假名 + 諺文）權重 3、其餘字元權重 1，門檻
  // 維持 5。結果：
  //   - 拉丁標題行為不變（"Title" 5 字仍 = 5、"News" 4 字仍 < 5 被擋）
  //   - CJK 標題只需 ≥2 字即過（2×3=6），短中文標題不再被誤殺
  //   - 單一 CJK 字（3 < 5）仍被擋，保留對單字 site-logo junk 的防線
  // 站點身份無關、純文字 script 結構特徵，符合硬規則 3。
  //
  // v0.8.142：CJK 權重由 2 提到 3——v0.8.141 設 2 時門檻 5 需 ≥3 CJK 字才過，
  // 仍把 2 字中文標題誤殺（Jimmy 2026-06-20 回報 Miniflux「微光」entry /entry/2018
  // 標題消失）。改 3 後 2 字標題（微光=6）過關、單字仍擋。promote 兩條路徑都另有
  // strict equality（h1===document.title）/ strict title-class guard 擋 junk h1，
  // 故 2 字 junk（首頁/選單）不會因放寬門檻而誤 promote。
  // v3.28.7（R6b-06）：字元範圍與 NS.cjkWeightedLen 同一份；這裡只有權重（3）不同
  const CJK_TITLE_CHAR_RE = NS.CJK_CHAR_RE;
  function titleTextWeight(str) {
    let w = 0;
    for (const ch of (str || '')) {
      w += CJK_TITLE_CHAR_RE.test(ch) ? 3 : 1;
    }
    return w;
  }
  // 2026-10-07 review A-28：「canonical 標題短到不能拿來 strict-equality 比對」的
  // **單一把尺**。promote 三條 path 早在 v0.8.141/142 改成 titleTextWeight（CJK
  // 權重 3、門檻 5 → 2 字中文即可比對），但三條**保護用**的子樹掃描
  // （subtreeHasCanonicalTitleText：sidebar 條件 A / D、direct-child link block、
  // findContentFreeCard walk-up 邊界）與 wrapperH1IsMainTitle 仍是 raw `< 5`
  // ——og:title 是「珍珠奶茶」「微光」這類 2–4 字中文標題時整條保護 no-op，
  // 含標題的 sibling（短文 + 高 link density 的標題 wrapper）直接落入條件 A
  // 被砍（合成頁 Chromium probe 實證：og:title 4 字 → header 被 hide、6 字 →
  // 保護生效）。失敗方向是「少保護」＝砍標題，與 raw 長度門檻按拉丁校準的
  // 老問題同族。raw 與權重對拉丁文字等值，非 CJK 頁行為不變。
  function canonicalTitleIsComparable(canonical) {
    return !!canonical && titleTextWeight(canonical) >= 5;
  }

  // 「主文標題級」class anchor token list。命中於 wrapper 子樹則該 wrapper
  // 視為「含主文標題」、hideInsideArticleByHeadingText 的 walk-up fallback
  // 必須停（不再升級 hide），避免把含主標的 article-header wrapper 誤殺。
  // 通則：CMS / news 站慣例 class 命名（不含 widget-title / sub-title /
  // card-title 這類 widget 用途的 token）。
  const TITLE_ANCHOR_TOKENS = new Set([
    'title', 'headline', 'heading',
    'article-title', 'articletitle',
    'post-title', 'posttitle',
    'entry-title', 'entrytitle',
    'news-title', 'newstitle',
    'story-title', 'storytitle',
    'page-title', 'pagetitle',
    'main-title', 'maintitle',
    'article-headline', 'articleheadline',
    'post-headline', 'postheadline'
  ]);
  function hasArticleTitleAnchor(wrapper, exclude) {
    // 含 h1 一律保護（已是 hideInsideArticleByKeyword 慣例）
    if (wrapper.querySelector && wrapper.querySelector('h1')) return true;
    // class token 命中 TITLE_ANCHOR_TOKENS + 內含 textLen 介於 10-200 chars
    // （主文標題長度區間，排除 widget 內 sub-title 通常 < 10 chars）
    if (!wrapper.querySelectorAll) return false;
    for (const el of wrapper.querySelectorAll('[class]')) {
      if (el === exclude) continue;
      const cls = classStrOf(el);
      if (!cls) continue;
      let hit = false;
      for (const tok of cls.split(/\s+/)) {
        if (TITLE_ANCHOR_TOKENS.has(tok.toLowerCase())) { hit = true; break; }
      }
      if (!hit) continue;
      const t = norm(el.textContent || '');
      if (t.length >= 10 && t.length <= 200) return true;
    }
    return false;
  }

  // 嚴格版（v0.7.97 chinatimes 修法）：只看主文長段落 p，**不**檢查 title-anchor
  // token。專供 hideInsideArticleByKeyword 用——keyword rule 已對「class 含
  // noise keyword」做明確判定，wrapper 若是真主文必然含長 p；title-anchor
  // 太寬（`title` / `headline` 短 token 廣泛被 widget 用：H3.title / H4.title
  // / span.title 等）會把 widget wrapper 誤豁免。chinatimes 文末
  // subscribe-news-letter 內 H3.title、recommended-article 內多個 H4.title、
  // premium-widget 內 span.brand-name 旁配 H3.title——全因含 `title` token
  // 被 hasArticleTitleAnchor 誤判主文豁免。改用 P-only 嚴格判定後，widget
  // 內無長 p、guard 不豁免、keyword rule 順利 hide widget；newtalk
  // `<div class="title">` 主標題場景仍由 hideInsideArticleByHeadingText 走
  // 寬鬆的 wrapperContainsArticleAnchor（含 title-anchor）保護不受影響。
  // v1.7.76：WYSIWYG 段落載體判定（Draft.js / Lexical / X longform / FB 貼文）。
  //
  // 既有主文 guard 只認兩種段落載體：`<p>` 與「直接含 text node 的 <div>」。
  // WYSIWYG 編輯器產出的段落兩者都不是——文字包在 `<div><span data-text>文字
  // </span></div>` 這類 inline 巢狀裡，段落 div 自己零 direct text，內含連結時
  // 甚至再包一層 `display:inline` 的 <div>。載體集合漏掉一整類站時 guard 不會
  // 報錯、只會**全放行**（X longform 實證：整篇 11.5K 字內文被 heading rule
  // walk-up 當雜訊 wrapper 整塊 hide）。
  //
  // 結構性訊號（非站點特判）：「element 子節點全為行內層級」＋「文字量 >= 100」
  // ＝一個段落。行內層級判定雙軌——tag 在 NS.INLINE_TEXT_TAGS 內直接算（cheap
  // path，不必量 computed style），否則看 computed display 是否為 inline 家族
  // （X 把段落內連結包成 `<div style="display:inline">`，tag 白名單看不出來）。
  //
  // ⚠ 三實作注意：styler.js markTextDivs（TEXT_DIV_ATTR）與 namespace.js
  // NS.markParagraphDivs（原 fb-post.js，2026-10-07 review C-23 上提）是同一份事實
  // 的另兩個實作（tag 白名單軌）。改任一處的
  // 判定前先看另外兩處——v1.7.36 已被這組 drift 咬過一次。此處刻意多一條
  // computed display 軌：cleaner 跑在 live DOM（clone 已插入、站點 CSS 生效），
  // 量得到 computed；另兩處的用途（段距 / 匯出）對漏標的代價遠低於此處
  // （此處漏標＝整篇主文被誤殺），不強行合併以免擴大它們的行為範圍。
  const INLINE_DISPLAY_RE = /^(inline|inline-block|inline-flex|inline-grid|contents|ruby)/;

  // 非連結文字量：跳過 <a> / <button> 子樹累加 text node。散文段落的文字主體
  // 在連結外（段落內連結只占一小段），link-feed 容器則相反（文字全在 <a> 裡）
  // ——用它當段落判定的門檻，link feed 才不會因「children 全是 inline <a>」被
  // 誤判成段落而享主文保護（space.com article-social-feed 控制組實證）。
  function nonAnchorTextLen(el, lenOf) {
    let len = 0;
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        const t = norm(node.textContent);
        len += lenOf ? lenOf(t) : t.length;
      } else if (node.nodeType === 1 && node.tagName !== 'A' && node.tagName !== 'BUTTON') {
        len += nonAnchorTextLen(node, lenOf);
      }
    }
    return len;
  }

  // ---- 「這段文字夠長＝主文段落」的量法（2026-11-15 review A-05）-----------------
  // 「≥ 100 字的段落＝主文」「累計 ≥ 300 字＝含主文」這份事實原本散在十多處、各自
  // 寫 `.length >= 100`。100 是拿英文站調出來的；中文一個字的資訊量約等於兩個拉丁
  // 字元，同一段話中文版只有一半長度，raw 量法對中文站等於門檻加倍（v1.9.24、
  // v2.2.17、v2.2.18、v2.2.20 連續四版各修一處）。
  //
  // 單一入口：mainTextLen（CJK 權重，NS.cjkWeightedLen：中日韓字算 2、其餘算 1）。
  // **不是每一處都能改**——看這個門檻「放寬後」往哪邊倒：
  //   - 守方向（命中＝這塊含主文、別動它）：放寬只會少清 → 用 mainTextLen
  //   - 否決方向（命中＝規則啟動 / 保護失效、會多清）：放寬會讓中文站多清 → 留
  //     rawTextLen，該行以「A-05 raw：理由」註明
  // 盤點表與各點的真站樣本在 CHANGELOG v2.5.1；forcing：review-1115-b5-byline.spec.js
  // 掃原始碼，裸 `.length >= 100` 只能出現在帶「A-05 raw」註記的行。
  function mainTextLen(t) { return NS.cjkWeightedLen(t); }
  function rawTextLen(t) { return t.length; }

  function isProseParagraphDiv(el, minLen, lenOf) {
    if (!el || el.tagName !== 'DIV') return false;
    if (nonAnchorTextLen(el, lenOf || mainTextLen) < (minLen === undefined ? 100 : minLen)) return false;
    // figure/pre/code 內的 div 是圖說 / 程式碼結構，不是散文段落
    if (el.closest && el.closest('figure, pre, code')) return false;
    return isInlineOnlyBlock(el);
  }
  // 子節點全是行內層級（tag 在 NS.INLINE_TEXT_TAGS，或 computed display 是 inline 家族）
  // ＝這個區塊自己就是一段字，不是包著其他區塊的外殼。isProseParagraphDiv 與
  // wrapperContainsMainContentP 的 <li> 那一輪共用
  function isInlineOnlyBlock(el) {
    const inlineTags = (NS && NS.INLINE_TEXT_TAGS) || null;
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    for (const ch of el.children) {
      if (inlineTags && inlineTags.has(ch.tagName)) continue;
      if (!win || !win.getComputedStyle) return false;
      if (INLINE_DISPLAY_RE.test(win.getComputedStyle(ch).display)) continue;
      return false;
    }
    return true;
  }

  // 從 el 往上找最近的「散文段落」載體（tag 語意段落 or WYSIWYG 段落 div）。
  // 停在 stopAt（不含）或 document 頂。
  function nearestProseBlock(el, stopAt) {
    let cur = el.parentElement;
    while (cur && cur !== stopAt) {
      if (/^(?:LI|P|DD|DT|TD|TH|BLOCKQUOTE|FIGCAPTION)$/.test(cur.tagName)) return cur;
      if (isProseParagraphDiv(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function wrapperContainsMainContentP(wrapper) {
    if (!wrapper || !wrapper.querySelectorAll) return false;
    // v1.7.76：wrapper 自身就是一段主文（WYSIWYG 段落 div）→ 絕不可 hide。
    // 既有三道 guard 全是「掃後代」，walk-up 走到段落 div 自己那層時無人擋，
    // lastSafeWrapper 會停在段落上、整段被 hide。
    if (isProseParagraphDiv(wrapper)) return true;
    let acc = 0;
    for (const para of wrapper.querySelectorAll('p')) {
      const pl = mainTextLen(norm(para.textContent));
      if (pl >= 100) return true;
      acc += pl;
      if (acc >= 300) return true;
    }
    // v0.7.190：也掃 <div> 的 direct text（text node，不含子孫 element
    // 文字）。upmedia.mg 主文段落用 <div> 不用 <p>，原本 guard 全 miss →
    // heading text walk-up 把整個主文容器 hide。只看 direct text 是為了
    // 區分「div 本身就是段落」vs「div 是 wrapper 包子元素」——wrapper 的
    // direct text 接近 0、段落的 direct text 就是文章內容。
    for (const div of wrapper.querySelectorAll('div')) {
      const direct = Array.from(div.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent).join('');
      const dl = mainTextLen(norm(direct));
      if (dl >= 100) return true;
      acc += dl;
      if (acc >= 300) return true;
      // v1.7.76：WYSIWYG 段落 div（零 direct text、文字在 inline 巢狀內）
      if (isProseParagraphDiv(div)) return true;
    }
    // v3.29.2：清單項也是段落載體。編號 / 項目清單寫成的文章（「15 個預測」「10 個
    // 理由」）每一項是一整段散文、直接放在 <li> 裡，沒有 <p> 也沒有 <div>——上面兩輪
    // 都掃不到，整個清單對所有主文保護都是「無主文」（X 長文實例見 stripUtilityVariant
    // 註解：15 項、每項約 500 字）。只認「子節點全是行內層級」的 <li>，文字量算非連結
    // 的（推薦清單 / 目錄的 <li> 幾乎全是連結文字，不會因此享保護），門檻與 <p> 相同
    for (const li of wrapper.querySelectorAll('li')) {
      if (!isInlineOnlyBlock(li)) continue;
      const ll = nonAnchorTextLen(li, mainTextLen);
      if (ll >= 100) return true;
      acc += ll;
      if (acc >= 300) return true;
    }
    return false;
  }

  // 三道主文 anchor 保護：wrapper 含「>= 100 chars 單一 p / 累計 p text >= 300 /
  // title-anchor element」任一即視為「含主文」、不准砍。findSafeWrapperForHeading
  // 與 closest hit 分支共用此判定，保持結構性通則一致。
  //
  // v0.7.143：合一實作——「寬鬆 = 嚴格 + 加 title anchor」。原本兩條獨立 p loop
  // 維護成本高、改 p iteration 邏輯時要兩處改。改為直接 reuse 嚴格版。
  function wrapperContainsArticleAnchor(wrapper, exclude) {
    return wrapperContainsMainContentP(wrapper) || hasArticleTitleAnchor(wrapper, exclude);
  }

  // heading walk-up fallback：從 heading 往 articleEl 方向爬，停在「含主文長段
  // 落 / 累計主文 textLen / 含主文標題 anchor」之前一層，回傳停下時的最深安全
  // wrapper（找不到回 null）。兩處呼叫端共用：
  //   - hideInsideArticleByHeadingText 的 closest 失敗 fallback（v0.7.28 cnyes / v0.7.34 newtalk / v0.7.36 cna）
  //   - checkDynamicNoise 對 dynamic 注入的 heading 同樣處理
  // 三道保護由 wrapperContainsArticleAnchor 統一判定。
  // v3.7.5：pp 裡排在標題之前的段落（<p> / <pre>）文字量（CJK 權重）
  function proseBeforeHeading(pp, h) {
    let w = 0;
    for (const para of pp.querySelectorAll('p, pre')) {
      if (para.contains(h)) continue;
      if (!(para.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (para.closest('[data-jread-hidden="1"]')) continue;
      w += mainTextLen(norm(para.textContent));
      if (w >= NARROW_REPEAT_MIN_OWN_PROSE) break;
    }
    return w;
  }
  // review 2026-12-03 A1-09：同構貼文那道邊界只在呼叫端要求時啟用（opts.peerBoundary；目前只有「標題是
  // 留言標籤」）。原本對所有呼叫端生效，strict CTA 的推廣區塊整塊清走到「前面有 10 個中文字」就停、
  // 只藏掉按鈕、推廣文案留在內文
  function findSafeWrapperForHeading(h, articleEl, opts) {
    let cur = h;
    let lastSafeWrapper = null;
    const usePeerBoundary = !!(opts && opts.peerBoundary);
    // v3.7.5：標題在「同構重複貼文的其中一則」裡面（SO 答案），走到包著貼文本文的那一層
    // 就停——貼文裡的留言區標題（翻譯後「1 則留言」）只管留言區；短答案的本文擋不住
    // 一般的主文邊界，整則答案（或包著本文與留言的 post-layout）被當成留言區收掉
    let peerPost = null;
    for (let x = usePeerBoundary ? h.parentElement : null; x && x !== articleEl && articleEl.contains(x); x = x.parentElement) {
      if (isRepeatedPeerPost(x)) { peerPost = x; break; }
    }
    while (cur.parentElement && cur.parentElement !== articleEl &&
           articleEl.contains(cur.parentElement)) {
      const pp = cur.parentElement;
      if (wrapperContainsArticleAnchor(pp, h)) break;
      if (peerPost && peerPost.contains(pp) &&
          proseBeforeHeading(pp, h) >= NARROW_REPEAT_MIN_OWN_PROSE) break;
      lastSafeWrapper = pp;
      cur = pp;
    }
    return lastSafeWrapper;
  }

  // 「單一長段落」主文邊界：wrapper 內有任一 >= 100 chars 的 <p> 或 <div> direct
  // text 即視為含主文。是 wrapperContainsMainContentP 的「強訊號子集」——不含
  // 「累計短文字 >= 300」那道 guard。供 hideCommunityQaWidget walk-up 用：論壇
  // 類 widget 由大量短文字組成、累計輕易破 300 而被當主文誤保護，但其單一段落
  // 都很短；改只認單一長段落 / 標題 anchor 當邊界，widget 自己的短文字不再誤觸。
  //
  // lenOf（選填）：量「100」這個門檻的量法。review A-05 起**預設 mainTextLen（CJK
  // 權重）**——呼叫點多數是「含主文就停手」方向（walk-up 邊界、fixed 元素保護）；
  // 否決方向的呼叫點要明確傳 rawTextLen（目前：isLinkFeedContainer 的「無長段落」
  // gate、hideHeadingNoiseTail 的 before-check）。內層的 isProseParagraphDiv 跟著
  // 同一個量法走。
  function hasLongMainParagraph(wrapper, lenOf) {
    if (!wrapper || !wrapper.querySelectorAll) return false;
    const len = lenOf || mainTextLen;
    // v1.7.76：wrapper 自身即長段落（WYSIWYG 段落 div）也算，與
    // wrapperContainsMainContentP 對稱
    if (isProseParagraphDiv(wrapper, undefined, len)) return true;
    for (const para of wrapper.querySelectorAll('p')) {
      if (len(norm(para.textContent)) >= 100) return true;
    }
    for (const div of wrapper.querySelectorAll('div')) {
      const direct = Array.from(div.childNodes)
        .filter(n => n.nodeType === 3).map(n => n.textContent).join('');
      if (len(norm(direct)) >= 100) return true;
      if (isProseParagraphDiv(div, undefined, len)) return true;
    }
    return false;
  }

  // Community Q&A 社群論壇 widget 整塊清（wikiHow Tie-a-Tie 實測，Jimmy 2026-06-18
  // 截圖：頭像 / 標籤 absolute 定位在 reader 單欄流交疊、圖文錯亂）。主流 reader
  //（Safari / Firefox / Readability）都排除社群問答，JRead 同philosophy 整塊當雜訊。
  // 識別：heading（h2-h4）文字命中 /community q&a/（內容型態文字 heuristic、非站點/
  // class 特判）。hide 範圍：從 heading walk-up 到「不含主文標題 anchor、不含單一
  // >= 100 chars 長段落」的最外層 wrapper 整塊 hide——刻意用 hasLongMainParagraph
  // 而非 wrapperContainsMainContentP，繞過「累計短問答 >= 300」的誤保護（generic
  // heading walk-up 因此只 hide 得掉標題框、留下問答主體，實證 resolveTarget 停在
  // .headline_container）。單一長段落 guard 仍把真正的主文容器（步驟長描述）擋在
  // 邊界外、不誤殺。
  //
  // v2.5.26（wikiHow Tie-a-Tie 語料庫＋真站）：上面那條「單一長段落」邊界被問答自己的
  // 內容打穿——某一則社群回答超過 100 字，walk-up 在 `.qa.section` 那層就停，結果只藏
  // 得掉標題框、問答主體照樣留著（與當初 generic walk-up 同一個症狀）。問答的回答可以
  // 很長，長度不是邊界訊號。邊界改看「這個標題管到哪裡」（communityQaBoundary）：
  //   - 祖先裡出現另一個同級或更高級的 heading → 那一層已經跨到別的章節，停
  //   - 祖先裡、**排在這個標題之前**有主文長段落 → 那一層含前文，停
  //     （標題之後的長段落是問答自己的回答，不算）
  // 另外標題字樣補中文譯法（翻譯後「社群問答」不命中英文字樣，整區連標題都留著）。
  const COMMUNITY_QA_HEADING_RE = /community\s+q\s*&\s*a|社[群區]\s*(?:問答|Q\s*&\s*A)/i;
  function communityQaBoundary(pp, h) {
    const rank = +h.tagName[1];
    for (const hd of pp.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (hd === h) continue;
      if (+hd.tagName[1] <= rank && norm(hd.textContent)) return true;
    }
    for (const para of pp.querySelectorAll('p, div')) {
      if (para.contains(h)) continue;
      if (!(para.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING)) continue; // 只看標題之前
      const txt = para.tagName === 'P' ? para.textContent
        : Array.from(para.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('');
      if (mainTextLen(norm(txt)) >= 100) return true;
    }
    return false;
  }
  function hideCommunityQaWidget(articleEl, hidden) {
    for (const h of articleEl.querySelectorAll('h2, h3, h4')) {
      const t = norm(h.textContent);
      if (t.length > 24 || !COMMUNITY_QA_HEADING_RE.test(foldZhVariants(t))) continue;
      if (isInPreserved(h)) continue;
      let cur = h, lastSafe = null;
      while (cur.parentElement && cur.parentElement !== articleEl &&
             articleEl.contains(cur.parentElement)) {
        const pp = cur.parentElement;
        if (hasArticleTitleAnchor(pp, h) || communityQaBoundary(pp, h)) break;
        lastSafe = pp;
        cur = pp;
      }
      const target = lastSafe;
      if (target && target !== articleEl && articleEl.contains(target) &&
          !target.contains(articleEl) &&
          !(target.dataset && target.dataset.jreadHidden === '1')) {
        hide(target, hidden);
      }
    }
  }

  // 贊助 / 商業推薦 widget（「in partnership with X」/「presented by」/「sponsored
  // by」/「brought to you by」等贊助標記的推薦區塊）整塊清。
  // 對應 bug：autocar.co.uk 文末 heycar「USED CARS FOR SALE / in partnership with
  // Autotrader」車輛推薦 carousel（Jimmy 2026-06-25「文末這些都是廣告」）——heading
  // + 多個車輛連結 + 價格。server HTML 只有空殼 wrapper + 1 車，heading / 品牌 /
  // 多車是 client 端 JS 晚注入：clean() 當下 block 未 populate 時靜態
  // hideInsideArticleSidebarColumns 條件 C（link-heavy widget）漏抓、注入後又因
  // class 無 keyword / heading 走 resolveHeadingNoiseTarget 被「累計短文字 >= 300」
  // 主文保護擋成只藏 heading（同 Community Q&A 問題）→ 殘留可見。
  // 結構訊號（跨站通用、非站點 class 特判，符合硬規則 3）：heading（h1-h4）文字含
  // 贊助標記 → 從 heading 用 hasArticleTitleAnchor / hasLongMainParagraph 邊界
  // walk-up（繞過累計短文字誤保護，與 hideCommunityQaWidget 同款）找「不含主文長
  // 段落的最外層 wrapper」整塊 hide。自帶安全性：只 hide 不含長段落的 widget block
  // ——若「in partnership with」heading 引導真內容區（含 prose 長段），walk-up 在
  // 第一層即 break、lastSafe=null、不 hide。靜態（hideSponsoredPartnershipWidgets）
  // 與動態（checkDynamicNoise）共用 hideSponsorWidgetFromHeading（lazy 注入兜底）。
  const SPONSOR_WIDGET_HEADING_RE = /\bin\s+partnership\s+with\b|\bpresented\s+by\b|\bbrought\s+to\s+you\s+by\b|\bsponsored\s+by\b/i;
  const SPONSOR_WIDGET_HEADING_MAX_LEN = 60;
  function hideSponsorWidgetFromHeading(h, articleEl, hidden) {
    if (isInPreserved(h)) return false;
    let cur = h, lastSafe = null;
    while (cur.parentElement && cur.parentElement !== articleEl &&
           articleEl.contains(cur.parentElement)) {
      const pp = cur.parentElement;
      if (hasArticleTitleAnchor(pp, h) || hasLongMainParagraph(pp)) break;
      lastSafe = pp;
      cur = pp;
    }
    const target = lastSafe;
    if (target && target !== articleEl && articleEl.contains(target) &&
        !target.contains(articleEl) &&
        !(target.dataset && target.dataset.jreadHidden === '1')) {
      hide(target, hidden);
      return true;
    }
    return false;
  }
  function hideSponsoredPartnershipWidgets(articleEl, hidden) {
    for (const h of articleEl.querySelectorAll('h1, h2, h3, h4')) {
      const t = norm(h.textContent);
      if (t.length > SPONSOR_WIDGET_HEADING_MAX_LEN || !SPONSOR_WIDGET_HEADING_RE.test(t)) continue;
      hideSponsorWidgetFromHeading(h, articleEl, hidden);
    }
  }

  // v2.2.18：贊助連結 widget（連結層訊號，翻譯 / 改版無關）。autocar heycar 二手車
  // carousel 回歸：「in partnership with Autotrader」改成 client 端晚補的 logo 圖，
  // 伺服器版標題只剩「used cars for sale」→ 上面的 heading 文字軌失效；翻譯輪另因
  // sidebar 條件 C 的「主欄 ≥ 這欄 ×3」在譯文主欄縮水後不成立而殘留。但每個車輛
  // 連結都帶 `utm_medium=partnership`——連結本身宣告了商業合作身分。
  // 結構訊號（硬規則 3）：HTML 的 rel="sponsored"（付費連結的標準標記）或 UTM 標準
  // 參數 utm_medium 為 partnership / partner / affiliate / sponsored / paid。
  // 判定：從贊助連結沿 sponsor heading 規則同一組邊界（標題錨 / 主文長段）往上找
  // 最外層 wrapper，且 wrapper 必須 (1) 含 ≥ SPONSORED_LINK_WIDGET_MIN 個贊助連結、
  // (2) 連結密度 ≥ SPONSORED_LINK_WIDGET_MIN_LD（幾乎全是連結）。散文裡單一聯盟
  // 連結（評測文「在 Amazon 購買」）不夠 3 個、或所在段落連結密度低，不命中。
  const SPONSORED_LINK_UTM_RE = /[?&]utm_medium=(partnership|partner|affiliate|sponsored|paid)(?:[&#]|$)/i;
  const SPONSORED_LINK_WIDGET_MIN = 3;
  const SPONSORED_LINK_WIDGET_MIN_LD = 0.7;
  function isSponsoredLink(a) {
    if (/\bsponsored\b/i.test(a.getAttribute('rel') || '')) return true;
    return SPONSORED_LINK_UTM_RE.test(a.getAttribute('href') || '');
  }
  function hideSponsoredLinkWidgets(articleEl, hidden, scope) {
    for (const a of scopedQueryAll(scope, articleEl, 'a[href], a[rel]')) {
      if (!isSponsoredLink(a)) continue;
      if (a.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(a)) continue;
      let cur = a, lastSafe = null;
      while (cur.parentElement && cur.parentElement !== articleEl &&
             articleEl.contains(cur.parentElement)) {
        const pp = cur.parentElement;
        if (hasArticleTitleAnchor(pp, a) || hasLongMainParagraph(pp)) break;
        lastSafe = pp;
        cur = pp;
      }
      if (!lastSafe || lastSafe.contains(articleEl)) continue;
      let count = 0;
      for (const x of lastSafe.querySelectorAll('a')) if (isSponsoredLink(x)) count++;
      if (count < SPONSORED_LINK_WIDGET_MIN) continue;
      const text = norm(lastSafe.textContent);
      if (!text) continue;
      let linkLen = 0;
      for (const x of lastSafe.querySelectorAll('a')) linkLen += norm(x.textContent).length;
      if (linkLen / text.length < SPONSORED_LINK_WIDGET_MIN_LD) continue;
      if (isSponsoredContentList(lastSafe)) continue;
      hide(lastSafe, hidden);
    }
  }
  // v3.28.5（review 2026-12-26 R1-03）：優惠／選品清單文的主文本體也是「一串贊助連結」——Google 要求
  // 聯盟連結標 rel="sponsored"，每日優惠、黑五清單的內容就是 `<ul><li><a rel="sponsored">品名 — 價格</a>…`，
  // 原本整份清單被當 widget 藏掉、文章只剩前言。widget 與內容清單的結構差別：widget 是卡片（縮圖、
  // 自訂外殼；autocar 二手車 carousel、tvbs 選戰專區都不是清單），內容清單是散文流裡的純文字 <ul>/<ol>。
  // 判定：贊助連結全部在 <li> 裡，而且整個外殼沒有圖。語料庫 195 頁普查：被這條規則藏掉的 4 頁都不是清單
  function isSponsoredContentList(wrap) {
    if (wrap.querySelector('img, picture, video, svg')) return false;
    let n = 0;
    for (const x of wrap.querySelectorAll('a')) {
      if (!isSponsoredLink(x)) continue;
      const li = x.closest('li');
      if (!li || !wrap.contains(li) && li !== wrap) return false;
      const list = li.parentElement;
      if (!list || (list.tagName !== 'UL' && list.tagName !== 'OL')) return false;
      n++;
    }
    return n > 0;
  }

  // Substack publication 推薦卡（文末「Recommend X to your readers」recommendation
  // footer widget）整塊清。
  // 對應 bug（Jimmy 2026-06-26 chinatalk.media 截圖「向您的讀者推薦 ChinaTalk」小
  // logo 圖疊在文字上）：widget = 小 logo img(48px) + heading「Recommend <pub> to
  // your readers」+ 簡介段 + Subscribe 按鈕。Substack 的 class 全是 emotion hash
  //（`pencraft pc-...`）無 keyword 可命中 → 靜態 hideInsideArticleByKeyword 漏；
  // heading 走 walk-up 又因簡介短段時而觸 hasLongMainParagraph 邊界不穩 → heading
  // 軌也不可靠。唯一穩定訊號是 Substack 平台慣例屬性 data-testid="recommendation-
  // footer"。
  // 結構訊號（符合硬規則 3，非站點 hostname / 單站 class 特判）：data-testid 的語意
  // 值含「recommendation」＝跨站「推薦 widget」語意標記，與既有 NOISE_KEYWORD_RE 的
  // `recommendation`（strong）/ THIRD_PARTY_AD_SEL 的 `[data-testid="ad-unit"]`
  // 同類——對 class 是 hash 的 React/CSS-in-JS 站，data attribute 是唯一可命中的語意
  // 載體。且翻譯不改屬性 → translate-first Safari（Jimmy 實機）同樣命中。
  const RECOMMENDATION_WIDGET_SEL = '[data-testid*="recommendation"]';
  function hideRecommendationWidgetFrom(el, articleEl, hidden) {
    if (!el || el === articleEl) return false;
    if (el.contains && el.contains(articleEl)) return false;
    if (isInPreserved(el)) return false;
    if (el.dataset && el.dataset.jreadHidden === '1') return true;
    // 巢狀 testid（內層 button 等也帶 recommendation testid）：祖先已被 hide 則跳過，
    // 只 hide 最外層 widget 容器。
    if (el.parentElement && el.parentElement.closest('[data-jread-hidden="1"]')) return false;
    hide(el, hidden);
    return true;
  }
  function hideRecommendationWidgets(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll(RECOMMENDATION_WIDGET_SEL)) {
      hideRecommendationWidgetFrom(el, articleEl, hidden);
    }
  }

  // Substack 平台文末互動 / 推薦嵌入雜訊（reaction bar / digest 推薦卡 / 分享 CTA
  // 說明段）。對應 bug（Jimmy 2026-07-09 culpium translate-first 實測，接續 v1.6.31
  // 訂閱 widget + 文字式 reaction bar）：翻譯後文末殘留「更多來自 X：」推薦文章卡
  // 4 張 + 文首/文末 like/comment/restack/share 反應列 + 分享 CTA 說明。
  // 三塊全是 Substack 平台慣例語意 class，且與主文段落同層（body.markup 直接子、
  // 混在主文流裡）→ heading walk-up 第一層就撞含主文的 body.markup、被主文保護擋下
  // 只能 hide heading 自己，清不掉卡片 / 反應列。故精確 selector hide（比照
  // RECOMMENDATION_WIDGET_SEL：不 walk-up、零主文誤殺）。
  // 結構訊號（符合硬規則 3，跨數十萬 Substack 站的平台角色 class，非站點 hostname /
  // 單站身份，與既有 RECOMMENDATION_WIDGET_SEL data-testid / NOISE_KEYWORD_RE 語意
  // class token 同類）：
  //   .post-ufi                  = Universal Feedback Interface（讚 / 留言 / 轉發 / 分享
  //                                反應列）——button 被 hideInsideArticleAllButtons 清掉後
  //                                容器 + 讚數連結（「15 贊」「1 重新堆疊」）仍殘留，整塊清
  //   [class*="digestPostEmbed"] = 文末 / 內文推薦文章嵌入卡（連結 + 縮圖 + 標題 + 相對
  //                                日期），class 帶 emotion hash suffix（digestPostEmbed-xxxxx）
  //                                故用 substring match
  //   .cta-caption               = 分享 / 訂閱按鈕的說明段（「Easy to read. Easy to share.」）
  // 翻譯不改 class → translate-first Safari（Jimmy 實機）同樣命中。
  // 「更多來自 X：」推薦區 heading（class header-anchor-post 與主文章節 H4 共用、不可靠
  // class）靠 NOISE_HEADING_TEXT_RE 的「更多來自」/ 英文「more from」文字訊號清（本函式不含）。
  const SUBSTACK_PLATFORM_NOISE_SEL = '.post-ufi, [class*="digestPostEmbed"], .cta-caption';
  function hideSubstackPlatformNoiseFrom(el, articleEl, hidden) {
    if (!el || el === articleEl) return false;
    if (el.contains && el.contains(articleEl)) return false;
    if (isInPreserved(el)) return false;
    if (el.dataset && el.dataset.jreadHidden === '1') return true;
    // 巢狀（post-ufi 內含 post-ufi-button 等）：祖先已被 hide 則跳過，只 hide 最外層容器。
    if (el.parentElement && el.parentElement.closest('[data-jread-hidden="1"]')) return false;
    hide(el, hidden);
    return true;
  }
  function hideSubstackPlatformNoise(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll(SUBSTACK_PLATFORM_NOISE_SEL)) {
      hideSubstackPlatformNoiseFrom(el, articleEl, hidden);
    }
  }

  // strict CTA（立即報名 / 立即下載 等）promo block 整塊清：esmchina 類站把
  // 整段活動推廣文字塞進單一 `<a>`、hide 該 `<a>` 即清乾淨；但 shoppingdesign
  // 類站把推廣 banner 拆成「標題 div + 描述 div + 報名 <a>」多個 sibling
  // （`div.title2` + `div.info2` + `a.btn-only2`），只 hide `<a>` 會留下標題 +
  // 描述殘留。通則：strict CTA 是「活動 / 課程推廣 block」的最強訊號（主文不會
  // 自己叫讀者「立即報名」），從 CTA 往上找「不含主文的最外層 wrapper」（重用
  // findSafeWrapperForHeading 的 walk-up + 主文保護）整塊 hide。walk-up 止於含
  // 主文長段落 / 標題 anchor 的祖先，主文一定受保護；找不到安全 wrapper（CTA
  // 的 parent 就含主文，例：esmchina 單一 <a> 直接掛在主文流）則退回只 hide
  // CTA 自己。回傳是否有 hide。
  function hideStrictCtaPromoBlock(ctaEl, articleEl, hidden) {
    if (!ctaEl || isInPreserved(ctaEl)) return false;
    const block = findSafeWrapperForHeading(ctaEl, articleEl);
    // v2.5.7：整塊清不可帶走 dateline。bbc culture 實證（Jimmy 2026-11-16，先翻譯
    // 再進閱讀模式）：byline 區塊同一層放「日期 <time>＋作者＋分享 / 儲存 / Google
    // 偏好來源按鈕」，按鈕譯成「在 Google 上設為偏好」命中 strict 的「設為偏好」
    // 句型，walk-up 一路停在 byline 區塊外層（內無長段落、無標題 anchor）→ 日期與
    // 作者整行跟著消失。原文「Add as preferred on Google」只命中一般軌、不整塊清，
    // 所以只有翻譯後、且譯文剛好是這個句型時才發生（與瀏覽器無關）。
    // 通則：walk-up 範圍收斂到「不含 <time> 的最外層」——promo banner 不會把文章
    // dateline 包在裡面；含 <time> 就代表已經爬進 byline / metadata 列。保護側：
    // 寧可少清（留下按鈕列外殼，按鈕本身另有 rule 清），不可吃掉 metadata。
    // 靜態 clean 與動態 observer 都經本函式，單點修。
    let target = block || ctaEl;
    if (block && block.querySelector && block.querySelector('time')) {
      target = ctaEl;
      for (let p = ctaEl.parentElement; p && p !== block; p = p.parentElement) {
        if (p.querySelector('time')) break;
        target = p;
      }
    }
    if (target === articleEl) return false;
    if (target.contains && target.contains(articleEl)) return false;
    if (target.dataset && target.dataset.jreadHidden === '1') return true;
    hide(target, hidden);
    return true;
  }

  // ---- heading 雜訊 target 解析（靜態 clean + 動態 observer 單一資料源）-----
  // C5（v0.8.22）：原本 hideInsideArticleByHeadingText（靜態 clean）與
  // checkDynamicNoise（MutationObserver 動態雜訊）各維護一份「命中雜訊 pattern
  // 的 heading → 決定 hide 哪個元素」邏輯。兩份是同一份事實的雙實作，必然 drift
  // ——dynamic 版的註解（v0.7.31 cnyes 修法）自己就記著「歷史上漏同步靜態的
  // p/div/span 擴展 + walk-up fallback」。CLAUDE.md 工作流原則 5：回頭重整 path
  // 合一，不靠註解防 drift。
  //
  // 前置條件由呼叫端負責（兩條 path 的 candidate 蒐集 / regex 命中 / max_len
  // 過濾不同，留各自處理）：h 已確認命中 NOISE_HEADING regex、非 button 內、
  // 非 PRESERVE_SEL 內。本函式只做「target 解析 + hide」這段共用邏輯。
  // 回傳 true 表示有 hide（呼叫端據此決定 loop continue / observer return）。
  //
  // 解析順序（與舊靜態版逐行等價）：
  //   1. closest('section, aside')——精確命中 section-level 容器
  //   2. tooWide 檢查：closest 命中含主文 anchor 的過寬容器 → 改走 walk-up
  //   3. walk-up fallback（findSafeWrapperForHeading）找不含主文的最深 wrapper
  //   4. 連 walk-up 都失敗 → hideHeadingNoiseTail（尾段清除 / 最後防線 hide(h)）
  //   5. 最終四道主文保護 guard + hide(target)
  // link-feed 容器判定（v0.8.54 nytimes 實證）：文末推薦 feed（Related
  // Content 群組 / Trending 列表）由大量短 teaser <p> 組成，累計文字輕易
  // >= 300 chars，誤觸 wrapperContainsMainContentP 的累計門檻而被 tooWide
  // 當主文保護、整區推薦 feed 只藏得掉 heading。但 feed 的結構特徵與主文
  // 截然相反：無任何單一 >= 100 chars 長段落、文字大半在 <a> 內（teaser
  // 標題即連結）。實測 nytimes 推薦區 link density 0.69、主文 section
  // 0.08，分隔帶寬。三條件全中才視為 link feed：
  //   - 無 >= 100 chars 的 <p>（主文段落不存在）
  //   - <a> 內文字佔總文字 >= 0.5
  //   - <a> 數 >= 3（排除「一小段引言 + 一兩個連結」的合法短區塊）
  const MEDIA_FEED_MIN_LINK_SHARE = 0.15;
  const MEDIA_FEED_MIN_LINKED_MEDIA = 3;
  function isLinkFeedContainer(el) {
    if (!el || !el.querySelectorAll) return false;
    // v1.7.23 cn.nytimes 修法：「無主文長段落」gate 原本只掃 <p>——div 段落站
    // （cn.nytimes 正文 38 個 div.article-paragraph、<p> 只有 footer 短句）
    // 全 miss，加上正文內嵌圖 >= 3 + 連結 >= 5 命中 v1.6.5 媒體訊號分支，
    // 整個 section.article-body 被誤判成縮圖卡片 feed（實測 link 文字占比僅
    // 0.031，正文特徵明顯）→ tooWide 主文保護被繞過、正文整段 hide。改用
    // hasLongMainParagraph（p >= 100 **或** div direct text >= 100，與其他
    // 主文 guard 同款「div 當段落」判準）當 gate。
    // A-05 raw：否決方向——「有長段落」會否決 feed 判定；改權重後中文推薦 feed 的
    // 50–99 字摘要會被當主文段落、整區推薦只藏得掉 heading
    if (hasLongMainParagraph(el, rawTextLen)) return false;
    const links = el.querySelectorAll('a');
    if (links.length < 3) return false;
    const total = norm(el.textContent).length;
    if (!total) return false;
    let linkText = 0;
    for (const a of links) linkText += norm(a.textContent).length;
    if (linkText / total >= 0.5) return true;
    // v1.6.5：縮圖卡片式推薦 feed——teaser 標題 / 圖說常在 <a> 外（NYT 文末「Related
    // Content / 編輯精選」lazy feed 實測：link 文字占比僅 0.31、25 連結 + 22 縮圖、
    // 無任一 >= 100 字長段落），純看 link 文字占比會漏、只 hide 得掉 heading。補媒體
    // 訊號：無長段落（上方 gate 已確認）+ 大量縮圖卡（img/picture >= 3 且 link >= 5）
    // = 卡片 feed、非主文。安全性：本函式只在 resolveHeadingNoiseTarget 的 tooWide 判定
    // 內呼叫（前提已命中 recirculation noise heading 如「Related Content」），真主文區塊
    // 不帶此類 heading、且有長段落會被上方 gate 擋，photo essay 主文也不會命中。
    //
    // v3.26.6：再加一道「卡片的連結形狀」。「無長段落」gate 量的是原始字數，短段落文章翻成中文後
    // 每段都不到 100 字（Medium 一篇一句一段的散文：147 段、譯文最長 83 字），內文配圖 11 張＋
    // 連結 13 個就整個被當成縮圖卡片 feed——文中的「訂閱電子報」小標往上收到主文 <section>，
    // tooWide 主文保護被這裡繞過，閱讀模式只剩作者列（Jimmy 2026-12-08 回報）。
    // 卡片 feed 的連結是「整張卡片點得進去」，兩種形狀至少佔一種：
    //   - 縮圖本身包在連結裡（NYT 文末 feed：<a><img></a>＋圖說在連結外）→ 連結內的圖 >= 3
    //   - 標題就是連結 → 連結文字占比不低（NYT 推薦區實測 0.31）
    // 主文的圖是內文配圖、連結是句子裡的幾個詞，兩種都不成立：Medium 這篇連結內的圖 1 張（頭像）、
    // 連結文字占比 0.026；cn.nytimes 主文 0.031、NYT 主文 0.08。
    // 這條不驗：內文配圖每張都包在連結裡（點圖開大圖的站）的短段落文章，仍會走到下面的數量判定
    const linkedMedia = el.querySelectorAll('a img, a picture').length;
    if (linkedMedia < MEDIA_FEED_MIN_LINKED_MEDIA && linkText / total < MEDIA_FEED_MIN_LINK_SHARE) return false;
    const mediaCount = el.querySelectorAll('img, picture').length;
    return mediaCount >= 3 && links.length >= 5;
  }

  // v2.5.26：推薦卡片牆（github.blog 文末「Related posts」真站＋語料庫實證）。區塊是
  // `<section><h2>Related posts</h2><div><article 卡片>×3</div></section>`，每張卡片
  // ＝分類連結＋標題連結（h3 > a）＋一段 130–180 字的摘要 <p>。摘要 >= 100 字讓
  // isLinkFeedContainer 的「無主文長段落」gate 不成立、tooWide 把整區當主文保護，
  // 結果只藏得掉 heading，三張卡片（標題＋摘要＋縮圖位）留在文末。
  // 結構訊號（與站點、class、語言無關）——在「已命中推薦類雜訊 heading」的前提下，
  // 區塊內除了那個雜訊 heading 以外：
  //   1. 至少 TEASER_CARD_MIN 個 heading，而且**每一個**都是「整個標題就是一條連到
  //      同站別頁的連結」（文字 >= REC_HEADING_LINK_SHARE 在 <a href> 內）。有任何
  //      一個不是連結的小標 → 那是有章節的內文，不算
  //   2. 每個 heading 的「卡片」（往上走到不含其他 heading 的最外層祖先）至多一段
  //      >= 100 字的段落、整張卡片文字不超過 TEASER_CARD_MAX_TEXT
  //   3. 區塊裡所有 >= 100 字的段落都住在某張卡片裡（卡片以外沒有內文段落）
  // 「產品盤點文」（每節標題連到商品頁＋說明段）不在此列：連結要是同站別頁
  // （盤點文多半連到站外商店），而且前提是區塊由推薦類雜訊 heading 領頭。
  const TEASER_CARD_MIN = 2;
  const TEASER_CARD_MAX_TEXT = 600;
  function headingOtherPageLinkShare(el, sameSiteOnly) {
    const total = norm(el.textContent).length;
    if (!total) return 0;
    let linked = 0;
    for (const a of el.querySelectorAll('a[href]')) {
      let u;
      try { u = new URL(a.getAttribute('href'), location.href); } catch (_) { continue; }
      if (isSamePageUrl(u, { sameOriginOnly: true })) continue;
      // review 2026-12-03 A1-06：同站判定走入口、政策明寫 host。報告建議改成 brand（與同流程的
      // isTeaserCardShape 一致），試作後撤回：公司部落格的產品盤點文每節標題連到自家商店
      //（blog.example.com → shop.example.com，同品牌不同主機）會被當成推薦卡片牆整區藏掉
      //（v2526-B 的盤點文反例）。這裡的方向是「命中＝多清」，維持較嚴的 host
      if (sameSiteOnly && !urlIsSameSiteArticle(u, 'host')) continue;
      linked += norm(a.textContent).length;
    }
    return linked / total;
  }
  function isTeaserCardFeed(el, noiseHeading) {
    if (!el || !el.querySelectorAll) return false;
    const heads = [];
    for (const hd of el.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (hd === noiseHeading || hd.contains(noiseHeading)) continue;
      if (!norm(hd.textContent)) continue;
      if (headingOtherPageLinkShare(hd, true) < REC_HEADING_LINK_SHARE) return false;
      heads.push(hd);
    }
    if (heads.length < TEASER_CARD_MIN) return false;
    const cards = [];
    for (const hd of heads) {
      let card = hd;
      while (card.parentElement && card.parentElement !== el &&
             card.parentElement.querySelectorAll('h1, h2, h3, h4, h5, h6').length === 1) {
        card = card.parentElement;
      }
      if (norm(card.textContent).length > TEASER_CARD_MAX_TEXT) return false;
      cards.push(card);
    }
    const longPerCard = new Map();
    for (const para of el.querySelectorAll('p, div')) {
      let len;
      // 量法走 mainTextLen（CJK 權重）：這裡的方向是「卡片外有長段落就不算卡片牆」，
      // 權重讓中文段落更容易算長段落＝更保守（少清）
      if (para.tagName === 'P') len = mainTextLen(norm(para.textContent));
      else {
        len = mainTextLen(norm(Array.from(para.childNodes)
          .filter(n => n.nodeType === 3).map(n => n.textContent).join('')));
      }
      if (len < 100) continue;
      const card = cards.find(c => c.contains(para));
      if (!card) return false;
      const n = (longPerCard.get(card) || 0) + 1;
      if (n > 1) return false;
      longPerCard.set(card, n);
    }
    return true;
  }

  // 行內強調 ≠ section heading（v0.8.169 stratechery 修法）：strong/em/b/span
  // 候選若只是某散文塊（li/p/td/dd/blockquote/figcaption）裡的一小段 inline
  // 強調（自身文字遠短於所在塊），就是內文的一部分、不是標題。誤判成 heading
  // 會讓 resolveHeadingNoiseTarget walk-up 殺掉整個祖先容器。
  // stratechery 實案：<li>（681 chars）內一個 <em>see also</em>（命中 base
  // pattern `^see\s+also`）→ resolveHeadingNoiseTarget 從 em walk-up 把整個
  // <ol>（含主文第 2、3 點）當 safe wrapper hide。
  // upmedia.mg 的標準 <strong>（延伸閱讀：<a>…</a>）</strong> 不在此列：它自身
  // 即整個塊（block 文字 ≈ 候選文字），不命中「埋在長散文裡」條件，仍照清。
  // 靜態 hideInsideArticleByHeadingText 與動態 checkDynamicNoise 單一資料源。
  function isInlineEmphasisInProse(h) {
    if (!/^(?:STRONG|EM|B|SPAN)$/.test(h.tagName)) return false;
    // v1.7.76：段落載體不只 tag 語意段落——WYSIWYG 站（X longform / Draft.js
    // / Lexical）的段落是 div，closest 全 miss → 段落內的行內連結 / 強調文字
    // 被當 section heading（X 實證：內文連結文字 `varickagents.com/newsletter`
    // 命中 newsletter pattern，walk-up 把整篇內文 hide）
    const block = h.closest('li, p, dd, dt, td, th, blockquote, figcaption') ||
      nearestProseBlock(h);
    if (!block || block === h) return false;
    const blockLen = norm(block.textContent).length;
    const elLen = norm(h.textContent).length;
    return blockLen - elLen >= 40 && elLen / (blockLen || 1) < 0.5;
  }

  // v2.2.17：清單引導句 ≠ section heading（dev.to 實證）。正文用「Trending
  // CSS-centric tech:」這種 <p> 引出一串純文字條列，`^(trending|…)(\s+\S+){0,3}$`
  // 命中後走 tail-cleanup，連後面五節正文一起藏掉。推薦區 heading 引出的是連結
  // feed（Related: + 連結清單）；緊接一份「≥2 條、零連結」的 ul/ol＝正文條列的
  // 引導句，不是雜訊 heading。只認非 semantic heading 候選（p/div/span/strong），
  // h2–h6 是作者明示的 section 標題，維持舊判定。靜態 + 動態單一資料源（住在
  // resolveHeadingNoiseTarget 入口）。
  function isProseListLeadIn(h) {
    if (/^H[1-6]$/.test(h.tagName)) return false;
    const next = h.nextElementSibling;
    if (!next || (next.tagName !== 'UL' && next.tagName !== 'OL')) return false;
    if (next.querySelectorAll(':scope > li').length < 2) return false;
    return !next.querySelector('a');
  }

  // 留言標籤（「留言」「留言 2」「留言（全數更新）」「2 則留言」「Comments (12)」）：既是留言區
  // 的標題，也是作者列裡的留言數 chip
  // review 2026-12-03 A1-07：詞表與 NOISE_HEADING_TEXT_RE 的留言分支是同一份事實（那邊是一條
  // 大 regex 的字面分支，這裡由陣列組）。原本這裡的「名詞在前」分支少了 responses／replies／
  // discussion：「Responses (3)」命中雜訊標題卻拿不到留言區加寬，只藏掉標題、留言全留著。
  // 兩邊逐詞對齊由 review-1203-b4.spec.js forcing；加新詞兩邊都要加
  const COMMENT_LABEL_NOUNS_CJK = ['回應', '回覆', '留言', '評論'];            // 可接在數字後面（「2 則留言」）
  const COMMENT_LABEL_NOUNS_CJK_BARE = ['댓글', 'コメント'];                    // 只有名詞在前的寫法
  const COMMENT_LABEL_NOUNS_EN = ['comments?', 'responses?', 'replies'];        // 「12 Comments」「Comments (12)」
  const COMMENT_LABEL_NOUNS_EN_BARE = ['discussion'];                           // 只有名詞在前（「Discussion (4)」）
  const COMMENT_COUNT_LABEL_RE = new RegExp('^(?:' +
    '\\d+\\s*[則條個]?\\s*(?:' + COMMENT_LABEL_NOUNS_CJK.join('|') + ')' +
    '|\\d+\\s+(?:' + COMMENT_LABEL_NOUNS_EN.join('|') + ')' +
    '|(?:' + COMMENT_LABEL_NOUNS_CJK.concat(COMMENT_LABEL_NOUNS_CJK_BARE, COMMENT_LABEL_NOUNS_EN, COMMENT_LABEL_NOUNS_EN_BARE).join('|') + ')' +
      '\\s*(?:\\d+|[（(][^)）]*[)）])?' +
    ')$', 'i');
  // review 2026-12-03 A1-03：「這個 <p> 是不是主文段落」的單一入口。原本五處各寫一份、長度
  // 量法與排除條件都不同（mainParagraphPrecedes 不排除圖說／引言裡的段落、也不看站方有沒有
  // 藏；TitleEcho 用 raw 80；…）。mainTextLen 只統一了「怎麼量長度」，這裡統一「哪些段落算數」：
  //   - 長度：CJK 權重 >= opts.min（預設 100）
  //   - 不在清單項、圖與圖說、引言、表格、側欄裡
  //   - 不在主文裡另一個巢狀外殼（article／footer／nav）裡——文末推薦卡的摘要段不是主文；
  //     opts.ref 自己也在那個外殼裡時不排除（問的是同一張卡片裡的相對位置）
  //   - 沒被 JRead 藏、也沒被站方藏（display／visibility，沿祖先鏈到 articleEl）
  // 沒收進來的：tailBoundary 那份「p, li 單段 >= 100 或累計 >= 300」是累計量、問的不是單一段落
  const BODY_PARAGRAPH_EXCLUDE_SEL = 'li, figure, figcaption, blockquote, table, aside';
  function isBodyParagraph(p, articleEl, opts) {
    const o = opts || {};
    if (!p || mainTextLen(norm(p.textContent)) < (o.min === undefined ? 100 : o.min)) return false;
    const ex = p.closest(BODY_PARAGRAPH_EXCLUDE_SEL);
    if (ex && ex !== articleEl && articleEl.contains(ex)) return false;
    const shell = p.closest('article, footer, nav');
    if (shell && shell !== articleEl && articleEl.contains(shell) && !(o.ref && shell.contains(o.ref))) return false;
    return isRenderedInChain(p, NS.SITE_HIDDEN_SIGNALS.TEXT, articleEl, true);
  }
  function firstBodyParagraph(articleEl, opts) {
    const skip = opts && opts.skip;
    for (const p of articleEl.querySelectorAll('p')) {
      if (p !== skip && isBodyParagraph(p, articleEl, opts)) return p;
    }
    return null;
  }
  // el 之前是否已有主文段落（isBodyParagraph）——分辨「標題下的作者列」與「文末的卡片」。
  // A1-03：原本副標 <p>、首圖 <figcaption><p> 長圖說排在作者列之前也被算成主文，作者列保護
  // 失效、帶留言數 chip 的作者列整列被當留言區藏掉；站方 display:none 的長 <p> 也算
  function mainParagraphPrecedes(el, articleEl) {
    for (const para of articleEl.querySelectorAll('p')) {
      if (el.contains(para)) continue;
      if (!(el.compareDocumentPosition(para) & 2 /* DOCUMENT_POSITION_PRECEDING */)) return false;
      if (isBodyParagraph(para, articleEl, { ref: el })) return true;
    }
    return false;
  }
  function firstVisibleTextIsWithin(wrapper, h) {
    const doc = wrapper.ownerDocument;
    const walker = doc.createTreeWalker(wrapper, 4 /* NodeFilter.SHOW_TEXT */);
    let n;
    while ((n = walker.nextNode())) {
      if (!norm(n.nodeValue)) continue;
      const pe = n.parentElement;
      if (!pe || /^(?:SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(pe.tagName)) continue;
      if (pe.closest('[data-jread-hidden="1"]') || isSiteHiddenWithin(pe, wrapper)) continue;
      return h.contains(n);
    }
    return false;
  }
  // v2.5.32：文中單張推薦卡（GQ 台灣 HTML 快照回放實證：內文段落之間的「繼續閱讀」卡，
  // 結構是 標籤「繼續閱讀」→ 標題連結（連到同站別篇）→ 一段摘要 <p> → 作者列 → 縮圖
  // 連結）。一般 walk-up 遇到「含 >= 100 權重的段落」就停，摘要約 75 個中文字（權重
  // 150）讓它停在標籤那一層，結果只藏掉「繼續閱讀」四個字，卡片標題、摘要、作者列
  // （看起來像重複的作者列）留在文中。同頁另外 4 張摘要較短或沒有摘要的卡片整張清掉。
  // isTeaserCardFeed 管「多張卡片牆」（至少 2 個 heading），單張卡沒有 heading、接不到。
  // 結構訊號（在「已命中推薦類雜訊標籤」的前提下，逐層往上，每層都要成立）：
  //   - 標籤是這一層第一段看得到的文字（前面沒有內文）
  //   - 這一層不含任何 h1–h6、不含文章標題錨點，總字數 <= TEASER_CARD_MAX_TEXT
  //   - >= 100 權重的段落至多一段，而且這一層有一條連到別頁、文字 >= 8 字的連結（卡片
  //     標題），長段落不在那條連結裡
  // 內文容器總字數遠超 600、而且多段長段落，walk-up 一定停在卡片外緣
  const SINGLE_TEASER_TITLE_MIN = 8;
  function isSingleTeaserCard(el, h) {
    if (!el || !el.querySelectorAll) return false;
    if (norm(el.textContent).length > TEASER_CARD_MAX_TEXT) return false;
    for (const hd of el.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (hd !== h && !hd.contains(h) && norm(hd.textContent)) return false;
    }
    if (!firstVisibleTextIsWithin(el, h)) return false;
    let longs = 0;
    for (const para of el.querySelectorAll('p, div')) {
      const len = para.tagName === 'P' ? mainTextLen(norm(para.textContent))
        : mainTextLen(norm(Array.from(para.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('')));
      if (len >= 100 && ++longs > 1) return false;
    }
    for (const a of el.querySelectorAll('a[href]')) {
      if (h.contains(a) || a.contains(h)) continue;
      if (norm(a.textContent).length < SINGLE_TEASER_TITLE_MIN) continue;
      if (a.querySelector('p')) continue;
      let u;
      try { u = new URL(a.getAttribute('href'), location.href); } catch (_) { continue; }
      if (isSamePageUrl(u, { sameOriginOnly: true })) continue;
      return true;
    }
    return false;
  }
  function widenToSingleTeaserCard(h, lastSafe, articleEl) {
    let cur = lastSafe || h;
    let widened = null;
    for (let hop = 0; hop < 6; hop++) {
      const pp = cur.parentElement;
      if (!pp || pp === articleEl || !articleEl.contains(pp) || pp.contains(articleEl)) break;
      if (isInPreserved(pp) || hasArticleTitleAnchor(pp, h)) break;
      if (!isSingleTeaserCard(pp, h)) break;
      widened = pp;
      cur = pp;
    }
    return widened || lastSafe;
  }
  function widenCommentSectionTarget(h, target, articleEl) {
    const articleLen = norm(articleEl.textContent || '').length || 1;
    let cur = target;
    for (let hop = 0; hop < 4; hop++) {
      const pp = cur.parentElement;
      if (!pp || pp === articleEl || !articleEl.contains(pp) || pp.contains(articleEl)) break;
      if (isInPreserved(pp) || hasArticleTitleAnchor(pp, h)) break;
      if (norm(pp.textContent || '').length > articleLen * 0.5) break;
      if (!firstVisibleTextIsWithin(pp, h)) break;
      cur = pp;
    }
    return cur;
  }
  // v2.5.29：文件自己的「See also」參考清單不是推薦區（Jimmy 2026-11-19 裁定留著）。
  // MDN 文末「See also」、維基「See also」一節、Python 文件的 See also 提示框，原文頁
  // 都被雜訊標題字樣 `^see\s+also` 整塊清掉；翻譯後標題變成「參見」不再命中、清單
  // 留著——同一頁原文與翻譯後不一致（語料庫三頁全是這樣）。
  // 分辨「文件的參考清單」與「新聞站的推薦區」不看站名、不看連結文字，看三件事：
  //   1. 標題文字就是「See also」（「Related」「Further reading」「延伸閱讀」這些字樣
  //      不在此列，照舊清）
  //   2. 標題底下到下一個標題之前，只有純清單（ul / ol / dl）：沒有縮圖、日期、
  //      影片、卡片標題——推薦卡片的那些零件一樣都沒有；位置不在 aside / footer / nav
  //   3. 它是文件大綱的一節：同一層級的標題在文中另有至少兩個（h2–h6 才適用）；
  //      或清單是「帶說明的參考條目」（連結以外的說明文字佔一半以上——推薦清單
  //      只有標題連結）。非標題標籤（<p>See also</p>）只認後者，而且必須是所在
  //      區塊的第一個元素
  // 靜態 + 動態單一資料源（住在 resolveHeadingNoiseTarget 入口）。
  // v2.5.43：條件 1 拆成兩支（2026-11-23 未巡範圍審查：fa 維基翻譯後「延伸閱讀」書目、
  // chinatalk 翻譯後「若有興趣，可參考以下延伸閱讀：」、zh 維基「參見」「外部連結」）：
  //   - 帶說明的參考條目（連結以外的說明文字佔一半以上：書目、附註解的延伸閱讀）不看
  //     標題字樣——推薦清單只有標題連結，說明文字佔比是翻譯無關的結構訊號。非標題標籤
  //     除了「區塊第一個元素」之外，也認以冒號結尾的引導句（「…可參考以下延伸閱讀：」）
  //   - 只有連結的清單維持只認字樣：v2.5.29 的反例「Related articles＋純連結清單」與
  //     維基「參見」結構完全相同，分不開；字樣補上維基的同義節名（中文「參見」「另見」、
  //     「External links／外部連結」）
  const REFERENCE_SEE_ALSO_RE = /^(?:see\s+also|external\s+links|參見|参见|另見|另见|外部連結|外部链接)$/i;
  const REFERENCE_LIST_ICON_MAX = 50;
  function isReferenceSeeAlsoList(h, articleEl) {
    const isSem = /^H[2-6]$/.test(h.tagName);
    const own = isSem ? h.textContent
      : Array.from(h.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('');
    const seeAlso = REFERENCE_SEE_ALSO_RE.test(normHeading(own));
    const leadIn = !isSem && /[:：]$/.test(norm(h.textContent));
    const chrome = h.closest('aside, footer, nav');
    if (chrome && articleEl.contains(chrome) && chrome !== articleEl) return false;
    // 標題外殼：只包這個標題（外加編輯連結這類短尾巴）的那幾層
    let holder = h;
    const hLen = norm(h.textContent).length;
    while (holder.parentElement && holder.parentElement !== articleEl &&
           articleEl.contains(holder.parentElement) &&
           !holder.parentElement.querySelector('ul, ol, dl, p, table, figure, img, picture') &&
           norm(holder.parentElement.textContent).length - hLen <= 40) {
      holder = holder.parentElement;
    }
    if (!isSem && holder.previousElementSibling && !leadIn) return false;
    const blocks = [];
    for (let sib = holder.nextElementSibling; sib; sib = sib.nextElementSibling) {
      if (/^(?:STYLE|LINK|META|SCRIPT)$/.test(sib.tagName)) continue;
      if (/^H[1-6]$/.test(sib.tagName) || isSectionHeadingBlock(sib)) break;
      if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
      if (isContentlessShell(sib)) continue;
      blocks.push(sib);
    }
    if (!blocks.length) return false;
    let textLen = 0, linkLen = 0, links = 0;
    for (const b of blocks) {
      const lists = /^(?:UL|OL|DL)$/.test(b.tagName) ? [b]
        : Array.from(b.querySelectorAll('ul, ol, dl')).filter(l => !l.parentElement.closest('ul, ol, dl') || !b.contains(l.parentElement.closest('ul, ol, dl')));
      if (!lists.length) return false;
      if (b.querySelector('time, picture, video, iframe, h1, h2, h3, h4, h5, h6')) return false;
      for (const img of b.querySelectorAll('img')) {
        const w = parseInt(img.getAttribute('width') || '', 10);
        if (!(w > 0 && w <= REFERENCE_LIST_ICON_MAX)) return false; // 縮圖＝卡片；小圖示（入口圖示）不算
      }
      const bLen = norm(b.textContent).length;
      let inLists = 0;
      for (const l of lists) inLists += norm(l.textContent).length;
      if (bLen - inLists > 20) return false; // 清單以外還有別的文字＝不是純清單
      textLen += bLen;
      for (const a of b.querySelectorAll('a')) { linkLen += norm(a.textContent).length; links++; }
    }
    if (!links || !textLen) return false;
    // v2.5.43：帶說明的清單裡，過半條目以「連到同站文章的連結」開頭＝站內文章推薦（標題
    // 連結＋一句摘要），不是參考清單（Jimmy 2026-11-01 裁定 stratechery 文末「Stratechery
    // Articles and Updates」是作者自我推廣、維持清掉；語料庫第一輪抓到它被這支放行）。
    // 書目以作者名開頭、書單連到站外書店，不命中。字樣本身就是 See also 的不套這條
    //（Python 文件的 See also 提示框：dt 是同站文件連結、dd 是說明）
    if (linkLen / textLen <= 0.5) return seeAlso || !isSameSiteTeaserList(blocks);
    if (!isSem || !seeAlso) return false;
    let peers = 0;
    for (const x of articleEl.querySelectorAll(h.tagName)) {
      if (x === h || x.closest('[data-jread-hidden="1"]') || !norm(x.textContent)) continue;
      if (++peers >= 2) return true;
    }
    return false;
  }
  // 條目第一段字落在連到同站文章的連結裡（「<a>文章標題</a> — 摘要」）的條目過半
  function isSameSiteTeaserList(blocks) {
    let items = 0, lead = 0;
    for (const b of blocks) {
      for (const li of b.querySelectorAll('li, dt')) {
        if (li.parentElement && li.parentElement.closest('li') && b.contains(li.parentElement.closest('li'))) continue;
        items++;
        const walker = li.ownerDocument.createTreeWalker(li, 4 /* SHOW_TEXT */);
        let n;
        while ((n = walker.nextNode()) && !norm(n.nodeValue)) { /* 跳過空白 */ }
        const a = n && n.parentElement && n.parentElement.closest('a[href]');
        if (a && li.contains(a) && isSameSiteArticleLink(a)) lead++;
      }
    }
    return items > 0 && lead * 2 > items;
  }
  // 整個區塊就是一節「See also」參考清單（標題＋清單，沒有別的內容）。側欄判定用：
  // 這種區塊短、幾乎全是連結，形狀與側欄的連結小工具相同（MDN 真站：標題規則放行後，
  // 條件 C 接手把整節藏掉；翻譯後譯文權重掉到門檻下才留著）
  function isReferenceSeeAlsoBlock(el, articleEl) {
    if (!el.querySelectorAll) return false;
    const hs = el.querySelectorAll('h2, h3, h4, h5, h6');
    if (hs.length !== 1) return false;
    const h = hs[0];
    if (!firstVisibleTextIsWithin(el, h)) return false;
    if (!isReferenceSeeAlsoList(h, articleEl)) return false;
    let inLists = 0;
    for (const l of el.querySelectorAll('ul, ol, dl')) {
      const outer = l.parentElement.closest('ul, ol, dl');
      if (outer && el.contains(outer)) continue;
      inLists += norm(l.textContent).length;
    }
    return norm(el.textContent).length - norm(h.textContent).length - inLists <= 40;
  }
  // 2026-11-20（LINE TODAY「網友貼文AI摘要」實證）：整張卡片包在一個連到同站別頁的
  // <a> 裡（點下去是貼文列表），卡片內四段摘要累計字數觸發「含主文」保護，雜訊標題
  // 只藏得掉標題列。主文段落不會整段住在一條連到別頁的連結裡：區塊內所有夠長的段落
  // （p / div 直屬文字，>= 20 字）都在這種連結裡 → 那些字是連結卡的內容，不是主文
  function proseAllInsideOtherPageLink(el) {
    let seen = 0;
    for (const para of el.querySelectorAll('p, div')) {
      const own = para.tagName === 'P' ? norm(para.textContent)
        : norm(Array.from(para.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(''));
      if (own.length < 20) continue;
      const a = para.closest('a[href]');
      if (!a || !el.contains(a) || !isSameSiteArticleLink(a)) return false;
      seen++;
    }
    return seen > 0;
  }

  // v2.5.43：參考清單一節在維基是「標題外殼」與「清單」兩個平行兄弟（zh 維基「參見」
  // 「外部連結」：div.mw-heading 後面直接跟 <ul>），側欄判定逐兄弟看，看到的是一份孤立的
  // 連結清單。清單前面（跳過樣式、空殼、已藏的）就是一個參考清單標題的話，它是那一節的本體
  function isReferenceListBody(el, articleEl) {
    if (!el || !el.tagName) return false;
    const isList = /^(?:UL|OL|DL)$/.test(el.tagName) ||
      (!!el.querySelector('ul, ol, dl') && !el.querySelector('h1, h2, h3, h4, h5, h6'));
    if (!isList) return false;
    let prev = el.previousElementSibling;
    while (prev && (/^(?:STYLE|LINK|META|SCRIPT)$/.test(prev.tagName) ||
           (prev.dataset && prev.dataset.jreadHidden === '1') || isContentlessShell(prev))) {
      prev = prev.previousElementSibling;
    }
    if (!prev || !isSectionHeadingBlock(prev)) return false;
    const h = /^H[2-6]$/.test(prev.tagName) ? prev : prev.querySelector('h2, h3, h4, h5, h6');
    return !!h && isReferenceSeeAlsoList(h, articleEl);
  }

  // v2.5.43：標題後面緊接著一段長內文＝文件大綱的一節，不是推薦區標題（2026-11-23 未巡
  // 範圍審查：engadget 翻譯後小標「更多偵測 AI 生成或修改內容的方法」命中「AI 生成」、
  // plos 原文「Discussion」命中留言區字樣，標題被藏、底下的段落留著，讀起來像上一節的
  // 延續）。推薦區 / 留言區標題後面接的是卡片、連結清單、留言者列，不是一段散文。
  // 條件全部要過：
  //   1. h2–h6（作者明示的大綱標題），不在 aside / footer / nav
  //   2. 標題後第一個有內容的兄弟（跳過樣式、空殼、錨點、已藏的）不是標題、不是清單，
  //      權重 >= 100、連結文字佔 <= 30%，裡面沒有 time / 表單 / 按鈕 / 連結包住的縮圖
  //      （留言與推薦卡的零件）
  //   3. 同級標題在文中另有 >= 2 個（大綱的一節；孤立的「Comments」標題不算）
  const OUTLINE_PROSE_MIN = 100;
  const OUTLINE_PROSE_LINK_SHARE = 0.3;
  function isOutlineSectionLeadingProse(h, articleEl) {
    if (!/^H[2-6]$/.test(h.tagName)) return false;
    const chrome = h.closest('aside, footer, nav');
    if (chrome && articleEl.contains(chrome) && chrome !== articleEl) return false;
    let holder = h;
    const hLen = norm(h.textContent).length;
    while (holder.parentElement && holder.parentElement !== articleEl &&
           articleEl.contains(holder.parentElement) &&
           !holder.parentElement.querySelector('ul, ol, dl, p, table, figure, img, picture') &&
           norm(holder.parentElement.textContent).length - hLen <= 40) {
      holder = holder.parentElement;
    }
    let next = holder.nextElementSibling;
    while (next && (/^(?:STYLE|LINK|META|SCRIPT)$/.test(next.tagName) ||
           (next.dataset && next.dataset.jreadHidden === '1') || isContentlessShell(next))) {
      next = next.nextElementSibling;
    }
    if (!next || /^(?:H[1-6]|UL|OL|DL|LI)$/.test(next.tagName) || isSectionHeadingBlock(next)) return false;
    if (next.querySelector('time, form, textarea, input, button, a img, a picture, a video')) return false;
    const text = norm(next.textContent);
    if (mainTextLen(text) < OUTLINE_PROSE_MIN) return false;
    let linkLen = 0;
    for (const a of next.querySelectorAll('a')) linkLen += norm(a.textContent).length;
    if (linkLen / (text.length || 1) > OUTLINE_PROSE_LINK_SHARE) return false;
    let peers = 0;
    for (const x of articleEl.querySelectorAll(h.tagName)) {
      if (x === h || x.closest('[data-jread-hidden="1"]') || !norm(x.textContent)) continue;
      if (++peers >= 2) return true;
    }
    return false;
  }

  function resolveHeadingNoiseTarget(h, articleEl, hidden) {
    if (isProseListLeadIn(h)) return false;
    if (isReferenceSeeAlsoList(h, articleEl)) return false;
    if (isOutlineSectionLeadingProse(h, articleEl)) return false;
    // v2.5.23：程式碼裡的字不是 section heading。語法上色把每個 token 包成 <span>，
    // 關鍵字 `new` / `more` / `related` 單獨一個 span 時命中雜訊標題字樣，walk-up 把
    // 整個程式碼區塊當成那個「標題」底下的區塊藏掉（vuejs.org 實證：`new Map()` 的
    // `<span>new</span>` 讓一整塊範例消失）。靜態 + 動態單一資料源（兩邊都走這個入口）
    if (h.closest && h.closest('pre, code')) return false;
    // v2.5.28：節首的交叉引用頂註不是雜訊標題（「See also: X」「參見：X」命中推薦區
    // 標題字樣，en 維基 9 個節首頂註連同後面的短段落被當成推薦區尾段藏掉）
    const xrefNote = h.closest && h.closest('[role="note"], ' + XREF_NOTE_PREFILTER_SEL);
    if (xrefNote && isSectionHeadCrossRefNote(xrefNote)) return false;
    let target = h.closest('section, aside');
    // tooWide 的主文保護對 link-feed 容器不適用（v0.8.54）：累計短 teaser
    // p / teaser title-anchor token 都是 feed 自己的內容，不是主文訊號
    const targetTooWide = target && target !== articleEl &&
      !target.contains(articleEl) && wrapperContainsArticleAnchor(target, h) &&
      !isLinkFeedContainer(target) && !isTeaserCardFeed(target, h) &&
      !proseAllInsideOtherPageLink(target);
    if (!target || target === articleEl || target.contains(articleEl) || targetTooWide) {
      // v2.5.32：walk-up 被單張推薦卡自己的摘要擋下時，往上收整張卡（見 widenToSingleTeaserCard）
      const lastSafeWrapper = widenToSingleTeaserCard(h, findSafeWrapperForHeading(h, articleEl,
        { peerBoundary: COMMENT_COUNT_LABEL_RE.test(foldZhVariants(norm(h.textContent || ''))) }), articleEl);
      if (!lastSafeWrapper) {
        return hideHeadingNoiseTail(h, articleEl, hidden);
      }
      target = lastSafeWrapper;
    }
    if (!target) return false;
    // v2.5.26：留言區標題往上多收幾層。一般 walk-up 遇到「含 >= 100 權重的段落」就停
    // （那是主文的訊號），但留言本身就是長文字：toss.tech 韓文原文頁一則 96 字的留言
    // （權重 192）讓 walk-up 停在只有標題列的那一層，兩則留言留在版面上；譯文剛好
    // 短於門檻才整塊清掉。留言區的結構訊號與長度無關：標題是這個外殼裡第一段看得到
    // 的文字（前面沒有內文）、外殼不含文章標題、文字量不到整篇的一半
    // v2.5.51：站方簡介框（「About this site」＋一段站方說明＋夥伴 logo）同理：說明段本身
    // 夠長（healthsystemtracker 英文 136 字）會讓 walk-up 停在只有標題列那一層，簡介段與
    // logo 留著；譯文權重低於門檻才整塊清（原文與翻譯後不一致）
    if (COMMENT_COUNT_LABEL_RE.test(foldZhVariants(norm(h.textContent || ''))) ||
        SITE_ABOUT_HEADING_RE.test(normHeading(h.textContent || ''))) {
      target = widenCommentSectionTarget(h, target, articleEl);
    }
    if (target === articleEl) return false;
    if (!articleEl.contains(target)) return false;
    if (target.contains(articleEl)) return false;
    if (target.dataset && target.dataset.jreadHidden === '1') return false;
    // v2.5.26：留言標籤除了是留言區標題，也是作者列裡的留言數 chip（theverge 文首
    // 「作者＋日期＋留言數」那一列的 chip 譯成「留言（全數更新）」：標題字樣補上全形
    // 括號與裸數字後，語料庫 theverge 翻譯後快照整列作者被當成留言區收掉）。要收的區塊若是
    // 作者列／標題 meta，只藏 chip 自己。作者列的判定除了 blockIsBylineOrTitleMeta，
    // 再加「區塊內有 <time> 或作者頁連結（不論是否已被藏）」——theverge 那一列的可見
    // 文字含作者浮動卡、超過 blockIsBylineOrTitleMeta 的 200 字上限，單靠它接不住
    // 位置限在第一段主文之前：文末推薦卡也是「作者＋日期＋留言數」的形狀（nautil.us
    // 文末那張卡原本就是靠留言標籤整張清掉的），不可被這道保護放行
    if (target !== h && !/^H[1-6]$/.test(h.tagName) &&
        COMMENT_COUNT_LABEL_RE.test(foldZhVariants(norm(h.textContent || ''))) &&
        !mainParagraphPrecedes(target, articleEl) &&
        (blockIsBylineOrTitleMeta(target) || !!target.querySelector('time') ||
         clusterContainsAuthorProfileLink(target, false))) {
      hide(h, hidden);
      return true;
    }
    hide(target, hidden);
    return true;
  }

  // walk-up 找不到安全容器時的尾段清除 + 最後防線（v0.7.31 cnyes / v0.8.11
  // roomie / v0.7.190 upmedia 累積修法）。tail-cleanup：heading 之前含主文長 p
  // （確認 h 在某內容區塊尾段、不是整塊 noise wrapper）→ hide heading + 之後
  // 連續 widget，遇到第一個含主文長段的 sibling 即停。tail 不適用時的最後
  // 防線：至少 hide heading 自己（不影響主文）。回傳是否有 hide。
  //
  // v0.8.133（The Verge 行內 Related widget 截斷正文修法）：舊版是 all-or-
  // nothing——「heading 之後 sibling 全為 widget → 藏到文末；否則只藏 heading」，
  // 且 after-check 只查 `next.querySelectorAll('p')`（後代 p）。The Verge 正文段落
  // 是 article 的「直接 <p> 子節點」，行內 Related 推薦 widget（無 class、3 連結
  // link feed）之後的真段落 querySelectorAll('p') 為空 → 被誤判成 widget →
  // allWidgetsAfter 維持 true → 從 Related 一路藏到文末、把後半正文整段截斷。
  // 改成逐 sibling 走、遇第一個含主文長段者即停：文末整段 widget（無後續主文）
  // 仍藏到底（與舊行為等價），行內 widget 則只藏到正文段前、保住後續主文。
  // 2026-11-15 review 批 4（A-06）：「推薦標題式 heading」——整個 heading 幾乎就是
  // 一條連到別頁的連結，而且後面沒有跟著它自己的內文。三個條件缺一不可：
  //   1. heading 文字 >= 80% 在 <a href> 內
  //   2. 連結指向別頁（同 origin＋同 pathname 的自錨點 `<h2><a href="#sec">` 是
  //      文件站的章節 permalink 慣例，不算）
  //   3. 下一個兄弟不存在、是另一個 heading，或它的非連結文字不到
  //      REC_HEADING_NEXT_PROSE_MAX 權重（另一則推薦標題、縮圖、日期行）。正文裡「整個章節標題連到深入文章」
  //      的寫法（theverge v0.8.99、產品盤點文）標題後面緊跟著說明段落，由這條擋下
  // 這條驗 heading 自身形狀＋緊鄰兄弟，不驗更後面的內容；帶摘要的推薦卡
  // （標題＋ 25 權重以上的摘要段）刻意不認——方向是少清。
  const REC_HEADING_LINK_SHARE = 0.8;
  const REC_HEADING_NEXT_PROSE_MAX = 25;
  function isLinkOnlyRecHeading(el) {
    if (!el || !/^H[1-6]$/.test(el.tagName)) return false;
    if (!norm(el.textContent).length) return false;
    if (headingOtherPageLinkShare(el, false) < REC_HEADING_LINK_SHARE) return false;
    const nx = el.nextElementSibling;
    if (!nx || /^H[1-6]$/.test(nx.tagName)) return true; // 緊接另一個 heading＝沒有自己的內文
    let nonLink = norm(nx.textContent);
    for (const a of nx.querySelectorAll('a')) nonLink = nonLink.replace(norm(a.textContent), '');
    return NS.cjkWeightedLen(nonLink) < REC_HEADING_NEXT_PROSE_MAX;
  }

  // 2026-11-20：重複的推薦卡清單（vocus 文末「你可能也想看」實證）。區塊裡有一層容器，
  // 底下 >= TEASER_LIST_MIN 個子元素全都是「推薦卡」形狀，而且這些卡片佔了區塊大部分文字：
  //   - 卡片含連到同站別頁的連結（文章標題）
  //   - 卡片含縮圖（img / picture）或 <time>——推薦卡的固定配件；正文段落不會每段都帶
  //   - 卡片文字不超過 TEASER_CARD_MAX_TEXT、至多一段長文字（摘要）
  // 只在「已命中雜訊 heading 的尾段清除」裡當停手條件的例外用，不單獨決定要不要藏
  const TEASER_LIST_MIN = 3;
  const TEASER_LIST_EXTRA_MAX = 20;
  function isTeaserCardShape(card) {
    const t = norm(card.textContent);
    if (!t || t.length > TEASER_CARD_MAX_TEXT) return false;
    if (!card.querySelector('img, picture, time')) return false;
    let link = false;
    for (const a of card.querySelectorAll('a[href]')) { if (isSameSiteArticleLink(a)) { link = true; break; } }
    if (!link) return false;
    let longs = 0;
    for (const el of card.querySelectorAll('p, div, span')) {
      const direct = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('');
      // A-05 raw：否決方向（多一段長字就不算卡片）。用 CJK 權重時中文推薦卡的標題
      // （40–60 字）也會被算成長字，卡片一律落選
      if (rawTextLen(norm(direct)) >= 100 && ++longs > 1) return false;
    }
    return true;
  }
  function isRepeatedTeaserCardList(el) {
    if (!el || !el.querySelectorAll) return false;
    const total = norm(el.textContent).length;
    if (!total) return false;
    const pool = [el].concat(Array.from(el.querySelectorAll('div, ul, ol, section')));
    for (const c of pool) {
      const kids = Array.from(c.children).filter(k => norm(k.textContent));
      if (kids.length < TEASER_LIST_MIN) continue;
      // 卡片以外只容許短的附屬項（清單尾端「看全部」這類連結）
      let cards = 0;
      let ok = true;
      for (const k of kids) {
        if (isTeaserCardShape(k)) cards++;
        else if (norm(k.textContent).length > TEASER_LIST_EXTRA_MAX) { ok = false; break; }
      }
      if (!ok || cards < TEASER_LIST_MIN) continue;
      const covered = kids.reduce((n, k) => n + norm(k.textContent).length, 0);
      if (covered >= total * 0.8) return true;
    }
    return false;
  }

  function hideHeadingNoiseTail(h, articleEl, hidden) {
    // v1.7.39：sibling 主文判定升級——自身是長 <p>（The Verge 直接子段落，
    // v0.8.133）、自身是 direct text 長 <div>（div 段落站：upmedia / cn.nytimes /
    // archive 改寫頁型，v0.7.190 同款訊號）、或內含長段（hasLongMainParagraph
    // 已含 p + div direct text 雙軌）。舊版只認 <p> 是 v0.8.133 修法的殘留盲點：
    // div 段落站的 noise heading 為 articleEl 直接子時（tailApplies 直接成立、
    // 不經 before-check），heading 之後所有 div 段落被當 widget 一路藏到文末
    //（真 Chromium probe 實證後半篇整段消失）。before-check 與 after-check 共用
    // 同一判定，保持對稱。
    //
    // 2026-10-07 review 批 7（清單外觀察，CJK 家族）：100 是按拉丁字元校準的
    // raw 門檻，中文段落 50–99 字（資訊量等同 100–200 拉丁字元、中文新聞段落
    // 的常見長度）一律不算主文——文中「延伸閱讀」heading 之後若全是這種長度
    // 的段落，after-check 停不下來、後半篇被一路藏到文末（合成頁真 Chromium
    // 實證：5 段 50 字中文段落全 hidden）。**只有 after-check（停手條件＝守
    // 「別誤清內容」）改 CJK 權重**；before-check（決定 tail 清除要不要啟動＝
    // 放寬會多清）刻意維持 raw，兩邊量法不同是方向不同、不是 drift。
    const siblingHasMainContent = (el, lenOf) => {
      const len = lenOf || rawTextLen; // A-05 raw：before-check（否決方向，見上方註解）
      if (el.tagName === 'P' && len(norm(el.textContent)) >= 100) return true;
      if (el.tagName === 'DIV') {
        const direct = Array.from(el.childNodes)
          .filter(n => n.nodeType === 3).map(n => n.textContent).join('');
        if (len(norm(direct)) >= 100) return true;
      }
      return hasLongMainParagraph(el, len);
    };
    const tailParent = h.parentElement;
    let tailApplies = tailParent === articleEl;
    if (!tailApplies && tailParent && articleEl.contains(tailParent)) {
      for (let pv = h.previousElementSibling; pv; pv = pv.previousElementSibling) {
        if (siblingHasMainContent(pv)) { tailApplies = true; break; }
      }
    }
    // 2026-11-20（vocus 文末「你可能也想看」實證）：heading 是外殼的第一段字（前面沒有
    // 任何看得到文字的兄弟），而這個外殼排在主文之後（外殼往上到 articleEl 子層之間，
    // 任一層的前面兄弟含主文長段）＝外殼本身就是 heading 領頭的文末區塊。上面兩條只看
    // heading 自己的兄弟，heading 領頭時前面沒有兄弟、尾段清除不啟動，只藏得掉 heading
    // （推薦卡與「追蹤感興趣的內容」整塊留著）。before-check 同樣用 raw 量法
    if (!tailApplies && tailParent && tailParent !== articleEl && articleEl.contains(tailParent)) {
      let leads = true;
      for (let pv = h.previousElementSibling; pv; pv = pv.previousElementSibling) {
        if (norm(pv.textContent)) { leads = false; break; }
      }
      if (leads) {
        outer: for (let cur = tailParent; cur && cur !== articleEl; cur = cur.parentElement) {
          for (let pv = cur.previousElementSibling; pv; pv = pv.previousElementSibling) {
            if (siblingHasMainContent(pv)) { tailApplies = true; break outer; }
          }
        }
      }
    }
    if (tailApplies) {
      const hasMainContent = (el) => siblingHasMainContent(el, mainTextLen);
      // v2.2.17：尾段清除不跨越正文的 section heading（dev.to 實證：<p> 雜訊
      // 標籤之後的段落都短於 100 字，after-check 停不下來，一路藏過第 5–9 節
      // 的 h2 到文末）。雜訊區塊的範圍止於下一個「位階不低於它」的 heading：
      // 非 semantic 候選（p/div/span）位階低於任何 h1–h6 → 遇任一 heading 即停；
      // semantic heading 遇更高位階（數字更小）即停。同位階不停——推薦區常以
      // 同級 heading 分組（文末多組同級推薦 heading 照舊一路藏）。
      const hRank = /^H[1-6]$/.test(h.tagName) ? +h.tagName[1] : 7;
      // 2026-11-15 review 批 4（A-06）：位階只看 tag 會讓「非 heading 標籤＋一串
      // heading 連結」的推薦區只藏到標籤（第一個 <h3><a>推薦標題</a></h3> 就停，
      // 合成頁真 Chromium 實證：標籤藏掉、三則推薦標題全數殘留）。推薦標題式
      // heading（見 isLinkOnlyRecHeading）不算正文 section heading、不擋尾段清除。
      const outranks = (el) => /^H[1-6]$/.test(el.tagName) && +el.tagName[1] < hRank &&
        !isLinkOnlyRecHeading(el);
      hide(h, hidden);
      let s = h.nextElementSibling;
      // 2026-11-20：雜訊 heading 之後的連結 feed／推薦卡牆照藏——卡片摘要常超過主文
      // 段落門檻，after-check 在第一張卡就停手、只藏得掉 heading（vocus 實證：14 張卡
      // 摘要 63–147 字）。卡牆的判定見 isRepeatedTeaserCardList
      while (s && (!hasMainContent(s) || isLinkFeedContainer(s) || isRepeatedTeaserCardList(s)) && !outranks(s)) {
        const nx = s.nextElementSibling;
        if (!isInPreserved(s) && !(s.dataset && s.dataset.jreadHidden === '1')) {
          hide(s, hidden);
        }
        s = nx;
      }
      return true;
    }
    // 最後防線：tail-cleanup 不適用（heading 不是內容區塊尾段）→ 至少 hide
    // heading 自己（upmedia.mg H3「延伸閱讀」在主文孫層、tail 條件不滿足，
    // 但 heading 本身仍是雜訊）。
    if (!(h.dataset && h.dataset.jreadHidden === '1')) {
      hide(h, hidden);
      return true;
    }
    return false;
  }

  function isInPreserved(el) {
    return !!(el.closest && el.closest(PRESERVE_SEL));
  }

  // v2.5.26：figure 內獨占一列的工具連結（判定見 hideInsideArticleByLinkText 的呼叫點）
  function isFigureToolRowLink(a, text) {
    const pres = a.closest && a.closest(PRESERVE_SEL);
    if (!pres || pres.tagName !== 'FIGURE') return false;
    if (a.querySelector && a.querySelector('img, picture, video, svg')) return false;
    const parent = a.parentElement;
    if (!parent || parent === pres) return false;
    return norm(parent.textContent) === norm(a.textContent);
  }

  function isRelated(articleEl, el) {
    // el 在主文內 / 是主文 / 是主文祖先 → 不能動
    return el === articleEl || articleEl.contains(el) || el.contains(articleEl);
  }

  // ---- style snapshot / restore helper ----------------------------------
  // cleaner 內多條 rule 需要改 inline style 後 restore（collapse grid/flex /
  // innerGridFlex / media placeholder）。每個 prop 都要記 value + priority 才能
  // round-trip 還原原站的 `!important` 寫法——若原站 inline 有 `!important`、
  // 我們 remove 後忘了加回 priority，reader mode 退出後等於移除了站點自己的
  // priority 宣告。把 snapshot / apply / restore 的三步驟抽成共用 helper，避免
  // 每個規則重複寫 `prevXxx` + `prevXxxPriority` boilerplate。
  function snapshotStyles(el, propNames) {
    const prev = {};
    if (!el || !el.style) return prev;
    for (const name of propNames) {
      const value = el.style.getPropertyValue ? el.style.getPropertyValue(name) : '';
      const priority = (el.style.getPropertyPriority && el.style.getPropertyPriority(name)) || '';
      prev[name] = { value, priority };
    }
    return prev;
  }

  // apply: 對一批 prop 以 !important 寫 inline style。declarations 為 {name: value}
  // 格式；priority 固定 'important'（cleaner 的 layout 類 rule 都需贏過原站
  // stylesheet `!important`——見硬教訓十）。
  function applyImportant(el, declarations) {
    if (!el || !el.style) return;
    for (const [name, value] of Object.entries(declarations)) {
      el.style.setProperty(name, value, 'important');
    }
  }

  function restoreStyles(el, prev) {
    if (!el || !el.style || !prev) return;
    for (const [name, entry] of Object.entries(prev)) {
      el.style.removeProperty(name);
      if (entry && entry.value) {
        el.style.setProperty(name, entry.value, entry.priority || '');
      }
    }
  }

  // v0.8.18 C3：所有「快照 inline style → 套 !important override」的 reset 統一
  // 收進單一 hidden.__styleResets，restore() 一個 loop 還原。原本是 10 個各自
  // 的 sidecar（__negativeZIndexResets / __collapsed / __innerGridFlex(+Desc) /
  // __innerFlexWrap / __cappedWrapperSpacing / __mediaContainerBlock /
  // __descendantBoxShadow / __mediaResets / __absoluteOverlayParentHeight）配
  // 10 個 restoreXxx——新增一條 reset 規則要對稱維護「producer 存 sidecar +
  // 寫 restoreXxx + restore() 呼叫」三處，漏一處就退出 reader mode 殘留 inline
  // 樣式（對稱性漏接風險）。統一後新增規則只要在 producer 結尾呼叫
  // addStyleResets(hidden, items) 一處。
  // item 形狀沿用各 producer：{el, prev}（多數）/ {el, kind, prev}（collapse /
  // innerFlexWrap，kind='container' 者 restore 時要刪 jreadCollapsed 標記）。
  function addStyleResets(hidden, items) {
    if (!hidden || !Array.isArray(items) || items.length === 0) return;
    if (!hidden.__styleResets) hidden.__styleResets = [];
    for (const it of items) {
      if (it && it.el) hidden.__styleResets.push(it);
    }
  }

  // 統一 restore loop：反向迭代（後跑的 producer 先還原），確保同一 el+prop 若
  // 被兩條 reset 規則先後覆寫時，最早的 producer 快照（= 真正原始 inline 值）
  // 最後寫入勝出。非重疊情形（絕大多數）順序無影響。
  function restoreAllStyleResets(hidden) {
    const arr = hidden && hidden.__styleResets;
    if (!Array.isArray(arr)) return;
    for (let i = arr.length - 1; i >= 0; i--) {
      const item = arr[i];
      if (!item || !item.el) continue;
      restoreStyles(item.el, item.prev);
      if (item.kind === 'container' && item.el.dataset) {
        delete item.el.dataset.jreadCollapsed;
      }
      // v1.7.63：攤開收合內容的標記（樣式本身已由上面 restoreStyles 還原）
      if (item.__expandedAttr && item.el.removeAttribute) {
        item.el.removeAttribute(EXPANDED_ATTR);
      }
      // v2.2.17：reset 附帶的標記 attr（如 OVERLAY_PSEUDO_SHADOW_ATTR）
      if (item.__removeAttr && item.el.removeAttribute) {
        item.el.removeAttribute(item.__removeAttr);
      }
      // v3.29.3：第二個要拿掉的 attr（補上去的原生 controls）
      if (item.__removeAttr2 && item.el.removeAttribute) {
        item.el.removeAttribute(item.__removeAttr2);
      }
    }
  }

  // v2.2.17：被拉回 flow 的標題覆蓋層內，::before / ::after 帶 box-shadow 的元素
  // 標記（styler 寫 `[attr]::before,[attr]::after { box-shadow:none }`；pseudo 無法
  // inline 覆寫）。attr 字串兩檔一致，forcing 見 title-overlay-carrier.spec.js。
  const OVERLAY_PSEUDO_SHADOW_ATTR = 'data-jread-overlay-pseudo-shadow';

  // v1.6.30（#13 insertion invalidation）：隱藏媒體的 parent 容器標記。styler
  // 的 v0.8.59 min-height 解除規則原用 `*:has(> img[data-jread-hidden="1"]) *`
  // ——「:has 錨點 + 萬用後代尾巴」是 Chromium 整頁 recalc 放大器（見 styler.js
  // 檔頭 v1.6.30 不變式註解），改為 hide() 在隱藏 img / picture 的當下對
  // parentElement 標此 attr（同刻生效、無 timing 縫隙；動態階段 hide 也走同一
  // 條 path）。CSS 端住 styler buildCss（attr 字串兩檔一致，forcing 見
  // insertion-invalidation.spec.js）；restore() 統一移除。
  const HIDDENMEDIA_WRAP_ATTR = 'data-jread-hiddenmedia-wrap';

  // v1.7.63：被 expandCollapsedSections 攤開的「站方折起來的收合內容」標記。
  // 用途有二：(1) hideExpanderDecorativeLabel 靠它認出哪一支是剛攤開的內容、
  // 不要把內容自己當裝飾標籤清掉；(2) restore() 統一移除。
  const EXPANDED_ATTR = 'data-jread-expanded';

  // 2026-10-07 review A-07：空殼類規則 hide 的元素另標「為什麼被藏」。空殼的定義是
  // 「沒有內容」，內容之後出現（JS 把圖表 / 地圖畫進 IntersectionObserver 延遲初始化
  // 的空 div）就該撤銷——動態 observer 用此標記認出可撤銷的殼（reviveEmptyShellFor），
  // 其他規則（關鍵字 / 按鈕 / 廣告）hide 的元素不帶此標記、永遠不撤。restore() 統一移除。
  const HIDDEN_WHY_ATTR = 'data-jread-hidden-why';
  function markHiddenWhy(el, why) {
    if (el && el.dataset && el.dataset.jreadHidden === '1' && el.setAttribute) {
      el.setAttribute(HIDDEN_WHY_ATTR, why);
    }
  }

  // 2026-10-07 review A-09：靜態規則接受 scope 參數——動態 observer 以 addedNode 為
  // scope 重跑**同一個函式、同一組 guard**（DYNAMIC_SCOPED_RULES），不再在
  // checkDynamicNoise 手抄第二份。靜態側不傳 scope（= articleEl）、行為逐字不變。
  // scope 自身也要算進候選（querySelectorAll 不含根；晚注入的節點常本身就是
  // <iframe> / <a> / <form> / <p>）；scope 為 articleEl 時不算自己——與原本
  // `articleEl.querySelectorAll(sel)` 等價。
  function scopedQueryAll(scope, articleEl, sel) {
    const root = scope || articleEl;
    const list = Array.from(root.querySelectorAll(sel));
    if (root !== articleEl && root.matches && root.matches(sel)) list.unshift(root);
    return list;
  }

  // hide() 對 IMG / PICTURE 的副作用：parent 標 HIDDENMEDIA_WRAP_ATTR（styler 的
  // min-height:0 解除訊號）。抽成函式讓「部分解除 / 重新 hide」的 path（選取工具列
  // 放行，review A-27）能對稱地撤 / 補標記，而不是只有 restore() 撤得掉。
  function markHiddenMediaWrap(el, hidden) {
    if ((el.tagName === 'IMG' || el.tagName === 'PICTURE') && el.parentElement &&
        el.parentElement.getAttribute(HIDDENMEDIA_WRAP_ATTR) !== '1') {
      el.parentElement.setAttribute(HIDDENMEDIA_WRAP_ATTR, '1');
      if (hidden) {
        if (!hidden.__hiddenMediaWrapEls) hidden.__hiddenMediaWrapEls = [];
        hidden.__hiddenMediaWrapEls.push(el.parentElement);
      }
    }
  }
  // 逆操作：parent 底下已沒有其他仍被 hide 的 img / picture 才撤標記（同 parent 多張
  // 隱藏媒體只標一次，撤也只能在最後一張解除時撤）。restore() 走 __hiddenMediaWrapEls
  // 清單統一移除，不依賴這裡。
  function unmarkHiddenMediaWrapIfClear(el) {
    if (!(el.tagName === 'IMG' || el.tagName === 'PICTURE')) return;
    const p = el.parentElement;
    if (!p || p.getAttribute(HIDDENMEDIA_WRAP_ATTR) !== '1') return;
    for (const c of p.children) {
      if (c !== el && (c.tagName === 'IMG' || c.tagName === 'PICTURE') &&
          c.dataset && c.dataset.jreadHidden === '1') return;
    }
    p.removeAttribute(HIDDENMEDIA_WRAP_ATTR);
  }

  function hide(el, hidden, byUser) {
    if (!el || el.nodeType !== 1) return;
    if (el.dataset && el.dataset.jreadHidden === '1') return; // 已處理過
    // v2.5.23：公式渲染單元（KaTeX / MathJax / MathML）與它的內部節點，任何清除規則
    // 都不藏。公式的 DOM 長得像覆蓋層、裁切框、空殼（見 NS.MATH_RENDER_SEL 註解），
    // 被藏的是連鎖反應：先是「絕對定位覆蓋層」規則藏掉無障礙用的 MathML 副本，外殼
    // 因此多了一支「被我們清空的分支」，再被孤兒殼 / 空殼規則整個收掉（distill 行內
    // 公式、qiita 全部公式，真站實測）。守在 hide() 這個唯一入口，現有與之後新增的
    // 規則（含動態 observer）一次擋住；整塊容器（留言區、推薦卡）連同裡面的公式一起
    // 清不受影響——那時被藏的是外層容器，不是公式單元本身。
    // 編輯模式是使用者親手點的（byUser），不擋
    if (!byUser && NS.isInMathRender && NS.isInMathRender(el)) return;
    // v2.5.23：程式碼區塊裡帶字的行 / token 不藏（判定與實例見 NS.isCodeText）
    if (!byUser && NS.isCodeText && NS.isCodeText(el)) return;
    // v2.5.28：已去殼的內文按鈕不藏（標記由 keepButtonAsText 寫，見 isContentTextButton）
    if (!byUser && el.hasAttribute && el.hasAttribute(BTN_TEXT_ATTR)) return;
    const prevDisplay = el.style.display;
    const prevDisplayPriority = (el.style.getPropertyPriority &&
      el.style.getPropertyPriority('display')) || '';
    hidden.push({ el, prevDisplay, prevDisplayPriority });
    if (el.dataset) el.dataset.jreadHidden = '1';
    // 2026-10-07 review B-07 / A-30：display 寫入同時登記進 NS 分層登記簿（owner
    // 'cleaner-hide'）——styler 已對同一元素寫過 display（byline flex / 表格 block）
    // 時，雙方各自「快照 → 寫回」會互踩：退出時 styler 先還成站方值、本模組再把
    // styler 的值當「站方原值」寫回（編輯模式點掉 byline → 退出後 flex !important
    // 殘留，Chromium probe 實證）。restore() 以 inlineRelease 還原，任何順序都回
    // 到真正原值。prevDisplay 快照續留：登記簿缺席（最小 NS 的 jsdom 環境）時的
    // fallback，與編輯模式 undo 的舊路徑。
    // v1.6.30：被隱藏的是 img / picture → parent 標 HIDDENMEDIA_WRAP_ATTR
    // （v0.8.59 min-height 解除的 JS 端訊號）。同 parent 多張隱藏媒體只標一次；
    // 編輯模式 undo 單張還原後標記留存＝該容器維持 min-height:0——與媒體容器
    // 本就吃 :has(>img) height reset 的效果同向，無視覺差。
    markHiddenMediaWrap(el, hidden);
    // inline `!important` —— 勝過任何 stylesheet rule（包括原站自己的
    // `display: flex !important`）。原本 `el.style.display = 'none'`（inline
    // 無 priority）在 stylesheet !important 戰中會輸 — udn LINE 分享按鈕
    // 的 `aside.article-content__social` 原站規則 specificity 高於 jread
    // 的 `[data-jread-hidden="1"] { display: none !important }`，戰勝後
    // 按鈕重新顯示。改用 inline !important 後就完全贏過任何 stylesheet。
    if (NS.inlineSet) NS.inlineSet(el, 'display', 'none', 'important', 'cleaner-hide');
    else el.style.setProperty('display', 'none', 'important');
    // v0.8.20 C9：動態階段 hide 的雜訊即時補掛 inline-restyle observer。初始
    // clean() 階段 styleRestoreObserver 尚 null（watchHiddenInlineRestyle 在
    // clean 末段才建立），此呼叫 early-return、由末段 batch 一次掛；動態階段
    // （checkDynamicNoise / dynamic-append，皆在 clean 之後的 MutationObserver
    // callback）observer 已 active → 即時補掛，否則原站 JS 之後重設其 style 清
    // 掉 !important priority 時無人補回（硬教訓十保護對 SPA 動態雜訊失效）。
    registerHiddenForRestyle(el);
  }

  // ---- 任何位置：ARIA UI-chrome roles ------------------------------------
  // 結構性通則：W3C ARIA 定義的 UI chrome 語意標記，依規範**絕不會**出現在
  // 正文流程裡——凡帶此語意都是對話框/彈窗/懸停提示等 UI chrome 雜訊。
  //   - role="dialog" / "alertdialog" / aria-modal="true"：訂閱彈窗、登入
  //     提示、cookie 同意、付費牆 overlay。Substack 的 .subscribeDialog 就是
  //     嵌在 <article> 內部的 role="dialog"，傳統 fixed/ancestor-sibling 漏掉。
  //   - role="tooltip"：ARIA 規範語意為「懸停/聚焦時顯示的輔助說明」，純
  //     UI chrome、非正文。Medium 的「Member-only story」付費徽章就包在
  //     `<div role="tooltip">` 裡，外觀是 inline-flex 雙 border 徽章——
  //     在 reader mode 下屬於不提供閱讀價值的訂閱提示，hide 之。若有站點
  //     把正文縮寫/術語說明包在 role=tooltip（ARIA 允許但少見），閱讀模式
  //     下損失僅輔助說明、主文仍完整，可接受。
  const DIALOG_SEL =
    '[role="dialog"], [role="alertdialog"], [role="tooltip"], [aria-modal="true"]';

  function hideDialogs(articleEl, hidden) {
    const dialogs = document.querySelectorAll(DIALOG_SEL);
    for (const el of dialogs) {
      if (el === articleEl) continue;
      if (el.contains(articleEl)) continue; // 不砍到主文祖先
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：<hr> 分隔線 ------------------------------------------------
  // 結構特徵（非站點特判）：HTML5 `<hr>` 是「thematic break」——站點常用於
  // post-header 與內文之間的分隔線、或正文節段分隔。reader mode 卡片式
  // 排版下段落 margin 已提供足夠分節視覺，殘留 hr 通常造成多餘橫線
  // （Medium 類實測：post-meta（作者/日期）下方接 1-2 條 hr 再接首圖，
  // 在 reader mode 版面看起來就是「照片上方多出橫線」artifact）。
  //
  // 通則：hide 主文內的所有 `<hr>`。正文作者刻意插入的節段分隔也一併清
  // ——reader mode 本就重排版面、卡片 margin 取代分隔線的視覺功能，
  // 損失極小。已驗證 baseline fixture（businessweekly / stratechery /
  // chinatalk / anthropic / ltn / engadget / dwarkesh / bbc 等）無一含 hr，
  // 零 regression 風險。
  function hideInsideArticleHorizontalRules(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('hr')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：純 <line> 裝飾分隔 svg（v1.8.1 Guardian 修法）-------------
  // 結構特徵（非站點特判）：整個 `<svg>` 的子節點**全是 `<line>`**、不含任何
  // 文字，且量到「很寬又極矮」（寬 >= 200px、高 <= 24px）——這是 `<hr>` 的
  // svg 實作版：站方要畫「多條平行細線」這種 hr 畫不出的分隔樣式時就改用
  // inline svg。Guardian 文章 meta 區實測：
  //   <svg width="100%" height="13" stroke="var(--article-border)" aria-hidden>
  //     <line y1="0.5" y2="0.5"/> ×4   ← 視覺上就是四條橫紋
  // reader mode 卡片排版下它跟 hr 一樣是多餘 artifact（Jimmy 2026-08-24 回報
  // 「奇怪的條紋」）。既有 hideInsideArticleHorizontalRules 只認 `<hr>` tag。
  //
  // 為何這組條件安全（避免誤殺主文 svg 圖表 / icon）：
  //   - icon（logo / 箭頭 / 播放鍵）用 `<path>` 畫，不會是純 `<line>`；
  //     即使有純 line 的十字/加號 icon，寬 >= 200px 也擋掉
  //   - 圖表（折線圖 / 座標軸）必含 `<text>` 座標標籤或 path 資料線，且高度
  //     遠大於 24px——兩條都不通過
  //   - 按鈕 / 連結內的 svg 直接跳過（icon 語意，另有規則管）
  const DECORATIVE_LINE_SVG_MAX_HEIGHT = 24;
  const DECORATIVE_LINE_SVG_MIN_WIDTH = 200;

  // v2.5.40：動作圖示（小 svg，無障礙名稱本身就是 CTA 字樣）。Trigger：theverge 作者列
  // 每個作者名前面一個紫色「+」（語料庫 KNOWN-ISSUES，原文與翻譯後都有）——那是
  // `<svg aria-label="Follow">`，包在作者名 chip（role=button，點開作者卡）裡；chip 因為
  // 承載作者名被 isBylineNameChip 豁免，裡面的追蹤圖示跟著留下。翻譯後 Shinkansen 把
  // chip 攤平、role=button 消失，圖示照樣在，所以不能掛在按鈕豁免那條路上。
  // 判準（與站點、class 無關）：svg 自身沒有可見文字、畫面尺寸兩邊都 <= 24px（圖示級），
  // 且無障礙名稱（aria-label 或 <title>）整串命中 NOISE_LINK_TEXT_RE（Follow / Share /
  // 訂閱 / 追蹤……）→ 只藏這顆 svg。名稱是內容描述（「Chart」「Map」）或沒有名稱的圖示不動。
  // 不怕翻譯：aria-label 與 svg <title> 不是畫面文字，翻譯擴充不改
  // v2.5.40：資訊框表頭重複標題。Trigger：he / ar / th 維基標題下方又出現一到兩行標題
  //（語料庫 KNOWN-ISSUES）。那是資訊框的表頭——he 是 `<caption>名字<br>原文名</caption>`、
  // ar 是 `div.entete`、th 是 `th.infobox-above`。原站有底色條，看得出是資訊框的抬頭；
  // 閱讀模式拿掉底色後就是標題底下一行跟標題一字不差的字。
  // 判準（與站點、class 無關）：主文第一段長內文之前、不含媒體 / 標題 / 表格 / 連結的
  // 短區塊，「第一行」（到第一個 <br> 或區塊子元素為止）與目前看得到的標題文字相同 →
  // 往上取文字量不超過「第一行 + TITLE_ECHO_MAX_EXTRA」的最外層，藏掉；落在只有它一格的
  // <tr> 裡就藏整列。第二行（he 的原文名）跟著藏：只是名字的另一種寫法，內文首句都有。
  // 標題必須是真的 heading / JRead 標題節點——只有 meta 標題、頁面沒有可見標題時不動
  //（那時這個區塊可能就是唯一的標題載體，detector 之後還要拿它補標題）
  const TITLE_ECHO_MAX_EXTRA = 40;
  const TITLE_ECHO_BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'TR', 'TD', 'TH', 'TABLE', 'TBODY', 'CAPTION', 'SECTION', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DL', 'DT', 'DD']);
  function titleEchoFirstLine(el) {
    let out = '';
    let done = false;
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (done) return;
        if (c.nodeType === 3) { out += c.nodeValue; continue; }
        if (c.nodeType !== 1) continue;
        if (c.tagName === 'BR') { if (norm(out)) { done = true; return; } continue; }
        if (TITLE_ECHO_BLOCK_TAGS.has(c.tagName) && norm(out)) { done = true; return; }
        walk(c);
        if (TITLE_ECHO_BLOCK_TAGS.has(c.tagName) && norm(out)) { done = true; return; }
      }
    };
    walk(el);
    return norm(out);
  }
  // 標題要「真的看得到」：不在 JRead 藏掉的子樹、祖先鏈沒有 display:none（roomie 的 sr-only
  // h1 放在 display:none 的行動版區塊，看得到的標題是疊圖層裡的 span——拿 sr-only h1 當標題
  // 會把真正的標題當重複藏掉）；有版面時再要求畫面尺寸 > 2px（clip 成 1px 的 sr-only）
  function titleEchoTitleVisible(el) {
    if (!isRenderedInChain(el, NS.SITE_HIDDEN_SIGNALS.HEADING)) return false;
    if (ctaIconHasLayout(el)) {
      const r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) return false;
    }
    return true;
  }
  function titleEchoTitleKeys(articleEl) {
    const keys = new Set();
    const add = (el) => {
      if (!el || !titleEchoTitleVisible(el)) return;
      const t = normTitle(el.textContent || '');
      // 門檻 4（不是 promote 用的 5）：這裡是整串相等比對、而且只看標題底下第一段內文之前，
      // 短標題誤中的面很小；ar 維基「قهوة」4 個字母，用 5 會整條不觸發
      if (t && titleTextWeight(t) >= 4) keys.add(NS.titleKey(t));
    };
    for (const h of articleEl.querySelectorAll('h1, [data-jread-title-clone="1"], [data-jread-injected-title="1"]')) add(h);
    const parent = articleEl.parentNode;
    if (parent && parent.children) {
      for (const el of parent.children) {
        if (el !== articleEl && el.getAttribute && el.getAttribute('data-jread-promoted-outside') === '1') {
          add(el.matches('h1, h2') ? el : el.querySelector('h1, h2'));
        }
      }
    }
    return keys;
  }
  function hideInsideArticleTitleEchoHeaders(articleEl, hidden) {
    if (!NS || typeof NS.titleKey !== 'function') return;
    const keys = titleEchoTitleKeys(articleEl);
    if (!keys.size) return;
    // 第一段長內文：之後的區塊不算「標題下方」
    // A1-03／A1-04：走單一入口（門檻 80 維持、量法改 CJK 權重——原本 raw 80，中文頁段落都在
    // 50–79 字時找不到）；沒有 <p> 的頁退到段落 div。兩種都找不到＝不知道「標題下方」到哪
    // 為止，整條不跑——原本退成整篇，內文裡等於標題的 <span>、<td>、小標 <div> 全被挖掉
    let firstBody = firstBodyParagraph(articleEl, { min: 80 });
    if (!firstBody) {
      for (const d of articleEl.querySelectorAll('div')) {
        if (isProseParagraphDiv(d, 80) && isRenderedInChain(d, NS.SITE_HIDDEN_SIGNALS.TEXT, articleEl, true)) { firstBody = d; break; }
      }
    }
    if (!firstBody) return;
    const before = (el) => !!(el.compareDocumentPosition(firstBody) & Node.DOCUMENT_POSITION_FOLLOWING);
    // A1-04：句子裡的行內元素不是表頭——父層扣掉它還有別的字就不算
    const inlineInSentence = (el) => {
      if (el.tagName !== 'SPAN') return false;
      const par = el.parentElement;
      return !!par && norm(par.textContent || '').length > norm(el.textContent || '').length;
    };
    const BAD_SEL = 'img, picture, video, iframe, svg, figure, table, h1, h2, h3, h4, h5, h6, a, [data-jread-title-clone], [data-jread-injected-title]';
    const done = new Set();
    for (const el of articleEl.querySelectorAll('caption, th, td, div, p, span')) {
      if (!before(el)) break;
      if (el.closest('[data-jread-hidden="1"], h1, h2, h3, h4, h5, h6, a, [data-jread-title-clone], [data-jread-injected-title], [data-jread-promoted-outside]')) continue;
      if (el.querySelector(BAD_SEL)) continue;
      if (inlineInSentence(el)) continue;
      const first = titleEchoFirstLine(el);
      if (!first || !keys.has(NS.titleKey(normTitle(first)))) continue;
      const cap = first.length + TITLE_ECHO_MAX_EXTRA;
      if (norm(el.textContent || '').length > cap) continue;
      let target = el;
      for (let up = el.parentElement; up && up !== articleEl; up = up.parentElement) {
        if (up.matches('table, tbody, thead')) break;
        if (up.querySelector(BAD_SEL)) break;
        if (norm(up.textContent || '').length > cap) break;
        target = up;
      }
      const tr = target.parentElement;
      if (target.matches('th, td') && tr && tr.tagName === 'TR' && tr.children.length === 1) target = tr;
      if (done.has(target)) continue;
      done.add(target);
      hide(target, hidden);
    }
  }

  // v2.5.40：瀏覽數（view count）。Trigger：天下雜誌 cw.com.tw 標題下與內文前各一個
  // 「瀏覽數：559」（語料庫 KNOWN-ISSUES，2026-11-20 cage 補驗看到；包在 <time> 裡，作者列
  // 偵測還把它當日期錨）。與閱讀時間同類：站方統計、不是文章內容。
  // 判準：整個元素的文字就是「瀏覽 / 閱讀 / 觀看 / 點閱（數 / 次數 / 人次）：數字」或
  // 「數字 次瀏覽 / views / reads」（全字串比對，句子裡提到瀏覽數不會中）；不在表格、清單、
  // 引言裡；元素裡沒有其他元素帶別的文字（只藏葉節點級的計數標籤）
  // v3.7.7：補英文「Viewed 84k times」（stackoverflow 標題下；翻譯後「瀏覽 84000 次」本來就中）
  const VIEW_COUNT_RE = /^(?:(?:瀏覽|閱讀|觀看|點閱|浏览|阅读|观看|点阅)(?:數|数|次數|次数|人次|量)?\s*[:：]?\s*[\d,.]+\s*(?:萬|万|k)?\s*(?:次|人)?|[\d,.]+\s*(?:萬|万|k)?\s*(?:次瀏覽|次觀看|次閱讀|次点阅|次浏览|次阅读|次观看|人次|人瀏覽|人閱讀|views?|reads?)|viewed\s*[\d,.]+\s*[km]?\s*times?)$/i;
  // v2.5.55：作者列裡沒有字樣的裸計數（womany 標題下「by suninpirer 2013/05/14 82.7k」，
  // 「瀏覽」是站方 ::before 畫的眼睛圖示）。字樣比對抓不到，改看位置：整個元素只有一個
  // 數字（可帶 k / m / 萬），而且同一層兄弟裡有 <time> 或作者頁連結＝作者列裡的統計數字
  //（瀏覽、留言、按讚）。不是 <time> 本身、不在連結 / 按鈕裡
  const BARE_COUNT_RE = /^\d[\d,]*(?:\.\d+)?\s*(?:[kKmM]|萬|万)?$/;
  const BARE_COUNT_ROW_MAX = 3;
  const BARE_COUNT_REPEAT_ROWS = 3;
  function isBareMetaRowCount(el, t) {
    if (!BARE_COUNT_RE.test(t) || el.tagName === 'TIME') return false;
    if (el.closest('a, button, time')) return false;
    const par = el.parentElement;
    if (!par) return false;
    // v3.17.4（review 2026-12-03 A1-02）：資料列不是作者列。div／flex 排的排行榜、積分表
    //（`<div class="row"><span>1</span><a href="/team/arsenal">Arsenal</a><span>38</span>
    // <span>26</span><span>84</span></div>`）每一格都是「裸數字＋兄弟是作者頁樣式的連結」。
    // 兩個結構訊號任一成立就不是作者列：
    //   - 同一列的裸數字超過 BARE_COUNT_ROW_MAX 個（作者列的統計數字是瀏覽、留言、按讚
    //     這兩三個；資料列每格都是數字）
    //   - 這一列是重複列之一：同層有 BARE_COUNT_REPEAT_ROWS 個以上同 tag 的兄弟列也各自
    //     帶裸數字（排行榜、年表每列同一個形狀；作者列只有一列）
    const bareKids = (row) => {
      let n = 0;
      for (const c of row.children) if (c.tagName !== 'TIME' && BARE_COUNT_RE.test(norm(c.textContent || ''))) n++;
      return n;
    };
    if (bareKids(par) > BARE_COUNT_ROW_MAX) return false;
    if (par.parentElement) {
      let rows = 0;
      for (const row of par.parentElement.children) {
        if (row.tagName === par.tagName && bareKids(row) > 0 && ++rows >= BARE_COUNT_REPEAT_ROWS) return false;
      }
    }
    for (const sib of par.children) {
      if (sib === el) continue;
      if (sib.tagName === 'TIME' || (sib.querySelector && sib.querySelector('time'))) return true;
      if (clusterContainsAuthorProfileLink(sib) || (sib.tagName === 'A' && isAuthorProfileAnchor(sib))) return true;
    }
    return false;
  }
  function hideInsideArticleViewCounts(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('time, span, div, p, small, li')) {
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.closest('[data-jread-hidden="1"], table, blockquote, figcaption')) continue;
      // 清單項本身可以是計數標籤（「<li>瀏覽 120</li>」），清單項裡的子元素交給清單項判
      if (el.tagName !== 'LI' && el.parentElement && el.parentElement.closest('li')) continue;
      const t = norm(el.textContent || '');
      if (!t || t.length > 30) continue;
      if (!VIEW_COUNT_RE.test(t) && !isBareMetaRowCount(el, t)) continue;
      // 子元素整串就是同一段計數（span 包數字）沒關係；有子元素自己也整串命中就交給它
      let childHit = false;
      for (const c of el.children) { if (VIEW_COUNT_RE.test(norm(c.textContent || ''))) { childHit = true; break; } }
      if (childHit) continue;
      hide(el, hidden);
    }
  }

  const CTA_ICON_MAX_SIZE = 24;
  function ctaIconHasLayout(articleEl) {
    const root = articleEl.ownerDocument && articleEl.ownerDocument.documentElement;
    return !!(root && root.getBoundingClientRect().height > 0);
  }
  function hideInsideArticleCtaIcons(articleEl, hidden) {
    for (const svg of articleEl.querySelectorAll('svg')) {
      if (svg.dataset && svg.dataset.jreadHidden === '1') continue;
      if (svg.closest && svg.closest('[data-jread-hidden="1"]')) continue;
      let label = svg.getAttribute('aria-label') || '';
      if (!label) {
        const t = Array.from(svg.children).find((c) => String(c.tagName).toLowerCase() === 'title');
        label = t ? (t.textContent || '') : '';
      }
      label = norm(label);
      if (!label || label.length > NOISE_LINK_TEXT_MAX_LEN) continue;
      if (!NOISE_LINK_TEXT_RE.test(foldZhVariants(label))) continue;
      // <title> 以外有文字＝圖表或文字圖，不是圖示
      let textLen = 0;
      for (const n of svg.querySelectorAll('text, tspan, foreignObject')) textLen += norm(n.textContent || '').length;
      if (textLen) continue;
      // 尺寸：有版面量畫面尺寸（0＝沒畫出來，不管）；沒有版面的環境（jsdom）讀 width / height 屬性
      let w, h;
      if (ctaIconHasLayout(articleEl)) {
        const r = svg.getBoundingClientRect();
        w = r.width; h = r.height;
      } else {
        w = parseFloat(svg.getAttribute('width')) || 0;
        h = parseFloat(svg.getAttribute('height')) || 0;
      }
      if (!w || !h) continue;
      if (w > CTA_ICON_MAX_SIZE || h > CTA_ICON_MAX_SIZE) continue;
      hide(svg, hidden);
    }
  }

  function hideInsideArticleDecorativeLineSvgs(articleEl, hidden) {
    for (const svg of articleEl.querySelectorAll('svg')) {
      if (isInPreserved(svg)) continue;
      if (svg.dataset && svg.dataset.jreadHidden === '1') continue;
      // 按鈕 / 連結內的 icon svg 不歸本規則（hideInsideArticleIconOnlyLinks
      // 等既有規則處理），避免把 CTA 內的裝飾線當分隔線單獨清掉留空殼
      if (svg.closest && svg.closest('a, button, [role="button"]')) continue;
      const kids = svg.children || [];
      if (!kids.length) continue;
      let allLines = true;
      for (const k of kids) {
        if (String(k.tagName || '').toLowerCase() !== 'line') { allLines = false; break; }
      }
      if (!allLines) continue;
      if (norm(svg.textContent || '').length) continue; // 含文字＝圖表不是分隔線
      const r = svg.getBoundingClientRect && svg.getBoundingClientRect();
      if (!r || !r.height) continue;
      if (r.height > DECORATIVE_LINE_SVG_MAX_HEIGHT) continue;
      if (r.width < DECORATIVE_LINE_SVG_MIN_WIDTH) continue;
      hide(svg, hidden);
    }
  }

  // ---- 主文內：<nav> element（v0.7.28 cnyes.com 修法）-------------------
  // semantic `<nav>` 在 articleEl 之外由 hideOutsideArticleSemantic 處理，
  // 但若 `<nav>` 嵌在 articleEl 內 — 多半是 share toolbar / floating tool
  // rail / breadcrumb / table-of-contents。reader mode 下這些都是 chrome、
  // 不是主文。
  //
  // 觸發場景（cnyes news.cnyes.com/news/id/6429386 實測）：
  //   `<article class="mfxje1x">
  //      <nav class="s155wao3">  ← 左側 fixed 社交 rail（FB/LINE/連結/字級/列印/收藏/留言）
  //        position: absolute、4076×36、跨整篇主文高度
  //      <div>主文 p 段落...</div>`
  //
  // hideFixedOutsideArticle 因 position: absolute 不命中（規則只看 fixed/
  // sticky）；hideOutsideArticleSemantic 對 articleEl 內部不處理。靠新規則。
  //
  // 通則：主文 scope 內的 `<nav>` 不含主文長段落（textLen >= 100 的 p）→
  // 視為 chrome 清。若某站把目錄 / breadcrumb 嵌在 article 內（少見）也會
  // 被清——閱讀模式不需 navigation 元素，這個損失合理。
  //
  // 主文長段落保護：若 nav 內含 textLen >= 100 的 p，跳過（極罕見、避免
  // 將「文章內含 nav 結構的主文容器」誤殺）。
  function hideInsideArticleNav(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('nav')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      let hasLongP = false;
      for (const p of el.querySelectorAll('p')) {
        if (mainTextLen(norm(p.textContent)) >= 100) { hasLongP = true; break; }
      }
      if (hasLongP) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內 <footer>：article-content-footer 類 tag / category / share rail ----
  // HTML5 semantic：<footer> 在 <article> 內代表「該文章的次要/補充資訊」
  // ——典型內容是 tag 雲、分類連結、社群分享、版權聲明、回到頂部 link，
  // 與「reader card 只保留主文」哲學衝突。
  //
  // 結構特徵（非站點特判）：articleEl 內 `<footer>` tag。
  // 兩階段處理：
  //   1) footer **無** >= 100 chars `<p>` → 整段 hide（純 chrome footer）
  //   2) footer **有** 長 p（作者後記 / 結語段）→ 保留 footer 本身，但
  //      walk direct children 把「link-only block」（>= 2 anchor + 無
  //      >= 50 chars `<p>` 的 child）個別 hide
  //
  // 案例：twz.com /space/... 文末 `<footer class="article-content-footer">`
  // 內含
  //   ├ DIV.pw-incontent-excluded（含 author bio long p 262 chars）→ 保留
  //   └ SECTION.recurrent-tag-list-article（UL > LI > A.btn 4 個 category
  //      tag，無長 p）→ hide
  // 整段不能 hide（會吞掉 bio），但 tag-list section 必須清。
  //
  // isLinkOnlyBlock：>= 2 anchor + 無 >= 50 chars `<p>` 的子結構。閾值取
  // 自 hideInsideArticleHashtagClusters 同源（HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN
  // = 50），確保主文段落（通常 >= 50 chars）能 guard 住、純連結 cluster
  // 命中。
  //
  // v1.7.68：不渲染的文字載體。這幾個 tag 的 text node 有內容但讀者看不到，
  // 任何「有沒有正文級文字」的判定都必須排除（見 subtreeHasLongNonAnchorText）。
  const NON_RENDERED_TEXT_TAGS = new Set(['script', 'style', 'template', 'noscript', 'title']);
  const NON_RENDERED_TEXT_SEL = 'script, style, template, noscript, title';

  // v2.5.32：讀者看得到的文字（textContent 扣掉 NON_RENDERED_TEXT_TAGS 內的字）。
  // 目前只用在側欄判定的「連結文字」（<a> 裡塞的 script JSON 不算連結）。
  // 子樹沒有這幾種 tag 時直接回 textContent（與舊算法逐字相同）。
  // wikiHow「總覽圖＋快速步驟」一節實證：圖片連結 <a> 裡塞了一段 762 字的
  // <script> JSON（圖片尺寸設定），被算成連結文字，整節 linkDensity 0.6；翻譯後
  // 步驟清單變短 → 0.81，被 sidebar-column 條件 A 當側欄連結小工具整節藏掉
  function renderedText(root) {
    if (!root) return '';
    if (!root.querySelector || !root.querySelector(NON_RENDERED_TEXT_SEL)) return root.textContent || '';
    let out = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          return NON_RENDERED_TEXT_TAGS.has(n.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) out += n.nodeValue;
    return out;
  }

  // v1.7.18：長段落 guard 補第二訊號 subtreeHasLongNonAnchorText——「主文段落
  // 一定是 <p>」是三條規則（本函式、DirectChildLinkBlocks、Footer）共用的
  // 盲點：DraftJS 系站（mirrormedia）與 archive.today 改寫頁（class 全數
  // inline 化、段落是裸 <div>）的正文完全沒有 <p>，hasLongP 永遠 false，
  // 正文 wrapper 被當推薦卡 grid 整塊吞掉（The Times via archive.ph 實證：
  // wrapper = [Quizle promo, 正文 flow-root, 空 end-of-content]，promo 貢獻
  // 8 個 anchor、正文無 <p> 無裸圖，三道 guard 全 miss）。
  // 第二訊號是 tag-agnostic：任何元素只要「不在 <a> 內、不在已隱藏子樹內」
  // 的**直屬** text node 合計 >= minLen 即視為正文級文字。推薦卡 grid 的字
  // 幾乎全包在 <a> 裡，不會誤 guard；已隱藏子樹的字排除（要被清掉的內容
  // 不能替 wrapper 擔保）。原 <p> 檢查保留不動（textContent 全子樹量法對
  // 「段落含長 inline link」比 direct-text 寬鬆，移除會產生新盲點）。
  // lenOf（v3.28.7，R1-06）：量長度的尺，預設 raw 字元數；文內 footer 的呼叫端傳
  // mainTextLen（CJK 權重）。其餘呼叫端刻意維持 raw——見 HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN 註解
  function subtreeHasLongNonAnchorText(root, minLen, lenOf) {
    if (!root || root.nodeType !== 1) return false;
    // v1.7.44 E8 效能：原版逐節點兩次 closest（O(n×depth)）。改①祖先鏈只在
    // root 判一次——root 自身已在 <a> / 已隱藏子樹內時整棵子樹必然全數排除；
    // ②子樹內的 <a> 與已隱藏節點用 TreeWalker filter REJECT 整枝跳過（其內
    // 所有節點原本也會被 closest 排除，行為等價）。localName 比對同時涵蓋
    // SVG namespace 的 <a>（tagName 保留小寫，closest('a') 原本就會命中）。
    if (root.closest && (root.closest('a') || root.closest('[data-jread-hidden="1"]'))) return false;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        if (el.localName === 'a') return NodeFilter.FILTER_REJECT;
        // v1.7.68：不渲染的文字載體（script / style / template / noscript）不算
        // 「正文級文字」。這條 guard 的語意是「這棵子樹有讀者看得到的散文，
        // 所以不是純連結 widget」——script 裡的 JSON 設定與 jQuery 片段完全
        // 不渲染，拿它當散文證據等於讓任何帶 inline script 的 widget 免疫。
        // Jimmy 2026-08-08 實案（stackoverflow，cage 補測 BLOCKED 站）：整條
        // `div#sidebar`（Linked 15 條 + Hot Network Questions 25 條，textLen
        // 5445 / ld 0.59）本該被 sidebar-column 條件 A（textLen < main × 10%
        // 且 ld > 0.5，實測 5445 < 13618、0.59 > 0.5）清掉，卻因子樹內兩個
        // `<script>`（JSON 115 chars + jQuery 428 chars）被算成散文而整塊放行。
        // 本 helper 是 isLinkOnlyBlock / footer / direct-child link block /
        // sidebar 散文 guard 四條規則共用，修一處四條同時受惠。
        if (NON_RENDERED_TEXT_TAGS.has(el.localName)) return NodeFilter.FILTER_REJECT;
        if (el.dataset && el.dataset.jreadHidden === '1') return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let el = root;
    while (el) {
      // root 自身不經過 walker 的 filter，這裡補判一次（v1.7.68）
      if (!NON_RENDERED_TEXT_TAGS.has(el.localName)) {
        let t = '';
        for (const n of el.childNodes) {
          if (n.nodeType === 3) t += n.textContent;
        }
        if ((lenOf ? lenOf(norm(t)) : norm(t).length) >= minLen) return true;
      }
      el = walker.nextNode();
    }
    return false;
  }

  function isLinkOnlyBlock(el) {
    if (!el || el.nodeType !== 1) return false;
    const anchors = el.querySelectorAll('a');
    if (anchors.length < 2) return false;
    for (const p of el.querySelectorAll('p')) {
      if (norm(p.textContent).length >= HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN) return false;
    }
    if (subtreeHasLongNonAnchorText(el, HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN)) return false;
    return true;
  }

  function hideInsideArticleFooter(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('footer')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      let hasLongP = false;
      for (const p of el.querySelectorAll('p')) {
        if (mainTextLen(norm(p.textContent)) >= 100) { hasLongP = true; break; }
      }
      // v1.7.18：無 <p> 站的長文 guard（同 subtreeHasLongNonAnchorText 註解）
      // v3.28.7（R1-06）：與上面 <p> 同一把尺（CJK 權重）。原本 div 寫的編按／聲明用 raw 100，
      // 中文 50～99 字的不受保護、整個 footer 被藏
      if (!hasLongP && subtreeHasLongNonAnchorText(el, 100, mainTextLen)) hasLongP = true;
      if (!hasLongP) {
        hide(el, hidden);
        continue;
      }
      // footer 含長 p：保留 footer 本身，但 walk direct children 找 link-only block
      for (const child of Array.from(el.children)) {
        if (child.dataset && child.dataset.jreadHidden === '1') continue;
        if (isInPreserved(child)) continue;
        if (isLinkOnlyBlock(child)) hide(child, hidden);
      }
    }
  }

  // article direct child DIV 中 link-heavy block（>= 5 anchor、無 >= 50
  // chars `<p>`）視為推薦 card grid，hide。guard：含 canonical title
  // （og:title / document.title）的容器視為文章標題區，skip。
  function hideInsideArticleDirectChildLinkBlocks(articleEl, hidden) {
    // canonical title 推導 + direct-text 掃描走單一資料源（v1.6.29 合一）
    const canonical = getCanonicalTitleText();
    const containsCanonicalTitle = (el) => subtreeHasCanonicalTitleText(el, canonical);
    let divIdx = 0;
    for (const child of Array.from(articleEl.children)) {
      if (child.tagName !== 'DIV') continue;
      divIdx++;
      if (divIdx <= 2) continue;
      if (child.dataset && child.dataset.jreadHidden === '1') continue;
      if (isInPreserved(child)) continue;
      if (containsCanonicalTitle(child)) continue;
      // v2.2.17：含主文內唯一的 h1＝標題列，語言無關的訊號。cnbc 翻譯輪實證：
      // h1 被譯成中文後 canonical（og:title 英文）比對落空，含 h1 的
      // PageBuilder-pageRow（6 連結、無長 <p>）整列被當連結區塊藏掉，標題與
      // byline 一起消失。只認「主文內唯一 h1」，避免站頭 logo h1 + 導覽列被保。
      if (child.querySelector('h1') && articleEl.querySelectorAll('h1').length === 1) continue;
      const anchors = child.querySelectorAll('a');
      if (anchors.length < 5) continue;
      let hasLongP = false;
      for (const p of child.querySelectorAll('p')) {
        if (norm(p.textContent).length >= HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN) { hasLongP = true; break; }
      }
      if (hasLongP) continue;
      // v2.5.23：含程式碼區塊的不是推薦卡。文件站的程式碼區塊每一行前面有一個行號
      // 錨點 <a>（mkdocs-material `a#__codelineno-0-1`），五行以上就湊滿 5 個連結、
      // 又沒有長 <p>，整塊被當連結區塊藏掉（squidfunk 實證：頁面 12 個程式碼區塊
      // 藏掉 7 個，真站與快照相同）。推薦卡不會裝 <pre>
      if (containsCodeBlock(child)) continue;
      // v1.7.18：無 <p> 站（DraftJS / archive.today 改寫頁）的正文 guard，
      // 詳見 subtreeHasLongNonAnchorText 註解
      if (subtreeHasLongNonAnchorText(child, HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN)) continue;
      // v0.8.80（mirrormedia 修法）：含「非連結包裹」的內容級大圖（hero）的
      // link-heavy 區塊不整塊 hide——這是「hero 主圖 + meta header」群集（新聞
      // CMS 慣用結構：主圖 + 日期/作者/分享/tags 同一 wrapper），不是推薦
      // card grid（縮圖一律包 <a>、無 standalone 大圖）。整塊 hide 會連 hero
      // 一起吞掉（Jimmy 2026-06-16 mirrormedia.mg 回報主圖消失）。改 walk direct
      // children：保留含 hero 的子塊，只把不含 hero 的 link-only 子塊（日期/分享/
      // 訂閱/tags meta）個別 hide。mirrormedia 主文段落是 DraftStyle div/span 非
      // <p>，hasLongP 永遠 false 無法 guard，此 hero 訊號才是正解。
      if (containsStandaloneContentImg(child)) {
        for (const sub of Array.from(child.children)) {
          if (sub.dataset && sub.dataset.jreadHidden === '1') continue;
          if (isInPreserved(sub)) continue;
          if (containsStandaloneContentImg(sub)) continue; // hero 子塊保留
          if (isLinkOnlyBlock(sub)) hide(sub, hidden);
        }
        continue;
      }
      hide(child, hidden);
    }
  }

  // ---- 主文外：語意標籤 --------------------------------------------------
  function hideOutsideArticleSemantic(articleEl, hidden) {
    // 補 id/class 慣用命名（v0.7.23 newtalk.tw 修法）：newtalk 等舊 CMS /
    // 客製模板用 `<div id="footer">` / `<div class="site-footer">` 而不是
    // HTML5 `<footer>` tag，僅掃 semantic tag 會漏網。這些 id/class 是跨
    // CMS site-level chrome 的慣用命名（WordPress 預設主題、Drupal、
    // Bootstrap-based 模板），主文外一律視為 chrome。isRelated guard 擋
    // 主文內/祖先誤殺——若站點把 `.site-footer` 當文章內元件 class 也不
    // 會被清（極罕見場景）。
    //
    // 此修法補洞：v0.7.22 hideAncestorSiblings 能走到 DIV.main 層清
    // `<div id="footer">` 的 harness 驗過——但 Jimmy 實機 Chrome 下仍
    // 看到 footer，是 Playwright vs 實機 DOM 時序差異導致祖先鏈遍歷漏
    // 這個 node。改用「全頁掃 id/class 命中」不依賴祖先鏈、邏輯完整性
    // 保證跨環境一致。
    const els = document.querySelectorAll(
      'header, nav, footer, aside, ' +
      '#header, #footer, #site-header, #site-footer, #page-header, #page-footer, ' +
      '[class~="site-header"], [class~="site-footer"], [class~="page-header"], [class~="page-footer"]'
    );
    for (const el of els) {
      if (isRelated(articleEl, el)) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文外：fixed / sticky 元素 --------------------------------------
  function hideFixedOutsideArticle(articleEl, hidden) {
    if (!document.body) return;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;

    // v1.7.44 E6 效能：TreeWalker REJECT 整枝，取代 querySelectorAll('*') 逐
    // 元素 isRelated + getComputedStyle 全掃。主文子樹（大頁多數節點）在
    // articleEl 一個節點就 REJECT 整枝；已被前面規則 hide 的子樹同樣 REJECT
    // （display:none 子樹內的 fixed/sticky rect 為 0、原本也會被 rect guard
    // 跳過，整枝略過行為等價、省整片 getComputedStyle）。主文祖先鏈 SKIP
    // （自身不處理＝isRelated 同語意，但要走進去——site chrome 多掛在祖先層
    // 的其他分支）。
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode(el) {
        if (el === articleEl) return NodeFilter.FILTER_REJECT;
        if (el.dataset && el.dataset.jreadHidden === '1') return NodeFilter.FILTER_REJECT;
        if (el.contains(articleEl)) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let el;
    while ((el = walker.nextNode())) {
      const cs = window.getComputedStyle(el);
      const pos = cs.position;
      if (pos !== 'fixed' && pos !== 'sticky') continue;

      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue; // 隱形元素（display:none 不會跑到這，但保險）

      const isTopBar = r.width >= vw * TOP_BAR_WIDTH_RATIO && r.height < TOP_BAR_MAX_HEIGHT;
      const isSideTool = r.width < SIDE_TOOL_MAX_WIDTH && r.height > SIDE_TOOL_MIN_HEIGHT;
      const isBottomPopup = r.top > vh / 2;

      if (isTopBar || isSideTool || isBottomPopup) {
        hide(el, hidden);
      }
    }
  }

  // ---- 主文內：fixed 浮動 CTA / 工具列（v1.7.24）--------------------------
  // 場景（nytimes.com/wirecutter podcast 頁實測，Jimmy 2026-07-30 截圖）：
  // 「See all our picks」浮動 pill（fixed、281×50、三張商品縮圖 + 短文字）
  // 掛在 articleEl **內部**——hideFixedOutsideArticle 的 isRelated 對主文
  // 內部一律跳過（避免砍主文祖先鏈），主文內 fixed 成為規則盲區、pill 疊在
  // 正文上跟著捲動。
  // 通則：文章內容不會 fixed 定位——fixed = 脫離文章流、黏死 viewport =
  // 工具列 / CTA / 浮動導覽的結構特徵。guard：
  //   - 含 >= 100 chars 長段落（hasLongMainParagraph）不清——保險，正常
  //     fixed CTA 不會含主文
  //   - 含 <video> 不清——NYT cinemagraph 家族（v1.0.3）的 fixed/absolute
  //     媒體層走還原軌不走 hide 軌，兩軌不可互踩
  //   - PRESERVE / 已隱藏跳過
  // sticky 刻意不清：主文內 sticky 有合法用途（章節側標 / 表頭），fixed 才
  // 是強訊號。
  function hideInsideArticleFixedOverlays(articleEl, hidden) {
    for (const el of _getArticleAllElements(articleEl)) {
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      const cs = window.getComputedStyle(el);
      if (cs.position !== 'fixed') continue;
      // 不走 isInPreserved：fixed 元素就算掛在 figure / blockquote 內也是
      // UI chrome（黏死 viewport 的東西不是圖文內容）——wirecutter 實測 CTA
      // pill 藏在 figure 結構內，preserve 擋掉會漏清（比照「figure 內 zoom
      // 按鈕也清」的先例）
      if (el.querySelector && el.querySelector('video')) continue;
      if (hasLongMainParagraph(el)) continue;
      hide(el, hidden);
    }
    hideShadowFixedOverlays(articleEl, hidden, 0);
  }

  // v2.5.32：主文內 web component 的 shadow root 裡的 fixed 元素，同一條規則補上漏掉的
  // path（與 hideShadowButtons 同理：querySelectorAll 不穿透 shadow root）。
  // 場景（The Atlantic 付費牆，HTML 快照回放實測）：主文最後一個子元素是 0 高的空 div，
  // 站方付費牆 SDK 把「To read this story, sign in…」固定列（position: fixed、
  // bottom: 24px）畫在它的 shadow root 裡——卡片外、視窗底部一直黏著。
  // guard 與 light DOM 版相同（含 video、含長段落不清）。只看主文內的 host：主文外的
  // 區塊本來就由祖先兄弟規則整塊收掉
  function hideShadowFixedOverlays(root, hidden, depth) {
    if (!root || !root.querySelectorAll || depth > SHADOW_BTN_MAX_DEPTH) return;
    for (const host of root.querySelectorAll('*')) {
      const sr = host.shadowRoot;
      if (!sr || !sr.querySelectorAll) continue;
      if (host.dataset && host.dataset.jreadHidden === '1') continue;
      for (const el of sr.querySelectorAll('*')) {
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        let pos = '';
        try { pos = window.getComputedStyle(el).position; } catch (_) { continue; }
        if (pos !== 'fixed') continue;
        if (el.querySelector && el.querySelector('video')) continue;
        if (hasLongMainParagraph(el)) continue;
        hide(el, hidden);
      }
      hideShadowFixedOverlays(sr, hidden, depth + 1);
    }
  }

  // ---- 主文內：blur-up placeholder 假 hero（v1.7.24）----------------------
  // 場景（同上 wirecutter 頁）：站方 lazy blur-up pattern——低解析 placeholder
  // <img>（naturalWidth 150、CSS `filter: blur(10px)`）absolute 疊在真圖
  // <picture><img>（1861×930）下，真圖載入後蓋掉。styler 的媒體 position
  // static reset（防 absolute 圖亂飄）把 placeholder 拉回 normal flow →
  // 模糊圖與真圖上下排成兩張、「hero 重複」。
  // 通則：img 帶 author-declared `filter: blur()`（正常內容圖不會宣告 blur）
  // 且近祖先（<= 4 hops、不出 articleEl）內存在另一張**非 blur** img（真圖
  // 雙胞胎）→ 本張是 placeholder、hide。無 twin 的 blur 圖（頭像裝飾等）
  // 不動——寧可少清不誤殺。同款 twin 家族前例：bg-image 雙胞胎
  // （v1.7.17 restoreBgImageTwinHeroImgs）、Readwise hero 去重（v0.8.125）。
  //
  // v1.9.23 兩條 guard（vocus.cc Jimmy 2026-10-12 回報：三張內文圖全被壓成
  // 半寬窄帶、圖說疊在圖上）：
  // (a) blur 半徑必須 > 0 才算模糊。blur-up pattern 的「載完」終態是
  //     `filter: blur(0px)` + `transition: all`（站方從 blur(Npx) 過渡到
  //     blur(0px)、不會把 filter 拿掉），原本 `/blur\(/` 把 0 半徑也當
  //     placeholder → 已載完的真圖被藏掉。
  // (b) twin 必須在 normal flow 內。站方 click-to-zoom 元件（react-medium-
  //     image-zoom 家族）在真圖旁放一份 absolute overlay 的同圖副本；副本
  //     不佔版面空間，藏掉 in-flow 真圖後 wrapper 塌成 0 高、圖說上浮疊到
  //     overlay 上，overlay 又以 shrink-to-fit 縮成半寬。placeholder 去重的
  //     前提是「twin 接替 placeholder 的版面位置」，out-of-flow twin 做不到。
  //     wirecutter 原案 twin（<picture><img> 真圖）本就 in-flow，不受影響。
  function blurRadiusOf(filter) {
    const m = /blur\(\s*([\d.]+)([a-z%]*)\s*\)/i.exec(filter || '');
    return m ? parseFloat(m[1]) : 0;
  }
  // img（含其到 stopAt 之間的祖先）是否整段 in-flow——任一層 computed
  // position absolute / fixed 都代表它不佔父層版面空間。
  function isInFlowUpTo(el, stopAt) {
    for (let n = el; n && n !== stopAt; n = n.parentElement) {
      const pos = window.getComputedStyle(n).position;
      if (pos === 'absolute' || pos === 'fixed') return false;
    }
    return true;
  }
  // v3.28.5（review 2026-12-26 R1-02）：twin 要在「同一個媒體框」裡。原本只要求往上 4 層內有任何一張
  // 沒模糊、in-flow 的圖——單一 <img> 的 blur-up（lazysizes blur-up、舊版 next/image placeholder="blur"：
  // 同一張圖載完才把 blur 拿掉）還沒載完時，往上兩層的內文容器裡找得到別張已載完的內文圖，就被當成
  // 替身永久藏掉，長文只剩首屏的圖。媒體框的結構訊號（兩條都要）：
  //   (1) 框裡除了圖說沒有別的字（內文容器有段落文字，不是媒體框）
  //   (2) 框裡模糊的圖不比清楚的多（一張替身配一張真圖；整排還沒載完的圖配一張載完的，不是替身關係）
  function isPlaceholderMediaBox(box) {
    const doc = box.ownerDocument;
    const walker = doc.createTreeWalker(box, 4 /* SHOW_TEXT */);
    let textLen = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const pe = n.parentElement;
      if (!pe || pe.closest('figcaption, script, style, noscript, template, [data-jread-hidden="1"]')) continue;
      textLen += NS.cjkWeightedLen(norm(n.nodeValue || ''));
      if (textLen > 0) return false;
    }
    let blurred = 0, sharp = 0;
    for (const o of box.querySelectorAll('img')) {
      if (o.dataset && o.dataset.jreadHidden === '1') continue;
      if (blurRadiusOf(window.getComputedStyle(o).filter) > 0) blurred++; else sharp++;
    }
    return blurred <= sharp;
  }
  function hideBlurredPlaceholderTwins(articleEl, hidden) {
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      const cs = window.getComputedStyle(img);
      if (!(blurRadiusOf(cs.filter) > 0)) continue;
      // 不走 isInPreserved：hero 圖天生在 <figure> 內，placeholder 也一定在
      // figure 內——preserve 擋掉規則就永遠不命中（harness 實證）。判準已窄
      // （blur + 同容器非 blur twin），不需要 preserve 兜底
      let twin = null;
      let hops = 0;
      for (let p = img.parentElement; p && p !== articleEl && hops < 4; p = p.parentElement, hops++) {
        for (const o of p.querySelectorAll('img')) {
          if (o === img) continue;
          if (o.dataset && o.dataset.jreadHidden === '1') continue;
          if (blurRadiusOf(window.getComputedStyle(o).filter) > 0) continue;
          if (!isInFlowUpTo(o, p)) continue;
          twin = o;
          break;
        }
        if (twin) { if (!isPlaceholderMediaBox(p)) twin = null; break; }
      }
      if (twin) hide(img, hidden);
    }
  }

  // ---- 主文內：byline 作者頭像（v1.7.25）----------------------------------
  // Jimmy 2026-07-30 需求：作者欄頭像一律不顯示、套用所有網站（wirecutter
  // podcast 頁 4 張 50×50 作者頭像實測）。
  // 結構訊號（跨站通則）：小圖（兩維 9–120px）+ 近祖先（<= 6 hops）存在
  // 「短 byline 文字區塊」——textContent <= BYLINE_MAX_TEXT_LEN 且命中
  // BYLINE_TEXT_RE（By 前綴 / 作者 / 日期 pattern），或區塊內存在文字與
  // img alt 完全相同的 <a>（頭像 alt = 作者名連結，wirecutter 實測）。
  // guard：
  //   - <= 8px 不碰：未載入 emoji / tracking pixel 範圍（udn v1.6.17 的
  //     containsStandaloneContentImg w<=8 保護語意，兩邊界互不重疊）
  //   - figure 內豁免：figure 是 author-declared 內容媒體，小 chart 圖 +
  //     含日期圖說（figcaption）會誤中日期 pattern——頭像不放 figure
  //   - 祖先 textContent 一超過 BYLINE_MAX_TEXT_LEN 即 break（byline 區塊
  //     尺度已超出，再往上只會更長）
  // 同一份事實的雙實作註記：styler 的 `[data-jread-byline] img/picture`
  // display:none（CSS 軌，吃 byline 標記子樹）與本規則（DOM 軌，吃標記外
  // 的頭像列）都在做「byline 頭像不顯示」——byline 標記在 styler.apply、
  // cleaner 跑在其前拿不到標記，兩軌並存；改頭像顯示政策時兩處同改。
  // 2026-10-07 review A-17：BYLINE_TEXT_RE 在其他規則都是「保護」用（寬只會少清），
  // 本規則拿它當 hide 條件、寬鬆度直接變誤殺面——合成頁真 Chromium 實證：內文產品
  // 小圖 +「Review by…」、插圖 +「Illustration by…, 2026-09-01」、圖例 +「Data as of
  // 2026-09-01」、縮圖 +「Photo by…」四組全被當頭像藏掉（命中的都是句中 `\bby\s`
  // 與裸日期）。拆兩層：
  //   - 強訊號（BYLINE_TEXT_STRONG_RE：行首 By / 作者 / 撰文：等明確標籤）或 alt
  //     等於作者連結文字 → 直接命中（與 v1.7.25 相同）
  //   - 弱訊號（BYLINE_TEXT_WEAK_RE：句中 by、裸日期）→ 必須再有頭像的結構訊號
  //     佐證（avatarHasStructuralSignal）：圖是圓的（computed border-radius ≥ 50% /
  //     ≥ 短邊一半）、圖包在作者頁連結內、同塊含作者頁連結、同塊含 <time>
  //   內文小圖的 credit 行沒有這些結構訊號；頭像幾乎一定有其中之一（Medium /
  //   Substack 頭像連 /@author、新聞站頭像圓形、byline 帶 <time>）。
  //   政策不變（頭像一律不顯示），只收斂判準。
  const AVATAR_MAX_SIZE = 120;
  const AVATAR_MIN_SIZE = 9;
  function imgIsRoundAvatar(img, w, h) {
    let cs;
    try { cs = window.getComputedStyle(img); } catch (_) { return false; }
    const br = cs && cs.borderRadius ? String(cs.borderRadius).trim() : '';
    if (!br) return false;
    const first = br.split(/[\s/]+/)[0];
    const v = parseFloat(first);
    if (!(v > 0)) return false;
    if (/%$/.test(first)) return v >= 50;
    return v >= Math.min(w, h) / 2 - 1;
  }
  function imgInAuthorPageLink(img) {
    // 作者連結 pathname 解析的單一資料源＝isAuthorProfileAnchor（批 4 A-07 併三份）
    return isAuthorProfileAnchor(img.closest && img.closest('a[href]'));
  }
  function avatarHasStructuralSignal(img, block, w, h) {
    if (imgIsRoundAvatar(img, w, h)) return true;
    if (imgInAuthorPageLink(img)) return true;
    if (clusterContainsAuthorProfileLink(block)) return true;
    if (block.querySelector && block.querySelector('time')) return true;
    return false;
  }
  // v2.5.5：「被擠窄的主文裡的大圖」不是頭像。dev.to 實測：主文是三欄 grid 的中間
  // 欄，hideOutsideArticleSemantic 先藏了左側欄，主欄 auto-placement 落進第一條 64px
  // 軌，clean 當下整篇只有 64px 寬——1000×420 的封面圖 rect 變 64×27 落進頭像尺寸帶，
  // 同塊又有 <time> 與帶年份日期（WEAK），被當頭像藏掉（v1.7.25 起就有；styler 之後
  // 才把版面攤回來，但圖已經藏了）。判準兩條都要成立：
  //   - 圖自己宣告的尺寸（width / height 屬性與 natural 逐維取大——lazy 佔位時 natural
  //     是 10×4 這類殘值、屬性才是真尺寸）兩維都超過頭像帶上限
  //   - 渲染寬幾乎佔滿主文寬（≥ 80%）：頭像不會佔滿整篇主文，只有主文當下被擠窄才會
  // 只看第一條不行：真頭像常用大原圖靠 CSS 縮小（真站 46 頁實測：freecodecamp
  // 1196×1197 顯示 60、jianshu 601、techcrunch 497×400、bnext 600…全是頭像）。
  // 只會少藏；主文寬量不到（jsdom）時不啟用。
  const AVATAR_FILL_ARTICLE_RATIO = 0.8;
  function imgIsSqueezedLargeImage(img, w, articleW) {
    if (!(articleW > 0) || w < articleW * AVATAR_FILL_ARTICLE_RATIO) return false;
    const dw = Math.max(parseInt(img.getAttribute('width') || '', 10) || 0, img.naturalWidth || 0);
    const dh = Math.max(parseInt(img.getAttribute('height') || '', 10) || 0, img.naturalHeight || 0);
    return dw > AVATAR_MAX_SIZE && dh > AVATAR_MAX_SIZE;
  }
  function hideBylineAvatarImgs(articleEl, hidden) {
    let articleW = 0;
    try { articleW = articleEl.getBoundingClientRect().width || 0; } catch (_) { /* jsdom 等環境 */ }
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      if (img.closest && img.closest('figure')) continue;
      let r = { width: 0, height: 0 };
      try { r = img.getBoundingClientRect(); } catch (_) { /* jsdom 等環境 */ }
      const w = r.width || img.naturalWidth || img.width || 0;
      const h = r.height || img.naturalHeight || img.height || 0;
      if (!(w >= AVATAR_MIN_SIZE && w <= AVATAR_MAX_SIZE &&
            h >= AVATAR_MIN_SIZE && h <= AVATAR_MAX_SIZE)) continue;
      if (imgIsSqueezedLargeImage(img, w, articleW)) continue;
      const alt = norm(img.getAttribute('alt') || '');
      let hit = false;
      let hops = 0;
      for (let p = img.parentElement; p && p !== articleEl && hops < 6; p = p.parentElement, hops++) {
        const t = norm(p.textContent);
        if (t.length > BYLINE_MAX_TEXT_LEN) break;
        if (t.length === 0) continue;
        const altMatchesAuthorLink = alt.length >= 2 && p.querySelectorAll &&
          Array.from(p.querySelectorAll('a')).some(a => norm(a.textContent) === alt);
        if (BYLINE_TEXT_STRONG_RE.test(t) || altMatchesAuthorLink) { hit = true; break; }
        // 弱訊號（句中 by / 裸日期）要有頭像結構訊號佐證（review A-17）
        if (BYLINE_TEXT_WEAK_RE.test(t) && avatarHasStructuralSignal(img, p, w, h)) { hit = true; break; }
      }
      if (hit) hide(img, hidden);
    }
  }

  // ---- 主文外/內：社群分享 cluster --------------------------------------
  function hideSocialShareClusters(articleEl, hidden) {
    const anchors = document.querySelectorAll(SHARE_LINK_SEL);
    const parentCount = new Map();
    for (const a of anchors) {
      // v1.7.39：hostname 邊界判定——pre-filter selector 是子字串 superset，
      // netflix.com 等撞名域名在這裡剔除
      if (!isShareServiceLink(a)) continue;
      // v3.28.5（R1-04）：連到某一則貼文的內容引用不算（「資料來源：<a>馬斯克貼文</a>、<a>Reddit 討論串</a>…」）
      if (isSocialPostPermalink(a)) continue;
      const p = a.parentElement;
      if (!p) continue;
      parentCount.set(p, (parentCount.get(p) || 0) + 1);
    }
    for (const [p, count] of parentCount) {
      if (count < SHARE_CLUSTER_MIN) continue;
      if (isInPreserved(p)) continue;
      if (p.contains(articleEl)) continue; // 不砍到主文祖先
      // v1.7.39：主文 guard——本規則原是全檔唯一無主文兜底的 hide 通道。
      // 兩個誤殺場景：① wrapper 場景：parent 內含主文長段（區塊同時包著文章
      // 段落與 3+ 服務連結）；② inline prose 場景：parent 自身是正文段落、
      // 行文中提及 3+ 個服務連結（科技文常見）——非連結文字量大。真 share
      // cluster 的非連結文字只有零星短 label（分享鈕文字都在 <a> 內），
      // 兩道 guard 都不會誤豁免。
      if (wrapperContainsMainContentP(p)) continue;
      const selfText = norm(p.textContent);
      let linkText = 0;
      for (const la of p.querySelectorAll('a')) linkText += NS.cjkWeightedLen(norm(la.textContent));
      // v3.28.5（R1-04）：非連結文字量改 CJK 權重（專案通則；原本 raw 80 字，中文要寫滿 80 個
      // 非連結字才受保護，等於拉丁 160 以上）
      if (NS.cjkWeightedLen(selfText) - linkText >= 80) continue;
      hide(p, hidden);
    }
  }

  // ---- 主文外：祖先兄弟（lift article out） ------------------------------
  // 通則：從主文容器沿 parent 鏈往 body 走，每一層把「當前元素的兄弟」
  // 全部隱藏（style/script 等無視覺元素、保留元素、已隱藏者除外）。
  // 效果等同於把主文從複雜的 layout 容器中「拔出來」，解決以下 pattern：
  //   - Medium / Substack 的上方 brand header（非 <header>、非 fixed、
  //     class 不含 keyword，舊規則都漏掉）
  //   - 文章外的相關閱讀 rail、推薦文章、作者卡片
  //   - 版心左右的空白占位容器
  // 前提是 detector 有信心分數門檻，選錯主文的風險可控。
  const STRUCTURAL_TAGS = new Set(['style', 'script', 'link', 'noscript', 'meta', 'title']);

  function hideAncestorSiblings(articleEl, hidden) {
    let cur = articleEl;
    while (cur && cur.parentElement && cur !== document.body) {
      const parent = cur.parentElement;
      for (const sib of parent.children) {
        if (sib === cur) continue;
        if (STRUCTURAL_TAGS.has(sib.tagName.toLowerCase())) continue;
        if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
        if (isInPreserved(sib)) continue;
        hide(sib, hidden);
      }
      cur = parent;
    }
  }

  // v2.5.40：主文祖先層的裸文字節點。Trigger：telefoncek.si 翻譯後卡片外左下角漏出
  // 「分類：關鍵字：」（語料庫 KNOWN-ISSUES）——那兩個標籤是主文 <article> 的父層 div 底下
  // 的裸文字節點，後面的分類連結是 <i><a>、跟著 hideAncestorSiblings 一起被藏；文字節點
  // 沒有 display 可設，祖先鏈上的裸文字就一直看得到（排在卡片外、沒有樣式）。
  // 做法：主文的每一層祖先（到 body 為止），直屬的非空白文字節點清空，原文記進
  // hidden.__phantomText（stripPhantomWhitespaceTextNodes 同一個還原契約，restore 寫回）。
  // 保守閘：一層裡直屬裸文字合計超過 ANCESTOR_STRAY_TEXT_MAX 字就整層不動——那可能是
  // 直接寫在容器裡的內文（老式手寫頁面），detector 選的主文只是其中一塊
  const ANCESTOR_STRAY_TEXT_MAX = 200;
  function blankAncestorStrayText(articleEl, hidden) {
    const doc = articleEl.ownerDocument;
    for (let anc = articleEl.parentElement; anc && anc !== doc.documentElement; anc = anc.parentElement) {
      const nodes = [];
      let total = 0;
      for (const n of anc.childNodes) {
        if (n.nodeType !== 3) continue;
        const t = norm(n.nodeValue || '');
        if (!t) continue;
        nodes.push(n);
        total += t.length;
      }
      if (nodes.length && total <= ANCESTOR_STRAY_TEXT_MAX) {
        const snaps = nodes.map((node) => ({ node, orig: node.nodeValue }));
        for (const node of nodes) node.nodeValue = '';
        hidden.__phantomText = (hidden.__phantomText || []).concat(snaps);
      }
      if (anc === doc.body) break;
    }
  }

  // v0.7.147 fallback helper：判斷 h1 是否含明確「主文標題」class 訊號。
  // 用於 promoteUniqueTitleH1Into 的 strict equality fail 場景（Shinkansen
  // 等翻譯擴展翻 body h1 後、document.title 仍是原文、strict eq 失敗）。
  //
  // 訊號 token：article / post / entry / page / news / story / content 前綴
  // 接 title / headline / heading；或單純 title / headline（但排除 subtitle /
  // supertitle / microtitle 等變體）。
  //
  // 跨站適用：eet-china 是 `<h1 class="article-title">`、WordPress 通用
  // `entry-title`、各 CMS 共用 `post-title` / `page-title` / `headline`。
  // newtalk-tw site logo 通常是 `<h1 class="site-logo">` 或 `class="logo"`，
  // 不含 title token，fallback 不會誤觸發。
  const TITLE_CLASS_HIT_RE = /(?:^|[-_\s])(?:article|post|entry|page|news|story|content)[-_]?(?:title|headline|heading)(?:[-_\s]|$)|(?:^|[-_\s])(?:title|headline)(?:[-_\s]|$)/i;
  // v0.7.173 strict 版：只接受複合 token（article-title / post-title / entry-title
  // 等），不接受單獨 class="title"。用於 promoteArticleTitleClassHeadingInto——
  // 該函式沒有 og:title matching guard，bare "title" 太泛會抓到推薦卡片標題 /
  // 閒置提醒 dialog / breadcrumb 等非主文 heading（newtalk.tw 實測）。
  // v1.9.5：strict / negative regex 與 looksLikeArticleTitleStrict 本體上提至
  // namespace.js（detector 共用，單一資料源）。
  const TITLE_CLASS_NEGATIVE_RE = NS.TITLE_CLASS_NEGATIVE_RE;
  function looksLikeArticleTitleH1(h1) {
    if (!h1) return false;
    function check(s) {
      if (!s) return false;
      if (TITLE_CLASS_NEGATIVE_RE.test(s)) return false;
      return TITLE_CLASS_HIT_RE.test(s);
    }
    if (check(classStrOf(h1))) return true;
    if (check(h1.id || '')) return true;
    const p = h1.parentElement;
    if (p && check(classStrOf(p))) return true;
    return false;
  }

  function looksLikeArticleTitleStrict(h) {
    return NS.looksLikeArticleTitleStrict(h);
  }

  // v0.8.36（B3）：title clone 的就地雜訊清理。兩條 promote path 把 clone 子樹
  // 的 data-jread-hidden + inline display 全清（wrapper 從 hideAncestorSiblings
  // 繼承的 hide 必須解除、標題才看得到），但這同時「復活」了 clone 內已被
  // button / icon-link / keyword rule 清掉的雜訊——promote 跑在所有 hide rule
  // 之後（clean() 末段）、dynamic observer 也在 promote 之後才建立，clone 不會
  // 再被任何 rule 掃到，share button 群 / icon link 在 reader card 頂部復活。
  // 修法：clone 內互動雜訊就地 inline none（不進 hidden list——整個 clone 在
  // restore() 走 __titleClone path removeChild，無需個別還原）。豁免與主 rule
  // 同源：媒體 button（buttonWrapsContentMedia）、內容圖連結
  // （anchorIsContentImageLink）。
  function sanitizeTitleClone(clone) {
    if (!clone.querySelectorAll) return;
    for (const el of clone.querySelectorAll('a, ' + INTERACTIVE_BTN_SEL)) {
      if (el.tagName === 'A' && !el.matches(INTERACTIVE_BTN_SEL)) {
        // a：keyword 命中、或 icon-only（含 icon 載體且無文字）才清
        const iconOnly = !!el.querySelector('img, svg') &&
          (el.textContent || '').replace(/\s+/g, '').trim().length === 0;
        if (!shouldHideByKeyword(el) && !iconOnly) continue;
        if (anchorIsContentImageLink(el)) continue;
      } else if (buttonWrapsContentMedia(el)) {
        continue;
      }
      el.style.setProperty('display', 'none', 'important');
    }
  }

  // v0.7.141 eet-china 修法：站點若**無 <article> 標籤**且標題 <h1> 與內文
  // 容器（articleEl）是 <body> 的 sibling，detector ensureArticleContainsTitleH1
  // 算 LCA = <body> 被 guard reject 不 promote articleEl 含 h1（避免吞整頁）。
  // 此時 hideAncestorSiblings 把 h1 wrapper 當外部雜訊 hide → 標題消失。
  //
  // 修法：cleaner 末段把 page-wide unique h1 的最近 wrapper（或 h1 自己）
  // **cloneNode(true) prepend 進 articleEl 開頭**，原 wrapper 仍由
  // hideAncestorSiblings hide（避免重複顯示）。clone 標記 `data-jread-title-clone="1"`，
  // 清 inline display + data-jread-hidden（從已被 hide 的原 wrapper 繼承），確保
  // visible。clone 進 articleEl 後吃 styler reader card 樣式（dark/sepia 配色、
  // max-width、color），標題與內文視覺一體；layout 對齊。
  //
  // 通則：page 唯一 h1（多數新聞站慣例）視為主文標題；跨站適用、不綁 eet-china。
  // 多 h1 站點（早期 wheresyoured.at 12 個 H1、ChinaTalk Substack site title H1
  // 假信號等）不豁免，避免誤 promote 非主標題。
  // v0.8.131：翻譯擴充（Shinkansen 等）的 content guard 每秒 reconcile 被翻譯的
  // articleEl 子節點，會把 JRead promote 進 articleEl 的標題 clone 當外來節點清掉
  // （cage 實證：插入後 ~200ms 內被移走、後續每秒重清；換 plain h1 / div wrap /
  // 移 Shinkansen 自己的 h1 進去全部撐不過幾秒）。唯一存活位置是 articleEl「外」
  // （前一個 sibling / 祖先）——guard 只 reconcile 被翻譯容器的子節點、不碰外層。
  // translate-first 場景改把標題 clone 插在 articleEl 前一個 sibling，標 data-
  // jread-promoted-outside 供 styler 對齊卡片寬度/置中/背景；非翻譯頁維持原本
  // in-article promote（baseline 不動）。
  function translationGuardActive() {
    // 單一資料源：偵測邏輯住在 NS.isTranslatedPage（v0.8.138）。
    return !!(NS && NS.isTranslatedPage && NS.isTranslatedPage());
  }
  // v1.7.43 T5：promote 用標題 clone 製作（promoteUniqueTitleH1Into 與
  // promoteArticleTitleClassHeadingInto 共用；原兩份逐字重複）。掛
  // data-jread-title-clone 標記、清 inline display:none 與 data-jread-hidden
  // （從已被 hide 處理過的原 wrapper 繼承來的），再就地清 clone 內雜訊
  // （sanitizeTitleClone）。
  function makeSanitizedTitleClone(wrapper) {
    const clone = wrapper.cloneNode(true);
    clone.setAttribute('data-jread-title-clone', '1');
    if (clone.style) clone.style.removeProperty('display');
    if (clone.removeAttribute) clone.removeAttribute('data-jread-hidden');
    if (clone.querySelectorAll) {
      for (const el of clone.querySelectorAll('[data-jread-hidden="1"]')) {
        el.removeAttribute('data-jread-hidden');
        if (el.style) el.style.removeProperty('display');
      }
    }
    sanitizeTitleClone(clone);
    return clone;
  }

  function placePromotedTitleClone(articleEl, clone, hidden) {
    if (translationGuardActive() && articleEl.parentNode && articleEl.parentNode.nodeType === 1) {
      clone.setAttribute('data-jread-promoted-outside', '1');
      articleEl.parentNode.insertBefore(clone, articleEl);
    } else {
      articleEl.insertBefore(clone, articleEl.firstChild);
    }
    if (Array.isArray(hidden)) hidden.push({ el: clone, __titleClone: true });
  }

  // v1.6.7：判斷 articleEl 是否已有 JRead promote 進來的主標題。
  // 去重 guard 用——promoteArticleTitleClassHeadingInto 在 promoteUniqueTitleH1Into
  // 之後跑，若前者已 promote 過就不該再 promote 一份。舊 guard 只查
  // `articleEl.querySelector('[data-jread-title-clone]')`，但翻譯頁（Shinkansen 等）
  // placePromotedTitleClone 把 clone 放 articleEl「外」（前一個 sibling、標
  // data-jread-promoted-outside，避開翻譯 content guard reconcile）——articleEl 內
  // 查不到 → 第二條 path 再 clone 一份 → 兩張標題卡（eet-china translate-first
  // 實證：body 內兩個 promoted-outside clone、渲染成上下重複標題）。
  // 本 helper 同時涵蓋兩種放置位置：in-article（clone / injected-title）與翻譯頁
  // 外置（articleEl 前一個 sibling 且同時帶 promoted-outside + title-clone 標記，
  // 確認是 JRead 自建標題節點、非其他 promoted-outside 類元素）。結構性判定
  // （放置位置 + JRead attribute），不綁站點。
  function articleHasPromotedTitle(articleEl) {
    if (!articleEl) return false;
    if (articleEl.querySelector('[data-jread-title-clone="1"]')) return true;
    if (articleEl.querySelector('[data-jread-injected-title="1"]')) return true;
    const parent = articleEl.parentNode;
    if (parent && parent.children) {
      for (const el of parent.children) {
        if (el !== articleEl && el.getAttribute &&
            el.getAttribute('data-jread-promoted-outside') === '1' &&
            el.getAttribute('data-jread-title-clone') === '1') {
          return true;
        }
      }
    }
    return false;
  }

  // v1.7.55：canonical title 的「可接受變體」比對。
  //
  // `getCanonicalTitleText()`（單一資料源）優先取 og:title 原字串、只對
  // document.title 套 `stripSiteSuffix`。但不少 CMS 的 og:title 自己就帶尾綴：
  // Guardian 實測 `og:title = "Into the woods: … for 27 years | Michael Finkel"`
  // （尾綴是**作者名**），`<h1>` 只有標題本體 → 需要 strict equality 的路徑
  // （title promote）全部 bail、標題進不了 reader card。
  //
  // 修法刻意**不動** `getCanonicalTitleText()` 的回傳值：對 og:title 無條件
  // strip 會反過來砍掉「標題本身就含 ` | ` / ` - `」的站（例：「A 專欄 | 第三話」），
  // 那些站現在 strict eq 是通的，改了就變成新的漏接。改成比對端接受一組變體
  // ——og 原字串 / og 去尾綴 / document.title 去尾綴——命中任一即視為主文標題。
  // 失敗方向只會「多認一個變體」，不會讓既有命中變不命中。
  // 變體全部由 getCanonicalTitleText() 的回傳值 + document.title 衍生——**不可**
  // 在此重新 querySelector og:title（v1.6.29 單一資料源不變式，forcing 見
  // perf-batch-refactor.spec.js）。
  // 2026-10-07 review C-6 / A-29：變體集合上提 NS.getCanonicalTitleVariants（detector
  // 共用同一份來源）；cleaner 端只保留自己的長度門檻 titleTextWeight >= 5。
  function canonicalTitleVariants() {
    if (!(NS && NS.getCanonicalTitleVariants)) return [];
    return NS.getCanonicalTitleVariants().filter(v => titleTextWeight(v) >= 5);
  }
  // v1.9.8：比對忽略「空白差異」——渲染出的 heading 與 meta 標題常只差空白：
  // 中文媒體慣例在標題語意斷點放全形空白 U+3000（商周「聯發科不缺錢　反而更要
  // 籌資」），但 og:title / <title> 由 CMS 後台輸出時不帶；英文站 headline 內
  // `<br>` 換行 / 多餘縮排也是同類。normTitle 只把連續空白 collapse 成單一空格、
  // 「有空白 vs 無空白」仍不等。兩邊各自去掉全部空白後相等即視為同一標題——
  // 兩個**不同**標題只差空白的情況實務上不存在，方向安全；仍是 strict equality
  // 語意（不是 includes / partial）。
  // 2026-10-07 review C-6 / A-29：去空白 key 上提 NS.titleKey（NS.titleSimilar 的
  // exact / containment 也改對同一把 key 比），本函式與 detector 只差「strict vs
  // containment」這一個政策。
  function titleMatchesCanonical(text) {
    const t = normTitle(text || '');
    if (!t || titleTextWeight(t) < 5) return false;
    const variants = canonicalTitleVariants();
    if (variants.indexOf(t) >= 0) return true;
    const key = NS.titleKey(t);
    return variants.some(v => NS.titleKey(v) === key);
  }

  // v1.7.55：整個「文章 header 區塊」在 articleEl 外時，把它**搬進** articleEl
  // 開頭（不是 clone 標題而已）。
  //
  // 場景（Jimmy 2026-08-07 回報 Guardian long read
  // `theguardian.com/news/2017/mar/15/stranger-in-the-woods-…`）：DCR 版型把
  // `<header>`（hero `<figure>` + `<h1>`）放在 `<body>` 底下、與 `<main> >
  // <article>`**平行**，主文只有內文段落。detector 選 `<article>` 完全正確，
  // 但 hero 與標題在它外面 → 被「articleEl 外一律隱藏」清掉，reader card 頂端
  // 只剩一行沒有圖的圖說。既有 `promoteUniqueTitleH1Into` 就算命中也只 clone
  // 標題，hero 依然回不來。
  //
  // 為何是「搬原件」而不是「clone」：搬進來的區塊會**照常吃完整套 cleaner 規則**
  // （lightbox「View image in fullscreen」按鈕、`<nav>`、分享列都由既有規則各自
  // 清掉），不必為 clone 另寫一套消毒；也不會產生同一張 hero 圖的兩份 DOM。
  // 還原走 hidden 陣列的 `__relocated` path（restore 時插回原 parent / nextSibling）。
  //
  // 選取（結構性通則，硬規則 3）：
  //   1. articleEl 內已有帶文字的 h1 → 版型正常，不動
  //   2. articleEl 外剛好一個「文字命中 canonical title 變體」的 h1（站名 logo h1
  //      / widget h1 不會命中）
  //   3. 從該 h1 往上爬到「仍不含 articleEl」的最外層（不到 body / html）——
  //      這一層就是與主文平行的 header 區塊
  //   4. 該區塊必須排在 articleEl **之前**（DOM order；防止把文末推薦區搬上來）、
  //      不含 `<main>` / `<article>`（不吞其他主文容器）、文字量 < articleEl 的
  //      一半（header 不是內容）
  //   5. **必須含 hero 媒體**（`<figure>` / `<picture>` / `<video>`，或非連結 /
  //      非列表縮圖的內容級 `<img>`）。這條是本規則存在的唯一理由——只有標題
  //      （或標題 + 工具列 + byline）的外置 header 交給既有 title-clone path
  //      更好：Miniflux `entry-header` 就是 h1 + entry-actions 工具列 + entry-meta，
  //      v0.8.135 刻意只 clone 純標題、不帶那些 chrome 進 reader card。
  // 刻意**不**重用 containsStandaloneContentImg：那條的「naturalWidth <= 8 →
  // 未載入、保守保護」分支是為「別誤殺」設計的，false positive 無害；本規則
  // 相反——false positive = 把不含 hero 的 header 整支搬進 reader card（Miniflux
  // entry-header 的 16×16 feed icon 在 jsdom naturalWidth 恆 0，就會命中那條
  // 分支）。這裡只認「明確達內容圖尺寸」，量不到就不搬、退回既有 title-clone。
  function blockHasHeroMedia(block) {
    if (!block || !block.querySelector) return false;
    if (block.querySelector('figure, picture, video')) return true;
    for (const img of block.querySelectorAll('img')) {
      if (img.closest && img.closest('a, li')) continue; // 連結縮圖 / 列表縮圖
      const attrW = parseInt(img.getAttribute('width') || '', 10) || 0;
      const attrH = parseInt(img.getAttribute('height') || '', 10) || 0;
      if (attrW && attrH && (attrW < 200 || attrH < 150)) continue; // 站方自報小圖示
      const w = img.naturalWidth || attrW;
      const h = img.naturalHeight || attrH;
      if (w >= 200 && h >= 150) return true;
      let r;
      try { r = img.getBoundingClientRect(); } catch (_) { r = null; }
      if (r && r.width >= 150 && r.height >= 100) return true;
    }
    return false;
  }

  function relocateOutsideArticleHeaderBlock(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll || !articleEl.parentNode) return;
    for (const h of articleEl.querySelectorAll('h1')) {
      if (normTitle(h.textContent || '')) return; // 已有標題
    }
    // v1.7.55b：候選 h1 兩條訊號，第二條專為 translate-first 場景。
    // Shinkansen / Google 翻譯改寫 `<h1>` 文字後，`document.title` 與 og:title
    // **不會**跟著翻（Guardian 實測：h1 已是「深入叢林：…」、canonical 仍是英文）
    // → 純文字比對必然 miss，標題與 hero 又整組不見（Jimmy 2026-08-07「Shinkansen
    // 翻完後還是不正常」）。修法用**翻譯無關的結構訊號**：page-wide 唯一 `<h1>`
    // ——「整頁只有一個 h1」是多數新聞站慣例，翻譯只改文字不改這個事實
    // （同 wrapperH1IsMainTitle 的 (b) 分支、v0.7.141 的原始前提）。
    // 站名 logo h1（newtalk 類）雖也可能是唯一 h1，但本規則另有四道 guard
    // （須含 hero 媒體 / 排在主文前 / 不含 main-article / 文字量 < 主文一半）
    // 且只在「articleEl 內完全沒有標題」時才跑，誤搬風險受控。
    const allH1s = document.querySelectorAll('h1');
    const matches = [];
    for (const h of allH1s) {
      if (articleEl.contains(h)) continue;
      if (titleMatchesCanonical(h.textContent || '') ||
          (allH1s.length === 1 && normTitle(h.textContent || ''))) matches.push(h);
    }
    if (matches.length !== 1) return;
    let block = matches[0];
    while (block.parentElement && block.parentElement !== document.body &&
           block.parentElement !== document.documentElement &&
           !block.parentElement.contains(articleEl)) {
      block = block.parentElement;
    }
    if (block === document.body || block.contains(articleEl)) return;
    // DOM order：header 區塊必在主文之前
    if (!(articleEl.compareDocumentPosition(block) & 2 /* PRECEDING */)) return;
    if (block.querySelector('main, article')) return;
    const artLen = norm(articleEl.textContent).length;
    const blockLen = norm(block.textContent).length;
    if (artLen && blockLen > artLen * 0.5) return;
    if (!blockHasHeroMedia(block)) return;
    const parent = block.parentNode;
    const next = block.nextSibling;
    articleEl.insertBefore(block, articleEl.firstChild);
    block.setAttribute('data-jread-relocated-header', '1');
    if (Array.isArray(hidden)) hidden.push({ el: block, __relocated: { parent, next } });
  }

  // v2.5.50：文末的整塊正文在 articleEl 外時，搬進 articleEl 末尾（v1.7.55 外置 header 的
  // 文末版本，同一個 __relocated 還原路徑）。
  // 場景（2026-11-23 未巡範圍審查）：distill 的 `<dt-appendix>`（致謝、腳註、參考文獻、更正、
  // 引用）是 body 底下主文容器 `<dt-article>` 的兄弟，被「articleEl 外一律隱藏」整塊清掉，
  // 內文的腳註 1–11、引用 [1]–[18] 都對不到。共同祖先是 body，detector 不能升級。
  // 放行只看結構，主文證據沿用 hasProseListContent（v2.2.17 參考文獻散文條列）：
  //   1. 主文往上第一層有內容的下一個兄弟（跳過樣式、空殼）；排在主文之後
  //   2. 不是頁面外殼：不是 footer / aside / nav / header / form、也不在它們裡面、沒有
  //      contentinfo / complementary / navigation 角色；不含 main / article
  //   3. 沒有留言與推薦卡的零件：time、表單、輸入框、圖、影片、iframe
  //   4. 有小標（h2–h6）＋散文條列（hasProseListContent）
  //   5. 文字量小於主文
  // 語料庫普查（180 頁捲動模式）：主文後第一個兄弟有散文條列的 18 份，維基頁尾（沒有小標、
  // 有圖示）與 cnbc footer（語意標籤）被 2–4 擋下，只剩 distill 原文與翻譯後
  // v2.5.52：主文前面（主文外）的發布時間 `<time>` 搬進主文標題後面。forum.ettoday 的
  // `time.date[itemprop=datePublished]` 跟麵包屑清單一起包在 `div.part_breadcrumb_1`，那是
  // 主文 `div.subject_news` 的前一個兄弟，被 hideAncestorSiblings 整塊藏掉 → 標題下沒有日期。
  // 只搬 `<time>` 本身（麵包屑照藏），之後交給作者列處理。條件：
  //   - 主文裡沒有任何 `<time>`（有自己的日期就不動）
  //   - 候選是帶 datetime 屬性或 itemprop="datePublished" 的 `<time>`，在主文之前（DOM 序）、
  //     不在連結、清單、nav / footer / aside 裡；往上到「與主文祖先鏈平行」的那一層，那層
  //     緊鄰主文祖先鏈（中間只隔樣式、空殼）
  //   - 全頁符合的只有一個
  // 還原走 __relocated（插回原位）
  function relocateOutsideArticleDateline(articleEl, hidden) {
    if (!articleEl || !articleEl.parentElement || articleEl.querySelector('time')) return;
    const doc = articleEl.ownerDocument;
    const cands = [];
    for (const t of doc.querySelectorAll('time[datetime], time[itemprop="datePublished"]')) {
      if (articleEl.contains(t)) continue;
      if (!(articleEl.compareDocumentPosition(t) & 2 /* PRECEDING */)) continue;
      if (t.closest('a, li, nav, footer, aside, [role="navigation"]')) continue;
      if (!norm(t.textContent)) continue;
      // 往上找與主文祖先鏈平行的那一層：parent 含主文的那個祖先
      let top = t;
      while (top.parentElement && !top.parentElement.contains(articleEl)) top = top.parentElement;
      if (!top.parentElement || top === doc.body) continue;
      // top 之後的兄弟（跳過樣式、空殼）要就是主文所在的那條祖先鏈
      let next = top.nextElementSibling;
      while (next && (/^(?:SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT)$/.test(next.tagName) || !norm(next.textContent))) {
        next = next.nextElementSibling;
      }
      if (!next || !next.contains(articleEl)) continue;
      cands.push(t);
    }
    if (cands.length !== 1) return;
    const t = cands[0];
    const h1 = Array.from(articleEl.querySelectorAll('h1')).find(h => norm(h.textContent));
    const anchor = h1 ? (h1.parentElement && h1.parentElement !== articleEl && norm(h1.parentElement.textContent) === norm(h1.textContent) ? h1.parentElement : h1) : null;
    const parent = t.parentNode;
    const next = t.nextSibling;
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(t, anchor.nextSibling);
    else articleEl.insertBefore(t, articleEl.firstChild);
    t.setAttribute('data-jread-relocated-dateline', '1');
    if (Array.isArray(hidden)) hidden.push({ el: t, __relocated: { parent, next } });
  }

  const TRAILING_CHROME_SEL = 'footer, aside, nav, header, form, [role="contentinfo"], [role="complementary"], [role="navigation"]';
  function relocateOutsideArticleTrailingSection(articleEl, hidden) {
    if (!articleEl || !articleEl.parentElement) return;
    const doc = articleEl.ownerDocument;
    let block = null;
    for (let cur = articleEl; cur && cur !== doc.body && cur.parentElement; cur = cur.parentElement) {
      let sib = cur.nextElementSibling;
      while (sib && (/^(?:SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT)$/.test(sib.tagName) || !norm(sib.textContent))) {
        sib = sib.nextElementSibling;
      }
      if (sib) { block = sib; break; }
    }
    if (!block || block.contains(articleEl)) return;
    if (block.matches(TRAILING_CHROME_SEL) || block.closest(TRAILING_CHROME_SEL)) return;
    if (block.querySelector('main, article, ' + TRAILING_CHROME_SEL)) return;
    if (block.querySelector('time, form, input, textarea, select, img, picture, video, iframe')) return;
    if (!block.querySelector('h2, h3, h4, h5, h6')) return;
    if (NS.isSiteHiddenInChain && NS.SITE_HIDDEN_SIGNALS &&
        NS.isSiteHiddenInChain(block, NS.SITE_HIDDEN_SIGNALS.DISPLAY)) return;
    if (norm(block.textContent).length >= norm(articleEl.textContent).length) return;
    if (!hasProseListContent(block)) return;
    const parent = block.parentNode;
    const next = block.nextSibling;
    articleEl.appendChild(block);
    block.setAttribute('data-jread-relocated-trailing', '1');
    if (Array.isArray(hidden)) hidden.push({ el: block, __relocated: { parent, next } });
  }

  // 站方 CSS 把 heading 自身藏起來（display:none / visibility:hidden / sr-only
  // 1px 裁切）＝給搜尋引擎或螢幕閱讀器的載體，不是畫面上的標題區塊。只看元素
  // 自身（不爬祖先）：promote 階段原 wrapper 多半已被 hideAncestorSiblings 藏掉，
  // rect 一律是 0、不能用 rect 判。JRead 自己 hide 的（data-jread-hidden）不算。
  // 2026-11-15 review 批 5 A-04：判定本體在 NS.isSiteHidden（訊號組合 HEADING＝
  // display / visibility hidden·collapse / sr-only；不認 opacity，見 namespace.js
  // SITE_HIDDEN_SIGNALS 註解）。這裡只留「JRead 自己 hide 的不算」這條 cleaner 政策。
  function headingIsSiteHidden(h) {
    if (!h || (h.dataset && h.dataset.jreadHidden === '1')) return false;
    return NS.isSiteHidden(h, NS.SITE_HIDDEN_SIGNALS.HEADING);
  }

  // 非 heading 標題載體版：el 的文字是否**全部**住在站方藏起來的節點裡
  // （el 自身或文字節點到 el 之間任一層被 headingIsSiteHidden 判中）。
  function carrierTextIsSiteHidden(el) {
    if (headingIsSiteHidden(el)) return true;
    const walker = document.createTreeWalker(el, 4 /* SHOW_TEXT */);
    let sawText = false;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!norm(n.textContent || '')) continue;
      sawText = true;
      let hiddenHere = false;
      for (let p = n.parentElement; p && p !== el; p = p.parentElement) {
        if (headingIsSiteHidden(p)) { hiddenHere = true; break; }
      }
      if (!hiddenHere) return false;
    }
    return sawText;
  }

  function promoteUniqueTitleH1Into(articleEl, hidden) {
    if (!articleEl) return;
    // canonical title 推導走單一資料源（v1.6.29 合一）
    const baseTitle = getCanonicalTitleText();

    // candidate h1 選取：
    //   舊路徑：全頁剛好 1 個 h1、且在 articleEl 外（v0.7.141 起的保守 gate）。
    //   新路徑（v0.8.168）：全頁有多個 h1 時——典型為 Miniflux/RSS reader 把 feed
    //     body 當 articleEl，feed body 內含「中段章節 h1」，加上 feed 容器外的
    //     Miniflux .entry-title h1，共 2 個 → 舊 gate `!== 1` 直接 bail、標題進不了
    //     reader card。改取「articleEl 外唯一 strict-match baseTitle 的 h1」。strict
    //     equality（非 class / partial）避免多 h1 場景誤選到別的 header h1。
    const allH1s = document.querySelectorAll('h1');
    const outsideH1s = [...allH1s].filter(h => !articleEl.contains(h));
    let h1 = null;
    if (allH1s.length === 1 && outsideH1s.length === 1) {
      h1 = outsideH1s[0];
    } else if (allH1s.length > 1 && baseTitle && titleTextWeight(baseTitle) >= 5) {
      // v1.7.55：strict eq 換成 canonical 變體比對（og:title 帶作者 / 版塊尾綴
      // 的站，見 titleMatchesCanonical 註解）。語意仍是「strict equality，只是
      // canonical 有多個可接受寫法」——不放寬成 partial / includes。
      const matches = outsideH1s.filter(h => titleMatchesCanonical(h.textContent || ''));
      // v2.5.52：主文裡已經有文字等於 canonical 的 h1＝標題已在卡內，不再從外面 clone 一份
      //（kubernetes 文件頁：頁首 hero `#headlineWrapper h1` 與主文 `.td-content h1` 都是
      //「Deployments」，卡片頂端出現兩次。與零 h1 分支的 insideHit 同一個判定基礎）
      const insideHit = [...allH1s].some(h => articleEl.contains(h) && titleMatchesCanonical(h.textContent || ''));
      if (matches.length === 1 && !insideHit) h1 = matches[0];
    } else if (allH1s.length === 0 && baseTitle && titleTextWeight(baseTitle) >= 5) {
      // v1.9.8：整頁**零 h1** 時，h2 / h3 走同一條「文字 strict 等於 canonical」
      // 的路。場景（Jimmy 2026-09-15 回報商周 campaign 頁
      // `campaign.businessweekly.com.tw/bw/No-2026-812`）：頁面產生器把每一塊
      // 內容各自放進平行的 `div#section-N`，標題是自己一個 section 裡的
      // `h2.section-title`、主文是下一個 section；detector 選主文 section 正確，
      // 標題 section 被 hideAncestorSiblings 清掉。既有 path 全 miss：本函式只看
      // h1（此頁 0 個）、promoteArticleTitleClassHeadingInto 要 strict title class
      // （`section-title` 是泛用節標 token、刻意不收）、兩條非 heading path 又
      // 排除 h1-h6。
      // 判定基礎與多 h1 分支相同——文字與 canonical strict equality 且候選唯一；
      // 不看 class、不看位置。「零 h1」是入口條件：頁面有 h1 時 h2/h3 是節標，
      // 拿 h2 當主標會跟 h1 打架；沒有 h1 時「文字等於 og:title 的 h2/h3」就是
      // 主標（section heading 不會恰好等於整篇標題）。翻譯頁（文字被改寫）本分支
      // 自然 miss、退回既有 class path，與修法前相同。
      // 兩道「標題已在卡內」guard（wordpress-pretitle-selflink-card.spec.js 實證：
      // WordPress block theme 零 h1、主標 h2.wp-block-post-title 在 articleEl 內，
      // 外面另有一張自連結卡片的 h2 文字同樣等於 canonical——不擋就把整張卡片
      // clone 進來當第二個標題）：
      //   (1) articleEl 內任一 h2/h3 文字等於 canonical → 主標已在卡內（與本分支
      //       同一判定基礎，page-wide 一致看待）
      //   (2) articleHasOwnHeadingTitle（strict title class 的可見 h2/h3，另一個
      //       判定基礎；與 promoteArticleTitleClassHeadingInto 等共用單一資料源）
      const allH23 = [...document.querySelectorAll('h2, h3')];
      const canonicalH23 = allH23.filter(h => titleMatchesCanonical(h.textContent || ''));
      const insideHit = canonicalH23.some(h => articleEl.contains(h));
      if (!insideHit && !articleHasOwnHeadingTitle(articleEl)) {
        const matches = canonicalH23.filter(h => !articleEl.contains(h));
        if (matches.length === 1) h1 = matches[0];
      }
    }
    if (!h1) return;
    // 2026-10-07 review 批 7（清單外觀察，newtalk 舊版模板；真站 probe 3/3）：
    // 站方自己藏起來的 h1 不是「標題區塊」，不 clone 它的 wrapper。newtalk 舊版
    // 全頁唯一 h1 是 header logo 連結裡的 SEO 載體
    // `a.logo > img(logo) + h1.hidden{文章標題}`（display:none），文字與 og:title
    // strict 相等 → 本函式把整個 a.logo clone 進卡片：h1 仍是隱形的、看得到的
    // 只有被放大成 568×160 的站台 logo 圖，卡在標題與 byline 之間。真正可見的
    // 標題載體（卡內 `p.name`）本來就由 detector markPromotedTitleIfMissing 接手
    // 注入 h1，本函式在這種頁面沒有任何貢獻、只有副作用。
    // 判定看 h1 **自身**的 computed style（display 不繼承：祖先被
    // hideAncestorSiblings 藏掉不影響 h1 自己的值），且排除 JRead 自己藏的。
    if (headingIsSiteHidden(h1)) return;
    // v0.7.141 guard：h1 text 必須 matches og:title / document.title 才視為主文
    // 標題，避免 newtalk.tw 類「site logo h1（page-wide unique 但語義非主文）」
    // 誤觸發 promote。markPromotedTitleIfMissing（v0.7.87/88）負責 article 內
    // 沒 visible h1 的場景找 p.name promote、與本機制互補。
    const h1Text = normTitle(h1.textContent || '');
    if (titleTextWeight(h1Text) < 5) return;
    if (!baseTitle || titleTextWeight(baseTitle) < 5) return;
    // strict equality（避免 newtalk.tw 類 site logo h1 含 `[Newtalk新聞]` site
    // prefix 但 partial includes baseTitle 而誤觸發 promote——markPromotedTitleIfMissing
    // 處理那條 case，本機制只負責「h1 自身就是主文標題完整字串」場景）。
    if (!titleMatchesCanonical(h1Text)) {
      // v0.7.147 fallback：翻譯擴展（Shinkansen / Google Translate 等）翻 body
      // 內 h1 text 但 `<title>` tag 沒翻，導致 strict equality fail（簡體 docT
      // vs 繁體 h1）。看 h1 自己 / parent class / id 是否含明確「主文標題」
      // class 訊號（article-title / post-title / entry-title 等慣用 token），
      // 若有則視為主文標題、繞過 strict equality 仍 promote。
      //
      // class 訊號排除 newtalk.tw site logo h1（class 通常為 `site-logo` /
      // `header-logo`、不含 article-title token），保持 v0.7.141 修法刻意設計
      // 的「不誤觸發 site logo」性質。
      //
      // 對「strict equality 已通過」的場景無變更（line 上方 return 已 short-
      // circuit 不會進 fallback）—— fallback 只對 strict eq fail + 含明確 title
      // class 的 h1 額外 promote。
      if (!looksLikeArticleTitleH1(h1)) return;
    }
    // 找 h1 的最近 ancestor wrapper（不為 body 也不為 articleEl 後代）
    let wrapper = h1.parentElement;
    if (!wrapper || wrapper === document.body || wrapper === document.documentElement) {
      // h1 是 body 的 direct child — 沒 wrapper，clone h1 自己
      wrapper = h1;
    } else {
      // v0.8.135：wrapper 文字遠長於標題 → wrapper 包了標題以外的 chrome（action
      // 按鈕列 / byline / meta / date 等），整支 clone 進來會在 reader card 頂部
      // 擠成亂版（Miniflux entry-header = h1 + entry-actions 工具列 + entry-meta +
      // entry-date，全是 flex children，clone 後標題下方散落按鈕與作者 icon）。
      // 跟 promoteArticleTitleClassHeadingInto 同款 guard：wrapper 文字 ≈ 標題
      // （差 <= 30 chars）才保留 wrapper styling（eet-china article-title 配色
      // class 場景）；遠大於則改 clone h1 自己，只帶純標題。
      const wrapperText = normTitle(wrapper.textContent || '');
      if (wrapperText.length > h1Text.length + 30) {
        wrapper = h1;
      }
    }
    const clone = makeSanitizedTitleClone(wrapper);
    // v0.7.143：clone 進 hidden array、走特殊 __titleClone path 在 restore() 時
    // removeChild（標準 hide() 走 inline display 還原，對 clone 不適用——要整個拿掉）。
    // 不加進 array 的話 exit reader mode 後 clone 永遠殘留、同 tab 多次進出會堆疊 N 份 H1。
    // v0.8.131：插入位置由 placePromotedTitleClone 決定（翻譯頁插 articleEl 外）。
    placePromotedTitleClone(articleEl, clone, hidden);
  }

  // v1.7.71：「articleEl 內已有站方自己的主標題 heading」判定。
  // promoteArticleTitleClassHeadingInto（原內嵌兩段迴圈）與
  // promoteOutsideTitleCarrierInto 共用——後者是同一組 guard 的第三個消費者，
  // 抽成單一資料源避免三份 drift（工作流原則 5）。
  function articleHasOwnHeadingTitle(articleEl) {
    if (!articleEl) return false;
    // articleEl 內已有 visible h1（主標題語意） → 已有標題。
    // 故意只 check h1 不 check h2-h4：h2/h3 在主文常用作 section heading，
    // 並非主標題；若 articleEl 內無 h1 但有 h2 section heading，仍需 promote
    // 主標題進來（Stratechery 翻譯後 entry-content 內有 h2 section heading
    // 但無 h1，主標題 wp-block-post-title 在外、需 promote）。
    const innerH1s = articleEl.querySelectorAll('h1');
    for (const h of innerH1s) {
      if (h.dataset && h.dataset.jreadHidden === '1') continue;
      if (h.closest && h.closest('[data-jread-hidden="1"]')) continue;
      // v1.0.1：無文字的 h1（logo 圖 heading、純裝飾 heading）不算「已有標題」，
      // 不可擋 promote。Stratechery 翻譯後 detector 評分變動、把付費牆
      // passport-marketing-page 選成 articleEl，其內 STRATECHERY PLUS logo 被站點
      // 包成 <h1>（textContent 空、只含 <img>）→ 舊 guard 誤判「articleEl 內已有
      // h1 標題」早退 → 真標題（articleEl 外的 wp-block-post-title）沒 promote 進
      // reader card → 標題消失。要求 inner h1 有實質文字才視為已存在的主標題。
      // 通則：空 heading 不是標題（純結構/文字特徵，不綁站點，符合硬規則 3）。
      if (titleTextWeight(norm(h.textContent || '')) < 1) continue;
      return true;
    }
    // v0.8.97：articleEl 內已有 visible 的「strict 標題 class」h2/h3（主標題語意）
    // → 主標題已在 reader card 內，不需 promote。只認帶 strict 標題 class 者
    // （wp-block-post-title / entry-title / article-title 等複合 token），section
    // heading（wp-block-heading）不命中——故 Stratechery 類「articleEl 內只有
    // section h2、主標題 h2 在外」場景仍照常 promote（inner 無 title-class h2）。
    //
    // 對應 bug（itsmicracing WordPress block theme，Jimmy 2026-06-17 截圖）：
    // 主標題是 articleEl 內的 h2.wp-block-post-title（純文字置中），但頁面另有
    // 一張 compact post-header 卡片（分類 chip + 自連結 post-title + 作者）在
    // articleEl 外。舊版只 check inner h1（此站無 h1）→ 去 page-wide 找第一個
    // title-class heading＝那張卡的自連結 post-title → wrapper 文字 ≈ 標題 →
    // 連整張卡 clone 進 reader card 頂部，成「標題上方雜訊」。inner h2 主標題
    // 已存在時根本不該 promote，這層 guard 補上 h2/h3 標題的偵測。
    for (const h of articleEl.querySelectorAll('h2, h3')) {
      if (h.dataset && h.dataset.jreadHidden === '1') continue;
      if (h.closest && h.closest('[data-jread-hidden="1"]')) continue;
      if (!looksLikeArticleTitleStrict(h)) continue;
      let cs;
      try { cs = window.getComputedStyle(h); } catch (_) { cs = null; }
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue;
      return true;
    }
    return false;
  }

  // v0.7.149：擴充 v0.7.141 修法處理「主標題不是 h1 而是 h1/h2/h3 + article-title
  // class signal」場景。Stratechery 自動翻譯後 detector 評分變動、選了內層
  // `entry-content` 為 articleEl，主標題 `<h2.wp-block-post-title>` 在外層
  // sibling、被 hideAncestorSiblings hide → reader card 內無標題。
  //
  // 跟 promoteUniqueTitleH1Into 互補：
  //   - 那條 require page-wide unique h1（Stratechery 沒 h1，條件不滿足）
  //   - 本條 page-wide DOM order 第一個含 article-title class signal 的 h1/h2/h3
  //
  // 跟 markPromotedTitleIfMissing 互補：
  //   - 那條只掃 articleEl **內**的 p/div/span/h5/h6（漏 h1-h4）
  //   - 本條掃 articleEl **外**的 h1/h2/h3（articleEl 內已有 visible heading 早 return）
  //
  // 跨站適用——WordPress block theme 慣例 `wp-block-post-title`、各 CMS
  // `article-title` / `post-title` / `entry-title` / `headline` 等通用 token。
  // newtalk site-logo h1 class 不含 article-title token、不會誤觸發。
  //
  // 為何選 DOM order 第一個：主標題在 page header 區、related articles widget
  // 在 sidebar / footer 區（DOM order > 主標題）。DOM order 是穩定訊號、不依賴
  // rect / visible 判定（cleaner 跑完後候選可能已被祖先 hide、rect 0×0）。
  function promoteArticleTitleClassHeadingInto(articleEl, hidden) {
    if (!articleEl) return;
    if (articleHasOwnHeadingTitle(articleEl)) return;
    // 已 promote 過（v0.7.141 promoteUniqueTitleH1Into / markPromotedTitleIfMissing
    // inject / 翻譯頁外置 clone）→ skip。翻譯頁 clone 放 articleEl 外、須用
    // articleHasPromotedTitle 涵蓋兩種放置位置，否則重複標題（v1.6.7 eet-china
    // translate-first 修法）。
    if (articleHasPromotedTitle(articleEl)) return;

    // page-wide 找 DOM order 第一個含 article-title class signal 的 h1/h2/h3
    const candidates = document.querySelectorAll('h1, h2, h3');
    for (const h of candidates) {
      if (articleEl.contains(h)) continue; // articleEl 內已早 return 處理
      // v0.7.173：改用 TITLE_CLASS_STRICT_RE（只接受複合 token，不接受 bare
      // "title"/"headline"）。本函式沒有 og:title matching guard，bare "title"
      // 在 newtalk.tw 會命中推薦卡片 h3、閒置提醒 dialog h2 等非主文 heading。
      // promoteUniqueTitleH1Into 有 strict equality guard 所以用寬鬆版沒問題；
      // 本函式無該 guard，必須靠 class signal 本身夠精準。
      if (!looksLikeArticleTitleStrict(h)) continue;
      const text = norm(h.textContent || '');
      if (titleTextWeight(text) < 5) continue;
      // promote：clone heading wrapper 或 heading 自己 prepend 進 articleEl 開頭。
      // 規則：若 wrapper 文字長度 ≈ heading（差 <= 30 chars），用 wrapper（保留
      // wrapper styling，例 eet-china .rowPage.row-article-title 含 article-title
      // 配色 class）；若 wrapper 文字遠大於 heading（wrapper 包了其他 sibling
      // 內容，例 Stratechery wp-block-column wrapper 含 hero image + caption），
      // 則 clone heading 自己避免帶入無關 element。
      let wrapper = h.parentElement;
      if (!wrapper || wrapper === document.body || wrapper === document.documentElement) {
        wrapper = h;
      } else {
        const wrapperText = norm(wrapper.textContent || '');
        if (wrapperText.length > text.length + 30) {
          wrapper = h;
        }
      }
      const clone = makeSanitizedTitleClone(wrapper);
      // v0.8.131：插入位置由 placePromotedTitleClone 決定（翻譯頁插 articleEl 外，
      // 避開翻譯擴充 content guard 對 articleEl 子節點的 reconcile）。
      placePromotedTitleClone(articleEl, clone, hidden);
      return; // 只 promote DOM order 第一個
    }
  }

  // v1.7.71：articleEl 外的「非 heading 標題載體」promote（連同同列的日期）。
  //
  // 場景（Jimmy 2026-08-18 回報 `blog.creaders.net/u/37201/202608/561281.html`
  // 萬維博客）：老 table 版型把標題寫成 `<a class="diary_title">`、發佈時間寫成
  // 同一 `<tr>` 內的 `<td class="diary_release_date">`，兩者住在主文
  // `<td class="diary_content">` **之外**的另一張 table。detector 選
  // td.diary_content 完全正確，但標題與日期在它外面 → 被「articleEl 外一律
  // 隱藏」清掉，reader card 從第一段內文開始（Jimmy：缺 byline 及標題）。
  //
  // 既有四條 title path 全 miss（各自的入口條件都要求 heading tag）：
  //   - markPromotedTitleIfMissing（detector）只掃 articleEl **內** 的 p/div/span
  //   - promoteUniqueTitleH1Into / relocateOutsideArticleHeaderBlock 要 `<h1>`
  //     （本頁 page-wide h1 數 = 0）
  //   - promoteArticleTitleClassHeadingInto 只掃 h1/h2/h3
  // 通則：標題載體不一定是 heading tag——老 CMS / 論壇 / blog 樣板常用
  // `<a>` / `<div>` / `<span>` + title class 呈現主標，本條補這一類版型。
  //
  // 入口訊號（結構優先，硬規則 3）：
  //   1. class / id 帶 title token（TITLE_CLASS_HIT_RE，bare `title` 也算——
  //      本條另有「必須是 document.title 的一部分」語意 gate 把關）
  //   2. leaf-ish（後代 element <= 2）、文字量落在標題區間、DOM order 在主文前
  //   3. 這樣的候選在 articleEl 外**唯一**（文章列表頁每篇一個 title → 多個
  //      候選 → 直接 no-op，不亂猜）
  //
  // 語意 gate 與翻譯頁：原文頁要求候選文字是 `document.title` 的子字串——
  // 這條擋掉「頁首分類名 / 麵包屑」被當標題。翻譯頁（Shinkansen 等）改寫可見
  // 文字後 document.title 不跟著翻，任何文字比對必然 miss（v1.7.56 教訓），
  // 故翻譯頁改吃純結構訊號（候選唯一即可）。兩條路徑的判定基礎不同、不共用
  // 盲點；任一條失敗都只是 no-op 降級，不會注入錯誤標題。
  const OUTSIDE_TITLE_CARRIER_TEXT_MAX = 120; // 同 detector TITLE_TEXT_MAX 語意
  // 2026-10-07 review A-24：「leaf-ish」判定（後代 element 數 ≤ max）改手寫早退——舊寫法
  // `el.querySelectorAll('*').length > max` 對全頁每個候選都把整棵子樹走完才比大小，
  // 單鏈 wrapper（body > div > div > …）的子樹被反覆走訪、O(n × 深度)；這裡只要知道
  // 「有沒有超過 max 個」，第 max+1 個後代出現就能回答。語意與 `.length > max` 逐元素
  // 等價（forcing：review-1007-b6-a-leafish-early-exit.spec 對全部 fixture 逐元素比對）。
  function descendantCountExceeds(el, max) {
    let n = 0;
    const stack = [el];
    while (stack.length) {
      const cur = stack.pop();
      for (let c = cur.firstElementChild; c; c = c.nextElementSibling) {
        if (++n > max) return true;
        stack.push(c);
      }
    }
    return false;
  }
  function promoteOutsideTitleCarrierInto(articleEl, hidden) {
    if (!articleEl || !articleEl.parentNode) return;
    if (articleHasOwnHeadingTitle(articleEl)) return;
    if (articleHasPromotedTitle(articleEl)) return;
    const docT = normTitle(document.title || '');
    const cands = [];
    for (const el of document.querySelectorAll('[class], [id]')) {
      if (articleEl.contains(el)) continue;
      if (/^H[1-6]$/.test(el.tagName)) continue; // heading 由既有兩條 path 負責
      const sig = classStrOf(el) + ' ' + (el.id || '');
      if (TITLE_CLASS_NEGATIVE_RE.test(sig) || !TITLE_CLASS_HIT_RE.test(sig)) continue;
      if (descendantCountExceeds(el, 2)) continue; // leaf-ish：標題載體不是 wrapper
      const t = normTitle(el.textContent || '');
      if (!t || t.length > OUTSIDE_TITLE_CARRIER_TEXT_MAX || titleTextWeight(t) < 5) continue;
      // DOM order 必須在主文之前（文末「相關文章」卡片不會被誤選為標題）
      if (!(articleEl.compareDocumentPosition(el) & 2 /* PRECEDING */)) continue;
      if (carrierTextIsSiteHidden(el)) continue; // 文字全在站方藏起來的節點裡 → 不是畫面上的標題
      cands.push({ el, text: t, inDocTitle: !!docT && docT.indexOf(t) >= 0 });
    }
    const strict = cands.filter(c => c.inDocTitle);
    let pick = null;
    if (strict.length === 1) pick = strict[0];
    else if (strict.length === 0 && cands.length === 1 && translationGuardActive()) pick = cands[0];
    // 第二層（v1.8.6）：上面整層落空時才跑。理由見 findExactDocTitleCarrier。
    if (!pick) pick = findExactDocTitleCarrier(articleEl);
    // 第三層（v2.5.21）：翻譯頁專用，第二層的文字比對在譯文上必然落空。
    if (!pick && translationGuardActive()) pick = findTranslatedBoldTitleCarrier(articleEl);
    if (!pick) return;

    // 合成 header 而非 clone 原載體：老 table 版型的標題住在 `<td>` / `<a>` 裡，
    // clone 進 articleEl 會帶進 table-cell display、站方 spacer 與背景 gif；
    // 有意義的只有文字。h1 掛 data-jread-injected-title（與 detector 注入的標題
    // 同一 attribute，styler hero 判定與 main.js 退出清理都已涵蓋）。
    const wrap = document.createElement('div');
    wrap.setAttribute('data-jread-title-clone', '1');
    const h1 = document.createElement('h1');
    h1.setAttribute('data-jread-injected-title', '1');
    h1.textContent = pick.text;
    wrap.appendChild(h1);
    const dateText = findTitleRowDateText(pick.el, articleEl, pick.text);
    if (dateText) {
      // 日期只放純文字 div——styler 的 byline 偵測（date-regex 短文 + climb）會
      // 自然把它標成 byline root 並套 meta 行樣式，不需在 cleaner 另寫一套呈現
      // （單一資料源：byline 視覺只有 styler 一份實作）。
      const meta = document.createElement('div');
      meta.setAttribute('data-jread-title-meta', '1');
      meta.textContent = dateText;
      wrap.appendChild(meta);
    }
    // 插入位置（in-article / 翻譯頁外置）由 placePromotedTitleClone 決定；
    // 還原走 hidden 陣列的 __titleClone path（removeChild）。
    placePromotedTitleClone(articleEl, wrap, hidden);
    // v2.2.17：去重——articleEl 內若已有可見的非 heading 標題副本（roomie：疊圖層
    // span.title，被 v2.2.17 標題覆蓋層判定拉回 flow 後可見），合成 h1 之後它就是
    // 第二份標題。只藏 leaf-ish、文字即本文標題的節點（與 detector 注入端 v0.8.3
    // 去重同款判準），疊圖層裡的日期 / 作者不受影響。
    for (const el of articleEl.querySelectorAll('p, div, span, a, strong, h2, h3, h4, h5, h6')) {
      if (wrap.contains(el)) continue;
      if (descendantCountExceeds(el, 2)) continue;
      if (el.closest('[data-jread-hidden="1"]')) continue;
      if (isSiteHiddenWithin(el, articleEl)) continue;
      const t = normTitle(el.textContent || '');
      if (!t || (t !== pick.text && !titleMatchesCanonical(t))) continue;
      hide(el, hidden);
    }
  }

  // v2.2.17：el 自身或到 root（含）之間任一祖先被站方 CSS 藏起來（見
  // headingIsSiteHidden；不依賴 rect，jsdom 也成立）。
  function isSiteHiddenWithin(el, root) {
    return NS.isSiteHiddenInChain(el, NS.SITE_HIDDEN_SIGNALS.HEADING,
      { stop: root, includeStop: true, skipOwnHidden: true });
  }

  // review 2026-12-03 A1-05／A2-03：「這個元素有沒有畫出來」的單一入口。v2.5.1 把站方隱藏
  // 判定收到 NS.isSiteHiddenInChain 之後，又有七條規則各寫一個逐層 getComputedStyle 的迴圈
  //（titleEchoTitleVisible、cardHasRenderedBylineFor 的 rendered、narrowCellClass 的 shownIn、
  // titleAnchorIsRendered、isNavThumbButton、vthumbIsShown、elementIsShown），訊號各不相同、
  // 有兩份只看元素自己。全部改問這一支，差異用參數表達：
  //   signals      NS.SITE_HIDDEN_SIGNALS 其中一組（標題／作者類用 HEADING：含 sr-only 與
  //                visibility:collapse；一般元素用 TEXT＝display＋visibility；只認 display 用 DISPLAY）
  //   stop         往上看到這個祖先為止（沒給＝到頂）；includeStop＝stop 自己也看
  // JRead 自己藏的（data-jread-hidden，同一段範圍內）也算沒畫出來。
  // 這條驗：祖先鏈上的樣式藏法。不驗：尺寸、是否被別的元素蓋住、是否在畫面外。
  function isRenderedInChain(el, signals, stop, includeStop) {
    if (!el || !el.closest) return false;
    const own = el.closest('[data-jread-hidden="1"]');
    if (own && (!stop || (own === stop ? !!includeStop : stop.contains(own)))) return false;
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    return !NS.isSiteHiddenInChain(el, signals || NS.SITE_HIDDEN_SIGNALS.TEXT,
      { stop: stop || null, includeStop: !!includeStop, win: win || undefined });
  }

  // v1.8.6：第一層（class/id title token）整層落空時的第二層候選來源。
  //
  // 場景（Jimmy 2026-09-03 回報 `mdc.idv.tw/mdc/navy/usanavy/E-Aegis-land_base.htm`）：
  // FrontPage / 純手寫 HTML 的老頁面**整頁沒有任何 class 或 id**，標題就是
  // `<font><p align="center"><b>岸基神盾系統</b></p></font>`，五條既有 title
  // path 全 miss（前四條要 heading tag，第五條要 class/id 帶 title token）。
  //
  // 判定基礎換人、不是把第一層放寬（新層 guard 不共用前層盲點）：第一層用
  // class token 當入口、文字只要求是 document.title 的**子字串**；本層沒有
  // class 可用，改要求文字與 document.title（或去站名尾綴版）**完全相等**
  // ——這是比子字串嚴得多的語意訊號，單獨成立即足夠。其餘結構 gate（articleEl
  // 外、非 heading、leaf-ish、DOM order 在主文之前、唯一）與第一層相同。
  //
  // 巢套候選收斂：老式版型的 `<font>` / `<p>` / `<b>` 三層文字都等於標題，
  // 三個都會命中「完全相等」。取最內層（不含其他候選者）後才要求唯一——
  // 否則「多個候選 → 放棄」的保險會被自己的祖先鏈觸發、永遠不命中。
  //
  // 本層驗到與沒驗到的訊號層次（工作流原則 3）：只涵蓋**原文頁**。翻譯擴充
  // 改寫可見文字後 document.title 不跟著翻（v1.7.56 教訓），完全相等必然
  // miss → 翻譯頁本層 no-op 降級（無標題，與修法前相同、非回歸）。第一層的
  // 翻譯路徑靠 class token 收斂候選才敢吃純結構訊號；無 class 頁面上「唯一
  // leaf-ish 短文字」會把導覽列與圖說一併算進來，寧可不猜也不注入錯標題。
  function findExactDocTitleCarrier(articleEl) {
    const docT = normTitle(document.title || '');
    const docTStripped = NS && NS.stripSiteSuffix
      ? normTitle(NS.stripSiteSuffix(document.title || '')) : '';
    if (!docT || titleTextWeight(docT) < 5) return null;
    const hits = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (articleEl.contains(el)) continue;
      if (/^H[1-6]$/.test(el.tagName)) continue; // heading 由既有 path 負責
      if (el.children.length > 2) continue;      // 便宜粗篩，避免對大 wrapper 讀 textContent
      if (descendantCountExceeds(el, 2)) continue; // leaf-ish（同第一層語意）
      if (!(articleEl.compareDocumentPosition(el) & 2 /* PRECEDING */)) continue;
      const t = normTitle(el.textContent || '');
      if (!t || t.length > OUTSIDE_TITLE_CARRIER_TEXT_MAX) continue;
      if (t !== docT && !(docTStripped && t === docTStripped)) continue;
      // review 批 7：newtalk 舊版的 `a.logo`（logo 圖 + display:none 的 SEO h1）
      // 文字「完全等於」標題，但那段文字畫面上根本不存在——選它會擋掉卡內
      // 真正可見的標題載體被 detector 升成 h1（結果：大標 + 一行小字重複標題）。
      if (carrierTextIsSiteHidden(el)) continue;
      hits.push(el);
    }
    const innermost = hits.filter(el => !hits.some(o => o !== el && el.contains(o)));
    if (innermost.length !== 1) return null;
    const el = innermost[0];
    return { el, text: normTitle(el.textContent || ''), inDocTitle: true };
  }

  // v2.5.21：翻譯頁的「沒有 class 的粗體標題載體」。
  //
  // 場景（語料庫 danluu.com，2026-11-18 逐頁看截圖發現）：整頁沒有任何 heading，
  // 標題是 `<header><strong>標題</strong> | <a>Patreon</a><hr></header>`，主文在
  // 後面的 `<main>`。原文頁靠第二層（文字完全等於 document.title）認出來；翻譯後
  // 可見文字變成譯文、document.title 不跟著翻，文字比對落空 → 卡片沒有標題。
  //
  // 譯文無法跟任何 meta 對照，只能吃結構訊號，所以條件收得很緊、而且只在翻譯頁
  // 且前兩層都落空時才跑：
  //   1. 粗體載體（<strong> / <b>，或 computed font-weight >= 600）、leaf-ish、
  //      文字量在標題區間、DOM order 在主文前
  //   2. 不是連結或控制項，也不在導覽 / 表單裡（站名 logo 與選單項多半是連結）
  //   3. 文字沒被站方藏起來
  //   4. 這樣的候選全頁**唯一**——兩個以上就不猜
  // 語料庫 168 份普查：原文頁上本規則與第二層選到同一個元素（danluu）；其餘頁面
  // 候選數是 0 或 >= 2（pudding 16、stratechery 2），全部 no-op。
  // 選錯的代價是把頁首一段粗體字當成標題，所以寧可漏、不放寬唯一性。
  const TRANSLATED_BOLD_CARRIER_EXCLUDE_SEL =
    'a, button, nav, form, label, select, [role="navigation"], [role="button"], [role="menu"]';
  function findTranslatedBoldTitleCarrier(articleEl) {
    const hits = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (articleEl.contains(el) || el.contains(articleEl)) continue;
      if (/^H[1-6]$/.test(el.tagName)) continue; // heading 由既有 path 負責
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION)$/.test(el.tagName)) continue;
      if (el.children.length > 2) continue;
      if (descendantCountExceeds(el, 2)) continue;
      if (!(articleEl.compareDocumentPosition(el) & 2 /* PRECEDING */)) continue;
      if (el.closest('[data-jread-title-clone]')) continue;
      const t = normTitle(el.textContent || '');
      if (!t || t.length > OUTSIDE_TITLE_CARRIER_TEXT_MAX || titleTextWeight(t) < 5) continue;
      if (el.closest(TRANSLATED_BOLD_CARRIER_EXCLUDE_SEL)) continue;
      if (el.querySelector('a, button')) continue;
      let bold = el.tagName === 'STRONG' || el.tagName === 'B';
      if (!bold) {
        let cs = null;
        try { cs = getComputedStyle(el); } catch (_) { cs = null; }
        bold = !!cs && parseInt(cs.fontWeight, 10) >= 600;
      }
      if (!bold) continue;
      if (carrierTextIsSiteHidden(el)) continue;
      hits.push(el);
    }
    const innermost = hits.filter(el => !hits.some(o => o !== el && el.contains(o)));
    if (innermost.length !== 1) return null;
    const el = innermost[0];
    return { el, text: normTitle(el.textContent || ''), inDocTitle: false };
  }

  // 標題載體所在「meta 列」內的日期文字。通則：把標題寫成非 heading 的版型
  // 通常把發佈時間排在同一列容器（table row / header bar），該容器的文字量
  // ≈ 標題長度（只多出日期這類短 meta）。爬到「最外層仍不含 articleEl」的祖先
  // 當列容器，文字量超過標題 + 80 字就不是 meta 列（是整個頁首 / sidebar），
  // 放棄取日期——寧可只有標題，不把雜訊當 byline。
  function findTitleRowDateText(carrier, articleEl, titleText) {
    let block = carrier;
    while (block.parentElement && block.parentElement !== document.body &&
           block.parentElement !== document.documentElement &&
           !block.parentElement.contains(articleEl)) {
      block = block.parentElement;
    }
    if (block === carrier) return ''; // 標題載體自己就是最外層，沒有同列 meta
    if (norm(block.textContent || '').length > titleText.length + 80) return '';
    for (const el of block.querySelectorAll('*')) {
      if (el === carrier || el.contains(carrier)) continue;
      if (descendantCountExceeds(el, 1)) continue; // leaf-ish
      const t = norm(el.textContent || '');
      if (!t || t.length > 60) continue;
      if (!ARTICLE_META_RE.test(t)) continue;
      return t;
    }
    return '';
  }

  // ---- 標題前導雜訊：主文標題之前的兄弟分支一律視為雜訊 -------------------
  // v0.8.51：結構性通則——閱讀模式的版面契約是「主文標題是 reader card 第一
  // 個內容」，正文從標題開始；任何排在標題前的內容（kicker / 會員徽章 / 分類
  // 標籤 / 工具列）都不是正文，hide。
  //
  // 實證場景：Medium 付費牆文章的「Member-only story」徽章 <p> 住在無 class
  // 的 <div>、是 h1 容器的前一個兄弟。class 全 emotion hash（keyword 軌不可
  // 行）、文字隨 UI 語系 / 翻譯擴充變動（會員限定故事 / 會員專屬內容——
  // Shinkansen 每輪譯文不同），文字軌也不穩；只有「位於標題前」這個結構訊號
  // 跨站穩定。Medium 舊版徽章包在 role="tooltip"（hideDialogs 清掉），改版
  // 後變裸 <p>，原規則 miss——本條補上位置語意這層。
  //
  // anchor 選 articleEl 內第一個可見 h1。不靠 og:title strict 比對——翻譯
  // 擴充翻過 body h1 後 strict eq 必 fail；也不靠 title class token——
  // emotion hash class 無語意。兩段式：優先取 rect 已 layout 可見者，全部
  // rect 0×0（jsdom 無 layout engine / 尚未 layout）時退回第一個 computed
  // style 可見者，兩端行為一致。
  //
  // guard 組防誤殺（每條都對齊既有產品決策，非新發明）：
  //   - wrapperContainsMainContentP：分支含主文長段落 → 不動（標題在文章
  //     中段的異常結構，寧可殘留不誤殺正文）
  //   - hasUnhiddenContentMedia / video|audio|iframe 存在：分支含內容媒體
  //     → 不動（pre-title hero 圖 / Substack podcast 播放器）。tag 存在
  //     判定是 jsdom-safe 補充：播放器類內容在 rect 未 layout 時也要保護
  //   - <time> 後代：文首 byline / 日期 meta（v0.7.96 udn 決策同源）
  //   - heading（h1-h6）後代：條件 D heading guard 同源（TL;DR 類段落
  //     導引），含 heading 的分支交給 hideInsideArticleByHeadingText 的
  //     文字軌判定，本條不越權
  //   - byline 文字訊號：BYLINE_TEXT_RE / 相對時間戳 + textLen <=
  //     BYLINE_MAX_TEXT_LEN（v0.8.48 upmedia 決策同源——BBC 類「3 days
  //     ago + 作者」byline row 不用 <time> tag）
  function preTitleBranchIsProtected(sib) {
    if (wrapperContainsMainContentP(sib)) return true;
    // v1.7.6：tag 保護清單補 <picture>——NYT full-bleed hero 媒體層（含
    // <picture> 的 absolute 層）DOM 序在標題塊之前，真實 Chrome 靠下面
    // hasUnhiddenContentMedia 的 rect 軌豁免，但 jsdom / lazy 未載入時
    // rect 全 0、rect 軌失效 → hero 整層被當 pre-title 雜訊誤殺。
    // <picture> 是響應式「內容圖」的慣例載體（裝飾 icon / 徽章用 img/svg、
    // 不包 picture），tag 存在即是內容媒體訊號，與 video/audio/iframe
    // 同款 jsdom-safe 補充；寧殘留不誤殺（本規則既定原則）。
    if (sib.querySelector && sib.querySelector('picture, video, audio, iframe, h1, h2, h3, h4, h5, h6, time')) return true;
    if (hasUnhiddenContentMedia(sib)) return true;
    const text = norm(visibleRenderedText(sib));
    if (text.length > 0 && text.length <= BYLINE_MAX_TEXT_LEN &&
        (bylineTextProtects(text) || foldZhVariants(text).match(RELATIVE_TIME_RE))) return true;
    // v2.2.20：翻譯把 <time> 攤平成純文字（dev.to「Posted on Jan 6」→「發表於 1 月 6 日」），
    // 上面的 time tag 保護失效、譯文日期沒有年份。原本這裡另寫一條 inline regex；
    // review A-03(b) 起「發表於」與無年份月日併進 BYLINE_TEXT_WEAK_RE，由上一條接住
    // v1.5.6 byline 作者 chip 保護：含「作者個人頁連結」的短分支＝置於標題上方的
    // 作者署名（techcrunch 把 authors-list 放在 h1 之前，裸作者名「Anthony Ha」
    // 無 by 前綴/日期 → BYLINE_TEXT_RE 漏抓被當 pre-title 雜訊砍）。與條件 A /
    // button cluster 的 clusterContainsAuthorProfileLink 保護同源、跨 rule 一致。
    if (text.length <= BYLINE_MAX_TEXT_LEN && clusterContainsAuthorProfileLink(sib)) return true;
    return false;
  }

  function findFirstVisibleH1(articleEl) {
    let fallback = null;
    for (const h of articleEl.querySelectorAll('h1')) {
      if (h.closest('[data-jread-hidden="1"]')) continue;
      let cs;
      try { cs = window.getComputedStyle(h); } catch (_) { continue; }
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (!fallback) fallback = h;
      const r = h.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return h;
    }
    return fallback;
  }

  // 2026-10-07 review 批 4 收尾：pre-title 兩條規則的 anchor 單一資料源。
  // 原本只認 articleEl 內第一個可見 h1——整頁零 h1、標題是 h2 的頁（商周
  // campaign 頁，v1.9.8 案例）在 detector 升到含標題 h2 的 LCA 後（批 4
  // C-6/A-29 空白無關比對修法），卡內有標題但 anchor 拿不到 → 標題前的
  // 站方 logo section（100×56 顯示 / natural 1095 的裸 img）整塊殘留在卡頂。
  // 回落順序：
  //   1. 第一個可見 h1（原行為，含注入的 data-jread-injected-title）
  //   2. detector promote 實際命中的 titleHead（opts.promotedTitleHead，跨
  //      tag h1-h4）——與 narrowPromotedSiblings / sidebar-columns 共用同一份
  //      「這是主標」判定，不另立 h2 比對；必須在 articleEl 內且未被 hide
  // 「標題前皆雜訊」的前提由 mainContentPrecedesAnchor 守，anchor 來源不影響。
  function findPreTitleAnchor(articleEl, titleHead) {
    const h1 = findFirstVisibleH1(articleEl);
    if (h1) return h1;
    if (!titleHead || !articleEl.contains(titleHead) || titleHead === articleEl) return null;
    if (titleHead.closest && titleHead.closest('[data-jread-hidden="1"]')) return null;
    let cs;
    try { cs = window.getComputedStyle(titleHead); } catch (_) { return null; }
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    return titleHead;
  }

  // anchor h1 之前（DOM order）是否已有主文長段落。有 → 這個 h1 不是領頭標題
  // 而是文章中段的章節標題，pre-title 規則的「標題前皆雜訊」前提不成立。
  // 門檻沿用 wrapperContainsMainContentP（單一 p >= 100 / 累計 >= 300）。
  function mainContentPrecedesAnchor(articleEl, anchor) {
    let acc = 0;
    for (const el of articleEl.querySelectorAll('p, li')) {
      // 只看 DOM order 在 anchor 之前者
      if (!(anchor.compareDocumentPosition(el) & 2 /* PRECEDING */)) continue;
      if (el.closest('[data-jread-hidden="1"]')) continue;
      const tl = mainTextLen(norm(el.textContent));
      if (tl >= 100) return true;
      acc += tl;
      if (acc >= 300) return true;
    }
    return false;
  }

  function hideInsideArticlePreTitleNoise(articleEl, hidden, titleHead) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const anchor = findPreTitleAnchor(articleEl, titleHead);
    if (!anchor) return;
    // v0.8.168：anchor h1 前已有主文長段落 → 它是章節標題不是領頭標題，整條中止。
    // 真實場景：Miniflux/RSS reader 把 feed body 當 articleEl，文章真標題在 feed
    // 容器外（Miniflux 自己的 .entry-title），feed body 內第一個 h1 是中段章節標
    // 題；原本把它當標題、誤殺前面 byline + 開頭兩三段正文（502 chars 全沒）。
    if (mainContentPrecedesAnchor(articleEl, anchor)) return;
    // 從 anchor 往 articleEl 爬，每一層的 preceding sibling 都在「標題前」
    let chainNode = anchor;
    while (chainNode && chainNode !== articleEl) {
      let sib = chainNode.previousElementSibling;
      while (sib) {
        if (!(sib.dataset && sib.dataset.jreadHidden === '1') &&
            !preTitleBranchIsProtected(sib)) {
          hide(sib, hidden);
        }
        sib = sib.previousElementSibling;
      }
      chainNode = chainNode.parentElement;
    }
  }

  // ---- 標題前的裝飾性縮小圖（section badge / topic icon）----------------------
  // 對應 bug（washingtonpost Opinion 文章，Jimmy 2026-06-16 截圖回報「燈泡是
  // 雜訊請清除」）：Opinion 區的橘底電燈泡 badge 是裸 <img>，原站 HTML
  // width=160 height=160、CSS 顯示 56×56，但來源檔 naturalWidth/Height=1200——
  // 作者把大來源圖「顯示縮小」成標題上方的版面裝飾。
  //
  // 為什麼 hideInsideArticlePreTitleNoise 漏掉它：那條的 preTitleBranchIsProtected
  // 把「含未隱藏 content media 的分支」整支保護住（避免誤殺 pre-title hero 圖）。
  // badge rect 56 > ICON_MEDIA_MAX(32)、imgIsContentMedia 又因 rect > 5 判 true →
  // 整個 kxYKtF 分支被當「含 hero」保護。但該分支同時含 Opinion / Editorial Board
  // kicker（section + 作者），整支 hide 會誤殺 byline——所以不能放寬 branch guard，
  // 必須「只清那張裝飾 img、保留 kicker」。
  //
  // 結構訊號（非站點特判，硬規則 3）：位於第一個 h1 之前（document order）、
  // 非 <a> 包（icon-link 結構另有保留語意）、顯示尺寸兩維皆 <= DECOR_MAX 但
  // 來源 naturalWidth 明顯更大（>= 1.5×，作者刻意縮小 = 裝飾 badge，不是被縮放
  // 的內容照片）。顯示尺寸 rect 可信用 rect、否則退回 width/height 屬性；兩者都
  // 拿不到（未載入又無屬性）= 不確定 → 不動（保守，寧可殘留不誤殺真 hero）。
  // 真 pre-title hero（顯示 >= 200px）與 natural ≈ displayed 的真小圖都不命中。
  // 放在 hideInsideArticlePreTitleNoise **之後**呼叫：讓該 walker 先靠 badge
  // （此刻仍未隱藏）保護住 kxYKtF 分支、不誤殺 kicker，再由本條單獨清掉 img。
  const PRE_TITLE_DECOR_MAX = 200;
  function imgIsDownscaledPreTitleDecor(img) {
    let dispW = 0;
    let dispH = 0;
    const r = img.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      dispW = r.width;
      dispH = r.height;
    } else {
      dispW = parseFloat(img.getAttribute('width')) || 0;
      dispH = parseFloat(img.getAttribute('height')) || 0;
    }
    if (dispW <= 0 || dispH <= 0) return false;
    if (dispW > PRE_TITLE_DECOR_MAX || dispH > PRE_TITLE_DECOR_MAX) return false;
    const nat = img.naturalWidth || 0;
    // v1.7.42：1.5× → 2.5×。retina 時代內容小圖普遍出 2× 資源（displayed 100 /
    // natural 200 = 2.0×），1.5× 門檻對它們幾乎恆真、失去「作者刻意縮小 = 裝飾」
    // 的鑑別力。2.5× 排除標準 2× retina 圖；真裝飾 badge 縮幅遠大於此（washingtonpost
    // 案例 1200/56 ≈ 21×）不受影響。寧可殘留不誤殺（與本函式保守原則一致）。
    return nat > dispW * 2.5;
  }

  function hidePreTitleDecorativeImages(articleEl, hidden, titleHead) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const anchor = findPreTitleAnchor(articleEl, titleHead);
    if (!anchor) return;
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      if (img.closest && img.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(img)) continue;
      if (img.closest('a')) continue; // icon-link 結構保留
      // 只處理 document order 在標題之前者（DOCUMENT_POSITION_PRECEDING = 2）
      if (!(anchor.compareDocumentPosition(img) & 2)) continue;
      if (!imgIsDownscaledPreTitleDecor(img)) continue;
      hide(img, hidden);
    }
  }

  // ---- overwide img promote：把超寬容器內的大圖拉進 article flow ----------
  // Swiper / carousel JS library 把 slide 寬設為 viewport 寬。reader card
  // 縮窄後 CSS max-width:100% 相對超寬 parent 無效，Swiper runtime 會
  // re-apply display:flex 阻止 flex collapse。
  // 修法：找 articleEl 內 rendered width > card width 120% 的 img，clone
  // 一份 bare <img> 直接 insertBefore 原容器，hide 原容器。clone 在 article
  // normal flow 中吃 styler 的 max-width:100% = card content width，自然
  // 等比縮放。restore() 時 removeChild clone + unhide 原容器。
  // v1.6.28：多 carousel 支援——v0.7.203 原版處理完第一個命中就 break（當時
  // 情境只有 yamatomichi 單一 hero Swiper、無註解說明），同頁第二個獨立
  // carousel 不處理、繼續超寬破版。改為計數上限 OVERWIDE_PROMOTE_MAX：
  // 保留原 break 的爆炸半徑保守精神（誤判簽名時最多藏 N 個分支、不會整頁
  // 連環藏），又接得到多 carousel。同一 carousel 內其餘 img 由迴圈開頭的
  // closest('[data-jread-hidden]') guard 自動略過，不會重複 promote。
  const OVERWIDE_PROMOTE_MAX = 5;
  // v1.7.27 爆炸半徑 guard：hide 目標（articleEl direct child）含大量文字＝主文
  // wrapper，絕不可 hide。門檻 300 chars——carousel 殼的 slide caption 遠低於此、
  // 主文 wrapper 遠高於此（agentm 實測 6050）。
  const OVERWIDE_HIDE_TEXT_MAX = 300;
  function promoteOverwideImages(articleEl, hidden) {
    if (!articleEl) return;
    // clean() 時 styler 尚未 apply card CSS，不能靠 getBoundingClientRect
    // 判斷超寬。改用結構特徵：ancestor 有 JS 設的 inline width > 720px
    // （Swiper 等 library 慣例 pattern）。
    const MAX_CARD = 720;
    let promoted = 0;
    const defused = new Set();
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      if (img.closest && img.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(img)) continue;
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      if (natW < 400 || natH < 200) continue;
      // 檢查 ancestor chain：是否有 inline width > MAX_CARD 的 ancestor
      let overwideAncestor = null;
      let cur = img.parentElement;
      while (cur && cur !== articleEl) {
        const inlineW = cur.style && cur.style.width;
        if (inlineW) {
          const px = parseFloat(inlineW);
          if (px > MAX_CARD) { overwideAncestor = cur; break; }
        }
        cur = cur.parentElement;
      }
      if (!overwideAncestor) continue;
      // 找 articleEl 的 direct child 作為 hide 目標
      let container = overwideAncestor;
      while (container && container !== articleEl &&
             container.parentElement !== articleEl) {
        container = container.parentElement;
      }
      if (!container || container === articleEl) continue;
      // v1.7.27：hide 目標升層到 direct child 後，若該 child 含大量文字＝它是
      // 主文 wrapper 而非 carousel 殼（WordPress classic editor 的
      // `.wp-caption[style="width: <圖寬+10>px"]` 就住在主文 flow 內，整篇內文
      // 常在 articleEl 唯一的 direct child 裡——hide 它等於藏掉整篇文章；
      // news.agentm.tw 實案）。此時不 promote 不 hide，改「拆彈」：中和
      // overwideAncestor 的 inline width，讓 img 回歸 max-width:100% 正常縮放。
      // 同一 ancestor 只中和一次；styler 端 reset 走統一 __styleResets 還原。
      if (norm(container.textContent).length >= OVERWIDE_HIDE_TEXT_MAX) {
        if (!defused.has(overwideAncestor)) {
          defused.add(overwideAncestor);
          addStyleResets(hidden, [{
            el: overwideAncestor,
            prev: snapshotStyles(overwideAncestor, ['width', 'max-width']),
          }]);
          applyImportant(overwideAncestor, { 'width': 'auto', 'max-width': '100%' });
        }
        continue;
      }
      const clone = img.cloneNode(false);
      clone.setAttribute('data-jread-promoted-img', '1');
      clone.removeAttribute('style');
      clone.style.setProperty('display', 'block', 'important');
      clone.style.setProperty('max-width', '100%', 'important');
      clone.style.setProperty('height', 'auto', 'important');
      clone.style.setProperty('margin', '0 auto 24px', 'important');
      container.parentElement.insertBefore(clone, container);
      hide(container, hidden);
      if (Array.isArray(hidden)) {
        hidden.push({ el: clone, __promotedImg: true });
      }
      promoted++;
      if (promoted >= OVERWIDE_PROMOTE_MAX) break;
    }
  }

  // ---- promote+narrow 聯動：sibling chrome 全清 ------------------------
  //
  // 場景：detector heuristic 選到深層 content container（例：ebc 的
  // `article_content`，DOM 4-5 層深），promoteForTitle 爬多 hops 升到含
  // h1 的共同祖先（例：`#main_content`）。從 promotedFrom 沿祖先鏈到
  // articleEl 的每一層、除 content 分支外的 sibling 都是 page-level
  // chrome（ebc: 相關新聞 article_relevant、聽新聞 article_controls、
  // 更多 link、article_cover 圖片 overlay、share_box 分享列 etc.），
  // 都不該留在 scope 內。
  //
  // 演算法（與 `hideAncestorSiblings` 方向相反——那條從 articleEl 往 body
  // 走、這條從 promotedFrom 往 articleEl 走）：
  //   cur = promotedFrom
  //   while cur !== articleEl:
  //     parent = cur.parentElement
  //     for sib of parent.children:
  //       if sib === cur: 保留 (content 分支)
  //       if sib 含 h1: 保留 (h1 分支)
  //       else: hide
  //     cur = parent
  //
  // 不動深層後代（各 rule 由 hideInsideArticle* 處理）。isInPreserved
  // 保護仍生效（figure/figcaption/blockquote/summary 內部不動）。
  //
  // 元素是否含主文級「非段落內容」（程式碼塊 / 資料表）。docs / wiki 站的主要
  // 內容常以程式碼塊或資料表呈現、不一定有長 <p>；且常做成 web component
  // （內容在 shadow DOM，light DOM 的 innerText / <pre> 查不到）→ 多條「低文字 /
  // 空殼 / sidebar」heuristic（narrowPromotedSiblings / hideInsideArticleEmptySpacers
  // / hideInsideArticleSidebarColumns）共同誤殺。此 helper 供三者共用 guard（單一
  // 資料源，CLAUDE.md 硬規則 5），只放行、不新增 hide，誤判風險僅止於「少清」。
  // v1.7.69：三個掃描一律「self + 後代」。querySelectorAll 只回後代，故元素
  // **自己就是**那塊內容時（sibling 直接是 <table class="infobox"> / 直接是
  // <pre> / 直接是 <mdn-compat-table-lazy>）整條 guard 落空。
  // en.wikipedia《Regret》實案：infobox 是 <section> 的 direct child（textLen
  // 380 / ld 0.57）→ sidebar 條件 A（sib < main×10% 且 ld > 0.5）命中，整張
  // 資訊表消失。呼叫端傳進來的一定是「候選 sibling / 候選容器」本身，self 未
  // 納入純屬掃描寫法的盲點，不是刻意的語意。
  function _selfAndDescendants(el, sel) {
    const out = (el.matches && el.matches(sel)) ? [el] : [];
    // 2026-10-07 review C-10：不 spread（巨子樹 RangeError，見 NS.selfAndDescendants）
    if (el.querySelectorAll) for (const d of el.querySelectorAll(sel)) out.push(d);
    return out;
  }

  // v2.2.17：元素是否含「散文條列」——參考文獻 / 正文條列這類文字主體在連結外的
  // 清單。與推薦清單的結構差異：推薦 li 的文字主體是 <a> 標題（連結占比高）且常帶
  // 縮圖；引用條目是長段純文字、連結（View Article / PubMed）只占小部分。條件：
  // 直接子 li ≥ 3、li 扣掉 <a> 文字的平均長度 ≥ 60、整份清單連結文字占比 < 0.4、
  // 清單內無 img / picture、過半條目不以連結開頭（「標題連結 + 長描述」的 udn 型
  // 推薦卡連結占比可能 < 0.4，靠這條擋）。PLOS 實測：平均 ~220、占比 0.14。
  // 只放行、不新增 hide。
  function hasProseListContent(el) {
    if (!el || !el.querySelectorAll) return false;
    for (const list of _selfAndDescendants(el, 'ol, ul')) {
      if (list.querySelector('img, picture')) continue;
      const items = Array.from(list.children).filter(c => c.tagName === 'LI');
      if (items.length < 3) continue;
      let total = 0, linkText = 0, linkLed = 0;
      for (const li of items) {
        // v2.5.26：字數改 CJK 權重（raw 長度門檻家族）。cnbc「Key Points」三條重點
        // 原文平均 124 字過門檻，譯成中文後平均 38 字不過——整塊重點只在翻譯輪被
        // narrow 當成頁面外殼清掉。權重下譯文約 70，與原文同側；拉丁文字權重＝raw，
        // 原文頁結果不變（語料庫普查：17 頁 26 份清單由不過變過，沒有反向的）
        const t = NS.cjkWeightedLen(norm(li.textContent));
        // 以連結開頭的條目＝「標題連結 + 描述」推薦卡（udn 型），不是引用條目。
        // 判準住 _isLinkLedItem 一份（2026-11-15 review A-11；nonLinkProseWeight 同用）
        if (_isLinkLedItem(li)) linkLed++;
        let a = 0;
        for (const link of li.querySelectorAll('a')) a += NS.cjkWeightedLen(norm(link.textContent));
        total += t;
        linkText += a;
      }
      if (!total) continue;
      if (linkLed * 2 >= items.length) continue;
      if ((total - linkText) / items.length >= 60 && linkText / total < 0.4) return true;
    }
    return false;
  }

  // v2.5.50：元素含「文中引用指到的註腳清單」——清單條目自己有 id，主文裡（清單以外）
  // 有頁內連結 `<a href="#那個id">` 指過來（[1] [2] 這類註腳）。wikiHow 原文「References」
  // 整節是 narrow 的一個兄弟：標題＋9 條幾乎只有網址的條目，連結佔比高、hasProseListContent
  // 不認，被當頁面外殼藏掉，內文註腳 [1]–[11] 指向不存在的清單（翻譯後條目夾了譯文才留著）。
  // 推薦區、側欄連結清單不會被內文用頁內連結引用——這是翻譯無關、不看字樣的結構訊號。
  // 條件：直接子 li ≥ 3、至少一半的 li 被主文內清單以外的頁內連結指到。只放行、不新增 hide
  // （語料庫普查：narrow 藏掉的元素裡只有 wikiHow 這一節命中）
  const CITED_NOTE_MIN_ITEMS = 3;
  function hasCitedNoteList(el, articleEl) {
    if (!el || !el.querySelectorAll || !articleEl) return false;
    const lists = [];
    if (el.matches && el.matches('ol, ul')) lists.push(el);
    for (const l of el.querySelectorAll('ol, ul')) lists.push(l);
    for (const list of lists) {
      const items = Array.from(list.children).filter(c => c.tagName === 'LI');
      if (items.length < CITED_NOTE_MIN_ITEMS) continue;
      let cited = 0;
      for (const li of items) {
        if (!li.id) continue;
        let refs;
        try { refs = articleEl.querySelectorAll('a[href="#' + cssEscapeId(li.id) + '"]'); } catch (_) { continue; }
        for (const a of refs) {
          if (!list.contains(a)) { cited++; break; }
        }
      }
      if (cited >= CITED_NOTE_MIN_ITEMS && cited * 2 >= items.length) return true;
    }
    return false;
  }
  function cssEscapeId(id) {
    if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(id);
    return String(id).replace(/["\\]/g, '\\$&');
  }

  // v2.2.18：元素「畫面上看得到、且不在排除子樹內」的文字量（CJK 權重）。真瀏覽器
  // 用 innerText（自動排除 display:none 子樹與 script / style）；jsdom 沒有
  // innerText，退回逐 text node 累計，跳過 script / style / noscript / template 與
  // computed display:none / visibility:hidden 的子樹。排除子樹（預設只有 <a>）的
  // 文字同法扣除。供「這塊是不是主文級內容」的文字量 guard 共用（wikiHow 步驟文字
  // 在 ol > li > div.step、沒有 <p>，各條以 <p> 為主文證據的 guard 全 miss）。
  const PROSE_SKIP_TAGS = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/;
  // display:contents 且祖先鏈沒有 display:none＝自己沒有 box、內容照常渲染
  function isRenderedBoxlessContents(el) {
    let cs = null;
    try { cs = window.getComputedStyle ? window.getComputedStyle(el) : null; } catch (_) { cs = null; }
    if (!cs || cs.display !== 'contents') return false;
    return !NS.isSiteHiddenInChain(el, NS.SITE_HIDDEN_SIGNALS.DISPLAY);
  }
  function _visibleTextOf(el) {
    if (typeof el.innerText === 'string') {
      // 規範：沒在渲染的元素（display:none 子樹內）innerText 直接回傳 textContent，
      // 連 script / JSON-LD 都算進來（wikiHow 收合的影片段實測 1.3K 全是 JSON-LD）
      // 2026-11-15 review 批 5 A-04：display:contents 的元素自己沒有 box（rect 恆為 0）
      // 但子孫照常顯示，不能當「沒在渲染」——主文包在這種 wrapper 裡時文字量被算成
      // 0，narrow 的平級主文 guard 失效、整塊被藏；排除子樹（連結）是 contents 時
      // 連結文字沒被扣掉。祖先鏈有 display:none 才是真的沒在渲染。
      if (el.getClientRects && el.getClientRects().length === 0 && !isRenderedBoxlessContents(el)) return '';
      return el.innerText;
    }
    // jsdom 分支：走訪本體在 NS.visibleText（2026-11-15 review 批 5 A-04）。只檢查
    // 後代、不檢查 el 自身；沒有 defaultView 時不做隱藏判定
    const win = el.ownerDocument && el.ownerDocument.defaultView;
    return NS.visibleText(el, {
      signals: (win && win.getComputedStyle) ? NS.SITE_HIDDEN_SIGNALS.TEXT : NS.SITE_HIDDEN_SIGNALS.NONE,
      win, skipTagRe: PROSE_SKIP_TAGS, sep: ' ',
    });
  }
  // 以連結開頭的清單項＝「標題連結 + 描述」推薦卡。hasProseListContent 與
  // nonLinkProseWeight 共用這一份（review A-11：原本前者另抄一份 inline）
  function _isLinkLedItem(li) {
    const first = li.querySelector('a');
    if (!first) return false;
    const ft = norm(first.textContent);
    return ft.length > 0 && norm(li.textContent).indexOf(ft) === 0;
  }
  function nonLinkProseWeight(el, excludeSel) {
    if (!el || el.nodeType !== 1 || PROSE_SKIP_TAGS.test(el.tagName)) return 0;
    let total = NS.cjkWeightedLen(norm(_visibleTextOf(el)));
    if (!total || !el.querySelectorAll) return total;
    const sel = excludeSel || 'a';
    const excluded = new Set();
    for (const x of el.querySelectorAll(sel)) {
      // 清單項只排除「推薦卡式」：以連結開頭（標題連結 + 描述），或帶連結縮圖的無序
      // 清單項（相關新聞 = 縮圖連結 + 描述）。<ol> 有序清單的步驟（wikiHow 每步也帶
      // 連結圖）與純文字條列（Tips）留著算
      if (x.tagName === 'LI' && !_isLinkLedItem(x) &&
          !((!x.parentElement || x.parentElement.tagName !== 'OL') &&
            x.querySelector('a img, a picture'))) continue;
      // 巢狀排除子樹只扣最外層（querySelectorAll 是文件順序，祖先先出現）
      let nested = false;
      for (let p = x.parentElement; p && p !== el; p = p.parentElement) {
        if (excluded.has(p)) { nested = true; break; }
      }
      if (nested) continue;
      excluded.add(x);
      total -= NS.cjkWeightedLen(norm(_visibleTextOf(x)));
    }
    return Math.max(0, total);
  }
  // narrow 平級段落 guard 排除的子樹：連結、推薦卡式清單項（見 nonLinkProseWeight
  // 內的 LI 判準）、導覽 / 附屬地標、前面規則已藏的區塊——這些地方的文字不是
  // 「主文段落」的證據（推薦卡的長摘要是非連結文字，不排除會讓相關新聞清單被當
  // 平級主文保留；與主文長段 guard「li 內的 p 不算」同一精神）
  const NARROW_PEER_EXCLUDE_SEL = 'a, li, nav, aside, [role="navigation"], [data-jread-hidden="1"]';
  // narrow 的文字量 guard：兄弟的非連結文字達 promote 起點的 40%（下限 200）＝
  // 與起點同量級的平級主文段落，detector 只選中其中一段。門檻隨起點縮放——
  // detector 選對主文時起點動輒數千，門檻跟著變大、行為不變；只有選窄時才放行。
  // wikiHow 實測（cleaner 當下 innerText 權重）：原文輪起點 Tips ~600、步驟區上萬；
  // 翻譯輪起點 steps_3 1054、其餘方法段 783–863、Tips 444；真 chrome（相關文章 /
  // 參考資料 / 評分列）0–174。
  const NARROW_PEER_MIN_PROSE = 200;
  const NARROW_PEER_PROSE_RATIO = 0.4;

  // v2.5.23：子樹裡有沒有「有內容的程式碼區塊」——<pre> 而且文字夠長（排除空的
  // 佔位 pre）、不在 <a> 裡、不在已被藏掉的子樹裡。給「這塊是不是雜訊卡」類規則當
  // 主文訊號用（與長 <p> 同級）。比 hasCodeOrDataTableContent 窄：不認表格與
  // web component，只回答程式碼
  const CODE_BLOCK_MIN_TEXT = 20;
  function containsCodeBlock(el) {
    if (!el || !el.querySelectorAll) return false;
    for (const pre of _selfAndDescendants(el, 'pre')) {
      if (pre.closest && (pre.closest('a') || pre.closest('[data-jread-hidden="1"]'))) continue;
      if (norm(pre.textContent).length >= CODE_BLOCK_MIN_TEXT) return true;
    }
    return false;
  }

  function hasCodeOrDataTableContent(el) {
    if (!el || !el.querySelectorAll) return false;
    // light DOM 程式碼塊（排除被 <a> 包的——理論上極罕見、保險）
    for (const pre of _selfAndDescendants(el, 'pre')) {
      if (!pre.closest || !pre.closest('a')) return true;
    }
    // 程式碼 / 表格 web component：用 tag 名（元件宣告自己的用途）判定——race-free，
    // 不依賴 shadow root 何時 hydrate（peek shadow 內容會與 hydration 競態，Syntax
    // 段曾因此 run-to-run 飄忽）。MDN：<mdn-code-example> / <mdn-compat-table-lazy>。
    // tagName 全大寫。
    for (const ce of _selfAndDescendants(el, '*')) {
      const t = ce.tagName;
      if (t.indexOf('-') === -1) continue;
      if (t.indexOf('CODE') !== -1 || t.indexOf('TABLE') !== -1) return true;
    }
    // 資料表：>= 2 列 <tr>，排除卡片式（<a>/<li> 內）排版 + 導覽表。
    // 導覽表（Wikipedia navbox 等）用 <table> 排版但屬 nav chrome、非主文資料表——
    // role="navigation" / <nav> 內的 table 不算（zh.wikipedia 珍珠奶茶 底部 navbox
    // 實案：13 列連結導覽表 + 淡紫底，誤保留後底色連結 contrast 2.93 < 3）。用 ARIA
    // role / HTML5 語意判定（portable，非 .navbox class 特判）；MDN 的 Specifications
    // 純 <table> 不在 nav 內、照常保留。closest 含 self，故 table 自己帶
    // role="navigation" 時同樣被排除。
    return containsDataTable(el);
  }
  // 資料表那一半單獨問（判準見上）：findContentFreeCard 的往上擴邊界用
  function containsDataTable(el) {
    if (!el || !el.querySelectorAll) return false;
    for (const tbl of _selfAndDescendants(el, 'table')) {
      if (tbl.closest && tbl.closest('a, li, [role="navigation"], nav')) continue;
      if (tbl.closest && tbl.closest('[data-jread-hidden="1"]')) continue;
      if (tbl.querySelectorAll('tr').length >= 2) return true;
    }
    return false;
  }

  // v2.5.26：推薦卡片牆判定——narrowPromotedSiblings「含主文長段落」分支用。
  // nautil.us 文末推薦牆（五張卡：連結式標題＋一行 40–110 字摘要 <p>，摘要不在
  // li / a 內）原文被當成主文保留：其中一條摘要 110 字單段就過「≥ 100 字」那關、
  // 其餘累計也過 300 字；翻譯後摘要變短才被清掉——同一塊在原文漏網、譯文正常。
  // 結構判準（不看 class、不看字樣）：
  //   - 區塊內的連結式標題（heading 包 <a> 或被 <a> 包，非本文自連結）≥ 3 個；
  //     其餘 heading 只容許最前面一個短標籤（牆的標題）
  //   - 每個算得上主文證據的 <p>（不在 li / a / aside 內）都是卡片摘要：往上找到
  //     第一個含 heading 的祖先，那個 heading 是連結式標題、該祖先裡的 <p> ≤ 2 個
  //   - 沒有任何一段摘要長到像內文（權重 < TEASER_WALL_MAX_DEK）
  // 主文小節（heading 不是連結、或底下三段以上、或有長段落）任一條不符就不是牆。
  const TEASER_WALL_MIN_CARDS = 3;
  const TEASER_WALL_MAX_DEK = 200;
  const TEASER_WALL_MAX_LABEL = 40;
  function isTeaserCardDek(para, sib) {
    for (let n = para.parentElement, up = 0; n && up < 5; n = n.parentElement, up++) {
      const h = n.querySelector && n.querySelector('h2, h3, h4, h5, h6');
      if (h) {
        const linked = !!(h.querySelector('a[href]') || (h.closest && h.closest('a[href]')));
        if (!linked) return false;
        if (headingHasSelfLinkPermalink(h)) return false;
        return n.querySelectorAll('p').length <= 2;
      }
      if (n === sib) break;
    }
    return false;
  }
  function isTeaserCardWall(sib) {
    let cards = 0;
    let first = true;
    for (const h of sib.querySelectorAll('h2, h3, h4, h5, h6')) {
      const isFirst = first;
      first = false;
      if (!(h.querySelector('a[href]') || (h.closest && h.closest('a[href]')))) {
        // 牆最前面的一個短標籤標題（「Related Stories」這類，不看字樣只看位置與長度）
        if (isFirst && mainTextLen(norm(h.textContent)) <= TEASER_WALL_MAX_LABEL) continue;
        return false;
      }
      if (headingHasSelfLinkPermalink(h)) return false;
      cards++;
    }
    if (cards < TEASER_WALL_MIN_CARDS) return false;
    for (const para of sib.querySelectorAll('p')) {
      if (para.closest('li, a, aside')) continue;
      if (!norm(para.textContent)) continue;
      if (mainTextLen(norm(para.textContent)) >= TEASER_WALL_MAX_DEK) return false;
      if (!isTeaserCardDek(para, sib)) return false;
    }
    return true;
  }

  // v2.5.43：標題跟著自己的內容走。narrow 逐兄弟判斷，標題與它底下的內容在 DOM 上常是
  // 平行兄弟（wikiHow「Tips」：標題外殼 div.headline_container 與條目 div.section_text 並
  // 排；plos「Supporting information」：h2、figshare 外框、S1–S7 七個補充資料區塊並排）。
  // 各條保留 guard 都在找「主文證據」，單獨一個標題永遠沒有證據 → 被藏，內容留著，讀起來
  // 像上一節的延續；同一節的短條目（S1–S4）也因為字少被藏、長的（S5–S7）留著。
  // 規則：以標題開頭、到下一個標題之前的一段兄弟，只要裡面有一塊被判成主文（沒進待藏
  // 清單、有內容），這段的標題留著；段內其他待藏的兄弟，與段內留著的主文同 tag 同 class
  // （非空）的也留著（同一份清單的條目）。只放行、不新增 hide。回傳要放行的集合
  function rescueHeadingLedRuns(parent, toHide) {
    const rescued = new Set();
    if (!toHide.length) return rescued;
    const pending = new Set(toHide);
    const kids = Array.from(parent.children);
    const sig = (el) => {
      const c = typeof el.className === 'string' ? el.className.trim() : '';
      return c ? el.tagName + '.' + c : '';
    };
    for (let i = 0; i < kids.length; i++) {
      const head = kids[i];
      if (head.tagName === 'H1' || !isSectionHeadingBlock(head)) continue;
      const run = [];
      const keptSigs = new Set();
      for (let j = i + 1; j < kids.length; j++) {
        const s = kids[j];
        if (s.tagName === 'H1' || isSectionHeadingBlock(s)) break;
        run.push(s);
        if (pending.has(s)) continue;
        if (/^(?:STYLE|LINK|META|SCRIPT|NOSCRIPT|TEMPLATE)$/.test(s.tagName)) continue;
        if (s.dataset && s.dataset.jreadHidden === '1') continue;
        if (isContentlessShell(s)) continue;
        keptSigs.add(sig(s) || '\u0000'); // 有內容的主文（沒 class 的也算數，只是不拿來比對）
      }
      if (!keptSigs.size) continue;
      if (pending.has(head)) rescued.add(head);
      for (const s of run) {
        if (!pending.has(s)) continue;
        const k = sig(s);
        if (k && keptSigs.has(k)) rescued.add(s);
      }
    }
    return rescued;
  }

  // v3.7.5：重複的貼文列跟著同伴走。narrow 逐兄弟找主文證據，一串同構的貼文（問答站的
  // 答案、論壇的回覆）裡，長的靠段落長度留下、短的過不了門檻被藏——Stack Overflow 一則
  // 只有一句話的答案在原文與翻譯後都消失。規則：待藏的兄弟自己有一點散文，而且至少
  // NARROW_REPEAT_MIN_PEERS 個留下來的兄弟跟它同 tag、class 包含它全部的 class（同一種
  // 外殼，只多了「已採納」「負分」這類狀態 class），那些同伴各自有足量散文 → 留著。
  // 推薦卡片牆的同伴多半是一起被藏的，沒有留下來的同伴可比；只放行、不新增 hide
  const NARROW_REPEAT_MIN_PEERS = 2;
  const NARROW_REPEAT_MIN_OWN_PROSE = 20;
  function classTokensOf(el) {
    return typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
  }
  // el 在父層裡有幾個「同構、有足量散文」的兄弟（同 tag、class 包含 el 全部 class）。
  // skip(sib)：呼叫端排除不算數的兄弟（narrow 的待藏清單）
  function repeatedPostPeerCount(el, skip) {
    const toks = classTokensOf(el);
    if (!toks.length || !el.parentElement) return 0;
    let n = 0;
    for (const s of el.parentElement.children) {
      if (s === el || s.tagName !== el.tagName) continue;
      if (skip && skip(s)) continue;
      if (s.dataset && s.dataset.jreadHidden === '1') continue;
      const st = new Set(classTokensOf(s));
      if (!toks.every((t) => st.has(t))) continue;
      if (nonLinkProseWeight(s, NARROW_PEER_EXCLUDE_SEL) < NARROW_PEER_MIN_PROSE) continue;
      if (++n >= NARROW_REPEAT_MIN_PEERS) break;
    }
    return n;
  }
  function isRepeatedPeerPost(el, skip) {
    if (repeatedPostPeerCount(el, skip) < NARROW_REPEAT_MIN_PEERS) return false;
    return nonLinkProseWeight(el, NARROW_PEER_EXCLUDE_SEL) >= NARROW_REPEAT_MIN_OWN_PROSE;
  }
  function rescueRepeatedPeerPosts(parent, toHide) {
    const rescued = new Set();
    if (!toHide.length) return rescued;
    const pending = new Set(toHide);
    for (const s of toHide) {
      if (isRepeatedPeerPost(s, (x) => pending.has(x))) rescued.add(s);
    }
    return rescued;
  }

  function narrowPromotedSiblings(articleEl, promotedFrom, hidden, promotedTitleHead) {
    if (!articleEl || !promotedFrom) return;
    if (!articleEl.contains || !articleEl.contains(promotedFrom)) return;
    let refProse = -1; // promote 起點的非連結文字量，第一次用到才算
    const sibProseComparable = (sib) => {
      if (refProse < 0) refProse = nonLinkProseWeight(promotedFrom, NARROW_PEER_EXCLUDE_SEL);
      const w = nonLinkProseWeight(sib, NARROW_PEER_EXCLUDE_SEL);
      return w >= NARROW_PEER_MIN_PROSE && w >= refProse * NARROW_PEER_PROSE_RATIO;
    };
    let cur = promotedFrom;
    // 最多走 10 hops，防萬一 DOM 詭異
    for (let hops = 0; hops < 10 && cur && cur !== articleEl; hops++) {
      const parent = cur.parentElement;
      if (!parent) break;
      const toHide = [];
      for (const sib of parent.children) {
        if (sib === cur) continue;
        if (sib.contains && sib.contains(promotedFrom)) continue;  // content 分支
        // promoted title heading 分支（v0.7.21 Stratechery 修法）：detector
        // promote 實際命中的那個 heading，可能是 h1/h2/h3/h4 任一 tag；
        // 精準白名單保護，不放寬成「所有 H2」避免 sidebar card 的 H2 被誤保。
        if (promotedTitleHead) {
          if (sib === promotedTitleHead) continue;
          if (sib.contains && sib.contains(promotedTitleHead)) continue;
        }
        // 回落 h1 分支（v0.7.14 udn 修法）：沒 promotedTitleHead 資訊時
        // 仍保留「sibling 自己是 H1 或含 h1 後代」作為 fallback——某些站點
        // 走策略 1（article-tag）時沒 promote、但 article 內可能已含 h1。
        if (sib.tagName === 'H1') continue;
        if (sib.querySelector && sib.querySelector('h1')) continue;
        // 媒體分支（v0.7.22 newtalk.tw 修法 → v0.7.24 ttv 精修）：sibling 含
        // 「非連結包裹」的 `<img>` / `<picture>` / `<video>` 才視為主文媒體保留。
        //
        // 為何加 `<a>` 不能包：單純的 `sib.querySelector('img')` 太寬——ttv
        // 類站點 `<div class="sidebox"><ul><li><a href="..."><img></a></li>...</ul>`
        // 的 sidebar 列表（熱門新聞縮圖）每個 img 都在 `<a>` 內，舊 guard 會
        // 誤保整塊 sidebar。而主圖慣例（ebc article_cover / newtalk news_img /
        // 多數新聞站 hero image）是 `<div><img>` 或 `<figure><img>`，img 直接
        // 露出不在 `<a>` 內。此區分同時精準保留主圖 + 清 sidebar 縮圖列表。
        //
        // 通則依據：hero image 是內容本身、不作為連結；sidebar 縮圖是「點擊
        // 跳到其他文章」的連結 affordance。這個「img 是否包在 a 裡」的結構
        // 特徵跨 CMS 通用（不限 ttv）。
        if (sib.querySelectorAll) {
          // v1.7.22 upmedia 修法：sibling **自身**就是裸 <img>（hero 圖直接
          // 當主文容器 direct child、不包 figure/div）時，querySelectorAll
          // 只查後代查不到自己 → standalone media guard 全 miss、hero 被
          // narrow 砍。把 sib 自身納入同一條「img 不在 <a> 內」檢查（同族
          // 前例：v0.7.14 h1 guard 的「querySelector 不含自身」坑）。
          const medias = [];
          if (sib.matches && sib.matches('img, picture, video')) medias.push(sib);
          for (const m of sib.querySelectorAll('img, picture, video')) medias.push(m);
          // v2.2.17（ms.now 實證，整站外殼被 promote 成 articleEl）：
          //   (1) 已不顯示的子樹（站方 CSS 藏的、或前面規則已 hide 的）裡的媒體不算
          //       ——站頭選舉導覽 nav 內的 picture 量到 0×0，卻讓整個
          //       header#site-header 享有主圖保護；導覽地標（nav）內的媒體同理不算
          //   (2) 卡片牆 / logo 牆不算主文媒體——推薦欄 18 張卡片圖、Meet the Team
          //       12 個節目 logo，圖都不在 <a> 內（連結在旁邊的標題上）。判準：
          //       standalone 媒體 ≥ 3、<a> ≥ 3、沒有 figcaption（圖集 / 攝影報導）、
          //       沒有不在 li / a 內的 ≥ 100 字段落
          let standaloneCount = 0;
          for (const m of medias) {
            if (m.closest && m.closest('a')) continue;
            if (isSiteHiddenWithin(m, sib)) continue;
            if (m.closest && m.closest('[data-jread-hidden="1"]')) continue; // 前面規則已藏的子樹
            // 導覽地標內的媒體（選舉導覽 / mega-menu 縮圖）不是主文媒體
            if (m.closest && m.closest('nav, [role="navigation"]')) continue;
            // v2.5.51：圖示尺寸的圖（頭像、站標）不是主文媒體——wikiHow 窄版「Reader Success
            // Stories」評論區每則一張 36px 頭像，整區因此享有主圖保護（寬版站方本來就藏這塊）
            if (isIconImgByDeclaredOrRenderedSize(m)) continue;
            standaloneCount++;
          }
          let hasStandaloneMedia = standaloneCount > 0;
          // v3.17.4（review 2026-12-03 A3-03 延伸）：已知媒體嵌入（YouTube / Vimeo…白名單，
          // 含 lazy 的）也是主文媒體。上面只認 img / picture / video：整節只有一支嵌入影片的
          // 兄弟（wikiHow「Video」節：小標＋ YouTube iframe）沒有長段落也沒有圖，整節被收掉
          //（語料庫實測：白名單修好後影片仍看不到，藏它的是這條）。只認白名單內的
          // iframe，廣告與第三方 widget 的 iframe 不在此列
          if (!hasStandaloneMedia) {
            for (const f of _selfAndDescendants(sib, 'iframe')) {
              if (!isKnownMediaIframe(f)) continue;
              if (f.closest('[data-jread-hidden="1"], a, nav, [role="navigation"]')) continue;
              if (isSiteHiddenWithin(f, sib)) continue;
              hasStandaloneMedia = true; /*A3-03b*/
              break;
            }
          }
          if (standaloneCount >= 3 && sib.querySelectorAll('a').length >= 3 &&
              !sib.querySelector('figcaption')) {
            let longP = false;
            // v2.5.26：推薦卡片牆的摘要不算長段落（見 isTeaserCardWall；nautil.us 文末
            // 五張卡的圖都不在 <a> 內，其中一條 110 字摘要讓整面牆享有主圖保護）
            const teaserWall = isTeaserCardWall(sib);
            for (const para of sib.querySelectorAll('p')) {
              if (teaserWall) break;
              if (para.closest('li, a')) continue;
              if (mainTextLen(norm(para.textContent)) >= 100) { longP = true; break; }
            }
            if (!longP) hasStandaloneMedia = false;
          }
          // v0.8.63 myartbroker 修法：單張「被連結包住的大圖」也是主文媒體
          // （藝術／作品站把內容插圖整張包進 <a> 連到作品頁），不是 sidebar
          // 縮圖列表——共用 isStandaloneFigureBlock guard 放行（見其註解）。
          if (!hasStandaloneMedia && isStandaloneFigureBlock(sib)) hasStandaloneMedia = true;
          if (hasStandaloneMedia) continue;
        }
        // byline 分支（v0.7.96 udn 主筆室文章修法）：sibling 短小且含 `<time>`
        // 元素 → 視為「文首 byline / 作者 / 日期 meta」保留。
        // `<time>` 是 HTML5 語意 element 專指日期/時間，跨站通用；短文字限制
        // （textLen <= 200）排除「相關新聞」「最新消息」這類大塊 chrome 雖也含
        // 多個 time 但本身是 noise list 的場景——udn 實測 byline 37 chars vs
        // more-news 490 chars，門檻有充裕空間。
        // 場景：udn /news/story/124844/9460037（主筆室評論文）detector heuristic
        // 選 ARTICLE.article-content + promote 升到 SECTION.article-content__wrapper，
        // wrapper 的 children 含 DIV.article-content__subinfo（2026-04-23 15:07
        // 聯合報／ 主筆室 + tags + 關閉按鈕），舊 narrow 把它當 chrome 砍。
        if (sib.querySelector && sib.querySelector('time')) {
          const sibText = (sib.textContent || '').replace(/\s+/g, ' ').trim();
          if (sibText.length <= 200) continue;
        }
        // byline 文字分支（v0.8.48 upmedia 修法）：站點不用 <time> tag、日期
        // 是純文字 SPAN（upmedia「上報快訊 徐瑋璐 2026年04月22日 18:20:00」）
        // 時，上面 time-tag guard 全 miss → 整列作者+日期被當 chrome 砍。
        // 與 sidebar-column 條件 A 同款保護：短小（<= BYLINE_MAX_TEXT_LEN）+
        // 文字命中 BYLINE_TEXT_RE（作者前綴 / 各式日期 pattern）→ 保留。
        // <li> 排除：短相關新聞列（卡片帶刊出日期、總文字可能 < 200）會
        // 誤享保護——byline 列不用 ul/li 排版、相關列表幾乎都用，結構特徵
        // 可區分（fixture 控制組 forcing）。
        {
          const sibText2 = norm(sib.textContent || '');
          if (sibText2.length > 0 && sibText2.length <= BYLINE_MAX_TEXT_LEN &&
              bylineTextProtects(sibText2) &&
              !(sib.querySelector && sib.querySelector('li'))) continue;
        }
        // v2.5.51：作者列分支——短小（<= BYLINE_MAX_TEXT_LEN）且含作者頁連結（/author/…、
        // 站內 @帳號頁，isAuthorProfileAnchor）。techcrunch 標題下「Anthony Ha」是
        // `ul > li > a[href="/author/anthony-ha/"]`，沒有日期字樣、上面兩條 byline 分支都
        // miss，之前只靠旁邊的作者頭像享有主圖保護；頭像改算圖示（isIconImgByDeclaredOrRenderedSize）
        // 後被清——作者列要憑自己的結構留下，不靠頭像
        {
          const sibText3 = norm(sib.textContent || '');
          if (sibText3.length > 0 && sibText3.length <= BYLINE_MAX_TEXT_LEN &&
              clusterContainsAuthorProfileLink(sib, true)) continue;
        }
        // 主文長段落分支（v0.7.154 wealth.com.tw 修法）：sibling 含「不在
        // list-item / 連結內」的 >= 100 chars 單一 p 或累計 >= 300 chars → 視為
        // 含主文內容、保留。
        // 場景：wealth.com.tw SPA 站 detector 選了下半部 content container 為
        // promotedFrom（emotion hash class，內含「所以真正的荷蘭病...」一段），
        // 但兄弟 DIV.JozKC 內含開頭灰底引文 + 前 2-3 段主文（「真正的荷蘭病，
        // 會讓國家愈來愈懶 + 荷蘭病與九二共識...」+ 之後內文）。
        // 既有白名單（H1 / promotedTitleHead / standalone media / time byline）
        // 全沒命中，被當 chrome 砍 → 開頭一大段主文消失。
        //
        // 為何不能直接重用 wrapperContainsMainContentP：sidebar 「相關新聞」
        // 列表 `<ul><li><a>...</a><p>長描述</p></li></ul>` 的 p 也可能很長
        // （udn fixture 實測），舊 helper 沒區分 → 誤豁免整個相關新聞區。
        // 通則特徵：主文 p 不會被 `<li>` / `<a>` / `<aside>` 包；sidebar 列表
        // 項的描述 p 必然在 `<li>` 內（HTML 語意）或 `<a>` 內（卡片連結）。
        // 本 guard 內聯自己 walker、跳過這類包裹的 p。
        // v2.5.26：整塊是推薦卡片牆時，卡片摘要不算主文證據（見 isTeaserCardWall）
        if (sib.querySelectorAll && !isTeaserCardWall(sib)) {
          let acc = 0;
          let mainContentFound = false;
          for (const para of sib.querySelectorAll('p')) {
            if (para.closest('li, a, aside')) continue;
            // v2.2.17：導覽地標內、或畫面上沒顯示（站方收合的 mega-menu、前面規則
            // 已藏）的段落不是主文證據——ms.now 站頭 mega-menu 的短節目說明 <p>
            // 累計 ≥ 300 字，讓整個 header#site-header 被當「含主文」保留
            if (para.closest('nav, [role="navigation"], [data-jread-hidden="1"]')) continue;
            if (isSiteHiddenWithin(para, sib)) continue;
            const pl = mainTextLen(norm(para.textContent));
            if (pl >= 100) { mainContentFound = true; break; }
            acc += pl;
            if (acc >= 300) { mainContentFound = true; break; }
          }
          if (mainContentFound) continue;
        }
        // 主文非段落內容分支（v0.8.79 MDN 修法）：文件 / wiki 站的主要內容常以
        // 程式碼塊（<pre> 或把 <pre> 放 shadow DOM 的 web component，如 MDN 的
        // <mdn-code-example>）、資料 <table> 形式存在，不一定有長 <p>。既有白名單
        // （h1 / media / time / byline / p>=100）全 miss → narrow 把 Syntax /
        // Examples / Specifications / Browser compatibility 等內容區當 chrome 砍。
        // 結構通則：含「不在 <a>/<li> 內」的程式碼塊或 >= 2 列資料表 → 主文內容保留。
        // sidebar「相關文章」widget 用 <ul><li><a> 縮圖排版、不放程式碼塊 / 資料表，
        // 結構特徵可區分（此 guard 只放行、不新增 hide，誤判風險僅止於「少清」）。
        if (hasCodeOrDataTableContent(sib)) continue;
        // v2.2.17：散文條列分支（PLOS 期刊實證）——參考文獻 `ol > li` 的文字是 li
        // 直接文字（平均 260 字），不在 <p> 內，上方主文長段 guard 又刻意跳過 li
        // 內的 p → 41 條 References 整段被 narrow 砍。見 hasProseListContent。
        if (hasProseListContent(sib)) continue;
        // v2.5.50：文中引用指到的註腳清單（wikiHow「References」，見 hasCitedNoteList）
        if (hasCitedNoteList(sib, articleEl)) continue;
        if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
        if (isInPreserved(sib)) continue;
        // v2.2.18：平級主文段落分支（wikiHow 實證）——多段式文章（方法 1–4 各自
        // 一個容器、步驟文字在 ol > li > div.step、沒有 <p>）heuristic 只選中其中
        // 一段（原文輪 Tips、翻譯輪 steps_3），promote 到含 h1 的外殼後 narrow 把
        // 其餘方法段整塊藏掉——上面各條以 <p> 為主文證據的 guard 全 miss。兄弟的
        // 可見非連結文字與起點同量級就保留（見 NARROW_PEER_* 註解）。只放行、
        // 不新增 hide。
        if (sibProseComparable(sib)) continue;
        toHide.push(sib);
      }
      const rescued = rescueHeadingLedRuns(parent, toHide);
      for (const sib of rescueRepeatedPeerPosts(parent, toHide)) rescued.add(sib);
      for (const sib of toHide) if (!rescued.has(sib)) hide(sib, hidden);
      if (parent === articleEl) break;
      cur = parent;
    }
  }

  // ---- 主文內：action toolbar（拍手/回應/收藏/分享等互動列）----------------
  // 結構特徵：容器本身無 <p> 直接子、自身文字短、含多個按鈕/圖示元素。
  // Medium / Substack / 部分新聞站的 post footer 互動列都命中此 pattern。
  // 為何限制「自身文字短」：避免誤殺正當的 CTA 卡片（有較長說明文字）。
  // 為何不含 <p> 直接子：避免誤殺內文段落容器。
  const ACTION_TEXT_MAX = 80;
  const ACTION_MIN_ICONS = 2;

  function hideInsideArticleActionRows(articleEl, hidden, containers) {
    containers = containers || articleEl.querySelectorAll(CONTAINER_SEL);
    for (const el of containers) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      // iframe / video / audio 本身是媒體內容，不是互動列——即使 cross-origin
      // iframe 讀不到 textContent 與內部 DOM，也絕對不能當 action-row 候選。
      if (el.tagName === 'IFRAME' || el.tagName === 'VIDEO' || el.tagName === 'AUDIO') continue;

      // 排除：含圖片/影片/嵌入內容的容器（是內容容器，不是互動列）
      // 理由：Substack 的 captioned-image-container 含 <img> + 2 個以上
      // 的 zoom / loading svg，會誤觸 iconCount 門檻被隱藏
      if (el.querySelector('img, picture, video, audio')) continue;

      // 排除：含 heading 直接子（h1-h6）的容器
      // 理由：action row 本質上是圖示互動列，絕不會包含文章 heading。
      // ChinaTalk/Substack 的 div.post-header 包 <h1 post-title> + 作者/
      // 日期 meta + like/comment/share/more buttons——特徵剛好命中 action
      // -row 條件（無 p、無媒體、短文字、多 icon），若不排除 heading 就
      // 會砍掉整個標題區塊（quantum-101 實測觸發）。
      const hasHeadingChild = Array.from(el.children).some(c => /^H[1-6]$/.test(c.tagName));
      if (hasHeadingChild) continue;

      const hasParagraphChild = Array.from(el.children).some(c => c.tagName === 'P');
      if (hasParagraphChild) continue;

      // 排除：直接子中「互動元素」（button / [role=button] / svg）比例 < 50%
      // 的容器。理由：action row 本質是多個互動元素排成一列。若直接子主要
      // 是 sub-container（div），代表這是「內容 wrapper」不是 row。
      // ChinaTalk 作者列外層：直接子是 2 個 DIV（meta group + button group），
      // 0% 互動比例——若不排除會整塊 hide、把作者/日期一起藏掉；加此排除後
      // 外層不 hide，內層 button group（直接子多為 button）仍會被正確命中
      // 單獨 hide，作者/日期保留。
      //
      // Shell short-circuit（v0.6.7）：若自身 textContent < 20 chars，仍視為
      // 空殼 action-bar、不跳過。理由：Medium 把 clap / comment / bookmark /
      // more 各包一層 div，外層 action-bar direct children 全是 0% interactive
      // 的 wrapper，但 textContent 幾乎空（純 icon、clap count 可能 0 / 未
      // 登入不顯示）；這類「border-top + border-bottom 的空殼」在閱讀模式下
      // 遺留兩條橫線夾圖示的 artifact（2026-04-21 ddsakura medium 實測）。
      // 差異點：ChinaTalk byline wrapper 含 author+date 文字 ~30 chars ≥ 20，
      // 走原排除保留不動；Medium outer shell textContent 短，放行走後續 hide
      // 邏輯（iconCount、textLen 等仍會把關）。
      const directChildren = Array.from(el.children);
      if (directChildren.length > 0) {
        // v1.7.41（C3）：SVG 元素的 tagName 是小寫 'svg'（SVG namespace 不做
        // HTML 的大寫正規化），舊寫法 `tagName === 'SVG'` 恆 false——interactive
        // 計數對「直接子是裸 svg icon」的 row 恆算 0。改 localName 比對
        //（v1.6.24 修過同型坑，此處殘留；下方 iconCount 的 CSS selector 'svg'
        // 一直是對的，兩處不一致即無意 drift 的證據）。
        const interactiveCount = directChildren.filter(c =>
          c.tagName === 'BUTTON' || c.localName === 'svg' ||
          (c.getAttribute && c.getAttribute('role') === 'button')
        ).length;
        if (interactiveCount / directChildren.length < 0.5) {
          // v1.7.41（C4）：raw textContent 含 HTML 縮排 whitespace，多行排版的
          // action bar raw 長度會灌爆門檻——量法統一走 norm()（與 :2705 姊妹
          // rule 及 sidebar / button-cluster 規則同一把尺）。
          const selfText = norm(el.textContent);
          // v3.28.7（review 2026-12-26 R1-06）：這一處刻意維持 raw。試過改 CJK 權重，語料庫
          // thewoksoflife 翻譯頁的評分列「4.90 分，來自 338 次評分」（17 字、權重 26）變成
          // 過門檻而留下來，原文頁（19 字）照藏——同一頁翻譯前後不一致。這個門檻分的是
          //「只帶短標籤的圖示殼」與「作者＋日期」，中文 10～19 字的多半還是標籤
          if (selfText.length >= 20) continue;
          // 文字極短：shell short-circuit，繼續走後面 iconCount/textLen 檢查
        }
      }

      const text = norm(el.textContent);
      if (mainTextLen(text) > ACTION_TEXT_MAX) continue; // v3.28.7（R1-06）：CJK 權重

      const iconCount = el.querySelectorAll('button, [role="button"], svg').length;
      if (iconCount < ACTION_MIN_ICONS) continue;

      // v1.5.17 byline 作者保護：action row 若含「作者個人頁連結」（/@user、
      // authors/… 等 AUTHOR_PAGE_PATH_RE）＝ byline 作者列（頭像 + 作者名 +
      // Follow 鈕），非純動作圖示列 → 保留。解 Medium：作者名與 Follow 鈕同包
      // 一層 text < 20 的內 wrapper（如 `div.ke v j` / `v j kf`「ddsakuraFollowing」），
      // 觸發 shell short-circuit 落入本規則、iconCount（Follow button + svg）>= 2
      // 被當動作列整塊砍、作者名連坐消失（Jimmy 2026-06-29 medium 實測）。Follow
      // 等鈕另由 hideInsideArticleAllButtons / hideInsideArticleByLinkText 個別清，
      // 不影響。與 button-cluster (clusterContainsAuthorProfileLink 行 2299) /
      // sidebar-column（行 3122）保護同源、跨 rule 一致。真動作 bar（clap / comment /
      // bookmark / share）不含作者頁連結，零誤放。
      if (clusterContainsAuthorProfileLink(el)) continue;
      // v2.5.28：裡面有留文字的內文按鈕（keepButtonAsText 標記）→ 不是動作圖示列。
      // 期刊名按鈕帶下拉箭頭 svg 時，只包它的外殼正好是「短文字＋兩個圖示」的形狀
      if (el.querySelector('[data-jread-btn-text]')) continue;

      hide(el, hidden);
    }
  }

  // ---- 主文內：reaction count bar（文末「N Likes / N Restacks」反應列）-------
  // 結構特徵（非站點特判）：容器整段 textContent 只有一串「互動計數」
  // （「3 Likes」「12 Restacks」「3 Likes · 2 Restacks」），無其他文字、不含
  // <p> / heading 子，且內含計數連結或按讚者頭像 img。這類「純計數」區塊永遠
  // 是文末互動雜訊、絕非主文。
  //
  // 為何 hideInsideArticleActionRows 漏網：那條規則明確排除「含 img/picture/
  // video 的容器」（保護 captioned-image-container，見上方註解）。Substack
  // like bar 含一張按讚者頭像 img → 被排除；它又沒有 <button>（讚數做成 <a>）、
  // 沒有 data-testid（與 recommendation-footer widget 不同）→ 既有 action-row /
  // button-cluster / recommendation 規則全數錯過。
  //
  // 為何用「整段文字＝純計數」當訊號而非 class：Substack class 全是 pencraft /
  // emotion hash（實測 like bar 外層 `border-top-detail-themed-k9TZAY` 帶 hash
  // 尾綴），class-based 規則完全不可靠；「整個容器文字僅一串計數」是跨站穩定
  // 的結構語意。為何要求 no <p>/heading + 含 a/img：避免誤殺剛好內容為「3
  // Likes」的正當段落（極罕見，但加 guard 零成本）。
  //
  // v1.6.31 culpium 實測：真站分隔符是「∙」U+2219 BULLET OPERATOR（「13 Likes∙1
  // Restack」），與既有分隔符類 `·`（U+00B7 MIDDLE DOT）/`•`（U+2022 BULLET）都不同
  // → 整串比對失敗漏網。分隔符類補 U+2219；三個視覺近似的圓點都要涵蓋（不同站 CMS
  // 各用一種，Substack 用 U+2219）。
  // v1.7.1 culpium translate-first 實測：文末另有一條 UFI bar（class 全 pencraft hash、
  // 無 post-ufi token → SUBSTACK_PLATFORM_NOISE_SEL 漏），整段 textContent 翻譯後成
  // 「15 贊∙1 重新堆疊」（Shinkansen Google MT：Like→贊、Restack→重新堆疊）→ 英文
  // unit 詞比對失敗漏網。unit 補常見中文 reaction 詞。「整段＝純計數格式」本身是極強
  // 結構訊號（數字+短詞+分隔符 重複、無其他文字），主文段落絕不會整段長這樣，故認翻譯
  // 詞的誤殺風險遠低於在 NOISE_LINK_TEXT_RE 認單一連結；英文原文仍由英文分支保底。
  // v1.7.2 culpium translate-first 再測：同站另一 UFI facepile bar 翻成「15 個讚 · 1
  // 次轉發」（Traditional TW 翻法：Like→個讚、Restack→次轉發）→ 數字與反應名詞之間夾了
  // 量詞「個」「次」，而舊 pattern 要求數字後直接接名詞 → 漏網。修法：在數字與反應名詞
  // 之間允許 0–3 字的短 CJK 前綴（量詞 個/次/則/位…），但仍要求每個 token 以「已知反應
  // 名詞」收尾（不改成純 CJK run）——維持精準，主文的「3 天」「5 個重點」因不以反應名詞
  // 收尾一律 miss，年份「2024 年」亦 miss（年非反應名詞）。止住逐版補譯詞的 drift。
  // v1.7.10 honest-broker translate-first 實測：同一條 facepile bar，Google MT 對
  // Restack 又出第三種譯法「次轉貼」（Jimmy 實機「551 個讚 · 72 次轉貼」；同頁 probe
  // 另一輪跑出「551 贊∙72 重新堆疊」——譯法逐次不穩定，變體只能逐一收進名詞清單）
  // → 反應名詞補 轉貼/转贴。
  // v1.7.11 culpium translate-first 四測：Restack 第四種譯法「次重推」（Jimmy 實機
  // 「16 個讚 · 1 次重推」；同頁 probe 本輪跑出「16 贊∙1 重新堆疊」——再證譯法逐次
  // 不穩定）→ 反應名詞補 重推（簡繁同形）。
  // v1.9.1 slowboring translate-first 實測（Jimmy 2026-09-06 截圖「285 個讚 · 七次轉貼」）：
  // Google MT 把小數字翻成**中文數字**「七」——反應名詞「轉貼」早在清單內，漏網的是
  // 計數本身：舊 pattern 每個 token 只認阿拉伯數字 `\d` 開頭。同頁 probe 本輪跑出
  // 「285 贊∙7 重新堆疊」（再證譯法逐次不穩定）。修法：計數允許中文數字 run
  // （零〇一二三四五六七八九十百千萬兩），其餘結構（量詞前綴 + 已知反應名詞收尾 +
  // 整段純計數）全部不動——「十分感謝」「一年」因不以反應名詞收尾照樣 miss。
  // v2.5.5：簡體字面值（赞 / 喜欢 / 反应 / 重新堆叠 / 转发 / 转贴 / 转推 / 回复 / 评论 /
  // 推荐、數字「两」）撤掉，比對前過 foldZhVariants——每個被撤的寫法摺疊後都落在留下的
  // 台灣寫法上（forcing：zh-fold-reaction-cta-time-byline.spec.js 逐詞斷言），沒有新增詞。
  // v2.5.26 chinatalk translate-first 實測（Gemini Flash Lite）：「55 個喜歡∙2 次轉貼（Restack）」
  // ——譯者在反應名詞後面補了括號原文註記。計數與反應名詞都在清單內，漏網的是尾巴
  // 那個括號：每個 token 的反應名詞之後允許一個短括號註記（全半形、16 字內、不可巢狀），
  // 其餘結構（數字起手 + 已知反應名詞收尾 + 整段純計數）不動。
  // v2.5.53 chinatalk_2a4653 翻譯後（Gemini）：「73 個喜歡∙4 次推廣（Restack）」——Restack 第 8 種
  // 譯法「推廣」。不再逐版補譯詞：譯者補了括號原文時，括號裡的原文是已知反應詞就算數
  // （名詞本身不認得也行，最多 4 個中文字）。每一段仍必須錨在已知反應詞上（名詞或括號原文），
  // 不認得又沒括號的段照舊 miss——「5 小時前 · 3 則留言」這類作者列不會因此被當反應列。
  // 反應詞清單在 regex 裡出現兩次（名詞本身／括號原文），改清單時兩處一起改（字面 regex 才讓
  // zh-fold-reaction-cta-time-byline.spec 的簡體摺疊檢查讀得到）
  const REACTION_COUNT_RE =/^(\s*(?:\d[\d,.]*|[零〇一二三四五六七八九十百千萬兩]+)\s*[一-鿿]{0,3}\s*(?:(?:likes?|restacks?|reactions?|comments?|shares?|讚|贊|喜歡|反應|重新堆疊|轉發|轉貼|轉推|重推|留言|回覆|評論|分享|收藏|按讚|推薦)(?:\s*[（(][^（）()]{1,16}[）)])?|[一-鿿]{1,4}\s*[（(]\s*(?:likes?|restacks?|reactions?|comments?|shares?|讚|贊|喜歡|反應|重新堆疊|轉發|轉貼|轉推|重推|留言|回覆|評論|分享|收藏|按讚|推薦)\s*[）)])\s*[·•∙、,|/]*)+$/i;

  function isReactionCountBar(el) {
    if (!el || el.nodeType !== 1) return false;
    if (!/^(DIV|SECTION|ASIDE|FOOTER|UL|OL)$/.test(el.tagName)) return false;
    const text = (el.textContent || '').trim();
    if (!REACTION_COUNT_RE.test(foldZhVariants(text))) return false;
    // 不誤殺含段落 / heading 的容器
    if (Array.from(el.children).some(c => c.tagName === 'P' || /^H[1-6]$/.test(c.tagName))) return false;
    // 互動列特徵：含計數連結 / 按鈕 / 頭像 img（否則放行——純文字「3 Likes」不動）
    if (!el.querySelector('a, button, img')) return false;
    return true;
  }

  function hideInsideArticleReactionBars(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('div, section, aside, footer, ul, ol')) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      // 祖先已 hide（外層 bar 先命中、querySelectorAll 文件序）→ 跳過 descendant
      if (el.closest('[data-jread-hidden="1"]')) continue;
      if (!isReactionCountBar(el)) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：互動 widget custom element（reaction / comment / vote 反應列）----
  // 結構特徵（非站點特判）：custom element（hyphenated tag = web component 慣例，
  // 必是元件而非內容）的 tag 名帶 reaction(s) / comment(s) / vote / voting / emoji /
  // reactionbar / disqus / livefyre 等互動 widget 語意 → 整個元件即反應列 / 留言
  // 嵌入雜訊。Fox News 文首 byline 下的 `<hedgehog-reactions>`（👍/爆米花/國旗/👎
  // 反應列）+ `<hedgehog-comment-embed>` 實測：兩者無 class、id 是 UUID → class/id
  // keyword 規則（markerOf 只查 class+id）全數漏網，靠 tag 名的語意訊號接住。
  //
  // 為何只認 custom element tag、不把 reaction/vote 加進 NOISE_TOKEN_DEFS：那些
  // token 進通用 class 名單會誤殺主文（`chemical-reaction-diagram` 類科學文 figure
  // class 帶 reaction、`vote-count` 選情內文等）；custom element 的 tag 名則是元件
  // 身分訊號，內容型 web component（<mdn-code-example> / <amp-img> 等）tag 不帶這些
  // token → 零誤傷。標準容器（div/section）不受影響。
  const WIDGET_CUSTOM_TAG_RE = /(^|-)(reactions?|comments?|vote|voting|emoji|reactionbar|disqus|livefyre|hyvor)(-|$)/i;
  function customElementIsInteractiveWidget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag.indexOf('-') < 0) return false; // 只認 custom element（hyphenated tag）
    return WIDGET_CUSTOM_TAG_RE.test(tag);
  }

  // 隱藏 widget 後往上 collapse「唯一實質內容就是已隱藏 widget」的薄 wrapper——
  // 否則 wrapper 自身的 min-height / margin 會留下空白（Fox `.hedgehog-container`
  // min-height:24px + margin-bottom:16px，內含已隱藏的 `<hedgehog-reactions>`、
  // 自身沒被清 → byline 與內文間殘留一段空白，Jimmy 2026-07-08 回報）。只收合
  // 「直接文字為空 + 所有 element 子皆已隱藏」的容器，遇到含其他可見內容的 wrapper
  // 即停（articleEl 為天花板），不會誤收主文容器。
  function collapseHiddenWidgetWrapper(el, articleEl, hiddenList) {
    let cur = el.parentElement;
    while (cur && cur !== articleEl && articleEl.contains(cur)) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') { cur = cur.parentElement; continue; }
      const directText = Array.from(cur.childNodes)
        .filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
      if (directText) break;
      const kids = Array.from(cur.children);
      if (kids.length === 0) break;
      const allHidden = kids.every(k => k.dataset && k.dataset.jreadHidden === '1');
      if (!allHidden) break;
      hide(cur, hiddenList);
      cur = cur.parentElement;
    }
  }

  function hideInsideArticleWidgetCustomElements(articleEl, hidden) {
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (!customElementIsInteractiveWidget(el)) continue;
      hide(el, hidden);
      collapseHiddenWidgetWrapper(el, articleEl, hidden);
    }
  }

  // ---- 主文內：button cluster（byline 區塊裡的 Share/Save/Add-as-preferred）
  // 結構特徵（非站點特判）：container 自身短文字（≤ 80 chars）+ 遞迴含 ≥ 2 個
  // `<button>` 或 `a[role="button"]` + 不含任何 p/h1-h6/媒體元素。專門對付
  // 現代 CSS-in-JS（styled-components、BBC kKqaMX/cSUzvu 類）把 button 用
  // `display: contents` 層層包 div 的 pattern——
  //   <div class="cSUzvu"> (textLen 35)
  //     <div class="dkgDie" display:contents>  ← 每個 direct child 都是 div
  //       <div><a><button>Share</button></a></div>
  //     </div>
  //     <div class="dkgDie" display:contents>
  //       <div><a><button>Save</button></a></div>
  //     </div>
  //     <div class="dkgDie" display:contents>
  //       <div><a><button>Add as preferred on Google</button></a></div>
  //     </div>
  //   </div>
  //
  // 現有 `hideInsideArticleActionRows` 對此失靈：direct children 全是 div
  // → interactive ratio = 0% → 觸發排除條件 1「ratio < 50% 且 selfText ≥ 20」
  // → continue 跳過。那個排除條件是用來保護 ChinaTalk byline+actions wrapper
  // 不被整塊誤殺（v0.6.2 baseline）——不能放寬。所以用獨立規則遞迴找 button
  // 數量，補 action-row 規則的盲點。
  //
  // 保護設計（避免誤殺 byline row 本身或 post-header）：
  // - 自身 textLen ≤ 80：BBC cSUzvu 僅 35（Share/Save/Add），jXywqM 整個
  //   byline row 96（含作者+日期）→ 不命中，只動按鈕 cluster 這層。
  //   ChinaTalk byline+actions wrapper 含作者+日期+meta 遠 > 80 → 不命中
  // - 排除含 `<p>` / h1-h6：post-header 含 `<h1>` 必跳過（同 action-row）
  // - 排除含媒體：figure / picture / video / iframe 跳過
  // - 排除主文祖先（contains articleEl）：不砍到卡片層
  //
  // 為何最小 button 數 = 2：單一 button（例如 toggle 按鈕）可能是合法 CTA，
  // 多個才是 cluster 特徵。
  //
  // 為何再加「interactive 外文字 < 10」保護：
  // ChinaTalk byline-actions-wrapper fixture 實測：
  //   <div.meta-group><a>Jordan Schneider</a><span>Apr 21, 2026</span></div>
  //   <div.btn-group><button>like</button><span>41</span><button>comment</button>...</div>
  // textLen 只有 ~31（< 80）、button >= 3（>= 2）、無 p/h/媒體 → 上列 3 條件
  // 全中！會整塊砍掉作者+日期（v0.6.2 baseline 保護面）。差別在 ChinaTalk
  // 的 meta-group 把作者/日期文字放在 interactive **之外**（span 日期），
  // BBC cSUzvu 的所有文字全部在 `<button>` 或 `<a>` **裡面**。
  //
  // Interactive 定義（v0.6.19 擴展）：button + [role=button] + a[href]。
  // a[href] 也算是因為 Engadget 類站點把 "Add Engadget on Google" 做成
  // 純 `<a href="google.com/preferences">` 沒 button tag、沒 role=button——
  // 視覺上是按鈕但 DOM 是 link，舊定義（只含 button / role=button）漏算。
  // 擴展後 Engadget cluster 3 direct children 的全部文字都在 interactive
  // 裡（Add link + 2 button），outsideText = 0 → 命中。ChinaTalk meta-group
  // 只有 1 個 a[href]（作者）——buttonCount < 2 跳過保留；byline-actions-
  // wrapper 外層有 a[href]+button 共 4 個 interactive（滿足 >= 2），但作者
  // 在 a 內（算 interactive）+ 日期在 span 外 12 chars > 10 → outsideText 仍
  // 滿足保護（12 > 10），跳過保留。
  //
  // 為何要過濾 nested interactive：若 a > button（或 button > a），原始
  // querySelectorAll 兩個都收，其 textContent 在累加時會重複計到、outside
  // 被壓負。改成只取最外層 interactive 節點（祖先非 interactive），避免重疊。
  const BUTTON_CLUSTER_TEXT_MAX = 80;
  const BUTTON_CLUSTER_MIN_BUTTONS = 2;
  const BUTTON_CLUSTER_MAX_OUTSIDE_TEXT = 10;

  function isInteractiveLeaf(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.tagName === 'BUTTON') return true;
    if (node.tagName === 'A' && node.hasAttribute('href')) return true;
    const role = node.getAttribute && node.getAttribute('role');
    if (role === 'button') return true;
    return false;
  }

  // v1.5：容器是否含「作者個人頁連結」（/@user、authors/、profiles/… 等路徑）——
  // byline 作者列的可靠結構訊號。AUTHOR_PAGE_PATH_RE 雖宣告在後段（module 常數），
  // 本函式僅在 clean() runtime 呼叫，屆時已初始化。
  // skipHidden（2026-10-07 review A-05 / A-06）：只算未被我們 hide 的連結——「提示句 +
  // 已清掉的追蹤 chip 列」裡的作者追蹤 chip 是 hidden 的，不構成「這塊是 byline」證據
  function isAuthorProfileAnchor(a) {
    if (!a || a.tagName !== 'A' || !a.hasAttribute('href')) return false;
    let u = null;
    try { u = new URL(a.getAttribute('href'), window.location.href); } catch (_) {}
    const pn = u ? u.pathname : '';
    if (!pn) return false;
    if (AUTHOR_PAGE_PATH_RE.test(pn)) return true;
    return isHandleProfileAnchor(a, u);
  }
  // v2.5.29：帳號連結——同站、路徑只有一段 `/<帳號>`，而且連結文字裡寫著 `@<同一個帳號>`
  // （qiita `<a href="/Qiita">@Qiita(Qiita キータ)</a>`；dev.to、GitHub 系也是根路徑帳號頁）。
  // 路徑本身沒有 author / users 這類字可認，但「文字的 @帳號＝連結的去向」是站內帳號頁
  // 的結構訊號，翻譯不會改帳號。只認同站：連到 x.com / threads 的 @帳號是社群帳號連結，
  // 那是 hideSocialHandleLinks 要清的，不可在這裡變成作者頁
  const HANDLE_PROFILE_PATH_RE = /^\/([\w.-]{2,40})\/?$/;
  function isHandleProfileAnchor(a, u) {
    if (!u || u.origin !== window.location.origin) return false;
    const m = HANDLE_PROFILE_PATH_RE.exec(u.pathname);
    if (!m) return false;
    const text = norm(a.textContent || '').toLowerCase();
    return text.indexOf('@' + m[1].toLowerCase()) !== -1;
  }

  function clusterContainsAuthorProfileLink(el, skipHidden) {
    if (!el || !el.querySelectorAll) return false;
    for (const a of el.querySelectorAll('a[href]')) {
      if (skipHidden && a.closest && a.closest('[data-jread-hidden="1"]')) continue;
      if (isAuthorProfileAnchor(a)) return true;
    }
    return false;
  }

  function isIconSizedImg(img) {
    let r;
    try { r = img.getBoundingClientRect(); } catch (_) { return false; }
    return !!r && r.width > 0 && r.height > 0 && r.width <= ICON_MEDIA_MAX && r.height <= ICON_MEDIA_MAX;
  }

  function hideInsideArticleButtonClusters(articleEl, hidden, containers) {
    containers = containers || articleEl.querySelectorAll(CONTAINER_SEL);
    for (const el of containers) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.tagName === 'IFRAME' || el.tagName === 'VIDEO' || el.tagName === 'AUDIO') continue;
      if (el.contains(articleEl)) continue; // 不砍主文祖先

      // 排除內容元素：含 p / h1-h6 / 媒體 → 不是純按鈕 cluster
      // 但 **button / a[href] / [role=button] 內部**的 p/h1-h6 不算——
      // Medium 類站點把 button label 包成 `<p>Listen</p>`、`<p>Share</p>`
      // 等，遞迴 querySelector 找到這些深層 p 會誤觸發內文保護、讓
      // action bar 本體逃過規則。只要 p/heading 從 el 到它的路徑上「不經過」
      // interactive 或 **已 jread hide 的祖先**，才算真正的內文。
      //
      // v0.6.23 加「已 hide 祖先」條件：Medium 的 clap count "442" 包在
      // `<p>` 外層是 `<div class="bi" role="tooltip">`（同 Member-only
      // badge pattern）——v0.6.22 hideDialogs 已 hide tooltip，但此 p 仍
      // 被 querySelector 抓到；path-check 沿祖先鏈只到 tooltip 就停（不是
      // interactive、但已 hide）→ 過去會把此 p 當真內文、action bar 被誤
      // 跳過。修法：路徑經過 `data-jread-hidden="1"` 的祖先也視為「已
      // 處理、不算真內文」，繼續掃下一個候選。
      // v0.8.71：媒體（img/picture/video/iframe）與文字 label 分流判定。
      // 文字（p/heading）被 interactive 祖先包住 → 視為「按鈕的文字 label」
      // 不算真內文（Medium `<button><p>Listen</p></button>` action bar 的解法）。
      // 但**媒體永遠不會是按鈕的文字 label**——連結圖（`<a href><picture><img>`，
      // 圖連到原圖/來源）是極常見的合法內容（ChinaTalk/Substack hero 圖、
      // captioned-image-container 內 `A.image-link` 包圖）。若沿用文字規則把
      // interactive 包覆的媒體也貶為非內容，整個圖容器會被誤判成按鈕叢集
      // 隱藏（Jimmy 2026-06-15 回報 chinatalk hero 消失：圖說只有「Source.」
      // 短連結 + 2 顆 Substack icon button，4 interactive 命中規則整塊清掉）。
      // 修法：媒體只受「已 hide 祖先」貶值（Medium clap tooltip 內媒體場景），
      // 不受 interactive 包覆貶值。
      const MEDIA_TAGS = new Set(['IMG', 'PICTURE', 'VIDEO', 'IFRAME']);
      const contentCandidates = el.querySelectorAll(
        'p, h1, h2, h3, h4, h5, h6, img, picture, video, iframe');
      let hasContentOutsideInteractive = false;
      for (const n of contentCandidates) {
        const isMedia = MEDIA_TAGS.has(n.tagName);
        let p = n.parentElement;
        let discounted = false;
        while (p && p !== el) {
          if (!isMedia && isInteractiveLeaf(p)) { discounted = true; break; }
          // v2.5.29：連結 / 按鈕裡的**小圖示**（渲染兩邊都 <= ICON_MEDIA_MAX）不算內容媒體。
          // v0.8.71 的豁免要保的是「連結圖」（hero、圖說裡的大圖），圖示量級的圖是按鈕
          // 的一部分。cnbc 報價小工具實證（Jimmy 2026-11-19）：盤後時段報價連結裡多一顆
          // 「After Hours」圖示，整個小工具因此不算按鈕叢集、留在文中；盤中沒有圖示就被清，
          // 同一頁兩種結果。rect 0×0（未載入 / 未 layout）量不到尺寸，不走這條、照舊當內容
          if (isMedia && n.tagName === 'IMG' && isInteractiveLeaf(p) && isIconSizedImg(n)) { discounted = true; break; }
          if (p.dataset && p.dataset.jreadHidden === '1') {
            discounted = true; break;
          }
          p = p.parentElement;
        }
        if (!discounted) {
          hasContentOutsideInteractive = true;
          break;
        }
      }
      if (hasContentOutsideInteractive) continue;

      const text = norm(el.textContent);
      // v3.28.7（R1-06）：總字數上限改 CJK 權重。下面「按鈕外的字」維持 raw 10——那是
      //「分享這篇文章」這種標籤的長度，改權重會讓六個字的中文標籤把整叢按鈕放行
      if (mainTextLen(text) > BUTTON_CLUSTER_TEXT_MAX) continue;

      // 遞迴收集所有 interactive 節點（button / [role=button] / a[href]），
      // 過濾掉「被另一個 interactive 祖先覆蓋」的 nested 節點——只取最外層，
      // 避免 textContent 在累加時重複計（例如 `<a><button>X</button></a>`
      // 會把 X 算兩次、outsideText 被壓成負值失去保護作用）。
      const allInteractive = el.querySelectorAll('button, [role="button"], a[href]');
      const topInteractive = [];
      for (const n of allInteractive) {
        let nested = false;
        let p = n.parentElement;
        while (p && p !== el) {
          if (isInteractiveLeaf(p)) { nested = true; break; }
          p = p.parentElement;
        }
        if (!nested) topInteractive.push(n);
      }
      if (topInteractive.length < BUTTON_CLUSTER_MIN_BUTTONS) continue;

      // 至少 1 個真正的 button / role=button（遞迴查、不限 topInteractive）：
      // 排除純 link cluster（3 條 a[href] 堆在一起的導覽 rail）——那類由
      // ancestor-sibling / share cluster / keyword 規則處理。BBC 類
      // `<a href><button></button></a>` 因 button 被 a[href] 覆蓋而不在
      // topInteractive 裡，但仍存在於 DOM descendant 中，這裡遞迴查保留命中。
      if (!el.querySelector('button, [role="button"]')) continue;

      // interactive 外的文字量：總文字 - 最外層 interactive 節點文字之和
      let interactiveText = 0;
      for (const n of topInteractive) interactiveText += norm(n.textContent).length;
      const outsideText = text.length - interactiveText;
      if (outsideText > BUTTON_CLUSTER_MAX_OUTSIDE_TEXT) continue;

      // v1.5 byline 作者保護：cluster 若含「作者個人頁連結」（/@user、authors/…）
      // = byline 作者列（頭像 + 作者名 + Follow 鈕），非純動作按鈕叢集 → 保留。
      // 解 Medium：作者頭像/名與 Follow 鈕同包一小 wrapper，被當 button cluster
      // 整塊砍、作者名連坐消失（Jimmy 2026-06-27 回報）。Follow 等鈕另由
      // hideInsideArticleAllButtons 個別清，不影響。
      if (clusterContainsAuthorProfileLink(el)) continue;

      hide(el, hidden);
    }
  }

  // ---- 主文內：視覺性空白 spacer ------------------------------------------
  // 結構特徵：容器型元素 + 高度 > 60px + 文字 < 10 字（CJK 權重）+ 不含任何
  // 媒體/互動圖示（img/picture/video/iframe/svg/button）。通常是 Substack /
  // 現代 CSS-in-JS layout 的 visual separator / spacer div，會造成段落與圖片間
  // 不自然留白。
  // jsdom 沒 layout，此規則不在 jsdom 測試中生效；真實 Chrome 才命中。
  const SPACER_MIN_HEIGHT = 60;
  const SPACER_TEXT_MAX = 10;

  // v1.7.43 T6：player layout 輔助元素判定——el 的 parent 是否含 video/iframe
  // sibling。JWPlayer 類 player 的空 div / 大 padding wrapper 是媒體佔位，
  // 動它會打壞 player 或錯位出假空白；empty-spacer hide / empty-wrapper
  // collapse / padding cap 三處共用此 guard（原三份逐字重複）。
  // v1.7.58：sibling media 必須與 el **垂直重疊**才算「本元素是那個 player 的
  // layout 輔助」。原判定只問「parent 的任一 sibling 子樹裡有沒有 video/iframe」，
  // parent 是 <article> 這種巨大容器時等於無條件放行——BBC 實測
  // /news/articles/clyepyy82kxo：文中 6 個 `<div data-component="advertisement-block">`
  // 與影片 embed 同為 article 直接子，子層全被 cleaner 藏掉後外層自帶
  // `min-height: 293px` 仍撐著，三處 collapse / cap guard 全被這條免疫掉 →
  // 文中一大塊 293px 純白（2026-08-08 probe 釘出）。
  // aspect spacer 的定義就是「替同一個位置的 player 預留空間」，兩者必然
  // 佔同一段垂直帶；落在文章別處的 embed 與本元素無關。
  // 保守例外：el 或 media 量不到盒子（0 高，player 尚未 init / lazy 未載入）
  // → 位置關係無從判斷，維持舊行為保護，不冒打壞未初始化 player 的風險。
  function siblingHasMediaEmbed(el) {
    if (!el.parentElement) return false;
    let selfRect = null;
    try { selfRect = el.getBoundingClientRect(); } catch (_) { selfRect = null; }
    const unknownGeometry = !selfRect || selfRect.height <= 0;
    // 位置關係一律用「直接 sibling 自己的盒子」量，不用深層 media 的盒子：
    // player wrapper（JW `.jw-wrapper`）即使內部 video 尚未 init，wrapper 本身
    // 仍蓋在 aspect spacer 上；反之 BBC 那顆 lazy 未載入的 Flourish 圖表 iframe
    // 自身 0×0、但它所在的 sibling 區塊在文章別處、與廣告佔位毫無關係。
    const overlapsSelf = (sib) => {
      if (unknownGeometry || !sib.getBoundingClientRect) return true;
      let r;
      try { r = sib.getBoundingClientRect(); } catch (_) { return true; }
      if (!r || r.height <= 0) return true;  // 量不到盒子：位置無從判斷，保守保護
      return Math.min(r.bottom, selfRect.bottom) - Math.max(r.top, selfRect.top) > 0;
    };
    for (const sib of el.parentElement.children) {
      if (sib === el) continue;
      const isMedia = sib.tagName === 'VIDEO' || sib.tagName === 'IFRAME';
      if (!isMedia && !(sib.querySelector && sib.querySelector('video, iframe'))) continue;
      if (overlapsSelf(sib)) return true;
    }
    return false;
  }

  // v2.5.53：圖說正上方、還沒載入的媒體槽——不是空殼，不藏。
  // 場景（cnbc 實測，2026-11-24）：站方 lazy loader（react-lazyload 這類）先放一個
  // 只靠比例內距撐高的空盒子（`padding-bottom:55.5%`、裡面沒有 <img>），等它「進入
  // 畫面」才把圖畫進去。空殼規則把它當留白 display:none 後盒子變 0×0，loader 永遠
  // 判定它不在畫面上 → 圖永遠不畫，閱讀模式只剩圖說（在頁頂進閱讀模式就會發生；
  // 先捲過圖再進閱讀模式則正常）。不藏也不會留白：styler 的圖說上方包裝殼規則會把
  // 比例內距歸零，未載入前高度 0，載入後由圖本身撐開。
  // 結構訊號（硬規則 3，不看 class / 站點）：
  //   (1) 高度是預留的：垂直內距 > 40px 且 content box ≈ 0（padding hack），或
  //       computed aspect-ratio 不是 auto
  //   (2) 往上只穿過單一子層的包裝（最多 3 層），到達「只有兩個看得到的子層」的外殼，
  //       媒體槽這一支在前、另一支是圖說樣的短文字（有字、加權 ≤ 600、不含媒體 /
  //       標題 / 多段落）——只有媒體槽＋圖說兩件事的外殼才是圖片嵌入
  // 呼叫端已確認 el 本身沒有字、沒有看得到的媒體。
  const PENDING_SLOT_CAPTION_MAX = 600; // 新聞圖說可到 300+ 字（cnbc 實測 340）
  function isPendingCaptionedMediaSlot(el) {
    if (!el || el.nodeType !== 1 || typeof window === 'undefined' || !window.getComputedStyle) return false;
    let cs;
    try { cs = window.getComputedStyle(el); } catch (_) { return false; }
    if (!cs) return false;
    const pt = parseFloat(cs.paddingTop) || 0;
    const pb = parseFloat(cs.paddingBottom) || 0;
    const byPadding = pt + pb > 40 && ((el.clientHeight || 0) - pt - pb) <= 4;
    const byRatio = !!cs.aspectRatio && cs.aspectRatio !== 'auto';
    if (!byPadding && !byRatio) return false;
    const shown = (k) => !(k.dataset && k.dataset.jreadHidden === '1');
    let cur = el;
    for (let depth = 0; depth < 3 && cur.parentElement; depth++) {
      const parent = cur.parentElement;
      const kids = Array.from(parent.children).filter(shown);
      if (kids.length === 2 && kids[0] === cur) return looksLikeShortCaption(kids[1]);
      if (kids.length !== 1) return false;
      cur = parent;
    }
    return false;
  }
  function looksLikeShortCaption(el) {
    if (!el || !el.querySelector) return false;
    if (el.querySelector('img, picture, video, iframe, canvas, svg, h1, h2, h3, h4, h5, h6, table, ul, ol, pre')) return false;
    if (el.querySelectorAll('p').length > 2) return false;
    const text = norm(el.textContent);
    if (!text) return false;
    return NS.cjkWeightedLen(text) <= PENDING_SLOT_CAPTION_MAX;
  }

  // v2.5.8：el 的 padding box 是不是「留下來的 absolute embed」的比例盒。
  // siblingHasMediaEmbed 的對偶：那條認「aspect spacer 與 player 是兄弟」（JW
  // `.jw-aspect`），這條認「embed 就在殼裡面」——responsive 影片嵌入最常見的寫法
  // 「relative 外殼 + padding-top / padding-bottom 撐比例 + iframe / video
  // position:absolute 填滿」。殼的大 padding 是 embed 的高度來源、不是裝飾留白，
  // 壓成 16px 影片就只剩一條細橫條（styler 的 FILL_IFRAME 把 iframe pin 在殼的
  // padding box 上，殼多高影片就多高）。
  // dev.to YouTube 實證：同版 hideInsideArticleAbsoluteOverlays 不再藏 iframe 之後，
  // 430 寬外殼 padding-top 228px 被 capWrapperSpacing 壓成 16px → 影片 392×16；
  // 1280 寬 clean 當下主欄被擠窄、外殼寬 0、padding 算出 0 才剛好沒被壓。
  // 判定（結構訊號，不看 class / 站點 / 尺寸門檻）：
  //   - el 自己是定位元素（position 非 static）
  //   - 子樹內有 iframe / video 自身 computed position:absolute、沒被 JRead 藏掉
  //     （非白名單 iframe 已由 hideInsideArticleThirdPartyIframes 藏掉，廣告殼不會
  //     因此被放行）
  //   - el 到該 embed 之間沒有別的定位元素（el 就是它的 containing block）
  // 這條驗 X、不驗 Y：只回答「padding 是不是 embed 的比例盒」；不判斷 embed 本身
  // 該不該留（那是 iframe 白名單與 overlay 規則的事）。
  function paddingBoxHoldsAbsoluteEmbed(el) {
    if (!el || !el.querySelectorAll) return false;
    if (typeof window === 'undefined' || !window.getComputedStyle) return false;
    const posOf = (n) => {
      try { return (window.getComputedStyle(n) || {}).position || 'static'; } catch (_) { return 'static'; }
    };
    let selfPositioned = null;   // 有候選才量
    for (const m of el.querySelectorAll('iframe, video')) {
      if (posOf(m) !== 'absolute') continue;
      let ok = true;
      for (let cur = m; cur && cur !== el; cur = cur.parentElement) {
        if (cur.dataset && cur.dataset.jreadHidden === '1') { ok = false; break; }
        if (cur !== m && posOf(cur) !== 'static') { ok = false; break; }
      }
      if (!ok) continue;
      if (selfPositioned === null) selfPositioned = posOf(el) !== 'static';
      if (!selfPositioned) return false;
      return true;
    }
    return false;
  }

  // v1.7.52：el 自身或子孫是否有「帶文字的 heading」。empty-spacer 判定的
  // 語意互斥 guard（見呼叫端註解）。空 heading（`<h2></h2>` 佔位）不算——
  // 那種確實只是 layout 殼。
  function hasHeadingWithText(el) {
    if (/^H[1-6]$/.test(el.tagName) && norm(el.textContent)) return true;
    for (const h of el.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (norm(h.textContent)) return true;
    }
    return false;
  }

  // v2.5.8：el 的高度是不是「只因為被同一列拉伸」才有的。
  // spacer 的定義是「自己佔住一塊留白」（自帶 height / min-height / padding）。flex 橫列
  // 或 grid 的格子預設 align-self: stretch，高度跟著同列最高的那格走——短文字的標籤格
  // （表格第一欄「Import」「Tools」、步驟編號欄）自己只有一行字高，卻因為隔壁說明欄
  // 折了好幾行而量到 100px 以上，三條 spacer 條件全中被藏掉。
  // gitbook docs quickstart 實證（Jimmy 2026-11-16 裁定修）：clean 當下主欄被擠窄、說明
  // 欄折行讓列高過 60，第一欄五格標籤全被藏；不擠窄時列高更高的「Content」格也一樣。
  // 判定不看尺寸門檻、不看 class：暫時把 el 的 align-self 改成 flex-start（不拉伸）重量
  // 一次，高度掉到 SPACER_MIN_HEIGHT 以下＝原本的高度不是它自己的。自帶 min-height /
  // height 的廣告槽不受拉伸與否影響、重量後仍高，照舊當 spacer 清。
  // 只認 parent 是 flex 橫列或 grid（直排 flex 的 cross axis 是寬度、與高度無關）。
  // 這條驗 X、不驗 Y：只回答「高度來源是不是列拉伸」；不判斷格子內容有沒有價值
  // （呼叫端另要求有文字，空格子維持原判定）。
  function heightIsRowStretchOnly(el) {
    const parent = el.parentElement;
    if (!parent || !el.style || typeof window === 'undefined' || !window.getComputedStyle) return false;
    let pcs;
    try { pcs = window.getComputedStyle(parent); } catch (_) { return false; }
    if (!pcs) return false;
    const pd = pcs.display || '';
    const isFlexRow = (pd === 'flex' || pd === 'inline-flex') &&
      String(pcs.flexDirection || 'row').indexOf('row') === 0;
    const isGrid = pd === 'grid' || pd === 'inline-grid';
    if (!isFlexRow && !isGrid) return false;
    const prev = snapshotStyles(el, ['align-self']);
    let h;
    try {
      el.style.setProperty('align-self', 'flex-start', 'important');
      h = el.getBoundingClientRect().height;
    } catch (_) {
      h = NaN;
    } finally {
      restoreStyles(el, prev);
    }
    return h >= 0 && h < SPACER_MIN_HEIGHT;
  }

  function hideInsideArticleEmptySpacers(articleEl, hidden, containers) {
    containers = containers || articleEl.querySelectorAll(CONTAINER_SEL);
    for (const el of containers) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      // iframe / video / audio 本身是媒體，不是 spacer。cross-origin iframe
      // 的 textContent 空、querySelector 讀不到內部 DOM，rect 又有高度——三條
      // spacer 條件全命中，會被誤殺（2026-04-21 Dwarkesh YouTube embed 實測）。
      if (el.tagName === 'IFRAME' || el.tagName === 'VIDEO' || el.tagName === 'AUDIO') continue;
      // v2.5.11：ARIA 表格列裡的格子不是留白——空的也是欄位的佔位（見
      // collapseEmptyWrappersAfterClean 同一條 guard 的註解）
      if (NS.isAriaTableCell(el)) continue;

      // blocker 檢查：若 wrapper 內含 visible 的媒體 / 互動元素就不算 empty
      // spacer。v0.7.26 techbang 修法：blocker 本身或祖先已被 jread-hidden
      // 的不算 visible blocker——否則 `DIV.content-top` 這類 wrapper 雖然
      // inner 全是已 hide 的 DFP 廣告 iframe，但 `querySelector('iframe')`
      // 仍 match、spacer rule skip，留下 CSS min-height 撐起的空白（Jimmy
      // 實測 techbang byline 下方 115px 空白）。通則：hidden element 已
      // 視覺上不佔空間、不該阻止 spacer rule 清其 wrapper。
      const blockers = el.querySelectorAll('img, picture, video, iframe, svg, button, input, select, textarea');
      let hasVisibleBlocker = false;
      for (const b of blockers) {
        let cur = b;
        let inHidden = false;
        while (cur && cur !== el && cur !== articleEl) {
          if (cur.dataset && cur.dataset.jreadHidden === '1') { inHidden = true; break; }
          cur = cur.parentElement;
        }
        if (!inHidden) { hasVisibleBlocker = true; break; }
      }
      if (hasVisibleBlocker) continue;

      // v1.7.52 guard A：含 heading 的容器不是視覺 spacer。
      // spacer 的定義是「純視覺留白、零語意內容」——一旦內含有文字的
      // h1-h6，它承載的就是章節/文章標題，語意上與 spacer 互斥。
      // 實案（Jimmy 2026-08-06 回報 x.com longform）：翻譯成中文後標題
      // wrapper（`<div><h1>AI 時代的職涯建議</h1></div>`，高 60px+、文字 10 字）
      // 三條件全中被整塊 hide ＝ 使用者眼中「翻譯後抓不到標題」。
      if (hasHeadingWithText(el)) continue;

      // v1.7.52 guard B：文字量門檻改 CJK 權重。raw length 門檻按拉丁校準，
      // 中文資訊密度約 2 倍——同一句英文 30 字、中文 10 字，翻譯前後同一個
      // 元素會跨過門檻（英文 skip / 中文命中）＝ 只在翻譯後炸的一整類 bug
      // （同 detector v1.7.40 D2 的教訓）。用 NS.cjkWeightedLen 單一資料源。
      const text = norm(el.textContent);
      if (NS.cjkWeightedLen(text) > SPACER_TEXT_MAX) continue;

      const rect = el.getBoundingClientRect();
      if (rect.height < SPACER_MIN_HEIGHT) continue;

      // v2.5.8：帶短文字的列內格子，高度是被同列撐出來的 → 不是 spacer。
      if (text && heightIsRowStretchOnly(el)) continue;

      // v2.5.23：裝著看得到的公式的容器不是留白（區塊公式的外層 div：無文字、無圖、
      // 高度 60px 以上，三條件全中）
      if (NS.hasVisibleMathRender && NS.hasVisibleMathRender(el)) continue;

      // v0.8.79 MDN：含程式碼塊 / 資料表 web component 的區塊（內容在 shadow DOM，
      // light textContent 空）不是 empty spacer——MDN Syntax 段（h2 + <mdn-code-example>）
      // 實案。見 hasCodeOrDataTableContent 註解。
      // 2026-10-07 review A-16：移到文字量 / rect 兩道便宜閘門之後——它走整棵子樹
      // `querySelectorAll('*')`，原本對每個 CONTAINER_SEL 容器都先跑（wiki 17K 節點頁
      // CDP profile 18ms），多數容器在上面兩道就被擋掉。各閘門都是純判定、順序不
      // 影響結果（forcing：review-1007-b5-perf.spec.js）。
      if (hasCodeOrDataTableContent(el)) continue;

      // v0.7.181：sibling media guard——JW Player `.jw-aspect`（padding-top:
      // 56.25% 撐 16:9 容器）無 text、不含 media 子（video 在 sibling
      // `.jw-wrapper` 內），看起來 = empty spacer → 被 hide → player 高度
      // 歸零。通則：空 div 的 parent 含 video/iframe sibling = player layout
      // 輔助元素，不 hide。
      if (siblingHasMediaEmbed(el)) continue;
      // v2.5.53：圖說正上方、還沒載入的媒體槽（見 isPendingCaptionedMediaSlot）
      if (isPendingCaptionedMediaSlot(el)) continue;

      hide(el, hidden);
      markHiddenWhy(el, 'empty'); // 2026-10-07 review A-07：晚渲染內容進來時可撤銷
    }
  }

  // ---- 主文內：keyword heuristic ----------------------------------------
  // v1.7.26：container 迴圈抽成獨立函式——靜態 clean 與動態 checkDynamicNoise
  // 共用（單一資料源）。動態 path 原本只查 addedNode 自身的 keyword，NYT 文末
  // lazy 注入的連結包（printHide SECTION）包在無 class 外層 DIV 內 → 自身
  // miss、整塊殘留；動態端改傳 addedNode 子孫的 CONTAINER_SEL 進來，guard
  // （keywordWrapperIsProtected / slug id 豁免）自動帶上、不再雙實作。
  // keyword 規則的候選集合＝標準容器（CONTAINER_SEL）+ custom element（hyphenated
  // tag，v0.8.122 autosport `<msnt-survey-promo class="…promo">`）。
  // 2026-10-07 review A-22：靜態 clean() 與動態 observer 共用這一份組合邏輯——舊版只有
  // 靜態側併 custom element，動態側只掃 addedNode 的 CONTAINER_SEL 子孫；「晚注入的無
  // class 外層 div 包著 custom element widget」在合成頁真 Chromium 實證殘留（custom
  // element 自身當 addedNode、或一般 div 容器包在 wrapper 內都清得掉，唯獨這一形）。
  // `allEls` 是 root 的全部子孫（靜態側餵 _getArticleAllElements 快取、動態側餵
  // addedNode.querySelectorAll('*')），只取 hyphenated tag。
  function keywordScanCandidates(containers, allEls) {
    const customEls = [];
    for (const el of allEls) if (el.tagName.indexOf('-') >= 0) customEls.push(el);
    return customEls.length ? [...containers, ...customEls] : containers;
  }

  function hideKeywordContainers(articleEl, hidden, candidates) {
    for (const el of candidates) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;           // 保留元素內部/本身跳過
      if (!shouldHideByKeyword(el)) continue;
      // 保護含 h1 的 wrapper（`article_header` / `post-header` / `entry-header`
      // 類 CMS 命名，class 含 `header` keyword 但實際包主文 h1 標題）。
      // 場景：ebc news.ebc.net.tw /news/society/548318 實測——detector promote
      // 升到 `#main_content` 含 `article_header` 為 scope 內子元素，但
      // `article_header` class 命中 NOISE_KEYWORD_RE 的 `header` 詞被 hide，
      // 連帶 h1 主標題消失。通則：article 內含 h1 的 wrapper 一律保留。
      // 內部的 controls / nav / share（article_header 內的 article_nav /
      // 聽新聞 button 等）由其他 rule（hideInsideArticleByKeyword 對子層
      // article_nav、hideInsideArticleAllButtons 對 buttons）各自處理。
      // v0.7.199：strong keyword（menu 等明確非主文結構）跳過 H1 guard。
      // Substack `div.main-menu` 含 h1#wordlogo（站名），H1 guard 誤保護
      // 導致站名在翻譯 extension 重建 DOM 後殘留。menu container 內的 H1
      // 是站點 branding、不是文章標題——strong keyword 語意足夠確定。
      // v0.8.36：H1 guard + 主文 wrapper guard 收斂進 keywordWrapperIsProtected
      // （與動態 checkDynamicNoise 單一資料源），語意逐字不變。
      if (keywordWrapperIsProtected(el, articleEl)) continue;
      // v0.7.83 修法：保護「含主文 anchor」的 wrapper——含 >= 100 chars 單一
      // p / 累計 p textLen >= 300 / 含 title-anchor element。場景：twz.com
      // 主文 wrapper class 為 `entry-content Article-bodyText paywall ...`，
      // 含 `paywall` keyword 命中 NOISE_KEYWORD_RE，但 wrapper 內含 47 個 p、
      // 8 個 h2、23K 字主文——CMS 用 `paywall` class 反向標「付費牆已解鎖內文」，
      // 語意完全相反。h1 不在此 wrapper（在外層 HEADER），既有 h1 guard 不及。
      // 通則：keyword 命中後若 wrapper 含主文 anchor（重用 wrapperContainsArticleAnchor
      // 三道判定），視為主文容器、不 hide——寧可留小 widget 也不要砍主文。
      // 風險：少數 widget（含 100+ chars description p 的 newsletter widget 等）
      // 會被豁免，但其他 rule（heading text / button / link / 等）兜底。
      // v0.7.84：strong keyword（article-sidebar / sidebar-wrapper / 等 CMS
      // 強語意 sidebar 命名）跳過 anchor guard——主文 wrapper 絕不會用這些
      // class 命名，sidebar widget 內含長描述 p 時 guard 會誤豁免，需強路徑。
      // v0.7.97 chinatimes 修法：anchor guard 改用 wrapperContainsMainContentP
      // 嚴格版（只看 p）—— 不再因「子樹含 class="title" 短 token」豁免，避免
      // subscribe-news-letter / recommended-article / premium-widget 等 widget
      // wrapper 內含 H3/H4.title 卻被誤當主文 wrapper 保護。twz paywall wrapper
      // 含 47 個長 p（命中 P-only guard）仍正確豁免——通則屬性不變。
      // （此 guard 已併入上方 keywordWrapperIsProtected，註解保留紀錄修法脈絡）
      // v0.8.99 theverge：lone section 標題 wrapper guard。CMS（theverge Chorus）
      // 給每個 section 標題 wrapper 自動產生錨點 id = 標題文字 slug
      // （id="googles-new-pics-app-edits-ai-images-based-on-comments"），slug 裡的
      // 主題用字「comments」被 markerOf（查 class + id）當留言區雜訊命中、整個
      // section 標題被砍。結構性區別同 sidebar 條件 A：wrapper 內容就是一個
      // heading（heading 文字 ≈ wrapper 全文）＝ 內容標題、非 widget 容器。真噪
      // section 標題（Subscribe / Most Popular / Top Stories 等）由
      // NOISE_HEADING_TEXT_RE 文字訊號兜底，不靠本 class/id 規則。例外：ad / 強
      // 語意 sidebar class 命名（廣告槽、article-sidebar 等）內容標題 wrapper 絕不
      // 會帶 → 不適用本 guard、照常 hide。命中只認「class 乾淨 + id = 標題 slug」
      // 的純 id 誤觸（keywordHitIsOnlyHeadingSlugId）；class 自身帶雜訊 token 的
      // 真 widget（newsletter-marquee 等）即使內容只有一個 heading 仍照常 hide。
      if (isLoneSectionHeadingColumn(el) && keywordHitIsOnlyHeadingSlugId(el)) continue;
      hide(el, hidden);
    }
  }

  // v2.5.26：「站方自我聲明非內容」的 class（noprint 家族 + MediaWiki 的 navbox /
  // 姊妹計畫框）掛在 CONTAINER_SEL 以外的 tag 上時也要清。CONTAINER_SEL 刻意不含
  // table / p / span（一般 keyword 掃它們會誤殺內文表格與段落），所以這裡只認這一小組
  // 語意確定的 token，不是把整張 keyword 表開放給 table。實測殘留：
  //   he 維基 table.navbox（還被「攤開收合內容」規則攤成 1226px）、table.sistersitebox
  //   el 維基 table.noprint（「維基語錄有相關內容」）
  //   ar 維基資訊框底 p.navbar.noprint（「編輯 - 編輯原始碼 - 編輯維基數據」）
  //   el 維基 span.navbar.noprint（模板的「檢 • 論 • 編」）
  // 判定：
  //   - table / p：命中即清（仍過 keywordWrapperIsProtected——含 h1、作者列的不清）
  //   - 行內元素（span / small / sup…）：只清「不在行文裡的純連結小群」——扣掉連結
  //     後只剩括號與分隔符，而且不在 p / li / dd / blockquote / figcaption 這些行文
  //     載體內。句子裡的 noprint 行內標記（en「[citation needed]」、zh 跨語言連結
  //     提示、he 外部連結後的語言標示）不動：拿掉會改到句子
  const DECLARED_CHROME_RE = buildKeywordRe(DECLARED_CHROME_TOKENS.map((d) => d.t));
  // v2.5.51：MediaWiki 的系列側欄模板 `table.sidebar`（「…系列條目」，fa 維基資訊框下
  // 實測殘留；en 那頁剛好被標題字樣規則帶走）。站方列印樣式同樣宣告藏掉
  //（@media print { .mw-parser-output .sidebar { display: none } }，fa / en 快照實證）。
  // `sidebar` 這個字太常見，只認 <table>：表格不會拿 sidebar 命名來排內文
  const DECLARED_CHROME_TABLE_RE = buildKeywordRe(['sidebar']);
  const DECLARED_CHROME_PREFILTER_SEL =
    Array.from(new Set(DECLARED_CHROME_TOKENS.map((d) => d.pre))).map((x) => '[class*="' + x + '" i]').join(', ') +
    ', table[class*="sidebar" i]';
  const PROSE_CARRIER_SEL = 'p, li, dd, blockquote, figcaption';
  function isLinkOnlyCluster(el) {
    if (!el.querySelector('a')) return false;
    if (el.querySelector('img, picture, svg, video, iframe')) return false;
    let rest = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) rest += c.nodeValue;
        else if (c.nodeType === 1 && c.tagName !== 'A') walk(c);
      }
    };
    walk(el);
    return !/[^\s\[\]()（）【】〔〕|｜·•・\-–—\/]/.test(rest);
  }
  function hideDeclaredChromeNonContainers(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll(DECLARED_CHROME_PREFILTER_SEL)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.matches(CONTAINER_SEL) || el.tagName.indexOf('-') >= 0) continue; // 既有路徑管
      const cls = classStrOf(el).toLowerCase();
      if (!DECLARED_CHROME_RE.test(cls) &&
          !(el.tagName === 'TABLE' && DECLARED_CHROME_TABLE_RE.test(cls))) continue;
      const tag = el.tagName;
      if (tag === 'TABLE' || tag === 'P') {
        if (isInPreserved(el)) continue;
        if (keywordWrapperIsProtected(el, articleEl)) continue;
        hide(el, hidden);
      } else if (tag === 'SPAN' || tag === 'SMALL' || tag === 'SUP' || tag === 'SUB' ||
                 tag === 'B' || tag === 'I' || tag === 'EM' || tag === 'STRONG') {
        if (el.closest(PROSE_CARRIER_SEL)) continue;
        if (norm(el.textContent).length > 60) continue;
        if (!isLinkOnlyCluster(el)) continue;
        hide(el, hidden);
        stripEmptiedBracketPair(el, hidden);
      }
    }
  }
  // 行內連結小群被清掉後，緊貼在它兩側、把它包起來的那一對括號也拿掉——el 維基資訊框
  // 底列「δεδομένα (<span class="navbar noprint">π • σ • ε</span>)」清掉小群會剩
  // 「δεδομένα ( )」。括號是裸文字節點、沒辦法用 display 藏，所以改文字內容，原文
  // 記進 hidden.__phantomText（與 stripPhantomWhitespaceTextNodes 同一個還原契約，
  // restore() 寫回）。只動「前一個兄弟文字節點結尾的開括號」與「後一個兄弟文字節點
  // 開頭的成對閉括號」這兩個字元：
  //   - 兩側必須都是文字節點、括號必須成對，中間只隔這個被清掉的元素
  //   - 其他位置的括號、沒成對的括號、隔著別的元素的括號一律不動
  //   - 同一個文字節點已經被改過就不再改（還原是照登記順序寫回，改兩次會還錯）
  const BRACKET_PAIRS = { '(': ')', '[': ']', '（': '）', '【': '】', '〔': '〕' };
  function stripEmptiedBracketPair(el, hidden) {
    const prev = el.previousSibling, next = el.nextSibling;
    if (!prev || !next || prev.nodeType !== 3 || next.nodeType !== 3) return;
    const pv = prev.nodeValue, nv = next.nodeValue;
    const pm = /([(\[（【〔])\s*$/.exec(pv);
    if (!pm) return;
    const close = BRACKET_PAIRS[pm[1]];
    const nm = /^\s*([)\]）】〕])/.exec(nv);
    if (!nm || nm[1] !== close) return;
    const done = hidden.__phantomText || [];
    if (done.some((x) => x && (x.node === prev || x.node === next))) return;
    const snaps = [{ node: prev, orig: pv }, { node: next, orig: nv }];
    prev.nodeValue = pv.slice(0, pm.index).replace(/\s+$/, '');
    next.nodeValue = nv.slice(nm[0].length);
    hidden.__phantomText = done.concat(snaps);
  }

  // ---- 條目頂註（hatnote）：頁首的消歧義提示清掉、節首的「主條目」留著（v2.5.28）----
  // Jimmy 2026-11-19 裁定。MediaWiki 的頂註模板是一行斜體小字＋連結，同一個外殼
  // （div.hatnote，多數帶 role="note"；he 維基用 dablink、舊模板用 rellink）有兩種用途：
  //   - 頁首：「本條目介紹的是 X，關於 Y 請見…」「"LLM" 重新導向至此」——給「找錯頁的
  //     人」的導覽，閱讀時是雜訊 → 清
  //   - 節首：「主條目：XXX」「參見：XXX」——指向這一節的完整條目，是內容的一部分 → 留
  // 兩種的 class 與 role 完全相同、文字隨語言與翻譯而變，分得開的只有位置：
  //   頁首＝它之前沒有任何小節標題（h2–h6）、也沒有主文段落
  //   節首＝往前跳過空殼與其他頂註後，緊鄰的是小節標題
  // 另外 selfref（「維基百科的醫學內容僅供參考…詳見醫學聲明」這類指向維基自身的聲明）
  // 與維護告示同類，不看位置一律清。
  const XREF_NOTE_CLASS_RE = /(?:^|[^a-z0-9])(?:hatnote|dablink|rellink)(?:[^a-z0-9]|$)/i;
  const XREF_NOTE_PREFILTER_SEL = '[class*="hatnote" i], [class*="dablink" i], [class*="rellink" i]';
  const XREF_NOTE_SELFREF_RE = /(?:^|[^a-z0-9])selfref(?:[^a-z0-9]|$)/i;
  const XREF_NOTE_MAX_TEXT = 300;
  function isXrefNoteShell(el) {
    if (!el || el.nodeType !== 1) return false;
    if (!(XREF_NOTE_CLASS_RE.test(classStrOf(el)) ||
          (el.getAttribute && el.getAttribute('role') === 'note'))) return false;
    if (!el.querySelector('a[href]')) return false;
    if (el.querySelector('h1, h2, h3, h4, h5, h6, table, ul, ol, figure, pre, blockquote')) return false;
    return norm(el.textContent).length <= XREF_NOTE_MAX_TEXT;
  }
  // 元素是不是「就是一個小節標題」：h2–h6 本身，或只包一個標題的外殼（MediaWiki 的
  // div.mw-heading：標題＋編輯連結）
  function isSectionHeadingBlock(el) {
    if (/^H[2-6]$/.test(el.tagName)) return true;
    const hs = el.querySelectorAll('h2, h3, h4, h5, h6');
    if (hs.length !== 1) return false;
    if (el.querySelector('p, ul, ol, table, figure, img, picture')) return false;
    // 標題以外只剩編輯連結這類短尾巴（不用比例：翻譯後標題變短、「[ 編輯 ]」不變，
    // 「資料集預處理 [ 編輯 ]」標題只佔 46%）
    return norm(el.textContent).length - norm(hs[0].textContent).length <= 40;
  }
  // 沒有可見內容的空殼：扣掉 <style> / <script> 後沒有文字、也沒有媒體（MediaWiki 把
  // 模板樣式放在頂註前面的 span.mw-empty-elt > style 裡，textContent 是整段 CSS）
  function isContentlessShell(el) {
    if (el.querySelector('img, picture, video, iframe, svg, table, canvas')) return false;
    let t = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) t += c.nodeValue;
        else if (c.nodeType === 1 && !/^(?:STYLE|SCRIPT|NOSCRIPT|TEMPLATE)$/.test(c.tagName)) walk(c);
      }
    };
    walk(el);
    return !norm(t);
  }
  // 節首的交叉引用頂註：往前跳過樣式節點、沒有文字的空殼（span.mw-empty-elt）、
  // 其他頂註（一節可以連放「主條目」「參見」兩行），緊鄰的是小節標題。
  // 所有會把「短、連結密度高的小區塊」當雜訊的規則（側欄判定、雜訊標題字樣「See also」
  // 「參見」）都先問這支——修改前 en / ar / fa / th / zh 維基的節首頂註有 41 個被這兩條
  // 規則清掉，而且「See also:」還會把後面的短段落一起當成推薦區尾段藏掉
  function isSectionHeadCrossRefNote(el) {
    if (!isXrefNoteShell(el)) return false;
    for (let pv = el.previousElementSibling; pv; pv = pv.previousElementSibling) {
      if (/^(?:STYLE|LINK|META|SCRIPT)$/.test(pv.tagName)) continue;
      if (isSectionHeadingBlock(pv)) return true;
      if (isXrefNoteShell(pv)) continue;
      if (pv.dataset && pv.dataset.jreadHidden === '1') continue; // 已清掉的維護告示等
      if (isContentlessShell(pv)) continue;
      return false;
    }
    return false;
  }
  function hideLeadXrefNotes(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll(XREF_NOTE_PREFILTER_SEL)) {
      if (el === articleEl || (el.contains && el.contains(articleEl))) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      const cls = classStrOf(el);
      if (!XREF_NOTE_CLASS_RE.test(cls)) continue;
      if (!isXrefNoteShell(el)) continue;
      if (isInPreserved(el)) continue;
      if (XREF_NOTE_SELFREF_RE.test(cls)) { hide(el, hidden); continue; }
      // 緊接在小節標題後＝節首，留；之前已有主文段落＝不在頁首，不動。
      // 不用「之前有沒有任何 h2–h6」判頁首：主文容器常把站方目錄一起包進來（fa 維基
      // 目錄的 h2 排在條目內容之前），那個標題不代表條目已經開始
      if (isSectionHeadCrossRefNote(el)) continue;
      if (mainParagraphPrecedes(el, articleEl)) continue;
      hide(el, hidden);
    }
  }

  function hideInsideArticleByKeyword(articleEl, hidden, containers) {
    // 限定容器型元素；避免誤殺內文標題/段落/圖片
    hideKeywordContainers(articleEl, hidden, containers || articleEl.querySelectorAll(CONTAINER_SEL));
    // 另外掃 `<button>` + `<a>`：CTA / 訂閱 / 追蹤 / 分享 / 社群等類型常在
    // class 命名帶 subscribe / follow / share / social / comment / sponsor 等
    // keyword。button / a 不在 CONTAINER_SEL（會影響 action-row / button-
    // cluster 等規則判定），但 class keyword 命中的 button / a 就是雜訊、
    // 直接 hide。
    //
    // 實測場景：
    //   - line today `button.subscribe-button`（class 含 subscribe）
    //   - udn `a.btn btn-social btn-social--line`（LINE 分享連結，href="#"
    //     不含 social platform URL；class 含 social 才命中）
    //   - 各種 `a.share-facebook` / `a.social-link` / `a.comment-btn` 等
    //
    // 風險：主文連結（超連結 / wiki / 引用 / 人名）class 命名極少用 noise
    // keyword，實際會命中的 `<a>` 幾乎都是雜訊。
    for (const el of articleEl.querySelectorAll('button, a')) {
      // v1.8.2：lazy 影片嵌入佔位框的播放鍵豁免（見 isEmbedPlaceholderPlayButton）。
      // 放在迴圈最前面——這類按鈕同時撞上下面兩條 path：figure 內 absolute 且
      // 不含媒體（點擊覆蓋層規則）、class "play" 之類的 keyword 命中。清掉的話
      // 影片就變成點不動的死圖（pansci 實證）。Guardian lightbox 覆蓋層那種
      // 一般 figure 不是 padding-hack 佔位框，不受本豁免影響。
      if (isEmbedPlaceholderPlayButton(el)) continue;
      // v1.7.55：`<figure>` 內的「圖片點擊覆蓋層」不受 preserve 保護。
      // 結構訊號（非站點特判）：`<figure>` 內、position absolute / fixed、
      // 且**自身不含任何媒體**的 `<a>` / `<button>` ＝ 疊在圖上的點擊觸發器
      // （lightbox / 看大圖 / 放大鏡），不是圖本身也不是圖說——PRESERVE_SEL
      // （summary/figure/figcaption/blockquote）保護的是內容，不是這種 UI。
      // Guardian 實測：`<a class="open-lightbox">`（文字 "View image in
      // fullscreen"、原站幾何 1040px 寬）疊在 hero 上，內部 `<button>` 已被
      // all-buttons 規則清掉，但 `<a>` 本身無雜訊 class、非 icon-only → 三條
      // 既有 path 全 miss，留下比 reader card 還寬的透明點擊層 → 整頁水平溢出。
      // 包住圖片本身的 lightbox `<a>`（anchorIsContentImageLink 的正當豁免）
      // 因為「含媒體」條件不命中，不受影響。
      if (anchorIsFigureClickOverlay(el)) {
        if (!(el.dataset && el.dataset.jreadHidden === '1')) hide(el, hidden);
        continue;
      }
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (!shouldHideByKeyword(el)) continue;
      // <a> 含內容圖跳過——class 如 "image-popup-vertical-fit" 含 "popup"
      // keyword 但實際是 lightbox link 不是 UI popup。
      // v0.8.36：改用共用 anchorIsContentImageLink——順帶補上 v0.7.212 的
      // href 圖檔判定 + lazy content src 豁免（原本只有 icon-only rule 有，
      // 本 path 漏網：class 命中 keyword 且圖尚未 lazy-load 的 lightbox 連結
      // 會被誤殺，圖載入後父 a 已 display:none——與巴哈姆特 bug 同型）。
      // v0.8.112：strong keyword（related / sponsored / 品牌 widget 命名）命中時
      // 不套內容圖豁免——圖片式廣告 banner（womany `<a class="related-block">` 包
      // 608px 促銷圖、無文字）結構與 lightbox 大圖撞型，但 strong class 是明確促銷
      // 訊號；正當內容照片的 lightbox 連結絕不會命名 related/sponsored，零誤殺。
      if (el.tagName === 'A' && anchorIsContentImageLink(el) && !shouldHideByStrongKeyword(el)) continue;
      hide(el, hidden);
    }
  }

  // v1.7.55：見上方呼叫端註解（figure 內的點擊觸發器覆蓋層）。
  function anchorIsFigureClickOverlay(el) {
    if (!el || !el.closest || !el.closest('figure')) return false;
    if (el.querySelector && el.querySelector('img, picture, video, svg image')) return false;
    let cs;
    try { cs = window.getComputedStyle(el); } catch (_) { return false; }
    if (!cs) return false;
    return cs.position === 'absolute' || cs.position === 'fixed';
  }

  // ---- 主文內：heading text heuristic ----------------------------------
  // 跨站 SPA 類站點（LINE Today / Next.js 類 emotion-style css-hash class）
  // 的 class 無語意，NOISE_KEYWORD_RE 無法命中文末推薦 / 相關列表 section。
  // 靠 heading 文字 match 跨站通用的 section 標題字樣（延伸閱讀 / 相關新聞 /
  // 更多文章 / 其他人也看 / 查看更多 等），hide 其所在的 `<section>` / `<aside>`
  // 容器。
  //
  // 為何 hide `closest('section, aside')` 而非 articleEl 的 direct child：
  // 前者精確命中「heading 所在的 section-level 容器」，只清該 section；
  // 後者會把 articleEl 下整個 direct child（如 column-wrapper）連同主文
  // 一起砍（chinatimes fixture 有「也許您會感興趣」h4 在 column-wrapper 的
  // 深層後代，direct-child 式 hide 會誤殺 column-wrapper 整個主文）。
  //
  // 保護：
  //   - heading text 長度 <= 20（主文副標不會這麼短剛好命中規則字）
  //   - 只 match h2/h3/h4（h1 是主標、h5/h6 罕用為推薦 section heading）
  //   - closest 結果為 null 時放棄 hide（conservative）
  //   - 不 hide 主文本身、主文祖先、PRESERVE_SEL 內部
  function hideInsideArticleByHeadingText(articleEl, hidden) {
    // 擴掃 h2-h4 + div/span（SPA 站如 LINE Today 用 div/span 做 header
    // 而非 semantic heading tag——「貼文 (166)」「熱門」「最新」「繼續看
    // 下去」都是 div/span）。對 div/span 只看 direct text（不抓子孫），
    // 且長度要 <= NOISE_HEADING_MAX_LEN，避免誤殺主文段落。
    // v0.8.4：加 h5/h6——roomie.tw 用 H5 做 footer「訂閱…電子報，看更多」CTA
    // heading。hide 由 NOISE_HEADING_TEXT_RE / EXT regex 把關，真副標（如
    // roomie 的 H5「帶我去世界的盡頭」）不含雜訊詞 → 不會誤殺；h5/h6 進掃只是
    // 讓「文字命中雜訊 pattern 的 h5/h6」也能被清。
    const semanticHeadings = Array.from(articleEl.querySelectorAll('h2, h3, h4, h5, h6'));
    // div / span / p / strong / em / b 候選（v0.7.28 加 p：cnyes 用
    // `<p>下一篇</p>` 當 navigation header；line today 用 div/span 包
    // section title；v0.7.190 加 strong/em/b：upmedia.mg 把「延伸閱讀」
    // 包在 `<strong>（延伸閱讀：）</strong>` 內——已有的 `延伸閱讀` pattern
    // 能匹配但原 selector 漏掃 strong/em/b tag）。對所有非 semantic heading
    // 的 direct text 仍套 NOISE_HEADING_MAX_LEN 過濾。
    const divSpanCandidates = Array.from(articleEl.querySelectorAll('div, span, p, strong, em, b'))
      .filter(el => {
        // strong/em/b 在 h2/h3/h4 內部時跳過——semantic heading 本身已在
        // semanticHeadings 列表中、用 textContent（含子孫）檢查。若再把
        // 內部的 strong 當獨立候選掃，其 direct text（不含 <a> 子孫）會
        // 比 heading textContent 短很多，繞過 max_len guard（upmedia.mg
        // `<h3><strong>（延伸閱讀：<a>...長文...</a>）</strong></h3>` 的
        // strong direct text 只有 7 chars，但 h3 textContent 29 chars）。
        const tag = el.tagName;
        if ((tag === 'STRONG' || tag === 'EM' || tag === 'B') &&
            el.closest('h2, h3, h4')) return false;
        const direct = Array.from(el.childNodes)
          .filter(n => n.nodeType === 3)
          .map(n => n.textContent).join('');
        const text = norm(direct);
        return text && text.length <= NOISE_HEADING_MAX_LEN_EXT;
      });
    const headings = semanticHeadings.concat(divSpanCandidates);
    for (const h of headings) {
      // 對 div/span/strong/em/b 只用 direct text（heading tag 用 textContent）
      // v0.8.45：用 normHeading（剝尾隨標點）——「More like this:」類收尾
      // 冒號讓 `$` 錨定 pattern miss（bbc culture 實測）。
      const isSemanticHeading = /^H[23456]$/.test(h.tagName);
      const text = isSemanticHeading
        ? normHeading(h.textContent)
        : normHeading(Array.from(h.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(''));
      if (!text) continue;
      // 雙層 max_len：既有 pattern 用嚴格 max_len（20），新 pattern 用寬鬆
      // max_len（40）。upmedia.mg 的 H3「延伸閱讀：＋連結文字」29 chars 命中
      // 延伸閱讀 pattern，但 walk-up guard 因主文用 <div> 不用 <p> 全 miss →
      // 整篇主文被 hide。既有 pattern 仍限 20 chars 避免此類 regression。
      const foldedText = foldZhVariants(text);
      const hitBase = text.length <= NOISE_HEADING_MAX_LEN && NOISE_HEADING_TEXT_RE.test(foldedText);
      const hitExt = text.length <= NOISE_HEADING_MAX_LEN_EXT && NOISE_HEADING_TEXT_EXT_RE.test(foldedText);
      if (!hitBase && !hitExt) continue;
      // v1.7.76：URL 形態文字不是 heading（見 isUrlLikeText；動態側同步）
      if (isUrlLikeText(text)) continue;
      if (isInPreserved(h)) continue;
      // v0.7.140：button 內 element 不該觸發 heading rule——button text 是 CTA
      // word（Subscribe / Follow / Read more 等）撞 heading keyword 是結構性
      // false positive；button 本身會被 hideInsideArticleAllButtons 無條件清，
      // 不需要 heading rule 走 walk-up fallback。
      //
      // substack reader hub 實機踩過：subscribe-btn 內 `<span class="button-text">
      // Subscribe</span>` 命中 `^subscribe$` heading rule，substack 標題用 <a>
      // 不是 <h1>、整個標題區塊沒任何 <p>（byline/description 用 div）、class
      // 全是 emotion hash 不含 title-anchor token——三道 anchor guard 全失效，
      // walk-up fallback 一路走到 article direct child wrapper 才停，把整段
      // 標題 + meta + byline + description + subscribe 區塊連坐 hide。
      //
      // 結構性通則：button 內 text 對 heading rule 來說恆是 false positive。
      if (h.closest('button')) continue;
      // 行內強調 ≠ section heading（v0.8.169 stratechery 修法、靜態+動態單一資料源）
      if (isInlineEmphasisInProse(h)) continue;
      // v1.6.4：heading 本身即 taxonomy tag chip 列（Shinkansen 翻譯後 tag label 如
      // 「看更多 / 更多主題」命中 heading regex）→ 該列自身即自足雜訊，hide 它就好、
      // **不 walk-up**。否則 resolveHeadingNoiseTarget 的 walk-up 會爬出這個小 tag 列、
      // 把含作者簡介的共用外層 wrapper（NYT `.bottom-of-article` 上層）整塊誤殺——翻譯後
      // 短中文 bio 段落達不到 wrapperContainsMainContentP 的 raw 100/300 門檻、被判「無主文
      // safe wrapper」（Jimmy 2026-07-02 cage instrument 揪出的作者簡介消失真兇）。tag 列
      // 判定走 hashtagClusterHideTarget（anchor 全 taxonomy href、與 label 語言無關），故
      // 翻譯成任何語言都命中；非 tag 列的一般 noise heading（<3 anchor）回 null、照常 walk-up。
      if (hashtagClusterHideTarget(h, articleEl)) { hide(h, hidden); continue; }
      // C5（v0.8.22）：target 解析 + hide 收斂到 resolveHeadingNoiseTarget
      // （含 closest('section,aside') → tooWide → walk-up fallback → tail-cleanup
      // / 最後防線 hide(h)）。與 checkDynamicNoise 單一資料源，消雙實作 drift。
      resolveHeadingNoiseTarget(h, articleEl, hidden);
    }
  }

  // ---- 主文內：heading 內 inline 動作連結（v0.8.45）------------------------
  // MediaWiki 類站每節 heading 旁有「[編輯]」動作連結（zh.wikipedia WK4
  // 實測：h2 內 span 包 `[ <a>編輯</a> ]`），light / dark 都殘留。
  // 結構通則（不綁 mw-editsection class）：heading（h1-h6）內、含 <a> 的
  // <span> wrapper、自身文字遠短於 heading 主文字（占比 < 30% 且 <= 12
  // chars）= 標題旁的動作 / 裝飾連結群（edit / share / anchor permalink /
  // New! badge），不是標題內容。連 wrapper 一起 hide（只 hide <a> 會留下
  // 括號殘渣）。
  // 誤殺邊界：連結式標題（h2 > a 直接包整個標題）無 span wrapper 或文字
  // 占比高，不命中；標題尾端的語意 small 註記（年份等）非 a 不命中。
  // 中文 heading 短（「歷史起源[編輯]」8 chars、span 占 0.5），純占比判定
  // 不可靠——「括號包裹」（[編輯] / (edit)）是動作連結的跨站視覺慣例，
  // 命中括號形即放行占比檢查。
  // 掃兩個位置（zh.wikipedia probe 實證新版 MediaWiki 兩種都有）：
  //   (a) heading 內部的 span（舊版皮膚 h2 > span.mw-editsection）
  //   (b) heading 的 wrapper 內 sibling span（新版 DIV.mw-heading > H2 +
  //       SPAN.mw-editsection——editsection 移出 h2）。wrapper 必須「純粹
  //       包標題」：文字量 ≈ heading + 短連結（<= headText + 15 chars），
  //       排除「heading 與大段內容同層」的一般容器。
  function hideInsideArticleHeadingActionLinks(articleEl, hidden) {
    // titleBodyLen：heading「本體」文字長（內部 span 場景 = headText 減
    // span 文字；sibling 場景 headText 本來就不含 span = headText 全長）。
    function maybeHideActionSpan(span, titleBodyLen, hidden) {
      if (span.dataset && span.dataset.jreadHidden === '1') return;
      if (!span.querySelector('a')) return;
      if (span.querySelector('img, picture, svg')) return; // icon 圖另有規則
      const t = norm(span.textContent);
      if (!t || t.length > 12) return;
      if (titleBodyLen < 2) return; // 標題本體必須存在
      const bracketed = /^[\[(（【〔].*[\])）】〕]$/.test(t.replace(/\s+/g, ''));
      if (!bracketed && t.length / (titleBodyLen + t.length) >= 0.3) return;
      // v3.28.5（review 2026-12-26 R2-03）：標題旁的作者名／日期連結不是動作連結。原本只看長度與占比：
      // 20 字的標題旁一顆 `<span><a href="/author/x">王小明</a></span>` 占比不到 0.3 → 作者連結被藏。
      // 括號形（[編輯]、(edit)）照舊清，不受這條影響
      if (!bracketed && (span.querySelector('time') || bylineTextProtects(t) ||
          Array.from(span.querySelectorAll('a')).some((x) => isAuthorProfileAnchor(x)))) return;
      hide(span, hidden);
    }
    // v2.5.26：長文案 / 多連結的括號動作連結群。上面那條的 12 字上限是按「[編輯]」
    // 「[edit]」校準的，同一個結構換個語言或多一個連結就超過：
    //   el 維基「[Επεξεργασία | επεξεργασία κώδικα]」33 字（開了視覺化編輯器的 wiki 都是
    //     兩個連結：編輯｜編輯原始碼；ar 維基同款，翻譯後變成「[編輯 | 編輯原始碼]」也超過）
    //   hi 維基「[संपादित करें]」14 字
    // 不靠字數、看結構：整串被括號包住、扣掉連結後只剩括號與分隔符（純連結小群），
    // 標題本體存在。上限 80 字只擋離譜的情況。
    function isBracketedLinkCluster(span) {
      if (!span.querySelector('a')) return false;
      if (span.querySelector('img, picture, svg')) return false;
      const t = norm(span.textContent);
      if (!t || t.length > 80) return false;
      if (!/^[\[(（【〔].*[\])）】〕]$/.test(t.replace(/\s+/g, ''))) return false;
      return isLinkOnlyCluster(span);
    }
    for (const h of articleEl.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (h.dataset && h.dataset.jreadHidden === '1') continue;
      const headText = norm(h.textContent);
      if (!headText) continue;
      // (a) heading 內部（headText 含 span 文字 → 本體 = 差值）
      for (const span of h.querySelectorAll('span')) {
        const bodyLen = headText.length - norm(span.textContent).length;
        maybeHideActionSpan(span, bodyLen, hidden);
        if (bodyLen >= 2 && !(span.dataset && span.dataset.jreadHidden === '1') &&
            isBracketedLinkCluster(span)) hide(span, hidden);
      }
      // (b) wrapper 內 sibling（wrapper 純粹包標題才掃；headText 即本體）
      const wrap = h.parentElement;
      if (wrap && wrap !== articleEl &&
          norm(wrap.textContent).length <= headText.length + 15) {
        for (const sib of wrap.children) {
          if (sib === h || sib.tagName !== 'SPAN') continue;
          maybeHideActionSpan(sib, headText.length, hidden);
        }
      }
      if (wrap && wrap !== articleEl && headText.length >= 2) {
        // v2.5.26：wrapper「純粹包標題」的另一種認法——不看字數，wrapper 裡除了標題
        // 就只有括號連結群（沒有任何其他元素或裸文字）。上面那條擋在 12 字上限的
        //（hi「[संपादित करें]」14 字、譯文「[編輯 | 編輯原始碼]」13 字）與 wrapper 超過
        // +15 的（el 33 字）都走這裡
        let pure = true;
        const clusters = [];
        for (const n of wrap.childNodes) {
          if (n === h) continue;
          if (n.nodeType === 3) { if (n.nodeValue.trim()) { pure = false; break; } continue; }
          if (n.nodeType !== 1) continue;
          if (n.tagName === 'SPAN' && isBracketedLinkCluster(n)) { clusters.push(n); continue; }
          pure = false; break;
        }
        if (pure) for (const c of clusters) hide(c, hidden);
      }
    }
  }

  // ---- 主文內：link text heuristic（CTA / 外連 / 訂閱推廣）-----------------
  // 對主文內 `<a>` 元素：text 命中 NOISE_LINK_TEXT_RE 則 hide。若 `<a>` 的
  // parent 是 `<p>` / `<div>` 且 a 文字占 parent 文字 80% 以上，hide parent
  // 整個段落；否則只 hide a 本身。
  // v2.2.17：平台「追蹤 / 偏好來源」端點連結（href 結構訊號，與文案語言無關）。
  // engadget 實證：「Add Engadget on Google:」是連結**外**的純文字 div、連結文字只剩
  // 「Google Discover」，v1.8.1 的文字句式比對兩邊都 miss；翻譯後文案再變一輪也
  // 一樣 miss。href 不會被翻譯改寫：profile.google.com/@站名（Google Discover
  // 追蹤頁）、google.com/preferences/source（偏好來源設定）、
  // news.google.com/publications/…（Google 新聞追蹤）都是平台的追蹤操作頁，
  // 正文引用 Google 新聞報導連的是 /articles/、/stories/，不在此列。
  // 2026-11-15 review A-13（Jimmy 裁定留在 cleaner）：host / path 住模組頂端的
  // PLATFORM_FOLLOW_HREF_RULES，這裡只剩「解析 href → 問純比對函式」。
  function isPlatformFollowHref(a) {
    if (!a || a.tagName !== 'A') return false;
    let u;
    try { u = new URL(a.getAttribute('href') || '', location.href); } catch (_) { return false; }
    return matchesPlatformFollowUrl(u.hostname, u.pathname);
  }

  // v2.5.9：句子裡的動作詞連結不清。「整個連結文字剛好等於動作詞」那兩組
  //（INLINE_ACTION_WORD_RE：log in / create an account / report / share…）本意是清
  // 動作按鈕，但規則只看連結自己的文字——連結是句子的一部分時，清掉就把句子挖洞：
  //   gitbook 「<a>Create an account</a> to get started with your first…」→「 to get started…」
  //   supabase「To get your Project URL, <a>log in</a>.」→「To get your Project URL, .」
  //   chinatalk 398 字訪談段落句中的「<a>report</a>」整個字不見
  // 放行條件（全部成立才放；只管非 strict、非 href 命中的連結。<button> 即使通過這裡
  // 也會被「所有互動按鈕一律清」那條規則清掉，不另外擋）：
  //   1. 連結文字整個等於動作詞（INLINE_ACTION_WORD_RE，詞表取自 NOISE_LINK_TEXT_RE）
  //   2. 連結內沒有圖片（img / picture）。行內 svg 小圖示不擋——gitbook 的句中外連
  //      連結尾端就帶一個 aria-hidden 的外連箭頭；是不是句子的一部分由 3–5 判定
  //   3. 所在段落是 <p> / <li>（中間只隔行內包裝：span / em / strong / b / i / u / mark / font）
  //   4. 段落扣掉所有連結 / 按鈕文字後，剩餘文字 CJK 權重 ≥ INLINE_ACTION_LINK_MIN_REST
  //      （20：supabase 那兩句剩 26 / 30；「Subscribers only <a>Learn more</a>」剩 18 不放）
  //   5. 連結接在句子裡：
  //      - 連結前面有字、且不是以句末標點收尾（句子正寫到一半）→ 連結文字不可是大寫
  //        開頭的拉丁字（句中突然大寫的「Subscribe」「Learn more」是按鈕標籤的寫法）
  //      - 連結在句首（前面沒字或前一句已收尾）→ 連結後面要直接接字（「Create an
  //        account to get started…」）；「Want more? <a>Subscribe</a>」這種獨立成句的不放
  // 放行＝只是不藏這個連結；整段是推廣文案時走的「整段清」（80% 佔比 / CTA_PROMO_P_RE /
  // strict）都在這條之前或之外，不受影響。這條驗「連結是不是句子的一部分」、不驗句子
  // 本身是不是推廣文案（推廣句裡的句中連結也會留下——原本也只是把句子挖洞、沒清掉句子）
  // 動作詞表的單一來源是 NOISE_LINK_TEXT_RE：從它的 source 取出「^(訂閱|…)$」與
  // 「^(view\s+…|applaud)(\s*\(\d+\))?$」兩組，不另抄一份（那條 regex 必須維持單行
  // literal——三支既有 spec 直接讀它的原始碼）。取不到（有人改了那兩組的開頭）就退成
  // 永不命中＝不放行、行為回到 v2.5.8；forcing：v259-inline-action-link-in-sentence.spec.js
  // 的受害樣本會紅
  function sliceRegexGroup(src, startMarker) {
    const i = src.indexOf(startMarker);
    if (i < 0) return null;
    let depth = 0;
    for (let k = i + 1; k < src.length; k++) {
      const ch = src[k];
      if (ch === '\\') { k++; continue; }
      if (ch === '(') depth++;
      else if (ch === ')') { depth--; if (depth === 0) return src.slice(i, k + 1); }
    }
    return null;
  }
  const INLINE_ACTION_WORD_RE = (() => {
    const zh = sliceRegexGroup(NOISE_LINK_TEXT_RE.source, '^(訂閱|');
    const en = sliceRegexGroup(NOISE_LINK_TEXT_RE.source, '^(view\\s+');
    if (!zh || !en) return /(?!)/;
    return new RegExp('(?:' + zh + '$)|(?:' + en + '(?:\\s*\\(\\d+\\))?$)', 'i');
  })();
  const INLINE_ACTION_LINK_MIN_REST = 20;
  const INLINE_WRAPPER_TAGS = new Set(['SPAN', 'EM', 'STRONG', 'B', 'I', 'U', 'MARK', 'FONT']);
  const SENTENCE_END_RE = /[.?!。？！:：…|｜·•\-–—>»]$/;
  function isInSentenceActionLink(a, text) {
    if (!INLINE_ACTION_WORD_RE.test(text)) return false;
    if (a.querySelector('img, picture')) return false;
    let para = a.parentElement;
    while (para && INLINE_WRAPPER_TAGS.has(para.tagName)) para = para.parentElement;
    if (!para || (para.tagName !== 'P' && para.tagName !== 'LI')) return false;
    let before = '', after = '', rest = '', seen = false;
    const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (a.contains(n)) { seen = true; continue; }
      if (seen) after += n.nodeValue; else before += n.nodeValue;
      const host = n.parentElement;
      if (!(host && host.closest && host.closest('a, button'))) rest += n.nodeValue;
    }
    if (NS.cjkWeightedLen(norm(rest)) < INLINE_ACTION_LINK_MIN_REST) return false;
    const prev = before.replace(/\s+$/, '');
    const next = after.replace(/^\s+/, '');
    const midSentence = prev.length > 0 && !SENTENCE_END_RE.test(prev);
    if (midSentence) return !/^[A-Z]/.test(norm(a.textContent));
    return /^[\p{L}\p{N}]/u.test(next);
  }

  // v2.5.56：連結裡只有圖片（img / picture，沒有其他字）時，第一張有 alt 的圖的 alt 當連結
  // 文案（只取第一張：newtalk 第二張是滑過時換上的圖，alt 多了「 (Hover)」，串起來就比不到）
  function imageOnlyLinkAltText(a) {
    for (const im of a.querySelectorAll('img')) {
      const t = norm(im.getAttribute('alt') || '');
      if (t) return t;
    }
    return '';
  }

  // v3.7.7：相對時間連結的例外。Trigger：stackoverflow 標題下資訊列「Asked <time>5 years
  // ago</time>｜Modified <a>1 year ago</a>」，連結被 NOISE_LINK_TEXT_RE 的「N … ago」分支清掉、
  //「Modified」標籤再被孤兒殼規則收掉（語料庫 KNOWN-ISSUES，Jimmy 2026-11-27 裁定兩邊都顯示）。
  // 那個分支是給推薦清單、留言串裡的時間戳連結用的；作者列裡的時間連結是文章的中繼資訊。
  // 判準（結構訊號）：連結文字整串就是相對時間；往上 3 層內、文字不超過 120 字的一列裡
  // 有連結以外的 <time>（作者列的日期錨）。推薦卡片的時間戳連結旁邊沒有另一個 <time>
  const RELATIVE_TIME_ONLY_RE = /^(?:\d+|an?|one)\s+(?:min(?:ute)?s?|hours?|days?|weeks?|months?|years?)\s+ago$/i;
  function isMetaRowRelativeTimeLink(a, text) {
    if (a.tagName !== 'A' || !RELATIVE_TIME_ONLY_RE.test(text)) return false;
    let up = a.parentElement;
    for (let i = 0; up && i < 3; i++, up = up.parentElement) {
      if (norm(up.textContent || '').length > 120) return false;
      for (const t of up.querySelectorAll('time')) {
        if (!a.contains(t) && norm(t.textContent || '')) return true;
      }
    }
    return false;
  }

  function hideInsideArticleByLinkText(articleEl, hidden, scope) {
    // 掃 `<a>` + `<button>`——CTA 按鈕類（訂閱 / 追蹤 / 關注）通常是 button
    // 而非 a，舊版只掃 a 漏網
    const links = scopedQueryAll(scope, articleEl, 'a, button');
    for (const a of links) {
      // v2.5.4：簡體寫法先摺成台灣寫法再比（只用於比對；一字換一字、長度不變）
      // v2.5.56：只裝圖片的連結，文案在圖片的 alt（newtalk 文末「將 newtalk 加入 Google
      // 偏好來源」推廣圖：連結沒有字、alt 才是 CTA 句；href 是 news.google.com/search，
      // 不在 v2.2.17 的端點表）。只在連結自己沒有字時改用 alt，句式比對不變
      const ownText = foldZhVariants(norm(a.textContent));
      const text = ownText || (a.tagName === 'A' ? foldZhVariants(imageOnlyLinkAltText(a)) : '');
      const textFromAlt = !ownText && !!text;
      // v2.2.17：平台追蹤端點 href 視同文字命中，但**不走 strict 整塊清**——同一列
      // 常有合法 metadata（Guardian：dateline 與「Prefer the Guardian on Google」
      // 同列），走下方一般路徑（連結占父層 80%+ 才藏父層、否則只藏連結）。
      // engadget 剩下的「Add … on Google:」說明句由 collapseOrphanLabelShells 收
      const hrefHit = isPlatformFollowHref(a);
      if (!text && !hrefHit) continue;
      const strictHit = isStrictCtaLink(a, text);
      if (!strictHit && !hrefHit) {
        if (text.length > NOISE_LINK_TEXT_MAX_LEN) continue;
        if (!NOISE_LINK_TEXT_RE.test(text)) continue;
        // v3.17.4（review 2026-12-03 A1-01）：文案來自圖片 alt 時，「整串等於單一動作詞」那一組
        //（share / post / report / flag / save / 分享 / 留言 / 收藏…）只在圖是圖示尺寸時才算。
        // alt 是圖片內容的描述，單字 alt 撞上動作詞的機率遠高於連結文字：內文
        // `<a href="flag-large.jpg"><img alt="Flag"></a>` 整張圖會被藏。句式型字樣
        //（newtalk「將 … 加入 Google 偏好來源」）不在這一組，不受影響；量不到尺寸（還沒
        // layout）當成內容圖、不清
        if (textFromAlt && INLINE_ACTION_WORD_RE.test(text)) {
          const im = a.querySelector('img');
          if (!im || !isIconSizedImg(im)) continue;
        }
      }
      // v2.5.26：figure 裡獨占一列的工具連結照清（pmc 每張圖下的「Open in a new tab」）。
      // figure 整體仍是 preserved——只放行「最近的 preserved 祖先是 figure（不是
      // figcaption / blockquote / summary）、連結不含媒體、父層除了這個連結沒有別的字」
      if (isInPreserved(a) && !isFigureToolRowLink(a, text)) continue;
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      // v2.5.9：句子裡的動作詞連結（「To get your Project URL, log in.」）不清
      if (!strictHit && !hrefHit && isInSentenceActionLink(a, text)) continue;
      // v3.7.7：作者列裡的相對時間連結（SO 標題下「Modified <a>1 year ago</a>」）不清
      if (!strictHit && !hrefHit && isMetaRowRelativeTimeLink(a, text)) continue;
      // strict CTA（立即報名 等活動 / 課程推廣鈕）：往上整塊清 promo banner
      // （標題 + 描述 + 報名鈕拆成多 sibling 的場景），避免只清按鈕留殘文。
      if (strictHit && hideStrictCtaPromoBlock(a, articleEl, hidden)) continue;
      // 嘗試 hide parent p / div：
      //   1. a 文字占 parent 文字 80% 以上（整段都是 CTA）
      //   2. parent 文字匹配 CTA_PROMO_P_RE（推廣段落，非主文——加入會員 /
      //      下載 APP / 中獎 等跨站 CTA 字樣）
      const parent = a.parentElement;
      let target = a;
      if (parent && (parent.tagName === 'P' || parent.tagName === 'DIV' || parent.tagName === 'LI')) {
        if (parent === articleEl) { /* 不升級 */ }
        else if (parent.contains(articleEl)) { /* 不 hide 主文祖先 */ }
        // v3.7.8：父層裡有連結以外的媒體就不升級——圖沒有字，「連結字佔 80%」照算，整張圖
        // 跟著清（thewoksoflife 食譜卡：照片＋「Print」連結同一個 div，v3.7.8 加 print 字樣後
        // 語料庫比對抓到照片一起消失）
        else if (Array.from(parent.querySelectorAll('img, picture, video, iframe, svg')).some((m) => !a.contains(m) && !m.closest('[data-jread-hidden="1"]'))) { /* 只清連結本身 */ }
        else {
          const parentText = foldZhVariants(norm(parent.textContent));
          // 2026-10-07 review A-02：regex 分支對 parent **全文**做 unanchored
          // 比對、無長度上限——noise link 直接掛在內文 wrapper 下（udn money
          // `story-flex-bt-wrapper` 2.3K 字 + 「看更多」實測有此結構）時，只要
          // 全文任一處提到「下載 APP」「加入會員」，整個 wrapper 就被當 CTA 段落
          // 清掉。補主文 guard：parent 含主文段落（單段 ≥ 100 / 累計 ≥ 300 /
          // 自身即散文 div）就不升級，只清 link 本身。ratio 分支（link 占 80%）
          // 分母大時本就不會命中，不動。
          if (parentText.length > 0 &&
              (text.length / parentText.length >= 0.8 ||
               (CTA_PROMO_P_RE.test(parentText) && !wrapperContainsMainContentP(parent)))) {
            target = parent;
          }
        }
      }
      if (target.dataset && target.dataset.jreadHidden === '1') continue;
      if (target === articleEl) continue;
      if (target.contains && target.contains(articleEl)) continue;
      hide(target, hidden);
    }
  }

  // ---- 標題旁響應式藏起來的 byline（v2.2.20）-------------------------------
  // aeon：手機版 `<p class="md:hidden">by X<button>+ BIO</button></p>` 是 h1 的兄弟，
  // 桌機版作者住在 aside 作者欄（連同站方推薦被 narrow 清掉）→ 卡片沒有作者。把那行
  // 的純文字合成一行 title-meta 放在原位（styler 的 byline 偵測會接手呈現，與
  // promoteOutsideTitleCarrierInto 的日期同一招；還原走 __titleClone path）。
  // review A-03(b)：改由 BYLINE_TEXT_STRONG_RE 推導（原本自己一份前綴詞，沒有
  // 「編輯 / 整理 / 報導 / 編譯」「written by」「作者：」）。前面三個是只有本規則用的
  // 寬鬆形狀：「作者 / 撰文」後直接接中文名、「由＋任意字」——本規則有「h1 的兄弟 <p>、
  // 被站方 display:none、權重 ≤ 80」的結構閘，放得起；它們不可搬進全檔共用的 STRONG
  // （「作者簡介」「由於…」開頭的內文會被當 byline）。`by\b`、「文／」已由 STRONG 涵蓋
  const SIBLING_BYLINE_RE = new RegExp('^(?:作者|撰文|由\\s*\\S)|' + BYLINE_TEXT_STRONG_RE.source, 'i');
  const SIBLING_BYLINE_MAX_WEIGHT = 80;
  // 去掉前綴詞取作者名（cardHasRenderedBylineFor 用）；詞表跟著 STRONG 的行首前綴補齊
  const SIBLING_BYLINE_PREFIX_RE = /^\s*(?:written\s+by|posted\s+by|by\b|authors?|作者|撰文|編輯|整理|報導|編譯|文|由)[\s:：／/|｜]*/i;
  const SIBLING_BYLINE_BODY_P_WEIGHT = 100;
  // 2026-11-15 review A-02：合成前先確認「卡片的標題區真的沒有這位作者」。響應式站
  // 常見兩份 byline 並排（`<p class="md:hidden">By X</p>` ＋ `<… class="hidden
  // md:block">By X · 日期</…>`），桌機寬度下第二份可見且留在卡片——照樣合成就是兩行
  // 作者（合成頁 probe：HEAD 卡片出現「By Jane Doe」「By Jane Doe · November 3, 2026」
  // 各一行）。判定：藏起來那行去掉前綴詞後的作者名，出現在「第一個主文段落之前」某個
  // 仍有渲染的元素文字裡（不分大小寫）就不合成。
  //   - 上界取第一個主文段落（可見 <p>、CJK 權重 ≥ 100）：文末作者簡介、內文提到作者
  //     名都不算「已有作者列」
  //   - heading 不算（標題本身含作者名的專欄）；包住藏起來那行或包住主文段落的祖先
  //     不算（它們的 textContent 含藏起來那行 / 整篇內文）
  function cardHasRenderedBylineFor(articleEl, hiddenP, bylineText) {
    const prefixM = foldZhVariants(bylineText).match(SIBLING_BYLINE_PREFIX_RE);
    const name = norm(prefixM ? bylineText.slice(prefixM[0].length) : bylineText).toLowerCase();
    if (NS.cjkWeightedLen(name) < 4) return false;
    // HEADING 訊號：含 sr-only——給螢幕閱讀器的「By Jane Doe」不算卡片已有作者列（A1-05）
    const rendered = (el) => isRenderedInChain(el, NS.SITE_HIDDEN_SIGNALS.HEADING, articleEl, true);
    const firstBody = firstBodyParagraph(articleEl, { min: SIBLING_BYLINE_BODY_P_WEIGHT, skip: hiddenP }); // A1-03
    // 用 TreeWalker 依文件順序走、碰到第一個主文段落就停——不走 clean() 的全元素快取
    //（這條跑在搬移類規則之後，快取可能是舊的），也不必為了開頭幾個元素建整份清單
    const walker = document.createTreeWalker(articleEl, NodeFilter.SHOW_ELEMENT);
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (el === firstBody) break;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      if (/^H[1-6]$/.test(el.tagName) || el.closest('h1, h2, h3, h4, h5, h6')) continue;
      if (el === hiddenP || hiddenP.contains(el) || el.contains(hiddenP)) continue;
      if (firstBody && el.contains(firstBody)) continue;
      if (!norm(el.textContent).toLowerCase().includes(name)) continue;
      if (rendered(el)) return true;
    }
    return false;
  }
  function surfaceResponsiveHiddenByline(articleEl, hidden) {
    const h1 = articleEl.querySelector('h1');
    if (!h1 || !h1.parentElement) return;
    for (const p of h1.parentElement.children) {
      // v2.5.22：載體補 <div>（quantamagazine：`<div class="post__title__author-date">By X
      // <日期></div>` 在桌機寬度被站方 media query 藏掉、作者改住側欄，側欄連同訂閱
      // 表單被清 → 卡片沒有作者，Jimmy 2026-11-18 語料庫審查）。div 比 p 寬鬆，另加
      // 「裡面沒有標題 / 媒體」一道閘（文字形狀與權重上限照舊）。
      if ((p.tagName !== 'P' && p.tagName !== 'DIV') || p.querySelector('[data-jread-title-meta]')) continue;
      if (p.tagName === 'DIV' && p.querySelector('h1, h2, h3, h4, img, picture, video, iframe, figure')) continue;
      if (window.getComputedStyle(p).display !== 'none') continue;
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      const clone = p.cloneNode(true);
      for (const b of clone.querySelectorAll('button, [role="button"]')) b.remove();
      const text = norm(clone.textContent);
      if (!SIBLING_BYLINE_RE.test(foldZhVariants(text)) || NS.cjkWeightedLen(text) > SIBLING_BYLINE_MAX_WEIGHT) continue;
      if (cardHasRenderedBylineFor(articleEl, p, text)) return;
      const meta = document.createElement('div');
      meta.setAttribute('data-jread-title-meta', '1');
      meta.textContent = text;
      p.parentNode.insertBefore(meta, p.nextSibling);
      hidden.push({ el: meta, __titleClone: true });
      return;
    }
  }

  // ---- 主文內：粗體冒號標籤 + 同站純連結清單（v2.2.20）----------------------
  // 翻譯無關的推薦清單結構訊號。文字規則（NOISE_HEADING_TEXT_RE）只認原文措辭，
  // 翻譯後「More like this:」變「更多這樣的：」就漏網（bbc 20fcd0）；而 cnbc 的
  // 「Don't miss:」即使原文命中也只藏到標籤本身、ul 留成孤兒清單。結構是 CMS 編輯
  // 手插推薦的固定形狀：
  //   <p><b>標籤：</b></p> + <ul><li><a>標題</a></li>…</ul>（cnbc）
  //   <p><b>標籤：</b></p> + <p>• <a>標題</a></p> × N（bbc）
  // 正文「Sources:」類清單多半連外站、連結文字短或項目多；h2–h6 標的段落是作者
  // 明示的 section（文件站 See also），都不在此列。五道 gate：標籤全粗體且冒號結尾 /
  // 非 semantic heading / 2–8 條連結 / 清單除連結外沒有文字 / 每條連結同站、非本頁、
  // 文字像標題（CJK 權重 ≥ LABELED_LIST_MIN_LINK_WEIGHT）。
  const LABELED_LIST_MIN_LINK_WEIGHT = 16;
  const LABELED_LIST_MAX_LABEL_WEIGHT = 40;
  const LABELED_LIST_MAX_ITEMS = 8;
  function isBoldColonLabel(el) {
    if (!el || (el.tagName !== 'P' && el.tagName !== 'DIV')) return false;
    if (el.children.length !== 1) return false;
    const text = norm(el.textContent);
    // v2.5.34：標籤收尾也認「》」「»」（台灣媒體慣用「熱門推薦》」「延伸閱讀》」，forum.ettoday 實證）
    if (!/[:：》»]$/.test(text) || NS.cjkWeightedLen(text) > LABELED_LIST_MAX_LABEL_WEIGHT) return false;
    let inner = el;
    while (inner.children.length === 1 && !/^(?:B|STRONG)$/.test(inner.tagName)) {
      inner = inner.children[0];
    }
    return /^(?:B|STRONG)$/.test(inner.tagName) && norm(inner.textContent) === text;
  }
  // 主網域的品牌段：news.bbc.co.uk / www.bbc.com 都是 bbc（bbc 72242f 頁在 .com、推薦
  // 連結指向 .co.uk，同媒體跨國別網域）
  function siteBrandLabel(host) {
    const parts = host.toLowerCase().split('.');
    parts.pop();
    if (parts.length > 1 && /^(?:co|com|net|org|ac|gov|edu)$/.test(parts[parts.length - 1])) parts.pop();
    return parts[parts.length - 1] || host;
  }
  // 2026-11-15 review A-09：「這條連結指向同站的另一篇」原本三種寫法散在五處
  // （品牌段相等 / origin 相等 / hostname 相等），收成這一份；三種政策是各規則
  // 當初實測定下的嚴格度，以參數保留、不合併：
  //   'origin'  協定＋主機＋埠完全相同（整卡連結 figure、行內他篇推薦段——站外
  //             連結是出處 / 授權，review A-14）
  //   'host'    hostname 相同（文末 teaser 清單）
  //   'brand'   主網域品牌段相同（粗體標籤清單、標題連結群——bbc.com ↔ bbc.co.uk
  //             同媒體跨國別網域）。任一端在共用主機平台（SHARED_HOST_PLATFORM_
  //             SUFFIXES）時退回 hostname 相等（去 www.）：合成頁真 Chromium 實證
  //             alice.substack.com 文中「Further reading:」列三篇別人的 substack，
  //             品牌段都是 substack → 整份參考清單被當同站推薦藏掉
  // 三種都要求不是本頁自連結（本頁自連結不是「他篇」）。
  //
  // review 2026-12-03 A1-06：「本頁自連結」原本三處各寫一份、定義不同（這裡是 pathname 逐字
  // 相等、不看 origin；headingOtherPageLinkShare 與 isSingleTeaserCard 是 origin 相同＋去尾
  // 斜線的 pathname 相同）。收成 isSamePageUrl：
  //   - pathname 去尾斜線後相同才可能是本頁
  //   - 本頁網址帶 query、而且連結與本頁同 origin 時，query（去掉追蹤參數）也要相同——
  //     以 query 分頁的站（/?p=123、/article.php?id=5）每篇文章的 pathname 都一樣，只比
  //     pathname 會把所有同站文章當成本頁，推薦卡、標題連結群的判定全部不啟動
  //   - 本頁沒有 query 時不看連結的 query（/a?share=x、/a?replytocom=3 仍是本頁）
  //   - opts.sameOriginOnly：不同 origin 一律不算本頁（兩個呼叫端原本的定義）；入口這邊
  //     維持「別的 host 上同一個 pathname 也當本頁」（bbc.com ↔ bbc.co.uk 同一篇）
  const TRACKING_QUERY_KEY_RE = /^(?:utm_[a-z_]+|fbclid|gclid|mc_[a-z]+|ref|ref_src|source)$/i;
  function comparableQuery(search) {
    let sp;
    try { sp = new URLSearchParams(search || ''); } catch (_) { return String(search || ''); }
    const pairs = [];
    sp.forEach((v, k) => { if (!TRACKING_QUERY_KEY_RE.test(k)) pairs.push(k + '=' + v); });
    return pairs.sort().join('&');
  }
  function normUrlPath(p) { return (p || '').replace(/\/+$/, '') || '/'; }
  function isSamePageUrl(u, opts) {
    if (!u) return false;
    const sameOrigin = u.origin === location.origin;
    if (!sameOrigin && opts && opts.sameOriginOnly) return false;
    if (normUrlPath(u.pathname) !== normUrlPath(location.pathname)) return false;
    if (!sameOrigin) return true;
    const here = comparableQuery(location.search);
    return !here || here === comparableQuery(u.search);
  }
  function urlIsSameSiteArticle(u, policy) {
    if (!u || isSamePageUrl(u)) return false;
    if (policy === 'origin') return u.origin === location.origin;
    if (policy === 'host') return u.hostname === location.hostname;
    if (!/^https?:$/.test(u.protocol)) return false;
    if (isSharedHostPlatformHost(u.hostname) || isSharedHostPlatformHost(location.hostname)) {
      const bare = h => h.toLowerCase().replace(/^www\./, '');
      return bare(u.hostname) === bare(location.hostname);
    }
    return siteBrandLabel(u.hostname) === siteBrandLabel(location.hostname);
  }
  function isSameSiteArticleLink(a) {
    let u;
    try { u = new URL(a.getAttribute('href') || '', location.href); } catch (_) { return false; }
    return urlIsSameSiteArticle(u, 'brand');
  }
  // 回傳區塊內的連結；區塊有連結以外的文字（項目符號不算）→ null
  function linksIfLinkOnly(block) {
    const links = Array.from(block.querySelectorAll('a'));
    if (!links.length) return null;
    let rest = norm(block.textContent);
    for (const a of links) rest = rest.replace(norm(a.textContent), '');
    return rest.replace(/[\s•·▪‣*\-–—:：]/g, '') ? null : links;
  }
  // 清單中間「不算斷點」的區塊：空廣告殼；已被別條規則清掉的段落；站方立場聲明
  //（v2.5.34：forum.ettoday 的推薦清單中間夾一段「●以上言論不代表本網立場…點此投稿」，
  // 它後面還有一條推薦連結；聲明句型與文末聲明規則共用 TAIL_DISCLAIMER_RE）
  function isTransparentListGap(n) {
    const t = norm(n.textContent);
    if (!t) return true;
    if (n.dataset && n.dataset.jreadHidden === '1') return true;
    return NS.cjkWeightedLen(t) <= TAIL_DISCLAIMER_MAX_WEIGHT && TAIL_DISCLAIMER_RE.test(t);
  }
  function nextBlockAcrossWrappers(el, articleEl) {
    let c = el;
    for (let up = 0; up < 6; up++) {
      let n = c.nextElementSibling;
      while (n && isTransparentListGap(n)) n = n.nextElementSibling;
      if (n) {
        for (let down = 0; n && n.tagName !== 'P' && down < 6; down++) n = n.firstElementChild;
        return n;
      }
      c = c.parentElement;
      if (!c || c === articleEl) return null;
    }
    return null;
  }
  // 2026-11-15 review A-12：接 scope 進 DYNAMIC_SCOPED_RULES（批 4 A-09 慣例）。
  // 動態側的候選除了新節點自身 / 其內的標籤，還要回頭看新節點「前一個兄弟」——
  // 標籤先在、清單晚插入時（合成頁真 Chromium 實證兩種時序都漏），標籤不在
  // scope 內。標籤已被別條規則藏掉不跳過（cnbc：文字規則只藏到標籤、清單要靠這條
  // 收；hide() 本身冪等）。
  function hideInsideArticleLabeledLinkLists(articleEl, hidden, scope) {
    const labels = scopedQueryAll(scope, articleEl, 'p, div');
    if (scope && scope !== articleEl && scope.previousElementSibling) {
      labels.push(scope.previousElementSibling);
    }
    for (const label of labels) {
      if (!isBoldColonLabel(label) || isInPreserved(label)) continue;
      // 清單形狀：ul/ol 一張，或連續 <p>（bbc 把 N 條連結用 <br> 排在同一個 <p>）
      const blocks = [];
      const first = label.nextElementSibling;
      if (first && (first.tagName === 'UL' || first.tagName === 'OL')) blocks.push(first);
      else {
        // 連續 <p>；走到父層尾端時可跨 wrapper（bbc 每條連結各佔一個 LayoutBlock，
        // 只有第一條與標籤同層）
        let s = first;
        while (s && s.tagName === 'P' && linksIfLinkOnly(s)) {
          blocks.push(s);
          s = nextBlockAcrossWrappers(s, articleEl);
        }
      }
      if (!blocks.length) continue;
      const perBlock = blocks.map(linksIfLinkOnly);
      if (perBlock.some(l => !l)) continue;
      const links = perBlock.flat();
      if (links.length < 2 || links.length > LABELED_LIST_MAX_ITEMS) continue;
      if (!links.every(a => NS.cjkWeightedLen(norm(a.textContent)) >= LABELED_LIST_MIN_LINK_WEIGHT)) continue;
      // v2.5.34：原本要求「每條都是同站文章」；站方推薦清單常在尾端混一條粉絲團 /
      // 購物推廣（forum.ettoday：3 篇同站文章＋FB 粉專＋購物站）整串放過。改成同站文章
      // 至少 2 條、且佔三分之二以上——「Sources:」類出處清單以外站為主，仍不命中
      const same = links.filter(isSameSiteArticleLink).length;
      if (same < 2 || same * 3 < links.length * 2) continue;
      hide(label, hidden);
      for (const b of blocks) hide(b, hidden);
    }
  }

  // ---- 主文內：hashtag link cluster（文末 #tag 列表）---------------------
  // 結構特徵（非站點特判）：article 內任一 P / DIV 的「子 link」中，**多數
  // 文字以 # 開頭**且**自身 direct text 幾乎全是這些 hashtag 連結**——這是
  // 跨站常見的文末 tags / labels widget（cna 實測：文末「#一帶一路 #中國
  // #台灣 #伊斯蘭國...」，每個都是 `<a>#...</a>` 在無 class 的 P 內）。
  // 對 reader mode「純閱讀」定位、tags 是 navigation chrome，不屬於主文。
  //
  // 通則條件（避免誤殺主文段落含個別 #hashtag 字串）：
  //   - container 內 a 數量 >= HASHTAG_MIN_COUNT
  //   - 命中下列任一「tag bar」判定：
  //       (a) >= HASHTAG_RATIO 的 a.textContent 以 # 開頭，或
  //       (b) hashtag a 絕對數 >= HASHTAG_MIN_COUNT 且**其餘非 # anchor 全是
  //           短連結（<= TAG_BAR_ANCHOR_MAX_LEN 字）**——典型「分類連結 +
  //           hashtag」混排的 meta/tag bar（roomie.tw .single-meta 實測：
  //           TRAVEL/CULTURE + 一日百元生活圈 兩個分類連結 + 6 個 #tag，
  //           ratio=6/8=0.75 卡在 0.8 門檻下漏網。桌面被站方 CSS media query
  //           `.mobile-info{display:none}` 藏住、手機才顯示 → iOS 專屬殘留）。
  //           非 # anchor 也是短連結 = 整列都是 navigation chrome、非主文敘述。
  //   - container 的 direct text（不抓子孫）<= HASHTAG_NARRATIVE_TEXT_MAX
  //     字（避免「敘述+一個 #tag link」的主文段落）
  //   - container 內**所有非 anchor 的長文字（>= 50 字 block）** 數 = 0
  //     （避免誤殺含主文 p 的外層 wrapper：cna 真實 DOM 中 DIV.paragraph
  //      含 5 段長 p + articlekeywordGroup，沒此 guard 會把整個 paragraph
  //      wrapper hide、主文消失。實測 2026-05-13 fixture sanity check 才
  //      抓到此 bug，補上 forcing function）。
  const HASHTAG_MIN_COUNT = 3;
  const HASHTAG_RATIO = 0.8;
  const HASHTAG_NARRATIVE_TEXT_MAX = 5;
  // v1.8.11：hashtagClusterHideTarget 的 hasMainBlock guard 改用 CJK 權重長度
  // （NS.cjkWeightedLen，中日韓字算 2、其餘算 1）量這個門檻——中文一個字的
  // 資訊量約等於兩個拉丁字元，同一句「這是實質內容、不是 tag chip」的話，
  // 中文版的 raw 長度永遠只有拉丁版的一半，門檻按拉丁校準時對中文站失效。
  // theinitium.com 實證（Jimmy 2026-09-04）：post-hero 標題區 = 3 個
  // `/tag/*` chip + `<h1>` 標題（45 字）+ 摘要 `<p>`（35 字）同一個
  // `div[data-post-hero-content]`。兩個 block 都低於 raw 50 → hasMainBlock
  // 為 false → 整個標題區被當純 tag bar 隱藏、閱讀模式完全沒有標題。
  // 權重後 h1=74 / p=64，guard 正常生效。同族先例：v0.8.141 短中文標題長度
  // 門檻、v1.7.40 detector title gate。
  //
  // 為何 hideInsideArticleDirectChildLinkBlocks 的兩個呼叫點（hasLongP /
  // subtreeHasLongNonAnchorText）**刻意維持 raw 長度**：那裡守的是「推薦
  // card grid 不要整塊 hide」，改權重會把門檻對中文站有效地砍半 → 中文站
  // 常見的 20~25 字卡片摘要就足以讓整片推薦區豁免、雜訊反而漏網。
  // tag bar 這側沒有對稱風險——tag chip 本身包在 <a> 內（掃描時 skip），
  // 非 anchor 的 <li>/label 不可能長到 25 個中文字。
  const HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN = 50;
  const TAG_BAR_ANCHOR_MAX_LEN = 24;  // 分類/標籤連結屬短文字；超過視為敘述性連結
  // v0.8.77：taxonomy href 訊號——tag chip 的 `#` 常是 CSS `::before` 裝飾、不在
  // anchor textContent 內（0xkato.xyz Ghost 站 `<a class="item">機器學習</a>` +
  // `.item::before{content:'#'}`，翻譯後文字變中文、`#` 仍只在 ::before）。純看
  // 文字起手 `#` 會 0 命中、整列 tag chip 漏網。改加判 href 是否指向分類/標籤
  // taxonomy 頁（Ghost `/tags/#x`、WP `/tag/x/`・`/category/x/`、Medium `/tag/x`
  // 等跨 CMS 慣例）——href 不隨翻譯改、是比文字 / class 更穩的結構訊號。
  // v1.5.25：加 `search`——upmedia.mg 文末標籤列（.news-foot > .news-label）的
  // tag chip 連到站內搜尋頁 `/search/<關鍵字>`（用 search 結果頁當 tag landing，
  // 跨 CMS 慣例）。Jimmy 2026-06-30 回報「文章末尾還有些許雜訊」根因。cluster
  // guard（>=3 短 anchor + 無主文長段落 + 無媒體 + 無 <time>）防單一 /search/
  // 連結誤殺。注意 `search(?:es)?` 不可寫成 `searches?`（後者要 "searche"）。
  const TAXONOMY_HREF_RE = /\/(tags?|categor(?:y|ies)|topics?|labels?|search(?:es)?)(\/|$|#|\?)/i;
  // v1.6.2：tag chip 列常帶 label 前綴（「See more on:」「Filed under」「Topics」
  // 等 CMS 慣例）。label 文字會超過 HASHTAG_NARRATIVE_TEXT_MAX 被敘述文字 guard
  // 誤擋——NYT 文末 `.bottom-of-article > div`（「See more on: <a>topic</a>…」，
  // anchor 全指 /topic/ taxonomy 頁）漏網根因（Jimmy 2026-07-02 NYT 實測）。
  // 剝掉 chip 間分隔符後若整段剛好**只是** tag label（非敘述）就放行敘述 guard。
  // 錨定 `^…$` 確保只放行純 label，narrative 段落（含 label 起手 + 後續敘述）不命中。
  const TAG_LABEL_RE = /^(see\s+more\s+(on|about|from)|more\s+(on|from|about)|filed\s+under|related\s+topics?|topics?|tags?|labels?|categor(?:y|ies)|explore\s+(more\s+)?(on|about)|in\s+this\s+(article|story))$/i;
  // v1.6.3：TAG_LABEL_RE 是英文白名單，Shinkansen 翻譯後 label 變中文（Google MT
  // 把「See more on」譯成「看更多 / 更多主題 / 更多關於 / 參見」等不定字串），英文
  // rule 全 miss、中文 heading regex 只湊巧命中「看更多 / 查看更多」等少數詞——tag 列
  // 翻譯後漏網（Jimmy 2026-07-02 NYT translate-first 實測，「更多主題」類譯法逃過兩條
  // 文字 path）。翻譯無關的純結構訊號＝anchor href：taxonomy 連結（/topic/ /tag/ …）
  // 不隨翻譯改。故補「**全部** anchor 皆 taxonomy chip（hashtagHits === anchors.length）
  // + 自身 label 文字夠短」時豁免敘述 guard，不看 label 語言。label 長度上限防「短敘述
  // + 3 個剛好都 taxonomy 的連結」誤殺（純 tag label 通常 <= 8 CJK 字；敘述句更長 or
  // 走 <p> 被 hasMainBlock guard 擋）。
  const TAG_LABEL_MAX_LEN = 16;
  // v2.5.26：一兩顆 chip 的標籤列、清單型標籤列（github.blog 文末「Tags:」＋兩顆
  // `/tag/…`、qiita 標題下 `ul > li > a[href="/tags/…"]` 兩顆——都低於 HASHTAG_MIN_COUNT
  // 的三顆門檻；github.blog 原文頁是被側欄規則順手帶走的，翻譯後那條不再命中才露出來）。
  // 顆數少、誤傷風險高，所以走嚴格版，四個條件缺一不可：
  //   1. 至少 TAXONOMY_PAIR_MIN 顆，而且**每一個**連結的 href 都指向 taxonomy 頁
  //      （/tag/ /tags/ /category/ /topics/ …；href 不隨翻譯改）——不認文字起手的 `#`
  //   2. 每顆 chip 都是短文字（<= TAG_BAR_ANCHOR_MAX_LEN）
  //   3. 連結以外的文字（整個子樹，含「Tags:」這種包在 h2 / span 裡的標籤）只剩一個短
  //      標籤＋分隔符
  //   4. 不夾在主文段落中間（isSandwichedByBodyParagraphs）——標籤列住在標題區或文末；
  //      文件站內文裡「連到 /topics/… 的兩三條清單」（Django 文件的網址就帶 /topics/）
  //      前後都有內文段落，不收
  // 清單容器（ul / ol）不論顆數一律走這個嚴格版。只有一顆的不收：單一分類連結可能是
  // 標題上方的欄目名或內文裡獨立一行的連結，結構訊號不足。
  const TAXONOMY_PAIR_MIN = 2;
  function isSandwichedByBodyParagraphs(el, articleEl) {
    let before = false, after = false;
    for (const p of articleEl.querySelectorAll('p')) {
      if (el.contains(p)) continue;
      if (!isBodyParagraph(p, articleEl, { ref: el })) continue; // A1-03：單一入口
      if (el.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) { after = true; if (before) return true; }
      else { before = true; if (after) return true; }
    }
    return false;
  }
  // 單一 element 是否為 taxonomy / tag-chip 列（靜態 sweep 與動態 observer 單一資料源）。
  // 命中回傳該 el（呼叫端 hide），否則 null。
  function hashtagClusterHideTarget(el, articleEl) {
    if (!el || el === articleEl) return null;
    if (el.dataset && el.dataset.jreadHidden === '1') return null;
    if (isInPreserved(el)) return null;
    if (el.contains && el.contains(articleEl)) return null;
    const anchors = el.querySelectorAll('a');
    // v2.5.26：一兩顆 chip 的標籤列（見 TAXONOMY_PAIR_MIN 註解）另走較嚴的條件
    const fewChips = anchors.length < HASHTAG_MIN_COUNT;
    if (fewChips && anchors.length < TAXONOMY_PAIR_MIN) return null;
    // tag chip 認定：anchor 文字起手 `#`（文字型 hashtag）或 href 指向 taxonomy
    // 頁（裝飾型 #、純分類連結）。兩者皆「navigation chrome、非主文」。
    let hashtagHits = 0;
    let nonHashAllShort = true;
    let taxonomyHrefHits = 0, allAnchorsShort = true, anchorTextLen = 0;
    for (const a of anchors) {
      const at = norm(a.textContent);
      const href = a.getAttribute('href') || '';
      const isTaxHref = TAXONOMY_HREF_RE.test(href);
      if (isTaxHref) taxonomyHrefHits++;
      if (at.length > TAG_BAR_ANCHOR_MAX_LEN || !at.length) allAnchorsShort = false;
      anchorTextLen += at.length;
      if (at.startsWith('#') || isTaxHref) hashtagHits++;
      else if (at.length > TAG_BAR_ANCHOR_MAX_LEN) nonHashAllShort = false;
    }
    // 清單容器（ul / ol）與一兩顆 chip 的列走嚴格版：每個連結都是 taxonomy href 的
    // 短 chip、連結以外的文字只剩一個短標籤、而且不夾在主文段落中間
    const strictPath = fewChips || el.tagName === 'UL' || el.tagName === 'OL';
    if (strictPath) {
      if (taxonomyHrefHits !== anchors.length || !allAnchorsShort) return null;
      const rest = norm(el.textContent).length - anchorTextLen;
      if (rest > TAG_LABEL_MAX_LEN + anchors.length * 2) return null; // 每顆 chip 容許一兩個分隔符
      if (isSandwichedByBodyParagraphs(el, articleEl)) return null;
    } else {
      const ratioPass = hashtagHits / anchors.length >= HASHTAG_RATIO;
      const tagBarPass = hashtagHits >= HASHTAG_MIN_COUNT && nonHashAllShort;
      if (!ratioPass && !tagBarPass) return null;
    }
    // 媒體 guard：純 tag bar 不含媒體。`querySelectorAll('a')` 是遞迴的，
    // 若 el 是外層 wrapper（含 .single-meta tag 列 + 主圖 figure），會在此
    // 被命中而把 hero 圖一起 hide（roomie.tw .mobile-info 實測：6 hashtag
    // + hero 768x461 同一 DIV 內 → 修法初版誤殺 hero）。含媒體 → skip 外層，
    // 留給內層純 tag bar（.single-meta，無 img）被精準命中。
    if (el.querySelector('img, picture, video, iframe, figure, svg')) return null;
    // direct text 扣除子孫 = 自身 textNode
    const directText = norm(Array.from(el.childNodes)
      .filter(n => n.nodeType === 3)
      .map(n => n.textContent).join(''));
    // v1.6.2：剝分隔符後若整段是 tag label（見 TAG_LABEL_RE）就豁免敘述文字 guard。
    // v1.6.3：或「全 anchor 皆 taxonomy chip + label 夠短」（翻譯無關結構訊號，見
    // TAG_LABEL_MAX_LEN 註解）——涵蓋 Shinkansen 翻譯後 label 變任意語言的情況。
    const directTextSansSep = directText.replace(/[,:;|·•/、，；：]+/g, ' ').replace(/\s+/g, ' ').trim();
    const allTaxonomyChips = hashtagHits === anchors.length;
    const labelExempt = TAG_LABEL_RE.test(directTextSansSep) ||
      (allTaxonomyChips && directTextSansSep.length <= TAG_LABEL_MAX_LEN);
    if (!labelExempt && directText.length > HASHTAG_NARRATIVE_TEXT_MAX) return null;
    // 主文 guard：el 內若有任一非 anchor 的長 text block（p / h* / li /
    // blockquote 自身 textContent >= 50 字），代表 el 是含主文的 wrapper、
    // 非純 tag cluster。skip。
    let hasMainBlock = false;
    for (const block of el.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote')) {
      if (block.closest && block.closest('a')) continue;
      if (NS.cjkWeightedLen(norm(block.textContent)) >= HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN) {
        hasMainBlock = true;
        break;
      }
    }
    if (hasMainBlock) return null;
    // v1.5.6 byline/dateline 保護：cluster 含 <time> = 發表日期 + 分類 tag 的
    // meta 列（非純 hashtag bar）。bellingcat `.singular__content__text__meta`
    // 實測：「April 9, 2026」(<time>) 與分類連結 Cybersecurity/Hacking/Hungary
    // 同 div，taxonomy href 命中 hashtag 判定整列被砍、發表日期連坐消失。
    // 純 hashtag/tag bar 不含 <time>，此 guard 只放行「日期 + tag」dateline。
    if (el.querySelector('time')) return null;
    // v2.5.55：作者頁連結＝作者列。twreporter 的 metadata 容器把分類、日期（純文字 div，
    // 不是 <time>）、作者（`/authors/…`）、標籤包在一起，標籤顆數讓整個容器過了 ratio，
    // 作者與日期連坐消失。外層不收；裡面只裝標籤的那一層照樣由本函式各自命中
    if (clusterContainsAuthorProfileLink(el)) return null;
    return el;
  }
  function hideInsideArticleHashtagClusters(articleEl, hidden) {
    // v2.5.26：候選補 ul / ol（qiita 標題下的標籤是 `ul > li > a[href="/tags/…"]`，
    // 外層 div 還裝著標題與作者，只有 ul 自己是純標籤列）
    const candidates = articleEl.querySelectorAll('p, div, ul, ol');
    for (const el of candidates) {
      if (hashtagClusterHideTarget(el, articleEl)) hide(el, hidden);
    }
  }

  // ---- 主文內：figure 內 position:absolute credit overlay --------------
  // 結構特徵（非站點特判）：editorial 站點（BBC / Guardian / NYT / WaPo 類）
  // 慣例在 `<figure>` 主圖右下角浮一個 `position: absolute` 的 SPAN/DIV
  // credit overlay（深色背景 + 淺色字、約 12px font），文字內容多半重複
  // 出現在 `<figcaption>` 的 "(Credit: ...)" 段落裡。reader mode 下：
  //   1. 圖片寬度被 styler 重排，原站 absolute top/left 算的位置基準失效
  //      → overlay 落在圖片內容區域上、跟圖案紋路混在一起遮文字
  //   2. 即使位置正確，圖片下方的 `<figcaption>` 已含 "(Credit: ...)" 重複
  //      info，overlay 純屬視覺裝飾、無閱讀價值
  // 通則：當 `<figure>` 含 `<figcaption>` 時，figcaption 是 canonical caption；
  // 同 figure 內任何 `position: absolute|fixed` 且帶 direct text 的 SPAN/DIV/
  // P/SMALL 視為 credit overlay → hide。位置定義是純結構特徵（CSS computed
  // position），無 hostname / class 綁定，跨所有 editorial 站通用。
  //
  // 為何 figcaption 要求是 guard：若 figure **沒有** figcaption，absolute
  // overlay 可能是該 figure 唯一的說明文字，hide 掉就完全失去 caption——
  // 此 case 不修。BBC 三張圖每張都有 figcaption，guard 自然滿足。
  //
  // 為何不檢查 text 是否子集 figcaption：嚴格子集判定會被 BBC 「Courtesy of
  // the Warden and Fellows of Merton College Oxford」（overlay）vs 「(Credit:
  // Courtesy of the Warden and Fellows of Merton College Oxford)」（figcaption）
  // 微妙差異干擾（前者無括號、後者有 "Credit:" 前綴），用 substring 判太脆。
  // 既然 figcaption 已是 canonical caption，overlay 一律當裝飾砍。
  //
  // 為何只看 SPAN/DIV/P/SMALL：避開 IMG/PICTURE/VIDEO（媒體本身可能 absolute
  // ，例如 padding-hack pattern）+ FIGCAPTION 自己 + BUTTON（hideInsideArticle-
  // AllButtons 處理）+ SVG（icon overlay 可接受不動，無 direct text）。
  function hideInsideArticleAbsoluteCreditOverlays(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const fig of articleEl.querySelectorAll('figure')) {
      if (fig === articleEl) continue;
      if (fig.dataset && fig.dataset.jreadHidden === '1') continue;
      const figcap = fig.querySelector('figcaption');
      if (!figcap) continue; // canonical caption 缺席就不動
      for (const el of fig.querySelectorAll('span, div, p, small')) {
        if (el === figcap) continue;
        if (el.contains && el.contains(figcap)) continue; // 不砍 figcaption 祖先
        if (figcap.contains && figcap.contains(el)) continue; // figcaption 內的 overlay 不動（可能是真說明）
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        // direct text（不抓子孫）—— wrapper 沒 direct text 不視為 overlay
        const directText = norm(Array.from(el.childNodes)
          .filter(n => n.nodeType === 3)
          .map(n => n.textContent).join(''));
        if (!directText.length) continue;
        const cs = window.getComputedStyle(el);
        if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
        hide(el, hidden);
      }
    }
  }

  // ---- 主文內：sidebar column（高 linkDensity + 低文字量 vs 兄弟）--------
  // 結構特徵（非站點特判）：主文容器內任一 container，其 direct children
  // 中某個 child Cs 滿足：
  //   - Cs.textLen < 主要 sibling 的 10%
  //   - Cs linkDensity > 0.5
  // → Cs 為 sidebar column（導覽/相關列表/訂閱/Listen-on 卡片等），隱藏之。
  //
  // 場景（Substack podcast-post / Dwarkesh）：`<article>` tag 把整個
  // main-content-and-sidebar flex 2-col 包進來，sidebar 身為 article 後代
  // 躲過 outside-article / ancestor-sibling 所有規則。單欄文章不觸發（主欄
  // 本身還沒 500 字就 continue）。
  //
  // 為何不檢查 display: flex / grid：
  //   - 判斷重心是「content ratio + link density」，layout 方式不影響是否該清
  //   - 省去 jsdom 對 computed style display / flex-direction 的相容性麻煩
  //
  // 為何保留元素 scope：article 內自帶 <figure><figcaption> 時，figcaption
  // 若 linkDensity 高也不該砍——PRESERVE_SEL closest() 已擋掉。
  const SIDEBAR_COLUMN_TEXT_RATIO = 0.1;
  const SIDEBAR_COLUMN_MIN_LINK_DENSITY = 0.5;
  const SIDEBAR_COLUMN_MIN_MAIN_TEXT = 500;
  // 條件 C（v0.7.95 esmchina /news/14116 修法）——sidebar column 的「中等
  // 大小但仍是 link widget」場景。esmchina 實測：`DIV.container > [.article-
  // title, .col-md-9.article-left(20K chars 主文), .col-md-3.rightsection
  // (4.7K chars 全 widget link)]`，sidebar.textLen / main.textLen = 0.23，
  // 不命中條件 A 的 0.1 ratio，但 sidebar 仍是高 link density 的 widget
  // cluster（近期热点 / EE直播间 / 在线研讨会 / 热门标签）。
  // 通則：main 至少是 sibling 3 倍 + sibling linkDensity > 0.5 + sibling
  // textLen >= 200（避免單行短元素誤判）→ hide。Substack Dwarkesh 14.3x
  // 早就命中條件 A，本條額外 cover 商業類「Bootstrap 兩欄主文+sidebar」
  // 中等大小 sidebar，single-column 文章（無 sibling）不觸發。
  const SIDEBAR_COLUMN_MAIN_SIBLING_RATIO = 3;
  const SIDEBAR_COLUMN_MIN_SIBLING_TEXT = 200;
  // 條件 B（<aside> tag）——sidebar column 的 `<aside>` tag 特判閾值：
  // `<aside>` 是 HTML5 語意「次要內容」tag。article 內 aside 只要
  // rectH > 400 即視為 sidebar（導覽 / 廣告 / 相關列表）hide——rectH 門檻
  // 已排除 pull-quote（通常 < 300px 簡單結構）。不做 textLen 相對比值：
  // chinatimes 實測 aside 含 10 條熱門新聞 ~1389 chars vs 主文當下 2457
  // chars（時序 race：推薦閱讀未 lazy-load 完時 main 偏低）打在 0.5
  // ratio 上漏網；Engadget 過往靠此條 B 命中也不依賴 ratio，因為 aside
  // 本來就被廣告 placeholder 稀釋 textLen 接近 0。
  const SIDEBAR_ASIDE_MIN_HEIGHT = 400;
  // v2.5.32：<aside> 的「佔用高度」＝內容實際排出來的高度，不是盒子高度。
  // 條件 B 與 asideIsSecondaryArticleBlock (b) 的前提是「aside 高＝它裝了很多東西」；
  // 但 grid / flex 版面會把 aside 拉到與同列主文等高（align-self: stretch），盒子很高、
  // 裡面其實只有幾行字。theguardian 1280 寬實證：作者＋日期＋首圖圖說放在左側 140px
  // 的 `<aside>`，被 grid `grid-row: 5 / span 2` 拉到與內文等高 8,387px，內容只排了
  // 352px → 命中「aside 高 > 400」整塊藏掉，標題下作者、日期、圖說全不見（800 寬時
  // 這欄不存在、資訊排在標題下，所以只有寬螢幕壞）。
  // 量法：往下找「沒有被一起拉高」的子孫，取它們與直屬文字節點 rect 的聯集高度；
  // 子元素也跟著被拉高（row flex 的 stretch）就再往下一層。
  // 空殼不適用：aside 沒有可見文字也沒有圖片／影音時回傳盒子高度（廣告佔位、空
  // sticky rail 維持舊判定，被拉高的空殼藏掉無害）。
  // 只用在「發布資訊欄」：aside 裡有發布日期（看得見的 <time>，或文字就是日期的短元素）
  // 才改量內容高度。語料庫實證：aeon 標題下的 <aside> 裝作者簡介＋主題標籤＋「轉載本文」，
  // 同樣被版面拉高、內容只有幾行，原本靠條件 B 藏掉；沒有這個前提時它整塊冒出來
  //（作者簡介框照 v2.5.22 長期規則要清）。Guardian 的作者欄有「Wed 7 Oct 2026 06.00 BST」
  function asideHoldsPublishDate(aside) {
    if (!aside.querySelectorAll) return false;
    for (const t of aside.querySelectorAll('time')) {
      if (orphanLabelIsRendered(t)) return true;
    }
    let budget = 300;
    for (const el of aside.querySelectorAll('*')) {
      if (--budget < 0) break;
      const t = norm(el.textContent || '');
      if (!t || t.length > 60) continue;
      if (CARD_BYLINE_DATE_RE.test(foldZhVariants(t))) return true;
    }
    return false;
  }
  function asideOccupiedHeight(aside, rect) {
    const r = rect || (aside.getBoundingClientRect && aside.getBoundingClientRect());
    if (!r || r.height <= SIDEBAR_ASIDE_MIN_HEIGHT) return r ? r.height : 0;
    if (!norm(aside.textContent || '') && !(aside.querySelector && aside.querySelector('img, picture, svg, video, iframe, canvas'))) return r.height;
    if (!asideHoldsPublishDate(aside)) return r.height;
    let top = Infinity, bottom = -Infinity, budget = 400;
    const addRect = (cr) => {
      if (!cr || (!cr.width && !cr.height)) return;
      if (cr.top < top) top = cr.top;
      if (cr.bottom > bottom) bottom = cr.bottom;
    };
    const walk = (el, boxH) => {
      for (const n of el.childNodes) {
        if (--budget < 0) return;
        if (n.nodeType === 3) {
          if (!n.nodeValue || !n.nodeValue.trim()) continue;
          try { const rg = document.createRange(); rg.selectNodeContents(n); addRect(rg.getBoundingClientRect()); } catch (_) { /* */ }
          continue;
        }
        if (n.nodeType !== 1 || !n.getBoundingClientRect) continue;
        const cr = n.getBoundingClientRect();
        if (!cr.width && !cr.height) continue;
        // 子元素也跟著被拉高（與外層同高）→ 再往下一層量
        if (n.children.length && cr.height >= boxH * 0.9 && cr.height > SIDEBAR_ASIDE_MIN_HEIGHT) walk(n, cr.height);
        else addRect(cr);
      }
    };
    walk(aside, r.height);
    if (bottom < top) return r.height;
    return Math.min(r.height, bottom - top);
  }
  // v2.5.30：清單（<ol> / <ul>）的直接子 <li> 達這個數量時，清單不當「欄位容器」
  // （見 hideInsideArticleSidebarColumns 入口的 isParallelItemList）
  const SIDEBAR_LIST_MIN_ITEMS = 5;
  // v0.8.112：動態注入 <aside> 的「夠大」文字門檻（layout-independent，補 rectH 在
  // 一次注入完整 aside 時量到 0 的 harness flaky）。下一篇文章 ~2K 字遠超此值；
  // pull-quote / byline / 短 widget 通常 < 400 → 不誤殺。只在 rect 量不到（高度 0）
  // 時才用——asideIsSecondaryArticleBlock 是靜態 hideSecondaryArticleAsides 與動態
  // checkDynamicNoise 共用的，layout 就緒時以高度門檻為準（2026-10-07 review A-20：
  // 舊註解寫「只用於動態側」但靜態也走同一 helper，實作已改成高度 0 才看文字）。
  const ASIDE_DYN_MIN_TEXT = 400;
  // 條件 E（flex 拉伸的近空直立 rail）：flex 主文旁的細長側欄——垂直
  // byline / 直書社群分享列 / 書籤 rail（verse.com.tw `.meta` 實案：
  // `<div>` 裝 `<ul.authors>` 直書「文字、攝影／TC」+ 書籤 icon）。
  // 既有 A/C 要 linkDensity > 0.5、B 要 <aside> tag，這類「純文字 credit +
  // 少量 icon、低 link density」的 rail 全漏；連帶它吃掉 flex 寬度讓主文窄
  // 於版心（WIDTH AUDIT 26 段警告同源）。
  // **結構特徵（clean-time 即成立，不依賴 styler reflow 後的窄寬度）**：
  // 父容器 display:flex；sibling 文字量極小（< main × 10%）；被 flex
  // align-stretch 拉到很高（> 400px）；寬度遠小於主欄（< main 寬 × 0.5）；
  // 高 > 寬 × 2（直立欄非橫幅）。主文欄不會「又高又瘦又幾乎沒字」——
  // 那只會是 credit/分享 rail 或裝飾細條。drop-cap / pull-quote 有實質
  // 文字且不會這麼高；真圖片欄由 image guard 排除（含 > 120×120 的
  // <img>/<picture> 不 hide）。純結構幾何、不綁 class / hostname。
  const RAIL_MIN_HEIGHT = 400;
  const RAIL_MAX_WIDTH_RATIO = 0.5; // sibling 寬 / main 寬 上限
  const RAIL_MIN_ASPECT = 2; // height / width
  const RAIL_IMG_GUARD_SIZE = 120; // 含此尺寸以上 img/picture 視為真圖片欄、不 hide
  // 條件 D（分類標籤微型欄）：新聞站 kicker / eyebrow（CNN "News"、BBC
  // "Science & Environment" 等），在 flex layout 與標題並排的獨立短欄。
  // 既有條件 A/B/C 全要求 main.textLen ≥ 500 或 linkDensity > 0.5，對
  // 這類「極短、零 link、兄弟只有標題」的 label 欄全部漏網。
  const CATEGORY_LABEL_MAX_LEN = 30;
  const CATEGORY_HEADING_SIBLING_MIN_TEXT = 50;

  const PARAGRAPH_CARRIER_TAG_RE = /^(?:P|LI|BLOCKQUOTE|DD|DT|FIGCAPTION)$/;
  // 兩元素的 rect 是否垂直重疊（同一列並排）。任一高度為 0（jsdom / 未
  // render）視為「無幾何資訊」回 true，呼叫端的幾何 guard 不擋。
  function rectsVerticallyOverlap(a, b) {
    let ra, rb;
    try { ra = a.getBoundingClientRect(); rb = b.getBoundingClientRect(); } catch (_) { return true; }
    if (!ra || !rb || !ra.height || !rb.height) return true;
    return ra.top < rb.bottom - 0.5 && rb.top < ra.bottom - 0.5;
  }

  // 條件 E 的 image guard：rail 內若含 >= 120×120 的 <img>/<picture> 視為
  // 真圖片欄（雜誌側圖排版）不 hide；書籤 / 分享 icon 那種小 icon 放行。
  function railContainsRealImage(el) {
    if (!el.querySelectorAll) return false;
    for (const img of el.querySelectorAll('img, picture')) {
      const r = img.getBoundingClientRect && img.getBoundingClientRect();
      if (r && r.width >= RAIL_IMG_GUARD_SIZE && r.height >= RAIL_IMG_GUARD_SIZE) {
        return true;
      }
    }
    return false;
  }

  // ---- 單張內容圖區塊判定（多 rule 共用 guard，v0.8.63 myartbroker 修法）----
  // 問題：藝術 / 作品站慣例把「文章正在討論的那幅畫」整張包進 `<a>` 連到作品
  // 詳情 / 購買頁（myartbroker DIV.artworkimage = 單張 img + 短圖說「© 畫家 年份」
  // + 一個 Buy/Sell CTA link）。形狀是「單張圖 + 短文字 + 高 link 密度」——與
  // sidebar 縮圖列表 / link-heavy widget 撞型，narrowPromotedSiblings 的「img 不在
  // <a> 內才保留」guard 與 hideInsideArticleSidebarColumns 條件 A（textLen 小 +
  // linkDensity > 0.5）會各自把它誤殺。Jimmy 2026-06-14 實測：該幅畫進閱讀模式後
  // 消失。
  //
  // 結構性通則（非站點特判）：sidebar / 推薦縮圖是「多個連結縮圖排成 <ul><li>
  // 列表」（ttv sidebox 實測 3 個 li，每個 <a><img>）；單張內容插圖是「整塊只有
  // 一個 img/picture/video、該媒體不在 list-item 內、且文字量小（圖說 + 出處 +
  // 至多一個 CTA，非塞滿連結文字的 widget）」。據此放行單張內容圖、多縮圖列表
  // 仍照砍。圖說放寬到 200 chars（myartbroker 實測 114）給長出處 headroom。
  const FIGURE_BLOCK_MAX_TEXT = 200;
  const FIGURE_CARD_MIN_LINK_WEIGHT = 40;
  function isStandaloneFigureBlock(el) {
    if (!el || !el.querySelectorAll) return false;
    // v0.8.71：`<picture><img></picture>` 是同一個媒體單元——響應式圖
    // （Substack/ChinaTalk hero 用 `<picture><source><img></picture>`）會被
    // querySelectorAll 同時抓到 picture + 內層 img 計成 2，誤判成「多媒體 =
    // 縮圖列表」讓 guard 失效、單張內容圖被 sidebar-column 條件 A 砍掉
    // （Jimmy 2026-06-15 chinatalk hero 消失第二層）。img 若在 picture 內
    // 不重複計，只算外層 picture / 獨立 img / video。
    const medias = Array.from(el.querySelectorAll('img, picture, video'))
      .filter(m => !(m.tagName === 'IMG' && m.closest('picture')));
    if (medias.length !== 1) return false;            // 多媒體 = 縮圖列表 / rail
    const m = medias[0];
    if (m.closest && m.closest('li')) return false;   // 在 <li> = sidebar 縮圖列表
    if (norm(el.textContent).length > FIGURE_BLOCK_MAX_TEXT) return false; // link-heavy widget
    // v2.5.26：圖與一段標題／簡介文字連到同一頁＝連結卡，不是單張內容圖。netflix
    // 文末影片資訊卡（海報連結＋同網址的「片名＋片長＋簡介」連結）原文 202 字剛好
    // 超過上一行門檻被清掉，翻譯後 105 字落在門檻內、享有本 guard 而留下（只在翻譯
    // 輪漏網）。單張內容圖旁邊的連結是圖說出處、下載連結、CTA——不會是「與圖同
    // 網址、裡面分成幾個區塊的標題＋簡介」連結（PLOS 表格圖的 PNG / TIFF 下載連結
    // 各指向不同檔案；CTA 是單行行內文字）
    const mediaLink = m.closest && m.closest('a[href]');
    if (mediaLink && el.contains(mediaLink)) {
      const hrefOf = (a) => { try { return new URL(a.getAttribute('href'), location.href).href; } catch (_) { return ''; } };
      const target = hrefOf(mediaLink);
      if (target) {
        for (const a of el.querySelectorAll('a[href]')) {
          if (a === mediaLink || a.contains(m)) continue;
          if (hrefOf(a) !== target) continue;
          // 短 CTA（myartbroker「Buy or Sell 作品名」50 字，與圖同網址）是單行行內文字；
          // 卡片的文字連結裡面有區塊結構（片名一行、片長一行、簡介一段）
          if (!a.querySelector('p, div, h2, h3, h4, h5, h6')) continue;
          if (NS.cjkWeightedLen(norm(a.textContent)) >= FIGURE_CARD_MIN_LINK_WEIGHT) return false;
        }
      }
    }
    return true;
  }

  // ---- 自連結 permalink 標題判定（translate-proof 結構訊號） ---------------
  // v0.8.47 翻譯場景修法（sharptext / david-smith 實證）：WordPress 等 CMS 慣用
  // 自連結標題 `<h1><a href="本文 permalink">標題</a></h1>`——文字短 + 連結密度
  // 100%，形狀與 link-heavy widget 相同，原本全靠文字比對 guard（promotedTitleHead
  // / siblingContainsCanonicalTitle 比 og:title / document.title）救。翻譯擴充
  // （Shinkansen / 沉浸式翻譯 / Chrome 內建翻譯）把 heading 文字換成中文後，
  // og:title 是 meta 標籤翻譯不動，比對必失敗、保護全滅 → sidebar-column 條件 A
  // 把標題（sharptext：H1 自身被當欄；david-smith：含 h1 的 HEADER 整塊）砍掉。
  // 是否觸發甚至取決於譯文長度抽籤：david-smith 用 Gemini Flash Lite 翻出長譯名
  // → header linkDensity 0.6 中槍；Google MT 翻 4 字短譯名 → 0.41 躲過。
  //
  // 結構通則：heading（h1-h4、不被 <a> 包住）內含 <a>，其 href 解析後與本頁
  // URL 同 origin + 同 pathname（尾斜線不計）且無 query / hash → 該 heading
  // 是本文的自連結標題。URL 不會被翻譯改動，比對 translate-proof。
  // query / hash 排除理由：站內 anchor 連結（#comments）與帶參數連結不是
  // permalink 慣例，不可享標題保護。
  function headingHasSelfLinkPermalink(h) {
    if (!h || !h.querySelectorAll) return false;
    if (h.closest && h.closest('a')) return false; // 卡片連結式標題（推薦卡）排除
    // 這裡問的是「permalink 慣例的自連結」（比 isSamePageUrl 嚴：不可帶 query／hash），
    // 另一份事實；路徑正規化共用 normUrlPath
    for (const a of h.querySelectorAll('a[href]')) {
      let u;
      try { u = new URL(a.getAttribute('href'), location.href); } catch (_) { continue; }
      if (u.origin !== location.origin) continue;
      if (u.hash || u.search) continue;
      if (normUrlPath(u.pathname) === normUrlPath(location.pathname)) return true;
    }
    return false;
  }

  // sibling 自身是自連結標題 heading，或內含一個（david-smith：HEADER 包
  // h1 + 日期 + byline link；sharptext：H1.wp-block-post-title 自己就是 sibling）
  function containsSelfLinkTitleHeading(el) {
    if (!el) return false;
    const heads = [];
    if (el.matches && el.matches('h1, h2, h3, h4')) heads.push(el);
    if (el.querySelectorAll) {
      for (const h of el.querySelectorAll('h1, h2, h3, h4')) heads.push(h);
    }
    return heads.some(headingHasSelfLinkPermalink);
  }

  // v0.8.99 theverge：「單一 section 標題」block 判定（sidebar-column 條件 A
  // guard）。theverge 文章 body 是一排扁平 block 元件（每個 <p> / <figure> /
  // section 標題各自一個 div.article-body-component sibling）；section 標題常做成
  // 「整個 heading 包一個連到深入文章的 <a>」（<h2><a href="/tech/…">Gemini 3.5
  // </a></h2>）。這種 block textLen 極短 + linkDensity = 1.0，撞上條件 A
  // （textLen < 主欄 10% 且 ld > 0.5），被誤判成 link-heavy sidebar widget 砍掉。
  // 連到的是別篇文章（非本文 permalink），containsSelfLinkTitleHeading guard 不
  // 命中。結構性區別：section 標題 block 的內容「就是一個 heading」（heading 文字
  // ≈ block 全文）；條件 A 原本要抓的 Substack Dwarkesh 高 link-density 卡片是
  // 「縮圖 + kicker + 標題 + 摘要」多元素卡（heading 文字遠少於卡全文）。故以
  // 「block 內恰一個 heading 且 heading 文字佔 block 全文 >= 90%」放行——純結構
  // 訊號、不綁站點 / class，翻譯後 heading 與 block 文字同步縮放、比例仍成立。
  function isLoneSectionHeadingColumn(el) {
    if (!el) return false;
    const heads = [];
    if (el.matches && el.matches('h1, h2, h3, h4, h5, h6')) heads.push(el);
    if (el.querySelectorAll) {
      for (const h of el.querySelectorAll('h1, h2, h3, h4, h5, h6')) heads.push(h);
    }
    if (heads.length !== 1) return false;
    // v2.5.26：兩邊都扣掉已經被清掉的子孫文字。標題外殼裡的編輯連結群先被清掉之後，
    // 外殼看得到的內容就只剩標題，但 textContent 仍把連結文字算進去——短標題配長連結
    // 文案時佔比掉到九成以下，外殼被當成高連結密度的側欄整個藏掉、小標消失
    //（hi 維基「जीवनी」5 字配「[संपादित करें]」14 字、ar「المراجع」，語料庫實測；
    // 翻譯後連結變短所以只有原文頁中）
    const hText = norm(textExcludingHidden(heads[0]));
    const elText = norm(textExcludingHidden(el));
    if (!hText || !elText) return false;
    return hText.length >= elText.length * 0.9;
  }
  function textExcludingHidden(el) {
    if (!el.querySelector || !el.querySelector('[data-jread-hidden="1"]')) return el.textContent || '';
    let out = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1 && !(c.dataset && c.dataset.jreadHidden === '1')) walk(c);
      }
    };
    walk(el);
    return out;
  }

  // v0.8.112：判定 <aside> 是否為「次要全文區塊」（無限捲動下一篇文章 / 嵌入的
  // 完整文章 / 大型 related-content widget）。三訊號任一成立即是：
  //   (a) 內含自己的 <h1>（文章級標題）—— 次要 aside 不該帶 page-level h1，這是
  //       「另一篇完整文章」最強且 layout-independent 的訊號（womany .article-root
  //       下一篇專訪 ASIDE 實證；靜態 + 動態同款命中、不受偵測選到哪層 articleEl /
  //       注入時序 / layout 時序影響——根治本案的非決定性漏網）
  //   (b) rectH > SIDEBAR_ASIDE_MIN_HEIGHT（與靜態條件 B 同門檻、layout 就緒時）
  //   (c) textContent > ASIDE_DYN_MIN_TEXT（layout 未就緒 fallback：動態一次注入
  //       完整 aside 時 getBoundingClientRect 回 0，文字長度不依賴 layout）——
  //       **只在 rect 量不到（高度 0）時才看文字**（2026-10-07 review A-20）。舊版
  //       不分 layout 有沒有就緒一律套 (c)，靜態 clean-time layout 早就緒、矮於 400px
  //       但文字 > 400 的 aside（長編輯註 / 方塊側欄 / 長 pull-quote）也被整塊藏
  //       （合成頁真 Chromium 實證：430 字、98px 高的 aside 被靜態 hide），與本註解
  //       及 SPEC 寫的「fallback」語意不符。layout 就緒時以 (b) 的高度為準。
  // guard：必須 <aside> tag、非 articleEl 自身 / 祖先（避免把主文 wrapper 當次要區塊
  // 砍）、非 preserved、未 hide。pull-quote / byline / infobox（無 h1、矮、短）不命中。
  // 靜態 hideSecondaryArticleAsides 與動態 checkDynamicNoise 共用此單一資料源。
  // v2.5.34：完全沒有連結的 <aside> 不是「次要全文區塊」。這條規則要抓的下一篇文章、
  // 嵌入的完整文章、相關內容 widget 一定有連結（標題連結、作者連結、卡片連結）；
  // 一個連結都沒有、也沒有嵌入框與表單控制項的 aside，是作者寫在文中的編輯側欄框
  //（標題＋幾段說明）或放在側欄的照片＋圖說——都是主文。
  // quantamagazine 實證（語料庫普查）：「New Coauthors」說明框（869 字、0 連結）與 6 個
  // 「照片＋圖說」aside 在原文、翻譯後、三種模式都被 (b) 的高度門檻整塊藏掉；同一輪普查
  // 被這條規則藏的其他 aside（404media 推薦 19 連結、space.com 6、twreporter 38、
  // grubstreet 訂閱說明 1）都有連結，不受影響。
  // 空殼（沒有文字也沒有圖）不放行：廣告佔位維持舊判定
  function asideIsLinklessContentBox(aside) {
    if (!aside.querySelector) return false;
    if (aside.querySelector('a[href], iframe, embed, object, form, input, select, textarea, button')) return false;
    if (!norm(aside.textContent || '') && !aside.querySelector('img, picture, video, svg')) return false;
    return true;
  }
  function asideIsSecondaryArticleBlock(aside, articleEl) {
    if (!aside || aside.tagName !== 'ASIDE') return false;
    if (aside === articleEl || (aside.contains && aside.contains(articleEl))) return false;
    if (isInPreserved(aside)) return false;
    if (aside.dataset && aside.dataset.jreadHidden === '1') return false;
    if (aside.querySelector && aside.querySelector('h1')) return true;
    if (asideIsLinklessContentBox(aside)) return false;
    const r = aside.getBoundingClientRect && aside.getBoundingClientRect();
    // v2.5.32：比的是內容佔用高度，不是被 grid / flex 拉高的盒子（見 asideOccupiedHeight）
    if (r && r.height > SIDEBAR_ASIDE_MIN_HEIGHT && asideOccupiedHeight(aside, r) > SIDEBAR_ASIDE_MIN_HEIGHT) return true;
    if (r && r.height > 0) return false; // layout 就緒且矮於門檻：不是次要全文區塊
    if (norm(aside.textContent || '').length > ASIDE_DYN_MIN_TEXT) return true;
    return false;
  }

  // v0.8.112：靜態 sweep——次要全文 aside 在 clean 當下已存在於 DOM（非 lazy）時，
  // 條件 B 只查「被偵測 main column 的 direct-child sibling aside」會漏掉「巢狀深處
  // 的下一篇文章 aside」（womany 偵測選到高層 content-container、article33485 巢在
  // #w-main-content 內、非 direct child → 條件 B miss、harness 實證殘留）。改用
  // querySelectorAll('aside') 掃整棵、套 asideIsSecondaryArticleBlock 結構判定。
  function hideSecondaryArticleAsides(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const aside of articleEl.querySelectorAll('aside')) {
      if (asideIsSecondaryArticleBlock(aside, articleEl)) hide(aside, hidden);
    }
  }

  // v1.7.38：sidebar-column 條件 A / C 的「內文散文」guard。
  //
  // 對應 bug（Jimmy 2026-08-04 回報，theverge Installer 電子報 + Shinkansen
  // 翻譯後進閱讀模式，cage instrument 實證）：文內一段「句子裡嵌 10 個連結」的
  // 推薦段落整段消失。命中路徑是條件 C——theverge 文章 body 是 33 個扁平 block
  // 的垂直流，main（最長 block，1035 chars）>= 該段（304 chars）× 3、段落
  // linkDensity 0.53 > 0.5、textLen >= 200，三條全中。
  //
  // 為什麼「翻譯後」才炸：linkDensity 用 raw char count 算，英文原文該段
  // textLen 547 / linkLen 185 → ld 0.34 安全；翻成中文後散文字數壓到 ~40%
  // （304 chars）但錨文字多是專有名詞維持拉丁字母（Version History / Mario
  // Kart World…，161 chars 幾乎不變）→ ld 直接翻倍到 0.53 越線。這是所有
  // ld 門檻在 CJK 譯文上的系統性偏移，不是 theverge 特有。
  //
  // 結構性通則：link widget cluster（sidebar 推薦列 / tag 列 / Listen-on 卡）
  // 的文字幾乎全包在 <a> 裡，錨與錨之間只有分隔符與短 label；內文散文段落
  // 則是「句子中嵌連結」——一定存在某個元素的 direct text node 累計成長句。
  // 故沿用既有 subtreeHasLongNonAnchorText（isLinkOnlyBlock / footer /
  // direct-child link block 三條 rule 共用的同一份判定），>= 50 chars 非連結
  // 直接文字即視為散文、放行。條件 B（aside）/ D / E 不套此 guard：那些條件
  // 靠 tag 語意與幾何訊號，本來就允許次要區塊帶散文（下一篇文章 aside 等）。
  function sidebarSiblingIsProse(el) {
    return subtreeHasLongNonAnchorText(el, HASHTAG_NON_ANCHOR_BLOCK_MIN_LEN);
  }

  // v2.2.17：el 內的 <a> 是否全部位於「扣掉連結後仍有實質文字」的 <p> 內
  // （每個這種 <p> 非連結文字 CJK 權重 ≥ 10；「Tags: <a>…</a>」這類標籤列只有
  // 一個短前綴字、不過門檻）。無 <a> 回 false（不歸本 guard 管）。
  function sidebarLinksAllInProseParagraphs(el) {
    const links = el.querySelectorAll ? el.querySelectorAll('a') : [];
    if (!links.length) return false;
    const checked = new Map();
    for (const a of links) {
      const p = a.closest('p');
      if (!p || !el.contains(p)) return false;
      if (!checked.has(p)) {
        let linkLen = 0;
        for (const x of p.querySelectorAll('a')) linkLen += norm(x.textContent).length;
        const full = norm(p.textContent);
        // 非連結文字＝整段扣掉連結文字（以字元數近似；權重以非連結比例縮放）
        const nonLinkRaw = Math.max(0, full.length - linkLen);
        const ratio = full.length ? nonLinkRaw / full.length : 0;
        checked.set(p, NS.cjkWeightedLen(full) * ratio >= 10);
      }
      if (!checked.get(p)) return false;
    }
    return true;
  }

  // v2.2.20：≥3 條連結，且全部同站、非本頁、文字像標題（門檻同 labeled list）
  const HEADLINE_CLUSTER_MIN_LINKS = 3;
  function isHeadlineLinkCluster(el) {
    const links = Array.from(el.querySelectorAll('a[href]')).filter(a => norm(a.textContent));
    return links.length >= HEADLINE_CLUSTER_MIN_LINKS && links.every(a =>
      NS.cjkWeightedLen(norm(a.textContent)) >= LABELED_LIST_MIN_LINK_WEIGHT && isSameSiteArticleLink(a));
  }

  // v2.5.30：見 hideInsideArticleSidebarColumns 入口註解
  function isParallelItemList(el, children) {
    if (!el || (el.tagName !== 'OL' && el.tagName !== 'UL')) return false;
    if (children.length < SIDEBAR_LIST_MIN_ITEMS) return false;
    for (const c of children) if (c.tagName !== 'LI') return false;
    return true;
  }
  function hideInsideArticleSidebarColumns(articleEl, hidden, containers, promotedTitleHead) {
    containers = containers || articleEl.querySelectorAll(CONTAINER_SEL);
    // v0.7.95：articleEl 自身也納入候選 container（esmchina /news/14116
    // 修法）——esmchina 的 articleEl = DIV.container 本身就是 Bootstrap row、
    // main(col-md-9) + sidebar(col-md-3) 直接是 articleEl 的 children。
    // 舊版 skip articleEl 導致 condition A/B/C 全漏判。條件本身的
    // textLen >= 500 + sibling ratio + linkDensity guard 已足夠避免誤殺
    // 「article > [header, main, footer]」這類正常 direct child 結構。
    // v0.7.142：canonical title guard——預先算 page-wide canonical title
    // （og:title / document.title 第一段），對 sibling 加保護：sibling 內含
    // direct text strict equals canonical title 的 element → 視為文章 header 區
    // 不 hide。substack reader hub 實機踩過：標題 wrapper（含主標題 <a> 與
    // 多個 subscribe/share/avatar links）textLen 短 + linkDensity 高觸發條件 A、
    // 連坐 hide 整段標題區。通則：跨站適用、不綁 substack hostname / class。
    // canonical title 推導 + direct-text 掃描走單一資料源（v1.6.29 合一）
    const _canonicalTitle = getCanonicalTitleText();
    const siblingContainsCanonicalTitle = (sib) =>
      subtreeHasCanonicalTitleText(sib, _canonicalTitle);
    const candidates = [articleEl, ...Array.from(containers).filter(c => c !== articleEl)];
    for (const el of candidates) {
      if (el !== articleEl && isInPreserved(el)) continue;
      // v0.8.36（B5）：排除已被前面 rule hide 的 child——display:none 的元素
      // textContent 照樣有值，已 hide 的大型雜訊區（related-news 等，文字量
      // 常數千 chars）會被誤選為 main、讓條件 A/C 的比例判定以雜訊為基準
      // （誤殺真內容欄或漏判真 sidebar）。
      const children = Array.from(el.children)
        .filter(c => !(c.dataset && c.dataset.jreadHidden === '1'));
      if (children.length < 2) continue;
      // v2.5.30：清單不是欄位容器。CONTAINER_SEL 含 ul / ol，維基的參考文獻
      // `ol.references` 被當成「主欄＋側欄」來比——最長那條文獻（≥ 500 字）當主欄，
      // 其餘每條 <li> 逐一過條件 A / C：短的、幾乎整條是連結的文獻（「Peng, Wang &
      // Deng 2023, p. 8.」、一條裸網址）被當側欄藏掉，畫面上編號跳號。語料庫 6 個
      // 維基語言版共 85 條（he 80 條藏 39 條），v2.5.0 起就有。
      // 通則：<ol> / <ul> 的直接子全是 <li>、而且 ≥ 5 條＝並列的清單條目，不是版面的
      // 欄。把兩三欄版面寫成 ul > li 的站（條數少）不受影響。
      if (isParallelItemList(el, children)) continue;

      // v2.5.32：文字量與連結文字都只算讀者看得到的字（renderedText，見其註解）
      const stats = children.map(c => {
        // 總字數維持 textContent（v2.5.32 語料庫實證：總字數也改成只算看得到的字時，
        // he 維基外部連結清單內含站方 <style>，CSS 文字原本被算進非連結文字、拿掉後
        // 清單連結密度升高被當側欄藏掉 11 條）；只有連結文字排除看不到的字，見下
        const text = norm(c.textContent);
        let linkLen = 0;
        if (c.querySelectorAll) {
          for (const a of c.querySelectorAll('a')) {
            linkLen += norm(renderedText(a)).length;
          }
        }
        return { el: c, text, textLen: text.length, ld: text.length ? linkLen / text.length : 0 };
      });

      // 找主欄：文字量最大者
      let main = stats[0];
      for (const s of stats) if (s.textLen > main.textLen) main = s;
      // v2.2.20：主文被切成多個短區塊（bbc 72242f 每段一個 Container）翻譯後，最長
      // 單塊只剩 391 字，「主欄＝最長子區塊」的假設失效：最小主欄門檻與條件 C 的 3 倍
      // 比例都過不了，文末推薦區只在翻譯輪漏網。條件 C 另開一條路：比「低連結密度兄弟
      // 的文字總量（CJK 權重）」，但必須是同站標題連結 cluster（isHeadlineLinkCluster）
      // ——只看總量會誤殺 MDN See also、wiki 外部連結（108 站回歸實證）。
      // split-main（splitMainOnly）時各條件的 gate：
      //   A（極短＋高連結密度）  不跑——比的是 main.textLen × 10%
      //   C（連結 cluster）      只走「兄弟總量＋同站標題連結 cluster」那一支
      //   B（高 <aside>）        不跑
      //   E / E2（flex 直立 rail）不跑——比的是 main 的寬 / 高（review 2026-11-15 A-01）
      //   D（分類標籤微型欄）    獨立 pass，不受影響
      // 四條都依賴「main＝整欄主文」，split-main 時 main 只是一個短區塊。
      let bodyWeight = 0;
      for (const s of stats) {
        if (s.ld <= SIDEBAR_COLUMN_MIN_LINK_DENSITY) bodyWeight += NS.cjkWeightedLen(s.text);
      }
      // A-05 raw：main.textLen 是 raw、bodyWeight 是 CJK 權重，比同一個常數——刻意的。
      // splitMainOnly 為 false 會放行條件 A / B / E / E2（否決方向）；改權重後中文站
      // 250–499 字的主欄會被當成「整欄主文」而多跑這四條（22 個中文站快照有 11 站、
      // 19 個容器會翻轉）。bodyWeight 那一側是 v2.2.20 為翻譯輪另開的入口，維持權重
      const splitMainOnly = main.textLen < SIDEBAR_COLUMN_MIN_MAIN_TEXT;
      if (splitMainOnly && bodyWeight < SIDEBAR_COLUMN_MIN_MAIN_TEXT) continue;

      for (const s of stats) {
        if (s === main) continue;
        if (isInPreserved(s.el)) continue;
        // v0.8.63 myartbroker 修法：單張內容圖區塊（圖整張包 <a> + 短圖說/CTA）
        // 形狀與 link-heavy widget 撞型，條件 A 會誤殺——共用 guard 放行
        if (isStandaloneFigureBlock(s.el)) continue;
        // v0.8.79 MDN：程式碼塊 / 資料表 web component 區塊（內容在 shadow DOM，
        // light text 短）形狀像 sidebar column（低文字）——MDN Browser compatibility
        // 段（h2 + <mdn-compat-table-lazy>）實案。見 hasCodeOrDataTableContent 註解。
        if (hasCodeOrDataTableContent(s.el)) continue;
        // promoted title heading 白名單（v0.7.97 Stratechery 修法）：detector
        // promote 命中的 title heading（h1-h4），若 sibling 是該 heading 或含該
        // heading 則 skip。理由：WordPress block theme 預設 post-title 是 <a>
        // 包整個 heading（自連結到文章），導致 linkDensity = 1 + textLen 短，
        // 條件 A（textLen < main×10% + ld > 0.5）直接命中、主標題被當 widget
        // sidebar 砍。與 narrowPromotedSiblings 共用同一條白名單機制，跨 rule
        // 一致保護「promote 升級後的真標題」不被任何 cleaner rule 誤殺。
        if (promotedTitleHead) {
          if (s.el === promotedTitleHead) continue;
          if (s.el.contains && s.el.contains(promotedTitleHead)) continue;
        }
        // v0.7.142 canonical title guard：sibling 內含 element direct text strict
        // equals og:title / document.title 第一段 → 視為文章 header 區 skip hide
        if (siblingContainsCanonicalTitle(s.el)) continue;
        // v0.8.47 自連結 permalink 標題 guard：文字比對在翻譯後失效，URL 訊號
        // 不受翻譯影響（見 headingHasSelfLinkPermalink 註解）
        if (containsSelfLinkTitleHeading(s.el)) continue;
        // v0.8.99 theverge section 標題 guard：sibling 就是一個 heading（連結式
        // section 標題）→ 非 sidebar widget，放行（見 isLoneSectionHeadingColumn）
        if (isLoneSectionHeadingColumn(s.el)) continue;
        // v2.5.28：節首的交叉引用頂註（「主條目：XXX」）短、整行幾乎都是連結，形狀與
        // 側欄連結小區塊相同——Jimmy 2026-11-19 裁定留著（見 isSectionHeadCrossRefNote）
        if (isSectionHeadCrossRefNote(s.el)) continue;
        // v2.5.29：文件自己的「See also」一節（標題＋純連結清單）不是側欄小工具
        // （判定見 isReferenceSeeAlsoList / isReferenceSeeAlsoBlock）
        if (isReferenceSeeAlsoBlock(s.el, articleEl)) continue;
        // v2.5.43：標題與清單是平行兄弟時，清單本體也要認（見 isReferenceListBody）
        if (isReferenceListBody(s.el, articleEl)) continue;
        // v1.7.38 散文 guard（條件 A / C 共用，見 sidebarSiblingIsProse 註解）：
        // sibling 內含「非連結長句」= 內文段落，不是 link widget cluster
        const sibIsProse = sidebarSiblingIsProse(s.el);
        // v1.7.65 段落標籤 guard（條件 A 專用）：sibling 是 <p> → 放行。
        // HTML spec 的 <p> 內容模型是 phrasing content、不得包 block-level
        // 元素，故 <p> 結構上不可能是「欄」或 widget cluster 容器（那些必然
        // 含 div / ul / figure 等 block 結構）。條件 A 的形狀（極短 + 高 ld）
        // 對 <p> 只會命中「內文裡的短連結句」——引言出處行 `<p>透過
        // <a>某人</a>：</p>`、裸署名、"更多見 <a>某文</a>" 這類。
        // Jimmy 2026-08-08 實案（Readwise Reader shared 頁的 mjtsai 文章，
        // 「出處行 + blockquote」交替結構）：7 條出處行 p 全中條件 A
        // （textLen 9–27、ld 0.80–0.92）整篇出處全消失，讀者只剩無主引言。
        // sibIsProse guard 接不住——出處行的非連結文字只有「透過」「：」
        // 幾個字，遠低於 50 chars 散文門檻。
        // 真的連結列（tag 列 / 分享列）即使包在 <p> 內也不歸本 rule 管：
        // 那是 link-only block 形狀，由 isLinkOnlyBlock / direct-child link
        // block / footer meta 各自接（條件 C 對長連結列 <p> 也仍然生效）。
        const sibIsParagraphTag = s.el.tagName === 'P';
        // v2.2.17 句中連結 guard（條件 A 專用，v1.7.65 往下一層推廣）：sibling 內
        // 每個 <a> 都嵌在「自身有非連結文字」的 <p> 句中＝含行內連結的散文框（提示
        // 框 / 註記），不是 link widget。jest TIP 框翻譯輪實證：連結文字是拉丁 API
        // 名、翻譯後不變，散文被壓短 → ld 0.42 → 0.69 越過 0.5，整個 TIP 框消失；
        // CJK 加權後仍 0.55，sibIsProse 的 50 字門檻也接不住。
        const sibLinksInProse = sidebarLinksAllInProseParagraphs(s.el);
        // 條件 A：textLen < main × 10% AND linkDensity > 0.5
        // （Substack Dwarkesh 高 link-density 卡片命中路徑）
        if (!splitMainOnly && !sibIsProse && !sibIsParagraphTag && !sibLinksInProse &&
            s.textLen < main.textLen * SIDEBAR_COLUMN_TEXT_RATIO &&
            s.ld > SIDEBAR_COLUMN_MIN_LINK_DENSITY) {
          // v0.7.109：byline 白名單——短篇（textLen < 200）+ 文字命中
          // BYLINE_TEXT_RE（"By X" / 日期 pattern / 中文撰文 等）→ skip。
          // healthsystemtracker `.entry-meta` 場景：author 名都是 link 導致
          // ld > 0.5、總文 ~80 chars 落入「sibling 太小且 link 密」誤判；
          // byline 結構特徵跨站通用，誤殺風險可控。
          const sText = norm(s.el.textContent || '');
          // v2.5.26：兩道 byline 保護都不套在「同站標題連結 cluster」上（≥3 條同站、
          // 文字像標題的連結）。toss.tech 文末「作者的其他文章」三張卡（標題＋日期）
          // 翻譯後實證：韓文日期「2025년 04월 08일」不中 BYLINE_TEXT_RE、照條件 A 清掉；
          // 譯成「2025 年 4 月 8 日」後命中日期 pattern，整塊被當 byline 放行，而且
          // continue 連條件 C 一起跳過——只在翻譯輪漏網。作者列不會有三條以上的
          // 同站文章標題連結，這個結構訊號與語言無關
          const sIsHeadlineCluster = isHeadlineLinkCluster(s.el);
          if (!sIsHeadlineCluster && s.textLen < BYLINE_MAX_TEXT_LEN && bylineTextProtects(sText)) continue;
          // v1.5.6 byline 作者 chip 保護：短小元素若含「作者個人頁連結」
          // （/author/、/authors/、/@user 等）= 裸作者署名（無「By」前綴、無日期
          // 文字，BYLINE_TEXT_RE 漏抓）。techcrunch `wp-block-techcrunch-post-
          // authors-list` 實測：作者名「Anthony Ha」整段是 author-page <a> →
          // ld=1、textLen=10 落入條件 A 被當 link-dense widget 砍、作者名消失。
          // author-page 連結是跨站通用的 byline 結構訊號（與 button cluster 的
          // clusterContainsAuthorProfileLink 保護同源）；短小門檻避免誤放
          // 「more from author」類較大 widget。
          if (!sIsHeadlineCluster && s.textLen < BYLINE_MAX_TEXT_LEN && clusterContainsAuthorProfileLink(s.el)) continue;
          hide(s.el, hidden);
          continue;
        }
        // 條件 C：main >= sibling × 3 AND sibling linkDensity > 0.5
        //         AND sibling textLen >= 200
        // （Bootstrap 兩欄主文+widget sidebar 場景，esmchina 類）
        // 比條件 A 寬鬆但仍要求 sibling 是 link-heavy widget cluster + 有
        // 一定篇幅（avoid 單行短 nav 誤判），與條件 A 的「極小極密」場景
        // 互補不重疊。
        const sWeight = NS.cjkWeightedLen(s.text);
        if (!sibIsProse &&
            ((!splitMainOnly && main.textLen >= s.textLen * SIDEBAR_COLUMN_MAIN_SIBLING_RATIO) ||
             (bodyWeight >= sWeight * SIDEBAR_COLUMN_MAIN_SIBLING_RATIO && isHeadlineLinkCluster(s.el))) &&
            s.ld > SIDEBAR_COLUMN_MIN_LINK_DENSITY &&
            // v2.2.20：門檻改 CJK 權重（bbc 72242f 翻譯輪：文末 4 條推薦連結區原文
            // 352 字過門檻、譯文 181 字不過＝只在翻譯輪漏網，raw 長度門檻家族）
            // v2.5.26：<aside> 的同站標題連結 cluster 不設最小文字量。space.com 文中
            // 「What to read next」＋三張標題卡：原文靠 heading 字樣命中，翻譯後字樣
            // 失效、譯文又把整塊壓到權重 200 以下（三條標題共 116 字），只在翻譯輪漏網。
            // 門檻原意是擋「單行短導覽」；語意標籤 <aside>（次要內容）＋ ≥3 條同站
            // 文章標題連結（isHeadlineLinkCluster）本身就是推薦區的結構訊號
            (sWeight >= SIDEBAR_COLUMN_MIN_SIBLING_TEXT ||
             (s.el.tagName === 'ASIDE' && isHeadlineLinkCluster(s.el)))) {
          hide(s.el, hidden);
          continue;
        }
        // 條件 B：child 是 <aside> tag + rectH > 400
        // `<aside>` 是 HTML5 語意「次要內容」tag；若 rectH > 400 已排除
        // pull-quote（通常簡單結構 < 300px）。不再檢查 textLen 比值——
        // chinatimes 實測 aside 含 10 條熱門新聞 + section header 約 1389
        // chars，主文當下 2457 chars（時序 race：相關閱讀還沒 lazy-load 完
        // 時 main 文字量偏低），aside/main = 0.565 打在保守 0.5 ratio 上
        // 漏網。aside tag + rectH > 400 的**絕對結構特徵**夠強，textLen
        // 相對比值只會把這類邊緣場景當 false negative 放過。
        // Wikipedia 類 infobox 多用 `<table class="infobox">` 非 <aside>；
        // NYT pull-quote 用 <aside> 但 rectH < 300——通則安全。
        if (!splitMainOnly && s.el.tagName === 'ASIDE') {
          const r = s.el.getBoundingClientRect &&
            s.el.getBoundingClientRect();
          // v2.5.32：盒子高但內容矮＝被版面拉高的窄欄（作者欄 / 圖說欄），不算大側欄
          //（見 asideOccupiedHeight）
          if (r && r.height > SIDEBAR_ASIDE_MIN_HEIGHT && asideOccupiedHeight(s.el, r) > SIDEBAR_ASIDE_MIN_HEIGHT) {
            hide(s.el, hidden);
            continue;
          }
        }
        // 條件 E：flex 拉伸的近空直立 rail（垂直 byline / 直書分享列 /
        // 書籤 rail）。父 flex + sibling 文字極小 + 高 > 400 + 寬 < main 寬
        // × 0.5 + 高 > 寬 × 2，且不含實質圖片——純結構幾何，clean-time 即
        // 成立（不靠 styler reflow 後的窄寬度）。
        // 2026-11-15 review A-01：split-main 容器不跑條件 E / E2。兩條都拿 main 的寬高
        // 當「整欄主文」的基準（E：寬 < main 寬 × 0.5；E2：高 ≥ main 高 × 0.8），
        // split-main 時 main 只是其中一個短段落區塊，E2 的等高條件形同恆真——flex
        // column 內一塊 520px 高的 inline svg / canvas 圖表（文字 < 100、無 img）整塊被
        // 藏（合成頁 probe：HEAD 中、v2.2.19 這類容器不進迴圈）。
        if (!splitMainOnly && s.el.getBoundingClientRect && main.el.getBoundingClientRect &&
            /flex/.test(getComputedStyle(el).display) &&
            s.textLen < main.textLen * SIDEBAR_COLUMN_TEXT_RATIO) {
          const r = s.el.getBoundingClientRect();
          const mr = main.el.getBoundingClientRect();
          if (r && mr && r.width > 0 && r.height > RAIL_MIN_HEIGHT &&
              r.width < mr.width * RAIL_MAX_WIDTH_RATIO &&
              r.height >= r.width * RAIL_MIN_ASPECT &&
              !railContainsRealImage(s.el)) {
            hide(s.el, hidden);
            continue;
          }
          // 條件 E2（v0.8.45）：flex-grow 均分的近空 rail。theverge
          // duet--layout--rail 實測：廣告 / 推薦 rail 的 flexGrow:1 與主欄
          // 均分（各 304px、寬度比 1.0），條件 E 的「寬 < main × 0.5」幾何
          // 假設失效；rail 沒清 → 主文被壓到卡片 42% 寬（body-width-narrow
          // 21/21 段）。等寬時改用更強的「絕對近空 + 等高拉伸」訊號：
          // 文字 < 100 chars（絕對值，主文欄不可能 9000px 高只有兩行字）+
          // 高度 ≈ main 高（>= 80%，flex align-stretch 分欄特徵）+ 高 >
          // 400 + 不含實質圖片 / 影音 embed。
          if (r && mr && r.height > RAIL_MIN_HEIGHT &&
              s.textLen < 100 &&
              r.height >= mr.height * 0.8 &&
              !railContainsRealImage(s.el) &&
              !(s.el.querySelector && s.el.querySelector('video, iframe'))) {
            hide(s.el, hidden);
          }
        }
      }
    }

    // ---- 條件 D pass：分類標籤微型欄 ------------------------------------
    // 獨立 pass，不受 main.textLen ≥ 500 門檻限制。入口條件改為「容器內
    // 至少一個 child 含 heading（h1-h4）且 textLen ≥ 50」。
    // CNN / BBC / 各新聞站常見的 section label（"News"、"Politics"、
    // "Science & Environment"）在 flex 欄與標題並排，textLen 極短（1-3 詞）、
    // linkDensity = 0，既有 A/B/C 全漏。
    // children 上限 4：分類標籤 pattern 是 flex row 裡 2-3 個 column，不是
    // 10+ children 的主文流。放寬到多 children 容器會大量誤殺短 sibling
    //（商周 postbody 14+ children 含 captioned-image / byline 等）。
    for (const el of candidates) {
      if (el !== articleEl && isInPreserved(el)) continue;
      const children = Array.from(el.children);
      if (children.length < 2 || children.length > 4) continue;

      let headingSib = null;
      for (const c of children) {
        if (/^H[1-4]$/.test(c.tagName) ||
            (c.querySelector && c.querySelector('h1, h2, h3, h4'))) {
          // v3.28.5（review 2026-12-26 R2-02）：已經被前面規則藏掉的區塊不能當「含標題的那一欄」。
          // 這條排在七十多條 hide 規則之後，容器裡有已藏區塊是常態：文末「（全文完）」旁邊一塊被清掉的
          // 延伸閱讀 → 短段落被當成它的側欄一起藏；下面的並排幾何 guard 對高度 0 的元素又不擋
          if (c.dataset && c.dataset.jreadHidden === '1') continue;
          if (norm(c.textContent).length >= CATEGORY_HEADING_SIBLING_MIN_TEXT) {
            headingSib = c;
            break;
          }
        }
      }
      if (!headingSib) continue;

      for (const c of children) {
        if (c === headingSib) continue;
        const cText = norm(c.textContent);
        // 2026-10-07 review A-01：門檻改 CJK 權重（30 raw 中文字是一句完整回答，
        // 不是 label）。
        if (NS.cjkWeightedLen(cText) > CATEGORY_LABEL_MAX_LEN) continue;
        if (cText.length === 0) continue;
        if (isInPreserved(c)) continue;
        if (c.dataset && c.dataset.jreadHidden === '1') continue;
        if (promotedTitleHead) {
          if (c === promotedTitleHead) continue;
          if (c.contains && c.contains(promotedTitleHead)) continue;
        }
        if (siblingContainsCanonicalTitle(c)) continue;
        if (/^H[1-4]$/.test(c.tagName) ||
            (c.querySelector && c.querySelector('h1, h2, h3, h4'))) continue;
        if (c.querySelector && c.querySelector('time')) continue;
        if (c.querySelector && c.querySelector('img, picture, video')) continue;
        if (bylineTextProtects(cText)) continue;
        // 2026-10-07 review A-01：條件 D 描述的是「與標題**並排**的微型欄」，
        // 入口原本只看 children 數與文字量、沒有任何並排訊號——「heading +
        // 一行短段落」上下堆疊的結構（問答體、章節標題 + 一句話）會整句被清。
        // 段落載體（p / li / blockquote / dd / figcaption）加幾何 guard：與
        // heading sibling 的 rect 必須垂直重疊（同一列並排，CNN "News" 型）才
        // 算欄；上下堆疊放行。只對段落載體收斂——div / span 型的堆疊 eyebrow
        // 仍照舊清（BBC index 卡片 metadata 實測全是堆疊 div，不動既有行為）。
        // jsdom 無幾何（兩者高度皆 0）時不擋，既有 fixture 行為不變。
        if (PARAGRAPH_CARRIER_TAG_RE.test(c.tagName) && !rectsVerticallyOverlap(c, headingSib)) continue;
        hide(c, hidden);
      }
    }
  }

  // ---- 主文內：absolute / fixed overlay 砍除 -----------------------------
  //
  // 場景：TBIJ thebureauinvestigates.com 實測——兩處 overlay 浮動側欄：
  //   (1) `<aside class="tb-o-fixed-left-sidebar__inner">` position absolute
  //       z-index 1，"We expose injustice / Bureau Insider" 品牌宣傳
  //   (2) `<div class="tb-c-story-authors tb-js-fixed-sidebar-stop-here">`
  //       position absolute z-index 2，文末 "About The Authors / Niamh
  //       McIntyre 報導 / Misbah Khan 報導 / Mark Sellman" 作者 bio
  // 原 design 在寬 viewport 浮在主文兩側、reader card 縮窄後與內文完全
  // 重疊、文字疊在一起。
  //
  // 通則：reader mode 的「flow > overlay」原則對任何 position:
  // absolute / fixed overlay 適用（不限 `<aside>` tag）。HTML5 `<aside>`
  // 是 semantic 次要內容、`<div>` 帶 absolute 也是 visual overlay；對
  // reader 都是雜訊。v0.7.111 把 v0.7.110 的 `<aside>`-only 規則放寬到
  // 任意 tag。
  //
  // 邊界保護：
  // - PRESERVE_SEL 內 skip（figure / blockquote / summary 內 absolute
  //   caption overlay 是設計一部分）
  // - position 必須是 absolute 或 fixed（static / relative / sticky 保留）
  // - articleEl 自身不算
  // - 主文段落保護：若 element 包含 > 500 chars 的單一 `<p>` 後代，視為
  //   主文流的一部分（絕對定位的主文容器，雖罕見但保留），不 hide。
  // - 父高度殘留修法（v0.7.112）：hide absolute child 後，父若 stylesheet
  //   `min-height` 或 `height` 預留空間給 absolute child（典型 hero header
  //   `min-height: 720px` 包 hero img + absolute title overlay），會留下
  //   大塊空白。一併清直接父的 min-height + height 為 0/auto。
  //   通則：absolute child 是為 overlay 而生的「視覺擴展」，父保留空間
  //   是配合它；child hidden 後保留空間就是 stale 設計殘留。
  // v0.8.48：absolute overlay media guard 的 img 細分判定。
  // 「內容級」img = 任一條：
  //   - 未載入 / lazy 1px placeholder（naturalWidth <= 8）——尺寸無法判定，
  //     保守視為內容圖（誤殺成本 = 主圖整塊消失，CNBC v0.7.170 教訓）
  //   - natural >= 200×150（原圖就是內容尺寸）
  //   - rendered >= 150×100（版面上以內容尺寸呈現）
  // 都不滿足（已載入的小 logo / icon）→ 不算內容媒體，overlay 照 hide。
  // v3.28.7（review 2026-12-26 R2-06）：尺寸判定只有 imgIsContentScale 一份；下面兩支
  // 只差「要不要排除連結／清單裡的圖」（原本是整段複製，改一支另一支不會跟）
  function imgIsContentScale(img) {
    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    if (w <= 8) return true; // 未載入 / placeholder：保守保護
    if (w >= 200 && h >= 150) return true;
    let r;
    try { r = img.getBoundingClientRect(); } catch (_) { r = null; }
    return !!(r && r.width >= 150 && r.height >= 100);
  }
  function containsContentScaleImg(el) {
    if (!el.querySelectorAll) return false;
    for (const img of el.querySelectorAll('img')) {
      if (imgIsContentScale(img)) return true;
    }
    return false;
  }

  // v0.8.80：含「非連結包裹」的內容級大圖（standalone hero）。img 不在 <a> /
  // <li> 內（排除推薦卡縮圖 / sidebar 列表縮圖——這些一律包連結），且尺寸達
  // 內容級（natural >= 200×150 或 rendered >= 150×100，或未載入 placeholder
  // naturalWidth <= 8 保守視為內容圖）。用來把「hero + meta header 群集」與
  // 「推薦 card grid」區分開：card grid 縮圖全包在 <a> 內、必為 false；hero
  // figure 的主圖直接露出、為 true。結構訊號（img 是否連結包裹 + 尺寸），不綁站點。
  function containsStandaloneContentImg(el) {
    if (!el || !el.querySelectorAll) return false;
    for (const img of el.querySelectorAll('img')) {
      if (img.closest && img.closest('a, li')) continue; // 連結縮圖 / 列表縮圖排除
      if (imgIsContentScale(img)) return true;
    }
    return false;
  }

  // v1.7.14：原版面「overflow clip 裁切在框外」的內容 hide。
  // 場景（NYT Magazine data-center-heist cage 實測）：header 媒體 wrapper
  // overflow:hidden、box 高度由設計對位到剛好裁在 hero 圖下緣，figure 的
  // <figcaption>（含 sr-only「Credit...」label + credit 文字）整個落在 clip
  // box 之外＝原頁刻意不顯示；可見的 credit 另外 render 成 article 內獨立
  // <p>，兩份在原版面幾何上重疊、使用者只感知一份。reader mode 卡片縮窄後
  // 圖跟著縮小、figcaption 順 reflow 滑進仍在的 clip 窗口 → 同一份 credit
  // 顯示兩次、且 sr-only「Credit...」一併露出。
  // 結構訊號（不綁站點 / class，硬規則 3）：clean 初期（styler reflow 前、
  // 原站幾何仍在）掃 articleEl 內 overflow-y clip 的容器，其子樹中 rect
  // 「完全落在容器 box 下緣之外」的元素＝設計性裁切、原頁不可見 → hide
  // （維持原頁視覺）。只認垂直下緣裁切——水平出框是 carousel／滑動輪播的
  // 正常結構，不碰。
  // 量測時機硬性約束：本規則必須在 collapse / styler reflow 類規則之前跑
  // ——reflow 後 clip 窗口內容物重排、「原本在框外」的訊號就消失了。前置的
  // outside-article hide 使 clip 容器整體位移不影響本判斷（box 與內容物同
  // 步位移、相對幾何不變）。
  // guard：
  //   - 含 img / picture / video / iframe 子樹（或自身）不 hide——lazy 媒體
  //     rect 不可信（0 高圖可能誤判在框外），誤殺成本＝主圖消失；遞迴往下找
  //     純文字部分
  //   - 含 h1（或自身）不 hide——主標題保護，與 v0.7.148 同原則
  //   - 含 >500 chars 的 <p> 不 hide——主文保護（「閱讀更多」max-height 截斷
  //     閘門類站點的正文尾段不可誤殺；閘門在 reader 內維持原樣裁切，視覺同
  //     原頁）
  //   - data-jread-player 子樹整段跳過（播放器內部 off-view 控制項是功能結構）
  //   - 刻意**不走 isInPreserved**：PRESERVE_SEL 含 figure / figcaption，但
  //     preserve 的目的是保護「可見內容」不被雜訊規則誤殺；本規則標的是
  //     「原頁不可見」的內容，figcaption 正是主要載體（NYT 場景）
  //   - scrollHeight 快速閘門：> clientHeight 才可能有裁切；jsdom 兩者皆 0
  //     → 閘門放行、rect 由 stubRect 提供（spec 見
  //     nyt-clip-cropped-caption.spec.js）；jsdom 無 stub 時 box 高 < 1 自動
  //     no-op
  function hideInsideArticleClipCroppedContent(articleEl, hidden) {
    for (const clipEl of _getArticleAllElements(articleEl)) {
      if (clipEl === articleEl) continue;
      if (clipEl.dataset && clipEl.dataset.jreadHidden === '1') continue;
      if (clipEl.closest && clipEl.closest('[data-jread-player]')) continue;
      let cs;
      try { cs = window.getComputedStyle(clipEl); } catch (_) { continue; }
      if (!cs) continue;
      // overflowY 為主；jsdom 不展開 overflow shorthand 成 longhand（computed
      // overflowY 回空字串）→ fallback 取 shorthand 末 token（雙值語法
      // 「overflow: x y」的 y 在後，單值同時作用兩軸，取尾都正確）
      const oy = cs.overflowY || String(cs.overflow || '').trim().split(/\s+/).pop() || '';
      if (!/(hidden|clip)/.test(oy)) continue;
      // 快速閘門：無內容溢出就不掃子樹（jsdom 兩者 0 → 放行走 rect 檢查）
      if (clipEl.scrollHeight && clipEl.scrollHeight <= clipEl.clientHeight + 1) continue;
      let box;
      try { box = clipEl.getBoundingClientRect(); } catch (_) { continue; }
      if (!box || box.height < 1 || box.width < 1) continue;
      // 2026-10-07 review A-04：規則目標是「設計性裁掉的 figcaption」（NYT），
      // 但同樣的入口（overflow hidden + 溢出 + 子元素完全出框）也命中行動版
      //「展開全文」截斷閘門（正文 wrapper max-height + 按鈕）。舊 guard 只認
      //「單一 <p> > 500 raw 字」——中文段落 80–200 字一段也沒有，閘門下的段落
      // 全被 display:none，按鈕又被無條件清掉 → 內容徹底讀不到（ltn / udn /
      // cna 真實頁加閘門 probe 實證：5 段中 4 段被藏、剩 1 段 render）。
      // 結構判準：出框內容累計散文量 ≥ CLIP_PROSE_GATE_MIN（CJK 權重）＝被裁
      // 的是正文不是 caption → 整容器不走 hide，改中和 max-height / overflow
      // 把閘門攤開（走 expandCollapsedSections 同款 snapshot / restore）。
      // hideCroppedBelowBox 的 per-child 500 raw 門檻維持不動（NYT 負控制 C）：
      // 任何單段過 500 raw 的中文段落權重必 ≥ 300、早被本閘門接走。
      const prose = croppedProseWeight(clipEl, box);
      if (prose >= CLIP_PROSE_GATE_MIN) {
        expandProseClipGate(clipEl, hidden);
        continue;
      }
      hideCroppedBelowBox(clipEl, box, hidden);
    }
  }

  // 出框（完全落在 box 下緣之外）的散文量：<p> 與 WYSIWYG 段落 div 的文字，
  // CJK 權重計。只量「出框」的部分——框內的段落是原頁就看得到的，不算被裁。
  const CLIP_PROSE_GATE_MIN = 300;
  function croppedProseWeight(clipEl, box) {
    let acc = 0;
    const walk = (node) => {
      if (!node.children) return;
      for (const child of node.children) {
        if (child.dataset && child.dataset.jreadHidden === '1') continue;
        let r = null;
        try { r = child.getBoundingClientRect(); } catch (_) { r = null; }
        const fullyBelow = r && r.height > 0 && r.width > 0 && r.top >= box.bottom - 0.5;
        if (fullyBelow) {
          if (child.tagName === 'P' || isProseParagraphDiv(child)) {
            acc += NS.cjkWeightedLen(norm(child.textContent));
            if (acc >= CLIP_PROSE_GATE_MIN) return;
            continue;
          }
          for (const p of child.querySelectorAll ? child.querySelectorAll('p') : []) {
            acc += NS.cjkWeightedLen(norm(p.textContent));
            if (acc >= CLIP_PROSE_GATE_MIN) return;
          }
          continue;
        }
        walk(child);
        if (acc >= CLIP_PROSE_GATE_MIN) return;
      }
    };
    walk(clipEl);
    return acc;
  }

  // 散文截斷閘門：中和 max-height / height / overflow（只動真的在裁切的宣告），
  // 快照進 __styleResets 由 restoreAllStyleResets 還原。
  function expandProseClipGate(clipEl, hidden) {
    let cs;
    try { cs = window.getComputedStyle(clipEl); } catch (_) { return; }
    if (!cs) return;
    const decls = {};
    if (cs.maxHeight && cs.maxHeight !== 'none') decls['max-height'] = 'none';
    if (cs.height && cs.height !== 'auto' && clipEl.scrollHeight > clipEl.clientHeight + 1) decls['height'] = 'auto';
    decls['overflow'] = 'visible';
    const prev = snapshotStyles(clipEl, ['max-height', 'height', 'overflow']);
    applyImportant(clipEl, decls);
    clipEl.setAttribute(EXPANDED_ATTR, '1');
    addStyleResets(hidden, [{ el: clipEl, prev, __expandedAttr: true }]);
  }

  // 遞迴：完全落在 box 下緣外且無媒體 / h1 / 長段落 → hide；部分在框內或
  // 帶保護對象 → 往下找更深的純出框子孫
  function hideCroppedBelowBox(node, box, hidden) {
    if (!node.children) return;
    for (const child of node.children) {
      if (child.dataset && child.dataset.jreadHidden === '1') continue;
      const TAG = child.tagName;
      const isMediaOrTitle = TAG === 'IMG' || TAG === 'PICTURE' ||
        TAG === 'VIDEO' || TAG === 'IFRAME' || TAG === 'H1';
      let r = null;
      try { r = child.getBoundingClientRect(); } catch (_) { r = null; }
      const fullyBelow = r && r.height > 0 && r.width > 0 &&
        r.top >= box.bottom - 0.5;
      if (fullyBelow && !isMediaOrTitle &&
          !(child.querySelector &&
            child.querySelector('img, picture, video, iframe, h1'))) {
        let hasLongP = false;
        const ps = child.querySelectorAll ? child.querySelectorAll('p') : [];
        // v1.7.43：長度過 norm()（raw textContent 的縮排/換行會灌爆門檻，同 C4）
        for (const p of ps) {
          if (norm(p.textContent).length > 500) { hasLongP = true; break; }
        }
        if (TAG === 'P' && norm(child.textContent).length > 500) hasLongP = true;
        if (!hasLongP) {
          hide(child, hidden);
          continue;
        }
      }
      hideCroppedBelowBox(child, box, hidden);
    }
  }

  // v1.7.6：full-bleed「圖疊標題」hero 媒體層還原 flow。
  // 場景（NYT Style 版 too-many-books 實測，translate-first 與英文皆中）：
  // header 兩層結構——absolute 層裝 hero <picture>、static 兄弟層裝 h1＋摘要、
  // header 自身 stylesheet height:100vh（full-bleed 設計、兩層在原站桌寬下
  // 由設計對位）。reader card 縮窄後 absolute 層脫離 flow 直接蓋在標題文字
  // 上（標題被 hero 圖遮住）、100vh 高度殘留大片空白。
  // 既有規則為何接不住：媒體層走 v0.7.170 media-wrapper guard（含 picture →
  // 不 hide，保護正確——這是主文 hero）但 position:absolute 原樣留下；
  // v1.0.4 高度 reset 掛在 collapse 軌、需要 hidden child 觸發，本場景
  // 無任何 child 被 hide → collapse 不跑。
  // 結構訊號（不綁站點 / class、無 rect 條件、jsdom 可驗、翻譯無關）：
  // absolute/fixed 媒體層的 containing block（最近 positioned 祖先，articleEl
  // 為界）內、媒體層之外存在 article 標題 <h1> ＝「overlay-headline
  // template」。與 v0.8.87 title overlay 同原則（reader mode 下 flow >
  // overlay）：
  //   - 媒體層 position:static 還原 flow，並以 order:1 排到標題塊之後
  //     （NYT 自家窄版 mobileBelowLede 設計同樣是標題先、圖在後）
  //   - containing block 若是 flex/grid → 強制 flex column（原 flex-row 會
  //     讓還原後的兩層並排壓縮）；stylesheet 高度佔位（100vh）reset 回
  //     內容撐出（與 absolute overlay parent reset 同門檻）
  // 不命中的既有保護對象：CNBC aspect-ratio imageContainer（positioned 祖先
  // 是專屬媒體 wrapper、內無 h1）、player 結構（data-jread-player 明確跳過）、
  // title overlay（h1 在層內 → 走 v0.8.87 分支）。
  function maybeRestoreHeroMediaOverlayFlow(el, articleEl, resets, heightSeen) {
    if (el.closest && el.closest('[data-jread-player]')) return;
    // containing block：最近 positioned 祖先。articleEl 自身不算——articleEl
    // 涵蓋整篇、其內必有 h1，把它當 containing block 會讓所有 absolute 媒體
    // wrapper 全部誤命中
    let cb = el.parentElement;
    while (cb && cb !== articleEl) {
      let ccs;
      try { ccs = window.getComputedStyle(cb); } catch (_) { return; }
      if (ccs && ccs.position !== 'static') break;
      cb = cb.parentElement;
    }
    if (!cb || cb === articleEl || !cb.querySelector) return;
    const h1 = cb.querySelector('h1');
    if (!h1 || (el.contains && el.contains(h1))) return;
    if (h1.closest && h1.closest('[data-jread-hidden="1"]')) return;
    resets.push({
      el,
      prev: snapshotStyles(el, ['position', 'top', 'left', 'right', 'bottom', 'order'])
    });
    applyImportant(el, {
      'position': 'static',
      'top': 'auto', 'left': 'auto', 'right': 'auto', 'bottom': 'auto',
      'order': '1'
    });
    // v1.7.7：祖先鏈 viewport-scale 高度佔位 flatten（見 helper 註解）。
    // 放在 cb 高度 reset 之前：flatten 若已處理 cb，heightSeen 讓下面跳過，
    // 反向亦然（同一 el 只 snapshot 一次，避免 restore 還原到我們自己的值）
    flattenViewportHeightReserveChain(el, articleEl, resets, heightSeen);
    let cbCs = null;
    try { cbCs = window.getComputedStyle(cb); } catch (_) { cbCs = null; }
    if (!cbCs) return;
    const cbProps = [];
    const cbDecls = {};
    if (/flex|grid/.test(cbCs.display)) {
      cbProps.push('display', 'flex-direction');
      cbDecls['display'] = 'flex';
      cbDecls['flex-direction'] = 'column';
    }
    if (!heightSeen.has(cb) &&
        (parseFloat(cbCs.minHeight) > 0 || parseFloat(cbCs.height) > 100)) {
      heightSeen.add(cb);
      cbProps.push('min-height', 'height');
      cbDecls['min-height'] = '0';
      cbDecls['height'] = 'auto';
    }
    if (cbProps.length) {
      resets.push({ el: cb, prev: snapshotStyles(cb, cbProps) });
      applyImportant(cb, cbDecls);
    }
  }

  // v1.7.7：full-bleed「viewport-scale 高度佔位」祖先鏈 flatten。
  // 場景（NYT Arts 版 mike-d-new-album 實測，cage live probe）：overlay-headline
  // 的另一種模板變體——absolute 媒體層「自身」同時裝 hero <video> 與一份重複
  // h1（原站 full-bleed 寬度疊在圖上的標題；窄版另 render 一份可見 h1 在兄弟
  // 欄）。層含 h1 → 先命中 v0.8.87 title-overlay 分支（只還原 position:static、
  // 不處理高度佔位），v1.7.6 hero-media 分支（有 containing block 高度 reset）
  // 走不到；層內 h1 也讓 v1.0.3 cinemagraph 的 wrapper 爬升提前 break
  //（wrapper === video → skip）。且高度佔位不只一層：實測三層 wrapper 各自
  // stylesheet height:100vh——v1.7.6 cb reset 只碰單一 containing block、
  // v1.0.4 掛 collapse 軌需 hidden child，全部接不住 → 摘要與 byline 之間
  // 殘留一整頁（100vh）純空白。
  // 規則（結構通則，不綁站點 / class，硬規則 3）：absolute overlay 層被還原回
  // flow 時（title-overlay 與 hero-media 兩分支共用同一支 helper，避免雙實作
  // drift），full-bleed 對位設計已被 linearize，祖先鏈上 viewport-scale 的
  // 高度佔位失去設計意義——從層的 parent 沿鏈走到 articleEl（不含），rect
  // 高度 >= 80% viewport（v1.0.4 同款簽名門檻）的祖先 reset height:auto /
  // min-height:0。對「內容撐出」的高度 height:auto 是 no-op（視覺零風險）、
  // 只有 stylesheet 固定佔位會塌回內容高；player 結構（data-jread-player）
  // 高度是播放器佔位、整鏈跳過。由內往外逐層 apply：內層 reset 後同步
  // reflow，外層若只是被內層撐高會自動掉出門檻、不誤碰。
  // heightSeen：與 cb reset / absolute overlay parent reset 共用的「已寫過
  // height 的元素」集合——同一元素只 snapshot 一次，否則第二次 snapshot 會
  // 拍到我們自己寫入的 !important 值、退出 reader mode 還原成我們的值。
  // jsdom rect 全 0 → 自動不命中（spec 用 stubRect 驗，見
  // nyt-overlay-headline-viewport-reserve.spec.js）。
  function flattenViewportHeightReserveChain(el, articleEl, resets, heightSeen) {
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    if (!vh) return;
    let p = el.parentElement;
    while (p && p !== articleEl && p !== document.body) {
      if (p.getAttribute && p.getAttribute('data-jread-player') === '1') return;
      if (!heightSeen.has(p)) {
        let r = null;
        try { r = p.getBoundingClientRect(); } catch (_) { r = null; }
        if (r && r.height >= vh * 0.8) {
          heightSeen.add(p);
          resets.push({ el: p, prev: snapshotStyles(p, ['height', 'min-height']) });
          applyImportant(p, { 'height': 'auto', 'min-height': '0' });
        }
      }
      p = p.parentElement;
    }
  }

  // v1.7.72：被拉回 flow 的 title overlay 若自帶 aspect-ratio 佔位盒 → 一併攤平。
  // 根因（latimes.com talking-heads 實證，Jimmy 2026-08-18 截圖）：站方把標題塊
  // 當 hero 圖的覆蓋層，用 `aspect-ratio: 3/2`（Tailwind `aspect-[3/2]` utility）
  // 讓它跟下方 hero 圖同一個比例盒。absolute 時它脫離 flow、比例盒不佔垂直空間；
  // 一旦上面那段把它拉回 static，比例盒就成了 normal flow 的高度來源——608px 寬
  // × 3/2 ＝ 405px 高，裡面只有 96px 的標題文字 → 標題下方一大片空白。
  // 通則（不綁站點 / class）：「被我們從 absolute 拉回 flow 的覆蓋層」的
  // aspect-ratio 是為了對位被它蓋住的媒體、不是自身內容需求，回到 flow 就只剩
  // 純空白佔位——與 flattenViewportHeightReserveChain 攤平 100vh 佔位同源，差別
  // 只在佔位載體是 aspect-ratio 而不是 height。
  // 收斂（避免誤殺「比例盒真的是自己內容的框」的覆蓋層）：
  //   - 有媒體後代（img / picture / video / canvas / svg / iframe）→ 比例盒可能
  //     就是那張圖 / 那個嵌入的框，不動（媒體另有 styler MEDIA_CAP / picture
  //     reset 那套接手）
  //   - 有 background-image → 比例盒是背景圖的顯示面積，清了背景圖等於不見
  // styler 既有的 aspect-ratio reset 為何接不到：那條靠 class 訊號（picture /
  // [class*="ratio"] / placeholder / object-fit），`aspect-[3/2]` 不含 "ratio"；
  // 而把它擴成 [class*="aspect"] 會一併掃到 Tailwind `aspect-w-16` 這類影片嵌入
  // wrapper（清掉比例盒 → 內層 absolute iframe 塌回 150px 預設高），代價更大。
  //
  // 這條驗 X、不驗 Y：只驗「站方宣告的固定比例佔位有沒有被解除」，不驗解除後
  // 剩下的高度好不好看（那是 styler 與 harness GAP audit 的層次）。
  const OVERLAY_MEDIA_SEL = 'img, picture, video, canvas, svg, iframe';
  function overlayIsEmptyAspectReserve(el, cs) {
    if (!cs) return false;
    const ar = String(cs.aspectRatio || '').trim();
    // 'auto' / 'auto 16 / 9'（replaced element 內建比例）都不是站方宣告的佔位盒
    if (!ar || /^auto\b/.test(ar)) return false;
    if (el.querySelector && el.querySelector(OVERLAY_MEDIA_SEL)) return false;
    const bg = cs.backgroundImage;
    if (bg && bg !== 'none') return false;
    return true;
  }

  // v2.2.17：「標題覆蓋層」判定——含 h1（v0.7.148），或含一個**可見**後代、其文字
  // 即本文標題（titleMatchesCanonical）。roomie 實證：可見標題是疊圖層內的
  // span.title，真 h1 是 sr-only、放在 display:none 的行動版區塊 → 只認 h1 的
  // guard 落空，整個疊圖層（標題 + 日期 + 作者）被當 chrome overlay 藏掉。
  function isTitleOverlayCarrier(el) {
    if (!el.querySelector) return false;
    if (el.querySelector('h1')) return true;
    for (const d of el.querySelectorAll('h2, h3, p, span, div, a, strong')) {
      const t = d.textContent || '';
      if (t.length > 300) continue;
      if (!titleMatchesCanonical(t)) continue;
      if (isSiteHiddenWithin(d, el)) continue; // 行動版 display:none 副本不算
      return true;
    }
    return false;
  }

  function hideInsideArticleAbsoluteOverlays(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const parentHeightResets = [];
    const titleOverlayResets = [];
    const heroMediaFlowResets = [];
    const seenParents = new Set();
    // v1.7.7：本函式內所有「height/min-height reset」共用的去重集合——同一
    // 元素只 snapshot 一次（第二次 snapshot 會拍到我們自己寫的 !important 值，
    // 退出 reader mode 時還原成我們的值而非站方原值）
    const heightSeen = new Set();
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      // v2.2.17：isInPreserved 改到「標題覆蓋層拉回 flow」分支之後才擋。preserved
      // 的語意是「不可 hide」，而拉回 flow 是非破壞性還原——theconversation 實證：
      // 標題 header 是 <figure> 內的 absolute 疊圖層，舊順序在入口就 skip，連拉回
      // flow 都沒做 → 黑字（styler 改色）疊在深色主圖上看不見。
      const preserved = isInPreserved(el);
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
      // v0.7.119：排除媒體元素自身——IMG / PICTURE / VIDEO / SOURCE 帶
      // position: absolute 是 aspect-ratio container 內媒體填滿父寬高的
      // 常見 layout pattern（cna / ebc / WordPress / Substack hero 圖配
      // padding-bottom hack 或 CSS aspect-ratio property）；styler 已對
      // `[data-jread-active] img/video` 強制 position: static、cleaner
      // resetMediaPlaceholderPadding 對父 aspect-ratio container reset，
      // 兩條已足以處理 media。這條 rule 設計目的是清「文字 / div / aside
      // / 按鈕」類視覺 overlay，媒體本身不該列入——誤殺成本（主圖消失）
      // 遠高於漏網成本（極少數 image-banner overlay，styler position:static
      // 也已視覺退回 inline-flow）。實機 ebc.net.tw /news/society/548318
      // 主圖 IMG 原站 position: absolute 配 .article_cover aspect-ratio
      // container，被誤 hide 後 reader card 主圖整段消失只剩圖說文字。
      const TAG = el.tagName;
      if (TAG === 'IMG' || TAG === 'PICTURE' || TAG === 'VIDEO' || TAG === 'SOURCE') continue;
      // v2.5.8：已知內容 embed 的 iframe 同理排除。responsive 影片嵌入的通用寫法是
      // 「relative 外殼 + padding-top 撐比例 + iframe position:absolute 填滿」，iframe
      // 自己就是那個 absolute 元素——不在 figure 內時（isInPreserved 保護不到）會被本
      // 規則當 overlay 藏掉，外殼留一塊 16:9 空白。dev.to YouTube 實證（Jimmy
      // 2026-11-16 裁定修）：iframe 被藏、外殼 608×342 空白。不另查白名單：非白名單
      // 的 iframe 已由先跑的 hideInsideArticleThirdPartyIframes 藏掉（本迴圈開頭就
      // skip），figure 內的由下方 preserved 擋——走到這裡的 iframe 只剩已知內容
      // embed。留下來後由 styler 的 fill-iframe 機制 pin 回填滿外殼。
      if (TAG === 'IFRAME') continue;
      // v2.5.18：影片佔位殼的播放鍵與它裡面的東西排除（見 isEmbedPlaceholderPlayButton）。
      // 播放鍵本身就是「absolute、不含媒體」的覆蓋層，hideInsideArticleAllButtons 放行
      // 之後會在這裡被當 overlay 藏掉；它裡面的視覺隱藏標籤（absolute 的 sr-only span）
      // 被藏時，下方「清直接父的 height 殘留」又會把播放鍵壓成 2px 高、點不到
      //（simonwillison <lite-youtube> probe 兩輪實證）。先用 closest 擋，不在按鈕內的
      // absolute 元素不付判定成本。
      {
        const hostBtn = el.closest && el.closest(INTERACTIVE_BTN_SEL);
        if (hostBtn && isEmbedPlaceholderPlayButton(hostBtn)) continue;
      }
      // v0.7.148 guard：含 `<h1>` → 視為「hero header title overlay」設計，
      // 不 hide（hide 後 h1 雖自身 visible 但 ancestor display:none 會連帶
      // 0×0 不可見、標題完全消失）。TBIJ thebureauinvestigates.com 實機
      // 案例：`<div class="tb-c-story-header__heading">` position:absolute
      // 包 `<h1.tb-c-story-header__title>`——design 用 absolute 把主標題
      // 定位在 hero image 上方，reader card 縮窄後沒意義但 hide 就連標題
      // 一起消失。
      // 通則：semantic h1 是「主文標題」最強訊號，含 h1 的 absolute wrapper
      // 99% 是「title overlay」設計、不該被當 chrome overlay 砍。漏網成本
      // （site banner h1 overlay 殘留）遠低於誤殺成本（主標題消失）。
      // 不擴及 h2-h6：section heading 包在 absolute wrapper 罕見也通常無
      // semantic 主文意義，保留現有 hide 行為。
      //
      // v0.8.87：h1-guard 保留 wrapper 但不能讓它停在 position:absolute——
      // absolute 的 title overlay 脫離正常 flow、不佔垂直空間，緊接其後的
      // 內文段落會 flow 上來與標題重疊。mag.clab.org.tw 實機：
      //   <div.art-banner position:relative height:0>   ← reader 下塌成 0
      //     <div.bgcolor position:absolute top:0>        ← 標題 overlay
      //       <div.flex-txt><h1>標題</h1></div>
      // art-banner 內唯一 in-flow 內容（bgcolor）是 absolute → 父高度 0、
      // 標題浮在頂端、第一段內文 top 比標題 bottom 還高 60px（重疊）。
      // 通則：含 h1 的 title overlay 在 reader mode 應回歸 normal flow
      //（flow > overlay，與本函式整體原則一致）——強制 position:static 讓
      // 標題佔回垂直空間、撐起塌掉的 hero banner 父、內文 flow 到標題下方。
      // 可逆：snapshot inline → 退出 reader mode 還原。
      if (isTitleOverlayCarrier(el)) {
        const cur = cs.position;
        if (cur === 'absolute' || cur === 'fixed') {
          const overlayProps = ['position', 'top', 'left', 'right', 'bottom'];
          const overlayDecls = {
            'position': 'static',
            'top': 'auto', 'left': 'auto', 'right': 'auto', 'bottom': 'auto'
          };
          // v1.7.72：連同站方的 aspect-ratio 佔位盒一起攤平（見 helper 註解）
          if (overlayIsEmptyAspectReserve(el, cs)) {
            overlayProps.push('aspect-ratio');
            overlayDecls['aspect-ratio'] = 'auto';
          }
          // v2.2.7：覆蓋層的 transform 一併清掉（grubstreet chocolate-conspiracy
          // 實證，Jimmy 2026-10-28 截圖）。站方用「absolute + top/left:50% +
          // translate(-50%,-50%)」把標題塊置中疊在 hero 圖上；上面只把 position
          // 打回 static，translate 照樣作用在 flow 位置上 → 整塊往左上推出卡片
          //（標題左側被切）、原位置留一大片空白。translate 置中只對 absolute 定位
          // 有意義，回到 flow 後純屬位移殘留——與 position / inset 同一組事實。
          if (cs.transform && cs.transform !== 'none') {
            overlayProps.push('transform');
            overlayDecls['transform'] = 'none';
          }
          // v2.2.17：CSS 個別變形屬性（translate / rotate / scale）是同一組事實
          // ——Tailwind v4 寫 `translate: -50%`，computed transform 為 none、
          // translate 為 -50%，只清 transform 照樣左移半寬被父層裁掉（aeon 實證：
          // h1 落在卡片內容起點左側 130px）。
          for (const prop of ['translate', 'rotate', 'scale']) {
            const v = cs.getPropertyValue(prop);
            if (v && v !== 'none') {
              overlayProps.push(prop);
              overlayDecls[prop] = 'none';
            }
          }
          titleOverlayResets.push({
            el,
            prev: snapshotStyles(el, overlayProps)
          });
          applyImportant(el, overlayDecls);
          // v2.2.7：覆蓋層內文字的 text-shadow 同步清掉——那是站方為了「白字疊在
          // 圖上」補的對比，回到讀者卡片純色底後只剩一層模糊暈影。text-shadow 可由
          // 後代各自宣告，只清本層不夠，逐一掃後代（標題塊元素數小）
          // v2.2.17：box-shadow 同理——站方在標題（或其 ::before / ::after）上掛
          // 大範圍暗色 box-shadow 當「白字疊照片」的暗化遮罩（aeon：h1::before
          // absolute + `0 0 140px 140px rgba(0,0,0,.6)`），回到卡片底色後只剩一團
          // 灰色漸層塊。元素自身 inline 清；pseudo 無法 inline，標 attr 交 styler。
          for (const d of _selfAndDescendants(el, '*')) {
            let dcs;
            try { dcs = window.getComputedStyle(d); } catch (_) { continue; }
            if (!dcs) continue;
            const clear = {};
            if (dcs.textShadow && dcs.textShadow !== 'none') clear['text-shadow'] = 'none';
            if (dcs.boxShadow && dcs.boxShadow !== 'none') clear['box-shadow'] = 'none';
            const names = Object.keys(clear);
            if (names.length) {
              titleOverlayResets.push({ el: d, prev: snapshotStyles(d, names) });
              applyImportant(d, clear);
            }
            let pseudoShadow = false;
            // 無 layout 引擎（jsdom）不量 pseudo——未實作帶 pseudo 參數的
            // getComputedStyle（同 styler passHeadingPseudoSpacerReset 的 short-circuit）
            const rootEl = document.documentElement;
            const hasLayout = !!rootEl && rootEl.getBoundingClientRect().height > 0;
            if (hasLayout) for (const pseudo of ['::before', '::after']) {
              let pcs;
              try { pcs = window.getComputedStyle(d, pseudo); } catch (_) { pcs = null; }
              if (pcs && pcs.boxShadow && pcs.boxShadow !== 'none') { pseudoShadow = true; break; }
            }
            if (pseudoShadow && d.setAttribute) {
              d.setAttribute(OVERLAY_PSEUDO_SHADOW_ATTR, '1');
              titleOverlayResets.push({ el: d, prev: {}, __removeAttr: OVERLAY_PSEUDO_SHADOW_ATTR });
            }
          }
          // v1.7.7：title overlay 還原 flow 後，祖先鏈 viewport-scale 高度
          // 佔位一併 flatten——NYT mike-d-new-album 變體把重複 h1 裝進媒體層
          // 內，走本分支而非 hero-media 分支，100vh 佔位（實測三層）沒人清
          // → 摘要與 byline 之間留一整頁空白（見 helper 註解）
          flattenViewportHeightReserveChain(el, articleEl, titleOverlayResets, heightSeen);
        }
        continue;
      }
      if (preserved) continue;
      // v0.7.170 guard：含 picture / img / video 後代 → 視為「aspect-ratio
      // 媒體 wrapper」（lazy-load padding-bottom hack + 內層 absolute container
      // 包 picture 是跨 CMS 通用 pattern）。CNBC InlineImage 實機:
      //   <div padding-bottom:55.5%>  <!-- aspect-ratio placeholder -->
      //     <span class="transition-fade-...">
      //       <div>
      //         <div class="imageContainer" style="position:absolute">  ← THIS
      //           <picture><source><img></picture>
      //   imageContainer 是 absolute div，舊 rule 把它當 overlay 砍，picture +
      //   主圖被 ancestor display:none 連帶消失。img / picture / video TAG 本
      //   身已有本函式開頭的媒體 tag 排除，但 wrapper div 沒，這條補洞。
      //   通則：absolute div 內含 media 元素 → 99% 是 media wrapper layout，
      //   不是「文字/裝飾 overlay」。漏網成本（極少數帶 hero img 的整塊 banner
      //   overlay）遠低於誤殺成本（主圖整塊消失）。Jimmy 2026-05-23 CNBC
      //   blob dark mode 截圖揭穿主圖完全消失，light mode 也部分消失。
      // v0.8.48 healthsystemtracker 細分：guard 只認「內容級」媒體。sidebar
      // 推廣框（absolute 全欄高 rail）內含 102×34 小 logo img 也被舊 guard
      // 豁免 → reader 下塌縮成 0 寬、文字疊印在內文上。picture / video 不
      // 細分照舊保護；bare img 改由 containsContentScaleImg 判尺寸（未載入
      // / lazy placeholder 保守視為內容圖，CNBC lazy hero 教訓不回退）。
      if ((el.querySelector && el.querySelector('picture, video')) ||
          containsContentScaleImg(el)) {
        // media wrapper：不 hide（v0.7.170 主圖保護），但 full-bleed
        // overlay-headline template 要還原 flow（見 helper 註解）
        maybeRestoreHeroMediaOverlayFlow(el, articleEl, heroMediaFlowResets, heightSeen);
        continue;
      }
      // 主文段落保護：含 > 500 chars 的單一 <p> 後代 → 視為主文，skip
      let hasLongParagraph = false;
      const ps = el.querySelectorAll && el.querySelectorAll('p');
      if (ps) {
        // v1.7.43：長度過 norm()（raw textContent 的縮排/換行會灌爆門檻，同 C4）
        for (const p of ps) {
          // v3.28.7（R2-05）：CJK 權重（中文 250 字的段落就是主文）
          if (mainTextLen(norm(p.textContent)) > 500) {
            hasLongParagraph = true;
            break;
          }
        }
      }
      if (hasLongParagraph) continue;
      // byline guard（v0.8.48 theverge 修法）：containsContentScaleImg 細分
      // 後，「absolute byline 區塊 + 小頭像」（by Andrew Liszewski + avatar）
      // 不再被 img guard 豁免 → 作者署名整塊消失（B 類誤殺）。文字開頭命中
      // BYLINE_TEXT_RE（by X / 日期 / 撰文：）的 absolute 區塊視為 byline
      // 保留；內部 share / comments 按鈕由 button 類規則各自清。
      // 只看開頭 60 chars——byline 區塊常拖著 author bio popup 長文字，
      // 整段測會被稀釋；photo credit overlay（也以 by 開頭）已由先跑的
      // hideInsideArticleAbsoluteCreditOverlays 標 hidden、不會走到這。
      {
        const headText = norm(el.textContent || '').slice(0, 60);
        if (headText && bylineTextProtects(headText)) continue;
        // v2.2.20：Shinkansen 把作者 chip 攤平成純文字後 role=button 消失（theverge
        // fe267f 雙作者實測），剩 byline 容器內的作者 hover-card 這個結構訊號
        if (bylineBoxHasAuthorHoverCard(el, false)) continue;
        // v2.2.20：翻譯後「作者：X」開頭文字接不住（theverge fe267f）——區塊內有
        // 作者名 chip 就是 byline（翻譯無關，判定見 isBylineNameChip）
        if (el.querySelectorAll &&
            Array.from(el.querySelectorAll('[role="button"]')).some(isBylineNameChip)) continue;
      }
      hide(el, hidden);
      // 清直接父的 min-height/height 殘留（避免父預留 absolute child 空間
      // 後仍空著一大塊）
      // v0.8.45：player 結構的 parent 跳過——player root 的高度是 player
      // 佔位、不是「為 absolute child 預留的殘空間」。ms.now JW Player
      // 實測：jw-controls 類 absolute child 被本規則清掉後，parent reset
      // 把 jw-wrapper 高度打成 auto → player 塌成 16px、JW JS 以負 margin
      // 把 video 置中於塌掉的容器 → video 突出 342px 蓋住 dek 文字 +
      // 流空間錯位出 245px 假空白（gap audit y=206）。同理 parent 內仍含
      // visible video / iframe 時也不 reset（高度 = 媒體佔位）。
      const parent = el.parentElement;
      if (parent && parent !== articleEl && !seenParents.has(parent)) {
        seenParents.add(parent);
        const isPlayerStruct = parent.getAttribute &&
          parent.getAttribute('data-jread-player') === '1';
        let hasVisibleMedia = false;
        if (!isPlayerStruct && parent.querySelectorAll) {
          for (const m of parent.querySelectorAll('video, iframe')) {
            if (!m.closest('[data-jread-hidden="1"]')) { hasVisibleMedia = true; break; }
          }
        }
        if (!isPlayerStruct && !hasVisibleMedia && !heightSeen.has(parent)) {
          let pcs;
          try { pcs = window.getComputedStyle(parent); } catch (_) { pcs = null; }
          if (pcs && (parseFloat(pcs.minHeight) > 0 || parseFloat(pcs.height) > 100)) {
            heightSeen.add(parent);
            parentHeightResets.push({
              el: parent,
              prev: snapshotStyles(parent, ['min-height', 'height'])
            });
            applyImportant(parent, { 'min-height': '0', 'height': 'auto' });
          }
        }
      }
    }
    addStyleResets(hidden, parentHeightResets);
    addStyleResets(hidden, titleOverlayResets);
    addStyleResets(hidden, heroMediaFlowResets);
  }

  // ---- 主文內：negative z-index 後代 reset -------------------------------
  //
  // 場景：vocus.cc 文章 reader mode 下 H1 標題不可見——標題本身 color
  // 正常、opacity 1、visibility visible，但其 ancestor `<header>` 設
  // `z-index: -1`。此 ancestor 配上父 DIV 有 opaque background
  // (`rgb(255, 255, 255)`) → header 與其所有後代（含 H1）渲染 in 父
  // 的 stacking context 底層、被父 background 遮住 → 視覺消失。
  //
  // 通則：reader mode 是 single-column flow、後代不需要負 z-index
  // 創造 "behind parent" 效果（原 design 常用此手法做 hero overlay 視差
  // 或 decorative 背景元素）。把任何 negative z-index 的 articleEl 後代
  // 強制 `z-index: auto !important`，恢復正常 stacking。
  //
  // 邊界保護：
  // - 只重置 negative z-index（< 0）；positive 與 auto 保留（合法絕對
  //   定位用 z-index 控制 overlay 仍需保留）
  // - PRESERVE_SEL 內 skip（figure 內絕對定位 caption 等可能需要 z-index）
  // - articleEl 自身不算
  function resetNegativeZIndex(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const resets = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      const zi = parseInt(cs.zIndex, 10);
      if (isNaN(zi) || zi >= 0) continue;
      resets.push({ el, prev: snapshotStyles(el, ['z-index']) });
      applyImportant(el, { 'z-index': 'auto' });
    }
    addStyleResets(hidden, resets);
  }

  // ---- 主文後代「full-bleed」負 margin 修法（v0.7.115）----
  // 結構特徵（非站點特判）：原站 hero header / hero figure 類元素常用
  //   `margin-left: -Npx; margin-right: -Npx`
  // 配合 `max-width: 100%` 做「full-bleed」效果——讓元素視覺寬度超出主文
  // container、貼齊整段 design layout 的 outer column 寬。原站正常版面下
  // article container 寬到能容納這種負 margin overshoot（外圍有 outer
  // wrapper 撐起足夠空間）。
  //
  // reader card 把 article cap 至 720px + 大 padding 後，這類負 margin
  // 直接把後代元素拉到 article content box 外側——標題 + meta text 看起來
  // 「飄到 reader card 左邊背景外」（twz.com hero header `.full-bleed`
  // `margin-left/right: -336px` 實測案例）。
  //
  // 修法：對 articleEl 內任意後代，若 computed `margin-left` 或
  // `margin-right` < 0、且該後代 rect **實際逃出 article content box**
  // （rect.left < articleEl content-left 或 rect.right > content-right），
  // 強制 `margin-left/right: 0 !important`。
  //
  // 邊界保護：
  // - articleEl 自身不動（articleEl 居中 margin 由 styler `margin: 40px
  //   auto` 控制）
  // - PRESERVE_SEL（figure / blockquote / figcaption / summary）內 skip
  //   ——pull-quote / caption 類 intentional bleed 不誤殺
  // - 已被 hide 者跳過
  // - 必須 rect 實際 overflow 才 reset（小幅負 margin 用於 inline icon
  //   對齊 / 邊框相疊等不會 overflow 的 case 不會誤觸發）
  function resetNegativeHorizontalMargins(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    let articleRect, articleCs, articleContentLeft, articleContentRight;
    try {
      articleRect = articleEl.getBoundingClientRect();
      articleCs = window.getComputedStyle(articleEl);
    } catch (_) { return; }
    if (!articleRect || articleRect.width < 1) return;
    articleContentLeft = articleRect.left + (parseFloat(articleCs.paddingLeft) || 0);
    articleContentRight = articleRect.right - (parseFloat(articleCs.paddingRight) || 0);

    const resets = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      const ml = parseFloat(cs.marginLeft);
      const mr = parseFloat(cs.marginRight);
      const hasNegML = !isNaN(ml) && ml < 0;
      const hasNegMR = !isNaN(mr) && mr < 0;
      if (!hasNegML && !hasNegMR) continue;
      let rect;
      try { rect = el.getBoundingClientRect(); } catch (_) { continue; }
      if (!rect || rect.width < 1) continue;
      // threshold 2px：避免 sub-pixel rounding 邊界誤觸發
      const overflowsLeft = hasNegML && rect.left < articleContentLeft - 2;
      const overflowsRight = hasNegMR && rect.right > articleContentRight + 2;
      if (!overflowsLeft && !overflowsRight) continue;
      const props = ['margin-left', 'margin-right'];
      resets.push({ el, prev: snapshotStyles(el, props) });
      applyImportant(el, { 'margin-left': '0', 'margin-right': '0' });
    }
    addStyleResets(hidden, resets);
  }

  // ---- 主文內：廣告位 grid / flex cell 被 AdBlocker 清後殘留的欄位寬度 ----
  // 結構特徵（非站點特判）：原站用 CSS Grid / Flex 做「主文 + 廣告側欄」多
  // 欄 layout，AdBlocker（或站點自身）把廣告元素 hide 後，**grid cell / flex
  // child 佔的寬度還在**——grid-template-columns 仍定義 300px 給右欄，主文
  // 被擠成窄欄。Engadget 實測：article 內 grid-template-columns = `[main-
  // start] 196px [main-end right-start] 300px [right-end]`，右欄 ad 被擋、
  // 但 300px 硬性保留，主文只剩 196px。
  //
  // 通則：若 display: grid / flex 的 container 有「某個 direct child 被隱藏
  // （data-jread-hidden="1" 或 rect 0×0）」，代表原設計中的某一欄空了——
  // 把 container 退化成 block + 清 grid-template-columns，讓主文回到自然
  // block 寬度。
  //
  // 為何必須走 JS 而非 CSS：
  // - CSS selector 無法條件性判斷 computed display:grid（沒有 pseudo-class
  //   on computed style）
  // - `*:has(> [data-jread-hidden="1"])` 太廣（所有 container 都中），且 CSS
  //   無法分辨那是「側欄被清」還是「有意 hide 的 inline decoration」
  //
  // 邊界保護（避免誤殺 intentional 多欄）：
  // - 只處理 grid 或 flex-row container（flex-column / inline 不動）
  // - 要求 hidden child 的 rect.width / rect.height 反映它「曾佔 layout 空間」
  //   （rect.width > 0 或者 dataset.jreadHidden="1"）
  // - 保留 container 原 inline display / grid-template 讓 restore 還原
  // （collapse 標記實際走 dataset.jreadCollapsed camelCase 慣用法，見 hide() 與 collapse 系列函式；
  //  v1.7.43 移除從未使用的 COLLAPSE_ATTR dead const）
  // v2.5.24：分欄容器塌成單欄時，直接子層的左右 margin 一律歸 0（v0.7.110，對象是
  // 「margin-left: 25%」這類分欄位移）。但清單的圓點 / 編號畫在 li 的外側，位置是清單
  // 自己的縮排留出來的；站方用 margin 留（維基：ul { margin: 0.3em 0 0 1.6em;
  // padding: 0 }）時，歸 0 之後圓點就凸到內文左緣外面（ko / th / el / he 維基 1280 寬，
  // 語料庫量到圓點所在的 li 左緣＝內文左緣）。
  // 判定（只看結構與算出值）：ul / ol；有 li 是 list-item、圓點在外側且不是 none；
  // 左右 margin 都不超過 LIST_INDENT_MAX_EM 個字（縮排的量級；分欄位移是容器寬的
  // 幾成，遠大於此）且起始側 > 0；起始側 padding 不到 1 個字（padding 夠放圓點的
  // 清單歸 0 也不會凸出去，照舊）。符合時兩側 margin 都不寫：站方用邏輯屬性
  //（margin-inline-start）留縮排時，右到左頁面譯成中文後版面改回左到右（v2.5.21），
  // 縮排會跟著換邊——只留當下的起始側，換邊後另一側已被寫成 0（he 維基翻譯後實測）。
  // v2.5.24：塌欄時不歸零左右 margin 的元素（理由見 collapse 的 child 迴圈）。
  // 取 styler 置中規則（img / picture / video / figure / iframe / table / blockquote / pre）
  // 裡的 figure 與 table：img / picture / video / iframe 是 replaced element，
  // COLLAPSE_REPLACED_TAG_RE 本來就整個跳過、不會被寫；blockquote / pre 沒有回報
  // 案例，先不動
  const COLLAPSE_KEEP_MARGIN_RE = /^(?:FIGURE|TABLE)$/i;
  const LIST_INDENT_MAX_EM = 3;
  function isMarginIndentedMarkerList(el) {
    if (!el || !/^(?:UL|OL)$/i.test(el.tagName)) return false;
    const cs = window.getComputedStyle(el);
    const fs = parseFloat(cs.fontSize) || 16;
    const rtl = cs.direction === 'rtl';
    const ml = parseFloat(cs.marginLeft) || 0;
    const mr = parseFloat(cs.marginRight) || 0;
    const start = rtl ? mr : ml;
    const pad = parseFloat(rtl ? cs.paddingRight : cs.paddingLeft) || 0;
    if (!(start > 0) || Math.max(ml, mr) > fs * LIST_INDENT_MAX_EM || ml < 0 || mr < 0 || pad >= fs) return false;
    for (const li of el.children) {
      if (!/^LI$/i.test(li.tagName)) continue;
      const lcs = window.getComputedStyle(li);
      if (lcs.display !== 'list-item') continue;
      if (lcs.listStyleType === 'none' && (!lcs.listStyleImage || lcs.listStyleImage === 'none')) continue;
      if (lcs.listStylePosition === 'inside') continue;
      return true;
    }
    return false;
  }

  // collapse child reset 跳過的 replaced element（/i：SVG tagName 保留原小寫 case）
  const COLLAPSE_REPLACED_TAG_RE = /^(?:IMG|SVG|VIDEO|AUDIO|PICTURE|CANVAS|IFRAME|EMBED|OBJECT)$/i;
  // v1.7.30 today.line.me 實測：byline 列 grid（發布者 icon 連結 42px 定寬 +
  // 名稱 + subscribe 按鈕）因 subscribe 按鈕被 hide 觸發 collapse，icon 連結
  // 的 42px stylesheet 寬被 CHILD_DECLS 的 `width:auto !important` 打掉 →
  // 內部 FIGURE（site CSS width:100% + border-radius:50%）撐滿 608px，變成
  // 蓋住 byline 與 hero 的巨大灰圓。replaced-tag 豁免（上一條）只保護 img/svg
  // 自身、保護不到「包 icon 的連結 / figure wrapper」。
  // 通則：collapse 前量測寬度 <= ICON_CELL_MAX_W 且無可見文字的 cell 是
  // icon / avatar 級裝飾，不可能是「被欄位定義壓窄、需要撐滿」的主內容欄。
  // 對它不套 CHILD_DECLS，改「釘住塌欄前量到的寬度」——只跳過不夠：grid /
  // flex container 塌成 block 後，display:inline 的 cell（LINE Today 的
  // `<a>` icon 連結實測）失去 grid-item blockify、stylesheet 定寬不再生效，
  // 內部相對寬度元素照樣撐滿。釘住 = display:inline-block + width/max-width
  // 鎖量測值（inline style !important，restore 走同一 snapshot 機制還原）。
  // 門檻 120px：icon / avatar 常見 24-96px；真雙欄 layout 的媒體欄 / 文字欄
  // 皆遠大於此（twoColLede 條件要求 >= 30% 容器寬），不受影響。
  const ICON_CELL_MAX_W = 120;
  const ICON_CELL_PIN_PROPS = ['display', 'width', 'max-width'];
  const INLINE_CELL_PROPS = ['display'];
  const INLINE_CELL_DECLS = { display: 'inline-block' };
  // 窄 cell 分級（collapse 塌欄前量測，v1.7.34 由 iconCellPinWidth 擴充）：
  //   { kind: 'icon', w } — **零文字** + 寬 <= 120px：icon / avatar 級裝飾，
  //     釘住塌欄前量到的寬（原 v1.7.30 行為）
  //   { kind: 'inline' }  — **有文字** + 寬 <= 120px：byline 碎片級 inline 內容
  //     （「文」「編輯」前綴、CJK 作者名），只轉 display:inline-block 恢復
  //     水平排列、**不鎖寬**——reader 字級改變後寬度必須自然重排
  //   null                — 一般 cell，照套 CHILD_DECLS
  // v1.7.34 教訓（latepost.com byline）：原「文字 < 4 字才算 icon」是拉丁校準
  // 門檻——3 字中文作者名（沈方伟）被當 icon 釘死 37px（塌欄前量測值），
  // reader 17px 字級下 3 字需 ~51px → 折行成直向碎片。icon 的結構特徵是
  // 「沒有文字」，不是「文字很短」；有任何可見文字的窄 cell 一律歸 inline 級。
  function narrowCellClass(c) {
    let rect;
    try { rect = c.getBoundingClientRect(); } catch (_) { return null; }
    if (!rect || rect.width <= 0 || rect.width > ICON_CELL_MAX_W) return null;
    // v2.5.54：有字、又裝著圖片 / 標題 / 段落 / 清單的格子是卡片或內容區塊，不是作者列
    // 碎片——轉 inline-block 會讓它縮成內容寬，裡面百分比寬的圖跟著縮到 2px（gitbook 文末
    // 「Next steps」卡片：疊層 grid 的卡片本體塌欄前量到 ≤ 120px）。照一般 cell 處理；
    // 沒字的圖示格（icon 釘寬）不受影響
    // v3.7.11：只算畫得出來的區塊——plos 作者清單每個 li 裡都有一份藏起來的單位說明
    //（`div.author-info > p`，滑鼠移上去才顯示的浮動框，已被清除規則藏掉），原本一律被
    // 這條擋成一般格子、塌欄後一人一行（Jimmy 2026-11-27 裁定恢復橫排）
    if (norm(c.textContent).length > 0) {
      if (c.querySelectorAll) {
        const shownIn = (b) => isRenderedInChain(b, NS.SITE_HIDDEN_SIGNALS.DISPLAY, c, false);
        for (const b of c.querySelectorAll('img, picture, video, h1, h2, h3, h4, h5, h6, p, ul, ol')) {
          if (shownIn(b)) return null;
        }
      }
      return { kind: 'inline' };
    }
    return { kind: 'icon', w: Math.round(rect.width) };
  }
  function iconCellPinDecls(w) {
    return { display: 'inline-block', width: w + 'px', 'max-width': w + 'px' };
  }
  // v1.7.34：collapse 容器的「媒體成長裁切」預測（latepost.com abstract 縮圖盒
  // 實案，collapseGridWithHiddenCell 與 collapseInnerFlexWrap 兩條 path 共用）。
  // 場景：容器 stylesheet 固定高度（.abstract-pic height:2.8rem=249px）為舊多欄
  // 設計校準（右欄縮圖 267×249）；collapse 塌成 block 後 child 寬度撐滿容器、
  // 內部內容圖被 styler upscale 到全寬（608×486），固定高度沒清 → 圖溢出盒外
  // （overflow visible）疊壓後續段落（Jimmy 截圖「文字蓋在圖上」）。
  // 結構特徵（不綁站點）：visible child 子樹內有內容級圖（natural >= 200px、
  // rect 可見），其 natural 比例投影到容器全寬後的高度明顯超過容器目前高度
  // （> 高度 + 40px）→ 塌欄後固定高度必然裁切 → 呼叫端連 height / min-height
  // 一起 reset。誤命中 auto 高度容器是 no-op（computed auto 本來就是內容高）。
  // jsdom rect / naturalWidth 全 0 → 自動不命中（spec 需 stub 才驗得到）。
  function containerMediaGrowthClips(el, visibleChildren) {
    let cr;
    try { cr = el.getBoundingClientRect(); } catch (_) { return false; }
    if (!cr || cr.width <= 0 || cr.height <= 0) return false;
    for (const c of visibleChildren) {
      const medias = (c.matches && c.matches('img, video')) ? [c] : [];
      if (c.querySelectorAll) medias.push(...c.querySelectorAll('img, video'));
      for (const m of medias) {
        const nw = m.naturalWidth || m.videoWidth || 0;
        const nh = m.naturalHeight || m.videoHeight || 0;
        if (nw < 200 || nh <= 0) continue;
        const mr = m.getBoundingClientRect();
        if (mr.width <= 0 || mr.height <= 0) continue;
        if (cr.width * (nh / nw) > cr.height + 40) return true;
      }
    }
    return false;
  }

  // ---- flex-row 殘殼欄（v0.8.45 theverge）---------------------------------
  // 場景：flex 兩欄 layout 的推薦 / 廣告 rail，clean 當下有完整內容（theverge
  // duet--layout--rail instrument 實測 2123 chars），各 sidebar 條件的文字量
  // / link density 門檻都不命中；之後 rail **內部**被其他 rule 逐個清空，
  // 只剩 54 chars 殘殼——wrapper 本身仍 visible、flexGrow:1 照樣占走 50%
  // 寬，主文被壓到卡片 42%（body-width-narrow 21/21 段實測）。
  // 結構特徵（不綁 class）：flex-row container 內、非主欄、**可見**文字
  // < 100 chars、含 >= 1 個被 jread hide 的後代（證明是「被清空」而非原本
  // 就空的 spacer）、無 visible 大媒體。命中即 hide 殘殼欄，緊接著的
  // collapseGridWithHiddenCell 看到 hidden child 自然觸發條件 A collapse、
  // 主欄回滿寬。
  // 必須跑在所有 hide 類規則之後、collapse 之前（依賴「內部已被清空」的
  // 最終狀態）。
  const EMPTIED_COLUMN_MAX_VISIBLE_TEXT = 100;
  const EMPTIED_COLUMN_WALK_CAP = 2000; // subtree 走訪上限（防巨欄白吃效能）

  // v3.28.7（review 2026-12-26 R2-07）：走訪本體改用 NS.visibleText（原本是手寫的第二份，
  // NS.visibleText 的隱藏訊號之後調整時這條不會跟）。訊號組合同 visibleRenderedText
  //（跳過 jreadHidden、computed display:none／visibility:hidden）；超過走訪上限的大欄
  // 照舊直接視為非殘殼
  function visibleTextLenOf(root) {
    const opts = { includeSelf: true, skipJreadHidden: true, maxElements: EMPTIED_COLUMN_WALK_CAP };
    const t = NS.visibleText(root, opts);
    if (opts.capped) return 100000;
    return norm(t).length;
  }

  function hideEmptiedFlexColumns(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    // 2026-10-07 review A-05：canonical 標題只推導一次（guard 對每個候選欄比對）
    let _canonical = null;
    const canonicalTitle = () => {
      if (_canonical === null) _canonical = getCanonicalTitleText() || '';
      return _canonical;
    };
    for (const el of NS.selfAndDescendants(articleEl, 'div, section')) { // 2026-10-07 review C-10：不 spread
      if (el !== articleEl) {
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        if (isInPreserved(el)) continue;
      }
      const cs = window.getComputedStyle(el);
      if (!((cs.display === 'flex' || cs.display === 'inline-flex') &&
            (cs.flexDirection === 'row' || cs.flexDirection === 'row-reverse'))) continue;
      const children = Array.from(el.children)
        .filter(c => !(c.dataset && c.dataset.jreadHidden === '1'));
      if (children.length < 2 || children.length > 4) continue;
      // 主欄判定用粗 textLen（textContent 含 hidden 文字，便宜）——主欄不會
      // 是殘殼，粗值夠用
      const stats = children.map(c => ({ el: c, rough: norm(c.textContent).length }));
      let main = stats[0];
      for (const s of stats) if (s.rough > main.rough) main = s;
      if (main.rough < 500) continue;
      for (const s of stats) {
        if (s === main) continue;
        if (isInPreserved(s.el)) continue;
        // 「被清空」證據：含 jread hide 的後代
        if (!s.el.querySelector || !s.el.querySelector('[data-jread-hidden="1"]')) continue;
        // visible 大媒體 guard（媒體欄不是殘殼）
        if (railContainsRealImage(s.el)) continue;
        let hasVisibleEmbed = false;
        for (const m of s.el.querySelectorAll('video, iframe')) {
          if (!m.closest('[data-jread-hidden="1"]')) { hasVisibleEmbed = true; break; }
        }
        if (hasVisibleEmbed) continue;
        if (visibleTextLenOf(s.el) >= EMPTIED_COLUMN_MAX_VISIBLE_TEXT) continue;
        // 2026-10-07 review A-05：byline / 標題 rail 不是殘殼——「作者 + 日期 + 已被
        // 清掉的分享鈕 / popover」左欄剛好滿足「含 jreadHidden 後代 + 可見文字 < 100」
        // （theverge 文首 rail probe 實證：by 作者 + <time> + 留言數，19 個後代被清、
        // 整欄連作者日期一起砍）。guard 與同檔其他 sibling 規則同源，見
        // blockIsBylineOrTitleMeta。
        if (blockIsBylineOrTitleMeta(s.el, canonicalTitle())) continue;
        hide(s.el, hidden);
      }
    }
  }

  function collapseGridWithHiddenCell(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const collapsed = [];
    // v0.8.20 C9：讀寫分離。原本迴圈內對每個 candidate「讀 computed + rect → 立刻
    // applyImportant 寫 style」交錯——後續 candidate 的 getBoundingClientRect 讀到
    // 被前一個 candidate 寫入 mutate 過的 layout（每次讀都 forced synchronous
    // reflow，且 rect 量測被污染：巢狀 grid 外層 collapse 成 block 後，內層的
    // 寬度量測已非原始值，underfill / D2 觸發判定會誤判）。phase1 純讀（含 rect /
    // snapshot / 觸發決策，全部量測在未被 mutate 的原始 layout 上），把要寫的
    // 動作收進 writes worklist；phase2 純寫（一次套用，不再回頭讀 layout）。
    const writes = [];
    // 掃 article 內所有可能的 grid / flex-row container，**含 articleEl 自己**
    // （v0.7.24 ttv.com.tw 修法）：ttv 的 `DIV.news-article.fitVids` 本身是
    // `display: flex`（左主文 + 右 sidebar 兩欄 layout），sidebar 被 narrow
    // hide 後 article-body 是唯一 flex child、沒 `flex: 1` → 維持 shrink-to-
    // fit 被壓到 288px、figure 塌到 0×0 → 主圖消失。舊版 for-loop 只掃
    // `articleEl.querySelectorAll('*')` 天生不含 articleEl 自己、漏處理。
    // 通則：articleEl 若是 flex-row/grid + 有 hidden child、直接 children 間
    // 失衡 → 退化。
    const candidates = [articleEl, ..._getArticleAllElements(articleEl)];
    for (const el of candidates) {
      if (el !== articleEl) {
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        if (isInPreserved(el)) continue;
      }
      // v0.8.38（perf）：children 檢查移到 getComputedStyle 之前——後者觸發
      // style/layout resolve，巨頁（Wikipedia 級 4 萬+ 節點）多數元素是 leaf，
      // 先用免費的 children.length 篩掉可省掉超過一半的 computed 讀取
      // （本 rule 是 clean() 最重單一 rule，實測 116ms → 重排後見 CHANGELOG）。
      // 語意完全等價：無 children 的元素在舊版也是 continue。
      const children = Array.from(el.children);
      if (children.length < 1) continue;
      const cs = window.getComputedStyle(el);
      const isGrid = cs.display === 'grid' || cs.display === 'inline-grid';
      const isFlexRow = (cs.display === 'flex' || cs.display === 'inline-flex') &&
        (cs.flexDirection === 'row' || cs.flexDirection === 'row-reverse');
      // 分類 children：hidden vs visible；同時記下是否有 visible float child
      // （判斷是否為傳統 float 多欄 layout）
      let hasHiddenChild = false;
      let hasVisibleFloatChild = false;
      const visibleChildren = [];
      for (const c of children) {
        const ccs = window.getComputedStyle(c);
        const isHidden = (c.dataset && c.dataset.jreadHidden === '1') ||
          ccs.display === 'none' || ccs.visibility === 'hidden';
        if (isHidden) { hasHiddenChild = true; continue; }
        visibleChildren.push(c);
        if (ccs.float && ccs.float !== 'none') hasVisibleFloatChild = true;
      }
      // 條件 C（新，傳統 float layout + hidden sibling）：container 不是
      // grid / flex-row 但 direct children 用 `float: left/right` + 固定
      // width 做多欄 layout（chinatimes `.column-wrapper.clear-fix` 實測：
      // column-left float:left width:308px + aside.column-right float:right
      // width:300px）。aside 被 cleaner hide 後 column-left 仍鎖寬、右側
      // 空白殘留。通則：float + hidden sibling 代表原設計某欄已空、剩下
      // visible float child 該撐滿 container——清 float + width 讓它回到
      // 自然 block 流。
      const isFloatLayout = !isGrid && !isFlexRow && hasVisibleFloatChild;
      if (!isGrid && !isFlexRow && !isFloatLayout) continue;
      // 條件 A（既有 v0.6.12）：有 hidden sibling → 退化
      //   要求 children.length >= 2，避免「單 child 的 container 正好 display:none」
      //   這種無意義情境誤動
      //   條件 C 的 float 場景也走這條：hidden sibling + visible child 就退化
      const triggerHiddenSibling = hasHiddenChild && children.length >= 2 &&
        visibleChildren.length >= 1;
      // 條件 B（新）：grid underfill——visible children 全在同一 row 但寬度
      // 總和 < container 70%，代表 grid 保留大片空白欄位壓擠主文
      // （BBC 24-col design system 場景：container 用 repeat(24, ...) grid，
      //  child 明確 `grid-column: 6 / span 12` 只佔中間 12 欄，沒 sibling
      //  佔剩餘 12 欄——原站設計預期右側放東西但這篇沒放，導致主文被壓窄）
      //
      // 僅對 grid 做、不對 flex-row 做：flex-row child 寬度未撐滿 container
      // 通常是 `justify-content: center/flex-start` 的自然寬度流，不是被
      // layout 鎖死；grid 則是被 grid-template-columns 明確分配 track。
      //
      // 額外保護：
      // - 只處理單 row grid（visible children top 都相同）——2D grid（gallery
      //   等）child 跨多 row 時 sum < container 是正常的，不該 collapse
      // - container 寬度 >= 100 才處理——jsdom 等無 layout engine 環境 rect 全 0
      //   會自動 skip；極窄 container 也避免雜訊
      let triggerGridUnderfill = false;
      if (!triggerHiddenSibling && isGrid && visibleChildren.length >= 1) {
        const containerRect = el.getBoundingClientRect();
        if (containerRect.width >= 100) {
          const firstTop = visibleChildren[0].getBoundingClientRect().top;
          const allSameRow = visibleChildren.every(c =>
            Math.abs(c.getBoundingClientRect().top - firstTop) < 5);
          if (allSameRow) {
            let sumWidth = 0;
            for (const c of visibleChildren) sumWidth += c.getBoundingClientRect().width;
            if (sumWidth < containerRect.width * 0.7) triggerGridUnderfill = true;
          }
        }
      }
      // 條件 D（v0.7.110）：傳統 float layout——visible children 全部 float
      // → 視為 multi-col 設計，reader card 縮窄下 children 寬度 + margin
      // 已偏離設計，collapse 為 block flow。不需 hidden sibling。
      //
      // 兩條子路徑：
      //   D1（多 child）：visibleChildren.length >= 2 + 全 floated。TBIJ
      //   第一個 tb-o-story-section（sidebar + body）命中。
      //   D2（單 child，v0.7.110 後續修正）：visibleChildren.length === 1
      //   + 該 child floated + 該 child 寬度 < 父寬 × 70%。TBIJ 其餘 N 個
      //   tb-o-story-section 每個只有 body（無 sidebar）但 stylesheet 給
      //   `width: 50%; margin-left: 25%`，rect 寬 274 (~ 50%) < 547 × 70%，
      //   命中。
      //
      // 邊界保護：
      // - 單 child 必須 < 70% 父寬：避免誤殺「單個 full-width floated 容器」
      //   類合理設計（floated child 寬度 ≈ 父寬時 float 對視覺無影響、
      //   保留不動）
      // - **所有** visible child 都 floated（混合 floated + 非 floated 通常
      //   是內文 + pull-quote 結構，保留 pull-quote 不動）
      // - PRESERVE_SEL 內 skip（既有 isInPreserved 已處理）
      // - container rect width >= 100（jsdom 無 layout engine 環境 rect 全 0
      //   會自動 skip；極窄 container 也避免雜訊）
      // 不對 grid / flex-row 容器做（既有條件 A/B 處理）；專門針對傳統
      // float-based multi-column / centered-narrow-body layouts。
      let triggerFloatLayoutAllChildren = false;
      if (!triggerHiddenSibling && !triggerGridUnderfill && isFloatLayout &&
          visibleChildren.length >= 1) {
        const allFloated = visibleChildren.every(c => {
          const ccs = window.getComputedStyle(c);
          return ccs.float && ccs.float !== 'none';
        });
        if (allFloated) {
          if (visibleChildren.length >= 2) {
            triggerFloatLayoutAllChildren = true; // D1
          } else {
            // D2：單 floated child + rect 寬度 < 父寬 70% → centered-narrow
            // 設計，collapse 撐滿
            const containerRect = el.getBoundingClientRect();
            const childRect = visibleChildren[0].getBoundingClientRect();
            if (containerRect.width >= 100 &&
                childRect.width < containerRect.width * 0.7) {
              triggerFloatLayoutAllChildren = true; // D2
            }
          }
        }
      }
      if (!triggerHiddenSibling && !triggerGridUnderfill && !triggerFloatLayoutAllChildren) continue;
      // 記下 container 的原 inline style 以便 restore
      // v0.7.104：擴增 width/max-width/margin-left/margin-right reset 軌道——
      // BBC byline `.dWzpHk` stylesheet rule 給 `width:458px` + `margin:0 auto`
      // 配合 grid 第二欄寬，collapse 後若不清 container 自身 width/margin，
      // 458px + auto-center 殘留會把 byline 推到 reader card 中央偏右（margin
      // 自動分 75px each side）。同樣的修法也覆蓋其他「stylesheet 給 grid
      // 容器固定寬度」case。
      // v0.7.113：articleEl 自身不套 width/max-width/margin reset——
      // styler 透過 `[data-jread-active] { max-width: 720px; margin: 0 auto }`
      // 將 articleEl 居中縮成 reader card。若我們對 articleEl 強寫
      // `width: 100% + max-width: none + margin-left/right: 0 !important`
      // 會 override styler 的 max-width: 720px → article 撐滿 viewport 不再
      // 居中。esmchina /news/14165.html 實測：articleEl 是
      // `<div class="container">` 本身是 Bootstrap 主+sidebar layout 命中
      // 條件 C（sidebar hidden），我們對 articleEl 套了 width/max-width/
      // margin reset → reader card 變全寬。
      // 修法：el === articleEl 時改用較小的 decls 集合（不含 width/max-width/
      // margin-left/right），純粹清 display + grid-template；styler 的 max-width
      // 仍生效、reader card 保留居中。BBC byline 等 inner container case 仍
      // 走完整 reset（el !== articleEl）。
      const isArticleSelf = (el === articleEl);
      // v1.0.4：full-bleed hero header 殘留 viewport 高度空白偵測。
      // 場景：NYT full-bleed hero `<header>` stylesheet 給 `height: 100vh`
      // 讓 cinemagraph 影片填滿整個螢幕；影片被 v1.0.3 decorative-hero rule
      // hide 後，header（flex-row + hidden 影片 child → 命中本 collapse
      // 條件 A）仍維持 `height: 100vh`、內容（標題＋摘要）只占約 180px →
      // 標題下方留一整頁（100vh）純空白（China-robots 實測 1167px header
      // 內容僅 179px、988px blank；只在桌面寬度命中＝full-bleed 設計）。
      // collapse 既有 decls 只清 display/grid/width/margin/padding，不含
      // height → 空白殘留。
      // 結構特徵（不綁站點 / class）：collapse 容器自身 rect 高度 >= 80%
      // viewport，且最後一個 visible child 的 rect 底距容器底 > 30% viewport
      //（= 容器 height 在 reserve 一大片空白、非內容撐出）→ 連 height /
      // min-height 一起 reset 為 auto，讓 linearize 後高度由內容決定。
      // 只對 non-articleSelf 做：articleEl 高度由 styler 控制、且本來就是
      // 內容撐出的長頁，不會誤判。jsdom 環境 rect 全 0 → 自動不命中（需
      // stubRect 才驗得到，見 nyt-cinemagraph-hero-video.spec.js）。
      let hasViewportBlankReserve = false;
      if (!isArticleSelf) {
        const vh = window.innerHeight || 0;
        if (vh > 0) {
          const r = el.getBoundingClientRect();
          if (r.height >= vh * 0.8) {
            let maxChildBottom = r.top;
            for (const c of visibleChildren) {
              const cb = c.getBoundingClientRect().bottom;
              if (cb > maxChildBottom) maxChildBottom = cb;
            }
            if (r.bottom - maxChildBottom > vh * 0.3) hasViewportBlankReserve = true;
          }
        }
      }
      // v1.7.34：height reset 第二閘門——「媒體成長裁切」預測（詳見
      // containerMediaGrowthClips 定義處註解）。上一條 viewport-blank 閘門在
      // phase1 量不到 latepost 這型（塌欄前容器被內容填滿、無空白）。
      const resetContainerHeight = hasViewportBlankReserve ||
        (!isArticleSelf && containerMediaGrowthClips(el, visibleChildren));
      // v0.7.118：non-articleSelf case 加 padding-left/right reset——
      // 我們把 grid/flex/float container 強制 `display: block + width: 100%`
      // 後，content-box 預設下 `width: 100%` = 父 content area。container
      // 若原本有 `padding-left/right > 0`，總寬度 = content + padding > 父
      // content area，內部 children 全體右溢出 reader card。
      // 實測 cna.com.tw `.inner-padding`：display: flex（內含 hidden cell
      // 觸發 condition B）+ padding-left/right: 65px。collapse 後 width:100%
      // (= 608) + padding 130 → outer 738、超出 card content 65px。
      // 子元素（h1、figure、p）全偏右 65px 溢出 card 右邊緣。
      // 通則：grid/flex/float container 被強制 block 後，原 layout 已失效、
      // 容器自己的 horizontal padding 失去意義（reader card 的視覺留白由
      // articleEl 自身 padding 提供），清掉 padding-left/right 避免內容溢出。
      // 不清 padding-top/bottom：vertical padding 是視覺段間距，跟橫向溢出
      // 無關。articleEl 自身不動 padding（一致性：v0.7.113 不動
      // width/max-width/margin 同一邏輯，padding 由 styler 控制）。
      const CONTAINER_PROPS = isArticleSelf ? [
        'display', 'grid-template-columns', 'grid-template-rows',
        'grid-template-areas', 'flex-direction'
      ] : [
        'display', 'grid-template-columns', 'grid-template-rows',
        'grid-template-areas', 'flex-direction',
        'width', 'max-width', 'margin-left', 'margin-right',
        'padding-left', 'padding-right',
        ...(resetContainerHeight ? ['height', 'min-height'] : [])
      ];
      collapsed.push({ el, kind: 'container', prev: snapshotStyles(el, CONTAINER_PROPS) });
      // 用 !important 確保贏過原站的 grid rule（Tailwind 的 `md:grid-cols-*`
      // 等 class 本身 specificity 不是 !important，但多欄定義 rule 可能
      // 有 utility 特殊 priority；保險起見用 important）
      // v1.7.67：**inline 層級的容器 collapse 成 `inline`、不是 block**。
      // `inline-grid` / `inline-flex` 的容器本來就活在一行文字裡（meta 列的
      // 時間 chip、標籤 chip 這類 shrink-to-fit 小盒），把它改成 block +
      // width:100% 等於在句子中間插一個整寬區塊——它自己佔一行、後面的
      // 同列內容再被擠到下一行。cage 實測 X 貼文文末 meta 列：`<a>` 原為
      // inline-flex（內含被清掉的「開啟編輯記錄」cell → 命中 collapse），
      // collapse 成 block 後整列 51px 兩行；改成 inline 後三個子元素回到
      // 同一行（y 全等、列高 26px）。
      // 上面那串 width / max-width / margin / padding reset 的理由都是
      // 「被強制 block 的分欄容器要撐滿父寬且不溢出」（Bootstrap col-*、
      // cna inner-padding 65px 等），對 shrink-to-fit 的 inline 盒不成立，
      // 一併不寫。grid-template reset 照舊（清掉失效的欄定義無副作用）。
      const isInlineLevel = cs.display === 'inline-grid' || cs.display === 'inline-flex';
      const containerDecls = isArticleSelf ? {
        'display': 'block',
        'grid-template-columns': 'none',
        'grid-template-rows': 'none',
        'grid-template-areas': 'none'
      } : isInlineLevel ? {
        'display': 'inline',
        'grid-template-columns': 'none',
        'grid-template-rows': 'none',
        'grid-template-areas': 'none'
      } : {
        'display': 'block',
        'grid-template-columns': 'none',
        'grid-template-rows': 'none',
        'grid-template-areas': 'none',
        'width': '100%',
        'max-width': 'none',
        'margin-left': '0',
        'margin-right': '0',
        'padding-left': '0',
        'padding-right': '0'
      };
      if (resetContainerHeight) {
        containerDecls['height'] = 'auto';
        containerDecls['min-height'] = '0';
      }
      if (isFlexRow) containerDecls['flex-direction'] = 'column';
      // phase2 寫：container decls + jreadCollapsed 標記
      writes.push({ el, decls: containerDecls, markCollapsed: true });

      // 關鍵：collapse container 只改了父的 display，但 children 身上的
      // Bootstrap `col-md-8` 類 class（`flex: 0 0 66.67%; max-width: 66.67%`）
      // 或 Tailwind `col-span-*` 等 utility 寬度定義**仍會生效**——child 會
      // 維持原來的 N/12 欄寬度，collapse 等於沒做。Lawfaremedia 實測：
      // `.row` 被 collapse 後 `.col-md-8` 仍 405px wide（608 × 66.67%），
      // 主文被擠在左 2/3、右邊 200px 空白。
      // 修法：對 visible 的 direct children 強制 `flex: initial` + `max-width:
      // none` + `width: auto`，讓 children 恢復 block 預設「撐滿父寬度」。
      // 只用 longhand，避免 shorthand serialization 在不同瀏覽器 / jsdom
      // 不一致。longhand !important inline 能贏過 Bootstrap 的
      // `flex: 0 0 66.67%` shorthand stylesheet rule。float 清零：chinatimes
      // 類傳統多欄 float layout，aside 被 hide 後剩下 float: left 的
      // column-left 仍會維持 308px 固定寬、不撐滿 container。
      // v0.7.110：加 margin-left/right reset——TBIJ tb-o-story-section__body
      // stylesheet `margin-left: 25%` 在原 1152 寬下偏移 288，reader card
      // 547 寬下仍 25% = 137px，body 維持左偏狀態。clear float 不夠、
      // 還要清 margin 才能讓 body 撐滿父寬。
      const CHILD_PROPS = [
        'flex-grow', 'flex-shrink', 'flex-basis',
        'width', 'max-width', 'grid-column', 'float',
        'margin-left', 'margin-right'
      ];
      const CHILD_DECLS = {
        'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto',
        'width': 'auto', 'max-width': '100%', 'grid-column': 'auto', 'float': 'none',
        'margin-left': '0', 'margin-right': '0'
      };
      // v2.5.22：同一列的文字碎片一致處理。窄 cell 分級用 120px 一刀切，一列「短文字
      // 碎片」裡字比較多的那幾個會落到一般 cell、被撐成整行（plos 作者清單：float 的
      // li，名字 <= 120px 的橫排、「Rosemary R. Jeffery,」172px 的各佔一行）。過半數
      // cell 是 inline 級時，其餘「與它們同高（單行）、寬不到容器一半、有文字」的 cell
      // 是同一列的碎片，一起歸 inline 級。
      const peerInline = new Set();
      {
        const narrow = visibleChildren.filter((c) => { const k = narrowCellClass(c); return k && k.kind === 'inline'; });
        if (narrow.length >= 3 && narrow.length * 2 >= visibleChildren.length && narrow.length < visibleChildren.length) {
          let lineH = 0;
          for (const c of narrow) lineH = Math.max(lineH, c.getBoundingClientRect().height);
          const cw = el.getBoundingClientRect().width;
          for (const c of visibleChildren) {
            if (narrow.includes(c) || COLLAPSE_REPLACED_TAG_RE.test(c.tagName)) continue;
            const r = c.getBoundingClientRect();
            if (r.width > 0 && r.width < cw / 2 && r.height > 0 && r.height <= lineH * 1.2 &&
                norm(c.textContent).length > 0) peerInline.add(c);
          }
        }
      }
      for (const c of visibleChildren) {
        if (!c.style) continue;
        // replaced element（img / svg / video…）跳過 child reset——這組 reset
        // 的對象是 Bootstrap col-* 類「layout 欄位」children，replaced element
        // 不可能是欄位；而且 `width: auto !important` 會清掉原站給 icon 圖的
        // stylesheet 寬度，viewBox-only SVG 的 `<img>`（無內在尺寸）依 CSS
        // spec 退回撐滿 containing block（eettaiwan content-footer 的
        // tags.svg 18px → 603px 巨型 icon 實測）。
        if (COLLAPSE_REPLACED_TAG_RE.test(c.tagName)) continue;
        // 窄 cell（icon 釘寬 / byline 碎片 inline）：不套 CHILD_DECLS（v1.7.30
        // + v1.7.34，見 narrowCellClass 定義處註解；此處在 phase1、container
        // 尚未塌，量測值是原始 layout）
        const cellClass = peerInline.has(c) ? { kind: 'inline' } : narrowCellClass(c);
        if (cellClass) {
          if (cellClass.kind === 'icon') {
            collapsed.push({ el: c, kind: 'child', prev: snapshotStyles(c, ICON_CELL_PIN_PROPS) });
            writes.push({ el: c, decls: iconCellPinDecls(cellClass.w) });
          } else {
            collapsed.push({ el: c, kind: 'child', prev: snapshotStyles(c, INLINE_CELL_PROPS) });
            writes.push({ el: c, decls: INLINE_CELL_DECLS });
          }
          continue;
        }
        collapsed.push({ el: c, kind: 'child', prev: snapshotStyles(c, CHILD_PROPS) });
        // v2.5.24：清單靠 margin 留圓點位置時，左右 margin 不歸 0（見
        // isMarginIndentedMarkerList 的註解）
        // v2.5.24：figure 與 table 同理不寫——styler 對 figure / table（與其他媒體）有
        // margin-left / right: auto !important 的置中規則，這裡的 inline 0 !important
        // 會蓋掉它：維基的縮圖 figure（display: table、寬度＝圖寬）凡是落在被塌欄的
        // 容器正下方的都貼左，同一頁其他縮圖卻置中（Jimmy 2026-11-19 回報；en 維基
        // 8 張裡 3 張、zh 維基 4 張全部）。站方自己的位移 margin 不用靠這裡清——
        // styler 那條 !important 本來就會蓋掉
        if (isMarginIndentedMarkerList(c) || COLLAPSE_KEEP_MARGIN_RE.test(c.tagName)) {
          const decls = Object.assign({}, CHILD_DECLS);
          delete decls['margin-left'];
          delete decls['margin-right'];
          writes.push({ el: c, decls });
        } else {
          writes.push({ el: c, decls: CHILD_DECLS });
        }
      }
    }
    // ---- phase2：純寫（所有量測已在 phase1 完成於原始 layout）----
    for (const w of writes) {
      applyImportant(w.el, w.decls);
      if (w.markCollapsed && w.el.dataset) w.el.dataset.jreadCollapsed = '1';
    }
    // v0.8.18 C3：collapsed 紀錄（{el, kind, prev}）收進統一 hidden.__styleResets，
    // restoreAllStyleResets 一個 loop 還原 inline style + 對 kind='container' 刪
    // jreadCollapsed 標記。
    addStyleResets(hidden, collapsed);
  }

  // ---- articleEl 內部 grid/flex container 強制 block ---------------------
  //
  // 場景：BBC /news/articles/clyepyy82kxo 實測——即便廣告 wrapper 已 hide、
  // 主文 `<p>` 仍被鎖在 386px 欄位（grid-template-columns: 386px 的單欄
  // 固定寬 grid container）。祖先鏈 reset（`data-jread-ancestor`）只處理
  // articleEl **外部**祖先、沒管內部；`collapseGridWithHiddenCell` 只在
  // grid/flex container 有 hidden child 時 collapse。兩者都漏掉「內部
  // 沒 hidden sibling 但 grid-template 固定鎖寬」的 container。
  //
  // 通則：reader mode 精神是「內文撐滿 card」，articleEl 內的任何 grid/
  // flex layout container（除保留元素 figure/figcaption/summary/blockquote
  // 內部）都強制 `display: block` + 清 `grid-template-columns/rows`。
  // children 回歸 block flow、繼承 parent 寬度。
  //
  // 排除保留範圍：
  // (1) preserved 元素（summary/figure/figcaption/blockquote）內部不動
  // (2) grid-template-columns 非 hard-coded px 值（`1fr 1fr` / `auto` /
  //     `minmax(0, 1fr)` 等彈性單位）保留——這類通常是 intentional 多欄
  //     設計（主文內雙欄引述 / 圖片並列），reader mode 下仍合理
  // (3) flex container 不動——Bootstrap row/col 類 layout 由
  //     `collapseGridWithHiddenCell` 針對 hidden child 場景處理，
  //     無 hidden 的 flex 保留（避免誤殺主文內設計的 flex 排版）
  //
  // 只處理 `display: grid|inline-grid` + `grid-template-columns` 含 `\d+px`
  // —— hard-coded 固定寬度是 pathological case（BBC styled-components
  // 把主文鎖在 386px 單欄），reader mode 下明確該 reset。
  // v0.7.104：collapsed grid 容器自身也 reset width/max-width/margin。
  // BBC byline `.dWzpHk` stylesheet rule 設 `width: 458px` 配合 grid 第二欄寬，
  // 我們把 display:grid → block 後 458px 寬度 + margin:auto 在 608px 父容器內
  // 變成水平置中（margin 自動分 75px each side）→ byline 從左對齊變中央偏移。
  // 必須把容器自己的 width 也清成 100% + margin 清 0 + max-width 清 none。
  // 用 100% 而非 auto——實測 BBC 多層 styled-components nested layout 下
  // `width: auto` 即使 inline !important 仍會解析成原 stylesheet 寬度
  // （疑似 CSS containment / sub-grid / styled-components 動態 width 互動）；
  // `width: 100%` 強制使用 parent 的 width，可靠覆寫 stylesheet 任何固定 px。
  const INNER_GRID_PROPS = ['display', 'grid-template-columns', 'grid-template-rows', 'width', 'max-width', 'margin-left', 'margin-right'];
  const INNER_GRID_DECLS = {
    'display': 'block',
    'grid-template-columns': 'none',
    'grid-template-rows': 'none',
    'width': '100%',
    'max-width': 'none',
    'margin-left': '0',
    'margin-right': '0'
  };

  // v0.7.103：collapsed grid 的 descendants 殘留 auto-center 修法。
  // BBC byline 實測——grid 容器（dWzpHk）有 grid-template-columns "230px 491px"，
  // descendant wrapper（ittDij SPAN）綁 `width:458px` + `margin:0 auto` 配合 grid
  // 第二欄寬。我們 collapse 父為 display:block 後，458 < 608(父寬) + margin:auto
  // 觸發水平置中（resolved margin: 75px each side）→ author 從左對齊變中央偏移。
  // 修法：對 collapsed grid 內任意 descendant，computed margin-left === margin-right
  // 且 > 4px（auto-center 痕跡）→ 強制 width:100% + margin:0 + grid-area:auto，
  // 還原為 block flow 的左對齊。symmetric margin 是 auto-center 的結構特徵
  // ——非 auto-center 的 descendant（單側固定 margin / 0 margin / 不對稱 margin）
  // 完全不動，避免 v0.7.103 第一版「全 descendants reset」造成連鎖塌陷的回歸。
  const INNER_GRID_DESC_PROPS = ['width', 'margin-left', 'margin-right', 'grid-area', 'grid-column', 'grid-row'];
  const INNER_GRID_DESC_DECLS = {
    'width': '100%',
    'margin-left': '0',
    'margin-right': '0',
    'grid-area': 'auto',
    'grid-column': 'auto',
    'grid-row': 'auto'
  };
  // symmetric margin 容差——styled-components 浮點運算可能有 sub-pixel 差異，
  // 1px 容差既不過鬆也不過嚴。> 4px 門檻避免一般小型 padding-margin 誤觸發。
  const SYMMETRIC_MARGIN_MIN = 4;
  const SYMMETRIC_MARGIN_TOLERANCE = 1;

  // v2.5.54：恰好兩個看得到的直接子層，第一個是圖示欄（寬 ≤ 48px、沒有字、裝 svg / img），
  // 第二個有字——圖示是第二欄的行首標記，兩欄必須並排
  const ICON_GUTTER_MAX_W = 48;
  function isIconGutterGrid(el) {
    const kids = Array.from(el.children).filter((c) => {
      if (c.dataset && c.dataset.jreadHidden === '1') return false;
      let r;
      try { r = c.getBoundingClientRect(); } catch (_) { return false; }
      return r && r.width > 0 && r.height > 0;
    });
    if (kids.length !== 2) return false;
    const [icon, body] = kids;
    if (norm(icon.textContent)) return false;
    if (!icon.querySelector('svg, img') && !/^(SVG|IMG)$/i.test(icon.tagName)) return false;
    // 圖示欄本身可能有內距：量它裡面最大那個圖示
    let maxIcon = 0;
    for (const m of icon.querySelectorAll('svg, img')) {
      try { maxIcon = Math.max(maxIcon, m.getBoundingClientRect().width); } catch (_) { /* noop */ }
    }
    if (/^(SVG|IMG)$/i.test(icon.tagName)) { try { maxIcon = icon.getBoundingClientRect().width; } catch (_) { /* noop */ } }
    if (!(maxIcon > 0) || maxIcon > ICON_GUTTER_MAX_W) return false;
    return !!norm(body.textContent);
  }

  function hasSubgridChild(el) {
    for (const c of el.children) {
      let ccs;
      try { ccs = window.getComputedStyle(c); } catch (_) { continue; }
      if (!ccs) continue;
      if (/^subgrid/.test(ccs.gridTemplateColumns || '') || /^subgrid/.test(ccs.gridTemplateRows || '')) return true;
    }
    return false;
  }

  function collapseInnerGridFlex(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const resets = [];
    const descResets = [];
    // v1.6.29 批次化：讀寫分 pass——舊版「collapse 一個 grid → 立刻掃它的
    // descendants 讀 computed margin」讓每個 grid 各觸發一次強制 recalc。
    // 改成：pass 1 全讀（找出所有要 collapse 的 grid）→ pass 2 全寫 grid
    // decls → pass 3 全讀 descendants margin（此時所有 grid 已 collapse，
    // 與舊版「desc 在 parent collapse 後量測」同語意、單次 flush）→ pass 4
    // 全寫 desc resets。
    const gridTargets = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      if (!/^(grid|inline-grid)$/.test(cs.display)) continue;
      // 只 collapse hard-coded px 的 grid（固定欄寬）；彈性單位保留
      if (!/\d+px/.test(cs.gridTemplateColumns || '')) continue;
      // v0.8.45：子樹含 visible video / iframe 的 grid 跳過——player 佔位
      // 高度常由 grid rows / absolute 子層撐著（ms.now msnbc-video-block
      // grid 實測：collapse 後佔位塌成 16px，JW Player 以負 margin 置中於
      // 塌掉的容器、video 突出蓋住 dek 文字 + 流空間錯位出 245px 假空白）。
      // player 寬度已由 styler 的 media cap 管，不需要本規則的寬度修正。
      let hasLiveMedia = false;
      if (el.querySelectorAll) {
        for (const m of el.querySelectorAll('video, iframe')) {
          if (!m.closest('[data-jread-hidden="1"]')) { hasLiveMedia = true; break; }
        }
      }
      if (hasLiveMedia) continue;
      // v2.5.53：直接子層用 subgrid 共用這個 grid 的欄（arxiv 參考文獻 `ul` 兩欄＝編號＋
      // 內文、每個 `li` 用 `grid-template-columns: subgrid`）＝整組刻意對齊的表格式排版。
      // 攤平父層後 subgrid 沒有父欄可接，每個子層各自依內容分欄 → 編號欄寬各筆不同、
      // 內文左緣亂跳。Chromium 把 subgrid 回報成 `subgrid [] …`；必須在攤平前量（攤平後
      // 子層的 computed 變回 px）
      if (hasSubgridChild(el)) continue;
      // v2.5.54：「圖示欄＋文字欄」的提示框 / 標註（gitbook hint：一欄 17px 圖示、一欄內文）
      // 攤平後圖示自己佔一整行
      if (isIconGutterGrid(el)) continue;
      gridTargets.push(el);
    }
    for (const el of gridTargets) {
      resets.push({ el, prev: snapshotStyles(el, INNER_GRID_PROPS) });
      applyImportant(el, INNER_GRID_DECLS);
    }
    // 掃 descendants：只對 symmetric margin（margin-left ≈ margin-right > 4px）
    // 元素 reset width/margin/grid-area。symmetric margin 是 styled-components
    // 「fixed width child + margin: auto」auto-center 殘留的結構特徵。
    // 排除 PRESERVE_SEL + 媒體 tag（widths 由 styler max-width 控管）。
    const descTargets = [];
    const descSeen = new Set(); // 巢狀 grid 時同一 desc 會被內外兩層都掃到——只收第一次
                                // （舊版靠外層先寫 margin:0、內層讀到 0 自然跳過，等價）
    for (const el of gridTargets) {
      for (const desc of el.querySelectorAll('*')) {
        if (descSeen.has(desc)) continue;
        if (desc.dataset && desc.dataset.jreadHidden === '1') continue;
        if (isInPreserved(desc)) continue;
        // v1.6.24：toUpperCase——SVG namespace 元素 tagName 保留小寫，原本
        // tag === 'SVG' 永遠 false，置中的 svg logo / 插圖會被套 width:100%
        // 撐成滿欄寬（正是這個 skip 名單要防的事）
        const tag = desc.tagName.toUpperCase();
        if (tag === 'IMG' || tag === 'PICTURE' || tag === 'VIDEO' || tag === 'SVG' ||
            tag === 'IFRAME' || tag === 'FIGURE') continue;
        let dcs;
        try { dcs = window.getComputedStyle(desc); } catch (_) { continue; }
        if (!dcs) continue;
        const ml = parseFloat(dcs.marginLeft) || 0;
        const mr = parseFloat(dcs.marginRight) || 0;
        if (ml < SYMMETRIC_MARGIN_MIN || mr < SYMMETRIC_MARGIN_MIN) continue;
        if (Math.abs(ml - mr) > SYMMETRIC_MARGIN_TOLERANCE) continue;
        descSeen.add(desc);
        descTargets.push(desc);
      }
    }
    for (const desc of descTargets) {
      descResets.push({ el: desc, prev: snapshotStyles(desc, INNER_GRID_DESC_PROPS) });
      applyImportant(desc, INNER_GRID_DESC_DECLS);
    }
    addStyleResets(hidden, resets);
    addStyleResets(hidden, descResets);
  }

  // ---- articleEl 內部 flex-row wrap container 強制 block -----------------
  //
  // 場景：healthsystemtracker.org 實測——主文用 Bootstrap-style `.row`
  // (`display: flex; flex-direction: row`) 含多個固定寬度 children
  // （`.entry-content-left` 140px spacer + `.entry-content-center` 280px
  // 段落 + `.datawrapper-embed` 467px chart + `.entry-content-right` 140px
  // spacer ...）。原 design 在 1140px container 寬度可一條 row 排開，
  // 進 reader card 720px 後 flex-wrap 啟動讓 children 散落到多行 +
  // 個別 children 維持 stylesheet 固定 width →段落被擠成 256px 窄欄
  // 緊貼右側、與全寬 h1 視覺斷層。既有規則漏網：
  //   - collapseGridWithHiddenCell 只在「sibling 已 hidden」時 fire
  //   - collapseInnerGridFlex 只處理 grid + hard-coded px column、明文
  //     排除 flex（本函式的 display 判定）
  // 這條補上「flex-row 多 child + 無 hidden + wrap 已發生」場景。
  //
  // 通則：reader mode 精神是「內文撐滿 card」。任何 flex-row container
  // 若其 visible children 不全在同一 row（top 值差距 > 5px）= flex-wrap
  // 已啟動 = 原 layout 寬度超過 reader card 容納範圍 → collapse 成 block
  // + 子寬度回 auto。
  //
  // 邊界保護：
  // - PRESERVE_SEL（figure / figcaption / blockquote / summary）內部 flex
  //   保留（image gallery / 引文裝飾通常在 figure 內）
  // - visible children < 2 不處理
  // - visible children top 差距 <= 5px = 沒 wrap、單行 flex 設計合理保留
  //   （author/date inline、未 wrap 的 chip 群等）
  // - jsdom 無 layout engine（rect 全 0）時 top 全相等 → 不誤觸發
  //
  // 與 collapseInnerGridFlex 並列、互補不重疊：那條處理 grid hard-coded
  // px column；這條處理 flex-row wrap。
  const INNER_FLEX_PROPS = ['display', 'width', 'max-width', 'margin-left', 'margin-right'];
  const INNER_FLEX_DECLS = {
    'display': 'block',
    'width': '100%',
    'max-width': 'none',
    'margin-left': '0',
    'margin-right': '0'
  };
  const INNER_FLEX_CHILD_PROPS = [
    'flex-grow', 'flex-shrink', 'flex-basis',
    'width', 'max-width', 'float', 'position'
  ];
  // v0.7.107：CHILD_DECLS 加 `position: static`——healthsystemtracker
  // `.entry-content-right` (`position: absolute` 的 "About this site"
  // 側欄) 實測：collapse 父 .row 為 block 後，absolute child 仍維持
  // `position: absolute` + 我們強制 `width: auto` 觸發 absolute box 的
  // shrink-to-fit → 寬度塌成 24px (content-shrunk)、text 縱向疊在
  // Methods 主文上。改成 `position: static` 讓 absolute child 回到
  // block flow（一般 block 撐滿父寬，不再 overlay）。
  const INNER_FLEX_CHILD_DECLS = {
    'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto',
    'width': 'auto', 'max-width': '100%', 'float': 'none',
    'position': 'static'
  };

  function collapseInnerFlexWrap(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const resets = [];
    // v1.7.44 E9：讀寫分離（v0.8.20 C9 教訓補到本 rule——對照
    // collapseGridWithHiddenCell 已 phase 分離）。phase 1 純讀：所有 computed /
    // rect 量測與觸發決策都在未被 mutate 的原始 layout 上做、收進 writes
    // worklist；phase 2 純寫：依 phase 1 的處理順序統一套用（snapshot 在寫入
    // 當下取，巢狀 container 對同一元素的疊寫序與舊交錯版一致、restore round-trip
    // 不變）。消除「後面 candidate 的 rect 讀到前面 collapse 寫入污染過的
    // layout」的 forced reflow 抖動與誤判。
    const writes = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      // v0.8.38（perf）：children 數檢查移到 getComputedStyle 之前（理由同
      // collapseGridWithHiddenCell——免費篩掉 leaf，語意等價）
      if (el.children.length < 2) continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      if (cs.display !== 'flex' && cs.display !== 'inline-flex') continue;
      if (cs.flexDirection !== 'row' && cs.flexDirection !== 'row-reverse') continue;
      const children = Array.from(el.children);
      const visibleChildren = [];
      const inFlowChildren = [];
      for (const c of children) {
        if (c.dataset && c.dataset.jreadHidden === '1') continue;
        let ccs;
        try { ccs = window.getComputedStyle(c); } catch (_) { continue; }
        if (!ccs) continue;
        if (ccs.display === 'none' || ccs.visibility === 'hidden') continue;
        visibleChildren.push(c);
        if (ccs.position === 'absolute' || ccs.position === 'fixed') continue;
        inFlowChildren.push(c);
      }
      if (visibleChildren.length < 2) continue;
      if (inFlowChildren.length < 2) continue;
      // wrap 判定：in-flow visible children 的 top 差距 > 5px = flex-wrap 已啟動
      let minTop = Infinity, maxTop = -Infinity;
      for (const c of inFlowChildren) {
        const r = c.getBoundingClientRect();
        if (r.top < minTop) minTop = r.top;
        if (r.top > maxTop) maxTop = r.top;
      }
      // 條件 B（v0.8.48 theverge lede 修法）：沒 wrap 的「媒體欄 + 文字欄」
      // 對半 lede。theverge 實測：lede flex row = [圖欄 303px, dek 欄 305px]
      // 並排塞進 720px 卡——hero 縮成小圖靠左、dek/byline 擠右側窄欄、文字
      // 被截斷。結構特徵（不綁 class）：恰 2 個 in-flow 欄、各佔容器 30-70%
      // （真雙欄、非 avatar+文字的 byline row）、一欄含 >= 150px 寬內容圖、
      // 另一欄含 >= 80 chars 文字 → reader 單欄精神下 collapse 成 block 堆疊。
      // 圖片並列 gallery（兩欄都是圖、無長文字）與 avatar byline（頭像欄
      // < 30%）都不命中；figure 內已被 isInPreserved 擋掉。
      let twoColLede = false;
      if (maxTop - minTop <= 5 && inFlowChildren.length === 2) {
        const cw = el.getBoundingClientRect().width;
        if (cw > 0) {
          const stats2 = inFlowChildren.map(c => {
            const r = c.getBoundingClientRect();
            let hasContentImg = false;
            for (const im of c.querySelectorAll('img, picture')) {
              const ir = im.getBoundingClientRect();
              if (ir.width >= 150) { hasContentImg = true; break; }
            }
            // review 2026-12-03 A3-04：文字欄「夠長」改看 CJK 權重（中文副標加作者列常在 40–70
            // 字，raw 80 過不了 → 不塌成單欄，首圖縮在左半、副標擠在右側窄欄）
            return { ratio: r.width / cw, hasContentImg, textLen: NS.cjkWeightedLen(norm(c.textContent)) };
          });
          const bothCols = stats2.every(s => s.ratio >= 0.3 && s.ratio <= 0.7);
          const mediaCol = stats2.find(s => s.hasContentImg);
          const textCol = stats2.find(s => !s.hasContentImg && s.textLen >= 80);
          twoColLede = bothCols && !!mediaCol && !!textCol;
        }
      }
      // 2026-11-15 review B-03：「要不要塌」問 NS.flexShellVerdict（與 styler /
      // paged-mode 同一張判定表）；這裡蒐集的事實是 wrapped 與 twoColLede
      if (!NS.flexShellVerdict({
        display: cs.display, flexDirection: cs.flexDirection,
        wrapped: maxTop - minTop > 5, twoColLede
      }).collapse) continue;
      // 窄 cell 必須在 container 塌掉「之前」量測（塌完 child 寬度已被
      // block flow 改變，量測失真）——v1.7.30 + v1.7.34，見 narrowCellClass 註解
      const narrowCells = new Map();
      for (const c of visibleChildren) {
        const cls = narrowCellClass(c);
        if (cls !== null) narrowCells.set(c, cls);
      }
      // v1.7.34：媒體成長裁切預測（latepost .abstract-pic twoColLede 實案走
      // 本 path）——命中時連 height / min-height 一起 reset，見
      // containerMediaGrowthClips 註解
      const resetHeight = containerMediaGrowthClips(el, visibleChildren);
      const containerProps = resetHeight
        ? [...INNER_FLEX_PROPS, 'height', 'min-height'] : INNER_FLEX_PROPS;
      const containerDecls = resetHeight
        ? { ...INNER_FLEX_DECLS, height: 'auto', 'min-height': '0' } : INNER_FLEX_DECLS;
      const childActions = [];
      // 對所有 visible children（含 absolute）套 CHILD_DECLS——把 absolute
      // 拉回 static、寬度回 auto，讓 layout 整體乾淨在 block flow
      const directChildrenSet = new Set();
      for (const c of visibleChildren) {
        if (!c.style) continue;
        directChildrenSet.add(c);
        // replaced element 跳過 child reset（理由同 collapseGridWithHiddenCell
        // 的 CHILD_DECLS skip）：width:auto !important 清掉原站 icon 寬度後，
        // viewBox-only SVG `<img>` 無內在尺寸、依 CSS spec 撐滿 containing
        // block（eettaiwan content-footer tags.svg 18px → 603px 實測——
        // tag 連結 wrap 多行觸發本條、不是 hidden-cell 那條）。
        if (COLLAPSE_REPLACED_TAG_RE.test(c.tagName)) continue;
        // 窄 cell（icon 釘寬 / byline 碎片 inline）：不套 reset（v1.7.30 +
        // v1.7.34；塌前量測見上方）
        if (narrowCells.has(c)) {
          const cls = narrowCells.get(c);
          if (cls.kind === 'icon') {
            childActions.push({ el: c, props: ICON_CELL_PIN_PROPS, decls: iconCellPinDecls(cls.w) });
          } else {
            childActions.push({ el: c, props: INLINE_CELL_PROPS, decls: INLINE_CELL_DECLS });
          }
          continue;
        }
        childActions.push({ el: c, props: INNER_FLEX_CHILD_PROPS, decls: INNER_FLEX_CHILD_DECLS });
      }
      // v0.7.108：deep absolute descendants 拉回 static——v0.7.107 只處理
      // direct children；absolute descendants（healthsystemtracker `.about`
      // sidebar 在 `.entry-content-right` 內、原本 anchor 到外層 relative
      // `.row`）會繼續 overlay 在主文上、產生疊字。對 collapse 的 flex
      // container 內所有非 direct-child 的 position: absolute / fixed
      // 後代強制 position: static（reader mode flow > overlay 原則）。
      // 不動 width/top/left 等——這些後代寬度由 stylesheet 給合理值，
      // 只取消 absolute 定位讓元素回到 flow 位置就夠。
      const descActions = [];
      for (const desc of el.querySelectorAll('*')) {
        if (directChildrenSet.has(desc)) continue;
        if (desc.dataset && desc.dataset.jreadHidden === '1') continue;
        if (isInPreserved(desc)) continue;
        if (!desc.style) continue;
        let dcs;
        try { dcs = window.getComputedStyle(desc); } catch (_) { continue; }
        if (!dcs) continue;
        if (dcs.position !== 'absolute' && dcs.position !== 'fixed') continue;
        descActions.push(desc);
      }
      writes.push({ el, containerProps, containerDecls, childActions, descActions });
    }
    // phase 2 純寫：依 phase 1 順序統一套用。descWritten 去重巢狀 container
    // 重複收到的同一 absolute 後代——舊交錯版第二輪讀到 computed position 已是
    // static 會跳過，分離版讀在寫之前、必須顯式去重（否則第二份 snapshot 記到
    // 第一份寫入的 static !important，restore 殘留）。
    const descWritten = new Set();
    for (const w of writes) {
      resets.push({ el: w.el, kind: 'container', prev: snapshotStyles(w.el, w.containerProps) });
      applyImportant(w.el, w.containerDecls);
      if (w.el.dataset) w.el.dataset.jreadCollapsed = '1';
      for (const a of w.childActions) {
        resets.push({ el: a.el, kind: 'child', prev: snapshotStyles(a.el, a.props) });
        applyImportant(a.el, a.decls);
      }
      for (const desc of w.descActions) {
        if (descWritten.has(desc)) continue;
        descWritten.add(desc);
        resets.push({ el: desc, kind: 'desc', prev: snapshotStyles(desc, ['position']) });
        applyImportant(desc, { 'position': 'static' });
      }
    }
    addStyleResets(hidden, resets);
  }

  // ---- v0.7.124：cleaner 末段 collapse empty wrappers ----------------------
  // 場景：前面 hide 規則把 wrapper 內所有 button/text 都清掉，但 wrapper 自身
  // 被原站 CSS 鎖固定 `height: <px>`（emotion / styled-components 類 hash class
  // 慣常做法），display 仍 visible 撐空間。
  // Medium 文章 top action bar 實測（DIV.cm bd ga gb gc gd, height=24px, child
  // 全 hide 含 `<p role="tooltip">Member-only story</p>` 已被 hideDialogs 處理）
  // 撐起 reader card 頂部 24px 殘留 visual gap，反映在 h1 標題下方有大塊留白。
  //
  // 通則：reader mode 下若某 wrapper render text 完全空 + 無 visible 媒體 + 無
  // background image，wrapper 撐空間沒貢獻內容、純屬 CSS 殘留，應一併 hide。
  //
  // 限制與 guard：
  //   - articleEl 自身、PRESERVE_SEL（figure / figcaption / blockquote / summary）
  //     內不動——figure 可能設計成「圖片 + 圖說」結構，wrapper 邏輯不適用
  //   - 跳過媒體 tag（IMG/PICTURE/VIDEO/SVG/CANVAS/IFRAME/AUDIO/SOURCE/TRACK）
  //   - 跳過內容 leaf tag（A/BUTTON/H*/P/LI/UL/OL/BLOCKQUOTE/PRE/CODE/FIGCAPTION
  //     /EM/STRONG/B/I/U/S/SUP/SUB/SPAN/LABEL/TABLE 與 cell 類 / DD/DT/DL）
  //     ——這些 tag 不該被當「wrapper」處理；它們自身就是 leaf content
  //   - rect.height >= 8 且 rect.width >= 80：避免 1-2px micro spacer / icon
  //     誤觸（圖示型 inline 元素 rect width 一般 < 50）
  //   - visibleRenderedText() 對 hidden 子孫遞迴排除（display:none / visibility:
  //     hidden / data-jread-hidden="1"）——比 `el.innerText` 跨 jsdom + 真實
  //     Chrome 更可靠（jsdom innerText 退化成 textContent，含 hidden text）
  //   - 子孫有 visible 媒體（rect > 5×5 且祖先未 hide）→ 保留（合法 figure-
  //     like wrapper）
  //   - getComputedStyle backgroundImage !== 'none' → 保留（含背景圖視為合法
  //     decoration / divider，非空殘留）
  //
  // 順序：放 clean() 末段、在所有 hideXxx + collapseXxx + resetMedia + force
  // MediaContainerBlock 之後——所有應 hide 的子孫都已 hide、wrapper visual 狀態
  // 最終，新規則才能正確判定。
  const EMPTY_COLLAPSE_SKIP_TAGS = new Set([
    'IMG','PICTURE','VIDEO','SVG','CANVAS','IFRAME','AUDIO','SOURCE','TRACK',
    'A','BUTTON','LABEL',
    'H1','H2','H3','H4','H5','H6',
    'P','LI','UL','OL','BLOCKQUOTE','PRE','CODE','FIGCAPTION',
    'EM','STRONG','B','I','U','S','SUP','SUB','SPAN',
    'TABLE','TR','TD','TH','THEAD','TBODY','TFOOT',
    'DD','DT','DL',
    'INPUT','SELECT','TEXTAREA','OPTION'
  ]);
  const EMPTY_COLLAPSE_MIN_HEIGHT = 8;
  const EMPTY_COLLAPSE_MIN_WIDTH = 80;

  // visibility-aware rendered text：遞迴走子孫、跳過 display:none / visibility:
  // hidden / data-jread-hidden 標記者，把可見 text node 串起來。jsdom getComputedStyle
  // 對 inline style 仍 valid，所以兩端（jsdom + 真實 Chrome）都得到一致結果。
  // 比 element.innerText 更可靠（innerText 在 jsdom 退化成 textContent，會帶到 hidden text）。
  const VISIBLE_RENDERED_TEXT_OPTS = { includeSelf: true, skipJreadHidden: true };
  const VISIBLE_RENDERED_ANY_OPTS = { includeSelf: true, skipJreadHidden: true, any: true };
  function visibleRenderedText(el) {
    // v1.7.44 E2 效能：cheap 閘門——textContent（含 hidden 子樹的全集）正規化後
    // 為空，visible 子集必為空，直接回空字串跳過逐節點 getComputedStyle 慢路。
    // 呼叫端一律 trim()/norm() 後使用，whitespace-only 情境回 '' 等價。
    if (el && el.textContent != null && norm(el.textContent).length === 0) return '';
    // 2026-11-15 review 批 5 A-04：走訪本體在 NS.visibleText——跳過 jreadHidden 標記、
    // computed display:none / visibility:hidden 的子樹（訊號組合 TEXT；el 自身也檢查）
    return NS.visibleText(el, VISIBLE_RENDERED_TEXT_OPTS);
  }

  // 2026-10-07 review A-16：visibleRenderedText 的布林版——「有沒有任何可見的非空白
  // 文字」，碰到第一個就 return、不把整棵子樹走完。語意 ≡
  // `visibleRenderedText(el).trim().length > 0`（trim 的空白集合 = 正規式 `\s`，
  // 兩者都是 WhiteSpace + LineTerminator）。四條 collapse 規則（空殼 wrapper /
  // 清空 inline 殼 / 孤兒 label 的分支判定 / 可見連結）只需要布林，卻各自把子樹
  // 走完＋逐節點 getComputedStyle：wiki 17K 節點頁 CDP profile 110ms（clean 的
  // 13%）。需要全文的呼叫端（collapseOrphanLabelShells 的 label 文字、
  // blockIsBylineOrTitleMeta、preTitleBranchIsProtected）維持 visibleRenderedText。
  // 等價性 forcing：review-1007-b5-perf.spec.js 對全部 fixture 的每個元素做 old/new
  // 對照。
  function hasVisibleRenderedText(el) {
    if (!el || el.textContent == null || norm(el.textContent).length === 0) return false;
    // 2026-11-15 review 批 5 A-04：與 visibleRenderedText 同一支 NS.visibleText、同一組
    // 選項，只多 any（碰到第一個非空白可見文字就回 true）
    return NS.visibleText(el, VISIBLE_RENDERED_ANY_OPTS);
  }

  // v0.7.212：判定 img 是否為「真實內容圖」——empty-wrapper / spacer collapse
  // 規則用此取代「只看 rendered rect > 5×5」的判定。問題：cleaner 於
  // document_idle 跑時 lazy-load 內容圖尚未載入、rect 0×0（巴哈姆特 forum
  // a.photoswipe-image 內的 img 都是 lazysizes lazy），舊判定當「無 visible
  // media」→ 把包圖的 wrapper 當空殼 collapse → 圖載入後 wrapper 已 display:
  // none → reader mode 整片圖消失。三條 OR 任一成立即視為內容圖：
  //   (1) 已 render 出尺寸（loaded + laid out）
  //   (2) 已載入但尚未 layout（naturalWidth/Height 反映真實圖、> 32px 排除
  //       tracking pixel / 1px spacer）
  //   (3) lazy content image：帶真實 data-src / data-* / srcset（非 placeholder
  //       /spacer），cleaner 跑時雖未載入、但確定是真實內容圖
  function imgIsContentMedia(m) {
    const mr = m.getBoundingClientRect();
    if (mr.height > 5 && mr.width > 5) return true;
    if (m.naturalWidth > 32 && m.naturalHeight > 32) return true;
    for (const at of LAZY_SRC_ATTRS) {
      const v = m.getAttribute(at);
      if (v && !LAZY_PLACEHOLDER_RE.test(v) && !SPACER_SRC_RE.test(v)) return true;
    }
    const ss = m.getAttribute('srcset') || m.getAttribute('data-srcset');
    if (ss) {
      const first = ss.split(',')[0].trim().split(/\s+/)[0];
      if (first && !LAZY_PLACEHOLDER_RE.test(first) && !SPACER_SRC_RE.test(first)) return true;
    }
    return false;
  }

  // 子孫是否含「未被 hide 的真實內容媒體」——img 走 imgIsContentMedia（含
  // lazy 判定），其他媒體 tag（picture/video/iframe/svg/canvas）維持 rect 判定。
  //
  // v0.8.44 icon-size 豁免：已 layout 且 rendered rect ≤ 32×32 的 img / svg
  // 視為裝飾 icon、不算內容媒體。場景：eettaiwan 文末 `.content-footer` 內
  // tags icon（rendered 24×24）——tag 列被 keyword hide 後 wrapper 只剩 icon，
  // 原判定把 icon 當內容媒體 → empty-wrapper collapse 被 guard 擋下、icon
  // 孤兒殘留。注意不可用 naturalWidth 判 icon：viewBox-only SVG 的 `<img>`
  // 無內在尺寸、natural 回 CSS 預設 150×150（eettaiwan tags.svg 實測），
  // rendered rect 才反映真實視覺尺寸。rect 0×0（未載入 / 未 layout）不走
  // 此豁免、留給 imgIsContentMedia 的 lazy 判定兜底（巴哈姆特 lazysizes 坑）。
  // 32px 閾值與 imgIsContentMedia「natural > 32 排除 tracking pixel」同源。
  const ICON_MEDIA_MAX = 32;
  function hasUnhiddenContentMedia(el) {
    for (const m of el.querySelectorAll('img, picture, video, iframe, svg, canvas')) {
      let cur = m, inHidden = false;
      while (cur && cur !== el) {
        if (cur.dataset && cur.dataset.jreadHidden === '1') { inHidden = true; break; }
        cur = cur.parentElement;
      }
      if (inHidden) continue;
      // SVG tagName 保留原 case（'svg'），比較前 toUpperCase
      const tagUp = m.tagName.toUpperCase();
      if (tagUp === 'IMG' || tagUp === 'SVG') {
        const ir = m.getBoundingClientRect();
        if (ir.width > 0 && ir.height > 0 &&
            ir.width <= ICON_MEDIA_MAX && ir.height <= ICON_MEDIA_MAX) continue;
      }
      if (tagUp === 'IMG') { if (imgIsContentMedia(m)) return true; continue; }
      const mr = m.getBoundingClientRect();
      if (mr.height > 5 && mr.width > 5) return true;
    }
    // v2.5.23：看得到的公式（KaTeX / MathJax / MathML）也是內容。MathJax 的字是 CSS
    // content 畫的、textContent 空，只裝一條公式的 <p> / <div> 既沒有可見文字也沒有
    // 圖，會被空殼規則收掉（qiita 實證：`<p><mjx-container>` 整段消失）
    if (NS.hasVisibleMathRender && NS.hasVisibleMathRender(el)) return true;
    return false;
  }

  // ---- v1.5.24：游離「不可 collapse 空白」文字節點清除 ---------------------
  // 場景：WYSIWYG 編輯器 / CMS（upmedia 等）在 block 容器內留下純空白文字節點，
  // 內含 nbsp(U+00A0)/全形空白(U+3000)/ZWSP(U+200B)/BOM(U+FEFF) 等「不會被
  // HTML 空白 collapse 規則消除」的字元 → 渲染成幽靈空行 box，且阻止相鄰 block
  // 元素（如 h2）的 margin collapse，撐出多餘垂直空白。upmedia 實測：圖說
  // 後、章節 h2 前各有一個 " \n" 游離節點，造成 caption 與標題間約 40px
  // 額外空白（Jimmy 2026-06-30 回報「(中科院官網) 底下出現一段空白」根因）。
  //
  // 通則（非站點特判）：節點內容「只有空白、且含至少一個不可 collapse 空白
  // 字元」+ 父元素是 block 級 + 該節點不是「兩側都是 inline 可見內容」的字間
  // 間隔 → 清空其文字（snapshot 還原）。純一般空白（space/tab/newline）節點
  // 不動——本來就會被 HTML collapse、清了無視覺差異徒增 churn；保留可逆性。
  // figure/figcaption/blockquote/pre/code 內保留（語意空白可能有意義）。
  const PHANTOM_NONCOLLAPSE_RE = /[\u00A0\u2007\u202F\u3000\u200B\uFEFF]/;
  const PHANTOM_WS_ONLY_RE = /^[\s\u00A0\u2007\u202F\u3000\u200B\uFEFF]+$/;
  // node 是否為「inline 可見內容」（判斷游離空白是否為刻意字間間隔）：
  // 含非空白字元的文字節點，或 display 為 inline 系的元素。
  function isInlineRenderable(node) {
    if (!node) return false;
    if (node.nodeType === 3) return /[^\s]/.test(node.textContent) || PHANTOM_NONCOLLAPSE_RE.test(node.textContent);
    if (node.nodeType !== 1) return false;
    let cs;
    try { cs = window.getComputedStyle(node); } catch (_) { return false; }
    if (!cs || cs.display === 'none') return false;
    return cs.display.indexOf('inline') === 0;
  }
  function stripPhantomWhitespaceTextNodes(articleEl, hidden) {
    if (!articleEl || !articleEl.ownerDocument || !articleEl.ownerDocument.createTreeWalker) return;
    const doc = articleEl.ownerDocument;
    const walker = doc.createTreeWalker(articleEl, NodeFilter.SHOW_TEXT, null);
    const snaps = [];
    let node;
    while ((node = walker.nextNode())) {
      const t = node.textContent;
      if (!t || !PHANTOM_WS_ONLY_RE.test(t)) continue;     // 非「純空白」
      if (!PHANTOM_NONCOLLAPSE_RE.test(t)) continue;        // 不含不可 collapse 空白 → 會自然 collapse、不動
      const p = node.parentElement;
      if (!p) continue;
      if (isInPreserved(p)) continue;                       // figure/figcaption/blockquote 內保留
      if (p.closest && p.closest('pre, code, textarea')) continue;
      let cs;
      try { cs = window.getComputedStyle(p); } catch (_) { cs = null; }
      if (cs && cs.display.indexOf('inline') === 0) continue; // 父為 inline 容器：空白屬正常 inline flow
      // 字間間隔守則：兩側都是 inline 可見內容 → 是刻意的字間 nbsp，保留
      if (isInlineRenderable(node.previousSibling) && isInlineRenderable(node.nextSibling)) continue;
      snaps.push({ node, orig: t });
      node.textContent = '';
    }
    if (snaps.length) {
      hidden.__phantomText = (hidden.__phantomText || []).concat(snaps);
    }
  }

  function collapseEmptyWrappersAfterClean(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      // v1.6.24：必須 toUpperCase——SVG namespace 元素（svg / g / path…）tagName
      // 保留小寫（同檔 media 掃描的 tagUp 處理），直查大寫 Set 永遠 miss，獨立
      // 內容 SVG（不在 figure 內的圖表 / 插畫）會被當空殼 wrapper 藏掉
      //（probe 實證：svg.tagName === 'svg'、Set.has('svg') === false）。
      if (EMPTY_COLLAPSE_SKIP_TAGS.has(el.tagName.toUpperCase())) continue;
      // v1.7.59：SVG 內部節點（use / g / path…）不是 CSS box——藏它們只會讓
      // 圖形消失、外層 <svg> 的 layout box 原封不動，達不到 collapse 的目的。
      // 反向風險更大：圖表 / 插畫裡「無文字、無 img 子孫」的 <g>（純幾何群組）
      // 恰好滿足本規則的空殼條件 → 一整組圖形被擦掉。<svg> 自身已在
      // EMPTY_COLLAPSE_SKIP_TAGS 內跳過，這裡補的是它的後代。
      // （restofworld 實案：翻譯複製出的裸 <svg> 內 <use> 被本規則 hide，
      //  空白照舊、只是變成看不見的 300×150 空洞。）
      if (el.ownerSVGElement) continue;
      // v0.8.79 MDN 修法：host 了 shadow root 的 web component（mdn-code-example
      // 把 <pre> 程式碼塊放 shadow DOM）其渲染內容在 shadow root 內，light DOM
      // 的 innerText / querySelector('img') 全看不到 → 被誤判成 empty wrapper
      // collapse 掉。結構通則：元素有 shadowRoot = 內容在 shadow 內、非空殼，保留。
      if (el.shadowRoot) continue;
      // v2.5.11：ARIA 排的 div 表格（NS.isAriaTableRow）列內的格子，內容是空的也不藏。
      // GitBook 實證（docs.gitbook.com blocks/table 四欄表第 4 列）：站方那一格本來
      // 就沒填，被當空殼拿掉後同列剩三格重新平分、與表頭錯位；進場前格高 ≥ 60px 時
      // 更早被 hideInsideArticleEmptySpacers 藏、collapseGridWithHiddenCell 再把整列
      // 塌成上下堆疊（WebKit 390 / 430 實測）。原生 <td> / <th> 本來就不在兩條規則的
      // 掃描範圍（EMPTY_COLLAPSE_SKIP_TAGS / CONTAINER_SEL），這條讓 div 排的表格一致。
      // 只放格子本身：格子內的空包裝、不在表格列內的空殼照舊
      if (NS.isAriaTableCell(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < EMPTY_COLLAPSE_MIN_HEIGHT) continue;
      if (rect.width < EMPTY_COLLAPSE_MIN_WIDTH) continue;
      if (hasVisibleRenderedText(el)) continue; // 2026-10-07 review A-16：布林早退版
      // 子孫含未被 hide 的真實內容媒體（含 lazy 內容圖，見 imgIsContentMedia）
      // → 保留（合法 figure-like wrapper）
      if (hasUnhiddenContentMedia(el)) continue;
      // v0.7.181：sibling media guard——JW Player / video.js / 各 CMS video
      // embed 的空 div（aspect spacer / overlay container）被 collapse 後
      // video player 高度歸零。JW Player `.jw-aspect`（padding-top: 56.25%
      // 撐 16:9 容器）是典型 case：無 text、不含 media 子（video 在 sibling
      // `.jw-wrapper` 內），原本看起來 = empty wrapper → 被 collapse。
      // 通則：空 div 的 parent 含 video/iframe sibling → 本 div 可能是 player
      // 的 layout 輔助元素，collapse 會打壞 player，skip。
      if (siblingHasMediaEmbed(el)) continue;
      // background image → 視為合法 divider / decoration、保留
      const cs = (typeof window !== 'undefined' && window.getComputedStyle) ?
        window.getComputedStyle(el) : null;
      if (cs && cs.backgroundImage && cs.backgroundImage !== 'none') continue;
      if (isPendingCaptionedMediaSlot(el)) continue; // v2.5.53
      hide(el, hidden);
      markHiddenWhy(el, 'empty'); // 2026-10-07 review A-07
    }
  }

  const MEDIA_SELF_TAGS = new Set(['IMG', 'PICTURE', 'VIDEO', 'IFRAME', 'SVG', 'CANVAS', 'AUDIO']);

  function collapseEmptyBlockSpacers(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    if (typeof window === 'undefined' || !window.getComputedStyle) return;
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      // v1.6.24：toUpperCase 正規化（SVG namespace tagName 小寫）——svg 在
      // MEDIA_SELF_TAGS 內被明確排除，不再靠「小寫比不進 SKIP_TAGS」的巧合
      if (!EMPTY_COLLAPSE_SKIP_TAGS.has(el.tagName.toUpperCase())) continue;
      if (MEDIA_SELF_TAGS.has(el.tagName.toUpperCase())) continue;
      if (el.shadowRoot) continue; // shadow-host web component，內容在 shadow DOM，非空殼
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs || cs.display !== 'block') continue;
      const rect = el.getBoundingClientRect();
      if (rect.height < EMPTY_COLLAPSE_MIN_HEIGHT) continue;
      if (rect.width < EMPTY_COLLAPSE_MIN_WIDTH) continue;
      if (hasVisibleRenderedText(el)) continue; // 2026-10-07 review A-16：布林早退版
      // 含未被 hide 的真實內容媒體（含 lazy 內容圖）→ 保留
      if (hasUnhiddenContentMedia(el)) continue;
      if (cs.backgroundImage && cs.backgroundImage !== 'none') continue;
      if (isPendingCaptionedMediaSlot(el)) continue; // v2.5.53
      hide(el, hidden);
      markHiddenWhy(el, 'empty'); // 2026-10-07 review A-07
    }
  }

  // ---- v1.7.61：被清空的 inline wrapper 殘留水平 margin / padding ----------
  // 症狀（CNBC 實證）：內文「As important as Nvidiahas become…」——inline 連結
  // 與後接文字之間的空格不見、字黏在一起。同段還有「Inteland」「Qualcommdownward」。
  //
  // 根因（probe 量到的盒模型，非推測）：
  //   <p>As important as <span 容器><a>Nvidia</a><span 按鈕殼 mr:-6px>…按鈕…
  //      </span></span> has become…</p>
  //   ┌ container SPAN  x=467.6 right=515.0 w=47.4
  //   ├ a         A     x=467.6 right=521.0 w=53.4   ← 比容器還寬 6px
  //   └ btnWrap   SPAN  x=521.0 right=521.0 w=0      margin-right: -6px
  //   後接文字首字 rect 從 515 起排 → 比連結尾端（521）還左 6px，
  //   把中間那個 4.5px 的空格整個吃掉、還多疊 1.5px。
  //
  // 原站用 `margin-right: -6px` 把 ⊞ 按鈕往回拉貼緊連結文字。JRead 依「所有
  // interactive button 無條件清」把裡面的 <button> 設 display:none，但**按鈕的
  // inline wrapper 本身還在**——變成 0 寬的 inline box，卻仍帶著那個負 margin，
  // 於是把後續 inline 內容整個往左拉。
  //
  // 通則：clean 之後，一個 inline 級元素若「已被我們清空」（子孫有 jreadHidden
  // 標記、自身無可見文字/媒體、寬度塌到 0）卻仍帶非零水平 margin / padding，
  // 它對版面的唯一作用就是位移後續 inline 內容 → hide 掉。display:none 會連同
  // margin 一起移除盒子，空格自然回來。
  //
  // 與 v1.0.18（byline-item inline-flex 吃掉 whitespace）同屬「inline 容器吃字距」
  // 家族，但機制不同：那次是容器自己改 display 吃掉內部 whitespace，這次是
  // 被清空的殼殘留負 margin 位移**外部**文字。
  //
  // 這條驗的是「水平位移」一層：只看 margin/padding-left/right。不驗垂直方向
  // （空的 block wrapper 撐高度由 collapseEmptyWrappersAfterClean 負責）、也不
  // 驗 position/transform 造成的位移（那類逃得出本檢查）。
  const INLINE_SPACER_DISPLAYS = new Set([
    'inline', 'inline-block', 'inline-flex', 'inline-grid', 'inline-table'
  ]);
  const INLINE_SPACER_MAX_WIDTH = 0.5;   // 已塌到 0 寬（次像素容差）
  const INLINE_SPACER_MIN_OFFSET = 0.5;  // 水平 margin/padding 絕對值總和門檻
  const INLINE_SPACER_OFFSET_PROPS = [
    'margin-left', 'margin-right', 'padding-left', 'padding-right'
  ];

  function collapseEmptiedInlineSpacers(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    if (typeof window === 'undefined' || !window.getComputedStyle) return;
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.ownerSVGElement) continue;
      if (el.shadowRoot) continue; // 內容在 shadow DOM、不是被我們清空的殼
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs || !INLINE_SPACER_DISPLAYS.has(cs.display)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > INLINE_SPACER_MAX_WIDTH) continue; // 仍佔水平空間 → 不是空殼
      if (hasVisibleRenderedText(el)) continue; // 2026-10-07 review A-16
      if (hasUnhiddenContentMedia(el)) continue;
      // 「是我們清空的」訊號：子孫至少一個帶 jreadHidden。缺這條會把原站自己
      // 就存在的 0 寬 inline 標記元素（分析用 <span>、a11y hook）也一起 hide，
      // 那些本來就不影響版面，動它們只是徒增 churn 與還原成本。
      if (!el.querySelector('[data-jread-hidden="1"]')) continue;
      let offset = 0;
      for (const prop of INLINE_SPACER_OFFSET_PROPS) {
        offset += Math.abs(parseFloat(cs.getPropertyValue(prop)) || 0);
      }
      if (offset < INLINE_SPACER_MIN_OFFSET) continue; // 沒有水平位移 → 無害、不動
      hide(el, hidden);
    }
  }

  // ---- v1.7.63：攤開站方折起來的收合內容 -----------------------------------
  // 症狀（th.wikipedia 愛因斯坦條目）：infobox 的「國籍 / 獎勵 / 工作機構」三列
  // 是可展開清單，站方預設折起來。JRead 依「所有 interactive button 無條件清」
  // 把展開鈕清掉之後，那三列的內容永遠讀不到——v1.7.61 之前留下一行按不動的
  // 「看更多」，v1.7.61 的 collapseOrphanLabelShells 把整塊收掉之後變成空值。
  // 兩種結果都一樣：使用者讀不到瑞士 / 美國 / 諾貝爾獎那些實際內容。
  //
  // 正解是**主動攤開**，而不是把殼藏得更乾淨。
  //
  // ── 錨點為什麼不能是「已被我們清掉的展開鈕」（probe 實測推翻）──────────
  // 直覺做法是「找被 JRead 清掉的 toggle，再去攤開它旁邊的東西」。實測不可行：
  // 收合內容的 <ul> 在 clean 末段也被別條規則 hide 了，晚跑的規則看到的是
  // jreadHidden、被自己的 guard 擋死（probe round 5：三個 infobox 全部 0 命中）。
  // 改用**順序無關**的錨點：toggle 是 INTERACTIVE_BTN_SEL（JRead 一律會清的那
  // 一組，與 hideInsideArticleAllButtons 同一份選擇器）**且**站方自己標了
  // `aria-expanded="false"`。這個條件在 clean 前就成立，本規則因此排在所有
  // hide 規則之前——攤開後的內容接著吃完整套 in-article 規則（該清的還是會被
  // 清），而不是繞過它們。
  //
  // ── 收合機制不是 display:none（probe 實測）────────────────────────────
  // MediaWiki 折起來的 <ul> computed 值是：
  //   display=block visibility=visible opacity=1
  //   content-visibility=hidden position=absolute height=0 width=0 overflow=hidden
  // 逐項拆解後，缺一不可的是 content-visibility / height / width 三項（單獨套
  // 任何一項都還是 0×0）。gov.uk 的「Show all updates」則是傳統 display:none。
  // 兩種都要接，所以 buildExpandDecls 涵蓋這幾種機制的聯集。
  //
  // ── 最大的風險：不可無差別 unhide ───────────────────────────────────
  // 站方藏起來的東西大宗是響應式重複版本、a11y 隱藏字、no-JS fallback（歷史坑：
  // v0.8.126 Readwise 匯出把隱藏的重複版本一起送出）。th.wikipedia 全頁有 80 個
  // 「display:none 且有文字」的元素，絕大多數是站台 chrome。因此三道錨定：
  //   1. 一定要有「這裡本來有一顆被我們清掉的展開鈕」——toggle 錨點（見上）
  //   2. target 的 parent 必須是有 render 的。收合訊號必須就落在這顆元素上
  //      （站方把它折起來），而不是整支祖先被藏掉（那是別條規則的事）。
  //      probe 實證：這條擋掉了 th.wikipedia 側邊工具箱的 LI 誤中。
  //   3. 導覽地標（<nav> / role="navigation"）內一律不攤——文末 navbox 那種
  //      純連結導覽表攤開等於在 reader 裡塞 700px 連結湯。
  //
  // ── 為什麼 nav 地標、不用 link density ─────────────────────────────
  // 量過才知道 ld 分不開：infobox 獎項列 ld=0.76 比 navbox 的 0.53–0.59 還高。
  // charsPerLink 分得開（infobox 33–43 vs navbox 12–16），但那是**字元數門檻**，
  // 翻成中文後字數掉到 1/3、infobox 會掉進 navbox 區間（既有教訓：raw length
  // 門檻多按拉丁校準、遇短中文誤殺）。`role="navigation"` 是 W3C 語意、與語言
  // 無關、也不是站點 class 特判，三站實測乾淨分開。
  //
  // 這條驗 X、不驗 Y：
  //   - 只攤「站方宣告 aria-expanded=false 的互動控制項」旁邊的收合內容。
  //     沒有這個宣告的自訂展開 UI（純 class 切換、無 ARIA）不在範圍內。
  //   - 只找 toggle 往上 3 層內的兄弟，或 aria-controls 明確指到的元素。
  //     label 與內容分屬更遠的兩支時逃得出本檢查。
  //   - 驗「攤開後量得到尺寸」，不驗攤開後的內容排版好不好看——那由 styler
  //     與後續 in-article 規則接手。
  const EXPAND_MIN_TEXT = 20;          // target 至少要有這麼多字才值得攤
  const EXPAND_CLIMB_LEVELS = 3;       // toggle 往上找兄弟的層數上限
  const NAV_LANDMARK_SEL = 'nav, [role="navigation"]';
  // 攤開的做法是**只中和掉正在把盒子壓扁的那幾個宣告**，不是整組蓋過去。
  // 每個屬性都先看 computed 值確認它真的在收合，才寫 override：
  //   - display:none        → revert（退回 UA 預設值，Chromium 實測 <div> 得
  //                           block、<tr> 得 table-row、<li> 得 list-item。寫死
  //                           block 會把表格結構壓爛）。已知取捨：站方原本是
  //                           `display:flex` 、收合時改 `display:none` 的面板，
  //                           revert 會還原成 block 而不是 flex——內容讀得到，
  //                           但橫向排版會變直向。要精準還原得知道「非收合狀態
  //                           的 display」，而那個值在收合當下量不到。
  //   - content-visibility  → visible（MediaWiki 用的就是這個）
  //   - height/max-height 0 → auto / none
  //   - width/max-width 0   → auto / none
  //   - overflow hidden|clip→ visible
  //   - visibility hidden   → visible
  //   - position abs|fixed  → static（收合面板脫離文件流時要拉回來，否則攤開
  //                           後會蓋在下方內容上）
  // 這樣做的好處：站方在非收合狀態下本來就有的排版宣告（自訂寬度、flex 版面）
  // 不會被我們順手洗掉，還原面積也降到最小。
  const EXPAND_DECL_PROPS = [
    'display', 'content-visibility', 'height', 'max-height',
    'width', 'max-width', 'overflow', 'visibility', 'position'
  ];
  const ZERO_LENGTH_RE = /^0(\.0+)?(px|%|em|rem|vh|vw)?$/;

  function buildExpandDecls(cs) {
    const decls = {};
    if (cs.display === 'none') decls['display'] = 'revert';
    if (cs.contentVisibility === 'hidden') decls['content-visibility'] = 'visible';
    if (ZERO_LENGTH_RE.test(cs.height)) decls['height'] = 'auto';
    if (ZERO_LENGTH_RE.test(cs.maxHeight)) decls['max-height'] = 'none';
    if (ZERO_LENGTH_RE.test(cs.width)) decls['width'] = 'auto';
    if (ZERO_LENGTH_RE.test(cs.maxWidth)) decls['max-width'] = 'none';
    if (cs.overflow === 'hidden' || cs.overflow === 'clip') decls['overflow'] = 'visible';
    if (cs.visibility === 'hidden') decls['visibility'] = 'visible';
    if (cs.position === 'absolute' || cs.position === 'fixed') decls['position'] = 'static';
    return decls;
  }
  const EXPAND_SKIP_TAGS = /^(STYLE|SCRIPT|LINK|META|TEMPLATE|HEAD|TITLE)$/;

  // 排除 <style> / <script> 內文的文字量。MediaWiki 把 TemplateStyles 的 CSS
  // 塞在 `<span class="mw-empty-elt"><style>…</style></span>` 內，用
  // textContent 直接量會把幾百字 CSS 當成「有內容」（probe 實測：某個空殼因此
  // 量到 466 字）。visibleRenderedText 也不能用——它跳過 display:none 子樹，
  // 對「還折著的內容」一律回空字串。
  function collapsedContentText(el) {
    if (!el || !el.textContent) return '';
    let out = '';
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) { out += c.textContent; continue; }
        if (c.nodeType !== 1) continue;
        if (EXPAND_SKIP_TAGS.test(c.tagName)) continue;
        walk(c);
      }
    };
    walk(el);
    return norm(out);
  }

  function expandRendersBox(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }

  // 站方折起來的內容？三種收合機制擇一 + 內容量 + 「邊界就在這顆元素上」
  function isSiteCollapsedContent(el) {
    if (!el || el.nodeType !== 1) return false;
    if (EXPAND_SKIP_TAGS.test(el.tagName)) return false;
    if (el.dataset && el.dataset.jreadHidden === '1') return false;
    if (isInPreserved(el)) return false;
    let cs;
    try { cs = window.getComputedStyle(el); } catch (_) { return false; }
    if (!cs) return false;
    const collapsed = cs.contentVisibility === 'hidden' ||
      cs.display === 'none' ||
      !expandRendersBox(el);
    if (!collapsed) return false;
    if (collapsedContentText(el).length < EXPAND_MIN_TEXT) return false;
    // 錨定 2：parent 必須有 render——收合的邊界就在這顆元素上，而不是整支
    // 祖先被藏掉（後者是站台 chrome / 別條規則的範圍，攤了也沒用還誤傷）
    return expandRendersBox(el.parentElement);
  }

  // v2.5.23：程式碼區塊外面的「固定高＋可上下捲動」框攤開。
  // react.dev 的 Sandpack 範例：div.sp-code-editor { overflow: auto; height: 406px } 裡的
  // 程式碼 2248px 高，外層 div.sp-stack 另有 max-height: 406px。閱讀模式下只看得到前
  // 406px（要在框內捲才看得到其餘）；WebKit 翻頁模式更糟——超過一頁高的捲動容器內容
  // 整塊畫不出來，留下 406px 空白（webkit-paged-probe 實測，Chromium 同頁正常）。
  // 閱讀模式的前提是「內容攤平、一路往下讀」，框中框的捲動不成立。
  // 判定（結構，不看 class）：帶字的 <pre> 自己或往上 CODE_SCROLL_CLIMB 層內，
  // overflow-y 是 auto / scroll、且內容高出可視高 CODE_SCROLL_MIN_CLIP 以上的元素。
  // 只放掉 height / max-height（overflow 不動：橫向捲動要留給長行）。放掉後仍被裁
  // ＝外層還有 max-height 壓著（flex 直欄）→ 往上最多 CODE_SCROLL_OUTER 層把
  // max-height 一併放掉，並讓該框不被 flex 壓縮。
  // 這條驗 X、不驗 Y：只處理 clean 當下已在 DOM 的區塊；overflow: hidden 的裁切
  //（設計性截斷＋「展開」鈕）不在此列，那是 hideInsideArticleClipCroppedContent 的範圍
  const CODE_SCROLL_CLIMB = 4;
  const CODE_SCROLL_OUTER = 3;
  const CODE_SCROLL_MIN_CLIP = 24;
  function expandCodeScrollBoxes(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const clipped = (el) => el.scrollHeight > el.clientHeight + CODE_SCROLL_MIN_CLIP && el.clientHeight > 0;
    // flex 一併快照：外層還壓著時會補寫 flex（見下），還原要帶得回去
    const release = (el, decls) => {
      const prev = snapshotStyles(el, Object.keys(decls).concat('flex'));
      applyImportant(el, decls);
      el.setAttribute(EXPANDED_ATTR, '1');
      addStyleResets(hidden, [{ el, prev, __expandedAttr: true }]);
    };
    for (const pre of articleEl.querySelectorAll('pre')) {
      if (pre.closest('[data-jread-hidden="1"]')) continue;
      if ((pre.textContent || '').trim().length < CODE_BLOCK_MIN_TEXT) continue;
      let box = null;
      let cur = pre;
      for (let i = 0; i <= CODE_SCROLL_CLIMB && cur && cur !== articleEl; i++, cur = cur.parentElement) {
        if (cur.getAttribute(EXPANDED_ATTR) === '1') break;
        if (!clipped(cur)) continue;
        let cs;
        try { cs = window.getComputedStyle(cur); } catch (_) { continue; }
        const oy = (cs && (cs.overflowY || String(cs.overflow || '').trim().split(/\s+/).pop())) || '';
        if (!/^(auto|scroll)$/.test(oy)) continue;
        box = cur;
        break;
      }
      if (!box) continue;
      release(box, { 'height': 'auto', 'max-height': 'none' });
      let outer = box.parentElement;
      for (let i = 0; i < CODE_SCROLL_OUTER && clipped(box) && outer && outer !== articleEl; i++, outer = outer.parentElement) {
        let ocs;
        try { ocs = window.getComputedStyle(outer); } catch (_) { continue; }
        if (!ocs || !ocs.maxHeight || ocs.maxHeight === 'none') continue;
        release(outer, { 'height': 'auto', 'max-height': 'none' });
        applyImportant(box, { 'flex': '0 0 auto' });
      }
    }
  }

  function expandCollapsedSections(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    if (typeof window === 'undefined' || !window.getComputedStyle) return;
    const expanded = [];
    const seen = new Set();
    const takeTarget = (el) => {
      if (!el || seen.has(el)) return false;
      if (!articleEl.contains(el)) return false;
      if (!isSiteCollapsedContent(el)) return false;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { return false; }
      if (!cs) return false;
      const decls = buildExpandDecls(cs);
      if (!Object.keys(decls).length) return false; // 沒有可中和的收合宣告
      seen.add(el);
      const prev = snapshotStyles(el, EXPAND_DECL_PROPS);
      applyImportant(el, decls);
      el.setAttribute(EXPANDED_ATTR, '1');
      expanded.push({ el, prev, __expandedAttr: true });
      return true;
    };

    for (const toggle of articleEl.querySelectorAll(INTERACTIVE_BTN_SEL)) {
      // 錨點：站方自己宣告「我控制的東西現在是收合的」
      if (toggle.getAttribute('aria-expanded') !== 'false') continue;
      // 錨定 3：導覽地標內不攤（文末 navbox 連結湯）
      if (toggle.closest && toggle.closest(NAV_LANDMARK_SEL)) continue;
      // 這顆 toggle 其實不會被清（媒體 button / byline chip 兩道豁免）→ 使用者
      // 仍然按得動，不需要我們代勞。與 hideInsideArticleAllButtons 對稱。
      if (buttonWrapsContentMedia(toggle)) continue;
      if (isBylineNameChip(toggle)) continue;

      let hit = false;
      // 路徑 A：aria-controls 明確指名（gov.uk「Show all updates」走這條）
      const controls = toggle.getAttribute('aria-controls');
      if (controls) {
        for (const id of controls.split(/\s+/)) {
          if (!id) continue;
          let target = null;
          try { target = document.getElementById(id); } catch (_) { /* noop */ }
          if (takeTarget(target)) hit = true;
        }
      }
      // 路徑 B：沒有 aria-controls（MediaWiki 就沒有）→ 往上 3 層找收合的兄弟
      if (!hit) {
        let node = toggle, depth = 0;
        while (node && node.parentElement && depth < EXPAND_CLIMB_LEVELS && !hit) {
          for (const sib of node.parentElement.children) {
            if (sib === node) continue;
            if (takeTarget(sib)) hit = true;
          }
          node = node.parentElement;
          depth++;
        }
      }
      if (hit) hideExpanderDecorativeLabel(toggle, hidden);
    }

    // 原生 <details>：語意最明確的收合宣告，不需要 toggle 錨點（<summary> 不在
    // INTERACTIVE_BTN_SEL 內、本來就不會被清，攤開只是把使用者要按的那一下先按
    // 掉）。同樣套 nav 地標 guard——MDN 側邊欄整排 <details> 目錄不該攤。
    for (const det of articleEl.querySelectorAll('details')) {
      if (det.open) continue;
      if (det.dataset && det.dataset.jreadHidden === '1') continue;
      if (isInPreserved(det)) continue;
      if (det.closest && det.closest(NAV_LANDMARK_SEL)) continue;
      if (collapsedContentText(det).length < EXPAND_MIN_TEXT) continue;
      det.open = true;
      det.setAttribute(EXPANDED_ATTR, '1');
      // `open` 是屬性不是樣式 → 走 hidden 陣列的專用還原分支（與 __titleClone /
      // __relocated 同一個機制），不進 __styleResets
      hidden.push({ el: det, __reopened: true });
      // v3.7.15：打開 <details> 之後，內容仍可能被站方另一層樣式壓著——Docusaurus
      // 的收合元件在 <summary> 旁包一層 `style="display:none; overflow:hidden; height:0"`
      // 的 div，用 JS 動畫控制開合，`open` 屬性管不到它（jestjs 實測：攤開後只剩
      // summary 的空框，裡面兩段內文寬 0）。直接子層若仍收合，照 takeTarget 中和
      //（同一套 isSiteCollapsedContent 判定：要有字、parent 已 render；同一套還原）。
      // 語料庫普查 182 份：攤開的 10 個 <details> 只有 jestjs 兩份有這層，其餘不受影響
      for (const child of det.children) {
        if (child.tagName === 'SUMMARY') continue;
        takeTarget(child);
      }
    }

    expandTruncatedProseTails(articleEl, expanded, seen);

    addStyleResets(hidden, expanded);
  }

  // v2.5.31：主文段落「從第 N 段起全部藏起來」＋後面一顆展開鈕（「繼續閱讀」）。
  // 關鍵評論網實證：站方 CSS `.article-less .article-body > p:nth-of-type(6) ~ * { display:none }`
  // 把第 6 段之後的每個兄弟各自藏掉，展開鈕沒有 aria-expanded / aria-controls，上面
  // 兩條路徑的錨點都抓不到；按鈕又一律會被清 → 後半段永遠讀不到。
  // 結構判準（不看 class、不看按鈕文字）：
  //   1. 同一個父層裡，前面至少 TAIL_MIN_VISIBLE_P 個看得見的 <p>（主文確實在這裡開始）
  //   2. 從第一個被藏的兄弟起，**一路到最後一個兄弟全部** display:none（尾端整段截斷，
  //      不是中間零星藏一個響應式副本）
  //   3. 被藏的尾段裡至少一個 <p> 有 EXPAND_MIN_TEXT 字以上（藏的是散文）
  //   4. 父層往上 EXPAND_CLIMB_LEVELS 層內、文件順序在父層之後，有一顆互動按鈕（展開鈕）
  // 攤開時只攤有字或有媒體的兄弟——空的廣告佔位殼維持藏著；攤開的內容照樣吃後面整套
  // hide 規則（延伸閱讀、會員招攬照清）。
  // 這條驗 X、不驗 Y：只處理 clean 當下已在 DOM、靠樣式表藏起來的尾段；站方要按了才
  // fetch 的後半段（DOM 裡根本沒有）不在範圍內
  const TAIL_MIN_VISIBLE_P = 2;
  const TAIL_MEDIA_SEL = 'img, picture, video, iframe, figure, table, pre';
  function expandTruncatedProseTails(articleEl, expanded, seen) {
    const isNone = (el) => {
      try { return window.getComputedStyle(el).display === 'none'; } catch (_) { return false; }
    };
    const parents = new Set();
    for (const p of articleEl.querySelectorAll('p')) {
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      if (!p.parentElement || parents.has(p.parentElement)) continue;
      if (!isNone(p)) continue;
      parents.add(p.parentElement);
    }
    for (const parent of parents) {
      if (!articleEl.contains(parent)) continue;
      if (!expandRendersBox(parent)) continue;
      if (isInPreserved(parent)) continue;
      if (parent.closest && parent.closest(NAV_LANDMARK_SEL)) continue;
      const kids = Array.from(parent.children).filter((c) => !EXPAND_SKIP_TAGS.test(c.tagName));
      const first = kids.findIndex((c) => isNone(c));
      if (first < 0) continue;
      const head = kids.slice(0, first);
      const tail = kids.slice(first);
      const visibleP = head.filter((c) => c.tagName === 'P' && collapsedContentText(c).length >= EXPAND_MIN_TEXT);
      if (visibleP.length < TAIL_MIN_VISIBLE_P) continue;
      if (!tail.every(isNone)) continue;
      const tailProse = tail.some((c) => c.tagName === 'P' &&
        !(c.dataset && c.dataset.jreadHidden === '1') &&
        collapsedContentText(c).length >= EXPAND_MIN_TEXT);
      if (!tailProse) continue;
      // 錨定：父層之後有一顆展開鈕
      let hasBtn = false;
      let anc = parent.parentElement;
      // 只在主文範圍內找（爬出 articleEl 會撿到頁面其他區塊的按鈕）
      for (let i = 0; i < EXPAND_CLIMB_LEVELS && anc && articleEl.contains(anc) && !hasBtn; i++, anc = anc.parentElement) {
        for (const b of anc.querySelectorAll(INTERACTIVE_BTN_SEL)) {
          if (parent.contains(b)) continue;
          if (parent.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) { hasBtn = true; break; }
        }
      }
      if (!hasBtn) continue;
      for (const c of tail) {
        if (seen.has(c)) continue;
        if (c.dataset && c.dataset.jreadHidden === '1') continue;
        if (!collapsedContentText(c) && !(c.querySelector && c.querySelector(TAIL_MEDIA_SEL))) continue;
        let cs;
        try { cs = window.getComputedStyle(c); } catch (_) { continue; }
        const decls = buildExpandDecls(cs);
        if (!Object.keys(decls).length) continue;
        seen.add(c);
        const prev = snapshotStyles(c, EXPAND_DECL_PROPS);
        applyImportant(c, decls);
        c.setAttribute(EXPANDED_ATTR, '1');
        expanded.push({ el: c, prev, __expandedAttr: true });
      }
    }
  }

  // 攤開之後，原本用來招喚展開鈕的那行標籤（「看更多」/「ดูเพิ่ม」/「See more」）
  // 就成了純裝飾字——它標注的東西現在整份攤在下面。清掉。
  //
  // 為什麼不留：留著會變成內容正上方一行沒有意義的短字，而且它的語意本來就是
  // 「按這裡看更多」——按鈕已經被清了，這句話指向不存在的動作。
  //
  // guard（避免把真的段落標題當裝飾字砍掉）：只清「短、無連結、無 <time>、
  // 無媒體、且不含 heading」的分支。無障礙規範要求 accordion 的標題文字放在
  // toggle 控制項**自己**身上，所以「不是 toggle、又短又無語意元素」的旁支
  // 幾乎只剩展開提示字這一種。含 heading 的分支（真的段落標題）一律放行。
  function hideExpanderDecorativeLabel(toggle, hidden) {
    const unit = toggle.parentElement;
    if (!unit) return;
    for (const branch of unit.children) {
      if (branch === toggle) continue;
      if (branch.dataset && branch.dataset.jreadHidden === '1') continue;
      if (branch.getAttribute && branch.getAttribute(EXPANDED_ATTR) === '1') continue;
      if (branch.querySelector && branch.querySelector('[' + EXPANDED_ATTR + '="1"]')) continue;
      const text = collapsedContentText(branch);
      // 2026-10-07 review A-06：門檻改 CJK 權重（raw 40 按拉丁校準，中文 accordion
      // 摘要 20–40 字整句落網；v1.8.9 翻譯後章節標題全落網是同一把尺）
      if (!text || NS.cjkWeightedLen(text) > ORPHAN_LABEL_MAX_CHARS) continue;
      if (ORPHAN_LABEL_SENTENCE_END_RE.test(text)) continue;
      if (ORPHAN_LABEL_HEADING_TAGS.has(branch.tagName)) continue;
      if (branch.querySelector && branch.querySelector('h1, h2, h3, h4, h5, h6, a[href], time, img, picture, video, iframe, svg')) continue;
      hide(branch, hidden);
    }
  }

  // ---- v1.7.61：內容被清光、只剩一行短 label 的孤兒殼 ----------------------
  // 症狀（CNBC 實證）：主文開頭殘留孤零零一行「In this article」，底下的股票
  // 代號 ticker widget 已被清掉。
  //
  // 根因（probe 阻斷報價 API 重現該輪狀態後量到的子樹）：
  //   DIV.RelatedQuotes-relatedQuotes            ← 殼，仍可見
  //     DIV.quotesContainer
  //       DIV.titleAndTime → P "In this article" ← label 分支，殘留
  //       UL.list          → hid=true            ← 內容分支，已被清空
  //     DIV.cfaButtonContainer → BUTTON hid=true  ← CTA 分支，已被清空
  // label 自己不是雜訊關鍵字、也不空，既有的 empty-wrapper collapse（要求
  // renderText 為空）與 keyword 軌都接不住 → 孤兒殘留。
  //
  // 通則：一個容器若「至少一支直接子分支被我們清空」+「剩下的可見文字只有一段
  // 短 label」+「沒有未隱藏的內容媒體」，那段 label 已失去它在標注的東西 →
  // 整個容器 hide。關鍵是「被我們清空的」這個訊號：容器原本有內容、是 JRead
  // 拿掉的，不是原本就只有這行字（那種是正常的短段落，不可動）。
  //
  // 刻意收窄的範圍（這條驗 X、不驗 Y）：
  //   - label 是 h1–h6 時不套用。章節標題的正文段落常是容器的**兄弟**而非子孫，
  //     容器內只剩一支廣告分支被清空時會誤判成孤兒 → 砍掉真的章節標題。
  //   - 含 <time> 或可見連結時不套用。作者/日期 meta 列的結構與孤兒殼幾乎相同
  //     （短文字 + 被清空的分享按鈕分支），誤殺會重演 v1.0.16 byline 消失。
  //     byline 標記（styler 的 data-jread-byline）在 cleaner 階段還沒設，
  //     只能用 <time> / 連結這類 cleaner 階段就看得到的結構訊號代替。
  //   - 句末有句號的不套用——那是句子不是 label。
  //   - 只驗「殼與 label 都在同一容器內」。label 與被清空內容分屬不同容器
  //     （更上層才是共同祖先，且該祖先還有其他正文）時逃得出本檢查。
  const ORPHAN_LABEL_MAX_CHARS = 40; // CJK 權重單位（NS.cjkWeightedLen），2026-10-07 review A-06 起
  const ORPHAN_LABEL_SENTENCE_END_RE = /[.!?。！？]$/;
  // 提示句形態的招攬語（見 collapseOrphanLabelShells promptMode）
  const ORPHAN_PROMPT_CTA_RE = /\b(follow|subscribe|sign\s+up|email\s+updates|newsletter|add\s+to\s+(your\s+)?(feed|watchlist|list)|see\s+more\s+like\s+this|get\s+(the\s+)?latest)\b|追蹤|訂閱|加入.{0,8}(清單|追蹤|收藏)|接收.{0,6}(通知|更新)/i;
  // 被清空分支是否為「>= 2 個互動元件全在我們 hide 的子樹內」的 cluster
  function orphanShellHasHiddenInteractiveCluster(el) {
    let n = 0;
    for (const kid of el.children) {
      if (hasVisibleRenderedText(kid)) continue; // 2026-10-07 review A-16
      for (const it of kid.querySelectorAll('button, [role="button"], a[href]')) {
        if (it.closest('[data-jread-hidden="1"]')) n += 1;
        if (n >= 2) return true;
      }
    }
    return false;
  }
  const ORPHAN_LABEL_HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

  // el 是連結，且它裡面被我們藏掉的元素都不帶字（圖片、圖示、空殼）
  function linkLostOnlyImages(el) {
    if (!el || el.tagName !== 'A' || !el.hasAttribute('href')) return false;
    const gone = el.querySelectorAll('[data-jread-hidden="1"]');
    if (!gone.length) return false;
    for (const h of gone) { if (norm(h.textContent || '')) return false; }
    return true;
  }

  // v2.5.56：主文裡「值被藏掉的標籤」裸文字節點。Trigger：telefoncek 原文文末
  // 「Kategorije: <i>分類連結…</i> <br> Ključne besede: <i>標籤連結…</i>」——原文頁主文
  // 容器包含 <article> 與後面這列，<i> 裡的分類／標籤連結被藏後，「Kategorije:」
  // 「Ključne besede:」兩段裸文字留在卡片裡（v2.5.40 的 blankAncestorStrayText 只處理
  // 主文的祖先層，翻譯後那頁才是那種）。文字節點沒有 display 可設，清空內容、原文記進
  // hidden.__phantomText（同一個還原契約）。
  // 全部成立才清：文字節點以冒號收尾、去掉冒號後 1–30 字（標籤，不是句子）；它後面
  // （跳過空白文字與 <br>）的第一個元素已被藏、而且那個元素有字（標籤的值整個不見了）
  const ORPHAN_LABEL_TEXT_MAX = 30;
  function blankOrphanLabelTextNodes(articleEl, hidden) {
    const doc = articleEl.ownerDocument;
    const walker = doc.createTreeWalker(articleEl, 4 /* SHOW_TEXT */);
    const snaps = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = norm(n.nodeValue || '');
      if (!/[:：]$/.test(t)) continue;
      const label = t.replace(/[:：]$/, '').trim();
      if (!label || label.length > ORPHAN_LABEL_TEXT_MAX) continue;
      const host = n.parentElement;
      if (!host || host.closest('[data-jread-hidden="1"]')) continue;
      let nx = n.nextSibling;
      while (nx && ((nx.nodeType === 3 && !norm(nx.nodeValue || '')) || (nx.nodeType === 1 && nx.tagName === 'BR'))) nx = nx.nextSibling;
      if (!nx || nx.nodeType !== 1) continue;
      if (!(nx.dataset && nx.dataset.jreadHidden === '1')) continue;
      if (!norm(nx.textContent || '')) continue;
      snaps.push({ node: n, orig: n.nodeValue });
    }
    for (const sn of snaps) sn.node.nodeValue = '';
    if (snaps.length) hidden.__phantomText = (hidden.__phantomText || []).concat(snaps);
  }

  // v2.5.56：文末外站橫幅圖。Trigger：wealth 文末免責聲明後一張 1200×300 推廣圖
  //（`<figure><a href="外站短網址"><img alt=""></a></figure>`，翻頁模式第 3 頁整頁只有它）。
  // 全部成立才藏：連結指向外站（品牌段與本站不同）、連結裡只有一張圖、沒有字、alt 空白；
  // 圖寬 ≥ 300、寬高比 ≥ 3（橫幅，不是照片）；它後面整篇已經沒有看得到的內文（加權 < 20，
  // 位置＝文末）。藏「只包著這條連結、沒有別的字」的最外層包裝（到主文為止）
  function isCrossHostNewTabLink(a, u) {
    const bare = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
    return (a.getAttribute('target') || '').toLowerCase() === '_blank' && bare(u.hostname) !== bare(location.hostname);
  }
  const TAIL_BANNER_MIN_W = 300;
  const TAIL_BANNER_MIN_RATIO = 3;
  function hideTailExternalBannerImages(articleEl, hidden) {
    const doc = articleEl.ownerDocument;
    for (const a of articleEl.querySelectorAll('a[href]')) {
      if (a.closest('[data-jread-hidden="1"]')) continue;
      if (norm(a.textContent || '')) continue;
      const imgs = a.querySelectorAll('img');
      if (imgs.length !== 1) continue;
      const img = imgs[0];
      if (norm(img.getAttribute('alt') || '')) continue;
      let u;
      try { u = new URL(a.getAttribute('href') || '', location.href); } catch (_) { continue; }
      if (!/^https?:$/.test(u.protocol)) continue;
      // 同站判斷只住 urlIsSameSiteArticle 一份（review A-09）。
      // v3.28.9（Jimmy 2026-12-26 裁定修）：同品牌但「另一個主機、開新分頁」的連結照樣算推廣。
      // Trigger：news.ebc.net.tw 文末活動橫幅 `<p><a href="https://es.ebc.net.tw/url/2309" target="_blank">
      // <img 678×212></a></p>`——站方自己子網域的轉址被品牌比對當成站內文章連結。內文圖連到自家
      // 另一個主機的非圖檔網址、又開新分頁、又是文末無字無 alt 的橫幅比例，語料庫 195 頁只有這一張
      if (isSameSiteArticleLink(a) && !isCrossHostNewTabLink(a, u)) continue;
      // v3.28.5（review 2026-12-26 R2-01）：「外站」要正面成立。上一行回 false 有三種情況——真的外站、
      // 本頁自連結（`<a href="#">` 包圖的燈箱寫法）、圖檔主機（Substack 的圖連到 substackcdn、Blogger
      // 連到 googleusercontent、自架站的圖床）——後兩種是「看原圖」連結，不是推廣。文末的寬幅內容圖
      //（全景照、時間軸、寬幅圖表）包在這種連結裡會被當橫幅廣告藏掉
      if (isSamePageUrl(u)) continue;
      if (IMG_URL_RE.test(u.pathname) || IMG_URL_RE.test(a.getAttribute('href') || '') || /\/image\/(?:upload|fetch)\//.test(u.pathname)) continue;
      let w = 0, h = 0;
      try { const r = img.getBoundingClientRect(); w = r.width; h = r.height; } catch (_) { /* noop */ }
      if (!(w > 0 && h > 0)) { w = img.naturalWidth || parseFloat(img.getAttribute('width')) || 0; h = img.naturalHeight || parseFloat(img.getAttribute('height')) || 0; }
      if (!(w >= TAIL_BANNER_MIN_W && h > 0 && w / h >= TAIL_BANNER_MIN_RATIO)) continue;
      let target = a;
      while (target.parentElement && target.parentElement !== articleEl && articleEl.contains(target.parentElement) &&
             !norm(target.parentElement.textContent || '') && target.parentElement.querySelectorAll('img').length === 1) {
        target = target.parentElement;
      }
      // 位置：後面沒有看得到的內文
      const walker = doc.createTreeWalker(articleEl, 4 /* SHOW_TEXT */);
      let after = 0;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!(target.compareDocumentPosition(n) & 4 /* FOLLOWING */) || target.contains(n)) continue;
        const pe = n.parentElement;
        if (!pe || pe.closest('[data-jread-hidden="1"], script, style, noscript, template')) continue;
        after += NS.cjkWeightedLen(norm(n.nodeValue || ''));
        if (after >= 20) break;
      }
      if (after >= 20) continue;
      hide(target, hidden);
      markHiddenWhy(target, 'tail-banner');
    }
  }

  // v2.5.56：疊在內容圖上的小圖示（站方 absolute 定位的放大鏡、播放角標這類）。
  // Trigger：wikiHow 摘要大圖下的放大鏡 `img.presteps_mag_icon`——站方 CSS 把 30px 的
  // 圖示 absolute 疊在大圖左下角；閱讀模式把版面拉回 flow 後它自己佔一行。
  // 全部成立才藏：<img> 站方 computed position 是 absolute / fixed、兩維都 ≤ 48px、alt 空白；
  // 同一個連結（或 figure）裡另有寬 ≥ 200 的圖片（它疊的就是那張）。圖示不是內容、
  // 點擊放大由 JRead 自己的圖片預覽處理
  const OVERLAY_ICON_MAX = 48;
  function hideOverlayIconsOnContentImages(articleEl, hidden) {
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.closest('[data-jread-hidden="1"]')) continue;
      if (norm(img.getAttribute('alt') || '')) continue;
      const host = img.closest('a, figure');
      if (!host || !articleEl.contains(host)) continue;
      let cs, r;
      try { cs = window.getComputedStyle(img); r = img.getBoundingClientRect(); } catch (_) { continue; }
      if (!cs || (cs.position !== 'absolute' && cs.position !== 'fixed')) continue;
      if (!(r.width > 0 && r.height > 0) || r.width > OVERLAY_ICON_MAX || r.height > OVERLAY_ICON_MAX) continue;
      let big = false;
      for (const o of host.querySelectorAll('img')) {
        if (o === img) continue;
        let or;
        try { or = o.getBoundingClientRect(); } catch (_) { continue; }
        if (or && or.width >= 200) { big = true; break; }
      }
      if (!big) continue;
      hide(img, hidden);
    }
  }

  // v2.5.56：播放器上疊的片長角標。Trigger：he 維基文中影片（`span.mw-tmh-player` 裡
  // <video> ＋ absolute 的 `span.mw-tmh-duration`「0:11」）——影片留著，片長角標的定位
  // 基準在閱讀模式跑掉，飛到卡片最底下、孤立一個「0:11」（430 寬疊在文字上）。片長是播放器
  // UI，不是內容。全部成立才藏：看得到的 <video> / <audio> 往上 2 層內的外殼裡，某個葉節點的
  // 字整個是片長（VTHUMB_DURATION_RE，與 v2.5.35 影片殘骸同一把尺）；藏的是它（或往上到外殼
  // 之前）最近一層站方 absolute / fixed 的元素，不含媒體本身
  function hidePlayerDurationBadges(articleEl, hidden) {
    for (const m of articleEl.querySelectorAll('video, audio')) {
      if (m.closest('[data-jread-hidden="1"]')) continue;
      const durLeaves = (el) => Array.from(el.querySelectorAll('span, div, time, small, b'))
        .filter((x) => !x.children.length && VTHUMB_DURATION_RE.test(norm(x.textContent || '')));
      let shell = m.parentElement;
      if (shell && shell !== articleEl && !durLeaves(shell).length && shell.parentElement && shell.parentElement !== articleEl) shell = shell.parentElement;
      if (shell && shell.querySelectorAll('video, audio').length > 1) continue;
      if (!shell || shell === articleEl) continue;
      for (const leaf of durLeaves(shell)) {
        if (leaf.closest('[data-jread-hidden="1"]')) continue;
        let tgt = null;
        for (let c = leaf; c && c !== shell; c = c.parentElement) {
          if (c.contains(m)) break;
          let cs;
          try { cs = window.getComputedStyle(c); } catch (_) { cs = null; }
          if (cs && (cs.position === 'absolute' || cs.position === 'fixed')) { tgt = c; }
        }
        if (tgt) hide(tgt, hidden);
      }
    }
  }

  function collapseOrphanLabelShells(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const el of _getArticleAllElements(articleEl)) {
      if (orphanLabelShellShouldHide(el, articleEl)) hide(el, hidden);
    }
  }

  // 2026-10-07 review A-05 / A-06：動態側——晚注入的「提示句 + chip 列」widget
  // （theverge 文末「Follow topics and authors…」+ 追蹤 chip，React 在 clean 之後才
  // mount）：chip 被 checkDynamicNoise 的 button 規則逐顆清掉後，提示句孤零零留下。
  // 從注入點往上最多 3 層、每層套同一份判定（單一資料源）；命中即停。
  const ORPHAN_DYN_CLIMB_LEVELS = 3;
  function collapseOrphanLabelShellFrom(articleEl, node, hidden) {
    let cur = node, depth = 0;
    while (cur && cur !== articleEl && articleEl.contains(cur) && depth < ORPHAN_DYN_CLIMB_LEVELS) {
      if (orphanLabelShellShouldHide(cur, articleEl)) { hide(cur, hidden); return true; }
      cur = cur.parentElement;
      depth += 1;
    }
    return false;
  }

  // 清單成員判定（見 orphanLabelShellShouldHide 的 v2.5.22 註解）：el 是 <li>，且同一個
  // 父層有 >= ORPHAN_LIST_MIN_ITEMS 個帶可見文字的 <li>
  const ORPHAN_LIST_MIN_ITEMS = 3;
  function orphanShellIsListMember(el) {
    if (!el || el.tagName !== 'LI' || !el.parentElement) return false;
    let n = 0;
    for (const sib of el.parentElement.children) {
      if (sib.tagName !== 'LI') continue;
      if (hasVisibleRenderedText(sib)) n += 1;
      if (n >= ORPHAN_LIST_MIN_ITEMS) return true;
    }
    return false;
  }

  function orphanLabelShellShouldHide(el, articleEl) {
    {
      if (el === articleEl) return false;
      if (isInPreserved(el)) return false;
      if (el.dataset && el.dataset.jreadHidden === '1') return false;
      if (el.ownerSVGElement) return false;
      if (el.shadowRoot) return false;
      // v1.8.9：heading 子樹一律不套用。本規則原本宣告「label 是 h1–h6 時不
      // 套用」，但實作只擋到「子分支是 heading」那條 path，漏了「容器自己就是
      // heading（或在 heading 內）」——章節標題本來就是一段短文字，一旦標題內
      // 有任何被我們清空的分支就百分之百命中本規則。
      // chinatalk.media（Substack 通用結構）實證：
      //   <h1 class="header-anchor-post">
      //     <span>章節標題文字<button 錨點連結鈕></button></span>  ← label 分支
      //     <div class="header-anchor-parent">…</div>              ← 錨點殼，被清空
      //   </h1>
      // 六個章節標題被清掉三個；翻譯成中文後標題字數全部掉到 40 字以下 → 只剩
      // 句末有問號的那個活著（Jimmy 2026-09-03 回報）。heading 內的孤兒 label
      // 收掉本來也沒有價值——標題自己就是 label。
      if (el.closest && el.closest('h1, h2, h3, h4, h5, h6')) return false;
      // 需要「label 分支」與「被清空分支」兩支才成立
      if (el.children.length < 2) return false;
      // v2.2.20：作者連結不是孤兒標籤（404media：`<a href="/author/x"><img 頭像>
      // <span>名字</span></a>`，頭像被 byline 規則藏掉後「文字 + 空分支」形狀命中，
      // 作者名連坐消失）
      if (isAuthorProfileAnchor(el)) return false;
      // v2.5.29：連結裡被我們藏掉的只有圖（頭像、圖示）→ 剩下的字就是這條連結完整的
      // 文字，不是「標注的東西被清掉」的標籤。qiita 作者列的所屬組織連結
      // `<a href="/organizations/x"><img 圖示><span>組織名</span></a>`：圖示被藏掉後組織名
      // 連坐消失，作者列只剩「@帳號 in」半句
      if (linkLostOnlyImages(el)) return false;
      // 同一個 chip 的外層（hover-card 被藏掉後也是「文字 + 空分支」）
      if (Array.from(el.querySelectorAll('[role="button"]')).some(isBylineNameChip)) return false;
      // v2.5.40：chip 的內層也一樣——作者名旁的追蹤圖示被 hideInsideArticleCtaIcons 藏掉後，
      // 包著「圖示殼＋名字」的那層 span 變成「文字＋空分支」，作者名連坐消失（theverge 語料庫）
      {
        const chip = el.closest && el.closest('[role="button"], a[type="button"]');
        if (chip && chip !== el && isBylineNameChip(chip)) return false;
      }
      // v2.5.22：清單項目不是孤兒標籤。孤兒標籤的前提是「一段 label 標注一塊被我們清掉
      // 的內容」；同一個清單裡 >= 3 個各自帶文字的項目是一份清單，每項旁邊被清掉的是
      // 它自己的附屬小工具（說明浮層、勾選框），項目文字仍是內容。
      // plos 實證（Jimmy 2026-11-18 語料庫審查「作者不見」）：`<ul id="author-list">` 每個
      // <li> 是「作者名 + 所屬機構浮層」，浮層被 absolute overlay 規則清掉後 12 位作者
      // 逐一命中本規則、整份作者清單消失；thewoksoflife 食譜材料清單（每項一個被清掉的
      // 勾選框）同形、材料整組不見（語料庫普查 168 頁只有這兩站命中）。
      if (orphanShellIsListMember(el)) return false;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0 || rect.width <= 0) return false;
      const text = visibleRenderedText(el).trim().replace(/\s+/g, ' ');
      if (!text) return false; // 全空 → 交給 collapseEmptyWrappersAfterClean
      // 2026-10-07 review A-06：raw 40 → CJK 權重 40（與 hideExpanderDecorativeLabel 同一把尺）
      // 第二種形態（A-05 修法暴露，theverge 文末實證）：「提示句 + 被我們清掉的
      // 互動 chip 列」——<div><span>Follow topics and authors from this story to see more…
      // and to receive email updates.</span><ul>追蹤 chip ×N</ul></div>。提示句超過
      // 40 權重、又以句號收尾，兩道 label 閘都過不了；但它是 chip 列的說明文字，
      // chip 全清之後只剩一句招攬。判定要三件事同時成立才放寬：提示句 <= 200 字、
      // 文字帶追蹤 / 訂閱 / 加入類招攬語（ORPHAN_PROMPT_CTA_RE）、被清空分支是
      // >= 2 個互動元件（button / role=button / a[href]）全在 hidden 內的 cluster。
      // 「正文末段 + 被清掉的分享鈕列」同結構但正文不帶招攬語、也多半有 <p>，不命中。
      const promptMode = NS.cjkWeightedLen(text) > ORPHAN_LABEL_MAX_CHARS ||
        ORPHAN_LABEL_SENTENCE_END_RE.test(text);
      if (promptMode) {
        if (text.length > BYLINE_MAX_TEXT_LEN) return false;
        if (!ORPHAN_PROMPT_CTA_RE.test(foldZhVariants(text))) return false;
        // 只認仍可見的 <p>——chip 的作者 popover（已被我們 hide）裡也有 <p>（theverge
        // 「Posts from this author will be…」），不構成「這塊是正文」證據
        let visibleP = false;
        for (const pEl of el.querySelectorAll('p')) {
          if (!(pEl.closest && pEl.closest('[data-jread-hidden="1"]'))) { visibleP = true; break; }
        }
        if (visibleP) return false;
        if (!orphanShellHasHiddenInteractiveCluster(el)) return false;
      }
      if (hasUnhiddenContentMedia(el)) return false;
      // v2.2.17：程式碼塊 / 資料表是內容、不是 label（jest 實證：Docusaurus 程式碼
      // 分頁＝分頁按鈕列 + <pre> 面板；按鈕被「所有 button 無條件清」藏掉後，一行
      // `npm install --save-dev jest` 被當孤兒 label、安裝指令整組消失）。與
      // narrow / 空殼 / sidebar 共用同一個 guard（單一資料源）。
      if (hasCodeOrDataTableContent(el)) return false;
      if (orphanLabelHasProtectedMeta(el)) return false;
      // 兩支分支各自存在？label 分支 = 有可見文字的直接子；清空分支 = 無可見
      // 文字、且自身或子孫帶 jreadHidden 標記的直接子。
      let labelBranch = false, emptiedBranch = false;
      for (const kid of el.children) {
        if (hasVisibleRenderedText(kid)) { // 2026-10-07 review A-16
          if (ORPHAN_LABEL_HEADING_TAGS.has(kid.tagName.toUpperCase())) { labelBranch = false; break; }
          if (kid.querySelector && kid.querySelector('h1, h2, h3, h4, h5, h6')) { labelBranch = false; break; }
          labelBranch = true;
          continue;
        }
        if ((kid.dataset && kid.dataset.jreadHidden === '1') ||
            (kid.querySelector && kid.querySelector('[data-jread-hidden="1"]'))) {
          emptiedBranch = true;
        }
      }
      if (!labelBranch || !emptiedBranch) return false;
      return true;
    }
  }

  // 孤兒 label 判定的保護訊號：容器內有 <time>（日期 meta）或任何可見連結
  // （作者連結 / 分類 chip / 真的還連得出去的內容）→ 不是純標籤，不可 collapse。
  //
  // 「可見」必須用 rendered rect 判，不可只看 visibleRenderedText——後者從該
  // 節點往下走、看不到**祖先**已被 hide（CNBC 實案：ticker 的 <a>NVDA</a> 在
  // 已 hide 的 <ul> 內，文字軌照樣回 "NVDA"、整條規則被自己的 guard 擋死）。
  function orphanLabelIsRendered(node) {
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    return hasVisibleRenderedText(node); // 2026-10-07 review A-16
  }
  function orphanLabelHasProtectedMeta(el) {
    for (const a of el.querySelectorAll('a[href]')) {
      if (orphanLabelIsRendered(a)) return true;
    }
    // 2026-10-07 review A-06：<time> 之外補純文字 byline 訊號（見 blockIsBylineOrTitleMeta）
    return blockIsBylineOrTitleMeta(el);
  }

  // 2026-10-07 review A-05 / A-06：「這塊是 byline / 標題 meta、不是殘殼」的共用判定
  // ——hideEmptiedFlexColumns（flex 殘殼欄）與 collapseOrphanLabelShells（孤兒 label
  // 殼）兩條「內容被我們清空後只剩短文字」的規則，結構上跟「作者 + 日期 + 已清分享
  // 鈕」的 byline 列幾乎相同，此前各自只認 <time> / 可見連結，純文字 byline（台灣站
  // 慣例：日期是純文字 <span>、作者名不是連結——v0.8.48 實證）與帶 <time> 的 rail
  // 都會被整塊收掉（theverge 文首「by 作者 + <time> + 留言數」rail probe 實證由
  // hideEmptiedFlexColumns 砍掉、作者與日期一起消失）。
  // 訊號與 sidebar 條件 A / D、narrowPromotedSiblings 同源（單一資料源）：
  //   - 可見渲染的 <time>
  //   - 可見文字 <= BYLINE_MAX_TEXT_LEN 且命中 BYLINE_TEXT_RE / RELATIVE_TIME_RE
  //   - 可見文字 <= BYLINE_MAX_TEXT_LEN 且含作者個人頁連結（clusterContainsAuthorProfileLink）
  //   - 子樹含 canonical 標題文字（subtreeHasCanonicalTitleText；canonical 可由呼叫端傳入）
  // 用 visibleRenderedText 而非 textContent：rail 內常有已被我們 hide 的 popover /
  // 分享鈕文字（theverge 作者 popover 300+ 字），raw textContent 會把 byline 推過
  // 長度門檻、guard 形同虛設。
  function blockIsBylineOrTitleMeta(el, canonical) {
    if (!el || !el.querySelectorAll) return false;
    for (const t of el.querySelectorAll('time')) {
      if (orphanLabelIsRendered(t)) return true;
    }
    const text = norm(visibleRenderedText(el));
    if (text.length > 0 && text.length <= BYLINE_MAX_TEXT_LEN) {
      if (bylineTextProtects(text) || foldZhVariants(text).match(RELATIVE_TIME_RE)) return true;
      if (clusterContainsAuthorProfileLink(el, true)) return true; // 只認仍可見的作者連結
    }
    const canon = (canonical === undefined) ? getCanonicalTitleText() : canonical;
    if (canon && subtreeHasCanonicalTitleText(el, canon)) return true;
    return false;
  }

  const WRAPPER_SPACING_CAP = 16;
  const WRAPPER_SPACING_TAGS = new Set(['DIV', 'SECTION', 'ASIDE', 'NAV', 'HEADER', 'FOOTER']);
  const WRAPPER_SPACING_PROPS = ['margin-top', 'margin-bottom', 'padding-top', 'padding-bottom'];

  function capWrapperSpacing(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    if (typeof window === 'undefined' || !window.getComputedStyle) return;
    const capped = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (el === articleEl) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (!WRAPPER_SPACING_TAGS.has(el.tagName)) continue;
      if (isInPreserved(el)) continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs || cs.display === 'none') continue;
      let needsCap = false;
      for (const prop of WRAPPER_SPACING_PROPS) {
        if ((parseFloat(cs.getPropertyValue(prop)) || 0) > WRAPPER_SPACING_CAP) {
          needsCap = true; break;
        }
      }
      if (!needsCap) continue;
      // v0.8.45：aspect spacer guard（v0.7.181 同款結構判定）。JW Player
      // `.jw-aspect` 用 padding-top 撐 player 佔位（ms.now 實測 540px 被
      // cap 成 16px → player 塌、JW 以負 margin 把 video 置中於塌掉的容
      // 器、video 突出蓋住 dek + 流空間錯位出 245px 假空白）。通則：parent
      // 含 video / iframe sibling 的 wrapper 是 player layout 輔助元素，
      // 其大 padding 是媒體佔位、不是裝飾留白，不 cap。
      if (siblingHasMediaEmbed(el)) continue;
      // v2.5.53：還沒載入的媒體槽，內距是圖的比例預留、不是留白（cap 成 16px 會在圖下
      // 多一條空白；不 cap 時 styler 的圖說上方包裝殼規則會處理）
      if (isPendingCaptionedMediaSlot(el)) continue;
      // v2.5.8：embed 就在殼裡面（absolute 填滿 padding box）時，padding 是比例盒、
      // 不 cap；margin 仍是殼外的留白、照舊 cap。
      const ratioBox = paddingBoxHoldsAbsoluteEmbed(el);
      const decls = {};
      for (const prop of WRAPPER_SPACING_PROPS) {
        if (ratioBox && prop.indexOf('padding-') === 0) continue;
        if ((parseFloat(cs.getPropertyValue(prop)) || 0) > WRAPPER_SPACING_CAP) {
          decls[prop] = WRAPPER_SPACING_CAP + 'px';
        }
      }
      if (!Object.keys(decls).length) continue;
      const prev = snapshotStyles(el, WRAPPER_SPACING_PROPS);
      applyImportant(el, decls);
      capped.push({ el, prev });
    }
    addStyleResets(hidden, capped);
  }

  // ---- figure / picture 容器強制 block（v0.7.24 ttv.com.tw 修法）----------
  //
  // 場景：ttv 主圖包在 `<figure class="cover img"><figure><img></figure></figure>`
  // 雙層 figure，外層 class 含 flex layout CSS（`display: flex`）。child 是
  // 單一 `<figure>`、沒 `flex: 1`，shrink-to-fit 被壓扁 → rect 0×0、img 跟
  // 著 0×0 → 主圖消失。
  //
  // 通則依據：`<figure>` / `<picture>` 在 HTML5 spec 的 UA 預設 display 是
  // `block`。原站把它改成 `flex` / `grid` / `inline-*` 是站點 custom layout
  // 需求（如左右並排圖說 / 多欄 gallery）——但 reader mode 脫離原站上下文後
  // 這些 custom layout 常失效（因 ancestor 的 layout reset），留下 shrink
  // 陷阱。強制回歸 HTML5 預設 block 安全且符合「貼近原站語意」哲學。
  //
  // 為何不在 styler 加 `display: block`：styler 視為動不得、需 Jimmy 授權；
  // 放 cleaner 用 inline !important + restore 機制跟 v0.6.13 的
  // resetMediaPlaceholderPadding 同層級。
  //
  // v0.7.146 hero shrink 修法（Jimmy 2026-05-20 回報 GQ Taiwan
  // omega-swatch-moonwatch「主圖變超小一個」）：原本只改 display 不動寬度。
  // 但對 `display: grid` 或 `display: flex` 容器，其撐住 width 的機制是
  // **grid template / flex layout 邏輯本身**——一旦 display 改 block，這些
  // 撐力消失，element shrink-to-fit content。GQ hero figure 原本 display:
  // grid 用 grid-template-columns 撐 width=1152，cleaner 把 display 改
  // block 後 grid-template-columns 變失效屬性（block element 忽略 grid-*），
  // figure 從 1152 縮成 62（fit picture intrinsic min-width）。
  //
  // 修法：對 grid/inline-grid/flex/inline-flex 改 block 時，**同時**設
  // `width: 100%` + 清 `grid-template-columns/rows`——把「grid/flex 撐寬」
  // 換成「block + width:100% 撐寬」，整體寬度行為連續。對 inline /
  // inline-block 改 block 不需動 width（block 默認 fill parent），維持原本
  // 最小介入。與 `collapseInnerGridFlex`的 INNER_GRID_DECLS
  // 同 pattern：display:block + width:100% + 清 grid-template + 清 margin
  // —— 但 collapseInnerGridFlex 因 isInPreserved skip 掉 figure / picture，
  // 兩條互補不重疊（collapseInnerGridFlex 處理 articleEl 內非媒體 grid 容器、
  // 本條處理媒體 figure/picture 容器）。
  const MEDIA_CONTAINER_PROPS = ['display', 'width', 'max-width', 'grid-template-columns', 'grid-template-rows', 'margin-left', 'margin-right'];
  // 對 grid/flex 容器（含 inline-）shrink 場景使用——同步設 width:100% +
  // 清 grid-template + 清 margin（避免 collapse 後殘留 stylesheet `margin: auto`
  // 造成水平置中偏移）。
  const MEDIA_CONTAINER_DECLS_GRID_FLEX = {
    'display': 'block',
    'width': '100%',
    'max-width': 'none',
    'grid-template-columns': 'none',
    'grid-template-rows': 'none',
    'margin-left': '0',
    'margin-right': '0'
  };
  // inline / inline-block → block：純改 display，不動 width（block 默認 fill）
  const MEDIA_CONTAINER_DECLS_INLINE = { 'display': 'block' };

  function forceMediaContainerBlock(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const resets = [];
    const candidates = articleEl.querySelectorAll('figure, picture');
    for (const el of candidates) {
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      const d = cs.display;
      // 只改 flex / grid / inline-*（非預設 block 行為）；原本就 block
      // 或 table / list-item 等其他 layout 不動
      if (d === 'block' || d === 'none') continue;
      if (!/^(flex|inline-flex|grid|inline-grid|inline-block|inline)$/.test(d)) continue;
      resets.push({ el, prev: snapshotStyles(el, MEDIA_CONTAINER_PROPS) });
      // grid/flex 容器需同步設 width:100%（grid/flex 撐寬機制因 display
      // 改變消失、需 block 撐寬接手）；inline/inline-block 不需要
      const isGridFlex = /^(flex|inline-flex|grid|inline-grid)$/.test(d);
      applyImportant(el, isGridFlex ? MEDIA_CONTAINER_DECLS_GRID_FLEX : MEDIA_CONTAINER_DECLS_INLINE);
    }
    // v1.9.7：figure 內包住媒體的 inline-block / inline-flex / inline-grid 殼 → block。
    // 場景（cuphistory AMP，Jimmy 2026-09-11「圖片要置中」）：`figure > amp-img
    // {display:inline-block}` 殼寬 shrink-to-fit 到圖寬（351px），styler 對 figure 內
    // 含圖 wrapper 的 `margin: auto` 置中規則對 inline-level 元素無效 → 圖整張靠左。
    // 轉 block 後殼撐滿版心，內層圖交給 styler 既有的置中 / upscale 規則。
    // 收斂（避免拆掉站方刻意的並排）：
    //   - figure 內可見內容媒體恰 1 個——多張並排的 inline-block 殼是圖組版面，不拆成直排。
    //     真圖還沒 mount、只剩 intrinsic sizer 佔位圖時，以佔位圖代表那張圖（AMP 捲到
    //     附近才 build 真圖，殼要先轉好，否則晚到的圖仍靠左）
    //   - 殼本身無渲染文字——帶文字的 inline-block（圖示 + 說明的 badge）是另一種東西。
    //     不渲染的文字載體不算（AMP 殼內 <noscript> 的 fallback markup 在 scripting
    //     開啟時是原始 HTML 字串，raw textContent 300+ 字）
    const seen = new Set();
    for (const fig of articleEl.querySelectorAll('figure')) {
      if (fig.dataset && fig.dataset.jreadHidden === '1') continue;
      const visible = [...fig.querySelectorAll('img, picture, video')].filter(m =>
        !(m.dataset && m.dataset.jreadHidden === '1') &&
        !m.closest('noscript, template') &&
        !(m.tagName === 'IMG' && m.parentElement && m.parentElement.tagName === 'PICTURE'));
      const sizers = visible.filter(m => m.tagName === 'IMG' && imgIsIntrinsicSizerSpacer(m));
      const real = visible.filter(m => !sizers.includes(m));
      const media = real.length ? real : sizers;
      if (media.length !== 1) continue;
      for (let el = media[0].parentElement; el && el !== fig; el = el.parentElement) {
        if (seen.has(el)) break;
        seen.add(el);
        if (el.dataset && el.dataset.jreadHidden === '1') break;
        if (el.tagName === 'FIGURE' || el.tagName === 'PICTURE') continue;
        let cs;
        try { cs = window.getComputedStyle(el); } catch (_) { break; }
        const d = cs && cs.display;
        if (!/^inline-(block|flex|grid)$/.test(d || '')) continue;
        if (hasRenderedText(el)) continue;
        resets.push({ el, prev: snapshotStyles(el, MEDIA_CONTAINER_PROPS) });
        applyImportant(el, d === 'inline-block' ? MEDIA_CONTAINER_DECLS_INLINE : MEDIA_CONTAINER_DECLS_GRID_FLEX);
      }
    }
    addStyleResets(hidden, resets);
  }

  // 子樹內是否有讀者看得到的文字（不計 NON_RENDERED_TEXT_TAGS 內的文字）
  function hasRenderedText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) {
          return NON_RENDERED_TEXT_TAGS.has(n.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        }
        return norm(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    return !!walker.nextNode();
  }

  // ---- 後代 container 殘留 box-shadow 清除（v0.7.30 cnyes.com 修法）-----
  //
  // 場景：cnyes 內層 `<article class="mfxje1x">` 自帶
  // `box-shadow: rgba(0, 65, 143, 0.1) 0px 0px 6px 0px`——reader card 已有
  // 自己的 box-shadow，內層再來一層淡藍陰影、視覺像「卡片裡再一層淡淡外框」
  // （Jimmy 2026-04-25 指認）。styler 的 ancestor reset 只清主文祖先鏈、
  // 沒處理 articleEl 後代。
  //
  // 通則：reader mode 下卡片視覺骨架由 styler 統一管（外卡 box-shadow），
  // 內層 container 不該再有自己的 box-shadow——這些都是原站 layout 用裝飾，
  // 在 reader mode 重新 layout 後失去語意、變成「框中框」雜訊。掃 articleEl
  // 後代的 container 類 element（div/section/article/aside/nav/main/header/
  // footer），box-shadow 非 none 就 inline override 'none'。
  //
  // scope 限制 container tags 不掃 blockquote / figure / table / pre / code
  // 等內文結構元素——這些在某些站確實用 box-shadow 做引言/表格設計，保留。
  const DECOR_BOX_SHADOW_SEL = 'div, section, article, aside, nav, main, header, footer';
  const DECOR_BOX_SHADOW_PROPS = ['box-shadow'];

  function clearDescendantBoxShadow(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const resets = [];
    for (const el of articleEl.querySelectorAll(DECOR_BOX_SHADOW_SEL)) {
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs || cs.boxShadow === 'none') continue;
      resets.push({ el, prev: snapshotStyles(el, DECOR_BOX_SHADOW_PROPS) });
      applyImportant(el, { 'box-shadow': 'none' });
    }
    addStyleResets(hidden, resets);
  }

  // ---- 媒體 placeholder pattern：區分 padding-hack vs 正規 aspect-ratio ---
  // 兩種常見媒體容器模式：
  //   A) padding-hack（Substack / Medium）：
  //      `<div style="position:relative; padding-bottom: 56.25%;">
  //         <img style="position:absolute; inset:0; width:100%; height:100%;">`
  //      用 padding-bottom 撐 16:9 空間，img 絕對覆蓋。閱讀模式下我們重排版、
  //      img 可能脫離原本的布局邏輯，padding 留著 = 主圖下方一大片空白。
  //   B) 純 aspect-ratio（Engadget / 新世代 CSS）：
  //      `<div style="aspect-ratio: 16/9;"><img style="position:absolute; inset:0; w/h:100%">`
  //      容器 padding-bottom 為 0，完全靠 `aspect-ratio` 撐高度，img 一樣
  //      絕對覆蓋。閱讀模式下若強行 reset `aspect-ratio: auto`，容器高度
  //      歸零、img 雖然仍 absolute 渲染但 flow 內看不到 → 主圖消失（v0.6.13
  //      在 Engadget 實測到）。
  //
  // v0.6.13 之前 styler 有一條 `*:has(> img) { padding-bottom: 0; aspect-ratio: auto }`
  // 對 A 沒問題、對 B 會破。CSS :has() 看不到 computed padding 值，無法在樣式
  // 層區分兩者——搬到 cleaner runtime：
  //   - 計算 parent 的 computed padding-bottom 與 width 比例
  //   - 比例 > 20% 才視為 hack、reset padding-bottom 並把 media 從 absolute
  //     解放為 static
  //   - 否則（包含純 aspect-ratio 容器）完全不碰
  //
  // 通則性：僅以「padding-bottom / width 比例」為結構特徵，不綁任何 hostname
  // 或 class。
  function resetMediaPlaceholderPadding(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const resets = [];
    const visited = new WeakSet();
    // 2026-10-07 review A-31：video player root 子樹整段不碰。
    // 播放器的慣例殼正是本函式的命中條件（aspect-ratio / padding-bottom hack
    // 容器 + 填滿的 video / poster），而 styler 對同一個 player 的立場是「root
    // 與後代標 data-jread-player、保留原生 layout」（passMarkPlayers）。本函式
    // 跑在 styler 之前、寫的又是 inline !important，會把殼的撐高機制拆掉、把
    // video 打成 static——styler 隨後保住的 poster / 控制列（absolute）就落在
    // 一個被拆平的殼上。兩邊改問同一個判定（NS.findVideoPlayerRoots，量站方
    // 原始 cascade），是 player 就由 styler 的 player 保留路徑全權處理。
    // 沒有 root 的裸 video（wp-block-video、wikiHow 示範影片）照舊走下面的拆殼。
    const playerRootSet = new Set();
    if (NS.findVideoPlayerRoots) {
      for (const root of NS.findVideoPlayerRoots(articleEl).values()) {
        if (root) playerRootSet.add(root);
      }
    }
    const inPlayerRoot = (el) => {
      for (const root of playerRootSet) if (root.contains(el)) return true;
      return false;
    };
    for (const media of articleEl.querySelectorAll('img, picture, video')) {
      if (playerRootSet.size && inPlayerRoot(media)) continue;
      // v1.7.32：display:contents 中間層不產生 box、不是結構上的「容器」——
      // padding-bottom hack 盒可能隔著它（tomsguide 文末作者頭像：
      // .aspect-padding div > div[style=display:contents] > picture > img，
      // 直接父層是 display:contents → Pattern A 永遠量不到 hack 盒 → 頭像被
      // 固定高 overflow:hidden 盒裁掉底部）。往上跳過 display:contents 取
      // 「產生 box 的最近祖先」當結構父層。
      let parent = media.parentElement;
      while (parent && parent !== articleEl &&
             window.getComputedStyle(parent).display === 'contents') {
        parent = parent.parentElement;
      }
      if (!parent || parent === articleEl) continue;
      if (visited.has(parent)) continue;
      if (isInPreserved(parent) && parent.matches && parent.matches('figcaption')) continue;
      // v0.8.117：**不再**以「media 仍是 position:absolute」當必要條件。
      // 站方 hack 的結構特徵在 parent（padding-bottom/width 比例、aspect-ratio），
      // media 當下是 absolute 還是 static 都要解：reapply（改設定 / 翻頁切換）
      // 時 styler 的 `img{position:static !important}` 已經生效、hero img 早被解成
      // static，舊版在這裡量到 static 直接 continue → 「relative 容器 + padding-
      // bottom ratio hack + 已解 absolute 的 img」整類漏網，容器 padding-bottom
      // 殘留成主圖下方一大塊空白（crossing.cw.com.tw .main-img__pic：原生
      // position:relative + padding-bottom 61% 寬、img 原生 absolute，padding 殘留
      // ~400px 空白實證）。改以 parent 的結構特徵為唯一判定（見下 isHack /
      // hasAspectRatio），media 當下位置不影響判定。
      // 2026-10-07 review A-19：舊註解宣稱「main.js enterReaderMode 的順序是
      // styler.apply → cleaner.clean」是錯的——實際是 cleaner.clean → finalizeEnter
      // → styler.apply（main.js enterGenericReaderMode；同檔 clean() 內「原站隱藏
      // img 釘死須在 styler 注入前完成」的註解才是對的）。本規則不依賴這個順序，
      // 別在這裡讀 styler 注入後的 computed 值當前提。
      // 多 source（<picture><source><img>）/ placeholder 配 real img 共用 wrapper
      // 的情境：由第一個 media child 觸發 parent reset（清 padding-bottom 才是
      // 消除空白的關鍵動作），後續共用 parent 的 media 經 visited.has 跳過即可。
      const measureHack = (el) => {
        const pCs = window.getComputedStyle(el);
        // Pattern A: padding-bottom hack
        // 先讀 inline string（jsdom 不解析 % → px，但原站多半走 stylesheet、
        // 少數 hack 寫在 inline）。real Chrome 下 computed 已 resolve 成 px。
        let isHack = false;
        const inlinePb = el.style && el.style.paddingBottom;
        if (inlinePb && /%$/.test(inlinePb) && parseFloat(inlinePb) > 20) isHack = true;
        if (!isHack) {
          const pbPx = parseFloat(pCs.paddingBottom) || 0;
          const wPx = parseFloat(pCs.width) || 0;
          if (pbPx > 0 && wPx > 0 && pbPx / wPx > 0.2) isHack = true;
        }

        // Pattern B: aspect-ratio CSS property（v0.7.117 twz YT facade 修法）
        // v0.6.14 原設計刻意不動 aspect-ratio 容器，理由「容器歸零後 absolute
        // img 高度也歸零、視覺消失」。但 v0.7.X styler 後來加了
        // `img { position: static !important }`——media 已被強制脫離 absolute
        // 進入 normal flow。此時若 parent aspect-ratio 不動，會出現：
        //   - parent 高 = wrap.width × aspect-ratio
        //   - media 高 = wrap.width × naturalH / naturalW（styler height:auto）
        // 兩者 ratio 不一致時（典型：YT hqdefault.jpg 4:3 配 WordPress
        // `wp-embed-aspect-16-9` aspect-ratio 16:9）→ media 超出 parent。
        // 通則修法：parent aspect-ratio 非 auto + absolute media 內含 → reset
        // aspect-ratio: auto，讓父容器隨 media intrinsic 高度自然 size。
        // styler position:static 仍會把 media 拉回 normal flow、container 高
        // 由 media 決定（兩者 ratio 一致時與舊行為視覺無別；不一致時 fix size
        // mismatch）。
        const arVal = pCs.aspectRatio;
        const hasAspectRatio = arVal && arVal !== 'auto' && arVal !== '';
        return { pCs, isHack, hasAspectRatio };
      };
      let { pCs, isHack, hasAspectRatio } = measureHack(parent);
      // v1.9.26：hack 盒可能隔著一層「純包裝」中間層（backpackinglight 的 perfmatters
      // lazy YouTube：.perfmatters-lazy-video{height:0;padding-bottom:56%;overflow:hidden}
      // > div（無 class、內容全 absolute）> img 縮圖 + .play）。直接父層是中間 div、
      // 量不到 hack → 外框沒解，隨後 capWrapperSpacing 把 padding-bottom 壓成 16px，
      // overflow:hidden 把整張縮圖裁光＝影片消失。通則：直接父層不是 hack 時，若它是
      // 上一層的唯一元素子節點、且沒有任何文字（純媒體包裝），往上最多跳 2 層再量。
      // 不以 media 當下是否 absolute 當條件（reapply 時 styler 已把 img 打成 static，
      // 見上 v0.8.117）。
      for (let hop = 0; hop < 2 && !isHack && !hasAspectRatio; hop++) {
        const up = parent.parentElement;
        if (!up || up === articleEl || up.children.length !== 1) break;
        if ((parent.textContent || '').trim()) break;
        if (visited.has(up)) break;
        parent = up;
        ({ pCs, isHack, hasAspectRatio } = measureHack(parent));
      }
      visited.add(parent);

      if (!isHack && !hasAspectRatio) continue;

      const parentProps = [];
      const parentDecls = {};
      if (isHack) {
        parentProps.push('padding-bottom');
        parentDecls['padding-bottom'] = '0';
        // v1.7.32：height:0 + padding-bottom 的 hack 變體（tomsguide 作者頭像盒：
        // 高度全由 padding 撐、搭 overflow:hidden）。只清 padding-bottom 會讓盒子
        // 塌成 0，overflow:hidden 把 media 整個裁掉（比不清更糟）。「content 高度
        // ≈ 0」＝高度全由 padding 撐的簽名 → 一併解 height:auto，讓盒子由 flow 內
        // 的 media 自然撐起。content 有實際高度的盒不動 height（維持既有行為）。
        const contentH = (parent.clientHeight || 0) -
          (parseFloat(pCs.paddingTop) || 0) - (parseFloat(pCs.paddingBottom) || 0);
        if (contentH < 8) {
          parentProps.push('height');
          parentDecls['height'] = 'auto';
        }
      }
      if (hasAspectRatio) {
        parentProps.push('aspect-ratio');
        parentDecls['aspect-ratio'] = 'auto';
      }
      // v1.7.57（2026-08-08 page rounds，slate.com 主圖整張消失）：解 hack 之後
      // 必須一併解除容器的 **size / paint containment**。
      // 本函式兩個 Pattern 的共同前提是「清掉 hack 後，容器改由 in-flow 的 media
      // 撐高」。`contain` 帶 size 時這個前提直接不成立——size containment 的定義
      // 就是「盒子尺寸計算時忽略內容」，height:auto 只會解析成 0；再帶 paint
      // 時溢出的 media 會被整個裁掉，連「圖疊到文字上」都看不到，視覺上就是主圖
      // 憑空消失。slate.com 實測：`.lazyload-container` inline `aspect-ratio:
      // 1560/1040` + stylesheet `contain: strict`（= size layout paint style）
      // + `overflow: hidden`，reset aspect-ratio 後容器 0 高、608×405 的 hero
      // img 被 paint containment 裁光。
      // 結構通則（非站點特判）：任何「靠 aspect-ratio / padding hack 撐高的 media
      // placeholder 容器」，在我們拆掉它的撐高機制後就不該再保留 size containment
      // ——那是站方為「高度由自己宣告」情境做的最佳化，前提已被我們改掉。
      // 只在確定要 reset 的容器上動（isHack / hasAspectRatio 已成立），可逆走既有
      // snapshot 機制。computed `contain` 為 'none' 時不動（多數站的情形）。
      const containVal = pCs.contain;
      if (containVal && containVal !== 'none' && /\b(size|strict|content)\b/.test(containVal)) {
        parentProps.push('contain');
        parentDecls['contain'] = 'none';
      }
      resets.push({
        kind: 'placeholder-parent',
        el: parent,
        prev: snapshotStyles(parent, parentProps)
      });
      applyImportant(parent, parentDecls);

      // 把 media 從 absolute 解放，讓它照自己的 intrinsic 尺寸流在原位
      // （styler 那邊會套 max-width:100% + height:auto）
      resets.push({
        kind: 'placeholder-media',
        el: media,
        prev: snapshotStyles(media, ['position', 'top', 'left', 'right', 'bottom'])
      });
      applyImportant(media, { 'position': 'static' });
      media.style.removeProperty('top');
      media.style.removeProperty('left');
      media.style.removeProperty('right');
      media.style.removeProperty('bottom');
    }
    addStyleResets(hidden, resets);
  }

  // ---- 主文內：lazy-load 圖片 src 補正 ------------------------------------
  // 場景：Medium / WordPress / CMS 類站點常用 IntersectionObserver 做 lazy
  // image load，未進視窗的 <img> 的 `src` 是 1x1 透明 gif、base64 placeholder
  // 或空字串，真圖 URL 存在 `data-src` / `data-original` / `data-lazy-src`。
  // 進 reader mode 時整個 DOM 被標 active + 套排版，**使用者捲動時不會觸發
  // 原站的 lazy-load observer**（可能是原 observer 被 style 變動影響、可能
  // 是原本的 root margin 以 viewport 為基準跟不上新排版），導致圖片一片空白。
  //
  // 修法：進 reader mode 時主動把 `data-src` / `data-original` / `data-lazy-src`
  // / `data-lazy` / `data-srcset` / `srcset` 的 URL 補到 `src`，瀏覽器就會正
  // 常載入。restore 時把 src 還原成原值，不破壞原站的 lazy-load 邏輯。
  //
  // 通則依據：對標 Readability.js 的 `_fixLazyImages`——Readability 是「parse
  // HTML 後修」情境、我們是「瀏覽器已載但 observer 沒跑」情境，attribute 名單
  // 與補救邏輯一樣，記 prevSrc 做還原是 JRead 架構的延伸。
  const LAZY_SRC_ATTRS = ['data-src', 'data-original', 'data-lazy-src', 'data-lazy'];
  // placeholder 判定：empty / about:blank / data:image URL 視為「未 hydrate」
  // 常見 placeholder：`data:image/gif;base64,R0lGOD...`（1x1 透明 gif）、
  // `data:image/svg+xml;base64,...`（低解析度佔位 svg）
  const LAZY_PLACEHOLDER_RE = /^\s*$|^about:blank$|^data:image\//i;
  // v0.7.211：spacer-image placeholder 判定——部分站點（巴哈姆特 forum 用
  // `https://i2.bahamut.com.tw/none.gif`）不用 data:URI、而用一張**真實 URL
  // 的透明/空白 spacer gif** 當 lazy placeholder。這類 src 是合法 http URL、
  // 不被 LAZY_PLACEHOLDER_RE 認得，導致 hydration 把它當「已是真圖」跳過、
  // data-src 的真圖永遠補不上 → reader mode 下整片 below-fold 圖空白。
  // 結構性通則：偵測檔名為 spacer/blank 慣用語（none/blank/spacer/pixel/
  // transparent/grey/loading/placeholder/1x1/dummy/empty/px…）的小圖 URL。
  // 安全性：僅當該 img 同時帶有指向「真實不同 URL」的 lazy attr（data-src 等）
  // 才會被改寫——真正的主文內容圖不會同時是 spacer 檔名又帶 data-src，誤判
  // 風險極低。reader mode「實機 vs Playwright」差異（headless 下 gamer
  // lazysizes 未把 src 設成 none.gif、停在空 src 反而被認得）使此 bug 只在
  // 實機 Chrome 顯現，故此修法以 harness 強制注入 spacer 狀態驗證根因。
  // v0.8.89：token 後容許 hash / 版本後綴（`[-_.]<hash>`）——kknews.cc 用
  // `//a.kknews.cc/blank-ad4b0f60.gif` 當 lazy placeholder，舊版 regex 要求
  // token 緊接 `.gif`、被中間的 `-ad4b0f60` 擋掉 → 整片 below-fold 圖（src
  // 停在 blank gif、真圖在 data-src）永遠補不上。後綴限定 `[-_.][0-9a-z]+`
  // （hash / `v2` / `2x` 等），不會吃到 `blanket.webp` / `blankenship.png`
  // 這類「token 後直接接字母、無分隔符」的合法檔名。
  const SPACER_SRC_RE = /\/(?:none|blank|spacer|pixel|transparent|trans|grey|gray|loading|placeholder|placehold|1x1|1px|px|dummy|empty|clear|noimage|no-image)(?:[-_.][0-9a-z]+)*\.(?:gif|png|svg|webp)(?:[?#].*)?$/i;
  // 圖片檔 URL 判定：副檔名為常見圖片格式（忽略 query / hash）。用於辨識
  // 「指向圖片檔的 <a>」= lightbox / photoswipe /「看原圖」連結（內容圖檢視
  // 連結，非 icon/CTA）。
  const IMG_URL_RE = /\.(?:jpe?g|png|gif|webp|avif|bmp|svg|jfif)(?:[?#].*)?$/i;

  function hydrateLazyImages(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const hydrations = [];
    for (const img of articleEl.querySelectorAll('img')) {
      // 區分「沒有 src attribute」 vs 「src 空字串」——restore 要 round-trip
      // 回原狀態，兩者不同（原站若 `<img>` 沒 src attribute，我們補完後要
      // removeAttribute 才能還原；若原站 `src=""` 則要 setAttribute('src','')）
      const hadSrcAttr = img.hasAttribute('src');
      const prevSrc = hadSrcAttr ? img.getAttribute('src') : '';
      // 「未 hydrate」判定：空/about:blank/data:image（LAZY_PLACEHOLDER_RE）
      // 或真實 URL 的 spacer gif（SPACER_SRC_RE，如 none.gif）
      const isUnhydrated = LAZY_PLACEHOLDER_RE.test(prevSrc) || SPACER_SRC_RE.test(prevSrc);
      // v0.8.46 第三類：站點 lazy library 用「真實 URL 的品牌 placeholder 圖」
      // 當 src（tvbs 實測：img.lazyimage 的 src 停在 2017 年的灰底品牌圖、
      // 檔名是日期 hash，真圖在 data-src）——前兩類判定全 miss、主圖整塊
      // 灰白。結構雙條件：class 含 lazy 慣用 token（lazyload / lazyimage /
      // lazysizes / b-lazy 等 library 跨站慣例命名）+ 帶指向不同真 URL 的
      // LAZY_SRC_ATTRS。已 hydrate 的 img（src 已換成 data-src 同值）由
      // 下方 newSrc === prevSrc 的 no-op guard 排除；此路徑**不走 srcset
      // fallback**——lazysizes 類已正常顯示的圖（class lazyloaded）srcset
      // 變體與 src 不同是響應式常態，不可誤改寫。
      const hasLazyClass = /(^|[\s_-])lazy/i.test(String(img.className || ''));
      if (!isUnhydrated && !hasLazyClass) continue;

      let newSrc = null;
      for (const attr of LAZY_SRC_ATTRS) {
        const v = img.getAttribute(attr);
        if (v && !LAZY_PLACEHOLDER_RE.test(v) && !SPACER_SRC_RE.test(v)) { newSrc = v; break; }
      }
      // srcset fallback：取第一個 URL（忽略後面的 `1x` / `300w` descriptor）。
      // 僅限前兩類（src 確定是 placeholder）；lazy class 路徑不走（見上）。
      // v0.8.96：用共用 NS.parseSrcset 拆——URL 可含字面逗號（Condé Nast
      // `w_2240,c_limit`），naive split(',')[0] 會剖破 URL。
      if (!newSrc && isUnhydrated) {
        const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
        if (srcset && NS && NS.parseSrcset) {
          const cands = NS.parseSrcset(srcset);
          const first = cands.length ? cands[0].url : '';
          if (first && !LAZY_PLACEHOLDER_RE.test(first) && !SPACER_SRC_RE.test(first)) newSrc = first;
        }
      }
      // newSrc 必須與現有 src 不同才補（避免 spacer→spacer 的 no-op 改寫）
      if (!newSrc || newSrc === prevSrc) continue;

      hydrations.push({ el: img, prevSrc, hadSrcAttr });
      img.setAttribute('src', newSrc);
    }
    // v1.7.42：累加而非賦值（與 __phantomText 契約一致）——同一 hidden 物件上
    // 若本函式跑第二次（動態批次補跑），賦值會覆蓋前一批 hydration 記錄、
    // restore 時漏還原前批圖片的原始 src
    hidden.__lazyImages = (hidden.__lazyImages || []).concat(hydrations);
  }

  // ---- 主文內：捲動淡入外殼沒被站方解除 → 圖載了但整塊透明（v2.5.24）-----
  // 場景：站方把圖（或圖＋圖說）包在「進畫面才淡入」的外殼裡——預設 opacity: 0，
  // 站方 script（IntersectionObserver / lazy loader 的 callback）在元素進畫面時才
  // 拿掉隱藏 class。grubstreet（nymag）`div.image-wrapper.hidden`、myartbroker
  // `AnimateIntoView_fadeIn`（外殼裡還有圖說）。
  // 真站實測（2026-11-19，Chromium 與 WebKit）：捲動模式一路捲下去站方會自己解除；
  // 翻頁模式翻完全部頁，grubstreet 六張 608×608 的圖仍全是 opacity 0（img complete、
  // naturalWidth 570）、myartbroker 四張有兩張——翻頁是主文容器內橫向位移，站方等的
  // 視窗捲動 / 進畫面事件不會照它預期的發生。src 已由上面 hydrateLazyImages 補上，
  // 外殼的 opacity 沒人解 → 圖的位置整塊空白。
  // 與 hydrateLazyImages 同一個道理：閱讀模式不該依賴站方的進場動畫 script。
  //
  // 通則（結構訊號，不看 class 名）：主文內含 <img> 的元素（或 img 自己）
  //   - computed opacity 趨近 0、visibility 正常、不是 display:none
  //   - 在正常 flow 裡（position static / relative）——absolute / fixed 的透明圖
  //     是疊在別的東西上的替換圖（滑鼠移入才換的那張），放出來會蓋住原圖
  //   - 佔著版面（寬高都 >= 50px）——這塊現在就是一個看得到的空洞，放出來只會
  //     把洞填上，不會多擠出版面
  //   - 不是「只裝圖的容器裡、旁邊還有另一張圖」（那是兩張圖互換的另一張，
  //     newtalk 的追蹤鈕 hover 圖）
  // → inline `opacity: 1 !important`＋`transition: none`。只在進場時跑一次；可逆
  //（__styleResets）。
  // 訊號層次：驗「透明外殼判定 → 寫入 → restore」；不驗站方之後自己解除時的
  // 動畫（transition 已關，直接顯示）、不處理進場後才插入的外殼。
  function revealFadedMediaShells(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const win = articleEl.ownerDocument && articleEl.ownerDocument.defaultView;
    if (!win || !win.getComputedStyle) return;
    const resets = [];
    const seen = new Set();
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.closest && img.closest('[data-jread-hidden="1"]')) continue;
      for (let el = img; el && el !== articleEl; el = el.parentElement) {
        if (seen.has(el)) break;
        seen.add(el);
        let cs;
        try { cs = win.getComputedStyle(el); } catch (_) { break; }
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden') break;
        const op = parseFloat(cs.opacity);
        if (!(op <= 0.01)) continue;
        if (cs.position === 'absolute' || cs.position === 'fixed') break;
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!r || r.width < 50 || r.height < 50) break;
        // 互換圖的容器只裝圖、沒有字；父層有字（文章本體、段落區）時旁邊的圖是別的內容
        const par = el.parentElement;
        let hasAltSibling = false;
        if (par && !(par.textContent || '').trim()) {
          for (const sib of par.children) {
            if (sib !== el && (sib.tagName === 'IMG' || sib.tagName === 'PICTURE')) { hasAltSibling = true; break; }
          }
        }
        if (hasAltSibling) break;
        resets.push({ el, prev: snapshotStyles(el, ['opacity', 'transition']) });
        applyImportant(el, { 'opacity': '1', 'transition': 'none' });
        break;
      }
    }
    addStyleResets(hidden, resets);
  }

  function restoreLazyImages(hiddenEls) {
    const arr = hiddenEls && hiddenEls.__lazyImages;
    if (!Array.isArray(arr)) return;
    for (const { el, prevSrc, hadSrcAttr } of arr) {
      if (!el || !el.setAttribute) continue;
      if (hadSrcAttr) el.setAttribute('src', prevSrc);
      else el.removeAttribute('src');
    }
  }

  // ---- 靜態 / 動態雙 path 共用 hide guard（v0.8.36，B2 修法）---------------
  // 歷史教訓：靜態 rule 修過的主文保護（twz paywall wrapper / ebc article_header
  // 的 H1 guard、Medium click-to-zoom 的媒體 button 豁免、巴哈姆特 lazy 圖的
  // lightbox <a> 豁免）動態 checkDynamicNoise 一條都沒同步——Shinkansen 翻譯
  // 每秒重建 wrapper / React reconciliation re-append 時，靜態 path 修掉的誤殺
  // 在動態 path 原樣重現（同一份事實雙實作 drift，工作流原則 5）。抽成單一
  // 資料源，靜態與動態兩 path 一律經過同一組 guard。

  // interactive button 的 selector 單一資料源（原本四處手寫變體，drift 即 B2 根因之一）
  // v2.5.28：補 a[type="button"]（Jimmy 2026-11-19 裁定：用連結做成的按鈕比照按鈕清）。
  // <a role="button"> 本來就被 [role="button"] 涵蓋；<a type="button"> 是同一種東西的
  // 另一種寫法（toss.tech 徵才鈕：元件庫把按鈕樣式套在 <a> 上、type 屬性照搬）。
  // <a> 的 type 屬性在規範裡是「連結目標的 MIME type 提示」，值寫成 "button" 只可能是
  // 按鈕元件——一般內文連結不會有這個屬性
  // v2.5.29：字串本體搬到 namespace.js 的 NS.INTERACTIVE_BTN_SEL（cleaner / styler 的影片
  // 佔位殼判定 / fb-post.js 三邊共用同一份），這裡只留別名給本檔既有呼叫端
  const INTERACTIVE_BTN_SEL = NS.INTERACTIVE_BTN_SEL;

  // keyword 命中的 wrapper 在 hide 前的主文保護：
  //   - 含 h1 的 wrapper 一律保留（v0.7.78 ebc article_header——CMS header
  //     命名命中 keyword 但包主文 h1）
  //   - 含主文長 p 的 wrapper 保留（v0.7.83/0.7.97 twz `entry-content ...
  //     paywall`——CMS 用 paywall class 反向標「已解鎖內文」）
  //   - strong keyword（menu / sidebar 等明確非主文結構）跳過兩道保護
  // v0.8.48「content-bearing noise」家族：這些 token 命名的雜訊區塊**自身就
  // 帶長文**（留言串的留言內容、促捐信 / promo letter 的宣傳段落），長 p guard
  // （wrapperContainsMainContentP）對它們是錯的保護——「有長 p」在這族正是
  // 雜訊本體的特徵。dev.to SECTION#comments（留言 7 段 50+ chars p、佔 article
  // 23%）/ propublica .wp-block-*-promo-letter（promo 4 段 maxP 512、佔 6.4%）
  // 實測都被長 p guard 誤豁免。
  // 修法：家族 token 命中時改用「文字佔比 guard」——區塊文字 < article 50%
  // 即不享長 p 保護（留言 / 促捐區永遠是 article 的少數內容；反向若某 wrapper
  // 真包了主文，佔比 >= 50% 仍走長 p guard 保護）。H1 主標 guard 順序在前不變。
  // 家族成員只收「區塊自身會帶長文」的 token：留言系 + 促捐 / promo 系。
  // paywall / subscribe 不收——twz 實證主文 wrapper 會帶 paywall class。
  const CONTENT_BEARING_NOISE_RE = /(^|[^a-z0-9])(comments?|comment-form|discussion|discuss|replies|respond|promo|promotion|donation|donate|plea)([^a-z0-9]|$)/i;

  // byline / 發佈日期 meta wrapper 豁免（v1.0.16 space.com translate-first 實測）。
  // 場景：CMS 常把「作者列 + 發佈日期 + 分享按鈕」包在同一個 wrapper，class
  // 同時帶內容/meta 語意 token（byline）與雜訊語意 token（social）——例 space.com
  // `div.byline-social`。markerOf 命中 `social` keyword → 整支被
  // hideInsideArticleByKeyword 砍掉，作者 + 日期連帶消失。
  //
  // 為什麼只在翻譯後爆：未翻譯時該 wrapper 內含一段 standfirst <p>（>= 100
  // chars）偶然觸發 wrapperContainsMainContentP 保護；Shinkansen 翻譯改寫
  // <time> 與 standfirst 結構後，mainContentP 失效、<time> 語意元素也被換成
  // 純文字 span → 既有保護全失效、整列被 hide。這份「靠 standfirst 長度」的
  // 保護本來就是偶然，byline 自身缺乏結構性保護。
  //
  // 結構訊號（非站點特判，硬規則 3）：wrapper 的 class / id 帶 byline / dateline
  // meta 語意 token——CMS 慣例命名（byline / article-byline / post-byline /
  // byline-social / dateline 等），語意同 TITLE_ANCHOR_TOKENS 家族，宣告「這支
  // 包作者 / 日期 meta」。翻譯不改 class → 此訊號對 translate-first 穩定，且不
  // 依賴文字長度（避免 BYLINE_MAX_TEXT_LEN 對資訊密度高的 CJK 文字誤判——含
  // <time> 的中文相關文章卡片列字數常 < 200，文字 / <time> 訊號會誤豁免它）。
  // 控制：純社群 / 分享 widget（social-share / share-bar / article-social-feed
  // 等）class 不帶 byline / dateline token → 不享本豁免、照常 hide。wrapper 內
  // 的 share / social 按鈕仍由下方 a/button keyword scan 各自清除。strong keyword
  // （related / recommended / billboard 等）在 keywordWrapperIsProtected 上方
  // 已 return false，不享本豁免。
  const BYLINE_META_CLASS_RE = /(^|[^a-z])(byline|dateline)([^a-z]|$)/i;
  function keywordWrapperIsByline(el) {
    return BYLINE_META_CLASS_RE.test(markerOf(el));
  }

  // 主文內容是否在 wrapper 之前（DOM order）已開始（v1.7.19）。與
  // mainContentPrecedesAnchor 的差異：段落訊號多掃裸 <div> direct text——
  // archive.today 改寫頁 / 部分 CMS 段落是裸 div 不是 p，p/li-only 掃描會全
  // miss（archive.ph WSJ 存檔頁實測 false）。門檻沿用 100/300 累計。wrapper
  // 自身的後代不計入：descendant 的 compareDocumentPosition 不帶 PRECEDING
  // bit，天然被 continue 跳過。
  function mainContentPrecedesWrapper(articleEl, wrapper) {
    if (!articleEl || !articleEl.querySelectorAll || !wrapper) return false;
    let acc = 0;
    for (const el of articleEl.querySelectorAll('p, li, div')) {
      if (!(wrapper.compareDocumentPosition(el) & 2 /* PRECEDING */)) continue;
      if (el.closest('[data-jread-hidden="1"]')) continue;
      let t;
      if (el.tagName === 'DIV') {
        t = norm(Array.from(el.childNodes)
          .filter(n => n.nodeType === 3).map(n => n.textContent).join(''));
      } else {
        t = norm(el.textContent);
      }
      // A-05 raw：否決方向——回 true 會讓四個呼叫端「取消保護」（作者名 wrapper、
      // 主圖 wrapper、留言 / 促捐、訂閱表單卡）。改權重後，中文站標題下 50–99 字的
      // 摘要就會讓其後的作者名 wrapper 失去保護
      if (rawTextLen(t) >= 100) return true;
      acc += rawTextLen(t);
      if (acc >= 300) return true;
    }
    return false;
  }

  // v1.0.17 space.com：byline 起首的「分類 / 版塊 chip」(News / Politics /
  // Science & Environment)——一個短連結，排在「By 作者」前綴之前、連到版塊索引頁。
  // 整支 byline wrapper 已由 keywordWrapperIsByline 保護不被整支 hide（v1.0.16），
  // 但 chip 本身對閱讀是分類示意雜訊（Jimmy 2026-06-26 回報「News 這種分類示意請
  // 去掉」）。
  //
  // 結構訊號（非站點特判，硬規則 3）：byline wrapper（class / id 帶 byline /
  // dateline meta token）內、文字排在 author prefix（by / written by / 作者 等）
  // 之前、且短（<= CATEGORY_LABEL_MAX_LEN）的 <a> = 版塊 eyebrow → hide。
  //   - author 連結一律排在 prefix 之後（"By <a>作者</a>" 慣例）→ start >= prefixIdx
  //     不命中，作者名安全。
  //   - 無 author prefix 的 byline 不套用（只有日期時，避免把唯一的作者/來源連結
  //     當 chip 誤殺）。
  //   - 文字長度門檻沿用 CATEGORY_LABEL_MAX_LEN（分類標籤 1-3 詞），author 名通常
  //     不在 prefix 之前故不靠長度區分，但短門檻多一層保險。
  // v3.28.5（review 2026-12-26 R2-04）：「報導／編輯／整理／編譯」在中文署名裡多半是**後綴**
  //（「記者王小明／台北報導」「王小明 編譯」），名字在它前面——原本把它當前綴找，作者連結落在
  //「前綴之前」被當分類 chip 藏掉，剩「記者／台北報導」。這四個字只在後面接分隔符（「編輯：」
  //「整理／」）時才是前綴；「記者」補進真前綴（「政治 記者王小明」的版塊 chip 照清）
  const BYLINE_AUTHOR_PREFIX_RE = /\b(?:by|written\s+by|posted\s+by|authors?)\b|作者|撰文|記者|(?:編輯|整理|報導|編譯)\s*[:：／/|｜]/i;
  function hideBylineCategoryChips(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const wraps = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (keywordWrapperIsByline(el)) wraps.push(el);
    }
    for (const wrap of wraps) {
      if (wrap.dataset && wrap.dataset.jreadHidden === '1') continue;
      // 依文件順序累積文字、記錄每個 <a> 的文字起點 offset（raw-text 座標，與
      // prefix search 同基準）。start 在「進入 <a> 前」記錄 = 該連結文字起點。
      let acc = '';
      const links = [];
      (function walk(node) {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) {
            acc += child.nodeValue || '';
          } else if (child.nodeType === 1) {
            if (child.tagName === 'A') {
              links.push({ el: child, start: acc.length });
            }
            walk(child);
          }
        }
      })(wrap);
      const prefixIdx = acc.search(BYLINE_AUTHOR_PREFIX_RE);
      if (prefixIdx < 0) continue; // 無 author prefix → 不套用
      for (const { el, start } of links) {
        if (start >= prefixIdx) continue; // 排在 prefix 之後 = 作者 / 內容連結
        const text = norm(el.textContent);
        if (!text || text.length > CATEGORY_LABEL_MAX_LEN) continue;
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        if (isInPreserved(el)) continue;
        // v2.2.20：作者頁連結不是分類 chip（restofworld 翻譯輪：「由」不在 prefix
        // 清單，prefix 比對落到作者 tooltip bio 裡的「編輯」→ 作者連結被當排在前面）
        if (isAuthorProfileAnchor(el)) continue;
        hide(el, hidden);
      }
    }
  }

  // v3.7.13：標題 anchor 真的畫得出來（自己與到 articleEl 為止的祖先都不是 display:none、
  // visibility:hidden，也沒被 hide）。findPreTitleAnchor 的退路會給「藏在行動版殼裡的 h1」
  // （SEO 用的 sr-only 標題），搬動或以它為界清東西都會出錯
  function titleAnchorIsRendered(anchor, articleEl) {
    // HEADING 訊號：clip／1px 的 sr-only 標題也算沒畫出來（原本只認 display／visibility，A2-03）
    return isRenderedInChain(anchor, NS.SITE_HIDDEN_SIGNALS.HEADING, articleEl, false);
  }
  // v3.7.13：標題下單獨的 # 標籤（toss.tech 標題下一顆非連結的 `<span>#Frontend</span>`）。
  // Jimmy 2026-11-28 裁定（選 A）：比照 v1.0.17 分類 chip（hideBylineCategoryChips），清掉
  // 標題下單獨的 # 標籤——分類示意，對閱讀是雜訊。
  //
  // 結構訊號（非站點特判，硬規則 3）：從主標題往 articleEl 爬，每一層「排在標題之後」的
  // 兄弟分支依序看——
  //   - 看得到的字全是 # 標籤（一到數個 `#詞`，詞長 <= TITLE_HASHTAG_TOKEN_MAX）、沒有媒體、
  //     沒有標題 → 清掉
  //   - 作者列 / 日期（preTitleBranchIsProtected 的 meta 訊號：time、byline 字樣、作者頁連結）
  //     或沒畫出來的分支 → 跳過、繼續往後看
  //   - 其他任何分支（主文、導言、圖）→ 標題區到此為止，整條停
  // 只看標題區：主文裡的 # 行（程式碼註解、色碼、文中提到的標籤）一律不動。
  // 語料庫普查（182 頁捲動模式，2026-11-28）：標題與第一段主文之間只有 # 標籤的元素只有
  // toss.tech 原文、翻譯後各一處；其餘 # 開頭的元素都在主文裡（qiita、squidfunk 的程式碼與
  // 色碼、forum.gamer 文中一行）
  const TITLE_HASHTAG_TOKEN_MAX = 30;
  const TITLE_HASHTAG_RE = new RegExp(`^[#＃]\\s*[^\\s#＃]{1,${TITLE_HASHTAG_TOKEN_MAX}}(?:\\s+[#＃]\\s*[^\\s#＃]{1,${TITLE_HASHTAG_TOKEN_MAX}})*$`, 'u');
  function isTitleHashtagBranch(el) {
    if (!el || !el.querySelector) return false;
    if (/^(H[1-6]|PRE|CODE)$/.test(el.tagName) || el.querySelector('h1, h2, h3, h4, h5, h6, pre, code, img, picture, video, audio, iframe, svg image')) return false;
    const text = norm(visibleRenderedText(el));
    return !!text && text.length <= 120 && TITLE_HASHTAG_RE.test(text);
  }
  function hideTitleHashtagChips(articleEl, hidden, titleHead) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const anchor = findPreTitleAnchor(articleEl, titleHead);
    if (!anchor || !titleAnchorIsRendered(anchor, articleEl)) return;
    if (mainContentPrecedesAnchor(articleEl, anchor)) return;
    let chainNode = anchor;
    while (chainNode && chainNode !== articleEl) {
      for (let sib = chainNode.nextElementSibling; sib; sib = sib.nextElementSibling) {
        if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
        if (!norm(visibleRenderedText(sib)) && !hasUnhiddenContentMedia(sib)) continue; // 沒畫出來的殼
        if (isTitleHashtagBranch(sib)) {
          if (!isInPreserved(sib)) hide(sib, hidden);
          continue;
        }
        if (wrapperContainsMainContentP(sib)) return;
        // 作者列 / 日期：分支裡另有 # 標籤時只清那一顆（標籤跟作者名排在同一列的寫法）
        const metaText = norm(visibleRenderedText(sib));
        const isMeta = metaText.length <= BYLINE_MAX_TEXT_LEN && !hasUnhiddenContentMedia(sib) &&
          (sib.querySelector('time') || bylineTextProtects(metaText) || foldZhVariants(metaText).match(RELATIVE_TIME_RE) ||
           clusterContainsAuthorProfileLink(sib));
        if (!isMeta) return;
      }
      chainNode = chainNode.parentElement;
    }
  }

  // v3.7.13：標題前全是 meta（日期、圖、作者）時，標題搬到最前面（techcrunch「In Brief」模板：
  // DOM 順序是「分類＋日期列 → 首圖 → 作者 → 標題」，閱讀模式照 DOM 排、標題落在最後）。
  // Jimmy 2026-11-28 裁定（選 A）：只在標題前全是 meta 時搬，先普查；不可做成一律搬最前。
  //
  // 結構訊號（非站點特判，硬規則 3）：從主標題往 articleEl 爬，收集每一層「排在標題之前、
  // 畫得出來」的兄弟分支（標題前雜訊規則跑完之後，被清的不算），每一支都要是下列其中一種：
  //   - 媒體：含內容媒體、可見字數 <= BYLINE_MAX_TEXT_LEN（首圖＋圖說／署名）
  //   - 作者列 / 日期：time、byline 字樣、相對時間、作者頁連結，可見字數 <= BYLINE_MAX_TEXT_LEN
  // 而且至少一支是作者列 / 日期——只有首圖在標題前（全幅首圖版型）、只有分類 kicker 在標題前
  // 都是站方刻意的版面，不動。任何一支含標題、主文段落或不屬於上面兩種 → 不搬。
  // 搬法：標題插到最前面那一支之前；還原走 __relocated（插回原位）。
  const PRE_TITLE_META_TEXT_MAX = 60;
  // 日期字樣：BYLINE_TEXT_WEAK_RE 去掉作者前綴「by」那一支＋保護用的日期寫法＋「發佈日期」類標籤
  const PRE_TITLE_DATE_RE = new RegExp(
    BYLINE_DATE_TEXT_RE.source + '|' + BYLINE_TEXT_PROTECT_ONLY_RE.source +
    '|發[佈布][日時]期|更新[日時]期|刊出[日時]期', 'i');
  function preTitleMetaKind(b) {
    if (/^H[1-6]$/.test(b.tagName) || b.querySelector('h1, h2, h3, h4, h5, h6')) return null;
    if (wrapperContainsMainContentP(b)) return null;
    const text = norm(visibleRenderedText(b));
    if (text.length > BYLINE_MAX_TEXT_LEN) return null;
    if (b.tagName === 'TIME' || b.querySelector('time') || clusterContainsAuthorProfileLink(b, true)) return 'meta';
    // 只靠日期／byline 字樣時限 PRE_TITLE_META_TEXT_MAX 字：日期列、「發表於…」都在 30 字內；
    // 期刊引用列（pmc「editorial World J Radiol. 2017 Feb 28;9(2):27–33. doi: …」約 75 字，
    // 期刊名＋卷期＋DOI）不算作者列 / 日期，標題不搬到它前面。
    // 另外不可以有作者頁以外的連結或按鈕：引用列帶 DOI 連結與期刊選單鈕，譯成中文後字數會掉到
    // 60 字內（pmc 翻譯後 55 字），只靠字數擋不住
    const otherCtl = Array.from(b.querySelectorAll('a[href], button')).some(c => !(c.tagName === 'A' && isAuthorProfileAnchor(c)));
    // 字樣只認「日期」：byline 字樣裡的作者前綴（by …）不算——作者一律靠作者頁連結認。
    // newrepublic 標題上方的專欄 kicker「BIT BY BIT」含「by」，當成作者列就把標題搬到它前面
    const ft = foldZhVariants(text);
    if (text && !otherCtl && text.length <= PRE_TITLE_META_TEXT_MAX &&
        (PRE_TITLE_DATE_RE.test(ft) || ft.match(RELATIVE_TIME_RE))) return 'meta';
    if (hasUnhiddenContentMedia(b) || /^(IMG|PICTURE|FIGURE|VIDEO)$/.test(b.tagName) || b.querySelector('picture, video')) return 'media';
    return null;
  }
  function relocateTitleBeforeMetaPreamble(articleEl, hidden, titleHead) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const anchor = findPreTitleAnchor(articleEl, titleHead);
    if (!anchor || !anchor.parentNode || !titleAnchorIsRendered(anchor, articleEl)) return;
    if (mainContentPrecedesAnchor(articleEl, anchor)) return;
    const branches = [];
    for (let chainNode = anchor; chainNode && chainNode !== articleEl; chainNode = chainNode.parentElement) {
      for (let sib = chainNode.previousElementSibling; sib; sib = sib.previousElementSibling) {
        if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
        // 沒畫出來的殼不算；<picture> / <video> 是內容媒體的標籤訊號（rect 還沒排版時也認，
        // 與 preTitleBranchIsProtected 同款）
        if (!norm(visibleRenderedText(sib)) && !hasUnhiddenContentMedia(sib) &&
            !(sib.matches && sib.matches('picture, video')) && !sib.querySelector('picture, video')) continue;
        branches.push(sib);
      }
    }
    if (!branches.length) return;
    let hasMeta = false;
    for (const b of branches) {
      const kind = preTitleMetaKind(b);
      if (!kind) return;
      if (kind === 'meta') hasMeta = true;
    }
    if (!hasMeta) return;
    // branches 依「由內到外、由近到遠」收集，最後一支＝DOM 序最前面
    const first = branches[branches.length - 1];
    const parent = anchor.parentNode;
    const next = anchor.nextSibling;
    first.parentNode.insertBefore(anchor, first);
    anchor.setAttribute('data-jread-relocated-title', '1');
    if (Array.isArray(hidden)) hidden.push({ el: anchor, __relocated: { parent, next } });
  }

  // v1.7.54：文章 header 區塊 guard（凌駕 strong keyword）。
  //
  // 結構訊號（非站點特判，硬規則 3）：wrapper 同時含 (a) 主標題 h1（沿用
  // wrapperH1IsMainTitle：canonical title 相符 或 文件第一個 h1）與 (b) 作者 /
  // 日期 meta（`<time>` 元素，或 class/id 帶 byline / dateline token 的後代）
  // ＝ CMS 的「文章 header」區塊（標題＋摘要＋主圖＋署名＋日期）。這種組合在
  // 任何站都只會出現在主文開頭，不會是 widget / 推薦列 / 廣告槽。
  //
  // 為何要凌駕 strong keyword：CSS-in-JS（emotion / styled-components）會把
  // **整條 style composition chain 的 fn 名稱**串進同一個 class，class 裡出現
  // 某個 token 不代表該元素自身帶那個語意。NYT Magazine 實測（Jimmy 2026-08-07
  // 回報「標題 / byline / hero image 都不見了」）：
  //   `css-1jaw3m-Header-marginTop-magazine-print-none-…-printHide-print-
  //    bylineTimestampToneFn`
  // 這支是文章 header 本體，class 中段的 `printHide` 只是它組合的其中一個
  // print-media helper（同一條 chain 共 22 段），卻命中 v1.7.26 的 strong token
  // `print[-_]?hide` → 跳過 H1 guard 與主文 guard、整塊 hide，標題 / 摘要 /
  // hero figure / byline / 日期一次全消失。真雜訊那兩支（`css-kkjaox-printHide`
  // 的空 wrapper、`css-81vji0-printHide` 的 Read 683 comments 鈕）token 是
  // composition 的末段、不含 h1，照常清除、不受本 guard 影響。
  //
  // 對稱風險：真雜訊 wrapper 剛好同時含主標 h1 + time（例如重複標題的付費牆
  // 卡片）會被誤豁免——但「誤殺標題成本高、漏清 widget 成本低」取捨明確
  // （同 v0.8.119 hero image guard），且 dialog / overlay 類另有規則兜底。
  // Substack `div.main-menu`（含站名 h1#wordlogo，v0.7.199 刻意讓 strong 跳過
  // H1 guard 的來源案例）無 time、無 byline class → 不享本豁免，行為不變。
  const BYLINE_META_ATTR_SEL =
    '[class*="byline" i], [class*="dateline" i], [id*="byline" i], [id*="dateline" i]';
  function wrapperIsArticleHeaderBlock(el) {
    if (!el || !el.querySelector) return false;
    if (!el.querySelector('h1')) return false;
    if (!wrapperH1IsMainTitle(el)) return false;
    if (el.querySelector('time')) return true;
    for (const cand of el.querySelectorAll(BYLINE_META_ATTR_SEL)) {
      if (keywordWrapperIsByline(cand)) return true; // token 邊界二次確認
    }
    return false;
  }

  function keywordWrapperIsProtected(el, articleEl) {
    if (wrapperIsArticleHeaderBlock(el)) return true;
    if (shouldHideByStrongKeyword(el)) return false;
    if (keywordWrapperIsByline(el)) return true;
    // v2.2.20：作者名 wrapper（sspai `el-popover__reference` 命中 popover 被當彈窗清）。
    // 短文字 + 在作者頁連結內或含作者頁連結＝文章頭署名；主文開始之後的不算
    //（文末作者卡有專屬規則）
    if (norm(el.textContent).length <= BYLINE_MAX_TEXT_LEN &&
        (isAuthorProfileAnchor(el.closest('a[href]')) || clusterContainsAuthorProfileLink(el)) &&
        !(articleEl && mainContentPrecedesWrapper(articleEl, el))) return true;
    // v0.8.119 autosport 修法：只被「非 strong keyword」命中、但內含 standalone
    // content image（hero / 內文大圖、非連結縮圖）的 wrapper 一律保留。
    // 場景：autosport.com（Motorsport CMS）主圖容器 class 為
    // `ms-entity-promo`（= 「主推內容實體」結構命名），其中 `promo` token 命中
    // NOISE_KEYWORD_RE 但該 div 內只有一張 hero <picture>（無 h1 / 無 p / 無
    // 文字），既有 h1 guard 與 main-content-p guard 全 miss → 整塊被 hide、
    // 主圖連帶 0×0 消失。通則依據：standalone content image（img 不包在
    // a/li 內、natural 或 rendered 達內容圖尺寸）是內容本身；圖片式廣告 /
    // promo banner 的圖幾乎都包在 <a>（點擊跳廣告主）→ containsStandaloneContentImg
    // 已用「img.closest('a, li')」排除。誤殺主圖（成本高）vs 漏清少數無連結
    // image banner（成本低）取捨明確，且與 narrowPromotedSiblings /
    // hideInsideArticleAbsoluteOverlays 既有的 standalone-media 保護一致。
    // strong keyword（billboard / sponsored / related 等明確廣告語意）在上方
    // 已 return false，不享本豁免——圖片式廣告 banner 照清。
    // v1.7.68：standalone content image 的保護加「wrapper 不在主文之後」條件。
    // 這條保護（v0.8.119 autosport）的語意是「hero / 內文大圖是內容本身」——
    // hero 依定義排在主文之前，`mainContentPrecedesWrapper` 對它必為 false、
    // 保護照舊。但主文已經開始之後才出現的 keyword wrapper 結構上不可能是主文
    // 容器，它裡面的大圖是促銷 / 導流插圖，不該靠這條免疫。
    // Jimmy 2026-08-08 實案（cw.com.tw，cage 補測 BLOCKED 站）：文末付費牆
    // `DIV.paywall.paywall--mask`（可見文字 15 chars：「訂閱天下解鎖完整內容」）
    // 內含一張 630×422 的訂閱方案宣傳圖（alt「線上+紙本閱讀」、不在 <a> 內）
    // → containsStandaloneContentImg 命中 → `paywall` keyword 被豁免、整塊促銷
    // 留在卡片末端。同一份 `mainContentPrecedesWrapper` 訊號已是 v1.7.19 對
    // CONTENT_BEARING_NOISE_RE 的判準，這裡只是把它前移到本條保護。
    if (containsStandaloneContentImg(el) &&
        !(articleEl && mainContentPrecedesWrapper(articleEl, el))) return true;
    if (el.querySelector && el.querySelector('h1') && wrapperH1IsMainTitle(el)) return true;
    if (articleEl && CONTENT_BEARING_NOISE_RE.test(markerOf(el))) {
      // v1.7.19 archive.ph WSJ 存檔頁翻譯後留言區實測：727 則留言的文字量佔
      // article 46%（英文）～51%（Shinkansen 翻譯後）——下方 0.5 佔比門檻是刀
      // 口，翻譯改變「正文散文 vs 留言短句」的字數壓縮比例，把佔比從門檻下推
      // 到門檻上 → 長 p 保護復活、萬餘 px 留言區整包殘留在文末。
      // 修法（翻譯無關結構訊號）：主文內容在 wrapper 之前（DOM order）已開始
      // → wrapper 是文中 / 文末附屬區塊（留言串 / 促捐信），不是主文容器 →
      // 不享長 p 保護。真主文 wrapper（twz paywall / article-with-comments-
      // wrapper）從文首就包住內容、前方無主文 → 不命中，仍走下方佔比 guard。
      if (mainContentPrecedesWrapper(articleEl, el)) return false;
      const articleLen = norm(articleEl.textContent).length;
      if (articleLen && norm(el.textContent).length < articleLen * 0.5) return false;
    }
    // v2.4.4：email 訂閱表單卡不享長 p 保護（Jimmy 2026-11-10 houseandgarden 文末
    // 「Get the latest houses and gardens in your inbox.」標題被擠成一字一行殘留）。
    // 卡內免責聲明 <p>（隱私權 / reCAPTCHA / 退訂說明，約 190 字）觸發下方「>= 100
    // 字段落＝主文」→ newsletter class 命中卻被豁免；form 與副標各自被清、剩標題＋
    // 聲明塞在原本的窄欄。結構訊號（翻譯無關）：wrapper 內有 email 輸入欄的
    // <form>，且主文在它之前已開始——主文容器不會在主文開始後才出現，所以文首就
    // 包住整篇的 paywall 類 class wrapper（twz）不受影響
    // v2.5.30：但 wrapper 自己裝著文章大半的字（≥ 一半）時，它就是主文容器，裡面那個
    // 表單只是站方插在文中的訂閱卡——照舊享長 p 保護（twz.com page rounds 實證：
    // 主文 wrapper `entry-content … paywall` 的第一個子元素是站方插入的 newsletter
    // aside（含 email 輸入欄），wrapper 之前有一段 140 字的副標 → 上面兩個條件都成立、
    // 23,956 字主文整塊被藏，卡內只剩標題、作者、首圖。翻譯輪反而正常，因為副標譯成
    // 中文後不到 100 字、「主文已開始」不成立——同一頁兩輪結果相反）。
    // 佔比是翻譯無關的訊號（分子分母同時被翻譯）；訂閱卡的字只佔文章零頭
    //（houseandgarden 那張卡約 250 字），不會因此復活
    if (articleEl && containsEmailSignupForm(el) && mainContentPrecedesWrapper(articleEl, el) &&
        !wrapperHoldsMostOfArticle(el, articleEl)) return false;
    return wrapperContainsMainContentP(el);
  }
  // 2026-11-15 review A-10：改問訂閱表單規則的 isEmailInput（type=email，或 type=text
  // 且 name / id / placeholder 帶 mail），不再自帶一份只認「<form> 內 type=email」的
  // 判定——合成頁真 Chromium 實證：同一張卡把輸入欄換成 `type="text" name="email"`
  // 或拿掉 <form>（裸 div 包輸入欄，gvm 城市學型），v2.4.4 的修法就不生效、標題＋
  // 免責聲明照樣殘留。
  // v2.5.30：wrapper 的文字量達文章一半＝主文容器本身（見 keywordWrapperIsProtected）
  function wrapperHoldsMostOfArticle(el, articleEl) {
    const articleLen = norm(articleEl.textContent).length;
    return articleLen > 0 && norm(el.textContent).length >= articleLen * 0.5;
  }
  function containsEmailSignupForm(el) {
    if (!el.querySelectorAll) return false;
    for (const input of el.querySelectorAll('input')) if (isEmailInput(input)) return true;
    return false;
  }

  // v0.8.45：H1 guard 限縮。slate.com 實測 newsletter signup 區把 CTA
  // 「Sign up for Executive Dysfunction」放在 <h1 class="newsletter-signup__
  // headline">——舊版「含 h1 一律保留」被視覺大字濫用的 h1 騙過，
  // `newsletter[\w-]*` keyword 命中卻被豁免。主文標題 h1 的結構特徵：
  //   (a) 文字與 canonical title（og:title / document.title 去站名）相等或
  //       互為前綴（站點 h1 常帶副標、og:title 常截斷）；或
  //   (b) 是文件第一個 h1——翻譯 extension 改寫 h1 文字後 (a) 必失敗，
  //       但主標的「文件首個 h1」位置不變（translate-first 場景靠這條）。
  // 兩者皆否（newsletter headline 在主標之後、文字與標題無關）→ 不享保護。
  // canonical 取不到時退回保守保護（與舊版行為一致，寧可漏清不誤殺）。
  function wrapperH1IsMainTitle(el) {
    const h1 = el.querySelector('h1');
    if (!h1) return false;
    if (document.querySelector('h1') === h1) return true; // (b) 文件第一個 h1
    // canonical title 推導走單一資料源（v1.6.29 合一）。與舊 inline 版唯一語意差：
    // og:title 內容 normTitle 後為空（純空白/標點）時，舊版 canonical=''→保守保護，
    // 新版 fallback 到 document.title 再比對——og:title 存在但全空白是病態頁面，
    // 統一語意優於保留該病態分支。
    const canonical = getCanonicalTitleText();
    // 無 canonical / 短到不能比對：保守保護（門檻走 canonicalTitleIsComparable，
    // 與子樹掃描同一把尺——review A-28）
    if (!canonicalTitleIsComparable(canonical)) return true;
    const h1Text = normTitle(h1.textContent || '');
    if (!h1Text) return false;
    return h1Text === canonical || h1Text.startsWith(canonical) || canonical.startsWith(h1Text);
  }

  // <a> 的「內容圖連結」豁免：lightbox / photoswipe / 看原圖。三道判定：
  //   - href 指向圖片檔（v0.7.212：不依賴圖片載入與否，解 lazy timing bug）
  //   - 內含已載入的大圖（natural / rendered 尺寸）
  //   - 內含 lazy 內容圖（data-src / srcset 帶真實 URL、非 placeholder）
  function anchorIsContentImageLink(a) {
    const href = (a.getAttribute && a.getAttribute('href')) || '';
    if (href && IMG_URL_RE.test(href)) return true;
    const img = a.querySelector && a.querySelector('img');
    if (!img) return false;
    // 內容圖 vs icon 判別（v1.6.13）：icon / CTA 圖標在「兩維皆小」（社群鈕、
    // 支持鈕、分享鈕多 <= 64px 見方）；內容縮圖（含 RSS feed 190×125 這種小
    // hero）至少較長一維遠超 icon 尺度、且兩維皆大於 icon 見方。原本硬性
    // 200×100 landscape 門檻把 190px 寬的 RSS thumbnail hero 誤判成 icon-only
    // CTA 砍掉（Miniflux 分享頁 Autocar 主圖消失實證）。改用 min/max：兩維
    // 皆 >= 64（超過任何 icon 見方）且較長維 >= 100（明確非圖標）才算內容圖。
    const isContentSize = (w, h) => {
      const lo = Math.min(w, h), hi = Math.max(w, h);
      return lo >= 64 && hi >= 100;
    };
    const natOk = isContentSize(img.naturalWidth, img.naturalHeight);
    const rect = img.getBoundingClientRect();
    const renOk = isContentSize(rect.width, rect.height);
    const hasLazyContentSrc = LAZY_SRC_ATTRS.some(at => {
      const v = img.getAttribute(at);
      return v && !LAZY_PLACEHOLDER_RE.test(v) && !SPACER_SRC_RE.test(v);
    }) || !!(img.getAttribute('srcset') || img.getAttribute('data-srcset'));
    return natOk || renOk || hasLazyContentSrc;
  }

  // button 的主文媒體豁免（v0.7.11 Medium click-to-zoom）：button 內含
  // img/picture/video = 主文載體、非純 CTA，hide 掉連圖片都看不見
  // v2.5.26：圖示尺寸的 <img> 不算主文媒體。toss.tech 文末分享鈕
  // `<button><img 32×32>공유하기</button>`、note.com 打賞卡的頭像鈕 `<button><img
  // 32×32></button>` 都因為「內含 img」被豁免、留在版面上（分享鈕在原文頁可見；
  // 譯成「分享」後才被連結文字規則清掉＝只有翻譯後才乾淨）。判定只認「量得到、
  // 而且兩維都小於圖示上限」的圖：還沒排版（rect 0，jsdom 與 lazy 未載入）、
  // <picture>、<video> 一律照舊當內容，不冒險藏掉點擊放大的主文圖
  const BUTTON_ICON_IMG_MAX = 64;
  // v2.5.51：單張 <img> 是圖示尺寸——站方寫明的 width／height 都 < BUTTON_ICON_IMG_MAX，
  // 或量得到、兩維都 < 上限（lazy 未載入的頭像量不到，靠寫明的尺寸）。<picture> 看裡面的
  // <img>；<video> 與量不到又沒寫尺寸的圖一律不算（不冒險把內容圖當圖示）。narrow 的主文媒體保護用
  function isIconImgByDeclaredOrRenderedSize(m) {
    if (m && m.tagName === 'PICTURE') m = m.querySelector('img'); // <picture> 看它裝的那張圖
    if (!m || m.tagName !== 'IMG') return false;
    const aw = parseInt(m.getAttribute('width') || '', 10);
    const ah = parseInt(m.getAttribute('height') || '', 10);
    if (aw > 0 && ah > 0) return aw < BUTTON_ICON_IMG_MAX && ah < BUTTON_ICON_IMG_MAX;
    let r = null;
    try { r = m.getBoundingClientRect(); } catch (_) { return false; }
    return !!r && r.width > 0 && r.height > 0 && r.width < BUTTON_ICON_IMG_MAX && r.height < BUTTON_ICON_IMG_MAX;
  }
  // v3.8.3：輪播的導覽縮圖不是主文媒體。圖庫下方那排縮圖每張是
  // `<li role="button" aria-controls="<主圖那張 slide 的 id>">`（Splide nav、「Go to slide N」），
  // 縮圖就是被它控制的那張大圖的小尺寸版本——大圖已經在主文裡，縮圖只是遙控器
  // （topspeed 圖庫，Jimmy 2026-11-29：縮圖列在閱讀模式被壓成細線）。網址帶不同尺寸參數，
  // hideDuplicateImageIndexBlocks（要求網址完全相同）不會命中。
  // 判定看 ARIA 結構（aria-controls 指向的元素）、不比網址：被控制的元素存在、不是按鈕的
  // 祖先或子孫、本身含媒體、而且沒被藏起來（燈箱 dialog 平常是 display:none，點圖放大的
  // 按鈕 aria-controls 指向它時照舊當主文媒體保護）
  function isNavThumbButton(btn) {
    const ids = String((btn.getAttribute && btn.getAttribute('aria-controls')) || '').split(/\s+/).filter(Boolean);
    if (!ids.length) return false;
    const doc = btn.ownerDocument;
    for (const id of ids) {
      const t = doc.getElementById(id);
      if (!t || t === btn || t.contains(btn) || btn.contains(t)) continue;
      if (!t.querySelector('img, picture, video')) continue;
      // hidden 屬性另外看：站方樣式把 [hidden] 蓋成看得到的時候仍當收合中
      if (t.closest('[hidden]')) continue;
      if (isRenderedInChain(t, NS.SITE_HIDDEN_SIGNALS.DISPLAY)) return true;
    }
    return false;
  }
  // 導覽縮圖清掉後，裝縮圖的那一排（站方給了固定高度，topspeed 是 93px）變成空框：
  // 往上找「除了被藏的縮圖之外沒有任何字或媒體」的最外層祖先一起藏。不越過主文根、
  // 不越過含被控制元素（大圖輪播）的那一層
  function hasShownContent(el) {
    const isHiddenInside = (n) => {
      for (let p = n; p && p !== el.parentElement; p = p.parentElement) {
        if (p.nodeType === 1 && p.dataset && p.dataset.jreadHidden === '1') return true;
      }
      return false;
    };
    for (const m of el.querySelectorAll('img, picture, video, iframe, canvas, svg')) {
      if (!isHiddenInside(m)) return true;
    }
    const doc = el.ownerDocument;
    const tw = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
    for (let t = tw.nextNode(); t; t = tw.nextNode()) {
      if (t.nodeValue && t.nodeValue.trim() && !isHiddenInside(t.parentElement)) return true;
    }
    return false;
  }
  function hideEmptiedNavThumbStrips(articleEl, navBtns, hidden) {
    for (const btn of navBtns) {
      const doc = btn.ownerDocument;
      const targets = String(btn.getAttribute('aria-controls') || '').split(/\s+/)
        .map((id) => id && doc.getElementById(id)).filter(Boolean);
      let strip = null;
      for (let p = btn.parentElement; p && p !== articleEl && articleEl.contains(p); p = p.parentElement) {
        if (targets.some((t) => p.contains(t))) break;
        if (hasShownContent(p)) break;
        strip = p;
      }
      if (strip) hide(strip, hidden);
    }
  }
  function buttonWrapsContentMedia(btn) {
    if (!btn.querySelector) return false;
    if (isNavThumbButton(btn)) return false;
    if (btn.querySelector('picture, video')) return true;
    const imgs = btn.querySelectorAll('img');
    if (!imgs.length) return false;
    for (const img of imgs) {
      let r = null;
      try { r = img.getBoundingClientRect(); } catch (_) { /* 量不到當內容 */ }
      if (!r || !(r.width > 0) || !(r.height > 0)) return true;
      if (r.width >= BUTTON_ICON_IMG_MAX || r.height >= BUTTON_ICON_IMG_MAX) return true;
    }
    return false;
  }

  // ---- 主文內：所有 interactive button 一律 hide --------------------------
  // Jimmy 2026-04-23 明確要求：reader mode 下不需要任何按鈕（分享 / 訂閱 /
  // 追蹤 / 讚 / 收藏 / 播放 / 展開 / 任何 CTA / 任何 interactive）。
  // reader mode 的定位是「純閱讀」——所有 button 類 interactive 都是雜訊。
  //
  // 範圍：`<button>` + `[role="button"]` + `<input type="button|submit|reset">`。
  // 不受 `PRESERVE_SEL`（summary/figure/figcaption/blockquote）保護影響——
  // figure 內的 expand/zoom 按鈕、figcaption 內的展開按鈕也一律清掉。
  //
  // 風險評估：極低。reader mode 下使用者只閱讀、不會操作按鈕；主文正文
  // 從不用 `<button>` 排版文字。極少數 code demo / interactive widget 會
  // 被誤殺，但 reader mode 本就不適合跑 interactive demo（應該回原站）。
  // v0.8.48 theverge 修法：byline 內「作者名 chip」豁免。theverge 把 byline
  // 作者名做成 `<span role="button">Andrew Liszewski</span>`（點開 hover
  // card），無條件清 button 後 byline 只剩「by and」——作者署名消失（B 類）。
  // 豁免條件全部成立才算作者名 chip（與「所有 interactive button 一律清」
  // 硬教訓的張力以最窄結構特徵收斂）：
  //   - 只豁免 [role="button"] 偽 button（真 <button> / <input> 照清——主文
  //     語意內容不會用真 button tag 呈現）
  //   - 純文字（不含 svg / img icon）、1-40 chars、不命中 NOISE_LINK_TEXT_RE
  //     CTA 字樣（share / follow / comments 等照清）
  //   - 處於 byline 語境：往上最近的 textLen <= 200 block 祖先，文字開頭
  //     命中 BYLINE_TEXT_RE（by X / 日期 / 撰文：）
  // byline 語境文字量要排除巢狀 <aside>（theverge 實測：作者 hover-card bio
  // 是 byline span 內的 ASIDE、168 chars，會把每層祖先 textLen 撐爆 200 讓
  // 語境判定永遠 fail）。aside 語意 = 次要內容，不算 byline 本文。
  function textSansAsides(el) {
    let t = norm(el.textContent || '');
    if (el.querySelectorAll) {
      for (const a of el.querySelectorAll('aside')) {
        const at = norm(a.textContent || '');
        if (at) t = t.replace(at, '');
      }
    }
    return norm(t);
  }

  // 「byline 容器內有作者 hover-card」（v2.2.20 的翻譯無關結構訊號；review A-03(a)
  // 把 absolute overlay 規則與 isBylineNameChip 各寫的一份併成這裡）。hover-card＝
  // <aside> 內含作者頁連結。兩個呼叫端與 byline 容器的相對位置不同，留成參數、
  // 不強行合一：
  //   scopeInsideBox = false：scopeEl 是外層區塊，看它裡面第一個 byline 容器內的 aside
  //   scopeInsideBox = true ：scopeEl（chip 的近祖先）自己位在 byline 容器內，看
  //                           scopeEl 裡的 aside——反過來「scope 內含 byline 容器」
  //                           不算，否則與 byline 同層的 Link / Share chip 會跟著免清
  // 與舊實作唯一的差別：true 那支原本只看第一個 <aside>，現在看全部（作者 chip 內
  // 另有一個非作者 aside 排在前面時才不同；中英 39 份快照與 fixture 全集新舊輸出相同）
  const BYLINE_BOX_SEL = '[class*="byline" i]';
  function bylineBoxHasAuthorHoverCard(scopeEl, scopeInsideBox) {
    if (!scopeEl || !scopeEl.querySelectorAll) return false;
    const root = scopeInsideBox
      ? (scopeEl.closest && scopeEl.closest(BYLINE_BOX_SEL) ? scopeEl : null)
      : scopeEl.querySelector(BYLINE_BOX_SEL);
    if (!root) return false;
    for (const a of root.querySelectorAll('aside')) {
      if (clusterContainsAuthorProfileLink(a)) return true;
    }
    return false;
  }

  // 不排除內含小 svg/img——theverge 作者 chip 帶 hover-card caret icon 實測。
  // icon-only button 由「文字 1-40 chars」條件自然排除。最後一道「chip 文字
  // 必須出現在 byline 句頭內」是防 Link / Share / Gift 類 chip 借同一個
  // byline 祖先語境矇混的 forcing 條件（作者名必在「by …」句中、widget
  // chip 文字不在）。
  function isBylineNameChip(btn) {
    if (!btn.matches || !btn.matches('[role="button"], a[type="button"]')) return false;
    if (btn.matches('button, input')) return false;
    const t = norm(btn.textContent || '');
    if (!t.length || t.length > 40) return false;
    if (NOISE_LINK_TEXT_RE.test(foldZhVariants(t))) return false;
    let cur = btn.parentElement;
    for (let hops = 0; cur && hops < 6; hops++) {
      // v2.2.20：翻譯無關的結構訊號。「By X」譯成「作者：X」「由 X」，下方 BYLINE_TEXT_RE
      // 就接不住（theverge 兩站翻譯輪作者消失）。chip 自帶作者 hover-card（aside 內有
      // 作者頁連結）且位在 byline 容器內＝作者名，Link / Share 類 chip 沒有這個 aside；
      // 文末「追蹤作者」chip 也有 aside，但不在 byline 容器內。
      if (hops <= 2 && bylineBoxHasAuthorHoverCard(cur, true)) return true;
      const ct = textSansAsides(cur);
      if (ct.length > 200) return false;
      if (bylineTextProtects(ct.slice(0, 60))) {
        // 作者名出現在「by …」與日期段之間；Link/Share/Gift 類 widget chip
        // 排在日期之後。只在日期段開始前的片段找 chip 文字（無日期則取前
        // 160 chars——該 hop 通常只有「by 名單」本身）。
        const dateIdx = ct.search(/\b\d{4}\b|\d{1,2}:\d{2}/);
        const head = dateIdx > 0 ? ct.slice(0, dateIdx) : ct.slice(0, 160);
        return head.includes(t);
      }
      cur = cur.parentElement;
    }
    return false;
  }

  // v1.8.2：lazy 影片嵌入佔位框內的播放鍵豁免（Jimmy 2026-09-01 裁定）。
  // pansci.asia 這類站用 WP Rocket 的 lazy YouTube——點播才 mount iframe，
  // 未點播時框內是「縮圖 img + 填滿式 play 按鈕」。無條件清 button 會讓影片
  // 變成點不動的死圖；而同一支 YouTube 影片若站方沒 lazy 化（iframe 直接在
  // DOM 裡），播放鍵在 iframe 內部、reader 根本管不到、照樣能播——豁免前
  // 兩種嵌入的行為不一致，豁免後一致。
  // 豁免條件（結構訊號，最窄收斂，與「所有 button 一律清」硬教訓的張力比照
  // buttonWrapsContentMedia / isBylineNameChip 的處理）：
  //   - button 自身 computed position: absolute（責任是填滿佔位框的 overlay，
  //     不是排在文流裡的 CTA）
  //   - 往上 4 層內有 aspect padding-hack 佔位框（NS.isAspectPlaceholderFrame，
  //     與 styler 的 lazy embed 偵測同一把尺），且框內有媒體
  // 分享 / 訂閱 / 追蹤 / 展開類按鈕不在 padding-hack 佔位框內，照清不誤。
  // v2.5.18：背景圖影片佔位殼（<lite-youtube> 這類，縮圖畫在殼的 background-image、
  // 沒有 <img>、不是 padding hack 框）的播放鍵同樣豁免（Jimmy 2026-11-17 裁定）。
  // 六道結構 gate 的單一資料源在 NS.findBgFacadeFrame；併進這支函式讓靜態 / keyword /
  // 動態四個呼叫點一起跟到，不各寫一份。
  function isEmbedPlaceholderPlayButton(btn) {
    if (NS && typeof NS.findBgFacadeFrame === 'function' && NS.findBgFacadeFrame(btn)) return true;
    if (!NS || typeof NS.isAspectPlaceholderFrame !== 'function') return false;
    const win = btn.ownerDocument && btn.ownerDocument.defaultView;
    if (!win || !win.getComputedStyle) return false;
    let cs;
    // 只吞 SyntaxError（jsdom nwsapi 對站點 selector 的既知行為）
    try { cs = win.getComputedStyle(btn); } catch (e) {
      if (e && e.name === 'SyntaxError') return false;
      throw e;
    }
    if (!cs || cs.position !== 'absolute') return false;
    let cur = btn.parentElement;
    for (let hops = 0; cur && hops < 4; hops++) {
      if (NS.isAspectPlaceholderFrame(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  // ---- 「按鈕其實是內文」：留文字、去掉按鈕外殼（v2.5.28）-------------------
  // Jimmy 2026-11-19 核可，「所有 interactive button 一律清」的第三個例外（前兩個：
  // 選取工具列、影片佔位殼播放鍵）。有些站把一段內文做成按鈕（點了跳出補充資訊），
  // 整顆清掉後內文缺一塊：
  //   - pmc 引用列：`<div><button>World J Radiol</button></div>. 2017 Feb 28;9(2):27–33.`
  //     期刊名是真 <button>，清掉後剩「. 2017 Feb 28;…」殘句
  //   - MDN 相容性表：每一格的版本號是 shadow root 內的 <button>（點開看備註），
  //     清掉整張表只剩空格
  // 做法不是「放行按鈕」：文字留下，按鈕的外觀（底色 / 框線 / 內距 / 游標 / 字型）
  // 改成一般行內文字、點擊攔掉——留下來的是內文，不是控制項。
  //
  // 判定（isContentTextButton，全部成立；語料庫 169 頁普查只命中上面兩站）：
  //   共同條件：
  //     - <button> 或非連結的 [role="button"]（<input> 的字在 value 不在 DOM；用連結
  //       做成的按鈕不在此列，照清）
  //     - 有字、至少含一個文字或數字字元（「×」「+」「▾」這類符號鈕不算）、≤ 60 字
  //     - 不含媒體 / 表單控制項 / 巢狀按鈕
  //     - 文字不是 CTA 字樣（NOISE_LINK_TEXT_RE / STRICT：分享、訂閱、追蹤、下載…）
  //   再加下面兩種位置之一：
  //     (a) 表格格子的唯一內容：按鈕在 <td> / <th> 內，而且格子的文字就等於按鈕的文字
  //         ——清掉這一格就空了。格子裡另有文字的按鈕（標題旁的排序鈕、展開鈕）照清；
  //         表單 / role="grid"（日期選擇器這類互動格）裡的不算
  //     (b) 句子的一部分：按鈕（或只包它一個的外殼，最多 3 層）後面緊接的文字節點
  //         以句中 / 句末標點開頭（. , ; : 、 。 ） ] 等）——清掉它，後面的文字就變成
  //         標點開頭的殘句。只是「旁邊有字」不算（"Have an account? [Sign In]"、
  //         "…applicable to this article? [Yes]" 普查都是雜訊）
  // 翻譯無關：兩種位置都是 DOM 結構；(b) 的標點集合含全形，譯文把 "." 換成「。」照樣命中
  const BTN_TEXT_ATTR = 'data-jread-btn-text';
  const BTN_TEXT_MAX_LEN = 60;
  const BTN_TEXT_HAS_WORD_RE = /[\p{L}\p{N}]/u;
  const BTN_TEXT_TAIL_PUNCT_RE = /^[.,;:、。，；：)）\]」』]/;
  const BTN_TEXT_WRAP_MAX_HOPS = 3;
  function isMeaningfulChildNode(n) {
    if (n.nodeType === 3) return /\S/.test(n.nodeValue || '');
    return n.nodeType === 1;
  }
  function isContentTextButton(btn) {
    if (!btn || !btn.matches || !btn.matches('button, [role="button"]')) return false;
    if (btn.tagName === 'A' || btn.tagName === 'INPUT') return false;
    const t = norm(btn.textContent || '');
    if (!t.length || t.length > BTN_TEXT_MAX_LEN) return false;
    if (!BTN_TEXT_HAS_WORD_RE.test(t)) return false;
    if (btn.querySelector('img, picture, video, iframe, canvas, input, select, textarea, button, [role="button"]')) return false;
    const folded = foldZhVariants(t);
    if (NOISE_LINK_TEXT_RE.test(folded) || NOISE_LINK_TEXT_STRICT_RE.test(folded)) return false;
    // (a) 表格格子的唯一內容
    const cell = btn.closest('td, th');
    if (cell) {
      if (cell.closest('form, [role="grid"], [role="application"]')) return false;
      return norm(cell.textContent || '') === t;
    }
    // (b) 句子的一部分：後面緊接標點開頭的文字
    let cur = btn;
    for (let hops = 0; hops <= BTN_TEXT_WRAP_MAX_HOPS; hops++) {
      let next = cur.nextSibling;
      while (next && next.nodeType === 8) next = next.nextSibling; // 跳過註解節點
      if (next) {
        return next.nodeType === 3 && BTN_TEXT_TAIL_PUNCT_RE.test(next.nodeValue || '');
      }
      const par = cur.parentElement;
      if (!par) return false;
      let meaningful = 0;
      for (const n of par.childNodes) if (isMeaningfulChildNode(n)) meaningful++;
      if (meaningful !== 1) return false;
      cur = par;
    }
    return false;
  }

  // 去殼：只動「按鈕外觀」這幾個屬性，不動 display / 寬高 / 內部排版（MDN 的格子按鈕
  // 內部是站方排好的版本號＋圖示，改 display 會把格子排壞）。全部走 addStyleResets，
  // 退出閱讀模式逐項還原並移除標記
  const BTN_TEXT_SHELL_STYLE = {
    'appearance': 'none', '-webkit-appearance': 'none',
    'background-color': 'transparent', 'background-image': 'none',
    'border-style': 'none', 'border-radius': '0', 'box-shadow': 'none', 'outline-style': 'none',
    'padding-top': '0', 'padding-right': '0', 'padding-bottom': '0', 'padding-left': '0',
    'margin-top': '0', 'margin-right': '0', 'margin-bottom': '0', 'margin-left': '0',
    'font-family': 'inherit', 'font-size': 'inherit', 'font-weight': 'inherit',
    'font-style': 'inherit', 'line-height': 'inherit', 'letter-spacing': 'inherit',
    'color': 'inherit', 'text-align': 'inherit', 'text-decoration-line': 'none',
    'cursor': 'auto', 'user-select': 'text', '-webkit-user-select': 'text',
    'min-width': '0', 'min-height': '0'
  };
  // 判定＋套用的單一入口（靜態預掃、shadow、動態 observer 都走這支）。回傳 true＝
  // 這顆是內文按鈕、已去殼，呼叫端不要 hide。已標記的直接回 true（冪等）
  function keepButtonAsText(btn, hidden) {
    if (!btn || !btn.hasAttribute) return false;
    if (btn.hasAttribute(BTN_TEXT_ATTR)) return true;
    if (btn.dataset && btn.dataset.jreadHidden === '1') return false;
    if (!isContentTextButton(btn)) return false;
    const prev = snapshotStyles(btn, Object.keys(BTN_TEXT_SHELL_STYLE));
    applyImportant(btn, BTN_TEXT_SHELL_STYLE);
    btn.setAttribute(BTN_TEXT_ATTR, '1');
    addStyleResets(hidden, [{ el: btn, prev, __removeAttr: BTN_TEXT_ATTR }]);
    // 下拉箭頭這類裝飾圖示跟著外殼一起拿掉（svg 不含文字，textContent 判定不受影響）
    for (const svg of btn.querySelectorAll('svg')) hide(svg, hidden);
    installBtnTextClickBlock(btn, hidden);
    return true;
  }
  // 點擊攔截：留下來的是文字，不該再跳出站方的選單 / 備註列（閱讀模式下那些浮層
  // 本來就被清掉，點了只會讓版面跳動）。一個 window capture listener 管全部標記過的
  // 按鈕（composedPath 看得到 shadow root 內的按鈕）；restore() 移除
  function installBtnTextClickBlock(btn, hidden) {
    if (!hidden || hidden.__btnTextClickBlock) return;
    const win = btn.ownerDocument && btn.ownerDocument.defaultView;
    if (!win || !win.addEventListener) return;
    const handler = (ev) => {
      const path = (ev.composedPath && ev.composedPath()) || [ev.target];
      for (const n of path) {
        if (n && n.nodeType === 1 && n.hasAttribute && n.hasAttribute(BTN_TEXT_ATTR)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
      }
    };
    win.addEventListener('click', handler, true);
    hidden.__btnTextClickBlock = { win, handler };
  }
  function removeBtnTextClickBlock(hidden) {
    const rec = hidden && hidden.__btnTextClickBlock;
    if (!rec) return;
    try { rec.win.removeEventListener('click', rec.handler, true); } catch (_) { /* window 已不在 */ }
    hidden.__btnTextClickBlock = null;
  }
  // 靜態預掃：排在所有 hide 規則之前。按鈕會被好幾條規則各自碰到（keyword、覆蓋層、
  // 空殼、按鈕一律清），逐條加豁免必漏——先標記，再由 hide() 入口統一擋（比照公式
  // 單元的守法）。外層容器整塊被清（留言區、推薦卡）不受影響：那時被藏的是容器
  function markContentTextButtons(root, hidden, depth) {
    if (!root || !root.querySelectorAll || depth > SHADOW_BTN_MAX_DEPTH) return;
    for (const btn of root.querySelectorAll('button, [role="button"]')) keepButtonAsText(btn, hidden);
    for (const host of root.querySelectorAll('*')) {
      if (host.shadowRoot) markContentTextButtons(host.shadowRoot, hidden, depth + 1);
    }
  }

  function hideInsideArticleAllButtons(articleEl, hidden) {
    const navThumbs = [];
    for (const btn of articleEl.querySelectorAll(INTERACTIVE_BTN_SEL)) {
      if (btn !== articleEl && !(btn.dataset && btn.dataset.jreadHidden === '1') &&
          btn.querySelector && btn.querySelector('img, picture, video') && isNavThumbButton(btn)) navThumbs.push(btn);
      if (btn === articleEl) continue;
      if (btn.contains && btn.contains(articleEl)) continue;
      if (btn.dataset && btn.dataset.jreadHidden === '1') continue;
      // 媒體 button 豁免：見 buttonWrapsContentMedia（v0.7.11 Medium
      // click-to-zoom 修法；v0.8.36 抽共用 guard 供動態 path 同步使用）
      if (buttonWrapsContentMedia(btn)) continue;
      // byline 作者名 chip 豁免（v0.8.48 theverge，見 isBylineNameChip）
      if (isBylineNameChip(btn)) continue;
      // lazy 影片佔位框的播放鍵豁免（v1.8.2 pansci，見 isEmbedPlaceholderPlayButton）
      if (isEmbedPlaceholderPlayButton(btn)) continue;
      // v2.5.28：內文按鈕留文字、去殼（見 isContentTextButton）
      if (keepButtonAsText(btn, hidden)) continue;
      hide(btn, hidden);
    }
    // v3.8.3：導覽縮圖清掉後收掉空掉的縮圖列（見 isNavThumbButton）
    hideEmptiedNavThumbStrips(articleEl, navThumbs.filter((b) => b.dataset && b.dataset.jreadHidden === '1'), hidden);
    hideShadowButtons(articleEl, hidden, 0);
    hideTabStrips(articleEl, hidden);
  }

  // v2.5.26：開放 shadow root 裡的按鈕（MDN 實證：程式碼範例的 Copy、相容性表的
  // Settings、回饋區的 Yes / No 都是 <mdn-button> 的 shadow 內真 <button>）。
  // querySelectorAll 不穿透 shadow root，「按鈕一律清」對 web component 站整組失效
  // ——這不是新規則，是同一條規則補上漏掉的 path。
  // 兩道保守 guard（都是「少清」方向）：
  //   - shadow root 內有媒體（img / picture / video / iframe / canvas）→ 整個 root 不動：
  //     <lite-youtube> 這類影片佔位元件的播放鍵住在 shadow 裡，isEmbedPlaceholderPlayButton
  //     往上找殼的 walk 跨不出 shadow root，判不了就不清
  //   - 內文按鈕（isContentTextButton）→ 留文字、去殼：MDN 相容性表每一格的版本號是
  //     一顆「點開看備註」的 <button>，清掉整張表只剩空格。v2.5.26 是「格子裡的按鈕
  //     整顆不動」，v2.5.28 改成與 light DOM 同一支判定（格子裡另有文字的按鈕照清）
  // 只在靜態 clean 跑：MutationObserver 看不到 shadow root 內的變動，晚渲染的元件
  // 由 clean 之後的重測輪（1s / 3s）再掃到
  const SHADOW_BTN_MAX_DEPTH = 4;
  function hideShadowButtons(root, hidden, depth) {
    if (!root || !root.querySelectorAll || depth > SHADOW_BTN_MAX_DEPTH) return;
    for (const host of root.querySelectorAll('*')) {
      const sr = host.shadowRoot;
      if (!sr || !sr.querySelectorAll) continue;
      if (host.dataset && host.dataset.jreadHidden === '1') continue;
      if (!sr.querySelector('img, picture, video, iframe, canvas')) {
        for (const btn of sr.querySelectorAll(INTERACTIVE_BTN_SEL)) {
          if (btn.dataset && btn.dataset.jreadHidden === '1') continue;
          if (keepButtonAsText(btn, hidden)) continue;
          hide(btn, hidden);
        }
      }
      hideShadowButtons(sr, hidden, depth + 1);
    }
    if (depth === 0) hideEmptyBoxesBesideClearedButtons(root, hidden, 0);
  }

  // v2.5.33：按鈕清光後，同一層「只等按鈕觸發才會有內容」的空框一起清。
  // MDN「Try it」實證：Run / Reset 照「按鈕一律清」清掉後，旁邊的輸出框
  // （<mdn-play-console>，有框線與底色、裡面連 shadow 內都沒有字）永遠不會有內容，
  // 閱讀模式下只剩一塊空灰框（Jimmy 2026-11-20 裁定：按鈕照清、空框清掉）。
  // 結構 gate（全部成立才清）：
  //   - 按鈕列：一個元素的子元素全是「已被藏的按鈕」或「shadow 內按鈕全被藏的元件」，至少一顆
  //   - 空框：按鈕列的兄弟；連同所有 shadow root 都沒有文字、媒體、表單控制項；
  //     高 ≥ 24px；有框線或不透明底色（看得出是一個框）
  // 空掉的按鈕列本身也收掉（不留佔位寬度）。只在主文範圍內、靜態 clean 時跑
  const EMPTY_BOX_CONTENT_SEL = 'img, picture, video, iframe, canvas, svg, input, textarea, select, object, embed';
  function deepRenderedText(el, depth) {
    let t = norm(el.textContent || '');
    if (t || depth > SHADOW_BTN_MAX_DEPTH) return t;
    const walk = (n) => {
      if (n.shadowRoot) t += norm(deepRenderedTextOfRoot(n.shadowRoot, depth + 1));
      for (const c of n.children || []) { if (t) return; walk(c); }
    };
    walk(el);
    return t;
  }
  function deepRenderedTextOfRoot(sr, depth) {
    let t = '';
    for (const c of sr.children || []) {
      if (/^(STYLE|SCRIPT|TEMPLATE|LINK)$/.test(c.tagName)) continue;
      t += deepRenderedText(c, depth);
      if (t) break;
    }
    return t;
  }
  function deepHasContentEl(el, depth) {
    if (el.matches && el.matches(EMPTY_BOX_CONTENT_SEL)) return true;
    if (el.querySelector && el.querySelector(EMPTY_BOX_CONTENT_SEL)) return true;
    if (depth > SHADOW_BTN_MAX_DEPTH) return true; // 量不完就當有內容（少清方向）
    const all = [el].concat(Array.from(el.querySelectorAll ? el.querySelectorAll('*') : []));
    for (const n of all) {
      if (n.shadowRoot && deepHasContentEl(n.shadowRoot, depth + 1)) return true;
    }
    return false;
  }
  function isClearedButtonOnly(el) {
    if (el.dataset && el.dataset.jreadHidden === '1') return el.matches && el.matches(INTERACTIVE_BTN_SEL);
    const sr = el.shadowRoot;
    if (!sr || !sr.querySelectorAll) return false;
    const btns = Array.from(sr.querySelectorAll(INTERACTIVE_BTN_SEL));
    return btns.length > 0 && btns.every((b) => b.dataset && b.dataset.jreadHidden === '1');
  }
  function isClearedButtonRow(el) {
    const kids = Array.from(el.children || []);
    return kids.length > 0 && kids.every(isClearedButtonOnly);
  }
  function isEmptyFramedBox(el) {
    if (!el || (el.dataset && el.dataset.jreadHidden === '1')) return false;
    if (deepRenderedText(el, 0)) return false;
    if (deepHasContentEl(el, 0)) return false;
    let cs, r;
    try { cs = window.getComputedStyle(el); r = el.getBoundingClientRect(); } catch (_) { return false; }
    if (!cs || cs.display === 'none' || !r || r.height < 24) return false;
    const border = ['Top', 'Right', 'Bottom', 'Left'].some((s) => (parseFloat(cs['border' + s + 'Width']) || 0) > 0 && cs['border' + s + 'Style'] !== 'none');
    const bg = cs.backgroundColor && !/rgba\([^)]*,\s*0\)|transparent/.test(cs.backgroundColor);
    return border || bg;
  }
  // 清掉後外層是 grid、列高寫死（MDN：「buttons console」那一列 128px）→ 兩格都藏了列還在，
  // 程式碼下方留一段空白。剩下的內容底部離外層底部 > 40px 時，外層高度與列高改回自動
  //（grid-template-rows: none → 依 template-areas 產生的列都是 auto，空列塌成 0）
  const EMPTIED_GRID_PROPS = ['height', 'grid-template-rows'];
  function collapseEmptiedGridTail(parent, hidden) {
    let cs;
    try { cs = window.getComputedStyle(parent); } catch (_) { return; }
    if (!cs || !/grid/.test(cs.display)) return;
    const pr = parent.getBoundingClientRect();
    let bottom = -Infinity;
    for (const c of parent.children) {
      if (c.dataset && c.dataset.jreadHidden === '1') continue;
      const r = c.getBoundingClientRect();
      if (r.height > 0 && r.bottom > bottom) bottom = r.bottom;
    }
    if (bottom === -Infinity || pr.bottom - bottom <= 40) return;
    addStyleResets(hidden, [{ el: parent, prev: snapshotStyles(parent, EMPTIED_GRID_PROPS) }]);
    applyImportant(parent, { 'height': 'auto', 'grid-template-rows': 'none' });
    // 往外跨 shadow 邊界：外層元件自己的高度也是寫死的（MDN <interactive-example> 444px），
    // 裡面縮了外殼不跟著縮。不能靠 clean 當下量（樣式還沒套完，裡面那層暫時比外殼高，
    // 排版完成後才縮回）；改用結構判斷：往上最多 3 層（display: contents 的層跳過），
    // 外層裡除了這一塊沒有別的看得到的子元素（含它的 shadow root）→ 高度改 auto
    const isChrome = (c) => /^(STYLE|SCRIPT|LINK|TEMPLATE|SLOT)$/.test(c.tagName) ||
      (c.dataset && c.dataset.jreadHidden === '1');
    const parentOf = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
    let inner = parent;
    for (let i = 0; i < 3; i++) {
      let outer = parentOf(inner);
      while (outer) {
        let ocs; try { ocs = window.getComputedStyle(outer); } catch (_) { break; }
        if (!ocs || ocs.display !== 'contents') break;
        outer = parentOf(outer);
      }
      if (!outer || outer === document.body || outer === document.documentElement) break;
      const roots = [outer].concat(outer.shadowRoot ? [outer.shadowRoot] : []);
      let other = false;
      for (const root of roots) {
        for (const c of root.children || []) {
          if (c === inner || c.contains(inner) || isChrome(c)) continue;
          // 跨 shadow：inner 在 c 的 shadow 樹裡（c 是 display: contents 的元件）
          let n = inner, inC = false;
          for (let k = 0; n && k < 12; k++) { if (n === c) { inC = true; break; } n = parentOf(n); }
          if (inC) continue;
          let r; try { r = c.getBoundingClientRect(); } catch (_) { continue; }
          if (r && (r.width > 0 || r.height > 0)) { other = true; break; }
        }
        if (other) break;
      }
      if (other) break;
      addStyleResets(hidden, [{ el: outer, prev: snapshotStyles(outer, ['height']) }]);
      applyImportant(outer, { 'height': 'auto' });
      inner = outer;
    }
  }
  function hideEmptyBoxesBesideClearedButtons(root, hidden, depth) {
    if (!root || !root.querySelectorAll || depth > SHADOW_BTN_MAX_DEPTH) return;
    for (const host of root.querySelectorAll('*')) {
      const sr = host.shadowRoot;
      if (!sr || !sr.querySelectorAll) continue;
      if (host.dataset && host.dataset.jreadHidden === '1') continue;
      for (const row of sr.querySelectorAll('*')) {
        if (row.dataset && row.dataset.jreadHidden === '1') continue;
        if (!isClearedButtonRow(row)) continue;
        const parent = row.parentElement;
        if (!parent) continue;
        let cleared = false;
        for (const sib of parent.children) {
          if (sib === row) continue;
          if (isEmptyFramedBox(sib)) { hide(sib, hidden); cleared = true; }
        }
        if (cleared) {
          hide(row, hidden);
          collapseEmptiedGridTail(parent, hidden);
        }
      }
      hideEmptyBoxesBesideClearedButtons(sr, hidden, depth + 1);
    }
  }

  // v2.5.26：分頁標籤列（role="tablist" 底下的 role="tab"）與按鈕同類，一律清。
  // 多數站的分頁標籤本來就是 <button role="tab">，早已被上面清掉；Docusaurus 這類
  // 用 <li role="tab"> 的漏網（jestjs：npm / Yarn / pnpm / Bun 標籤列在一頁出現 7 次，
  // 閱讀模式下只看得到選中的那一頁內容，標籤只是按不出意義的控制項）。
  // 結構 gate：
  //   - tab 必須在 role="tablist" 內、且該 tablist 至少兩個 tab
  //   - tablist 內不可有 role="tabpanel"（舊式手風琴把面板排在 tablist 裡、
  //     role="tab" 掛在問題標題上——那是內容，不清）
  //   - tab 不含標題、媒體，文字 ≤ 40 字（控制項標籤，不是內容）
  function hideTabStrips(articleEl, hidden) {
    for (const list of articleEl.querySelectorAll('[role="tablist"]')) {
      if (list === articleEl || (list.contains && list.contains(articleEl))) continue;
      if (list.querySelector('[role="tabpanel"]')) continue;
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      if (tabs.length < 2) continue;
      for (const tab of tabs) {
        if (tab.dataset && tab.dataset.jreadHidden === '1') continue;
        if (tab.querySelector('h1, h2, h3, h4, h5, h6, img, picture, video, iframe')) continue;
        if (norm(tab.textContent).length > 40) continue;
        hide(tab, hidden);
      }
    }
  }

  // ---- 主文內：連到「本頁的原始格式版本」的連結（v2.5.26）------------------
  // 文件 / 部落格平台在作者列放「Markdown」「View as Markdown」連結，href 是本頁
  // 路徑加 .md / .markdown / .txt（nirbanroy.hashnode.dev：/<slug>.md，混在作者列
  // 「日期 · 閱讀時間 · Markdown」）。結構通則：同源、路徑去掉副檔名後等於本頁
  // 路徑——那是同一篇文章的另一種格式，不是內文引用；短文字（≤ 30 字）、不含媒體。
  // 連結獨占父層時連父層一起藏（不留空殼）。
  const SELF_ALT_FORMAT_EXT_RE = /\.(md|markdown|txt)$/i;
  function hideSelfAltFormatLinks(articleEl, hidden) {
    const win = articleEl.ownerDocument && articleEl.ownerDocument.defaultView;
    const loc = win && win.location;
    if (!loc || !loc.origin || loc.origin === 'null') return;
    const strip = (p) => (p || '').replace(SELF_ALT_FORMAT_EXT_RE, '').replace(/\.html?$/i, '')
      .replace(/\/index$/i, '').replace(/\/+$/, '');
    const self = strip(loc.pathname);
    if (!self) return; // 首頁不比（/index.md、/llms.txt 這類不是「本頁的另一種格式」）
    for (const a of articleEl.querySelectorAll('a[href]')) {
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      let u;
      try { u = new win.URL(a.getAttribute('href'), loc.href); } catch (_) { continue; }
      if (u.origin !== loc.origin || !SELF_ALT_FORMAT_EXT_RE.test(u.pathname)) continue;
      if (strip(u.pathname) !== self) continue;
      const text = norm(a.textContent);
      if (text.length > 30) continue;
      if (a.querySelector('img, picture, video')) continue;
      if (a.closest('pre, code, blockquote, figcaption')) continue;
      const parent = a.parentElement;
      const solo = parent && parent !== articleEl && !parent.contains(articleEl) &&
        /^(SPAN|DIV|P|LI)$/.test(parent.tagName) && norm(parent.textContent) === text;
      hide(solo ? parent : a, hidden);
    }
  }

  // ---- 主文內：「Download:」開頭、其餘全是連結的短區塊（v2.5.26）-------------
  // 期刊站每張圖下的下載列（PLOS：「Download: PPT / PNG larger image / TIFF original
  // image」，一篇 9 次）。結構通則：區塊文字以「Download:／下載：」起頭、扣掉連結文字
  // 後只剩這個標籤（沒有任何說明句）、至少一個連結、不含媒體、整塊 ≤ 160 字。
  // 內文裡「Download: 請到官網…」這種句子有非連結文字，不命中。
  const DOWNLOAD_ROW_LABEL_RE = /^(downloads?|下載)\s*[:：]/i;
  const DOWNLOAD_ROW_MAX_LEN = 160;
  function hideDownloadLinkRows(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('div, p, section, li, span')) {
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.contains(articleEl)) continue;
      const text = foldZhVariants(norm(el.textContent));
      if (mainTextLen(text) > DOWNLOAD_ROW_MAX_LEN || !DOWNLOAD_ROW_LABEL_RE.test(text)) continue;
      if (el.closest('pre, code, blockquote, figcaption, [data-jread-hidden="1"]')) continue;
      const links = el.querySelectorAll('a[href]');
      if (!links.length) continue;
      if (el.querySelector('img, picture, video, iframe')) continue;
      let linkLen = 0;
      for (const a of links) linkLen += norm(a.textContent).replace(/\s+/g, '').length;
      // 扣掉連結後只能剩標籤本身（含分隔符號的少量餘裕）
      const rest = text.replace(/\s+/g, '').length - linkLen;
      const label = (DOWNLOAD_ROW_LABEL_RE.exec(text) || [''])[0].replace(/\s+/g, '').length;
      if (rest > label + 2 * links.length) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：清單每一項尾端重複出現的工具連結列（v2.5.26）------------------
  // 期刊站參考文獻每一條後面掛同一組查找連結（PLOS：「View Article／PubMed/NCBI／
  // Google Scholar」，41 條各一列）。結構通則，四個條件全成立才清：
  //   - 巢狀清單（ul / ol）是外層 <li> 的直接子元素，外層 <li> 自己有內文
  //     （扣掉巢狀清單後 mainTextLen ≥ 60——目錄的「章節連結＋子目錄」外層只有
  //     一個短標題，requests.readthedocs 實測 5–23 字，不命中）
  //   - 巢狀清單的每一項都是純連結、≤ 30 字
  //   - 同一份外層清單裡，至少 3 項帶這種巢狀清單
  //   - 巢狀清單裡每一個連結文字，都在同一份外層清單的 ≥ 3 個巢狀清單重複出現
  //     ——「每條後面掛同一組工具」的定義；內容型的連結清單（每項底下列不同的
  //     延伸連結）文字各不相同，不命中
  const ITEM_TOOL_LINK_MAX_LEN = 30;
  const ITEM_TOOL_OUTER_MIN_TEXT = 60;
  const ITEM_TOOL_MIN_REPEAT = 3;
  function hideRepeatedItemToolLinkLists(articleEl, hidden) {
    const byOuter = new Map(); // 外層清單 → [{ inner, texts }]
    for (const inner of articleEl.querySelectorAll('li > ul, li > ol')) {
      if (inner.dataset && inner.dataset.jreadHidden === '1') continue;
      const outerLi = inner.parentElement;
      const outerList = outerLi && outerLi.parentElement;
      if (!outerList || !/^(UL|OL)$/.test(outerList.tagName)) continue;
      if (inner.closest('pre, code')) continue;
      const items = Array.from(inner.children).filter((c) => c.tagName === 'LI');
      if (!items.length || inner.querySelector('img, picture, video')) continue;
      const texts = [];
      let pure = true;
      for (const li of items) {
        const t = norm(li.textContent);
        const links = li.querySelectorAll('a[href]');
        let lt = '';
        for (const a of links) lt += norm(a.textContent);
        if (!t || !links.length || t.length > ITEM_TOOL_LINK_MAX_LEN ||
            t.replace(/\s+/g, '') !== lt.replace(/\s+/g, '')) { pure = false; break; }
        texts.push(foldZhVariants(t).toLowerCase());
      }
      if (!pure) continue;
      const own = mainTextLen(norm(outerLi.textContent)) - mainTextLen(norm(inner.textContent));
      if (own < ITEM_TOOL_OUTER_MIN_TEXT) continue;
      if (!byOuter.has(outerList)) byOuter.set(outerList, []);
      byOuter.get(outerList).push({ inner, texts });
    }
    for (const group of byOuter.values()) {
      if (group.length < ITEM_TOOL_MIN_REPEAT) continue;
      const freq = new Map();
      for (const g of group) for (const t of new Set(g.texts)) freq.set(t, (freq.get(t) || 0) + 1);
      for (const g of group) {
        if (g.texts.every((t) => freq.get(t) >= ITEM_TOOL_MIN_REPEAT)) hide(g.inner, hidden);
      }
    }
  }

  // ---- 主文內：含「連到本頁自己」的純連結清單＝頁面分頁列（v2.5.26）------------
  // 期刊 / 文件站在標題下放「Article／Authors／Metrics／Comments」這種分頁列，
  // 是 <ul><li><a> 連到同一篇文章的其他檢視頁（PLOS ul.article-tabs；不是 role=tab，
  // 也不是 <nav>）。原文頁碰巧被 narrowPromotedSiblings 當兄弟清掉，翻譯後 detector
  // 直接選到外層容器、沒有 narrow，就漏網——需要一條不依賴 narrow 的規則。
  // 結構通則：清單 ≥ 3 項、每項都是單一純連結且 ≤ 24 字、不含媒體，且其中一項的
  // 連結就是本頁（同源、路徑與查詢字串相同、沒有 #錨點）。內容型的連結清單
  // （See also、資訊框裡的人名）不會把「本頁自己」列進去；頁內目錄是 #錨點，不命中。
  const SELF_TAB_ITEM_MAX_LEN = 24;
  function hideSelfLinkTabLists(articleEl, hidden) {
    const win = articleEl.ownerDocument && articleEl.ownerDocument.defaultView;
    const loc = win && win.location;
    if (!loc || !loc.origin || loc.origin === 'null') return;
    const selfKey = loc.pathname.replace(/\/+$/, '') + loc.search;
    for (const list of articleEl.querySelectorAll('ul, ol')) {
      if (list.dataset && list.dataset.jreadHidden === '1') continue;
      if (list.contains(articleEl) || list.closest('[data-jread-hidden="1"]')) continue;
      const items = Array.from(list.children).filter((c) => c.tagName === 'LI');
      if (items.length < 3 || items.length !== list.children.length) continue;
      if (list.querySelector('img, picture, video, ul, ol')) continue;
      let ok = true;
      let hasSelf = false;
      for (const li of items) {
        const links = li.querySelectorAll('a[href]');
        const t = norm(li.textContent);
        if (links.length !== 1 || !t || t.length > SELF_TAB_ITEM_MAX_LEN ||
            norm(links[0].textContent) !== t) { ok = false; break; }
        let u;
        try { u = new win.URL(links[0].getAttribute('href'), loc.href); } catch (_) { continue; }
        if (u.origin === loc.origin && !u.hash &&
            u.pathname.replace(/\/+$/, '') + u.search === selfKey) hasSelf = true;
      }
      if (ok && hasSelf) hide(list, hidden);
    }
  }

  // ---- 主文內：a[href^="javascript:"] heuristic --------------------------
  // 結構性通則：href 為 `javascript:` 的 `<a>` 是 JS handler trigger（分享 /
  // 聽新聞 / 複製連結 / 收藏 / open modal 等），不是主文引用連結——主文
  // 不會用 javascript: pseudo-protocol 連結。reader mode 下這類 a 一律清。
  // 場景：cna.com.tw 標題下方 5 個社群按鈕（btn_audio / btn_fb / btn_line /
  // btn_copy / btn_support）都是 a[href^="javascript:"]，class 命名特殊
  // （btn_*）NOISE_KEYWORD_RE 不命中，textContent 空（icon-only）NOISE_LINK_
  // TEXT_RE 也不命中——靠 href pseudo-protocol 統一識別。
  //
  // v2.5.26：href 只有「#」（或空字串）也是同一類——哪裡都不去的連結只能靠 JS 動作。
  // 這一型比 javascript: 寬（老站的頁內回頂、頁籤切換也這樣寫），所以再加兩道：文字是
  // 「顯示更多／載入更多／展開」這類展開字樣、而且不包媒體。wikiHow 訣竅區的
  // `<a href="#">Show More Tips</a>` 實證（點了是向站方再要一批讀者投稿，閱讀模式下
  // 沒有作用）。站方收合的內文由 expandCollapsedSections 攤開，不靠這顆連結
  const HASH_ONLY_EXPAND_TEXT_RE = /^(?:(?:show|see|view|load|read)\s+(?:more|all|less)\b.{0,24}|(?:顯示|查看|檢視|載入|閱讀|看)(?:更多|全部|較少).{0,12}|展開(?:全文|更多)?)$/i;
  function isHashOnlyExpandTrigger(a) {
    if (!a || a.tagName !== 'A') return false;
    const href = a.getAttribute('href');
    if (href !== '#' && href !== '') return false;
    if (a.querySelector('img, picture, video, svg, canvas')) return false;
    const t = foldZhVariants(norm(a.textContent));
    return !!t && HASH_ONLY_EXPAND_TEXT_RE.test(t);
  }

  function hideInsideArticleJsLinks(articleEl, hidden, scope) {
    for (const a of scopedQueryAll(scope, articleEl, 'a[href="#"], a[href=""]')) {
      if (isInPreserved(a)) continue;
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      if (!isHashOnlyExpandTrigger(a)) continue;
      hide(a, hidden);
    }
    for (const a of scopedQueryAll(scope, articleEl, 'a[href^="javascript:"]')) {
      if (isInPreserved(a)) continue;
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      // 2026-10-07 review A-03：老 CMS lightbox 寫法 `<a href="javascript:;"
      // onclick="openLightbox()"><img src="hero.jpg"></a>` 包著主圖——v0.8.36
      // B2 把內容圖豁免收斂成 anchorIsContentImageLink 時套了 keyword /
      // icon-only / 動態三條 path，本條漏套（ltn 真實頁把主圖 <a> 改成
      // javascript: 後 probe 實證：主圖連坐 display:none）。
      if (anchorIsContentImageLink(a)) continue;
      hide(a, hidden);
    }
  }

  // ---- 主文內：icon-only <a> 通則 ---------------------------------------
  // 結構性通則：reader mode 是純閱讀體驗，所有 CTA / 分享 / 訂閱 / 支持 /
  // 收藏類 button-style 連結都該清。icon-only `<a>`（內含 svg/img 但無
  // visible 文字）幾乎都是這類 CTA——主文引用連結一定有文字標籤、絕不會
  // 是純圖標。
  // cna.com.tw 實測：「支持 CNA」按鈕是 <a class="btn_support"><img src=
  // "support.svg"></a>，href 不是 javascript: 所以 hideInsideArticleJsLinks
  // 攔不到，class btn_support 不在 NOISE_KEYWORD_RE，textContent 空所以
  // NOISE_LINK_TEXT_RE 也不命中。靠「icon-only」結構特徵統一識別。
  // 安全 guard：figure / picture 內的 a > img 是「圖片可點擊版」合法用法
  // （常見於主文 hero 圖配連結），保留；其他位置的 icon-only a 一律 hide。
  function textOutsideSvg(el) {
    let out = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1 && c.tagName.toLowerCase() !== 'svg') walk(c);
      }
    };
    walk(el);
    return out;
  }
  function hideInsideArticleIconOnlyLinks(articleEl, hidden, scope) {
    for (const a of scopedQueryAll(scope, articleEl, 'a')) {
      if (isInPreserved(a)) continue;
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      // 跳過 figure / picture 內的 a（主文圖片可點擊版，合法用法）
      if (a.closest('figure, picture')) continue;
      // 必須含 img / svg（icon 載體）
      const hasIcon = a.querySelector('img, svg');
      if (!hasIcon) continue;
      // textContent 去空白後仍有 >= 1 個字 = 不算 icon-only
      // v2.5.56：svg 裡的 <title> / <desc> 是無障礙名稱、畫面上看不到，不算連結文字
      //（myartbroker 文末社群列：Instagram 那顆 svg 帶 <title>Instagram</title>，其他三顆沒有，
      // 結果只有它被當成有字的連結留下）
      const text = textOutsideSvg(a).replace(/\s+/g, '').trim();
      if (text.length >= 1) continue;
      // v0.7.212：「href 指向圖片檔」+「大圖 / lazy 內容圖」豁免——lightbox /
      // photoswipe /「看原圖」連結慣例。href 判定**不依賴圖片是否已載入**，解
      // timing bug：lazy 圖在 cleaner 於 document_idle 跑時 naturalWidth=0、
      // rect 0x0 會被誤判 icon-only 砍掉（巴哈姆特 forum a.photoswipe-image
      // 實測：34 張內容圖被砍 31 張）。
      // v0.8.36：三道判定收斂進共用 anchorIsContentImageLink（與 keyword path
      // / 動態 path 單一資料源）。
      if (anchorIsContentImageLink(a)) continue;
      hide(a, hidden);
    }
  }

  // ---- 主文內：標題區（header zone）裝飾 icon -----------------------------
  // 通則（Jimmy 2026-06-11）：標題下方除了必要的作者及日期文字，不該出現
  // icon。結構定義：article 開頭到「第一個內容區塊」（首個長文字段落、或
  // 第一張內容尺寸媒體）之間是 header zone——標題 / byline / 日期 / 分類
  // meta 的家。這個區域裡 icon 尺寸（rect <= 32px 見方）的 img / svg 都是
  // 裝飾性 meta icon（時鐘、人像、書籤、分隔點；eettaiwan
  // detail-timeicon / detail-usericon 實測 18×18）——資訊已由旁邊的日期 /
  // 作者文字承載，icon 零貢獻，且 reader 排版下常因 inline 基線對不齊而
  // 突兀。
  // 通則邊界（避免誤殺）：
  //   - heading（h1-h6）內的小圖不動——標題內 emoji 是內容（Twemoji 慣例）
  //   - preserved（figure / figcaption / blockquote / summary）內不動
  //   - rect 0×0（lazy 未載 / 已隱藏）不動——尺寸無法判定，寧可漏不誤殺
  //   - zone 終點找不到（無長段落也無內容圖的退化頁）→ 整條 no-op
  //   - zone 之後（內文區）完全不掃——內文 inline emoji / 小圖是內容
  const HEADER_ZONE_ICON_MAX = 32;     // icon 尺寸判定上限（px）
  const HEADER_ZONE_TEXT_MIN = 60;     // 「長文字段落」門檻（chars）
  const HEADER_ZONE_MEDIA_MIN_W = 200; // 「內容尺寸媒體」門檻（px）
  const HEADER_ZONE_MEDIA_MIN_H = 100;

  // zone 終點候選有沒有畫出來：自己或祖先被本模組藏掉、或站方 display:none / visibility:hidden
  //（沿祖先鏈看——display 不繼承，只看自己會把藏在隱藏祖先裡的長段落當成終點）
  function headerZoneEndIsShown(el) {
    if (el.closest && el.closest('[data-jread-hidden="1"]')) return false;
    let cs;
    try { cs = window.getComputedStyle(el); } catch (_) { return false; }
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    if (NS.isSiteHiddenInChain && NS.SITE_HIDDEN_SIGNALS &&
        NS.isSiteHiddenInChain(el, NS.SITE_HIDDEN_SIGNALS.DISPLAY)) return false;
    return true;
  }
  // 不是 P / LI / BLOCKQUOTE / PRE 的內文載體：段落 div（共用 isProseParagraphDiv），或
  // 「自己直屬的文字節點」夠長的容器（<br> 分段：文字不在任何子元素裡）
  const HEADER_ZONE_BR_CARRIER_TAGS = /^(?:DIV|TD|SECTION|ARTICLE|MAIN|SPAN|FONT|DD|CENTER)$/;
  function headerZoneIsProseCarrier(el) {
    if (!HEADER_ZONE_BR_CARRIER_TAGS.test(el.tagName)) return false;
    if (el.closest && el.closest('figure, pre, code, a, button')) return false;
    if (el.tagName === 'DIV' && isProseParagraphDiv(el, HEADER_ZONE_TEXT_MIN)) return true;
    let own = '';
    for (const c of el.childNodes) if (c.nodeType === 3) own += c.textContent;
    return NS.cjkWeightedLen(norm(own)) >= HEADER_ZONE_TEXT_MIN;
  }

  function hideHeaderZoneDecorativeIcons(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    // 1) 找 header zone 終點：document order 第一個長文字 block 或內容尺寸媒體
    let zoneEnd = null;
    for (const el of _getArticleAllElements(articleEl)) {
      const tag = el.tagName;
      if (tag === 'P' || tag === 'LI' || tag === 'BLOCKQUOTE' || tag === 'PRE') {
        let t = '';
        // v1.7.43：過 norm()（trim 只去首尾、段內縮排/換行仍灌爆長度）
        try { t = norm(el.textContent); } catch (_) { continue; }
        // 2026-10-07 review A-26：門檻改 CJK 權重（NS.cjkWeightedLen，中日韓字算 2）
        // ——raw 60 是按拉丁字元校準的，中文短句式新聞 / 對話體的導言常 < 60 raw、
        // zone 不結束、延伸進內文，內文開頭的 inline emoji / 小圖被當 meta icon 清
        // （合成頁真 Chromium 實證：30 字中文導言內 20px emoji 被 hide）。這條門檻
        // 守的是「這是內容段落、zone 到此為止」——加權後 zone 更早結束＝少清，方向
        // 安全（同族教訓：v0.8.141 / v1.7.52 / v1.8.9 / v1.8.11）。
        if ((NS.cjkWeightedLen ? NS.cjkWeightedLen(t) : t.length) < HEADER_ZONE_TEXT_MIN) continue;
        // 隱藏元素不可當 zone 終點（cleaner 已清的摘要 / 站方 display:none
        // teaser），否則 zone 提早結束、byline icon 漏掃。computed 讀取只在
        // 長度過門檻的少數候選上做，無全頁掃描成本
        if (!headerZoneEndIsShown(el)) continue;
        zoneEnd = el; break;
      } else if (tag === 'IMG' || tag === 'VIDEO') {
        let r;
        try { r = el.getBoundingClientRect(); } catch (_) { continue; }
        if (r && r.width >= HEADER_ZONE_MEDIA_MIN_W &&
            r.height >= HEADER_ZONE_MEDIA_MIN_H) { zoneEnd = el; break; }
        // v3.17.4（review 2026-12-03 A3-02）：還沒載入的 lazy 內容圖（rect 0×0、真網址在
        // data-src 類屬性）也是「內容開始了」——清除當下量不到尺寸，不該因此被跳過
        if (tag === 'IMG' && r && r.width === 0 && r.height === 0 && imgIsContentMedia(el) &&
            !(el.closest && el.closest('[data-jread-hidden="1"]'))) { zoneEnd = el; break; }
      } else if (headerZoneIsProseCarrier(el)) {
        // v3.17.4（A3-02）：內文段落不是 <p> 的站——段落是 <div>，或整篇文字直接放在容器裡
        // 用 <br> 分段（討論區、老式頁面）。原本 zone 找不到段落型終點、一路延伸進內文，
        // 內文前段的圖片表情符號、行內小圖被當標題區裝飾圖示藏掉
        if (!headerZoneEndIsShown(el)) continue;
        zoneEnd = el; break;
      }
    }
    if (!zoneEnd) return;
    // 2) zone 內 icon 尺寸的 img / svg → hide。querySelectorAll 是 document
    //    order，掃到 zoneEnd 本身（compareDocumentPosition 回 0）、zoneEnd 內部
    //    （CONTAINS）、或 zoneEnd 之後（PRECEDING）時 FOLLOWING bit 都不成立
    //    → break 離開 header zone。
    for (const el of articleEl.querySelectorAll('img, svg')) {
      let pos;
      try { pos = el.compareDocumentPosition(zoneEnd); } catch (_) { continue; }
      if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      if (el.closest && el.closest('h1, h2, h3, h4, h5, h6')) continue;
      let r;
      try { r = el.getBoundingClientRect(); } catch (_) { continue; }
      if (!r || r.width <= 0 || r.height <= 0) continue;
      if (r.width > HEADER_ZONE_ICON_MAX || r.height > HEADER_ZONE_ICON_MAX) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：失去尺寸來源的 sprite <svg>（v1.7.59 restofworld）---------
  // 結構通則：`<svg>` 若自身沒有任何內在尺寸來源——無 width / height 屬性、
  // 無 viewBox——它的視覺尺寸 100% 靠外部 CSS selector 給（`.icon-wrap svg
  // { width: 18px }` 這類）。一旦那條 selector 不再命中（DOM 被翻譯器 /
  // 編輯器 / CMS 改寫，元素被搬離原本的 class 祖先），瀏覽器退回 CSS
  // replaced element 的預設尺寸 300×150，在文字流中間撐出五、六行空白。
  //
  // 實案（restofworld 翻譯輪，probe 實證）：文末 `.endmark__background > svg`
  //（原站 CSS 給 18×18 的段落結束符）在翻譯重組時被額外複製一份到 `<p>` 的
  // 直接子層，脫離 `.endmark__background` 後退回 300×150 → 最後一句被空白
  // 從中撕成兩截。此空白在「翻譯後、尚未進閱讀模式」就已存在＝改寫產物，
  // 但閱讀模式必須自己扛得住（各家翻譯器改寫 DOM 是常態）。
  //
  // 判定條件（全部成立才 hide，交集極窄）：
  //   1. 無 viewBox / width / height 屬性＝沒有內在尺寸，尺寸只能來自 CSS
  //   2. 繪圖內容只有 `<use>` sprite 參照，自身無 path / rect / text / image
  //      等實體繪圖節點＝裝飾性 icon 的慣用結構，不是圖表 / 插畫
  //   3. 渲染高度正好等於 UA 預設的 150px＝沒有任何 CSS 給過尺寸的鐵證
  //      （站方若刻意 sized，高度不會恰好落在預設值上）
  // 三條全中 = 一個「沒人給尺寸的裝飾 sprite icon」，在閱讀模式下沒有保留
  // 價值、且它的預設尺寸必然破版 → hide（不縮小：裝飾雜訊一律清除）。
  const SVG_UA_DEFAULT_HEIGHT = 150;   // CSS replaced element 預設高（寬 300）
  // 「svg 自身的實體繪圖節點」——有任一個就代表它是內容圖，不是 sprite 參照。
  // <g> / <defs> / <symbol> 不列入：純結構容器，內部仍可能只有 <use>。
  const SVG_OWN_PAINT_SEL =
    'path, rect, circle, ellipse, line, polyline, polygon, text, image, foreignObject';

  function svgIsUnsizedSprite(el) {
    if (el.hasAttribute('viewBox') || el.hasAttribute('width') ||
        el.hasAttribute('height')) return false;
    if (!el.querySelector || !el.querySelector('use')) return false;
    if (el.querySelector(SVG_OWN_PAINT_SEL)) return false;
    let r;
    try { r = el.getBoundingClientRect(); } catch (_) { return false; }
    if (!r) return false;
    return Math.abs(r.height - SVG_UA_DEFAULT_HEIGHT) < 1;
  }

  function hideUnsizedSpriteSvgs(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const el of _getArticleAllElements(articleEl)) {
      // SVG namespace 的 tagName 保留小寫，用 localName 比對（v1.6.24 硬教訓）
      if (el.localName !== 'svg') continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isInPreserved(el)) continue;
      if (!svgIsUnsizedSprite(el)) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：intrinsic sizer 佔位圖 + sizes="auto" 尺寸封鎖（v1.9.6）-------
  // 實案（cuphistory.net AMP 版，Jimmy 2026-09-11 回報「圖片尺寸很奇怪」）：
  // 每張圖上方一大塊空白、圖本身縮成一小張。probe 實證是兩個獨立根因疊在一起：
  //
  // (A) intrinsic sizer 佔位圖。AMP `layout="intrinsic"` 與 Next.js 舊版
  //     next/image 用同一套結構——flow 內放一張 `<img aria-hidden="true"
  //     src="data:image/svg+xml,<svg width=800 height=370/>">`（空白 SVG，只帶
  //     寬高）當尺寸來源，真圖 position:absolute 疊在上面填滿。styler 的
  //     `img { position: static }` 把真圖拉回 flow 後，佔位圖就成了真圖上方一整塊
  //     與圖同尺寸的空白（hero 那張還被 `img { background: #fff }` 塗成白底框）。
  //     判定三條全中才 hide：
  //       1. aria-hidden="true" 或 role=presentation/none＝站方宣告「非內容」
  //       2. src 是**沒有任何繪圖節點**的 SVG data URI＝本身不會畫出任何像素
  //       3. 無 srcset / lazy src 屬性＝不會被 lazy library 換成真圖
  //          （hydrateLazyImages 會把帶 data-src 的 data:svg 佔位換成真圖，那種不可藏）
  //     不走 isInPreserved guard：它在 figure（preserved）內是常態，而「本來就
  //     畫不出像素」的元素沒有誤殺面（同 pinDynamicEmbedFallbackImgs 的論證）。
  //     **藏的時機要跟真圖配對**：真圖還沒 mount 不藏（AMP 靠佔位圖的尺寸判斷
  //     何時 build 真圖，藏了就永遠不 build）、真圖載入中等 load 事件才藏、已有
  //     像素才立刻藏。初版無條件藏，cuphistory 第 3、4 張 lazy 圖整張消失。
  //
  // (B) `sizes="auto, …"` 的 UA 尺寸封鎖。HTML 規範的 UA stylesheet：
  //     `img:is([sizes="auto" i], [sizes^="auto," i]) { contain: size !important;
  //     contain-intrinsic-size: 300px 150px }`——size containment 讓圖的固有尺寸
  //     與比例全部失效、改用 300×150。站方原本靠 absolute 填滿佔位盒不受影響；
  //     拉回 flow + styler `height: auto` 後就只剩 300×150（地圖 608×150 被
  //     object-fit:contain 縮成 324×150）。`contain` 是 UA !important，author
  //     inline `!important` 蓋不過（probe 實測 contain 仍為 size），只能改屬性：
  //     去掉開頭的 `auto` token，留下站方自己的 fallback sizes（＝不支援
  //     sizes=auto 的瀏覽器會用的值）。
  //     收斂：只動「沒有 width + height 屬性對」的 img。有屬性對的（WordPress
  //     6.7+ lazy 圖）presentational hint 會給出 `aspect-ratio: auto w/h`，封鎖
  //     下比例仍在、不會塌成 150px；不碰它們就不會觸發 srcset 重新選圖的額外下載。
  //     副作用上限：每張命中的 img 可能多一次 srcset 候選圖請求（原本就是壞圖）。
  //
  // 這條驗 X、不驗 Y：只驗「佔位圖藏掉 + auto token 拿掉」這層 DOM 狀態；
  // 圖最後的顯示尺寸是否正確屬 layout 層，由 debug-harness 截圖驗。
  const BLANK_SVG_DATA_URI_RE = /^\s*data:image\/svg\+xml(;[^,]*)?,([\s\S]*)$/i;
  const AUTO_SIZES_RE = /^\s*auto\s*(?:,|$)/i;

  function svgDataUriIsBlank(src) {
    const m = BLANK_SVG_DATA_URI_RE.exec(src || '');
    if (!m) return false;
    let svg;
    try {
      svg = /;base64/i.test(m[1] || '') ? atob(m[2].trim()) : decodeURIComponent(m[2]);
    } catch (_) { return false; }
    // 去掉 XML 宣告後，整份只剩一個自閉合或空的 <svg …> 根節點＝無繪圖內容
    const body = svg.replace(/^\s*<\?xml[^>]*\?>/i, '').trim();
    return /^<svg\b[^>]*?(?:\/>|>\s*<\/svg>)$/i.test(body);
  }

  // v2.2.17：佔位載體也可能是 inline <svg> 元素（github.blog 實證：in-flow 的空
  // `<svg aria-hidden role="presentation" width="1032" height="548">` 撐比例，真圖
  // absolute inset:0 疊在上面；styler 把真圖拉回 flow 後 svg 變成主圖上方 323px
  // 空白）。判準與 data URI 版同一語意：裝飾宣告 + 無任何繪圖節點 + 有尺寸屬性對。
  function imgIsIntrinsicSizerSpacer(img) {
    const role = img.getAttribute('role') || '';
    if (img.getAttribute('aria-hidden') !== 'true' && !/^(?:presentation|none)$/i.test(role)) return false;
    if (img.tagName && img.tagName.toLowerCase() === 'svg') {
      return img.childElementCount === 0 &&
        img.hasAttribute('width') && img.hasAttribute('height');
    }
    if (!svgDataUriIsBlank(img.getAttribute('src'))) return false;
    if (img.hasAttribute('srcset') || img.hasAttribute('data-srcset')) return false;
    if (LAZY_SRC_ATTRS.some(a => img.hasAttribute(a))) return false;
    return true;
  }

  // root 可為 articleEl（靜態）或動態 append 的 node（含 node 自身）
  function imgsIn(root) {
    const list = (root.matches && root.matches('img')) ? [root] : [];
    if (root.querySelectorAll) list.push(...root.querySelectorAll('img'));
    return list;
  }

  // 配對真圖：佔位圖往上 ≤ 2 層祖先內第一張非佔位圖的 img。AMP 是
  // sizer wrapper → amp-img（第 1 層）；next/image 是內層 span → 外層 span（第 1 層）
  const SIZER_PARTNER_DEPTH = 2;
  function findSizerPartnerImg(spacer) {
    let c = spacer.parentElement;
    for (let d = 0; c && d < SIZER_PARTNER_DEPTH; d++, c = c.parentElement) {
      for (const img of c.querySelectorAll('img')) {
        if (img !== spacer && !imgIsIntrinsicSizerSpacer(img)) return img;
      }
    }
    return null;
  }

  let sizerWaitSeen = new WeakSet();
  function hideIntrinsicSizerSpacerImgs(root, hidden) {
    if (!root || root.nodeType !== 1) return;
    const cands = imgsIn(root);
    if (root.querySelectorAll) cands.push(...root.querySelectorAll('svg'));
    for (const img of cands) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      if (!imgIsIntrinsicSizerSpacer(img)) continue;
      const partner = findSizerPartnerImg(img);
      // 真圖尚未 mount：佔位圖是站方 lazy runtime 判斷「何時 build 真圖」的尺寸
      // 來源，藏掉後容器塌成 0×0、真圖永遠不會被 build（v1.9.6 初版實測第 3、4 張圖整張消失）
      if (!partner) continue;
      if (partner.complete && partner.naturalWidth > 0) { hide(img, hidden); continue; }
      // 真圖載入中：等它有像素再藏，期間佔位圖照原站保留空間
      const onLoad = () => {
        if (img.isConnected && imgIsIntrinsicSizerSpacer(img)) hide(img, hidden);
      };
      // v3.28.8（review 2026-12-26 R3-07）：同一張佔位圖只等一次。動態側每個含 img 的新增節點
      // 都會重掃這個範圍，原本每掃一次就再掛一個 listener、再記一筆（真圖載入失敗時留到退出）
      if (sizerWaitSeen.has(img)) continue;
      sizerWaitSeen.add(img);
      partner.addEventListener('load', onLoad, { once: true });
      hidden.__sizerWaits = (hidden.__sizerWaits || []).concat([{ el: partner, onLoad }]);
    }
  }

  // 動態 path：站方晚 append 的通常是真圖本身（佔位圖是它的兄弟），所以從
  // append 點往上 ≤ 2 層取掃描範圍（不越過 articleEl），不含 img 的 append 直接略過
  function hideIntrinsicSizerSpacersAround(articleEl, node, hidden) {
    if (!(node.matches && node.matches('img')) && !(node.querySelector && node.querySelector('img'))) return;
    let scope = node;
    for (let d = 0; d < SIZER_PARTNER_DEPTH && scope.parentElement && scope.parentElement !== articleEl; d++) {
      scope = scope.parentElement;
    }
    hideIntrinsicSizerSpacerImgs(scope, hidden);
  }

  function cancelSizerPartnerWaits(hiddenEls) {
    const arr = hiddenEls && hiddenEls.__sizerWaits;
    if (!Array.isArray(arr)) return;
    for (const { el, onLoad } of arr) {
      if (el && el.removeEventListener) el.removeEventListener('load', onLoad);
    }
    sizerWaitSeen = new WeakSet(); // 退出後重新進場要能再等一次
  }

  function releaseAutoSizesContainment(root, hidden) {
    if (!root || root.nodeType !== 1) return;
    const records = [];
    for (const img of imgsIn(root)) {
      const prev = img.getAttribute('sizes');
      if (prev == null || !AUTO_SIZES_RE.test(prev)) continue;
      if (img.hasAttribute('width') && img.hasAttribute('height')) continue;
      const rest = prev.replace(/^\s*auto\s*,?\s*/i, '');
      records.push({ el: img, prev });
      if (rest) img.setAttribute('sizes', rest);
      else img.removeAttribute('sizes');
    }
    // 累加（動態批次補跑不可覆蓋前批，同 __lazyImages 契約）
    hidden.__autoSizes = (hidden.__autoSizes || []).concat(records);
  }

  function restoreAutoSizes(hiddenEls) {
    const arr = hiddenEls && hiddenEls.__autoSizes;
    if (!Array.isArray(arr)) return;
    for (const { el, prev } of arr) {
      if (el && el.setAttribute) el.setAttribute('sizes', prev);
    }
  }

  // ---- 主文內：background-image hero 雙胞胎還原（v1.7.17 biosmonthly）------
  // 場景（biosmonthly.com 桌面版實測）：站方 hero 用容器 background-image 呈現
  //（inline style 配 background-attachment: fixed 視差、height: calc(100vh -
  // 60px) 滿版），容器內放同一張圖的 <img> 雙胞胎、桌面 stylesheet
  // display:none（行動版變體改 visibility:hidden 當比例 spacer）。reader mode
  // 下三條各自正確的規則疊成 hero 全滅：
  //   1. hideInsideArticleOriginallyHiddenImgs 釘死站方隱藏的 img（v0.8.48）
  //   2. styler 裝飾背景 strip 清掉容器 background-image（v0.7.179 家族）
  //   3. hiddenmedia-wrap / 高度 flatten 把容器塌 0
  // 修法（結構訊號，不綁站點 / class）：img 的 src 與祖先（≤3 層）的
  // background-image URL 指向同一資產（完整 URL 相同、或同 pathname）＝同一張
  // hero 的雙實作（單一資料源缺失的站方版）。還原 img 進 flow（display /
  // visibility 打回可見），bg 交給既有裝飾 strip 清、不會重複顯示；容器高度
  // reset 回內容撐出（bg-hero 容器高度是為 bg 設計的，bg 沒了佔位無意義）。
  // 誤殺面：img 與祖先 bg 同 URL 的組合幾乎只出現在這種雙實作 idiom——lazy
  // blur-up 的 bg 是低解析縮圖（URL 不同）、裝飾 bg 不會有同 URL 的 img
  // 雙胞胎。data: URI 跳過（placeholder 恆不視為資產）。
  // 順序：必須跑在 hideInsideArticleOriginallyHiddenImgs 之前——先翻可見，
  // 釘死 pass 讀 computed display 就會自動跳過這張 img。
  function restoreBgImageTwinHeroImgs(articleEl, hidden) {
    const urlOf = (bg) => {
      if (!bg || bg === 'none') return null;
      const m = /url\(["']?([^"')]+)["']?\)/.exec(bg);
      return m ? m[1] : null;
    };
    const pathOf = (u) => {
      try { return new URL(u, location.href).pathname; } catch (_) { return null; }
    };
    const resets = [];
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      let cs;
      try { cs = window.getComputedStyle(img); } catch (_) { continue; }
      if (!cs) continue;
      const displayNone = cs.display === 'none';
      const visHidden = cs.visibility === 'hidden';
      if (!displayNone && !visHidden) continue;
      const src = img.currentSrc || img.src || '';
      if (!src || /^data:/i.test(src)) continue;
      const srcPath = pathOf(src);
      let host = null;
      let a = img.parentElement;
      for (let depth = 0; a && a !== articleEl && depth < 3; depth++, a = a.parentElement) {
        let acs;
        try { acs = window.getComputedStyle(a); } catch (_) { break; }
        const bgUrl = urlOf(acs && acs.backgroundImage);
        if (bgUrl && (bgUrl === src || (srcPath && pathOf(bgUrl) === srcPath))) { host = a; break; }
      }
      if (!host) continue;
      const imgProps = [];
      if (displayNone) imgProps.push('display');
      if (visHidden) imgProps.push('visibility');
      resets.push({ el: img, prev: snapshotStyles(img, imgProps) });
      if (displayNone) img.style.setProperty('display', 'block', 'important');
      if (visHidden) img.style.setProperty('visibility', 'visible', 'important');
      resets.push({ el: host, prev: snapshotStyles(host, ['height', 'min-height']) });
      applyImportant(host, { 'height': 'auto', 'min-height': '0' });
    }
    addStyleResets(hidden, resets);
  }

  // ---- 主文內：原站隱藏 img 釘死（v0.8.48 healthsystemtracker）------------
  // styler 對 article 內 img 一律 display:block !important（v0.7.87 newtalk
  // 修法），副作用是把原站「刻意 display:none」的 img 一併復活——datawrapper
  // embed 的 no-JS fallback <img>（stylesheet display:none）被翻成可見，每張
  // 圖表出現兩份；fallback full.png 透明底在暗色主題下文字不可讀（第五輪
  // E1/E5 + 圖表雙份同根因）。
  // 修法：clean 時掃 article 內 computed display:none 的 img，用 hide() 釘
  // inline !important（CSS 優先級最高層、贏過 styler stylesheet rule），維持
  // 原站隱藏狀態。退出 reader 由 hidden 清單統一回復 inline 值。
  // 不檢查 isInPreserved：figure 內的 fallback img 同樣會被 styler 復活，
  // 釘住「原本就看不見的東西」沒有誤殺面。
  function hideInsideArticleOriginallyHiddenImgs(articleEl, hidden) {
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      let cs;
      try { cs = window.getComputedStyle(img); } catch (_) { continue; }
      if (!cs || cs.display !== 'none') continue;
      hide(img, hidden);
    }
  }

  // ---- 主文內：<font> tag heuristic ------------------------------------
  // `<font>` 是 HTML4 老式樣式 tag，HTML5 已 deprecated。現代網站幾乎只在
  // **inline 廣告 / PR 推廣**插播時用它（改字色 / 加 emoji 吸睛），正文排
  // 版都改走 CSS class。udn 實測：主文段落中插入 `<font><a>🎮想成為超強
  // 飼主？玩問答遊戲拿課程金</a></font>` PR 連結，無 class / id、沒祖先
  // section，既有 rule 全攔不到。
  //
  // v0.8.82 修正：不可無條件 hide 所有 font——老式 table 排版的內容頁
  // （Paul Graham essays、早期手寫 HTML / newsletter）**整篇主文就包在
  // `<font>` 裡**，無條件 hide 會把整篇正文清光（boss.html 實證：14K 字
  // essay font 被 hide → reader card 只剩標題）。改用結構訊號區分：
  //   - noise font（udn PR）：text 短 or 連結密度高（基本上是 <font><a>連結
  //     </a></font>）→ 仍 hide
  //   - content font（PG 主文）：連結密度低於該長度級距的門檻 → 保留
  // 純結構特徵（文字量 + 連結密度），非站點特判（硬規則 3）。
  //
  // v1.8.6 修正——判準改成「一律看連結密度，長短只決定門檻鬆緊」。舊版是
  // 「文字 < 200 字一律 hide、根本不看連結密度」，在老式中文頁面上結構性
  // 誤殺（Jimmy 2026-09-03 回報 mdc.idv.tw 岸基神盾頁）：FrontPage 版型把
  // **每一段正文與每一則圖說各自包一個 `<font>`**，單段 15–90 字，全部低於
  // 200 → 圖說與多個段落整段消失（`<p>` 空殼留在版面上、高度 0）。這是
  // 「長度門檻按拉丁校準」的老問題再現（v0.8.141 標題門檻同族），但光把
  // 門檻換成 CJK 權重救不了——45 字中文權重 90 仍遠低於 200。
  //
  // 這條規則要擋的 udn PR 插播，其真正特徵是**可點**（`<font><a>🎮想成為
  // 超強飼主…</a></font>`，連結密度 ≈ 1），不是「短」。所以長度不再當
  // 通過條件，只用來選連結密度門檻：
  //   - 長文（CJK 權重 >= FONT_LONG_MIN_WEIGHT）：零星引用連結是正常的，
  //     沿用寬門檻 FONT_LONG_MAX_LD
  //   - 短文：文字裡有相當比例是連結就是 CTA / 導覽列（PG essay 頁首的
  //     「Want to start a startup? Get funded by <a>Y Combinator</a>.」
  //     ld 0.23），用嚴門檻 FONT_SHORT_MAX_LD；圖說與短段落 ld 幾乎恆 0，
  //     零星註解連結（mdc 實測正文 ld 0.02）也在門檻內
  //
  // 純文字、零連結的短 font 一律保留：廣告要能點，不可點的短文字幾乎只會是
  // 圖說 / 強調句，誤殺成本（整段內文消失）遠大於漏網成本（殘留一行文字，
  // 且 keyword 類規則另有一層）。
  const FONT_LONG_MIN_WEIGHT = 200; // CJK 權重（原 raw 200 的同位門檻）
  const FONT_LONG_MAX_LD = 0.5;
  const FONT_SHORT_MAX_LD = 0.1;
  // v2.2.20（paulgraham page rounds）：註腳編號的兩種 font 形狀不是 CTA——
  //   內文 `<font>[<a href="#f1n"><font>1</font></a>]</font>`（頁內錨點 + 1–3 字編號）
  //   Notes `[<a name="f1n"><font>1</font></a>]`（無 href 的錨點目標，根本不可點）
  // 舊判準把這兩種都算成「可點」→ ld 高 → 編號被藏，內文 [1] 消失、Notes 剩「[]」。
  // 廣告不會指向本頁、也不會只有 1–3 字，兩條特徵都是結構訊號。
  function isFontNonCtaAnchor(a) {
    if (!a || !a.hasAttribute('href')) return true;
    return /^#./.test(a.getAttribute('href') || '') && norm(a.textContent).length <= 3;
  }
  // v3.17.4（review 2026-12-03 A3-01）：font（或包住它的 <a>）是不是「句子裡的行內片段」。
  // 老式頁面的上色連結有兩種寫法，連結密度都是 1：`<a><font color>文字</font></a>` 與
  // `<font color><a>文字</a></font>`。寫在句子中間時（「詳見<a><font>標準二型飛彈</font></a>
  // 一文」）它是內文的一部分，藏掉會讀到「詳見一文」。插播的結構特徵是「自己就是那一行的
  // 全部」。判準：同一行上緊鄰的前後節點有實際文字（字母或數字 ≥ 2 個；只有括號、標點、
  // 表情符號不算——註腳的 [ ] 另有 isFontNonCtaAnchor）。<br> 與區塊元素是行的邊界；
  // 老式頁面整篇放在同一個 <td> 用 <br> 分段，所以不能看「同一個區塊還有沒有別的字」
  //（paulgraham 頁首的 YC 推廣句與整篇正文同一個 <td>，語料庫實測）
  const FONT_INLINE_NEIGHBOR_MIN = 2;
  const FONT_LINE_BREAK_TAGS = /^(?:BR|HR|P|DIV|TABLE|TR|TD|TH|UL|OL|LI|DL|DT|DD|H[1-6]|BLOCKQUOTE|PRE|CENTER|SECTION|ARTICLE|FIGURE|FORM)$/;
  function fontIsInlineFragment(el, outerA) {
    let unit = outerA || el;
    // 往上穿過「只包著這個片段」的行內外殼（<b><font>…</font></b>）
    while (unit.parentElement && INLINE_WRAPPER_TAGS.has(unit.parentElement.tagName) &&
           norm(unit.parentElement.textContent) === norm(unit.textContent)) unit = unit.parentElement;
    const sideHasText = (dir) => {
      let count = 0;
      for (let n = unit[dir]; n; n = n[dir]) {
        if (n.nodeType === 3) {
          count += ((n.textContent || '').match(/[\p{L}\p{N}]/gu) || []).length;
        } else if (n.nodeType === 1) {
          if (FONT_LINE_BREAK_TAGS.test(n.tagName)) break;
          if (n.dataset && n.dataset.jreadHidden === '1') continue;
          // 緊鄰的另一個連結／上色片段不算「句子的字」（導覽列 `<a>A</a> <a>B</a>` 整列都是連結）
          if (n.tagName === 'A' || n.tagName === 'FONT' || n.querySelector('a')) break;
          count += ((n.textContent || '').match(/[\p{L}\p{N}]/gu) || []).length;
        }
        if (count >= FONT_INLINE_NEIGHBOR_MIN) return true;
      }
      return false;
    };
    return sideHasText('previousSibling') || sideHasText('nextSibling');
  }
  function hideInsideArticleFontTags(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('font')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      const text = norm(el.textContent);
      const len = text.length;
      // font 整個包在 <a> 裡（udn 廣告位實測 `<a><font>📢 秋季美容展…</font></a>`）
      // ＝整段文字都可點，連結密度就是 1。只數內部 <a> 會把這種形狀算成 ld 0
      // （font 內確實沒有 <a>）→ 當成內容載體保留（v1.8.6 第一版實測殘留）。
      // ld 的語意是「這塊有多少比例是可點」，祖先連結一樣可點。
      const outerA = el.closest ? el.closest('a') : null;
      if (outerA && len && isFontNonCtaAnchor(outerA)) continue;
      const inLink = !!outerA;
      if (!len) {
        // v1.8.7b：**無文字但承載內容媒體**的 font 是圖片載體，不是 PR 插播
        // ——老式版型常寫成 `<font>　<img src="..."></font>`（文字只有一個
        // 全形空白，norm 後長度 0）。舊版 `if (len)` 讓這種 font 完全跳過
        // 連結密度判定、直接落到 hide，圖跟著整塊消失（mdc.idv.tw
        // E-antiair-SM2.htm 的 SM-MK41.jpg 實證）。廣告橫幅要能點，所以
        // 「不在 <a> 內」是這裡的分界線，與下面的連結密度同一條語意。
        // review 2026-12-03 A3-06：在連結內、但連結是「看原圖」（連到圖檔本身）的也是內容圖，
        // 與 icon-only 連結規則同一份判定；可點橫幅連的是別的頁面，照舊藏
        if ((!inLink || anchorIsContentImageLink(outerA)) && el.querySelector && el.querySelector('img, picture, video')) continue;
      } else {
        let linkLen = inLink ? len : 0;
        if (!inLink) {
          for (const a of el.querySelectorAll('a')) {
            if (!isFontNonCtaAnchor(a)) linkLen += norm(a.textContent).length;
          }
        }
        const maxLd = NS.cjkWeightedLen(text) >= FONT_LONG_MIN_WEIGHT
          ? FONT_LONG_MAX_LD : FONT_SHORT_MAX_LD;
        if (linkLen / len < maxLd) continue; // 低連結密度 = 內容載體，保留
        // 整個片段都是連結（ld = 1）而且寫在句子中間 → 內文的上色連結，保留。
        // 只放行「片段本身全是連結」的形狀：font 裡自己帶一句話加連結的（PG 頁首推廣句
        // ld 0.23）照原判準
        if ((inLink || linkLen === len) && fontIsInlineFragment(el, outerA)) continue;
      }
      hide(el, hidden);
    }
  }

  // ---- 主文內：留言 / 社群面板 structural rule ---------------------------
  // 跨站通用的結構特徵：comment / social widget 必含多個「N 分鐘/小時/天前」
  // 相對時間戳（每則留言一個）。主文作者資訊最多 1 個相對時間戳（發布
  // 時間），超過 3 個就是留言面板或社群 feed。
  //
  // LINE Today 實測：留言面板跟主文在同一個 swipe-back direct child
  // wrapper 下（heading rule 升級會誤殺主文），但留言 cluster 本身是
  // 獨立 sub-tree，可透過「relative time marker count」定位。
  //
  // 掃 articleEl 的 descendants（div / section），若其 textContent 含
  // >=3 個相對時間戳 pattern 且「自身 textLen < 父 textLen 的 80%」
  // （避免命中主文容器），hide 之。
  const RELATIVE_TIME_RE = /\d+\s*(分鐘前|小時前|天前|週前|個月前|年前|hours?\s*ago|minutes?\s*ago|days?\s*ago|weeks?\s*ago)/g;
  const COMMENT_PANEL_MIN_TIMESTAMPS = 3;

  // 2026-11-20（LINE TODAY 文末網友貼文實證）：留言超過一段時間後，時間戳從「2 小時前」
  // 改成絕對時間「04 月 24 日 11:07」，相對時間計數歸零、整區留言留在文末。絕對時間只
  // 認「獨立一個元素、整個元素的字就是日期＋時刻」的形狀（每則留言一個中繼欄位）——
  // 主文裡的日期寫在句子裡、作者列的時間前後帶「發布於」「更新」等字，都不算。
  // 必須同時有日期與時刻（只有日期的是文章列表的發布日，不是留言）
  // 「日」與時刻之間可以沒有空白（LINE 進場當下是「04月24日11:07」，之後才重畫成帶空白的版本）
  // v3.7.5：英文月份名寫法（Stack Overflow 留言「Mar 13, 2021 at 20:16」「Nov 9 at 0:34」、
  // 日在前的「11 Jan 2023, 13:28」）。之前只認數字日期，同一串留言翻譯後（譯成
  // 「2021 年 3 月 13 日 20:16」）被藏、原文留著；Jimmy 2026-11-27 裁定兩邊都藏
  const STANDALONE_DATETIME_NUMERIC_RE = /^(?:\d{4}\s*[年/.-]\s*)?\d{1,2}\s*[月/.-]\s*\d{1,2}\s*(?:日\s*|[\s,]+)\d{1,2}:\d{2}$/;
  const STANDALONE_DATETIME_EN_RE = /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:,?\s+\d{4})?|\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s+\d{4})?)(?:,|\s+at)?\s+\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?$/i;
  const STANDALONE_DATETIME_RE = {
    test: (t) => STANDALONE_DATETIME_NUMERIC_RE.test(t) || STANDALONE_DATETIME_EN_RE.test(t)
  };
  function countStandaloneDateTimeLeaves(el) {
    let n = 0;
    for (const leaf of el.querySelectorAll('span, time, div, a, small, p')) {
      if (leaf.children.length) continue;
      if (STANDALONE_DATETIME_RE.test(norm(leaf.textContent))) n++;
    }
    return n;
  }

  // v3.7.4：候選裡「不屬於任何一則留言」的段落量（CJK 權重）。
  // Stack Overflow 翻譯後四則答案整塊不見（語料庫 2026-11-23 審查）：留言時間被譯成
  // 「2023 年 1 月 11 日 13:12」，每則答案（本文＋簽名＋底下留言）都湊滿 3 個絕對時間；
  // 下面三層主文保護按英文長度校準（單段 ≥ 300 字、≥ 4 段 ≥ 50 字），譯成中文的短答案
  // 一層都過不了，整則答案被當留言面板藏掉（原文的「Jan 11, 2023 at 13:28」不命中時間
  // 格式，所以原文頁沒事）。
  // 留言面板裡的字都屬於某一則留言；貼文本文不屬於任何一則。判定：段落往上找最近一個
  // 含時間戳的祖先——含 ≥ 2 個（或已到候選本身）＝段落跟一串時間戳平行，不是哪一則
  // 留言的，算候選自己的散文；只含 1 個時，要那一層旁邊也有「各含 1 個時間戳」的兄弟
  // （一串重複的留言列）才算某一則留言的內文。面板本身的「新增留言」這類
  // 短字也會算進來，所以門檻要高過它（語料庫普查：真正的留言 / 推薦區 0–49，SO 譯文
  // 短答案 186 起）
  const COMMENT_PANEL_OWN_PROSE_MIN = 100;
  function isCommentStampLeaf(leaf) {
    if (leaf.children.length) return false;
    const t = norm(leaf.textContent);
    if (STANDALONE_DATETIME_RE.test(t)) return true;
    if (t.length > 40) return false;
    RELATIVE_TIME_RE.lastIndex = 0;
    const hit = RELATIVE_TIME_RE.test(foldZhVariants(t));
    RELATIVE_TIME_RE.lastIndex = 0;
    return hit;
  }
  function commentPanelOwnProse(el) {
    const stamps = [];
    for (const leaf of el.querySelectorAll('span, time, div, a, small, p')) {
      if (isCommentStampLeaf(leaf)) stamps.push(leaf);
    }
    if (stamps.length < 2) return 0;
    const stampCount = (node) => {
      let n = 0;
      for (const s of stamps) if (node.contains(s) && ++n > 1) break;
      return n;
    };
    let w = 0;
    for (const p of el.querySelectorAll('p, pre')) {
      if (p.closest('[data-jread-hidden="1"]')) continue;
      let a = p.parentElement;
      while (a && a !== el && stampCount(a) === 0) a = a.parentElement;
      if (a && a !== el && stampCount(a) === 1) {
        // 只含 1 個時間戳的那一層，往上走到最高的單一時間戳層；它旁邊還有別的「各含
        // 1 個時間戳」的兄弟＝重複的留言列，這段是某一則留言的內文。旁邊沒有＝貼文本文
        // 跟作者簽名包在同一層（SO div.answercell：本文＋「回答於 …」），不是留言
        let top = a;
        while (top.parentElement && top.parentElement !== el && stampCount(top.parentElement) === 1) top = top.parentElement;
        let repeated = false;
        for (const sib of (top.parentElement ? top.parentElement.children : [])) {
          if (sib !== top && stampCount(sib) === 1) { repeated = true; break; }
        }
        if (repeated) continue;
      }
      w += NS.cjkWeightedLen(norm(p.textContent));
      if (w >= COMMENT_PANEL_OWN_PROSE_MIN) break;
    }
    return w;
  }

  // 第二層用：這個 <p> 算得上主文段落的文字量（CJK 權重）。整段幾乎都是連結的（推薦清單的
  // 一列：連結式標題＋日期）不算——中文推薦標題 25 字就有權重 50，改權重後不排除的話
  // 「相關報導＋時間」清單會被當成主文保住（語料庫普查：cna timeline、ebc relevant_box）
  function commentPanelProseWeight(p) {
    const text = norm(p.textContent);
    if (!text) return 0;
    let linkLen = 0;
    for (const a of p.querySelectorAll('a[href]')) linkLen += norm(a.textContent).length;
    if (linkLen / text.length >= 0.5) return 0;
    return NS.cjkWeightedLen(text);
  }

  function hideInsideArticleCommentPanels(articleEl, hidden) {
    const articleTextLen = norm(articleEl.textContent).length || 1;
    for (const el of articleEl.querySelectorAll('div, section, aside, ul, ol')) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.contains(articleEl)) continue;
      const text = el.textContent || '';
      const matches = foldZhVariants(text).match(RELATIVE_TIME_RE);
      const stampCount = (matches ? matches.length : 0) +
        (matches && matches.length >= COMMENT_PANEL_MIN_TIMESTAMPS ? 0 : countStandaloneDateTimeLeaves(el));
      if (stampCount < COMMENT_PANEL_MIN_TIMESTAMPS) continue;
      // 保護主文 layer 0（v0.7.201）：候選元素的文字量佔整個 article > 50%
      // 就不可能是留言面板——留言面板是 article 的子區塊，不會佔多數內容。
      // TVBS news.tvbs.com.tw 實測：`DIV.article_new`（article 的唯一子元素）
      // 的後代「相關報導」區含 3+ 個相對時間戳命中 RELATIVE_TIME_RE，但所有
      // `<p>` 都很短（UNIQLO 促銷品項列表）不觸發 layer 1/2 guard，整個
      // article 內容被當留言面板 hide → 整頁空白。文字量比例 guard 是結構性
      // 通則：comment panel 的文字佔 article 整體的比例一定很小。
      const elTextLen = norm(text).length;
      if (elTextLen > articleTextLen * 0.5) continue;
      // 保護主文 layer 1：若此 el 含主文長段落（>= 300 chars 的 p），跳過
      let hasMainParagraph = false;
      for (const p of el.querySelectorAll('p')) {
        // v3.17.4（review 2026-12-03 A2-02）：改 CJK 權重（中文字算 2）。raw 300／50 是按英文
        // 校準的，同一份內容的中文版每則不到 50 字就整塊被當留言藏；第三層早已用權重，
        // 同一個函式三層用同一把尺
        if (NS.cjkWeightedLen(norm(p.textContent)) >= 300) { hasMainParagraph = true; break; }
      }
      if (hasMainParagraph) continue;
      // 保護主文 layer 2：element 含 >= 4 個獨立 `<p>`、每個 >= 50 chars
      // （trimmed）= 主文。留言面板典型結構是 `<div class="comment">` 巢狀
      // div、**不用 `<p>` tag**（Disqus / LINE Today / Reddit / FB / Twitter
      // 等都是 div）。「>= 4 個 long p」是主文必備結構特徵，留言面板達不到。
      // gvm.com.tw/article/129607 實測：article-content 含 6 個敘事段落 p，
      // 每段平均 200-300 chars，舊 layer 1「單一 p >= 300 chars」失效（中文
      // 主文常分多個短 p），p count guard 兜底。
      let mainPCount = 0;
      for (const p of el.querySelectorAll('p')) {
        if (commentPanelProseWeight(p) >= 50) mainPCount++;
      }
      if (mainPCount >= 4) continue;
      // 保護主文 layer 3（v3.7.4）：有不屬於任何一則留言的段落＝貼文本體帶著底下的留言
      //（SO 答案），藏外層會連本文一起藏；跳過，留給後面更內層的候選（留言串本身）
      if (commentPanelOwnProse(el) >= COMMENT_PANEL_OWN_PROSE_MIN) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：第三方廣告服務標識符 ------------------------------------
  // v0.7.4 EasyList spike 結論：Jimmy 四站實測（line today / udn /
  // chinatimes / upmedia）在 reader mode 內的廣告殘留，幾乎都指向**第三
  // 方廣告服務的標準標識符**，而非站點自訂 class。這些標識符是跨站業界
  // 慣例（Google Ad Manager 的 `div-gpt-ad-*` 是 GAM 官方推薦命名、
  // Taboola 的 `trc_*` 是 Taboola 官方 widget prefix、popIn 的
  // `_popIn_*` 是 popIn recommendation 官方 class），屬結構性通則，
  // 不是站點特判（硬規則 3）。
  //
  // 為何仍要加：NOISE_KEYWORD_RE 的 markerOf 只看 class/id 是否含關鍵詞
  // 片段，對「`div` 只有 id / 無 class」（`div-gpt-ad` 是 id prefix）
  // 或 iframe 的 name 屬性（`google_ads_iframe_*`）無法命中；加精確
  // selector 作為保險絲。實測命中不多（reader mode 架構已代理大部分），
  // 但成本是 8 個 CSS selector 的 `querySelectorAll`，效能可忽略。
  const THIRD_PARTY_AD_BRAND_SEL = [
    // Google Ad Manager / GPT（業界最大 ad server，標準命名）
    '[id^="div-gpt-ad"]',
    '[id^="google_ads_"]',
    '[id^="dfp-"]',              // v0.7.25 techbang 修法：Google DFP (Ad Manager)
    '[class~="google-dfp"]',     //   id prefix + class 慣用命名（跨 CMS DFP 接入慣例）
    // 2026-11-20 theverge 96b3bd 實測：文中「Featured Videos From The Verge」影片廣告位
    // `<div class="dfp_ad--in-body dfp-ad--connatix duet--ad-container--default">`
    // 兩輪（原文、翻譯後）1280 寬都殘留——內含播放器縮圖＋別篇影片標題＋摘要。DFP 的
    // class 寫法是 BEM block `dfp_ad` / `dfp-ad`，上面兩條 selector 只認 id 前綴與整個
    // `google-dfp`；Connatix 是影片廣告平台品牌名（同 taboola / outbrain 零誤殺品牌 token）
    '[class*="dfp_ad"]',
    '[class*="dfp-ad"]',
    '[class*="connatix"]',
    '[id*="connatix"]',
    'iframe[name^="google_ads_iframe"]',
    'iframe[id^="google_ads_iframe"]',
    'iframe[src*="googlesyndication.com"]',
    'iframe[src*="doubleclick.net"]',
    // Taboola（跨站「推薦 / 相關內容」廣告平台）
    '[class*="trc_"]',
    '[id*="taboola"]',
    '[class*="taboola"]',
    // popIn Discovery（日系廣告平台，台灣新聞站常用）
    '[class*="_popIn_"]',
    '[id*="_popIn_"]',
    // Outbrain（Taboola 同類競品）
    '[class*="OUTBRAIN"]',
    '[data-widget-id*="outbrain"]',
    // React component data attribute（跨站標準，BBC / Vox / React 新聞站慣例）
    // class 是 styled-components hash（`sc-XXXXXX`）無 keyword 可命中，但
    // React 廣告 component 統一用 data-testid / data-component 標記：
    //   <div data-testid="ad-unit" data-component="ad-slot" class="sc-...">
    // BBC 實測 /news/articles/clyepyy82kxo 右側廣告占位——內層 dotcom-ad
    // 已被 AD_BOUNDARY_RE hide、但外層 styled-components wrapper 有 min-height
    // CSS 仍撐 540×1100 灰色占位，必須靠 data attribute 才能識別。
    '[data-testid="ad-unit"]',
    '[data-testid="ad-slot"]',
    '[data-component="ad-slot"]',
    '[data-component="ad-unit"]',
  ].join(', ');
  // 通用 ad container class/id prefix（跨站命名慣例，非站點特判）。
  // 2026-10-07 review A-08：拆出來獨立判——品牌 selector（gpt / taboola / outbrain…）
  // 零誤殺不 guard；通用前綴會命中 CMS 自動以標題文字 slug 當 id 的章節（Chorus /
  // WordPress / Ghost：「Ad-supported tier」→ id="ad-supported-tier"，合成頁真
  // Chromium probe 實證 section + h2 + `.ad-free-note` 含長段落整塊被藏），命中時
  // 套 keyword 軌同款豁免（keywordHitIsOnlyHeadingSlugId + wrapperContainsMainContentP）。
  const THIRD_PARTY_AD_GENERIC_PREFIX_SEL = [
    '[id^="ad-"]', '[id^="ads-"]', '[id^="ad_"]', '[id^="ads_"]',
    '[class^="ad-"]', '[class^="ads-"]',
  ].join(', ');
  const THIRD_PARTY_AD_SEL = THIRD_PARTY_AD_BRAND_SEL + ', ' + THIRD_PARTY_AD_GENERIC_PREFIX_SEL;

  function hideInsideArticleByThirdPartyAds(articleEl, hidden, scope) {
    for (const el of scopedQueryAll(scope, articleEl, THIRD_PARTY_AD_SEL)) {
      if (el === articleEl) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.contains(articleEl)) continue;
      // 2026-10-07 review A-08：只靠通用前綴命中（非品牌 selector）→ 標題 slug id /
      // 含主文段落的 wrapper 放行
      if (el.matches && !el.matches(THIRD_PARTY_AD_BRAND_SEL)) {
        if (keywordHitIsOnlyHeadingSlugId(el)) continue;
        if (wrapperContainsMainContentP(el)) continue;
      }
      hide(el, hidden);
    }
  }

  // ---- 主文內：第三方 iframe（v0.7.32 cnyes 討論區修法）----------------
  //
  // cnyes news.cnyes.com 的「討論區」widget（anue 留言系統）整個包在
  // <iframe> 裡：probe + textContent 全文檔搜都找不到「討論區」字串
  // （因為 iframe 跨 origin、parent document 看不到內部）、但 screenshot
  // 看得到 visible widget。Jimmy 連續 4 輪實機回報「討論區還在」、所有
  // heading-text / keyword 規則都漏網——根因就是 iframe 包裝。
  //
  // 通則：reader mode 是純閱讀、articleEl 內的 cross-origin iframe 99%
  // 都是廣告 / 留言 widget / share button / poll / chatroom 等 chrome、
  // 不是主文。例外是已知媒體 embed（YouTube / Vimeo / Twitter 引文 /
  // Spotify / SoundCloud / Bilibili 等）—— 主文常嵌的影片 / 音訊 /
  // 推文引用屬於正文一部分、保留。
  //
  // whitelist 用 src 子字串 match（embed 域名跨多種子網域 / mobile
  // variant，hostname 嚴格對比會漏）。新增已知媒體 embed 平台時補進此
  // 清單即可。
  //
  // PRESERVE_SEL（figure/figcaption/blockquote/summary）內的 iframe
  // 由 isInPreserved 保護——主文 figure 內含 iframe（例如 figure 包
  // 影片 embed）不被誤殺。
  const KNOWN_MEDIA_EMBED_URL_PARTS = [
    ['youtube.com'],
    ['youtube-nocookie.com'],
    ['youtu.be'],
    ['vimeo.com'],
    ['player.vimeo'],
    ['twitter.com'],
    ['x.com/embed'],
    ['platform.twitter'],
    ['instagram.com'],
    ['facebook.com/plugins/post'],  // 嵌入貼文
    ['facebook.com/plugins/video'],
    ['spotify.com'],
    ['soundcloud.com'],
    ['wistia.com'],
    ['vidyard.com'],
    ['bilibili.com'],
    ['dailymotion.com'],
    ['ted.com'],
    ['codepen.io'],
    ['codesandbox.io'],
    ['jsfiddle.net'],
    ['github.com'],
    // v0.7.150：chart / data visualization embed services。Jimmy 2026-05-20
    // 回報 healthsystemtracker.org datawrapper 圖表消失（probe 確認
    // iframe.datawrapper src 含 datawrapper.dwcdn.net 不在 whitelist、被
    // hideInsideArticleThirdPartyIframes 誤視為 noise hide）。datawrapper /
    // flourish / tableau / highcharts / plotly 是新聞站做數據圖最常見
    // embed 服務（NYT / Reuters / Bloomberg / ProPublica / healthsystemtracker /
    // FiveThirtyEight 等），等同 YouTube / Vimeo 級的主文內容。
    ['datawrapper.dwcdn.net'],
    ['datawrapper.de'],
    ['flourish.studio'],
    ['public.flourish.studio'],
    ['public.tableau.com'],
    ['tableauusercontent.com'],
    ['plot.ly'],
    ['plotly.com'],
    ['chart-studio.plotly.com'],
    ['highcharts.com'],
    ['observablehq.com'],
    ['infogram.com'],
    // v1.9.24（review A-25，Jimmy 2026-10-12 裁定「全部擴充」）：社群嵌文 / 地圖 /
    // 文件 / 音訊 embed。這批一律帶 embed 專用子網域或路徑（不收裸 host）——
    // google.com、apple.com、threads、tiktok 的一般頁面 / 追蹤 iframe 不放行。
    // 各 host 以服務方自己的 embed script / 文件 / 端點查證（2026-10-12）。
    ['tiktok.com/embed'],            // embed.js 產生的 /embed/v2/<id>
    ['tiktok.com/player/'],          // 官方 Embed Player /player/v1/<id>
    ['embed.bsky.app'],              // Bluesky embed.js：EMBED_URL/embed/<at-uri>
    ['threads.net/', '/embed'], // Threads embed.js：<permalink>/embed/
    ['threads.com/', '/embed'], // 同上（2025 起新網域）
    ['giphy.com/embed'],
    ['google.com/maps/embed'],       // Maps Embed API / 分享「嵌入地圖」
    ['google.com/maps/d/'],          // My Maps（/maps/d/embed、/maps/d/u/0/embed）
    ['maps.google.', 'output=embed'], // 舊式 maps.google.com/maps?…&output=embed
    ['scribd.com/embeds'],
    ['slideshare.net/slideshow/embed_code'],
    ['embed.podcasts.apple.com'],
    ['bandcamp.com/EmbeddedPlayer'],
    ['archive.org/embed']
  ];

  // Mastodon 是聯邦式、沒有固定 host——認 embed 的路徑結構 `<origin>/@<帳號>/<數字
  // id>/embed`（官方 embed.js 與舊式 iframe.mastodon-embed 產生的都是這個形狀；
  // 新式 blockquote.mastodon-embed 內的 iframe 另有 PRESERVE_SEL 的 blockquote 保護）。
  // 帳號段可帶遠端實例（@user@other.instance）。
  const MASTODON_EMBED_SRC_RE = /^https?:\/\/[^\/?#]+\/@[^\/?#]+\/\d+\/embed\/?(?:[?#]|$)/i;

  // 「這個網址是不是已知的內容 embed」：純函式，表內任一列的片段全部出現，或 Mastodon 路徑結構
  const MEDIA_PART_QUERY_RE = /[?=&#]/;
  const TWITTER_BUTTON_FRAME_RE = /platform\.twitter\.com\/widgets\/(?:tweet|follow)_button/i;
  function isKnownMediaEmbedUrl(url) {
    const u = String(url || '');
    if (!u) return false;
    // v3.28.8（review 2026-12-26 R3-04）：片段只跟「網域＋路徑」比。原本對整條網址做子字串比對，
    // 查詢字串裡帶到白名單網域（廣告 frame 把頁面網址放在參數裡）也算已知媒體 → 被當內容留下、
    // hydrateLazyMediaIframes 還會替站方提早載入。片段自己帶查詢語法的（output=embed）才看整條
    let key = u;
    try { const parsed = new URL(u, location.href); key = parsed.hostname + parsed.pathname; } catch (_) { /* 解析不了就用原字串 */ }
    // 推文／追蹤按鈕不是嵌入的推文
    if (TWITTER_BUTTON_FRAME_RE.test(key)) return false;
    for (const parts of KNOWN_MEDIA_EMBED_URL_PARTS) {
      if (parts.every((p) => (MEDIA_PART_QUERY_RE.test(p) ? u : key).indexOf(p) !== -1)) return true;
    }
    return MASTODON_EMBED_SRC_RE.test(u);
  }

  // iframe「最終會載入的網址」：src 有值就是它；src 是空的或 about:blank（lazy-load 函式庫
  // 把真網址放在 data-src 類屬性、進畫面才搬進 src）時取 LAZY_SRC_ATTRS 的值。
  // v3.17.4（review 2026-12-03 A3-03）：白名單原本只看 src，lazy 的 YouTube 嵌入在清除
  // 當下 src 是空的 → 不在白名單 → 被當第三方 widget 藏掉，站方之後補上 src 也不會有人撤銷
  //（語料庫普查實證：wikihow `iframe[data-src="https://www.youtube.com/embed/…"]`）。
  function iframeEffectiveSrc(el) {
    const src = (el.getAttribute('src') || '').trim();
    if (src && !/^about:blank$/i.test(src)) return src;
    for (const at of LAZY_SRC_ATTRS) {
      const v = (el.getAttribute(at) || '').trim();
      if (v && !/^about:blank$/i.test(v)) return v;
    }
    return '';
  }

  // 「這個 iframe 是不是已知的內容 embed」單一判定。三個使用點（第三方 iframe 清除 /
  // figure 內非白名單 iframe / 動態側）共用。
  function isKnownMediaIframe(el) {
    if (!el || !el.getAttribute) return false;
    return isKnownMediaEmbedUrl(iframeEffectiveSrc(el));
  }

  // lazy 的已知媒體 iframe：把真網址搬進 src（與 hydrateLazyImages 同一個道理——閱讀模式
  // 不依賴站方「進畫面才載」的 script；翻頁模式是主文容器內橫向位移，站方等的進畫面事件
  // 不一定發生）。只處理白名單內的 embed，其他 iframe 不碰；被藏起來的不補（不必載）。
  // 紀錄併進 __lazyImages，退出時由 restoreLazyImages 還原（形狀相同）。
  function hydrateLazyMediaIframes(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const hydrations = [];
    for (const f of articleEl.querySelectorAll('iframe')) {
      const hadSrcAttr = f.hasAttribute('src');
      const prevSrc = hadSrcAttr ? f.getAttribute('src') : '';
      if (prevSrc.trim() && !/^about:blank$/i.test(prevSrc.trim())) continue; // 已有 src
      if (f.closest && f.closest('[data-jread-hidden]')) continue;
      const url = iframeEffectiveSrc(f);
      if (!url || !isKnownMediaEmbedUrl(url)) continue;
      hydrations.push({ el: f, prevSrc, hadSrcAttr });
      f.setAttribute('src', url);
    }
    hidden.__lazyImages = (hidden.__lazyImages || []).concat(hydrations);
  }

  function hideInsideArticleThirdPartyIframes(articleEl, hidden, scope) {
    for (const el of scopedQueryAll(scope, articleEl, 'iframe')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (isKnownMediaIframe(el)) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：video interlude widget（文章中段插播推薦影片）-------------
  //
  // GQ Taiwan / Vogue / Wired / Vanity Fair 等 Condé Nast 旗下站點共用
  // CMS，會在文章中段插入「WATCH」widget：一個 `<figure>` 內含 heading
  // ("WATCH")、外連的影片標題 `<a>`、與 iframe 影片 embed。實機是「另
  // 一篇影片的推薦」，跟主文無關，本質類似廣告插播。
  //
  // figure 預設由 PRESERVE_SEL（hideInsideArticleThirdPartyIframes 走
  // isInPreserved）保護不會被砍 iframe；外層 figure 自身也不會被其他
  // cleaner rule 動（figure 是主文媒體保護單位）。結果 widget 整塊殘留
  // 視覺上「heading + 標題連結 + 歪掉的影片 embed」。
  //
  // 結構性通則（不綁 hostname / 不綁 class / 不綁 data-testid）：
  //   - `<figure>` 自身**含 iframe 或 video**（媒體 embed）
  //   - **且**該 figure **含 `<a href>` text 長度 >= 20 chars**（指向別頁的
  //     「標題連結」；主文 figure 的 source-credit a 通常 < 10 chars）
  //   - 排除 figcaption 內的 inline a（主文圖說合法 inline link）
  //   - 排除主文本身與 articleEl 祖先
  //   → 視為 interlude widget，hide 整個外層 figure
  //
  // 為何 20 chars threshold：主文真實 figure 內的 a 連結通常是「source:
  // AP」「攝影：張三」「點此放大」這類 < 10 chars 短文字；interlude
  // widget 的 a 是「影片完整標題」，跨站慣例 20-100 chars。20 是兩者
  // 之間有安全 margin 的判定值。
  //
  // 為何不只 hide iframe / 只動內部結構：interlude widget 的 heading
  // ("WATCH") + 標題連結若留下，視覺殘留依然是「跟主文無關的推薦」；
  // 必須整塊 figure hide 才乾淨。
  //
  // 與 hideInsideArticleThirdPartyIframes 的關係：那條對「figure 外的
  // iframe」hide（未知 embed → noise）；本條對「整個 figure 是 widget
  // wrapper」hide（包了 iframe 但 figure 自身就是雜訊容器）。互補不重疊。
  function hideInsideArticleVideoInterludes(articleEl, hidden) {
    for (const fig of articleEl.querySelectorAll('figure')) {
      if (fig.dataset && fig.dataset.jreadHidden === '1') continue;
      if (fig === articleEl) continue;
      if (fig.contains && fig.contains(articleEl)) continue;
      // 必須含 iframe 或 video（媒體 embed 訊號）
      const hasMedia = fig.querySelector && fig.querySelector('iframe, video');
      if (!hasMedia) continue;
      // 必須含「指向別頁的長文字 a」(interlude title-link 訊號)
      let hasInterludeLink = false;
      const links = fig.querySelectorAll ? fig.querySelectorAll('a[href]') : [];
      for (const a of links) {
        // 主文圖說 inline link 跳過（合法）
        if (a.closest && a.closest('figcaption')) continue;
        const text = norm(a.textContent || '');
        // review 2026-12-03 A3-04：門檻按拉丁字元校準，中文影片標題常不到 20 字（「小賈斯汀
        // 回答網路上最常搜尋的問題」16 字，這條規則當初的實案就是 GQ Taiwan）。改看 CJK 權重；
        // 但只靠權重過門檻的那一段（raw 不到 20）另外要求連到同站別頁——中文圖片出處
        //「圖片來源：路透社／達志影像」13 字也過權重 20，出處連結連站外或不連別篇，插播的
        // 標題連結連到同站另一支影片
        if (NS.cjkWeightedLen(text) < 20) continue;
        if (text.length < 20 && !isSameSiteArticleLink(a)) continue;
        hasInterludeLink = true;
        break;
      }
      if (!hasInterludeLink) continue;
      hide(fig, hidden);
    }
  }

  // ---- 主文內：空殼媒體 embed placeholder（v1.7.0 Wired CNE 實證）----------
  //
  // 場景：Condé Nast（Wired / Vogue / GQ 等）CMS 在段落間插入 CNE 影片 /
  // 音訊 embed（`<figure class="cne-video-embed">` 內含 `<iframe>`）。實機
  // 觀察：閱讀模式接手後 player 腳本沒 init，iframe 的 `src` 是空字串、
  // 內部完全沒渲染任何東西——但外層 figure / 容器**仍保留 player 的預留
  // 高度**（Wired 實測 1081px）。結果主文中段冒出「一大段空白」（Jimmy
  // 2026-07-09 回報），視覺上像文章斷掉。
  //
  // 為何既有規則漏網：
  //   - hideInsideArticleThirdPartyIframes 走 isInPreserved，figure 屬
  //     PRESERVE_SEL、iframe 被保護不砍
  //   - hideInsideArticleVideoInterludes 需要「>= 20 字外連標題 a」，這種
  //     空 embed 一個字都沒有 → 不命中
  //
  // 結構性通則（不綁 hostname / class / data-testid，硬規則 3）：
  //   - `<figure>` 內含 `<iframe>`，且**每個 iframe 的 src 皆空 / about:blank**
  //     （player 從未載入的決定性訊號——真 embed 如 YouTube 一定有實 src）
  //   - **且** figure 內無任何 `<img>`（排除有 poster 縮圖的 embed，那種還有
  //     東西可看、保留）
  //   - **且** figure 內無帶 src / `<source>` 的 `<video>`（排除真影片）
  //   - **且** figure 的 textContent 為空（排除有圖說 / 標題文字的 embed）
  //   → 判定為空殼 placeholder，hide 整個 figure（外層預留高度容器隨之塌陷）
  //
  // 為何純 DOM 屬性判定、不量 rect：本規則的 forcing spec 跑在 jsdom，
  // getBoundingClientRect / innerText / naturalWidth 全不可靠；改用 iframe
  // src / img 存在性 / textContent 這類 jsdom 與真實 Chrome 一致的訊號。
  //
  // 為何要動態兜底（checkDynamicNoise 共用本 predicate）：CNE player 靠
  // intersection observer / 腳本 lazy-inject 那個空 iframe，常晚於 clean()
  // 才出現（實測同頁 reload 有時 clean 當下根本沒 iframe、有時才注入 1081px
  // 空殼）。純靜態 sweep 會 flaky 漏接——與 Substack recommendation / JWPlayer
  // 同款 lazy-inject-after-clean race，故靜態 + 動態雙軌共用此 predicate。
  function figureIsHollowMediaEmbed(fig, articleEl) {
    if (!fig || fig.nodeType !== 1 || fig.tagName !== 'FIGURE') return false;
    if (fig.dataset && fig.dataset.jreadHidden === '1') return false;
    if (fig === articleEl) return false;
    if (fig.contains && articleEl && fig.contains(articleEl)) return false;
    // v1.7.18：frame slot 除了 <iframe> 本尊，也認「frame-like stub」——
    // `allowfullscreen` / `frameborder` 依 HTML 規範只在 iframe 上有意義，
    // 出現在非 iframe 元素上＝lazy-load / 存檔改寫工具把 iframe 抽換成
    // 佔位殼（archive.today 實證：The Times 影片 embed 被改寫成
    // `<div allowfullscreen frameborder old-src …>` 空殼、旁邊 padding-top
    // span 撐 323px 預留高度 → 主文中段一塊空白）。stub 無 src 屬性
    // 走同一條「空 src ＝未載入」判定。
    const iframes = fig.querySelectorAll('iframe, [allowfullscreen], [frameborder]');
    if (!iframes.length) return false;
    // 每個 frame slot 都必須是空 src（未載入的 player placeholder 訊號）
    // v3.28.5（review 2026-12-26 R3-01）：真網址在 lazy 屬性（data-src…）的 iframe 不是空殼——
    // WordPress `<figure class="wp-block-embed"><iframe class="lazyload" data-src="youtube…">` 原本
    // 整塊被藏，而且這條排在 hydrateLazyMediaIframes 前面（它又跳過已藏的），影片永遠回不來。
    // 同一支影片放在 <div> 裡（v3.17.4 A3-03 修過）反而正常。非 iframe 的 stub 沒有 lazy 屬性，結果不變
    for (const f of iframes) {
      if (iframeEffectiveSrc(f)) return false;
    }
    // 有 poster 縮圖（<img>）→ 還有東西可看，保留
    if (fig.querySelector('img')) return false;
    // 有帶 src / <source> 的真 <video> → 保留
    for (const v of fig.querySelectorAll('video')) {
      if ((v.getAttribute('src') || '').trim() || v.querySelector('source')) return false;
    }
    // 有圖說 / 標題等可見文字 → 不是空殼，保留
    if (norm(fig.textContent || '')) return false;
    return true;
  }

  function hideInsideArticleHollowMediaEmbeds(articleEl, hidden) {
    for (const fig of articleEl.querySelectorAll('figure')) {
      if (figureIsHollowMediaEmbed(fig, articleEl)) hide(fig, hidden);
    }
  }

  // 動態 lazy-inject 兜底（與靜態 hideInsideArticleHollowMediaEmbeds 共用
  // figureIsHollowMediaEmbed）。三種 addedNode 時序都查：node 自身是 hollow
  // figure、iframe 被注入既存空 figure（祖先查，涵蓋「先空 figure 後 inject
  // iframe」hydrate 時序）、node 內含 hollow figure（外層 embed 容器整塊 inject）。
  // 回傳是否有 hide（呼叫端據此決定是否 continue）。
  //
  // 為何 dynamic observer 端需獨立呼叫、不能只靠 checkDynamicNoise：hollow
  // embed 載體是 `<figure>`（PRESERVE_SEL），observer callback 在呼叫
  // checkDynamicNoise 之前就 `if (isInPreserved(node)) continue`，preserved 的
  // figure / 其內 iframe node 會被短路。故本 helper 必須在 observer 的
  // isInPreserved guard 之前呼叫（與 pinDynamicEmbedFallbackImgs 同款「刻意排在
  // preserve 判定之前」）。
  function hideHollowMediaEmbedFrom(articleEl, node, hiddenList) {
    if (!articleEl.contains || !articleEl.contains(node)) return false;
    if (figureIsHollowMediaEmbed(node, articleEl)) { hide(node, hiddenList); return true; }
    if (node.closest) {
      const ancFig = node.closest('figure');
      if (ancFig && figureIsHollowMediaEmbed(ancFig, articleEl)) { hide(ancFig, hiddenList); return true; }
    }
    let any = false;
    if (node.querySelectorAll) {
      for (const fig of node.querySelectorAll('figure')) {
        if (figureIsHollowMediaEmbed(fig, articleEl)) { hide(fig, hiddenList); any = true; }
      }
    }
    return any;
  }

  // ---- 主文內：JS 影片播放器函式庫 widget（v0.8.140 inc.com 實證）---------
  // 場景：站點在主文段落間注入「Featured Video / 推薦影片」widget——JWPlayer 等
  // JS 影片播放器函式庫實例化的播放器，內容與本文無關（inc.com Domino's 文章中
  // 插「Patty Arvielo on Hiring」推薦影片），iPhone 上影片載入後標題 + 畫面疊在
  // 內文段落上嚴重干擾閱讀（Jimmy 2026-06-20 截圖實證）。
  //
  // 為何既有規則漏：inc.com 桌面版（cage）此 widget 由 hideInsideArticleByHeadingText
  // 命中「Featured Video」標籤文字清掉；但該文字標籤 + `.jwplayer` class 都是
  // JWPlayer JS **初始化時才加上**——iOS 上 JWPlayer 初始化在 cleaner 跑之後，
  // clean() 當下 wrapper 還是空殼、文字軌與 keyword 軌全認不出 → 漏網（cage 桌面
  // JWPlayer 在 page load 即 init 故碰巧接得到，iOS 不然）。hideInsideArticleVideoInterludes
  // 只接 <figure> + interlude <a> 也接不到（這是 <div> wrapper + 純 <p> 標題）。
  //
  // 結構訊號（非站點特判，硬規則 3）：
  //   - anchor 在 JS 播放器函式庫 root class（`.jwplayer`——函式庫通用簽章、跨站
  //     同一份 class，與 styler 既有 flickity / Swiper 處理同類；非站點 class）。
  //     `.jwplayer` 一旦出現（不論早晚）就是播放器已實例化的明確訊號
  //   - 從 root 往上爬找「注入 wrapper」：父層文字量未暴增（<= 當前 ×3 + 80）就
  //     繼續上爬、暴增（碰到 article body 段落）即停——把播放器 + 其標題 /
  //     「Featured Video」標籤一整塊框住，不誤含主文段落（cage probe 實證：
  //     featuredVideo wrapper 722 字、再上一層 article-container 跳到 5210 字、界線清楚）
  //   - 碰到 articleEl / ARTICLE / MAIN / BODY 邊界即停
  //   - 雙保險：wrapper 含 >= 100 chars 主文 <p>（不在播放器 root 內）→ 不 hide
  //
  // 時序覆蓋（單一資料源 hideVideoPlayerWidgetFrom，硬規則 5）：clean() 靜態掃
  // （`.jwplayer` 已存在時）+ checkDynamicNoise 動態接（iOS 晚 init 時 observer
  // subtree 捕捉新增的 `.jwplayer`）兩條 path 共用同一 wrapper 判定 + hide。
  //
  // 訊號層次（CLAUDE.md 工作流原則 3）：本條驗「主文內 JS 播放器函式庫 widget」
  // 一層；編輯性影片（<figure><video><figcaption> / YouTube iframe embed）不走
  // 函式庫 root class、不命中（inc 文中討論的 Domino's YouTube embed 正常保留）。
  const VIDEO_PLAYER_WIDGET_ROOT_SEL = '.jwplayer';

  // widget 自己在播放器之外帶的文字（「Featured Video」標籤＋影片標題）的寬限，CJK 權重。
  // inc.com 的 widget 外殼在 root 之外約 100 字；主文容器動輒數千
  const VIDEO_WIDGET_OUTSIDE_SLACK = 300;
  function pickVideoWidgetWrapper(root, articleEl) {
    let el = root;
    const tlen = (e) => norm(e.textContent).length;
    const rootLen = mainTextLen(norm(root.textContent));
    const outsideLen = (e) => Math.max(0, mainTextLen(norm(e.textContent)) - rootLen);
    while (el.parentElement) {
      const p = el.parentElement;
      if (p === articleEl || (p.hasAttribute && p.hasAttribute('data-jread-active')) ||
          p.tagName === 'ARTICLE' || p.tagName === 'MAIN' || p.tagName === 'BODY') break;
      // 父層文字量比當前大很多 = 父層已含主文段落，停在當前層
      if (tlen(p) > tlen(el) * 3 + 80) break;
      // v2.5.29：上面那條拿「含播放器自己的文字」當基準——播放器 root 裡的介面文字
      //（標題、說明、快速鍵提示、字幕選單）可以有上千字，基準被它灌大後，一整篇主文
      // 都不算「暴增」。space.com 翻譯後實證：root 1818 字、主文容器 4219 字
      //（中文譯文比原文短一截）≤ 1818×3+80 → 一路爬到主文容器，再被下方「含主文段落」
      // 保險擋下 → 播放器整顆留在文中。補一條只看 root 以外的文字（CJK 權重）：父層在
      // root 之外多出來的文字超過當前層的 3 倍＋VIDEO_WIDGET_OUTSIDE_SLACK＝碰到主文，停
      if (outsideLen(p) > outsideLen(el) * 3 + VIDEO_WIDGET_OUTSIDE_SLACK) break;
      // v2.2.17：父層含 h1、當前層不含＝父層是標題區，停在當前層（ms.now 翻譯輪
      // 實證：hero 播放器往上爬，每層文字量都沒暴增，一路爬到含 h1 + 副標的
      // content-header；原文輪靠下方 ≥100 字 <p> 保險擋下，譯文副標 58 字放行）
      if (p.querySelector('h1') && !el.querySelector('h1')) break;
      el = p;
    }
    return el;
  }

  // 單一資料源：靜態（clean）與動態（observer）共用。root = 命中的 .jwplayer。
  // v1.7.41（C5）：回傳「是否有處理」（hide 成功 / wrapper 已 hide 過視為已處理）
  // ——checkDynamicNoise 據此決定要不要 early return（guard 擋下時不可 return，
  // 否則同批注入的其他雜訊全跳過）。靜態 caller 忽略回傳值，語意不變。
  function hideVideoPlayerWidgetFrom(root, articleEl, hidden) {
    if (!root || root === articleEl) return false;
    if (root.contains && root.contains(articleEl)) return false;
    if (isInPreserved(root)) return false;
    const wrapper = pickVideoWidgetWrapper(root, articleEl);
    if (!wrapper || wrapper === articleEl) return false;
    if (wrapper.contains && wrapper.contains(articleEl)) return false;
    if (wrapper.dataset && wrapper.dataset.jreadHidden === '1') return true;
    // 雙保險：wrapper 誤含實質主文段落（>= 100 chars 的 <p>，不在播放器 root
    // 內）→ ratio 漏判時不 hide，避免吞主文
    // v2.2.17：門檻改 CJK 權重（raw 100 按拉丁校準，譯文副標 58 字一律放行——
    // 「中文站掉內容先查 raw 長度門檻」第四例）
    for (const p of wrapper.querySelectorAll('p')) {
      if (root.contains(p)) continue;
      if (mainTextLen(norm(p.textContent)) >= 100) return false;
    }
    hide(wrapper, hidden);
    return true;
  }

  function hideInsideArticleVideoPlayerWidgets(articleEl, hidden) {
    for (const root of articleEl.querySelectorAll(VIDEO_PLAYER_WIDGET_ROOT_SEL)) {
      hideVideoPlayerWidgetFrom(root, articleEl, hidden);
    }
  }

  // ---- 主文內：裝飾性 hero 背景影片（position:absolute → 閱讀模式留白）------
  // NYT 等站文章開頭以 cinemagraph（自動循環、無 controls 的背景影片）當 hero，
  // 結構是「固定高度 wrapper + position:absolute 的 <video> 填滿」。閱讀模式把
  // 卡片變窄後，absolute 影片不 reflow 回填，wrapper 仍靠固定高度撐 ~600px →
  // 整塊全白（Jimmy 2026-06-24 NYT china-robots-humanoid 截圖實證：第一屏空白、
  // 影片 computed position:absolute、paused、341×606 撐在 687px wrapper 內）。
  //
  // 結構訊號（非站點特判，硬規則 3）：
  //   - <video> computed position 為 absolute / fixed —— 脫離 flow＝wrapper 靠
  //     固定高度撐空間、影片不參與排版的明確訊號（inline 編輯影片是 static）
  //   - 無 controls 屬性 —— cinemagraph 背景影片無播放控制；可播放的編輯影片有
  //   - 從 video 往上爬到「父層含 heading（h1-h3）/ 碰語意邊界前的最後一層」當
  //     hide 目標：該 wrapper 含影片 + 其說明文字、不含標題、不含 article body
  //     （NYT header 含 h1 → 停在 header 下一層，保住標題與內文）
  //
  // 為何不直接 hide video：只藏影片本身、撐高度的 wrapper 與孤兒說明文字仍在；
  // 要連 wrapper + 影片說明整塊清掉才消除空白。
  //
  // 訊號層次（CLAUDE.md 工作流原則 3）：本條只清「absolute 無 controls 的裝飾
  // 背景影片」一層；<figure><video controls> 編輯影片（static + 有 controls）
  // 不命中、正常保留。雙保險：wrapper 含 heading 或 >= 3 個 <p>（疑似誤含 body）
  // → 不 hide。
  function pickDecorativeVideoWrapper(video, articleEl) {
    let el = video;
    while (el.parentElement) {
      const p = el.parentElement;
      if (p === articleEl || (p.hasAttribute && p.hasAttribute('data-jread-active')) ||
          p.tagName === 'ARTICLE' || p.tagName === 'MAIN' || p.tagName === 'BODY' ||
          p.tagName === 'HEADER') break;
      // 父層含任何標題 = 已涵蓋 h1 / 章節標題，停在當前層保住標題
      if (p.querySelector('h1, h2, h3')) break;
      el = p;
    }
    return el;
  }

  const HERO_VIDEO_WRAPPER_MAX_PROSE = 300;

  function hideInsideArticleDecorativeHeroVideos(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const video of articleEl.querySelectorAll('video')) {
      if (video.hasAttribute('controls')) continue;
      // v3.29.3：要按播放的內容影片（有封面、不自動播、不循環、不靜音）不是裝飾——
      // Substack 自家播放器沒有原生 controls 又是 absolute，原本被這條整塊藏掉
      //（判定與實例見 NS.isClickToPlayVideo）
      if (NS.isClickToPlayVideo && NS.isClickToPlayVideo(video)) continue;
      if (isInPreserved(video)) continue;
      let cs;
      try { cs = window.getComputedStyle(video); } catch (_) { continue; }
      if (cs.position !== 'absolute' && cs.position !== 'fixed') continue;
      const wrapper = pickDecorativeVideoWrapper(video, articleEl);
      if (!wrapper || wrapper === articleEl || wrapper === video) continue;
      if (wrapper.contains && wrapper.contains(articleEl)) continue;
      if (wrapper.dataset && wrapper.dataset.jreadHidden === '1') continue;
      // 雙保險：wrapper 含 heading 或 >= 3 個 <p>（疑似誤含主文 body）→ 不 hide
      if (wrapper.querySelector('h1, h2, h3')) continue;
      if (wrapper.querySelectorAll('p').length >= 3) continue;
      // v2.2.18：段落不用 <p> 的主文（wikiHow 步驟在 li > div.step）上面那條擋不到
      // ——每步一支無 controls 的 absolute 示範動畫，往上爬到「方法」區塊（父層才有
      // h3）整塊 4K 字被藏。裝飾 hero 的 wrapper 只帶影片 + 短說明，非連結文字
      // 超過 HERO_VIDEO_WRAPPER_MAX_PROSE＝誤含主文
      if (nonLinkProseWeight(wrapper) > HERO_VIDEO_WRAPPER_MAX_PROSE) continue;
      hide(wrapper, hidden);
    }
  }

  // ---- 主文內：要按播放的內容影片補原生控制列（v3.29.3，Substack 實證）----
  // 自訂播放器的播放鍵是站方疊在影片上的 <button>，閱讀模式「按鈕一律清」之後影片
  // 只剩一張封面、按不了。這類影片（NS.isClickToPlayVideo：有封面、不自動播、不循環、
  // 不靜音，而且沒有原生 controls）補上瀏覽器原生控制列，退出閱讀模式時拿掉。
  // 不碰：已有 controls 的、會自己播的裝飾影片、已被藏掉的（自己或祖先）、播放器外殼裡
  // 沒有站方按鈕的（我們沒拿走任何東西就不補——維基的影片縮圖在靜態 HTML 裡沒有按鈕，
  // 補了 controls 會觸發 styler「含 video[controls] 的祖先鏈一律 block＋影片撐滿寬」，
  // 浮動 figure 的圖說被擠成 32px 寬的直條；語料庫 fa / he 維基實證）。
  // 靜態（clean）與動態（observer 接到晚掛上的播放器）共用這一支
  const NATIVE_CONTROLS_ATTR = 'data-jread-native-controls';
  // 播放器外殼裡有沒有站方自己的控制鍵：從 video 往上最多 5 層，碰到含段落 / 標題或
  // 第二支影片的容器就停（那已經不是這支影片的外殼）
  function videoHasCustomControl(video, articleEl) {
    let el = video.parentElement;
    for (let i = 0; el && el !== articleEl && i < 5; i++, el = el.parentElement) {
      if (el.querySelector('p, h1, h2, h3, h4, h5, h6') || el.querySelectorAll('video').length > 1) return false;
      if (el.querySelector('button, [role="button"]')) return true;
    }
    return false;
  }
  function giveClickToPlayVideoControls(video, hidden, articleEl) {
    if (!video || video.tagName !== 'VIDEO' || video.hasAttribute('controls')) return false;
    if (!NS.isClickToPlayVideo || !NS.isClickToPlayVideo(video)) return false;
    if (video.closest && video.closest('[data-jread-hidden="1"]')) return false;
    if (!videoHasCustomControl(video, articleEl)) return false;
    video.setAttribute('controls', '');
    video.setAttribute(NATIVE_CONTROLS_ATTR, '1');
    addStyleResets(hidden, [{ el: video, prev: {}, __removeAttr: NATIVE_CONTROLS_ATTR, __removeAttr2: 'controls' }]);
    return true;
  }
  function giveClickToPlayVideosControls(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    for (const video of articleEl.querySelectorAll('video')) giveClickToPlayVideoControls(video, hidden, articleEl);
  }

  // ---- 主文內：影片被清掉後留下的「標題連結＋摘要」（v2.5.26，foxnews 實證）----
  // 文首的精選影片區塊：播放器 iframe 被第三方 iframe 規則清掉（或根本沒載入）、
  // 外殼再被空白佔位規則收掉之後，底下「連到影片頁的標題＋一段摘要」還留著——
  // 讀起來是一行粗體標題加一段與首段重複的文字（真站 probe：div.featured-video >
  // [.video-container 已藏, .info > .caption > h4 > a + p]）。影片有顯示時這兩行是
  // 影片的說明、照舊保留；影片沒了才是孤兒。結構判準（不看 class）：
  //   - 起點：被我們藏掉的 iframe / video
  //   - 往上最多 5 層，找到第一個還有可見文字的祖先 B
  //   - B 裡沒有任何看得到的媒體（img / picture / video / iframe / svg 大圖）
  //   - B 的可見內容只有：一個連結式標題（h2–h6 包 <a>）＋至多一段 <p>，
  //     可見文字幾乎全在這兩者內（其餘 ≤ 4 字），總權重 ≤ ORPHAN_TEASER_MAX_WEIGHT
  // 內文段落旁邊剛好有個被清掉的廣告 iframe 不會命中：B 會是內文容器，裡面不只
  // 一段 <p>、也沒有連結式標題。
  const ORPHAN_TEASER_MAX_WEIGHT = 500;
  function hideOrphanMediaTeaserCaptions(articleEl, hidden) {
    const isHiddenEl = (n) => !!(n.closest && n.closest('[data-jread-hidden="1"]'));
    for (const media of articleEl.querySelectorAll('iframe, video')) {
      if (!isHiddenEl(media)) continue;
      let B = null;
      for (let n = media.parentElement, up = 0; n && n !== articleEl && up < 5; n = n.parentElement, up++) {
        if (isHiddenEl(n)) continue;
        if (norm(_visibleTextOf(n))) { B = n; break; }
      }
      if (!B || B === articleEl || B.contains(articleEl)) continue;
      if (B.dataset && B.dataset.jreadHidden === '1') continue;
      if (isInPreserved(B)) continue;
      let hasMedia = false;
      for (const m of B.querySelectorAll('img, picture, video, iframe, canvas, object, embed')) {
        if (!isHiddenEl(m)) { hasMedia = true; break; }
      }
      if (hasMedia) continue;
      const heads = Array.from(B.querySelectorAll('h2, h3, h4, h5, h6')).filter(h => !isHiddenEl(h) && norm(h.textContent));
      if (heads.length !== 1) continue;
      const h = heads[0];
      if (!h.querySelector('a[href]')) continue;
      if (headingHasSelfLinkPermalink(h)) continue;
      const paras = Array.from(B.querySelectorAll('p')).filter(x => !isHiddenEl(x) && norm(x.textContent));
      if (paras.length > 1) continue;
      const all = norm(_visibleTextOf(B));
      if (NS.cjkWeightedLen(all) > ORPHAN_TEASER_MAX_WEIGHT) continue;
      let rest = all.replace(norm(h.textContent), '');
      if (paras[0]) rest = rest.replace(norm(paras[0].textContent), '');
      if (rest.replace(/\s/g, '').length > 4) continue;
      hide(B, hidden);
    }
  }

  // ---- 主文內：作者列的社群帳號連結（v2.5.26，cnbc 實證）------------------
  // 作者名底下另掛「@handle」連到 X / LinkedIn 的連結（cnbc 的 Author-authorTwitter：
  // 「@KatieTarasov」「@https://www.linkedin.com/in/…」）。作者名與日期要留，社群
  // 帳號不是（Jimmy 2026-11-18：聯絡方式、社群帳號屬於作者簡介那一類）。
  // 結構判準（不看 class）：
  //   - <a> 的文字整段是「@帳號」形狀，href 指向社群平台的個人頁
  //   - 所在的父元素扣掉所有連結後沒有其他文字（標點不算）——內文句子裡提到
  //     「@某人」的連結（父元素是有散文的段落）不動
  // 只藏那一條連結，同一列的作者名連結不受影響。
  const SOCIAL_PROFILE_HOST_RE = buildHostSuffixRe(SOCIAL_PLATFORM_HOST_PARTS); // 清單在檔頭規則表 (3)
  function hideSocialHandleLinks(articleEl, hidden) {
    for (const a of articleEl.querySelectorAll('a[href]')) {
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      const t = norm(a.textContent);
      // v2.5.56：圖示字型版——連結沒有字、沒有 img / svg，只有空的 <i> / <span> 圖示載體
      //（字形畫在 ::before），連到社群平台個人頁（nirbanroy 作者名後「X」「LinkedIn」：
      // `<a aria-label="… on X"><i class="fa-brands fa-x-twitter"></i></a>`；圖示字型沒載到時
      // 畫成空心方框）。icon-only 規則要求有 img / svg 才算圖示，這型漏網
      const glyphOnly = !t && !a.querySelector('img, svg, picture, video') &&
        !!a.querySelector('i, span') && !a.querySelector('i *, span *');
      if (!glyphOnly && !/^@\S{2,80}$/.test(t)) continue;
      let u;
      try { u = new URL(a.getAttribute('href') || '', location.href); } catch (_) { continue; }
      if (!SOCIAL_PROFILE_HOST_RE.test(u.hostname)) continue;
      const parent = a.parentElement;
      if (!parent) continue;
      // v3.7.7：父層其他字只算看得見的（thewoksoflife 食譜卡尾「@thewoksoflife」：父層另有一句
      // 已被清掉的「Did You Make This? Tag us on Instagram…」，textContent 仍算進去 → 漏網）
      let rest = norm(visibleRenderedText(parent));
      for (const l of parent.querySelectorAll('a')) rest = rest.replace(norm(l.textContent), '');
      if (rest.replace(/[\s|｜·•,，、/／()（）:：\-–—]/g, '')) continue;
      if (isInPreserved(a)) continue;
      hide(a, hidden);
    }
  }

  // ---- 主文內：文末的社群追蹤列（v3.7.7）--------------------------------------
  // readwise.io 分享頁文末「歡迎在你喜愛的各大社群平台上追蹤我： YouTube | TikTok |
  // Substack | Bluesky | Gumroad。」（語料庫 KNOWN-ISSUES，Jimmy 2026-11-27 裁定：只清文末純連結
  // 的社群追蹤列，結構性規則、不綁站；頁首會員 CTA 不動）。作者自己寫在內文裡的段落，
  // 沒有 class、字樣也因作者而異，改看結構：
  //   - <p> / <div>（沒有區塊子元素）裡至少 3 條連結，每條都連到社群或創作者平台、文字 ≤ 20 字
  //   - 扣掉連結後只剩分隔符與一句引言（權重 ≤ 40；「Follow me:」「追蹤我：」）
  //   - 在文末：前面的內文字數占全文 60% 以上（頁首的同型列不動）
  // 頁首那段混了 Amazon 連結（不是社群平台），本來就不中
  const FOLLOW_ROW_HOST_RE = buildHostSuffixRe(SOCIAL_PLATFORM_HOST_PARTS.concat(CREATOR_PLATFORM_HOST_PARTS)); // 清單在檔頭規則表 (3)
  const FOLLOW_ROW_MIN_LINKS = 3;
  const FOLLOW_ROW_LEAD_MAX_WEIGHT = 40;
  const FOLLOW_ROW_TAIL_SHARE = 0.6;
  function hideTailSocialFollowRows(articleEl, hidden) {
    const total = norm(articleEl.textContent || '').length;
    if (!total) return;
    for (const blk of articleEl.querySelectorAll('p, div')) {
      if (blk.dataset && blk.dataset.jreadHidden === '1') continue;
      if (blk.closest('[data-jread-hidden="1"]')) continue;
      if (blk.querySelector('p, div, ul, ol, table, img, picture, video, iframe, h1, h2, h3, h4, h5, h6')) continue;
      const links = Array.from(blk.querySelectorAll('a[href]'));
      if (links.length < FOLLOW_ROW_MIN_LINKS) continue;
      let ok = true;
      let rest = norm(blk.textContent || '');
      for (const a of links) {
        const t = norm(a.textContent);
        if (!t || t.length > 20) { ok = false; break; }
        let u;
        try { u = new URL(a.getAttribute('href') || '', location.href); } catch (_) { ok = false; break; }
        if (!FOLLOW_ROW_HOST_RE.test(u.hostname)) { ok = false; break; }
        rest = rest.replace(t, '');
      }
      if (!ok) continue;
      if (NS.cjkWeightedLen(rest.replace(/[\s|｜·•,，、/／()（）:：\-–—.。!！]/g, '')) > FOLLOW_ROW_LEAD_MAX_WEIGHT) continue;
      // 位置：blk 之前的文字（DOM 序）占全文的比例
      let before = 0;
      const walker = document.createTreeWalker(articleEl, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (blk.contains(n)) break;
        before += norm(n.nodeValue || '').length;
      }
      if (before / total < FOLLOW_ROW_TAIL_SHARE) continue;
      if (isInPreserved(blk)) continue;
      hide(blk, hidden);
    }
  }

  // ---- 主文內：只有一條頁內跳轉連結的區塊（v2.5.51）---------------------------
  // lawfare 窄版首圖下「Meet The Authors」：側欄裡一個 div 只包一條 `<a href="#postContributors">`，
  // 跳到同頁的作者區。寬版整條側欄被 inset 卡片規則（幾何：窄於主文一半）清掉；窄版站方把
  // 側欄疊進主欄、幾何訊號消失，這一行就留下來。「跳到某處」的連結（Jump to recipe、
  // Back to top、Skip to comments）是頁面導航，不是內文——不看字樣，看結構：
  //   - div / p 的全部文字就是一條連結的文字，連結 href 是 `#id`、該 id 在本頁存在
  //   - 文字 1–40 字；不在 li（目錄清單）、標題、表格、figure 裡
  // 內文的註腳 [1] 在段落句子裡（區塊還有別的字），不命中
  const JUMP_LINK_MAX_TEXT = 40;
  function hideLoneInPageJumpLinks(articleEl, hidden) {
    const doc = articleEl.ownerDocument;
    for (const a of articleEl.querySelectorAll('a[href^="#"]')) {
      if (a.closest('[data-jread-hidden="1"]')) continue;
      const href = a.getAttribute('href') || '';
      if (href.length < 2) continue;
      let id = href.slice(1);
      try { id = decodeURIComponent(id); } catch (_) { /* 保留原字串 */ }
      if (!doc.getElementById(id)) continue;
      const t = norm(a.textContent);
      if (!t || t.length > JUMP_LINK_MAX_TEXT) continue;
      if (a.closest('li, h1, h2, h3, h4, h5, h6, table, figure, nav')) continue;
      const block = a.parentElement && a.parentElement.closest('div, p');
      if (!block || block === articleEl || !articleEl.contains(block) || block.contains(articleEl)) continue;
      if (norm(block.textContent) !== t) continue;
      if (block.querySelector('img, picture, video, iframe')) continue;
      if (isInPreserved(block)) continue;
      hide(block, hidden);
    }
  }

  // ---- 主文內：「粗體標籤：＋單一同站文章連結」的推薦段落（v2.5.26）----------
  // 內文段落間插的「Read more: <a>另一篇文章</a>」「WATCH: <a>影片</a>」
  // （nautil.us、cnbc 實證）。既有 heading 字樣規則要靠字樣命中，而且段落稍長就被
  // 「行內強調」guard 放行（cnbc 60 字的 WATCH 行原文也漏）；翻譯後字樣又失效
  // （「閱讀更多：」「觀看：」）。改看結構、不看字樣：
  //   - <p> 的內容只有：開頭一個粗體標籤（strong / b，文字以冒號結尾、權重 ≤ 24）
  //     ＋一條連結，其餘只剩引號與標點
  //   - 那條連結是同站的文章連結（isSameSiteArticleLink）、文字像標題
  //     （權重 ≥ LABELED_LIST_MIN_LINK_WEIGHT）
  // 「Source: <a>外站</a>」「Download: <a>檔案</a>」不是同站文章連結，不命中；
  // 粗體開頭、後面接散文的段落（「Update: 本文已更正…」）有連結以外的文字，不命中。
  const PROMO_LABEL_MAX_WEIGHT = 24;
  function hideLabeledPromoLinkParagraphs(articleEl, hidden) {
    for (const p of articleEl.querySelectorAll('p')) {
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      const links = p.querySelectorAll('a[href]');
      if (links.length !== 1) continue;
      const a = links[0];
      const first = p.firstElementChild;
      if (!first || (first.tagName !== 'STRONG' && first.tagName !== 'B')) continue;
      if (first.contains(a)) continue;
      // 標籤前不可有文字
      let lead = '';
      for (let n = p.firstChild; n && n !== first; n = n.nextSibling) lead += n.textContent || '';
      if (norm(lead)) continue;
      const label = norm(first.textContent).replace(/[“”"'‘’「」『』《》\s]+$/, '');
      if (!/[:：]$/.test(label)) continue;
      if (NS.cjkWeightedLen(label) > PROMO_LABEL_MAX_WEIGHT) continue;
      const linkText = norm(a.textContent);
      if (NS.cjkWeightedLen(linkText) < LABELED_LIST_MIN_LINK_WEIGHT) continue;
      if (!isSameSiteArticleLink(a)) continue;
      let rest = norm(p.textContent).replace(norm(first.textContent), '').replace(linkText, '');
      if (rest.replace(/[\s“”"'‘’「」『』《》.。:：]/g, '')) continue;
      if (isInPreserved(p)) continue;
      hide(p, hidden);
    }
  }

  // ---- 主文內：inset 相關文章嵌入卡（v0.8.48 npr 實測）-------------------
  // 新聞站在主文段落間插「相關文章嵌入卡」：縮圖 + kicker 連結 + 標題連結，
  // 常以 float / 窄欄 inset 排版（npr `.bucketwrap.internallink.insettwocolumn`，
  // class 無 noise keyword 語意）。結構性特徵（不綁 class / hostname）：
  //   - 文字幾乎全在 <a> 內（linkDensity >= 0.9）——嵌入卡只有 kicker + 標題
  //   - 文字量 15-300 chars（一至兩張卡的標題量級；排除空容器與真內容區）
  //   - 含「heading 包連結」（h2-h4 > a，嵌入卡的標題連結慣例結構）
  //   - float left/right 或寬 < article 50%（inset 排版幾何特徵）
  // 主文圖片 wrapper（img + credit link）無 heading 連結不命中；自連結標題
  // （permalink heading）與 byline 各有 guard。
  const INSET_LINK_CARD_MIN_TEXT = 15;
  const INSET_LINK_CARD_MAX_TEXT = 300;
  const INSET_LINK_CARD_MIN_LD = 0.9;
  const INSET_LINK_CARD_MAX_WIDTH_RATIO = 0.5;

  function hideInsideArticleInsetLinkCards(articleEl, hidden) {
    let articleWidth = 0;
    try { articleWidth = articleEl.getBoundingClientRect().width; } catch (_) { /* noop */ }
    for (const el of articleEl.querySelectorAll('div, aside')) {
      if (el === articleEl) continue;
      if (el.contains && el.contains(articleEl)) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      const t = norm(el.textContent);
      // v3.28.7（R3-08）：上下限都用 CJK 權重
      if (mainTextLen(t) < INSET_LINK_CARD_MIN_TEXT || mainTextLen(t) > INSET_LINK_CARD_MAX_TEXT) continue;
      // v2.2.17：連結密度以「去掉所有空白」的字數算。norm() 在連結之間補的空白
      // 只進分母（整塊文字）、不進分子（各連結各自 norm），中文譯文把字數壓到約
      // 1/3 後，兩三個空白就占掉一成——lawfare 翻譯輪實證：右側 rail 全是連結、
      // 沒有任何非連結文字，ld 卻從 0.96 掉到 0.88 < 0.9 門檻、整條 rail 併入文末。
      // 長度門檻（上一行）維持原量法。
      const bare = (x) => (x || '').replace(/\s+/g, '').length;
      const tBare = bare(el.textContent);
      let linkLen = 0;
      for (const a of el.querySelectorAll('a')) linkLen += bare(a.textContent);
      if (!tBare || linkLen / tBare < INSET_LINK_CARD_MIN_LD) continue;
      if (!el.querySelector('h2 a, h3 a, h4 a')) continue;
      // 自連結 permalink 標題（本文標題卡）保護——translate-proof URL 訊號
      if (containsSelfLinkTitleHeading(el)) continue;
      // v0.8.100 theverge：lone section 標題 guard（與 sidebar 條件 A 同款）。
      // 嵌入卡的結構是「縮圖 + kicker 連結 + 標題連結」多元素；本 block 若內容
      // 就是一個 heading（heading 文字 ≈ block 全文）＝ 連結式 section 標題、非
      // 嵌入卡，放行。theverge 較長的 section 標題（>= 15 chars）會落入本規則
      // text 區間 + linkDensity 1.0，real Chrome 幾何命中 floated/narrow 被誤殺
      //（短標題如「Gemini 3.5」因 < 15 chars 才倖免——「只有前面幾個出來」病徵）。
      if (isLoneSectionHeadingColumn(el)) continue;
      // byline 保護（與 sidebar-column 條件 A 同款）：短文 + byline pattern
      if (t.length < BYLINE_MAX_TEXT_LEN && bylineTextProtects(t)) continue;
      let cs, r;
      try { cs = window.getComputedStyle(el); r = el.getBoundingClientRect(); } catch (_) { continue; }
      const floated = cs && (cs.float === 'left' || cs.float === 'right');
      const narrow = articleWidth > 0 && r && r.width > 0 &&
        r.width < articleWidth * INSET_LINK_CARD_MAX_WIDTH_RATIO;
      if (!floated && !narrow) continue;
      hide(el, hidden);
    }
    // v2.5.54：不看寬度的第二條路（同站他篇推薦區塊）。上面靠「浮動或窄於主文一半」
    // 認 inset 卡片；站方窄版把側欄排進主欄（npr 430 卡片、bbc 430 links-block、quanta
    // 翻譯後「相關閱讀：」）時位置條件不成立就漏網。改看區塊本身的結構，見
    // isSameSiteTeaserLinkBlock。
    for (const el of articleEl.querySelectorAll('div, aside, section, ul, nav')) {
      if (el === articleEl) continue;
      if (el.contains && el.contains(articleEl)) continue;
      if (el.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(el)) continue;
      if (!isSameSiteTeaserLinkBlock(el)) continue;
      hide(el, hidden);
      markHiddenWhy(el, 'teaser-links');
    }
  }

  // v2.5.54：同站他篇推薦區塊（不看寬度）。全部成立才算：
  //   - 至少 3 條有字的連結（「標題連結＋縮圖」的卡片形狀 2 條即可），每條都是同站他篇
  //     文章（isSameSiteArticleLink：非本頁、非外站），也不是錨點或檔案；清單的每一項
  //     都只有連結
  //   - 裡面的 h2–h6 字全是連結字（作者下的節標題＝文件的一節，不是推薦區塊）
  //   - 連結以外的文字加權 ≤ LABELED_LIST_MAX_LABEL_WEIGHT（一行短標籤，如「Related:」
  //     「More weekend picks from James Gallagher」；與標籤式推薦清單同一把尺）
  //   - 每條連結文字像標題（加權 ≥ LABELED_LIST_MIN_LINK_WEIGHT），或是「h2–h4 包連結＋
  //     連結裡有縮圖」的卡片
  //   - 不含表格 / 程式碼 / 引言 / h1；本身不在 li 裡（清單項目由外層整體判斷）
  //   - 前一個看得到、有字的兄弟不是標題、也不是包著標題的短外殼（維基「參見」、
  //     hatnote「主條目：」這類由作者標題領起的連結清單是內容）
  //   - 區塊裡沒有不在連結內的大圖（≥ 64px）、figcaption 或 © 版權署名（畫作圖＋
  //     購買連結、圖說結構＝內容）
  const TEASER_BLOCK_MAX_TEXT = 400;
  const TEASER_HEAD_MAX_WEIGHT = 24;
  function isSameSiteTeaserLinkBlock(el) {
    const t = (el.textContent || '').replace(/\s+/g, '');
    if (t.length < 4 || t.length > TEASER_BLOCK_MAX_TEXT) return false;
    if (el.closest('li')) return false;
    if (el.querySelector('table, pre, blockquote, h1, figcaption')) return false;
    const links = Array.from(el.querySelectorAll('a[href]')).filter((a) => norm(a.textContent));
    // v3.7.7：縮圖卡片——每條連結都包一張縮圖＋像標題的字（aljazeera「أخبار مقترحة」輪播：
    // `a > img + span`，沒有標題包連結，舊的卡片形狀認不到）
    const thumbCard = links.length >= 2 && links.every((a) => !!a.querySelector('img, picture') &&
      NS.cjkWeightedLen(norm(a.textContent)) >= LABELED_LIST_MIN_LINK_WEIGHT);
    // 作者自己下的節標題（h2–h6 的字不全是連結字）＝文件的一節（「See also」「參見」），不是推薦區塊
    // v3.7.7：縮圖卡片區塊開頭的一個短標題（區塊自己的標題，權重 ≤ TEASER_HEAD_MAX_WEIGHT）放行——
    // 維基「參見」這類作者節標題底下是純文字連結，沒有縮圖卡片，不受影響
    let headAllowance = thumbCard ? 1 : 0;
    for (const h of el.querySelectorAll('h2, h3, h4, h5, h6')) {
      const ht = norm(h.textContent);
      if (!ht) continue;
      let lt = '';
      for (const a of h.querySelectorAll('a')) lt += norm(a.textContent);
      if (!h.closest('a') && lt.replace(/\s/g, '') !== ht.replace(/\s/g, '')) {
        if (headAllowance > 0 && !lt && NS.cjkWeightedLen(ht) <= TEASER_HEAD_MAX_WEIGHT &&
            !(h.compareDocumentPosition(links[0]) & Node.DOCUMENT_POSITION_PRECEDING)) { headAllowance -= 1; continue; }
        return false;
      }
    }
    const card = thumbCard || (!!el.querySelector('h2 a, h3 a, h4 a, a h2, a h3, a h4') && !!el.querySelector('a img, a picture'));
    // 至少 3 條連結（兩條的裸連結清單常是引用 / 上下篇導覽，結構上分不出來）；卡片形狀例外
    if (links.length < (card ? 2 : 3)) return false;
    // 清單的每一項都只有連結（項目裡另有說明文字＝帶註解的清單，是內容）
    for (const li of el.querySelectorAll('li')) {
      if (norm(li.textContent) && !linksIfLinkOnly(li)) return false;
    }
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#' || IMAGE_HREF_RE.test(href) || /\.(pdf|zip)(\?|#|$)/i.test(href)) return false;
      if (!isSameSiteArticleLink(a)) return false;
    }
    let linkW = 0;
    for (const a of links) linkW += NS.cjkWeightedLen(norm(a.textContent));
    const nonLinkW = NS.cjkWeightedLen(norm(el.textContent)) - linkW;
    if (nonLinkW > LABELED_LIST_MAX_LABEL_WEIGHT) return false;
    // 版權署名（©）＝圖說結構：畫作圖（署名包在圖片連結裡）＋「Buy or Sell」連結這類
    // 是內容（myartbroker）。推薦卡的字是 kicker 與標題，不帶版權署名
    if (/[©℗]/.test(el.textContent || '')) return false;
    const titleLike = links.every((a) => NS.cjkWeightedLen(norm(a.textContent)) >= LABELED_LIST_MIN_LINK_WEIGHT);
    if (!titleLike && !card) return false;
    for (const img of el.querySelectorAll('img')) {
      if (img.closest('a')) continue;
      let r = null;
      try { r = img.getBoundingClientRect(); } catch (_) { r = null; }
      const w = (r && r.width) || parseFloat(img.getAttribute('width')) || 0;
      const h = (r && r.height) || parseFloat(img.getAttribute('height')) || 0;
      if (w >= 64 && h >= 64) return false;
    }
    let prev = el.previousElementSibling;
    while (prev && ((prev.dataset && prev.dataset.jreadHidden === '1') || !norm(prev.textContent))) prev = prev.previousElementSibling;
    // 前一個兄弟是標題，或是包著標題的短外殼（維基 `div.mw-heading`：h2＋[編輯] 連結）
    if (prev && (/^H[1-6]$/.test(prev.tagName) ||
        (prev.querySelector('h1, h2, h3, h4, h5, h6') && NS.cjkWeightedLen(norm(prev.textContent)) <= 60))) return false;
    if (containsSelfLinkTitleHeading(el)) return false;
    return true;
  }

  // ---- 主文內：整張 figure 就是一個他篇連結卡（v1.7.57 theguardian 實測）----
  // 場景：2026-08-08 page rounds，Guardian long read 文中夾著一張 608×366 的
  // 推薦卡（縮圖 460×276 + 他篇標題 + 「Read more」），整張完整顯示在 reader card
  // 內（residual-strict 兩輪都命中「Read more」，但殘留的其實是整張卡）。
  //
  // 為什麼既有規則全部漏掉（probe 實證）：
  //   - `hideInsideArticleByHeadingText`：文字命中 `^read\s+(more|next|also)`，
  //     但 `isInPreserved` 因為外層是 `<figure>` 直接 continue（媒體保護）
  //   - `hideInsideArticleInsetLinkCards`：只掃 div/aside、且同樣被 isInPreserved
  //     擋掉；幾何閘也要求 floated / narrow，這張卡是滿版心寬
  //
  // 結構通則（非站點特判）：`<figure>` 的語意是「文中獨立的媒體 / 圖表 + 圖說」。
  // 一個 figure 若**全部內容都被單一 `<a>` 包住、連到另一個頁面、而且沒有
  // figcaption**，它就不是媒體 figure，是一張連結卡。
  // 誤殺邊界（四道閘缺一不可）：
  //   - 有 figcaption → 是真圖說，放行（最常見的合法 figure）
  //   - 連結數 ≠ 1，或 `<a>` 沒有包住 figure 的全部文字 → 不是「整張都是連結」
  //   - figure 文字 < 20 chars → 只是「圖包在連結裡」（lightbox / 攝影師署名連結），
  //     沒有他篇標題，放行
  //   - href 指向圖檔 / 錨點 / 本頁 → lightbox 或本文標題卡，放行
  const FULL_LINK_CARD_MIN_TEXT = 20;
  const IMAGE_HREF_RE = /\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?)(\?|#|$)/i;

  function hideInsideArticleFullLinkCardFigures(articleEl, hidden) {
    for (const fig of articleEl.querySelectorAll('figure')) {
      if (fig.contains && fig.contains(articleEl)) continue;
      if (fig.dataset && fig.dataset.jreadHidden === '1') continue;
      if (fig.querySelector('figcaption')) continue;
      const links = fig.querySelectorAll('a[href]');
      if (links.length !== 1) continue;
      const a = links[0];
      const figText = norm(fig.textContent);
      if (mainTextLen(figText) < FULL_LINK_CARD_MIN_TEXT) continue; // v3.28.7（R3-08）：CJK 權重，中文標題 10 字起
      if (norm(a.textContent) !== figText) continue;   // `<a>` 必須包住 figure 全部文字
      const href = a.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#') continue;
      if (IMAGE_HREF_RE.test(href)) continue;          // lightbox / 原圖連結
      let target;
      try { target = new URL(href, location.href); } catch (_) { continue; }
      // 2026-10-07 review A-14：第五道閘——連結必須**同源**。推薦卡連的是站內
      // 他篇（Guardian rich link 實案 href="/world/…"）；部落格 / 攝影站慣例
      // `<figure><a href="https://flickr.com/…"><img><span>Photo: John Doe /
      // Flickr, CC BY 2.0</span></a></figure>`（圖說放 span 不放 figcaption、整組
      // 連到來源 / 授權頁）前四道閘全過，整張內容圖被當連結卡藏掉（合成頁
      // Chromium probe 實證）。站外連結是出處 / 授權，是內容的一部分——與
      // hideInsideArticleInlineRelatedLinkParagraphs 的同源判準一致（兩處都問
      // urlIsSameSiteArticle 的 'origin' 政策；本文自連結＝標題卡，同樣不算）。
      if (!urlIsSameSiteArticle(target, 'origin')) continue;
      hide(fig, hidden);
    }
  }

  // ---- 主文內：行內他篇推薦段（v1.7.57 newtalk 實測）----------------------
  // 場景：新聞站在正文段落之間插一行「短前綴：〈他篇標題連結〉」的推薦列。
  //   <p class="recommend">全站首選：<a href="/news/view/…">慈濟聲明未解釋被詐十億…</a></p>
  //   <p class="recommend">現正最夯：<a href="/news/view/…">坐等拿回犯罪所得？他批…</a></p>
  //
  // 為什麼不用關鍵字清單解決：newtalk 同一篇文章裡就出現兩種不同前綴（「全站首選」
  // 「現正最夯」），且會隨編輯輪換——2026-08-08 page rounds 第一輪把「全站首選」
  // 加進 NOISE_HEADING_TEXT_RE 後重驗，同篇立刻換成「現正最夯」殘留。關鍵字是
  // 打地鼠，結構才是不變的那一面（CLAUDE.md 硬規則 3）。
  //
  // 結構簽名：一個段落的**全部內容**就是「很短的引導詞 + 冒號 + 單一站內連結」，
  // 連結文字有標題長度，連結後面沒有任何文字。正常行內引用長這樣的機率極低——
  // 正文引用連結後面一定還有話要說（「…<a>報導</a>指出…」）。
  //
  // 誤殺邊界（各自對應一道閘）：
  //   - 前綴 > 10 chars 或不以冒號結尾 → 是正常句子的一部分，放行
  //   - 連結後還有文字 → 是行內引用，放行
  //   - 連結文字 < 15 chars → 圖片來源 / 署名連結（「圖／Getty」），放行
  //   - 跨網域連結 → 資料出處 / 原文出處引用，是內容不是站內推薦，放行
  //   - 連到本頁 pathname → permalink，放行
  const INLINE_RELATED_PREFIX_MAX = 10;
  const INLINE_RELATED_LINK_MIN_TEXT = 15;
  const INLINE_RELATED_PREFIX_RE = /[：:]$/;
  // 2026-10-07 review A-18：同一個結構簽名也長在**出處行**身上——「資料來源：<a>本報
  // 先前報導〈…〉</a>」「參考：<a>…</a>」「原文出處：<a>…</a>」（合成頁真 Chromium
  // 實證四種出處行全被清；真站掃描 newtalk 的推薦行前綴是「全站首選 / 精選報導 /
  // 現正最夯」）。出處行是內容（v1.7.65 已為引言出處行修過一次誤殺），同源連結只
  // 代表「引用本站先前報導」。兩者唯一的差別在**前綴語意**：出處類引導詞（來源 /
  // 出處 / 參考 / 原文 / 引用 / 轉載 / source / via / credit…）放行；但前綴若同時帶
  // 推薦語意（閱讀 / 推薦 / 相關 / 更多 / read / more）仍視為推薦行——「參考閱讀：」
  // 「延伸閱讀：」是推薦慣用語，不是出處。這是對前綴語意的判準（仍是文字
  // heuristic），方向是少清；推薦行的前綴仍由結構簽名接住、不列關鍵字清單。
  const INLINE_RELATED_SOURCE_PREFIX_RE =
    /(?:來源|出處|參考|原文|原載|引用|引自|轉載|資料|註|source|via|credit|reference|courtesy|cite)/i;
  const INLINE_RELATED_RECO_PREFIX_RE = /(?:閱讀|推薦|相關|更多|首選|精選|熱門|最夯|read|more|also|related|recommend)/i;
  function inlineRelatedPrefixIsAttribution(rawPrefix) {
    // v2.5.4：簡體「来源：」「出处：」先摺再比——這是保護側（命中就不藏）
    const prefix = foldZhVariants(rawPrefix);
    return INLINE_RELATED_SOURCE_PREFIX_RE.test(prefix) && !INLINE_RELATED_RECO_PREFIX_RE.test(prefix);
  }

  function hideInsideArticleInlineRelatedLinkParagraphs(articleEl, hidden) {
    for (const p of articleEl.querySelectorAll('p')) {
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      if (isInPreserved(p)) continue;
      // 元素子節點必須恰好一個，且是連結
      const kids = p.children;
      if (kids.length !== 1) continue;
      const a = kids[0];
      if (a.tagName !== 'A' || !a.getAttribute('href')) continue;
      // 連結必須是最後一個有內容的 node（後面不能再有文字）
      let tail = '';
      for (let n = a.nextSibling; n; n = n.nextSibling) tail += n.textContent || '';
      if (norm(tail)) continue;
      // 前綴 = 連結之前的直接文字，需短且以冒號收尾
      let prefix = '';
      for (let n = p.firstChild; n && n !== a; n = n.nextSibling) prefix += n.textContent || '';
      prefix = norm(prefix);
      if (!prefix || prefix.length > INLINE_RELATED_PREFIX_MAX) continue;
      if (!INLINE_RELATED_PREFIX_RE.test(prefix)) continue;
      // 出處行放行（review A-18）：前綴是出處語意、且不帶推薦語意
      if (inlineRelatedPrefixIsAttribution(prefix)) continue;
      // 連結文字要有標題長度（排除「圖／Getty」類署名）
      if (mainTextLen(norm(a.textContent)) < INLINE_RELATED_LINK_MIN_TEXT) continue; // v3.28.7（R3-08）：CJK 權重，中文標題 8 字起
      // 站內、且不是本頁
      let target;
      try { target = new URL(a.getAttribute('href'), location.href); } catch (_) { continue; }
      if (!urlIsSameSiteArticle(target, 'origin')) continue;
      hide(p, hidden);
    }
  }

  // ---- 主文內：整段只有一條「粗體連結」的 CTA / 導流列（v1.7.68）----------
  // Bug（Jimmy 2026-08-08 要求 cage 補測 BLOCKED 站時發現，foxnews）：文中夾著
  // 5 條純連結段落——3 條他篇推薦（BILL MAHER'S… / FETTERMAN UNLEASHES… /
  // MAMDANI-BACKED…）+ 2 條 CTA（CLICK HERE FOR MORE COVERAGE OF MEDIA AND
  // CULTURE / CLICK HERE TO DOWNLOAD THE FOX NEWS APP），全部殘留在閱讀模式。
  //
  // 結構訊號（cage 實測命中 5/5、同頁其他段落 0 誤中，且翻譯後訊號不變）：
  //   整段的元素子節點恰好一個 `<a href>`，且段落文字 == 連結文字（段內沒有
  //   任何其他文字），而該連結的內容整個包在 `<strong>` / `<b>` 內。
  // 「一行字整條是連結而且整條粗體」是 CTA / 導流列的排版慣例；真正的內文
  // 連結一定嵌在句子裡（前後有非連結文字），而作者刻意獨立成段的參考連結
  // （hashnode 文末「額外閱讀：<a>https://…</a>」實測）**不會**整條粗體 →
  // 不命中，內容不受損。
  //
  // 為什麼不要求同源：foxnews 那 5 條有 4 條站內、App 下載那條走
  // foxnews.onelink.me（第三方 deep link）——CTA 連到站外是常態，加同源條件
  // 反而漏掉最該清的那種。長度上下界擋掉「粗體單字連結」與整段長引文：
  // 譯文會縮短（「點此下載福克斯新聞APP」12 chars），下界取 8。
  //
  // 與 hideInsideArticleInlineRelatedLinkParagraphs 互補：那條抓「前綴：<連結>」
  // （有冒號前綴、站內），本條抓「整段就是一條粗體連結」（無前綴、不限同源）。
  const BOLD_LINK_CTA_MIN_TEXT = 8;
  const BOLD_LINK_CTA_MAX_TEXT = 200;

  function hideInsideArticleBoldOnlyLinkLines(articleEl, hidden) {
    for (const p of articleEl.querySelectorAll('p')) {
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      if (isInPreserved(p)) continue;
      // 引文 / 圖說 / 清單項內的連結不歸本條管（那些是內容結構）
      if (p.closest('blockquote, figure, li')) continue;
      if (p.children.length !== 1) continue;
      const a = p.children[0];
      if (a.tagName !== 'A' || !a.getAttribute('href')) continue;
      const linkText = norm(a.textContent);
      if (norm(p.textContent) !== linkText) continue;
      // v3.28.7（R3-08）：CJK 權重
      if (mainTextLen(linkText) < BOLD_LINK_CTA_MIN_TEXT ||
          mainTextLen(linkText) > BOLD_LINK_CTA_MAX_TEXT) continue;
      // 連結內容整個包在 strong / b 內
      if (a.children.length !== 1) continue;
      const bold = a.children[0];
      if (!/^(STRONG|B)$/.test(bold.tagName)) continue;
      if (norm(bold.textContent) !== linkText) continue;
      hide(p, hidden);
    }
  }

  // ---- 主文內：float 推廣 aside（v0.8.48 quanta 實測）---------------------
  // 雜誌類站點在主文旁 float 插 ASIDE 推廣模組（quanta「The Quanta Podcast」
  // 含 H4 標題 + 宣傳文 + ALL EPISODES 連結 + audio 播放器；「Related:」相關
  // 文章連結塊）。結構性特徵：
  //   - <aside> tag（HTML5 語意「次要內容」）+ float left/right（inset 推廣排版）
  //   - 文字量 < 600 chars（模組量級，非內容性 aside box）
  //   - 含 <a href> 或 audio/iframe/video（推廣連結 / 播放器訊號）
  // 同站的合法 caption / margin-note aside（圖說、引文補充）無連結無媒體
  // 不命中（quanta 全頁 15 個 aside probe 實證僅 2 個推廣模組命中）。
  // 與 sidebar-column 條件 B（aside + rectH > 400 走 sibling stats）互補：
  // 本條不依賴 sibling 結構、抓的是「主文流內 float 小模組」。
  const FLOATED_PROMO_ASIDE_MAX_TEXT = 600;

  function hideInsideArticleFloatedPromoAsides(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('aside')) {
      if (el === articleEl) continue;
      if (el.contains && el.contains(articleEl)) continue;
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      let cs;
      try { cs = window.getComputedStyle(el); } catch (_) { continue; }
      if (!cs) continue;
      const floated = cs.float === 'left' || cs.float === 'right';
      const t = norm(el.textContent);
      // v3.7.7：上限用 CJK 加權字數（中文一字算兩個）。theconversation 側欄（作者、利益揭露、
      // 合作夥伴、DOI）原文超過 600 字不中，譯成中文字數少了一半、整個側欄被當推廣模組清掉
      //（翻譯後少了 DOI）——門檻按拉丁字母校準、譯文落空的同一家族
      if (!t.length || NS.cjkWeightedLen(t) > FLOATED_PROMO_ASIDE_MAX_TEXT) continue;
      const hasLink = !!el.querySelector('a[href]');
      const hasMedia = !!el.querySelector('audio, iframe, video');
      if (!hasLink && !hasMedia) continue;
      // v2.5.54：不浮動的 aside 也算，但要同時有播放器與連結（quanta「The Quanta
      // Podcast」窄版站方取消浮動、排進主欄就漏網）——「次要內容＋播放器＋去聽全部的
      // 連結」是節目推廣模組的形狀；只有連結或只有媒體的不浮動 aside（圖說、引文補充、
      // 單一嵌入）不動
      if (!floated && !(hasLink && hasMedia)) continue;
      // 自連結標題 / byline 保護（與 inset 卡同款）
      if (containsSelfLinkTitleHeading(el)) continue;
      if (t.length < BYLINE_MAX_TEXT_LEN && bylineTextProtects(t)) continue;
      hide(el, hidden);
      if (!floated) markHiddenWhy(el, 'promo-aside-player');
    }
  }

  // ---- 主文內：作者 bio 卡（avatar 錨定，v0.8.52 theverge 實測）-----------
  // 場景：文首 / 文末「作者頭像 + 短 bio」卡（「{頭像} David Pierce is
  // editor-at-large and Vergecast co-host…」）殘留在主文段落間。CSS-modules /
  // SPA 站 class 全是 hash（_4aoxp30），author-bio keyword 規則攔不到。
  // 結構特徵（跨 CMS 慣例，非站點特判）：
  //   - 小尺寸近方形 img（rendered <= AVATAR_MAX_RENDER，頭像為方 / 圓裁切；
  //     長寬比限 [0.5, 2] 排除橫幅 logo）
  //   - 頭像身分訊號二擇一：
  //     a) 包頭像的 <a> href path 命中作者頁路徑慣例（/author/ /authors/
  //        /people/ /staff/ /contributors/ /profile/ /writers/ /team/，
  //        或 Medium / Substack 式整段 /@handle）
  //     b) 圖檔 URL 命中 avatar 慣例命名（avatar〔gravatar 含此子串〕/
  //        headshot / author_profile / profile_pic|photo|image——WordPress /
  //        Chorus / Discourse 等 CMS 資產路徑慣例）
  //   - 從頭像向上走找 bio 卡容器：textContent <= BIO_CARD_MAX_TEXT、無
  //     > BIO_CARD_LONG_P chars 主文 p、無 video/iframe/figure/picture（內容
  //     媒體界線）、無其他大圖的**最高層**祖先。theverge 實測：卡 wrapper 一路
  //     到 lede-bottom 都是 310 chars、再上一層跳 14.5K chars，界線清楚。
  // 保護（誤殺面）：
  //   - byline row（v0.8.48 absolute byline guard 同款）：頭 60 chars 命中
  //     BYLINE_TEXT_RE（by X / 日期）→ 是署名列不是 bio 卡，保留
  //   - 容器文字 < BIO_CARD_MIN_TEXT → 不是 bio 卡（純頭像 link 交給
  //     icon-only / button 類規則），避免誤殺主文內小 inline 圖
  //   - containsSelfLinkTitleHeading → 標題區不動
  // ---- 主文內：印刷版出處聲明行（v0.8.54 nytimes 實證）---------------------
  // 美系新聞站文末慣例聲明「A version of this article appears in print on
  // <日期>, Section C, Page 5 of the New York edition ... Order Reprints |
  // Today's Paper | Subscribe」。class 是 hash（css-lojhqv）、句子不在 <p>
  // 內（div + span 拼裝）、長度超過 heading rule 的 max_len（40）——三條既有
  // 軌都接不住。靠句式文字 heuristic（業界慣用語，非站點特判）+ 結構 guard：
  //   - 區塊 textContent 命中 appear(s|ed) in print on/in 句式
  //   - 總文字 <= 250（聲明行單行；討論印刷媒體的主文段落遠超此數，且通常
  //     不會恰好用這個 metadata 句式）
  //   - 區塊內無 >= 100 chars 的 <p>（不含主文）
  // 命中的 div/p 直接 hide（嵌套時外層先中、內層因文字相同也中，重複 hide
  // 無害）——連同行內的 Order Reprints / Today's Paper / Subscribe 連結與
  // 分隔符 span（". | |"）一起清，避免單清連結剩分隔符殘渣
  const PRINT_EDITION_NOTE_RE = /\bappear(?:s|ed)?\s+in\s+print\s+(?:on|in)\b/i;
  const PRINT_EDITION_NOTE_MAX_TEXT = 250;

  function hideInsideArticlePrintEditionNote(articleEl, hidden) {
    for (const el of articleEl.querySelectorAll('div, p')) {
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (el.closest && el.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(el)) continue;
      const text = norm(el.textContent);
      if (!text || text.length > PRINT_EDITION_NOTE_MAX_TEXT) continue;
      if (!PRINT_EDITION_NOTE_RE.test(text)) continue;
      let hasLongP = false;
      for (const p of el.querySelectorAll('p')) {
        // A-05 raw：入口是英文句式（appears in print on…），量的一定是拉丁文字
        if (rawTextLen(norm(p.textContent)) >= 100) { hasLongP = true; break; }
      }
      if (hasLongP) continue;
      hide(el, hidden);
    }
  }

  // v2.5.20：重複圖片索引區塊（縮圖輪播 / 圖表總覽列）。Trigger：plos 論文頁摘要下方的
  // 「Figures」輪播（Jimmy 2026-11-18）——原站是一條橫向滑動的縮圖列，進閱讀模式後
  // 輪播版面失效，十幾張縮圖一張張直排、佔 2K 高，而每一張在內文都另有本尊。
  //
  // 結構判準（與站點、class 無關）：
  //   1. 「只有圖片」的區塊：畫面上看得到的文字 <= DUP_IMG_INDEX_MAX_TEXT（容許一個
  //      「Figures」這類短標題）——取圖片往上最外層仍滿足的祖先
  //   2. 區塊內「內容級」圖片（寬 >= DUP_IMG_INDEX_MIN_W；小圖示不算）至少 3 個不同網址
  //   3. 區塊內每一張內容級圖片，在主文內、且不在任何這類區塊裡，都有同網址的圖
  // 三條全過＝純粹的重複索引，藏掉不損失任何內容。
  // 不命中的對照：圖輯（圖不重複）、國旗 / 評分星星列（小圖示，或不同網址不到 3 個）、
  // 兩條互為重複的縮圖列（本尊不可在另一條縮圖列裡——否則兩條都藏、圖就全沒了）、
  // 帶圖說的圖組（文字超過門檻就不是「只有圖片」）。
  const DUP_IMG_INDEX_MAX_TEXT = 30;
  const DUP_IMG_INDEX_MIN_W = 80;
  function dupIndexImgUrl(img) {
    const raw = img.currentSrc || img.getAttribute('src') || '';
    if (!raw || /^data:/i.test(raw)) return '';
    try { return new URL(raw, img.baseURI || (img.ownerDocument && img.ownerDocument.baseURI)).href; } catch (_) { return raw; }
  }
  // 圖的寬度：已載入看原始尺寸，沒載入（lazy）看版面寬，再不行看 width 屬性
  function dupIndexImgWidth(img) {
    let rectW = 0;
    try { rectW = img.getBoundingClientRect().width || 0; } catch (_) { rectW = 0; }
    return Math.max(img.naturalWidth || 0, rectW, parseInt(img.getAttribute('width'), 10) || 0);
  }
  function hideDuplicateImageIndexBlocks(articleEl, hidden) {
    const all = Array.from(articleEl.querySelectorAll('img'));
    if (all.length < 6) return; // 區塊內 3 張 + 本尊 3 張，少於此不可能命中
    // 每張圖所屬的「只有圖片」區塊（最外層）；不屬於任何區塊的是 null
    const blockOf = new Map();
    const blocks = new Set();
    const textCache = new Map();
    const textLen = (el) => {
      let v = textCache.get(el);
      if (v === undefined) { v = _visibleTextOf(el).replace(/\s+/g, '').length; textCache.set(el, v); }
      return v;
    };
    for (const img of all) {
      let best = null;
      for (let n = img.parentElement; n && n !== articleEl; n = n.parentElement) {
        if (textLen(n) > DUP_IMG_INDEX_MAX_TEXT) break;
        if (n.querySelectorAll('img').length >= 3) best = n;
      }
      blockOf.set(img, best);
      if (best) blocks.add(best);
    }
    if (!blocks.size) return;
    // 本尊候選：不在任何「只有圖片」區塊裡的圖，依網址建索引
    const originals = new Set();
    for (const img of all) {
      if (blockOf.get(img)) continue;
      const u = dupIndexImgUrl(img);
      if (u) originals.add(u);
    }
    if (!originals.size) return;
    for (const block of blocks) {
      if (block.dataset && block.dataset.jreadHidden === '1') continue;
      const urls = new Set();
      let allHaveOriginal = true;
      for (const img of block.querySelectorAll('img')) {
        if (dupIndexImgWidth(img) < DUP_IMG_INDEX_MIN_W) continue; // 小圖示不算、也不擋
        const u = dupIndexImgUrl(img);
        if (!u || !originals.has(u)) { allHaveOriginal = false; break; }
        urls.add(u);
      }
      if (!allHaveOriginal || urls.size < 3) continue;
      hide(block, hidden);
    }
  }

  // ---- 主文內：文末 curated 故事集連結卡（v0.8.54 nytimes 實證）------------
  // 文末「本則故事的相關報導導覽卡」（nytimes styln-guide：H2 是故事集名
  // 「Stephen Colbert's Late Night Exit」）：heading 是故事專名、無雜訊字樣
  // 可匹配，heading 軌全失效。結構訊號（非站點特判）：teaser 長文字（>= 100
  // chars）全在 <li> 內、每個 li 都是「<p> 摘要 + 站內文章連結」的 teaser
  // 形狀；主文恰相反——長段落以 top-level <p> 存在（nytimes 主文 section
  // 零 <li>）。五道條件全中才 hide：
  //   - 區塊位於「最後一個主文長段落」之後（tail 區；主文長段落 = >= 100
  //     chars 的 <p>，不在 li / a / figure / blockquote 內）
  //   - <section> 元素（CMS 對 supplementary 區塊的 semantic 慣例）
  //   - 含 >= 2 個 teaser 形狀 li，每個都含站內連結（hostname 相同、pathname
  //     不同於本頁、非純 # anchor、非圖檔直連；比 hostname 不比 origin——站點
  //     常有 http/https 混用的 legacy 連結，scheme 差異不影響「站內」語意）
  //     ＋ <p> 摘要**或**縮圖 img/picture（v1.7.15 Netflix Tudum 實證：推薦
  //     卡軌「Discover More …」li 是 img 縮圖 + span 標題、無任何 <p>，原
  //     「每 li 必含 p」條件漏接）
  //   - 空 li（無文字、無連結）容忍跳過（v1.7.15：carousel 分頁圓點做成
  //     空 li 混在同一 ul，「全 li teaser 形狀」的嚴格版會 fail）
  //   - li 不含 figcaption（圖輯 gallery 界線——gallery li 是 figure +
  //     figcaption，teaser 卡縮圖不用 figure 語意）
  //   - 無 li 外的 >= 100 chars <p>（區塊不含正文段落）
  //   - 區塊文字 < 主文總文字 30%——防誤殺「文章主體本身就是 curated list」
  //     的 listicle（那種 list 占比遠超 30%）
  // Wikipedia References / See also 不命中：li 無 <p> wrapper 也無縮圖
  // （citation 用 cite tag、see-also 用裸 <a>），references 的站內連結多為
  // # anchor 回鏈
  function hideTailCuratedLinkLists(articleEl, hidden) {
    let lastMainP = null;
    for (const p of articleEl.querySelectorAll('p')) {
      if (mainTextLen(norm(p.textContent)) < 100) continue;
      if (p.closest('li, a, figure, blockquote')) continue;
      // v2.2.17：沒有顯示的段落不算「主文最後一段」——netflix tudum 實證：articleEl
      // 尾端的 OneTrust cookie SDK（站方藏起來的同意說明段）搶走 lastMainP，推薦軌
      // 全落在它之前 → 「following」條件全 false、整條規則不觸發（v1.7.15 修法回歸）
      if (p.closest('[data-jread-hidden="1"]') || isSiteHiddenWithin(p, articleEl)) continue;
      lastMainP = p;
    }
    if (!lastMainP) return;
    const articleTextLen = norm(articleEl.textContent).length || 1;
    for (const sec of articleEl.querySelectorAll('section')) {
      if (sec.dataset && sec.dataset.jreadHidden === '1') continue;
      if (sec.closest && sec.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(sec)) continue;
      if (sec.contains(lastMainP)) continue;
      if (!(lastMainP.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const lis = sec.querySelectorAll('li');
      if (lis.length < 2) continue;
      let teaserShaped = true;
      let teaserCount = 0;
      for (const li of lis) {
        // v1.7.15：空 li（carousel 分頁圓點）容忍跳過、不計入 teaser 數
        if (!norm(li.textContent) && !li.querySelector('a[href]')) continue;
        // teaser 內容形狀：<p> 摘要或縮圖（v1.7.15 放寬）；gallery 界線
        if (!li.querySelector('p') && !li.querySelector('img, picture')) { teaserShaped = false; break; }
        if (li.querySelector('figcaption')) { teaserShaped = false; break; }
        let hasInternalLink = false;
        for (const a of li.querySelectorAll('a[href]')) {
          const href = a.getAttribute('href') || '';
          if (!href || href.startsWith('#')) continue;
          let u;
          try { u = new URL(href, location.href); } catch (_) { continue; }
          if (/\.(?:jpe?g|png|gif|webp|avif|svg)$/i.test(u.pathname)) continue; // 圖檔直連＝gallery/lightbox
          if (urlIsSameSiteArticle(u, 'host')) {
            hasInternalLink = true;
            break;
          }
        }
        if (!hasInternalLink) { teaserShaped = false; break; }
        teaserCount += 1;
      }
      if (!teaserShaped || teaserCount < 2) continue;
      let longPOutsideLi = false;
      for (const p of sec.querySelectorAll('p')) {
        if (mainTextLen(norm(p.textContent)) >= 100 && !p.closest('li')) { longPOutsideLi = true; break; }
      }
      if (longPOutsideLi) continue;
      if (norm(sec.textContent).length / articleTextLen >= 0.3) continue;
      hide(sec, hidden);
    }
  }

  const AVATAR_MAX_RENDER = 80;
  const BIO_CARD_MIN_TEXT = 20;
  const BIO_CARD_MAX_TEXT = 400;
  // v3.28.5（review 2026-12-26 R3-03）：原本這裡有 `BIO_CARD_LONG_P = 500` 的「主文段落保護」，是死碼——
  // 全文 ≤ 400 才走得到那一步，裡面不可能有 > 500 字的 <p>。真正要擋的是「往上一層把文章內文吞進來」：
  // 中文短文（全文 ≤ 400 字）文末作者卡與內文段落同在一層外殼裡，候選會一路爬到那層外殼、整篇被藏。
  // 上限不改 CJK 權重：關鍵評論網的中央社簡介卡 296 個中文字（權重 592）是要清的，改了就漏（語料庫實證）。
  // 改看結構：簡介卡在文末，往上一層多出來的內容若是「排在卡片前面的段落」就是文章內文——
  // 多出 ≥ 2 段（合計權重 ≥ 100）或單段權重 ≥ 300 就停。卡片自己的簡介段落排在頭像後面，不受影響
  const BIO_CARD_PRECEDING_P_TOTAL = 100;
  const BIO_CARD_PRECEDING_P_SINGLE = 300;
  function bioWalkAddsPrecedingBody(parent, inner) {
    let count = 0, total = 0;
    for (const p of parent.querySelectorAll('p')) {
      if (inner.contains(p)) continue;
      if (!(inner.compareDocumentPosition(p) & 2 /* PRECEDING */)) continue;
      if (p.closest('[data-jread-hidden="1"]')) continue;
      const w = mainTextLen(norm(p.textContent));
      if (!w) continue;
      if (w >= BIO_CARD_PRECEDING_P_SINGLE) return true;
      count++; total += w;
    }
    return count >= 2 && total >= BIO_CARD_PRECEDING_P_TOTAL;
  }
  // 2026-11-15 review 批 4（A-07）：`u` 只認「路徑以 /u/<名字> 開頭」且名字不是 1–2 位
  // 純數字（sspai /u/abc123、/u/abc123/updates、creaders /u/37201/、reddit /u/name）。
  // 原本 `(^|/)u(/|$)` 命中任何含 /u/ 段的路徑——Google 系多帳號路徑 `/u/0/…`、
  // `/drive/u/0/home`（u 後面是帳號序號 0–N）都被當作者頁，行文中帶小圖示的這種連結
  // 會讓整段被 bio 卡規則藏掉（合成頁真 Chromium 實證）。子路徑要留：sspai 作者名連結
  // 是 /u/<id>/updates，試作版只認整條 /u/<名字> 時真站作者名消失。
  const AUTHOR_PAGE_PATH_RE = /(^|\/)(authors?|people|staff|contributors?|profiles?|writers?|team|users?)(\/|$)|^\/u\/(?!\d{1,2}(\/|$))[^/]+(\/|$)|^\/?@[\w.-]+\/?$/i;
  const AVATAR_SRC_RE = /avatar|head-?shot|author[\W_]*profile|profile[\W_]*(?:pic|photo|image)/i;
  // v1.5：文章頭部 byline / meta 訊號——「發表日期」或「閱讀時間估計（N min read）」。
  // 這兩者是文章開頭 byline 列的標誌，底部「作者 bio 卡」（avatar +「Written by X」
  // + bio + follow）絕不會有。用「嚴格日期 pattern」（不含 BYLINE_TEXT_RE 的寬鬆
  // `\bby\s`，以免 bio 內文含 by 誤命）+ read-time，掃候選**整段文字**保護頭部 byline。
  // 修 Medium：頭部把「副標 + 作者列 + 日期/閱讀時間 + 互動鈕」包成同塊、副標排最前，
  // 既有 `BYLINE_TEXT_RE.test(t.slice(0,60))` 只看前 60 字被副標佔滿、漏掉後面的日期，
  // 整塊（含作者+日期）被當 bio 卡砍（Jimmy 2026-06-27 回報）。
  // 注意：不可依賴年份 / 數字的 word boundary——Medium 等 flex 版面的 textContent
  // **元素間無空白**串接（"…read·Jun 3, 20261.1K463Listen…"、"Follow11 min read"），
  // `\b\d{4}\b` / 前綴 `\b\d+` 會因數字黏在一起失配。改用最穩的 "min read" 估計閱讀
  // 時間（去掉前綴數字需求）+ 日期 pattern（去掉年份尾端 \b）。
  // v3.7.9：「日 月 年」那段前面的 \b 同理改成 (?<!\d)——myartbroker 文末作者卡兩格
  // 「Last updated」「23 Dec 2025」串成「Last updated23 Dec 2025」，\b 不成立、沒認出日期，
  // 整張卡連更新時間一起被當簡介框清掉（翻譯後「最後更新 2025 年 12 月 23 日」認得出）。
  // 只擋前面是數字（「2023 Dec」這類年份尾巴不算日）。
  const ARTICLE_META_RE = /\bmin(?:ute)?s?\s+read\b|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}|(?<!\d)\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[./]\d{1,2}[./]\d{1,2}/i;

  function hideInsideArticleAuthorBioCards(articleEl, hidden) {
    for (const img of articleEl.querySelectorAll('img')) {
      if (img.closest && img.closest('[data-jread-hidden="1"]')) continue;
      if (isInPreserved(img)) continue;
      let r;
      try { r = img.getBoundingClientRect(); } catch (_) { continue; }
      if (!r || r.width <= 0 || r.height <= 0) continue;
      if (r.width > AVATAR_MAX_RENDER || r.height > AVATAR_MAX_RENDER) continue;
      const ratio = r.width / r.height;
      if (ratio < 0.5 || ratio > 2) continue;
      // 身分訊號
      let isAvatar = isAuthorProfileAnchor(img.closest && img.closest('a[href]'));
      if (!isAvatar && AVATAR_SRC_RE.test(img.currentSrc || img.src || '')) isAvatar = true;
      if (!isAvatar) continue;
      // 向上走找 bio 卡容器（取符合條件的最高層祖先）
      let candidate = null;
      let titleBlockH1 = null;
      let cur = img.parentElement;
      while (cur && cur !== articleEl) {
        if (cur.contains && cur.contains(articleEl)) break;
        if (norm(cur.textContent).length > BIO_CARD_MAX_TEXT) break;
        // 主標題界線（v0.8.79 dev.to 修法）：author bio 卡結構上絕不會包文章
        // 主標題 <h1>。dev.to 把 cover 大圖 + h1 標題 + 作者頭像列全裝在
        // <header class="crayons-article__header">，walk-up 從頭像往上吞到
        // header → 連 cover 一起被當 bio 卡砍（既有 big-img guard 因 cover
        // rect clean-time 時序未必 > 門檻而失靈）。h1 訊號不受 rect 時序影響、
        // 是 bio 卡 vs 文章 header 的可靠結構區分。
        if (cur.querySelector && cur.querySelector('h1')) { titleBlockH1 = cur.querySelector('h1'); break; }
        // 內容媒體界線：figure / picture / video / iframe 是主文媒體慣例載體，
        // bio 卡不會包它們；含其一即停（不往上吞 lede / 主文 wrapper）
        if (cur.querySelector && cur.querySelector('figure, picture, video, iframe')) break;
        // 主文段落保護（v3.28.5 R3-03：改看「這一層多出來、排在卡片前面的段落」）
        if (bioWalkAddsPrecedingBody(cur, candidate || img)) break;
        // 其他大圖（rendered 超過頭像量級 1.5 倍）→ 不是 bio 卡
        let hasBigImg = false;
        for (const im of cur.querySelectorAll('img')) {
          if (im === img) continue;
          let ir;
          try { ir = im.getBoundingClientRect(); } catch (_) { hasBigImg = true; break; }
          if (ir && (ir.width > AVATAR_MAX_RENDER * 1.5 || ir.height > AVATAR_MAX_RENDER * 1.5)) {
            hasBigImg = true;
            break;
          }
        }
        if (hasBigImg) break;
        candidate = cur;
        cur = cur.parentElement;
      }
      if (!candidate) continue;
      if (candidate.dataset && candidate.dataset.jreadHidden === '1') continue;
      if (isInPreserved(candidate)) continue;
      // v2.5.29：與文章標題同一個區塊、而且排在標題**前面**的頭像列＝作者列，不是簡介卡
      // （Jimmy 2026-11-18 規則：標題旁的作者名一律留）。簡介卡在文末，不會出現在標題
      // 上方。qiita 實證：`<div><div 頭像＋@帳號 in 組織></div><h1>…</h1>…</div>`，原文
      // 「@Qiita(Qiita キータ)inQiita株式会社」沒有日期、沒有 by 字樣，下面幾道作者列保護
      // 都沒接住，整列被清；翻譯後「in」變「發表於」命中保護而留下——同一頁兩種結果
      if (titleBlockH1 && (candidate.compareDocumentPosition(titleBlockH1) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const t = norm(candidate.textContent);
      if (t.length < BIO_CARD_MIN_TEXT) continue;
      // byline 保護：署名列（by X / 日期開頭）不是 bio 卡
      if (bylineTextProtects(t.slice(0, 60))) continue;
      // v1.5 文章頭部 byline 保護：候選整段含發表日期 / 閱讀時間估計 = 文章開頭
      // byline/meta（非底部 bio 卡）→ 保留。解 Medium「副標佔滿前 60 字、byline
      // 日期被擠到後面」漏網（slice(0,60) 看不到）。
      if (ARTICLE_META_RE.test(t)) continue;
      // v1.5.6 byline 保護：候選含 <time> 元素 = 文章頭部 byline / 發表日期列
      // （`<time>` 是 HTML5 日期語意標記，author bio 卡「關於作者」絕不含）。
      // dev.to byline row `DIV.flex…`「Abhijeet Bhale Posted on 1月6日」實測：
      // 含頭像 + 作者名 + <time>，rect/文字短被當 bio 卡砍、作者+日期連坐消失。
      // ARTICLE_META_RE 漏抓「Posted on 1月6日」（CJK 月日無「年」），<time>
      // tag 是不受日期格式 / 語言影響的結構訊號。
      if (candidate.querySelector && candidate.querySelector('time')) continue;
      if (containsSelfLinkTitleHeading(candidate)) continue;
      hide(candidate, hidden);
    }
  }

  // ---- 主文內：文末作者簡介框（v2.5.22）------------------------------------
  // Jimmy 2026-11-18 長期規則：「文末的作者簡介框（作者介紹、頭像、聯絡方式、社群
  // 帳號）一律清掉，任何網站都一樣。標題下的作者名與日期不在此列，要保留。」
  //
  // hideInsideArticleAuthorBioCards（上面那條）以「小頭像 + 作者頁連結」為入口、文字
  // 上限 400，語料庫審查漏掉九站：沒有頭像的（foxnews / lawfare / newrepublic / npr
  // 純文字簡介）、頭像大於 80px 的（arstechnica 96px）、簡介超過 400 字的（wikihow）、
  // 有「About the author / Written by」標籤的（404media / github.blog）。
  //
  // 這條改用「位置 + 身分」兩件事同時成立：
  //   位置＝文末：前面至少 BIO_TAIL_MIN_BEFORE 段主文、後面的主文段落不超過上限
  //     （標題下的作者列前面沒有主文段落，結構上過不了這道閘——規則的另一半保證）
  //   身分＝三種訊號擇一（皆在區塊開頭或區塊自身，內文段落不會被包進來）：
  //     Q1 區塊文字以簡介標籤開頭（About the author / Written by / 關於作者…）
  //     Q2 區塊自己的 class / id 帶作者語意 token，且區塊內有作者名或作者頁連結
  //        （token 是 contributor 這種也用在文件章節的弱詞時，只認作者名、不認連結
  //        ——requests 文件的「The Contributor Guide」章節有 contributor token 與
  //        /authors/ 連結）
  //     Q3 區塊文字以作者名開頭、後面不是冒號（「X is a senior fellow at…」第三人稱
  //        簡介；「X：…」是訪談逐字稿的發言人標籤、不算）。這條訊號最弱，位置收到最緊
  //        （後面最多 1 段主文）
  //     Q4 區塊自己的 class / id 是「作者＋簡介」的複合 token（author-bio / author-info /
  //        post-author / about-author…），不必再靠作者名（cn.nytimes 的作者名只是純文字、
  //        沒有任何來源可比對）
  //   命中後往上收一層「標籤＋簡介」外殼：父層除了這塊之外只剩一行短標籤（github.blog
  //   的「Written by」，譯後「作者：」）就整個父層一起清
  //   作者名來源：JSON-LD author.name、meta[name=author]、第一段主文之前的作者頁連結
  //
  // 不清的（guard）：含 <time> 或日期 / 閱讀時間文字（＝文章 meta 列，或帶日期的文章
  // 卡片）、含 h1、含內容大圖、在清單 / 表格 / 引言 / 圖說內（維基參考文獻的
  // cite_note-Bio）、文字太短（只有名字沒有介紹的不算簡介框）。
  // 這條驗 X、不驗 Y：只驗「看得出身分的文末區塊」；class 全是 hash、又沒有標籤、
  // 也不以作者名開頭的簡介（propublica 第一人稱「I am a…」）驗不到。
  const BIO_HEAD_RE = /^(?:about\s+the\s+(?:authors?|writers?)|written\s+by|co-?authored\s+by|this\s+(?:article|post|story|guide)\s+(?:was|is)\s+(?:co-?)?(?:authored|written)\s+by|本文由.{1,40}共同(?:撰寫|編寫|創作|撰文)|author\s+bio|關於(?:本文)?作者|作者簡介|作者介紹|共同(?:作者|撰寫)|本文作者)\s*[:：]?/i;
  const BIO_TOKEN_RE = /(^|[\s_-])(?:authors?|bio|byline)(?=[\s_-]|$)/i;
  const BIO_WEAK_TOKEN_RE = /(^|[\s_-])contributors?(?=[\s_-]|$)/i;
  const BIO_COMPOUND_TOKEN_RE = /(^|[\s_-])(?:authors?[\s_-]+(?:[a-z]+[\s_-]+)?(?:bio|info|box|card|about|profile|desc(?:ription)?)|(?:post|article|about|about[\s_-]+the)[\s_-]+authors?|bio[\s_-]+(?:box|card|wrapper))(?=[\s_-]|$)/i;
  const BIO_BLOCK_TAGS = new Set(['DIV', 'SECTION', 'ASIDE', 'FOOTER', 'ADDRESS', 'ARTICLE', 'P']);
  const BIO_LABEL_SHELL_MAX_WEIGHT = 24;
  const BIO_MAX_AVATARS = 3;
  const BIO_SHELL_MAX_CLIMB = 4;
  const BIO_SHELL_AVATAR_MAX = 160;
  const BIO_SHELL_MAX_AVATARS = 2;
  const BIO_TAIL_MIN_TOP_RATIO = 0.6;
  const BIO_TAIL_MIN_WEIGHT = 30;
  const BIO_TAIL_MAX_WEIGHT = 1600;
  const BIO_TAIL_MIN_BEFORE = 3;
  // 段落數不足時的替代尺：主文可見文字量（CJK 權重）至少這麼多才算「有主文在前」
  const BIO_TAIL_MIN_ARTICLE_WEIGHT = 1200;
  // 簡介框所在的「標題領頭文末區塊」：扣掉簡介後剩下的非連結文字上限（統計、分類、
  // 感謝列這類站方中繼資訊的量級）與往上找的層數
  const BIO_META_SECTION_MAX_EXTRA = 320;
  const BIO_META_SECTION_MAX_CLIMB = 6;
  const BIO_TAIL_MAX_AFTER = 3;
  const BIO_TAIL_MAX_AFTER_NAME_ONLY = 1;
  const BIO_TAIL_BODY_P_WEIGHT = 100;
  const BIO_AVATAR_MAX = 320;

  // 作者名清單（小寫）。站名、網址、單一個拉丁單字不收——拿來當「區塊以它開頭」的比對
  // 鍵，太短或太泛會誤中內文
  function collectAuthorNames(articleEl, firstBodyP) {
    const names = new Set();
    const add = (raw) => {
      const n = norm(String(raw || '')).toLowerCase();
      if (!n || n.length > 40 || /^https?:|[@/]/.test(n)) return;
      const w = NS.cjkWeightedLen(n);
      if (w < 6) return;
      if (!/[^\x00-\x7f]/.test(n) && !/\s/.test(n)) return; // 單一拉丁單字
      names.add(n);
    };
    const dig = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 6) return;
      if (Array.isArray(o)) { for (const x of o) dig(x, depth + 1); return; }
      if (o.author) {
        for (const a of (Array.isArray(o.author) ? o.author : [o.author])) {
          add(typeof a === 'string' ? a : (a && a.name));
        }
      }
      if (o['@graph']) dig(o['@graph'], depth + 1);
    };
    const doc = articleEl.ownerDocument;
    for (const sc of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const t = sc.textContent || '';
      if (!t || t.length > 200000) continue;
      try { dig(JSON.parse(t), 0); } catch (_) { /* 壞掉的 JSON-LD 不理 */ }
    }
    for (const m of doc.querySelectorAll('meta[name="author"]')) add(m.getAttribute('content'));
    for (const a of articleEl.querySelectorAll('a[href]')) {
      if (firstBodyP && !(a.compareDocumentPosition(firstBodyP) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      if (isAuthorProfileAnchor(a)) add(a.textContent);
    }
    const site = doc.querySelector('meta[property="og:site_name"]');
    if (site) names.delete(norm(site.getAttribute('content') || '').toLowerCase());
    return names;
  }

  // 主文段落（仍看得到的）——「文末」位置判定的尺。文末三條規則共用同一份定義
  // （hideTailAuthorBioBlocks / hideTailAuthorNameCards / hideTailEmptiedButtonCards）
  //
  // review 2026-12-03 批 5（量測後才改）：一次 clean() 裡文末規則各叫一次（3–4 次），每次都對
  // 主文全部 <div> 跑 isProseParagraphDiv——外層 div 的 textContent 是整棵子樹，巢狀幾層
  // 就把全文串接幾次。CDP profile：維基長條目（17K 節點）4 次合計 110–128ms、佔 clean 約
  // 一成，其中 isProseParagraphDiv 佔 117ms；一般頁 9–32ms。
  // clean() 期間把「長度與形狀過關的候選」記下來，之後幾次只對候選重驗（含會隨著前面規則
  // 藏東西而改變的可見性）。依據：clean 期間規則只藏元素、不改段落文字，沒過關的段落不會
  // 變成過關。clean 之外（動態 observer）不快取——DOM 隨時在變。
  let _bodyParaCandCache = null; // { articleEl, cands } ；clean() 開頭與結尾清
  let _bodyParaCacheOn = false;
  function bodyParagraphCandidateOk(p) {
    if (p.tagName === 'DIV') {
      if (!isProseParagraphDiv(p, BIO_TAIL_BODY_P_WEIGHT)) return false;
    } else if (mainTextLen(norm(p.textContent)) < BIO_TAIL_BODY_P_WEIGHT) return false;
    return !p.closest('li, figure, blockquote, table');
  }
  function bodyParagraphShown(p, articleEl) {
    return !(p.closest('[data-jread-hidden="1"]') || isSiteHiddenWithin(p, articleEl));
  }
  function collectVisibleBodyParagraphs(articleEl) {
    const bodyPs = [];
    const cached = _bodyParaCacheOn && _bodyParaCandCache && _bodyParaCandCache.articleEl === articleEl ? _bodyParaCandCache.cands : null;
    if (cached) {
      for (const p of cached) {
        if (articleEl.contains(p) && bodyParagraphCandidateOk(p) && bodyParagraphShown(p, articleEl)) bodyPs.push(p);
      }
      return bodyPs;
    }
    const cands = [];
    // <p> 之外也認「div 當段落」（cn.nytimes 的主文是 div.article-paragraph，沒有 <p>）
    for (const p of articleEl.querySelectorAll('p, div')) {
      if (!bodyParagraphCandidateOk(p)) continue;
      cands.push(p);
      if (bodyParagraphShown(p, articleEl)) bodyPs.push(p);
    }
    if (_bodyParaCacheOn) _bodyParaCandCache = { articleEl, cands };
    return bodyPs;
  }
  // 最後一個看得到的主文 <p>（不看 div 段落）。給「按鈕後面還有主文段落＝不在文末」的便宜
  // 先篩用：從後面往前找、碰到第一個就停，不必建整份清單（批 5 A2-05：動態 observer 每個
  // 帶按鈕的新增節點原本都先建整份清單）。整份清單的最後一項一定在這一段或更後面，
  // 所以「按鈕在它前面」＝「按鈕在整份清單最後一項前面」
  function lastVisibleBodyP(articleEl) {
    const ps = articleEl.querySelectorAll('p');
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      if (bodyParagraphCandidateOk(p) && bodyParagraphShown(p, articleEl)) return p;
    }
    return null;
  }

  // v2.5.56：區塊裡有一張小於 200px 的圖，alt 等於作者名（頭像）
  const AVATAR_CARD_MAX_WEIGHT = 150;
  function avatarAltIsAuthor(el, names) {
    if (!names || !names.size) return false;
    for (const im of el.querySelectorAll('img')) {
      const alt = norm(im.getAttribute('alt') || '').toLowerCase();
      if (!alt || !names.has(alt)) continue;
      let r = null;
      try { r = im.getBoundingClientRect(); } catch (_) { r = null; }
      const w = (r && r.width) || parseFloat(im.getAttribute('width')) || 0;
      if (w > 0 && w < 200) return true;
    }
    return false;
  }
  function hideTailAuthorBioBlocks(articleEl, hidden) {
    const bodyPs = collectVisibleBodyParagraphs(articleEl);
    // v2.5.26：段落數不足不再直接收工——主文住在 li / div 的頁面（wikiHow 的步驟、
    // 譯文把 <p> 壓短之後）一段合格的 <p> 都湊不滿，整條規則沒機會跑。改成：段落數
    // 不足時看主文文字量（CJK 權重），夠三段的量才往下，位置改由下面的版面比例把關
    let articleWeightMemo = -1;
    const articleWeight = () => {
      if (articleWeightMemo < 0) articleWeightMemo = NS.cjkWeightedLen(norm(visibleRenderedText(articleEl)));
      return articleWeightMemo;
    };
    if (bodyPs.length < BIO_TAIL_MIN_BEFORE &&
        articleWeight() < BIO_TAIL_MIN_ARTICLE_WEIGHT) return;
    const names = collectAuthorNames(articleEl, bodyPs[0] || null);
    const startsWithName = (lower) => {
      for (const n of names) {
        if (!lower.startsWith(n)) continue;
        const rest = lower.slice(n.length).replace(/^\s+/, '');
        if (rest && !/^[:：]/.test(rest)) return true;
      }
      return false;
    };
    const includesName = (lower) => { for (const n of names) if (lower.includes(n)) return true; return false; };
    const picked = [];
    for (const el of _getArticleAllElements(articleEl)) {
      if (!BIO_BLOCK_TAGS.has(el.tagName)) continue;
      if (el === articleEl || (el.contains && el.contains(articleEl))) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      if (picked.some((p) => p.contains(el))) continue;
      const marker = ((typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || ''));
      const tok = BIO_TOKEN_RE.test(marker);
      const weakTok = BIO_WEAK_TOKEN_RE.test(marker);
      const compoundTok = BIO_COMPOUND_TOKEN_RE.test(marker);
      // 便宜的先篩：沒有 token 的區塊要靠文字開頭，先看 textContent 長度再量可見文字
      const rawLen = (el.textContent || '').length;
      if (rawLen < 20 || rawLen > 6000) continue;
      if (el.closest('[data-jread-hidden="1"]')) continue;
      if (el.closest('table, figure, blockquote, pre, h1, h2, h3, h4, h5, h6')) continue;
      // 清單項目內的不收（參考文獻、相關文章清單）；只有一項的清單是版型外殼、不算
      // （propublica 的簡介住在 `ul > li` 單項清單裡）
      const li = el.closest('li');
      if (li && li.parentElement && Array.from(li.parentElement.children).filter((c) => c.tagName === 'LI').length > 1) continue;
      if (isInPreserved(el)) continue;
      const text = norm(visibleRenderedText(el));
      const weight = NS.cjkWeightedLen(text);
      // v2.5.56：區塊裡的頭像 alt 就是作者名＝作者卡（myartbroker 文末 `ArticleFooterAuthor`：
      // 名字與簡介不在卡裡、只剩頭像＋「Last updated 23 Dec 2025」，字數低於下限、
      // CSS Modules 的 class 也比不到 token）。這時不設字數下限
      // 只認短、沒有清單與標題的區塊：wikiHow「Tips」整節（h2＋三條訣竅 1.4K 字）裡有一張專家頭像、
      // alt 剛好是作者名，第一版不設上限就把整節當作者卡清掉（語料庫比對抓到）
      const avatarHit = weight <= AVATAR_CARD_MAX_WEIGHT && !el.querySelector('li, h1, h2, h3, h4, h5, h6') &&
        avatarAltIsAuthor(el, names);
      if ((weight < BIO_TAIL_MIN_WEIGHT && !avatarHit) || weight > BIO_TAIL_MAX_WEIGHT) continue;
      const lower = foldZhVariants(text).toLowerCase();
      const q1 = BIO_HEAD_RE.test(lower);
      // 作者名用 raw textContent 比對、作者頁連結不論是否已被藏：區塊裡的名字標題 /
      // 頭像連結常已被別條規則先清掉（propublica 的 h3 名字、頭像），它們仍是身分證據
      const hasName = (tok || weakTok) && includesName(norm(el.textContent).toLowerCase());
      const q2 = hasName || avatarHit || (tok && clusterContainsAuthorProfileLink(el, false));
      const q4 = compoundTok;
      const q3 = !q1 && !q2 && !q4 && startsWithName(lower);
      if (!q1 && !q2 && !q3 && !q4) continue;
      // 位置：文末
      let before = 0, after = 0;
      for (const p of bodyPs) {
        if (el.contains(p)) continue;
        if (el.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) after += 1;
        else before += 1;
      }
      if (after > (q3 ? BIO_TAIL_MAX_AFTER_NAME_ONLY : BIO_TAIL_MAX_AFTER)) continue;
      if (before < BIO_TAIL_MIN_BEFORE) {
        // 主文不是 <p> 段落的頁面（wikiHow 的步驟是 li / div）段落數不足，改看版面位置：
        // 至少一段主文在前、且區塊頂端落在主文容器高度的後 40%
        if (before < 1 && articleWeight() < BIO_TAIL_MIN_ARTICLE_WEIGHT) continue;
        const ar = articleEl.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (!(ar.height > 0) || (er.top - ar.top) / ar.height < BIO_TAIL_MIN_TOP_RATIO) continue;
      }
      // meta 列 / 帶日期的文章卡片不是簡介框
      if (el.querySelector('h1')) continue;
      let hasTime = false;
      for (const t of el.querySelectorAll('time')) {
        if (!t.closest('[data-jread-hidden="1"]') && hasVisibleRenderedText(t)) { hasTime = true; break; }
      }
      if (hasTime || ARTICLE_META_RE.test(text)) continue;
      // 內容大圖（頭像以外）
      // 張數也設上限：簡介框裡的圖是頭像（多位作者各一張），一排縮圖是圖組
      let bigMedia = false, mediaCount = 0;
      for (const m of el.querySelectorAll('img, video, iframe')) {
        if (m.closest('[data-jread-hidden="1"]')) continue;
        mediaCount += 1;
        let r; try { r = m.getBoundingClientRect(); } catch (_) { continue; }
        if (r && (r.width > BIO_AVATAR_MAX || r.height > BIO_AVATAR_MAX)) { bigMedia = true; break; }
      }
      if (bigMedia || mediaCount > BIO_MAX_AVATARS) continue;
      // 外殼：父層扣掉這塊只剩一行短標籤（「Written by」）或只剩頭像（thewoksoflife：
      // 簡介文字與頭像分住兩欄，只清文字欄會留一顆孤零零的頭像）→ 連父層一起，逐層
      // 往上最多 BIO_SHELL_MAX_CLIMB 層。父層不可含主文段落、h1、大於頭像尺寸的媒體
      let target = el;
      for (let hop = 0; hop < BIO_SHELL_MAX_CLIMB; hop++) {
        const par = target.parentElement;
        if (!par || par === articleEl || par.contains(articleEl) || isInPreserved(par)) break;
        if (bodyPs.some((p) => par.contains(p) && !target.contains(p))) break;
        if (par.querySelector('h1')) break;
        const extra = NS.cjkWeightedLen(norm(visibleRenderedText(par))) - weight;
        if (extra > BIO_LABEL_SHELL_MAX_WEIGHT) break;
        // 外殼裡多出來的媒體只能是頭像：最多 BIO_SHELL_MAX_AVATARS 張、每張不大於
        // BIO_SHELL_AVATAR_MAX（一排小縮圖是圖組，不是頭像）
        let parBig = false, extraMedia = 0;
        for (const m of par.querySelectorAll('img, video, iframe')) {
          if (target.contains(m) || m.closest('[data-jread-hidden="1"]')) continue;
          extraMedia += 1;
          let r; try { r = m.getBoundingClientRect(); } catch (_) { continue; }
          if (r && (r.width > BIO_SHELL_AVATAR_MAX || r.height > BIO_SHELL_AVATAR_MAX)) { parBig = true; break; }
        }
        if (parBig || extraMedia > BIO_SHELL_MAX_AVATARS) break;
        target = par;
      }
      picked.push(target);
    }
    for (const el of picked) hide(el, hidden);
    // v2.5.26：簡介框清掉後，同一個「標題領頭的文末區塊」只剩站方中繼資訊（共同作者數、
    // 更新日期、分類、其他語言連結、感謝列）——wikiHow「About This Article」實證。
    // 結構條件（不認 class）：往上找到的外殼
    //   - 自己帶一個排在簡介框之前的 h2–h6（區塊是那個標題領頭的）
    //   - 不含主文段落、不含 h1、沒有大於頭像尺寸的可見媒體
    //   - 扣掉已藏的簡介框後，剩下的可見非連結文字不超過 BIO_META_SECTION_MAX_EXTRA
    // 取符合條件的最外層整塊清
    const sections = [];
    for (const el of picked) {
      if (sections.some((s) => s.contains(el))) continue;
      let best = null;
      let cur = el.parentElement;
      for (let hop = 0; cur && hop < BIO_META_SECTION_MAX_CLIMB; hop++, cur = cur.parentElement) {
        if (cur === articleEl || cur.contains(articleEl) || isInPreserved(cur)) break;
        if (cur.querySelector('h1')) break;
        if (bodyPs.some((p) => cur.contains(p) && !p.closest('[data-jread-hidden="1"]'))) break;
        if (bioMetaSectionExtraWeight(cur) > BIO_META_SECTION_MAX_EXTRA) break;
        let big = false;
        for (const m of cur.querySelectorAll('img, video, iframe')) {
          if (m.closest('[data-jread-hidden="1"]')) continue;
          let r; try { r = m.getBoundingClientRect(); } catch (_) { continue; }
          if (r && (r.width > BIO_AVATAR_MAX || r.height > BIO_AVATAR_MAX)) { big = true; break; }
        }
        if (big) break;
        let led = false;
        for (const h of cur.querySelectorAll('h2, h3, h4, h5, h6')) {
          if (!(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
          if (norm(h.textContent)) { led = true; break; }
        }
        if (led) best = cur;
      }
      if (best) sections.push(best);
    }
    for (const s of sections) hide(s, hidden);
  }

  // 區塊內仍看得到的非連結文字量（CJK 權重）：已藏的子樹與 <a> 內的字不算
  function bioMetaSectionExtraWeight(root) {
    let total = 0;
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
    let n;
    while ((n = walker.nextNode())) {
      const par = n.parentElement;
      if (!par || par.closest('a, script, style, noscript, template')) continue;
      if (par.closest('[data-jread-hidden="1"]')) continue;
      if (isSiteHiddenWithin(par, root)) continue;
      total += NS.cjkWeightedLen(norm(n.nodeValue));
      if (total > BIO_META_SECTION_MAX_EXTRA * 4) break;
    }
    return total;
  }

  // ---- 主文內：文末只有「作者＋名字」的小卡（Jimmy 2026-11-19 裁定）-------------
  // womany 實證：文末 `section.article-author` 只有頭像＋「作者」標籤＋作者名，沒有
  // 簡介文字（可見文字權重 15）。hideTailAuthorBioBlocks 的文字量下限（30）刻意不清
  // 這種——只有名字、沒有介紹的區塊可能是全篇唯一的作者署名。
  // 裁定：卡片裡的作者頁連結與標題下作者列的作者頁連結是**同一個連結**時才清（署名
  // 在標題下已經有了，文末這張是重複）；沒有標題下作者列、或連結不同 → 不清。
  // 結構條件（不認 class、不讀文字內容，翻譯前後一致）：
  //   - 標題下作者列＝第一段主文之前、仍看得到的作者頁連結（AUTHOR_PAGE_PATH_RE）。
  //     cleaner 跑的時候 styler 還沒標 data-jread-byline，位置用主文段落當尺
  //   - 文末＝最後一段主文之後、仍看得到的作者頁連結；同源、路徑相同（query / hash
  //     不看——womany 兩處只差 ?ref=）
  //   - 卡片＝從該連結往上、可見文字權重仍 < BIO_TAIL_MIN_WEIGHT 的最外層容器（div /
  //     section / aside 這類；連結自己、行內外殼、單獨一個 <p> 的落款不清）；不含
  //     主文段落、標題下那個連結、h1、<time>、大於頭像尺寸的媒體；不在清單 / 表格 /
  //     圖說 / 引言裡
  // 有實際簡介內容（權重 ≥ 30）的作者框不歸這條，照 hideTailAuthorBioBlocks 的規則。
  // 標題下的作者列不可能被清：它在第一段主文之前，而卡片必須整個在最後一段主文之後、
  // 且不含標題下那個連結。
  const TAIL_NAME_CARD_TAGS = new Set(['DIV', 'SECTION', 'ASIDE', 'FOOTER', 'ADDRESS', 'ARTICLE']);
  function authorProfileLinkKey(a) {
    if (!isAuthorProfileAnchor(a)) return '';
    try {
      const u = new URL(a.getAttribute('href'), window.location.href);
      return (u.origin + u.pathname.replace(/\/+$/, '')).toLowerCase();
    } catch (_) { return ''; }
  }

  function hideTailAuthorNameCards(articleEl, hidden) {
    const bodyPs = collectVisibleBodyParagraphs(articleEl);
    if (bodyPs.length < BIO_TAIL_MIN_BEFORE) return;
    const firstP = bodyPs[0];
    const lastP = bodyPs[bodyPs.length - 1];
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    const headAnchors = new Map();
    const tailAnchors = [];
    for (const a of articleEl.querySelectorAll('a[href]')) {
      const beforeFirst = !!(a.compareDocumentPosition(firstP) & FOLLOWING);
      const afterLast = !beforeFirst && !!(lastP.compareDocumentPosition(a) & FOLLOWING) && !lastP.contains(a);
      if (!beforeFirst && !afterLast) continue;
      const key = authorProfileLinkKey(a);
      if (!key) continue;
      if (a.closest('[data-jread-hidden="1"]')) continue;
      if (beforeFirst) {
        // 標題下的作者連結要真的看得到字（只包頭像的連結也算同一位作者，但當不了「署名已在」的證據）
        if (hasVisibleRenderedText(a) && !headAnchors.has(key)) headAnchors.set(key, a);
      } else tailAnchors.push({ a, key });
    }
    if (!headAnchors.size) return;
    const picked = [];
    for (const { a, key } of tailAnchors) {
      const headA = headAnchors.get(key);
      if (!headA) continue;
      if (picked.some((p) => p.contains(a))) continue;
      const li = a.closest('li');
      if (li && li.parentElement && Array.from(li.parentElement.children).filter((c) => c.tagName === 'LI').length > 1) continue;
      if (a.closest('table, figure, blockquote, pre, h1, h2, h3, h4, h5, h6')) continue;
      let best = null;
      let cur = a;
      for (let hop = 0; cur && hop <= BIO_SHELL_MAX_CLIMB + 2; hop++, cur = cur.parentElement) {
        if (cur === articleEl || cur.contains(articleEl) || isInPreserved(cur)) break;
        if (cur.contains(headA) || bodyPs.some((p) => cur.contains(p))) break;
        if (cur.querySelector('h1, time')) break;
        if (NS.cjkWeightedLen(norm(visibleRenderedText(cur))) >= BIO_TAIL_MIN_WEIGHT) break;
        let big = false, mediaCount = 0;
        for (const m of cur.querySelectorAll('img, video, iframe')) {
          if (m.closest('[data-jread-hidden="1"]')) continue;
          mediaCount += 1;
          let r; try { r = m.getBoundingClientRect(); } catch (_) { continue; }
          if (r && (r.width > BIO_SHELL_AVATAR_MAX || r.height > BIO_SHELL_AVATAR_MAX)) { big = true; break; }
        }
        if (big || mediaCount > BIO_SHELL_MAX_AVATARS) break;
        // 只收容器層級的卡片：連結自己、行內外殼、單獨一個 <p> 都不清——連結住在一段
        // 較長文字裡時（「X 也在本專欄寫過…」）清掉連結會留下缺字的句子；一行 <p>
        // （「由 X」「— X」）是內文的落款，不是卡片
        if (TAIL_NAME_CARD_TAGS.has(cur.tagName)) best = cur;
      }
      if (best) picked.push(best);
    }
    for (const el of picked) hide(el, hidden);
  }

  // ---- 主文內：文末的編輯署名行與免責聲明（v2.5.29，Jimmy 2026-11-19 回報 womany）----
  // womany 實證：最後一段主文之後有 `section.article-meta`，裡面兩塊——
  //   <p itemprop="editor">核稿編輯　<a href="/authors/…">Womany Audrey Ko</a></p>
  //   <aside><p>吾思傳媒股份有限公司（統一編號…）…本文代表創作者觀點…</p></aside>
  // 兩塊都是站方中繼資訊、不是文章內容。原本沒有任何規則會碰：aside 不是一律清的標籤、
  // 兩塊的 class token（editor-info / disclaimer）不在雜訊字典（disclaimer 刻意不收，見檔頭）。
  // 兩條通則（不認站名、不認 class）：
  //   A. 編輯署名卡＝短區塊（權重 ≤ TAIL_CREDIT_MAX_WEIGHT），而且是下面兩種之一：
  //      (1) 帶 schema.org microdata `itemprop="editor"`（翻譯後文字會變、屬性不變）
  //      (2) 看得到的文字以「編輯類職稱＋分隔」開頭，且區塊裡有看得到的人員頁連結
  //          （isAuthorProfileAnchor：/authors/、/staff/…）
  //      也就是「職稱＋連到人員頁的名字」這種站方人員卡，與 v2.5.28 的「作者＋名字」小卡
  //      同一類。只認編輯類職稱（核稿／責任／執行編輯、校對、Edited by…）：編輯署名永遠
  //      不是文章唯一的作者署名；「文／」「記者」「攝影」「翻譯」可能就是作者本人，不在此列。
  //      **純文字的編輯署名行不清**（中央社「（編輯：陳彥鈞）1150413」、財新「版面编辑：…」、
  //      「責任編輯：X」）：那是稿件內文流的一部分，既有立場是保留（v2.5.5 真站對照、
  //      v2522-tail-author-bio.spec 的反例）。要不要一起清屬於會改到別站畫面的取捨，
  //      留給 Jimmy 決定
  //   B. 免責聲明＝看得到的文字是立場聲明固定句型（「本文代表作者觀點」「不代表本站立場」
  //      「The views expressed … do not necessarily reflect …」）的短區塊（權重 ≤
  //      TAIL_DISCLAIMER_MAX_WEIGHT）
  // 位置一律是文末：前面至少 BIO_TAIL_MIN_BEFORE 段主文、後面沒有任何主文段落（聲明本身
  // 夠長會被算成主文段落，算位置時先把命中 B 的段落排除）。不在清單／表格／圖說／引言／
  // 標題裡；不含 h1、<time>、媒體。內文句子裡的「責任編輯：X」（與內文同一個段落）、
  // 標題下的作者列（在第一段主文之前）、文中的聲明都碰不到。
  // 清的是「文字相同的最外層外殼」（womany 的 div.editor-info、aside.disclaimer）；兩塊都清掉
  // 後剩下的空 section 交給後面的空殼收合。
  const TAIL_CREDIT_MAX_WEIGHT = 80;
  const TAIL_DISCLAIMER_MAX_WEIGHT = 400;
  const TAIL_EDITOR_CREDIT_RE = /^[（(\[【]?\s*(?:(?:核稿|責任|執行|文字|值班|網路|數位|特約|助理|資深|副總|總|主)?編輯|責編|主編|編審|核稿|審稿|校對|校稿|審校|edited\s+by|editing\s+by|(?:copy[\s-]?|sub[\s-]?|managing\s+|senior\s+)?editor|proofread(?:ing)?\s+by|copy[\s-]?edit(?:ed|ing)\s+by)\s*(?:[:：／/|｜•·\-–—]|\s)\s*\S/i;
  // 「編輯推薦／編輯精選／Editor picks」是推薦區標題，不是署名
  const TAIL_EDITOR_CREDIT_NOT_RE = /推薦|精選|嚴選|手記|後記|的話|picks?\b|choice|note|recommend/i;
  const TAIL_DISCLAIMER_RE = /本文(?:內容)?(?:僅|只|均|皆)?(?:代表|為|係|屬)(?:作者|創作者|投稿者|撰文者|專欄作家|來稿者)(?:個人|本人)?(?:之|的)?(?:觀點|立場|意見|言論|看法)|不代表(?:本[站報刊社網台]|本(?:平台|公司|媒體|網站|專欄))(?:之|的)?(?:立場|觀點|意見)|(?:views?|opinions?)\s+(?:and\s+(?:views?|opinions?)\s+)?expressed\s[^.]{0,80}?(?:are\s+(?:solely\s+|strictly\s+)?(?:those\s+of|the\s+authors?['’]?s?\s+own)|do(?:es)?\s+not\s+(?:necessarily\s+)?(?:reflect|represent))/i;
  // 「不代表 X 立場」的 X 只認「本站／本報／本網／本平台…」這種自稱：放寬成任意短詞會命中
  // 別種告示（npr 譯後「…皆非 NPR 員工，亦不代表 NPR 立場」是防詐告示、原文句型不同，
  // 只有譯文命中會造成原文與翻譯後不一致——語料庫普查抓到）
  const TAIL_NOTE_TAGS = new Set(['P', 'DIV', 'ASIDE', 'SECTION', 'FOOTER', 'SMALL', 'ADDRESS']);

  function hideTailEditorialNotes(articleEl, hidden) {
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    const isDisclaimerText = (t) => !!t && NS.cjkWeightedLen(t) <= TAIL_DISCLAIMER_MAX_WEIGHT && TAIL_DISCLAIMER_RE.test(t);
    // 位置的尺：主文段落，扣掉本身就是聲明的段落
    const bodyPs = collectVisibleBodyParagraphs(articleEl)
      .filter((p) => !isDisclaimerText(norm(p.textContent)));
    if (bodyPs.length < BIO_TAIL_MIN_BEFORE) return;
    const lastP = bodyPs[bodyPs.length - 1];
    const SEL = 'p, div, aside, section, footer, small, address';
    const BAD_INSIDE = 'h1, time, img, picture, video, iframe';
    // 這個區塊自己看得到的文字是哪一種（'' ＝都不是）
    const kindOf = (el) => {
      const raw = norm(el.textContent);
      if (!raw || NS.cjkWeightedLen(raw) > TAIL_DISCLAIMER_MAX_WEIGHT * 2) return '';
      const text = norm(visibleRenderedText(el));
      if (!text) return '';
      if (NS.cjkWeightedLen(text) <= TAIL_CREDIT_MAX_WEIGHT) {
        if ((el.getAttribute('itemprop') || '').toLowerCase().split(/\s+/).indexOf('editor') !== -1) return 'credit';
        if (TAIL_EDITOR_CREDIT_RE.test(text) && !TAIL_EDITOR_CREDIT_NOT_RE.test(text)) {
          for (const a of el.querySelectorAll('a[href]')) {
            if (isAuthorProfileAnchor(a) && !a.closest('[data-jread-hidden="1"]') && hasVisibleRenderedText(a)) return 'credit';
          }
        }
      }
      return isDisclaimerText(text) ? 'disclaimer' : '';
    };
    const picked = [];
    for (const el of articleEl.querySelectorAll(SEL)) {
      if (!(lastP.compareDocumentPosition(el) & FOLLOWING) || lastP.contains(el)) continue;
      if (el.closest('[data-jread-hidden="1"]') || isInPreserved(el)) continue;
      if (el.closest('li, table, figure, figcaption, blockquote, pre, h1, h2, h3, h4, h5, h6')) continue;
      if (picked.some((p) => p.contains(el))) continue;
      if (!kindOf(el)) continue;
      if (el.querySelector(BAD_INSIDE)) continue;
      // 只收最內層命中的區塊：外層容器把署名行、聲明與別的東西包在一起時（womany 的
      // section.article-meta），外層的文字也會命中句型，但要清的只有裡面那一塊
      let innerHit = false;
      for (const c of el.querySelectorAll(SEL)) { if (kindOf(c)) { innerHit = true; break; } }
      if (innerHit) continue;
      const text = norm(visibleRenderedText(el));
      // 往上收「文字完全相同」的外殼
      let best = el;
      for (let hop = 0, cur = el.parentElement; cur && hop < BIO_SHELL_MAX_CLIMB; hop++, cur = cur.parentElement) {
        if (cur === articleEl || cur.contains(articleEl) || cur.contains(lastP) || isInPreserved(cur)) break;
        if (!TAIL_NOTE_TAGS.has(cur.tagName)) break;
        if (norm(visibleRenderedText(cur)) !== text) break;
        if (cur.querySelector(BAD_INSIDE)) break;
        best = cur;
      }
      picked.push(best);
    }
    for (const el of picked) hide(el, hidden);
  }

  // ---- 主文內：文末「按鈕清光後剩下的短卡片」（Jimmy 2026-11-19 裁定）-----------
  // 「按鈕一律清」之後，文末的互動卡片只剩一句提示，看不出是什麼、也按不了：
  //   note.com 打賞卡（小標「いいなと思ったら応援しよう！」＋作者一句話，按鈕＝頭像鈕、
  //   打賞鈕）、kubernetes 回饋區（「Feedback / Was this page helpful?」，按鈕＝Yes / No）、
  //   少數派打賞卡（「充电鼓励 你的鼓励是创作者最好的动力」）、toss.tech 徵才卡
  //   （「想與…一起工作嗎？」，按鈕是 <a type="button">）。裁定：整張清。
  // 結構條件（不認 class、不讀文字內容，翻譯前後一致）：
  //   位置＝文末：前面至少 BIO_TAIL_MIN_BEFORE 段主文、後面沒有任何主文段落。主文都是
  //     短段落、合格段落不滿三段的頁面（note.com 譯後）改看文字量：整篇 ≥
  //     BIO_TAIL_MIN_ARTICLE_WEIGHT，且卡片之後看得到的字不到一段的量
  //   來歷＝卡片裡有被我們清掉的互動按鈕（TAIL_BTN_CARD_BTN_SEL），而且沒有任何還留著
  //     的按鈕（媒體鈕、作者名 chip、影片播放鍵這些豁免對象在的區塊不是「按鈕清光」）
  //   卡片＝從按鈕往上、仍符合下列條件的最外層區塊：
  //     - 不含主文段落；按鈕不是住在段落 / 清單項 / 表格格子 / 標題 / 連結裡
  //       （句中的按鈕是內文的一部分——cnbc 股票代號鈕在句子裡，不是卡片）
  //     - 不含內容結構（TAIL_BTN_CARD_CONTENT_SEL：程式碼、表格、圖、引言、清單、
  //       影音、公式、<time>）——文末最後一個程式碼區塊帶 Copy 鈕（vuejs 翻譯後實測
  //       剛好排在所有主文段落之後）不是卡片
  //     - 按鈕以外仍看得到的文字權重 ≤ TAIL_BTN_CARD_MAX_WEIGHT（CJK 加權；note.com
  //       原文 116、譯後 82，kubernetes 31 / 22，少數派 35，toss 25）
  //     - 沒有大於圖示尺寸的可見媒體
  //     - 文字不帶日期 / 相對時間、不以作者列字樣開頭（「Last updated 23 Dec 2025」
  //       這類更新時間一律保留——myartbroker 文末 footer 實測；「作者 · 23 小時前」
  //       是文末中繼列）
  //   形狀＝看得出是一張卡片（小標領頭／只剩一行標籤的量／提示字貼著按鈕，見
  //     findTailEmptiedButtonCard）——文章最後一句短話＋分享鈕列不算
  //   剩下的文字不是以連結為主（連結字佔一半以上＝引用列 / DOI 列 / 標籤列，那是另一類）
  //   剩下的文字是空的不歸這條（純空殼由 collapse 類規則收）
  // 這條驗 X、不驗 Y：只處理 light DOM 的按鈕；shadow root 內的按鈕（MDN 回饋區）不在此列。
  // a[type="button"] 已併進 INTERACTIVE_BTN_SEL（同版），這裡不再另接
  const TAIL_BTN_CARD_BTN_SEL = INTERACTIVE_BTN_SEL;
  const TAIL_BTN_CARD_MAX_WEIGHT = 160;
  const TAIL_BTN_CARD_LABEL_MAX = 40;
  const TAIL_BTN_CARD_MAX_CLIMB = 8;
  const TAIL_BTN_CARD_AFTER_MAX_NODES = 400;
  const TAIL_BTN_CARD_ICON_MAX = 80;
  const TAIL_BTN_CARD_CONTENT_SEL = 'h1, pre, code, table, figure, blockquote, ul, ol, dl, time, math, video, audio, iframe, canvas';
  const TAIL_BTN_CARD_BLOCK_TAGS = new Set(['DIV', 'SECTION', 'ASIDE', 'FOOTER', 'ARTICLE', 'FORM']);
  const TAIL_BTN_CARD_PROSE_HOST_RE = /^(?:P|LI|TD|TH|DD|DT|H[1-6]|A|SUMMARY|LABEL|FIGCAPTION|CAPTION)$/;
  const TAIL_BTN_CARD_RELATIVE_TIME_RE = new RegExp(RELATIVE_TIME_RE.source, 'i');

  // 這顆按鈕「已被清掉」：自己或祖先帶我們的隱藏標記。<a type="button"> 與按鈕同類
  // （本輪併入「按鈕一律清」），不論清除規則是否已先跑到都算
  function tailBtnIsCleared(btn) {
    if (btn.closest && btn.closest('[data-jread-hidden="1"]')) return true;
    return !!(btn.matches && btn.matches('a[type="button"]'));
  }

  // 卡片內「按鈕以外、仍看得到」的文字：total / link 是 CJK 權重，text 供日期判定
  function tailBtnCardRemainder(root) {
    const out = { total: 0, link: 0, para: 0, headLed: false, text: '' };
    const doc = root.ownerDocument;
    const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
    let n;
    while ((n = walker.nextNode())) {
      const par = n.parentElement;
      if (!par) continue;
      const t = norm(n.nodeValue);
      if (!t) continue;
      if (par.closest('script, style, noscript, template')) continue;
      if (par.closest('[data-jread-hidden="1"]')) continue;
      if (par.closest(TAIL_BTN_CARD_BTN_SEL)) continue;
      if (isSiteHiddenWithin(par, root)) continue;
      const w = NS.cjkWeightedLen(t);
      // 第一段看得到的字住在小標裡＝小標領頭的卡片
      if (out.total === 0) { const h = par.closest('h2, h3, h4, h5, h6'); out.headLed = !!(h && root.contains(h)); }
      out.total += w;
      if (par.closest('a[href]')) out.link += w;
      { const p = par.closest('p'); if (p && root.contains(p)) out.para += w; }
      out.text += ' ' + t;
      if (out.total > TAIL_BTN_CARD_MAX_WEIGHT) break;
    }
    return out;
  }

  function tailBtnCardTextIsMeta(text) {
    const t = norm(text);
    if (ARTICLE_META_RE.test(t)) return true;
    if (TAIL_BTN_CARD_RELATIVE_TIME_RE.test(foldZhVariants(t))) return true;
    return bylineTextProtects(t.slice(0, 60));
  }

  // el 之後（文件順序、主文容器內）仍看得到的文字權重，超過 cap 就停
  function visibleWeightAfter(articleEl, el, cap) {
    const doc = articleEl.ownerDocument;
    const walker = doc.createTreeWalker(articleEl, 4 /* SHOW_TEXT */);
    let total = 0, seen = 0, n;
    while ((n = walker.nextNode())) {
      if (!(el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) || el.contains(n)) continue;
      const par = n.parentElement;
      const t = norm(n.nodeValue);
      if (!par || !t) continue;
      if (par.closest('script, style, noscript, template, [data-jread-hidden="1"]')) continue;
      if (++seen > TAIL_BTN_CARD_AFTER_MAX_NODES) return cap + 1;
      if (isSiteHiddenWithin(par, articleEl)) continue;
      total += NS.cjkWeightedLen(t);
      if (total > cap) break;
    }
    return total;
  }

  function findTailEmptiedButtonCard(articleEl, btn, bodyPs, articleWeight) {
    if (!tailBtnIsCleared(btn)) return null;
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    // v3.7.7：按鈕住在主文裡的 <aside>（旁註語意）時不要求在文末——aljazeera 文中「追蹤這個主題」
    //（`<aside>`：圖示＋「تابع تطورات هذا الموضوع.」＋追蹤鈕），按鈕清掉後只剩提示句。卡片要落在
    // 那個 aside 裡（含 aside 本身）
    const asideHost = (() => {
      const a = btn.closest('aside');
      return a && a !== articleEl && articleEl.contains(a) && !a.contains(articleEl) ? a : null;
    })();
    // 便宜的先篩：按鈕後面還有主文段落＝不在文末
    if (!asideHost && bodyPs.length && (btn.compareDocumentPosition(bodyPs[bodyPs.length - 1]) & FOLLOWING)) return null;
    const cands = [];
    let baseBlock = null;
    let cur = btn.parentElement;
    for (let hop = 0; cur && hop < TAIL_BTN_CARD_MAX_CLIMB; hop++, cur = cur.parentElement) {
      if (cur === articleEl || cur.contains(articleEl)) break;
      if (!baseBlock && TAIL_BTN_CARD_BLOCK_TAGS.has(cur.tagName)) baseBlock = cur;
      // 這一層已被別條規則整個清掉（按鈕列被當純按鈕群收走）：它以下的候選都已經
      // 看不到，往上繼續找包著它的卡片
      if (cur.dataset && cur.dataset.jreadHidden === '1') { cands.length = 0; continue; }
      if (isInPreserved(cur)) return null;
      if (TAIL_BTN_CARD_PROSE_HOST_RE.test(cur.tagName)) return null;
      if (bodyPs.some((p) => cur.contains(p))) break;
      let hasContent = false;
      for (const c of cur.querySelectorAll(TAIL_BTN_CARD_CONTENT_SEL)) {
        if (!c.closest('[data-jread-hidden="1"]') && !c.closest(TAIL_BTN_CARD_BTN_SEL)) { hasContent = true; break; }
      }
      if (hasContent) break;
      if (!TAIL_BTN_CARD_BLOCK_TAGS.has(cur.tagName)) continue;
      let keptBtn = false;
      for (const b of cur.querySelectorAll(TAIL_BTN_CARD_BTN_SEL)) {
        if (!tailBtnIsCleared(b)) { keptBtn = true; break; }
      }
      if (keptBtn) break;
      let bigMedia = false;
      for (const m of cur.querySelectorAll('img, picture, svg')) {
        if (m.closest('[data-jread-hidden="1"]') || m.closest(TAIL_BTN_CARD_BTN_SEL)) continue;
        let r; try { r = m.getBoundingClientRect(); } catch (_) { continue; }
        if (r && (r.width > TAIL_BTN_CARD_ICON_MAX || r.height > TAIL_BTN_CARD_ICON_MAX)) { bigMedia = true; break; }
      }
      if (bigMedia) break;
      const rem = tailBtnCardRemainder(cur);
      if (rem.total > TAIL_BTN_CARD_MAX_WEIGHT) break;
      // 日期 / 相對時間 / 作者列開頭（「作者 · 23小时前」這種文末中繼列）不是卡片；
      // 簡體寫法走摺疊（與其他相對時間、byline 保護點同一套）
      if (tailBtnCardTextIsMeta(rem.text)) break;
      cands.push({ el: cur, rem });
    }
    // 形狀：由外往內找第一個「看得出是一張卡片」的候選。文章最後一句短短的話
    // ＋被清掉的分享鈕列不是卡片（review-1007-b3 的對照組），三種形狀擇一：
    //   - 小標領頭（第一段看得到的字住在 h2–h6：kubernetes / note.com / 少數派）
    //   - 剩下的字是一行標籤的量（≤ TAIL_BTN_CARD_LABEL_MAX：「Was this helpful?」、toss）
    //   - 字不在 <p> 裡，且全部與按鈕住在同一個最近的區塊（提示字貼著按鈕的小元件）
    // 「最近的區塊」＝按鈕往上第一個區塊層級祖先（不論它是否已被清掉）
    const baseTotal = baseBlock ? tailBtnCardRemainder(baseBlock).total : -1;
    let best = null;
    for (let i = cands.length - 1; i >= 0; i--) {
      const { rem } = cands[i];
      if (rem.total <= 0) continue;
      if (rem.link * 2 >= rem.total) continue;
      if (rem.headLed || rem.total <= TAIL_BTN_CARD_LABEL_MAX ||
          (rem.para === 0 && rem.total === baseTotal)) { best = cands[i]; break; }
    }
    if (!best) return null;
    if (asideHost) return asideHost.contains(best.el) ? best.el : null;
    // 位置：整張卡片之後沒有主文段落（卡片不含主文段落，上面已擋）
    let before = 0;
    for (const p of bodyPs) {
      if (best.el.compareDocumentPosition(p) & FOLLOWING) return null;
      before += 1;
    }
    if (before < BIO_TAIL_MIN_BEFORE) {
      // 主文都是短段落的頁面（note.com 譯後：每段不到「主文段落」的量，合格的不滿三段）
      // 改看文字量：整篇夠三段的量，而且卡片之後剩下的字不到一段
      if (articleWeight() < BIO_TAIL_MIN_ARTICLE_WEIGHT) return null;
      if (visibleWeightAfter(articleEl, best.el, BIO_TAIL_BODY_P_WEIGHT) > BIO_TAIL_BODY_P_WEIGHT) return null;
    }
    return best.el;
  }


  // ---- 影片播放器殘骸：片名、片長、播放鍵清掉後只剩縮圖（v2.5.35）----------------
  // Jimmy 2026-11-20 裁定整塊清。cnbc 實證：站內影片播放器（div[role=region] >
  // div[role=button] 佔位殼）＝縮圖＋疊在縮圖上的播放鍵＋片長「2:46」＋片名＋節目名。
  // 播放鍵被空殼規則清、片長片名那層（absolute 疊圖）被覆蓋層規則清，縮圖單獨留在
  // 內文裡，看起來像一張沒有圖說的圖。
  // 判定（結構＋翻譯無關的文字形狀，全部成立）：
  //   - 我們藏掉的元素裡，有一個葉節點的字整個就是片長（1:23 / 12:34 / 1:02:03）
  //   - 往上找到第一個含可見內容級圖片的祖先（縮圖所在的殼）
  //   - 殼裡沒有任何看得到的字、沒有看得到的 video / iframe / 表單（還能播的不動，
  //     v2.5.18 的佔位殼播放鍵是留著的，殼裡有可見按鈕 → 不算殘骸）
  //   - 往外收：外層只裝著這個殼（沒有別的可見字或媒體）就整層一起藏，停在 articleEl 前
  //   - 殼之前要有可見的主文段落（collectVisibleBodyParagraphs）：開頭主影片的縮圖在閱讀
  //     模式裡就是題圖，不算殘骸（語料庫普查：aljazeera 標題下的主影片 <button> 縮圖＋
  //     片長徽章，只有它在主文之前；留著，Jimmy 待決定）
  const VTHUMB_DURATION_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;
  const VTHUMB_MEDIA_SEL = 'img, picture, video, iframe, canvas, svg, object, embed';
  const VTHUMB_LIVE_SEL = 'video, iframe, object, embed, input, select, textarea, button, [role="button"]';
  function vthumbIsShown(el) {
    // 原本只看元素自己的 computed；改沿祖先鏈（外層被站方藏起來的媒體不算看得到，A2-03）
    return isRenderedInChain(el, NS.SITE_HIDDEN_SIGNALS.TEXT);
  }
  function vthumbOtherVisibleMedia(outer, inner) {
    for (const m of outer.querySelectorAll(VTHUMB_MEDIA_SEL)) {
      if (inner.contains(m)) continue;
      if (vthumbIsShown(m)) return true;
    }
    return false;
  }
  function findVideoThumbResidueShell(articleEl, durLeaf) {
    let shell = durLeaf.parentElement;
    while (shell && shell !== articleEl && !(containsContentScaleImg(shell) &&
      Array.from(shell.querySelectorAll('img')).some(vthumbIsShown))) shell = shell.parentElement;
    if (!shell || shell === articleEl || !articleEl.contains(shell)) return null;
    if (!vthumbIsShown(shell)) return null;
    if (hasVisibleRenderedText(shell)) return null;
    for (const live of shell.querySelectorAll(VTHUMB_LIVE_SEL)) {
      // 殼本身或包住縮圖的 role=button 外殼不算「還能操作」——要看殼裡另外看得到的控制項
      if (live.querySelector && live.querySelector('img')) continue;
      if (vthumbIsShown(live)) return null;
    }
    let cur = shell;
    for (let p = cur.parentElement; p && p !== articleEl; p = p.parentElement) {
      if (hasVisibleRenderedText(p)) break;
      if (vthumbOtherVisibleMedia(p, cur)) break;
      cur = p;
    }
    return cur;
  }
  function hideVideoThumbResidue(articleEl, hidden) {
    if (!articleEl || !articleEl.querySelectorAll) return;
    const picked = new Set();
    let bodyPs = null;
    for (const h of articleEl.querySelectorAll('[data-jread-hidden="1"]')) {
      const leaves = _selfAndDescendants(h, '*').filter(n => n.childElementCount === 0);
      if (!leaves.some(n => VTHUMB_DURATION_RE.test(norm(n.textContent || '')))) continue;
      const shell = findVideoThumbResidueShell(articleEl, h);
      if (!shell) continue;
      if (!bodyPs) bodyPs = collectVisibleBodyParagraphs(articleEl);
      if (!bodyPs.some(p => shell.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_PRECEDING)) continue;
      picked.add(shell);
    }
    for (const el of picked) {
      let covered = false;
      for (const o of picked) if (o !== el && o.contains(el)) covered = true;
      if (covered) continue;
      hide(el, hidden);
      markHiddenWhy(el, 'video-thumb-residue');
    }
  }

  // scope＝articleEl（靜態 clean）或動態新插入的節點（晚到的回饋區 / 打賞卡）
  function hideTailEmptiedButtonCards(articleEl, hidden, scope) {
    const root = scope || articleEl;
    if (!root || root.nodeType !== 1) return;
    const btns = Array.from(root.querySelectorAll(TAIL_BTN_CARD_BTN_SEL));
    if (root !== articleEl && root.matches && root.matches(TAIL_BTN_CARD_BTN_SEL)) btns.unshift(root);
    if (!btns.length) return;
    let bodyPs = null;
    let lastP; // undefined＝還沒找
    let articleWeightMemo = -1;
    const articleWeight = () => {
      if (articleWeightMemo < 0) articleWeightMemo = NS.cjkWeightedLen(norm(visibleRenderedText(articleEl)));
      return articleWeightMemo;
    };
    const picked = new Set();
    for (const btn of btns) {
      if (!articleEl.contains(btn)) continue;
      let covered = false;
      for (const p of picked) { if (p.contains(btn)) { covered = true; break; } }
      if (covered) continue;
      if (!tailBtnIsCleared(btn)) continue;
      // 便宜的先篩（與 findTailEmptiedButtonCard 裡那道同一個判定，提到建清單之前）
      if (!bodyPs) {
        if (lastP === undefined) lastP = lastVisibleBodyP(articleEl);
        const aside = btn.closest('aside');
        const asideHost = aside && aside !== articleEl && articleEl.contains(aside) && !aside.contains(articleEl);
        if (!asideHost && lastP && (btn.compareDocumentPosition(lastP) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      }
      if (!bodyPs) bodyPs = collectVisibleBodyParagraphs(articleEl);
      const card = findTailEmptiedButtonCard(articleEl, btn, bodyPs, articleWeight);
      if (card) picked.add(card);
    }
    for (const el of picked) hide(el, hidden);
  }

  // ---- 主文內：figure 包未知 widget iframe（v0.8.48 propublica 實測）------
  // PRESERVE_SEL 對 figure 的保護讓 hideInsideArticleThirdPartyIframes 掃不進
  // figure 內部——站方把「Listen to this article」音訊播放器 iframe 包在
  // <figure> 裡（WordPress block 慣例）整塊漏網。結構性特徵：
  //   - figure 內含 iframe 且 **不在** KNOWN_MEDIA_EMBED_URL_PARTS 白名單
  //     （YouTube / datawrapper 等內容 embed 在 figure 內照常保留）
  //   - figure 內無 img / picture / video（figure 純為 host 該 widget 存在）
  //   - iframe 已 render 且高度 < 200px（播放器條 / 訂閱表單的量級；內容型
  //     互動圖表 / 影片 embed 慣例 >= 300px。高度 0 = 未載入，保守跳過）
  // 命中 → hide 整個 figure（連 wrapper 一起清，不留版面空洞）。
  const WIDGET_IFRAME_MAX_HEIGHT = 200;

  function hideInsideArticleFigureWidgetIframes(articleEl, hidden) {
    for (const fig of articleEl.querySelectorAll('figure')) {
      if (fig === articleEl) continue;
      if (fig.contains && fig.contains(articleEl)) continue;
      if (fig.dataset && fig.dataset.jreadHidden === '1') continue;
      if (fig.querySelector('img, picture, video')) continue;
      const iframe = fig.querySelector('iframe');
      if (!iframe) continue;
      if (isKnownMediaIframe(iframe)) continue;
      let r;
      try { r = iframe.getBoundingClientRect(); } catch (_) { continue; }
      if (!r || r.height <= 0 || r.height >= WIDGET_IFRAME_MAX_HEIGHT) continue;
      hide(fig, hidden);
    }
  }

  // ---- 主文內：inline 廣告插播文字 heuristic ---------------------------
  // 自由時報 / 聯合 / ETtoday 等台灣新聞站在主文段落中段插播「廣告（請
  // 繼續閱讀本文）」類 placeholder 短文字，無可識別 class、不成 section
  // —— keyword / heading / link 規則都攔不到。走 inline text 匹配：對
  // 主文內 span / p / div 的 direct textNode 內容，若 text 整體命中
  // NOISE_INLINE_AD_TEXT_RE 則 hide 該 element。
  //
  // 為何用 direct textNode 而非 textContent：textContent 會把子孫文字全
  // 算進來，「廣告」字樣的主文段落（如「政府廣告預算」）會被誤殺。
  // direct textNode 確保只 match「element 自己直接的文字」，span/p 本
  // 身就是 placeholder 插播 leaf（無子 element）才命中。
  function hideInsideArticleByInlineAdText(articleEl, hidden, scope) {
    for (const el of scopedQueryAll(scope, articleEl, 'span, p, div')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      const direct = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent).join('');
      const text = foldZhVariants(norm(direct));
      if (!text || text.length > NOISE_INLINE_AD_MAX_LEN) continue;
      if (!NOISE_INLINE_AD_TEXT_RE.test(text)) continue;
      if (el === articleEl) continue;
      if (el.contains && el.contains(articleEl)) continue;
      // 2026-10-07 review A-12：direct-text 設計擋的是「textContent 誤中」，沒擋
      // 反向——label 文字節點直接掛在**內文 wrapper** 上（`<div class="body">廣告
      // <div id="slot"></div><p>第一段…</p>…</div>`，CMS 塞廣告位時常見）→ direct
      // text 只有「廣告」、regex 命中、整個內文 wrapper 被 hide（合成頁 Chromium
      // probe 實證：三段正文連坐消失）。插播 label 是 leaf（子元素頂多空 slot /
      // icon），含主文段落載體的 wrapper 不是 label——走 wrapperContainsMainContentP
      // 單一資料源（p / div direct text / WYSIWYG 段落 div 三種載體）。leaf label
      // 的 nonAnchorTextLen 遠低於 100，不會被這道 guard 誤放行。
      if (wrapperContainsMainContentP(el)) continue;
      hide(el, hidden);
    }
  }

  // ---- 主文內：CTA 段落 heuristic（subscribe / newsletter / follow CTA）---
  // v0.7.190 Page Rounds C2 FAIL 批次修正：BBC Culture 文末
  // `<p><em>sign up for The Essential List newsletter...</em></p>` /
  // `<p><em>follow us on Facebook and Instagram</em></p>` 類 CTA 段落、
  // CNBC `<p>Like this story? Subscribe to CNBC Make It on YouTube!</p>`。
  // 這些段落用 em/strong 包裝、不是 heading / link，heading text rule 和
  // link text rule 都漏網。
  //
  // 結構性通則（非站點特判）：主文 `<p>` 的 textContent 含「sign up for
  // + newsletter」/「follow us on + 社群平台名」/「subscribe to + 頻道」
  // /「like this story」等 CTA 慣用語——主文內正常引用 / 描述不會整段都
  // 是 CTA 語氣。檢查的是 `<p>` 的 full textContent（包括 em/strong 子
  // 孫文字），所以 em 包裝不影響命中。
  // v2.2.9：補「…newsletter. Sign up here.」倒裝句型（grubstreet 文首「This
  // article was featured in New York's One Great Story newsletter. Sign up
  // here.」，Jimmy 2026-10-28）——句子以 newsletter 收尾、緊接一句短命令句
  // sign up 且**是段落最後一句**（$ 錨定：正文「…newsletter. Sign up rates
  // soared…」不中）。翻譯後版本「…時事通訊。在這裡註冊。」同構一併收
  //（translate-first 時 cleaner 跑在譯文上，英文句型會失效）。
  const NOISE_CTA_PARA_RE = /(sign\s+up\s+for\b.{0,60}\bnewsletter\b|follow\s+us\s+on\s+(facebook|twitter|x\.com|x\b|instagram|tiktok|youtube|linkedin|threads)|subscribe\s+to\b.{0,40}\b(newsletter|channel|podcast|feed|on\s+youtube)|like\s+this\s+story\b.{0,30}\bsubscribe\b|\bnewsletters?\b[^.!?]{0,4}[.!]\s*sign\s+up(\s+(here|now|today|below|for\s+free))?\s*[.!]?$|(電子報|時事通訊)[^。！]{0,4}[。！.]\s*\S{0,6}?(註冊|訂閱|登記)\s*[。！.!]?$|sign\s+up\s+to\s+(receive|get)\b|follow\s+us\s+on\s+(pinterest|bluesky|mastodon|telegram|whatsapp)|subscribe\s+to\b.{0,40}\b(email\s+list|mailing\s+list|patreon)|subscribe\s+now\s+to\s+support\b|^want\s+more\s+stories\s+like\s+this(\s+one)?\?|^listen\s+now\s+on\b|\byour\s+donation\b|\bwill\s+you\s+support\s+us\b|^(?:歡迎|立即|請)?訂閱(?!制|戶|者|數|費|量|率|用戶|服務|方案|模式|經濟).{0,120}(電子報|時事通訊)|訂閱(?:我們的)?電子報[，,].{0,40}(收到|獲取|接收|掌握)|歡迎訂閱.{0,40}(電子報|時事通訊|頻道)|訂閱我們的.{0,20}(頻道|電子報|時事通訊)|喜歡這[篇則](?:報導|文章|故事).{0,12}訂閱|追蹤我們的\s*(facebook|instagram|x\b|twitter|youtube|threads|bluesky|pinterest|tiktok|linkedin)|^想(?:看|閱讀)更多這類(?:報導|文章|故事)|^立即在.{0,30}收聽\s*[。.]?$|[您你]的捐款|願意支持我們嗎)/i;
  const NOISE_CTA_PARA_MAX_LEN = 200;
  // v2.5.22（Jimmy 2026-11-18 語料庫審查「訂閱／捐款 CTA」）：
  //   - 句型補齊（NOISE_CTA_PARA_RE 後段）：sign up to receive（propublica）、subscribe
  //     to our email list / Patreon、subscribe now to support（grubstreet）、listen now
  //     on（chinatalk）、your donation / will you support us（aeon）；譯文句型「訂閱…
  //     電子報」「喜歡這篇報導嗎？訂閱…」「追蹤我們的 Facebook」「立即在…收聽」
  //     ——bbc / cnbc 原文早就會清、翻譯後整段留著（語料庫翻譯後快照實證）
  //   - 長度：200 字以內照舊；200 < 字數 <= NOISE_CTA_PARA_LONG_MAX 的長 CTA（slate
  //     242、bellingcat 335）要多一道「段落內有連結」才清——CTA 一定帶著它要你去的
  //     連結，內文提到訂閱的長段落多半沒有
  //   - CTA 群組：同一個父層 >= 2 段命中、且父層只有少量短文字 → 整個父層是 CTA 卡
  //     （aeon 捐款卡三段，第一段是機構自介、不帶招攬語，單清兩段會留它孤零零一行）
  const NOISE_CTA_PARA_LONG_MAX = 400;
  const NOISE_CTA_GROUP_MAX_WEIGHT = 700;

  // v3.28.5（review 2026-12-26 R3-02）：四個寬片語（sign up to receive/get、your donation、您的捐款、
  // subscribe to … newsletter/podcast/feed）在段落任何位置出現就算，報導內文整段被藏：
  //「Residents can sign up to receive emergency alerts by texting…」「紅十字會表示，您的捐款將全數用於…」。
  // 招攬段落與報導句子的差別：招攬一定帶著它要你去的連結，或者劈頭就對讀者說（片語在段落開頭，
  // aeon「Your donation, whatever the size, supports…」沒有連結但以它起頭）。
  // 段落只命中這幾個寬片語、沒有連結、片語又不在開頭 → 當成內文不清。語料庫 195 頁普查：
  // 被藏的 5 頁全都有連結或以片語起頭，沒被藏而命中的 0 頁
  const WIDE_CTA_PHRASE_RE = /sign\s+up\s+to\s+(?:receive|get)\b|\byour\s+donation\b|[您你]的捐款|subscribe\s+to\b.{0,40}\b(?:newsletter|channel|podcast|feed)/gi;
  const WIDE_CTA_FIRST_PERSON_RE = /\b(?:[Ww]e|[Oo]ur|us)\b|我們|本站|本報|本刊|本台/;
  function isWideCtaPhraseInProse(p, folded) {
    if (p.querySelector('a[href]')) return false;
    // 段落裡有第一人稱複數（our mission、我們的使命）＝站方對讀者說話，是招攬不是報導。
    // 譯後的捐款卡「無論金額多少，您的捐款都能支持我們的使命」片語不在開頭，靠這條照清
    if (WIDE_CTA_FIRST_PERSON_RE.test(folded)) return false;
    const rest = folded.replace(WIDE_CTA_PHRASE_RE, (m, offset) => (offset <= 3 ? m : '\u0000'));
    if (rest === folded) return false; // 沒有寬片語，或寬片語就在段落開頭
    return !NOISE_CTA_PARA_RE.test(rest); // 拿掉非開頭的寬片語後不再命中＝只靠它們命中
  }

  function hideInsideArticleCTAParagraphs(articleEl, hidden, scope) {
    const hitParents = new Map();
    for (const p of scopedQueryAll(scope, articleEl, 'p')) {
      if (p === articleEl) continue;
      if (p.contains && p.contains(articleEl)) continue;
      if (isInPreserved(p)) continue;
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      const text = norm(p.textContent);
      if (!text || text.length > NOISE_CTA_PARA_LONG_MAX) continue;
      if (text.length > NOISE_CTA_PARA_MAX_LEN && !p.querySelector('a[href]')) continue;
      if (!NOISE_CTA_PARA_RE.test(foldZhVariants(text))) continue;
      if (isWideCtaPhraseInProse(p, foldZhVariants(text))) continue;
      hide(p, hidden);
      // 父層與祖父層都記：aeon 的捐款卡把桌機 / 手機兩份文案各包一層 div，命中的兩段
      // 與那段機構自介分屬不同的父層、同一個祖父層
      for (let up = p.parentElement, i = 0; up && i < 2; up = up.parentElement, i++) {
        hitParents.set(up, (hitParents.get(up) || 0) + 1);
      }
    }
    for (const [parent, n] of hitParents) {
      if (n < 2 || parent === articleEl) continue;
      if (parent.contains && parent.contains(articleEl)) continue;
      if (isInPreserved(parent)) continue;
      if (parent.dataset && parent.dataset.jreadHidden === '1') continue;
      if (parent.querySelector('h1, figure, picture, video, iframe, table, pre')) continue;
      if (NS.cjkWeightedLen(norm(parent.textContent)) > NOISE_CTA_GROUP_MAX_WEIGHT) continue;
      // 剩下還看得到的段落最多一段（機構自介那種），再多就是內文容器
      let rest = 0;
      for (const kid of parent.querySelectorAll('p')) {
        if (kid.closest('[data-jread-hidden="1"]') || isSiteHiddenWithin(kid, parent)) continue;
        if (norm(kid.textContent)) rest += 1;
      }
      if (rest > 1) continue;
      hide(parent, hidden);
    }
  }

  // ---- 主文內：訂閱表單 + 註冊招攬卡片（v0.8.102 Page Rounds C2）----------
  // chinatalk（Substack）文末「Subscribe to X / Hundreds of paid subscribers /
  // By subscribing...」訂閱卡：H4 標題被 heading rule 清掉，但兄弟 pitch div +
  // <form> 殘留可見；qiita 文末「Register as a new user / What you can do with
  // signing up / Login」註冊招攬卡（無 form、class 全是 hash style-*）。兩者都
  // 是「站點 CTA 卡片」雜訊，繞過 heading / link / keyword rule。
  //
  // 結構性通則（非站點特判）：
  //   (a) 主文內 <form> = 訂閱 / 搜尋 / 留言表單，純閱讀下一律雜訊
  //   (b) 元素 direct text 命中高特異性 signup / register CTA 慣用語
  // 從 trigger 往上走到「不含主文長 <p>」的最外層卡片容器整塊 hide——主文
  // paragraph 用 <p>，CTA 卡片用 div/span/label/button/form 包裝，<p> 邊界
  // 精確隔開「卡片」與「主文」（cardHasContentParagraph guard 防 walk-up
  // 吃進主文）。
  const NOISE_SIGNUP_CTA_RE = /register\s+as\s+a\s+new\s+user|use\s+\S+\s+more\s+conveniently|what\s+you\s+can\s+do\s+with\s+signing\s+up|sign\s+(in|up)\s+to\s+(read|continue|comment|see|view|unlock|get|join)|create\s+(a\s+)?(free\s+)?account\s+to\s+(read|continue|comment|view|see)/i;
  const NOISE_SIGNUP_CTA_MAX_LEN = 80;
  const NOISE_CARD_CONTENT_P_MIN = 80; // 視為主文 paragraph 的 textContent 長度

  // 卡片是否含主文長 <p>（未 hidden、textContent >= MIN）→ 含則不可 hide（會吃主文）
  //
  // 2026-10-07 review A-13：原本只認 `<p>`。v1.7.76 已把「段落載體不只 <p>」的
  // 教訓做進 wrapperContainsMainContentP（div direct text + WYSIWYG inline-only
  // 段落 div），但本 walk-up 仍用私有的 p-only 判定——X longform / Draft.js /
  // archive.today / cn.nytimes 這類無 `<p>` 站，文內一個 email 輸入框（訂閱框）
  // 就讓 findContentFreeCard 一路爬到 articleEl 的直接子、整個內文容器被 hide
  // （合成頁 Chromium probe 實證：四段 `<div class="para"><span>…</span></div>`
  // 正文 + 一個 `<input type="email">` → `.content` 整塊 hidden）。
  // 修法：保留既有 80 字 `<p>` 門檻（單段即算），再補 div 段落載體（direct
  // text >= 100 或 WYSIWYG 段落 div，判定與 wrapperContainsMainContentP 同源）
  // ——但 div 載體要 **>= 2 段或累計 >= 300** 才算含主文：訂閱卡的 pitch 本身
  // 常就是一段 100+ 字的 direct-text div（chinatalk Substack 實案「Deep coverage
  // of technology, China, US policy, and war. We feature…」150 字），單段 div
  // 不足以證明「這是內文容器」，直接套 wrapperContainsMainContentP 會讓整張
  // 訂閱卡殘留（cleaner-v0.8.102-tail-cta-adslot.spec 抓到）。內文容器的
  // div 段落必然成串，兩段門檻對 X longform / Draft.js 類站零影響。
  // walk-up 邊界另加 hasArticleTitleAnchor（class token 標題錨），與 heading
  // walk-up（findSafeWrapperForHeading）同一組邊界。
  // v2.2.18：三道長度門檻改 CJK 權重（wikiHow 翻譯輪實證：步驟 div 的直屬文字
  // 英文 100+ 字、譯成中文 raw 剩 40–60 → 每層都判「不含主文」，訂閱表單 trigger
  // 一路爬到整個方法區 mf-section-2 整塊 hide。「中文站掉內容先查 raw 長度門檻」
  // 第五例）
  function cardHasContentParagraph(el) {
    if (!el.querySelectorAll) return false;
    for (const p of el.querySelectorAll('p')) {
      if (p.dataset && p.dataset.jreadHidden === '1') continue;
      if (NS.cjkWeightedLen(norm(p.textContent)) >= NOISE_CARD_CONTENT_P_MIN) return true;
    }
    if (isProseParagraphDiv(el)) return true; // wrapper 自身就是一段 WYSIWYG 段落
    let carriers = 0, acc = 0;
    for (const div of el.querySelectorAll('div')) {
      if (div.dataset && div.dataset.jreadHidden === '1') continue;
      const direct = NS.cjkWeightedLen(norm(Array.from(div.childNodes)
        .filter(n => n.nodeType === 3).map(n => n.textContent).join('')));
      let len = 0;
      if (direct >= 100) len = direct;
      else if (isProseParagraphDiv(div)) len = nonAnchorTextLen(div, mainTextLen);
      if (!len) continue;
      carriers += 1;
      acc += len;
      if (carriers >= 2 || acc >= 300) return true;
    }
    return false;
  }

  // canonical 標題（og:title / document.title）推導的**單一資料源**（v1.6.29
  // 合一——歷史上 hideInsideArticleDirectChildLinkBlocks / promoteUniqueTitleH1Into
  // / hideInsideArticleSidebarColumns / wrapperH1IsMainTitle 各自 inline 一份同款
  // 推導，四處 drift 風險）。og:title 優先（normTitle 後非空才算）、否則
  // document.title 去站名。
  // 2026-10-07 review C-6 / A-29：og:title / document.title 的讀取與正規化再上提一層
  // 到 NS.canonicalTitleSources（detector 也吃同一份）；cleaner 的政策＝「og 原
  // 字串優先（刻意不剝尾綴，見 canonicalTitleVariants 註解）、否則 document.title
  // 剝尾綴」。
  function getCanonicalTitleText() {
    if (!(NS && NS.canonicalTitleSources)) return normTitle(document.title || '');
    const s = NS.canonicalTitleSources();
    return s.og || s.docHead;
  }
  // 子樹內是否存在「direct text（僅 text node 子節點串接、不含後代元素文字）
  // strict equals canonical title」的元素——「此區塊是文章標題區」的通用訊號
  // （v1.6.29 合一：原 containsCanonicalTitle / siblingContainsCanonicalTitle /
  // elContainsArticleTitle 三份同款掃描）。canonical 太短（< 5）不比對——短字串
  // strict eq 誤命中面太大。
  const CANONICAL_TITLE_SCAN_SEL = 'a, h1, h2, h3, h4, div, span, p';
  function subtreeHasCanonicalTitleText(el, canonical, sel) {
    // 短 canonical 門檻走 canonicalTitleIsComparable（CJK 權重，review A-28）
    if (!canonicalTitleIsComparable(canonical)) return false;
    if (!el || !el.querySelectorAll) return false;
    for (const n of el.querySelectorAll(sel || CANONICAL_TITLE_SCAN_SEL)) {
      const dt = normTitle(Array.from(n.childNodes)
        .filter(c => c.nodeType === 3).map(c => c.textContent).join(''));
      if (dt && dt === canonical) return true;
    }
    return false;
  }
  function elContainsArticleTitle(el, canonical) {
    if (!el || !el.querySelector) return false;
    if (el.querySelector('h1')) return true;
    // 沿用本函式歷史 selector（不含 h1——上一行已短路處理）
    return subtreeHasCanonicalTitleText(el, canonical, 'a, h2, h3, h4, div, span, p');
  }

  // 從 trigger 往上走，回傳最外層「不含主文長 <p>、不含文章標題」的卡片祖先
  // （仍在 articleEl 內）。trigger 自身就含主文 <p> 或標題 → 回 null（放棄）。
  function findContentFreeCard(triggerEl, articleEl) {
    if (cardHasContentParagraph(triggerEl)) return null;
    const canonical = getCanonicalTitleText();
    if (elContainsArticleTitle(triggerEl, canonical)) return null;
    let candidate = triggerEl;
    let cur = triggerEl;
    while (cur.parentElement && cur.parentElement !== articleEl &&
           articleEl.contains(cur.parentElement)) {
      const pp = cur.parentElement;
      if (cardHasContentParagraph(pp)) break;      // 含主文段落載體 → 不擴
      // v2.5.23：含程式碼區塊 → 不擴。互動範例（react.dev 的 Sandpack）裡有一個
      // 「在 CodeSandbox 開啟」的 <form>，被當訂閱表單的 trigger；外層卡片沒有 <p>，
      // walk-up 一路擴到整個範例，程式碼跟著消失。程式碼與長段落一樣是主文
      if (containsCodeBlock(pp)) break;
      if (elContainsArticleTitle(pp, canonical)) break; // 含文章標題 → 不擴（避免吃 header）
      if (hasArticleTitleAnchor(pp)) break;        // class token 標題錨（review A-13 第二道邊界）
      // v2.5.31：往上擴會把作者＋日期列一起收進來 → 不擴。上報實證：標題下的
      // `.publish` 同時包著作者／日期（`.publish-text`）與站方「AI 新聞關鍵字詞查詢」
      // 輸入框（v2.5.26 isFreeTextEntryInput 的 trigger），卡片一路擴到 `.publish`，
      // 作者與日期跟著不見。只在「這一層新收進來的分支」帶作者列時才停（cur 自己就
      // 是作者列的情況不在此列，維持原判斷）
      if (cardWalkSwallowsByline(cur, pp)) break;
      // v3.17.4（review 2026-12-03 A2-01）：往上擴會把資料表一起收進來 → 不擴。v2.5.26 把
      // trigger 放寬成任何單行文字輸入（含 type=search）之後，表格上方的篩選／搜尋框
      //（`div > div.filter > input[type=search]` 加 `<table>`，外殼沒有 <p>）會讓卡片擴到
      // 整個外殼、表格跟著消失。只看「這一層新收進來的分支」：表單自己用 <table> 排版
      //（輸入框在表格裡，表格在 cur 這一支）不受影響
      if (cardWalkSwallowsDataTable(cur, pp)) break;
      candidate = pp;
      cur = pp;
    }
    return candidate;
  }

  // pp 的其他子分支（cur 以外）有沒有作者／日期列。只認結構訊號：看得到的 <time>、
  // 作者頁連結、短文字裡的日期字樣。**不認「By …」開頭這類文字前綴**——訂閱卡的
  // 免責聲明「By subscribing, you agree to …」會命中（chinatalk 語料庫實證：卡片擴到
  // 一半就停，招攬標題與說明文字留下）
  const CARD_BYLINE_DATE_RE = new RegExp(BYLINE_DATE_TEXT_RE.source, 'i');
  function cardWalkSwallowsByline(cur, pp) {
    for (const sib of pp.children) {
      if (sib === cur) continue;
      if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
      if (EXPAND_SKIP_TAGS.test(sib.tagName)) continue;
      for (const t of sib.querySelectorAll('time')) {
        if (orphanLabelIsRendered(t)) return true;
      }
      const text = norm(visibleRenderedText(sib));
      if (!text || text.length > BYLINE_MAX_TEXT_LEN) continue;
      if (CARD_BYLINE_DATE_RE.test(foldZhVariants(text))) return true;
      if (clusterContainsAuthorProfileLink(sib, true)) return true;
    }
    return false;
  }

  function cardWalkSwallowsDataTable(cur, pp) {
    for (const sib of pp.children) {
      if (sib === cur) continue;
      if (sib.dataset && sib.dataset.jreadHidden === '1') continue;
      if (containsDataTable(sib)) return true;
    }
    return false;
  }

  function hideNoiseCardFromTrigger(trigger, articleEl, hidden) {
    const card = findContentFreeCard(trigger, articleEl);
    if (!card || card === articleEl || (card.contains && card.contains(articleEl))) return;
    if (card.dataset && card.dataset.jreadHidden === '1') return;
    if (isInPreserved(card)) return;
    hide(card, hidden);
  }

  // v1.7.64：trigger 自身已被別條規則 hide **不是**跳過的理由——本規則要處理的
  // 是「trigger 外面那張卡片」（招攬標題 + 殼），與 trigger 自己被誰 hide 無關。
  // raptitude.com 實證：ConvertKit 訂閱表單的 <form> 先被 all-interactive 規則
  // hide，本規則的 alreadyHidden 早退就整條不跑，留下孤兒招攬標題「If you liked
  // this post, get Raptitude sent to you.」+ 空殼卡在文末。重複執行由
  // hideNoiseCardFromTrigger 內既有的 card 已 hidden guard 擋掉，不會多做工。
  //
  // 2026-10-07 review 批 7（清單外觀察，Guardian 文內 newsletter 訂閱卡 268px 殘留；
  // 真站 probe）：卡片是 `<figure> > … > <aside aria-label="newsletter promotion">`
  // 內含 `<form>` + `input[type=email]` + 97 字招攬描述 `<p>`。兩道既有 guard
  // 疊加讓它整張漏網：(1) trigger 在 `<figure>` 內 → `isInPreserved` 直接跳過
  // （PRESERVE_SEL 把 figure 一律當內容圖）；(2) 就算不跳，walk-up 也停在含
  // 97 字 `<p>` 的 aside 那層（NOISE_CARD_CONTENT_P_MIN = 80 的主文段落保護）。
  // 結構通則：**含 email 輸入框的 `<aside>` / `<figure>` 短殼**（整殼文字
  // <= SIGNUP_SHELL_MAX_TEXT、不含 h1 / 文章標題）就是訂閱卡——aside 是 HTML
  // 語意上的非主文附屬內容，內容 figure 不會裝 email 輸入框；殼內的長 `<p>`
  // 是招攬文案不是主文。取最外層符合的殼整塊 hide（Guardian 取到 figure，連
  // 上下分隔線與 a11y skip 段一起收）。文字上限用 raw 長度：這是「別把大殼
  // 當卡片」的上限，CJK 用 raw 只會更保守（少清），不需加權。
  const SIGNUP_SHELL_MAX_TEXT = 400;
  function isEmailInput(input) {
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    const marker = (input.name || '') + ' ' + (input.id || '') + ' ' +
      (input.getAttribute('placeholder') || '');
    return type === 'email' || (type === 'text' && /mail/i.test(marker));
  }
  // v2.5.26：單行文字輸入框（type 省略 / text / search / url / tel）。checkbox、radio、
  // range（互動圖表的滑桿）、hidden、file、按鈕型都不算；textarea 也不算（線上程式碼
  // 編輯器用 textarea 當輸入代理，外層是內容）。唯讀 / 停用的、程式碼或可編輯區塊裡的不算。
  function isFreeTextEntryInput(input) {
    if (!input || input.tagName !== 'INPUT') return false;
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (!/^(?:text|search|url|tel)$/.test(type)) return false;
    if (input.readOnly || input.disabled) return false;
    if (input.closest && input.closest('pre, code, [contenteditable="true"]')) return false;
    return true;
  }
  function findSignupSemanticShell(trigger, articleEl) {
    let shell = null;
    const canonical = getCanonicalTitleText();
    for (let p = trigger.parentElement; p && p !== articleEl && articleEl.contains(p);
         p = p.parentElement) {
      if (p.tagName !== 'ASIDE' && p.tagName !== 'FIGURE') continue;
      if (norm(p.textContent || '').length > SIGNUP_SHELL_MAX_TEXT) break;
      if (elContainsArticleTitle(p, canonical)) break;
      shell = p;
    }
    return shell;
  }
  function hideSignupSemanticShell(emailInput, articleEl, hidden) {
    const shell = findSignupSemanticShell(emailInput, articleEl);
    if (!shell) return false;
    if (!(shell.dataset && shell.dataset.jreadHidden === '1')) hide(shell, hidden);
    return true;
  }

  function hideInsideArticleSubscribeForms(articleEl, hidden, scope) {
    for (const input of scopedQueryAll(scope, articleEl, 'input')) {
      if (isEmailInput(input)) hideSignupSemanticShell(input, articleEl, hidden);
    }
    for (const form of scopedQueryAll(scope, articleEl, 'form')) {
      if (isInPreserved(form)) continue;
      hideNoiseCardFromTrigger(form, articleEl, hidden);
    }
    // v1.7.13（gvm 城市學實證）：訂閱表單不一定包 <form>——站方用裸 div 包
    // email 輸入框 + 送出按鈕（.emailTitle > .big-form > input#email，無任何
    // form tag → 上方規則掃不到；按鈕被 all-buttons 規則清掉後留下「請訂閱…」
    // pitch 文字 + 孤兒輸入框）。結構性通則：主文散文流不會出現 email 輸入框
    // ——type=email，或 type=text 且 name / id / placeholder 帶 mail token，
    // 即為訂閱 / 註冊表單的通用訊號。命中後走同一條 findContentFreeCard 往上
    // 找不含主文長 p 的卡片整塊 hide（含主文保護與 form 規則共用、不另設）。
    for (const input of scopedQueryAll(scope, articleEl, 'input')) {
      if (input.closest('form')) continue; // 有 form 包裝的已由上方規則處理
      if (isInPreserved(input)) continue;
      // 同上：input 自身已被別條規則 hide 不影響「外層卡片要不要收」
      // v2.5.26：不只 email——任何單行文字輸入框都算（isFreeTextEntryInput）。wikiHow
      // 「Submit a Tip」（input[placeholder="Your tip here"]＋說明＋送出鈕）與問答的搜尋框
      // 都是裸 div 包文字輸入框的投稿 / 查詢入口；閱讀模式下輸入框沒有用途，按鈕被清掉後
      // 只剩標題與說明文字。走同一條 findContentFreeCard（含主文段落、程式碼區塊、文章
      // 標題就不擴），所以清到的是「輸入框那張小卡」，不會帶走同區塊的內文
      if (!isEmailInput(input) && !isFreeTextEntryInput(input)) continue;
      hideNoiseCardFromTrigger(input, articleEl, hidden);
    }
  }

  // v2.5.29：註冊／登入入口連結對（qiita 翻譯後實證，Jimmy 2026-11-19 回報「翻譯後才露出
  // 文末註冊框」）。上面的 NOISE_SIGNUP_CTA_RE 只認英文招攬句，翻譯後整張卡的文字都變了、
  // 連結文字「Sign up」也變成「註冊」，文字規則全部失效。翻譯不會改的是連結的去向：
  // 一列**只由連結組成**的按鈕列，裡面同時有「註冊路徑」與「登入路徑」的同站連結
  // （路徑最後一段就是 signup / register / join 與 login / signin，前面最多一段前綴）。
  // 內文提到登入頁的句子，連結在段落裡、旁邊有字，不是只由連結組成的列；文件站
  // 「/docs/auth/login」這種教學頁路徑不只一段前綴，也不算。命中後走同一條
  // findContentFreeCard（含主文長段落、程式碼、文章標題就不擴）。
  const AUTH_SIGNUP_PATH_RE = /^(?:\/[\w-]{1,20})?\/(?:sign[-_]?up|register|registration|join)\/?$/i;
  const AUTH_LOGIN_PATH_RE = /^(?:\/[\w-]{1,20})?\/(?:log[-_]?in|sign[-_]?in)\/?$/i;
  const AUTH_LINK_ROW_MAX_LINKS = 4;
  function authEntryLinkKind(a) {
    if (!a || a.tagName !== 'A' || !a.hasAttribute('href')) return '';
    let u;
    try { u = new URL(a.getAttribute('href'), location.href); } catch (_) { return ''; }
    if (u.origin !== location.origin) return '';
    if (AUTH_SIGNUP_PATH_RE.test(u.pathname)) return 'signup';
    if (AUTH_LOGIN_PATH_RE.test(u.pathname)) return 'login';
    return '';
  }
  // row 是否為「只由連結組成、同時含註冊與登入入口」的按鈕列
  function isAuthEntryLinkRow(row) {
    if (!row || !row.children || row.children.length < 2) return false;
    if (/^(P|LI|UL|OL|NAV|TD|TH|H[1-6])$/.test(row.tagName)) return false;
    const links = row.querySelectorAll('a[href]');
    if (links.length < 2 || links.length > AUTH_LINK_ROW_MAX_LINKS) return false;
    let signup = false, login = false, linkText = 0;
    for (const a of links) {
      const kind = authEntryLinkKind(a);
      if (kind === 'signup') signup = true;
      else if (kind === 'login') login = true;
      linkText += (a.textContent || "").replace(/\s+/g, "").length;
    }
    if (!signup || !login) return false;
    // 列裡除了連結沒有別的字（連結之間的空白不算）
    return (row.textContent || "").replace(/\s+/g, "").length - linkText <= 0;
  }
  function hideInsideArticleSignupCtaCards(articleEl, hidden, scope) {
    const seenRows = new Set();
    for (const a of scopedQueryAll(scope, articleEl, 'a[href]')) {
      if (authEntryLinkKind(a) !== 'signup') continue;
      const row = a.parentElement;
      if (!row || row === articleEl || seenRows.has(row) || !articleEl.contains(row)) continue;
      seenRows.add(row);
      if (isInPreserved(row)) continue;
      if (!isAuthEntryLinkRow(row)) continue;
      hideNoiseCardFromTrigger(row, articleEl, hidden);
    }
    for (const el of scopedQueryAll(scope, articleEl, 'p, div, span, h1, h2, h3, h4, h5, h6')) {
      if (isInPreserved(el)) continue;
      if (el.dataset && el.dataset.jreadHidden === '1') continue;
      const direct = Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent).join('');
      const text = norm(direct);
      if (!text || text.length > NOISE_SIGNUP_CTA_MAX_LEN) continue;
      if (!NOISE_SIGNUP_CTA_RE.test(text)) continue;
      hideNoiseCardFromTrigger(el, articleEl, hidden);
    }
  }

  // ---- 主文內「整塊就是一個多行連結」的 banner / 招攬 CTA（v0.8.118 eet-china）----
  // 結構特徵（非站點特判、翻譯無關）：一個 <a> 同時滿足
  //   1) 是 block-level standalone anchor——不在 p / li / heading / figcaption /
  //      blockquote / 表格 / dl 等行內文脈內（prose 連結都嵌在段落裡，不會是
  //      內容容器的 block 子節點）
  //   2) 自身含 <br> 子節點——多行 banner 排版（prose 連結不用 <br> 斷行）
  //   3) 不含 content <img>——排除 figure / hero 圖片連結
  // → 整個 anchor 是站方塞進主文流的招攬 banner。
  //
  // eet-china 實案：文末「【6场直播，玩转瑞萨RA MCU开发实战】一键报名六场…」
  // 整塊就是**一個** <a>（href 指 mbb.eet-china.com/member.php 會員頁），內含
  // <strong> 標題 + 4×<br> 的 CTA 文字共 173 chars。173 > NOISE_LINK_TEXT_MAX_LEN
  // (60) 逃過 link-text 規則、「一键报名」無「立即/点击」前綴逃過 STRICT_RE、
  // 單一 anchor 逃過 link-only block（需 >= 2 anchor）。其 CTA 文字翻譯後改變、
  // 純文字規則失準（Jimmy 回報「翻譯後尾巴才出現」），但「standalone <a> 內含
  // <br>」的結構訊號不受翻譯影響——對應 v0.8.47「URL / 結構訊號優於文字比對」。
  const BANNER_LINK_PROSE_CONTEXT_SEL = 'p, li, h1, h2, h3, h4, h5, h6, figcaption, blockquote, td, th, dt, dd';
  function hideInsideArticleBannerLinks(articleEl, hidden) {
    for (const a of articleEl.querySelectorAll('a')) {
      if (isInPreserved(a)) continue;
      if (a.dataset && a.dataset.jreadHidden === '1') continue;
      if (a.closest(BANNER_LINK_PROSE_CONTEXT_SEL)) continue;   // prose 內嵌連結 skip
      if (!a.querySelector('br')) continue;                      // 非多行 banner 排版 skip
      if (a.querySelector('img')) continue;                      // 圖片 / hero 連結 skip
      if (norm(a.textContent).length < 30) continue;             // 過短多行連結 skip（保守）
      hideNoiseCardFromTrigger(a, articleEl, hidden);
    }
  }

  // ---- Reader mode 下凍結主文祖先鏈：攔截 dynamic append ----------------
  // 場景：infinite-scroll 站點（news.ltn.com.tw 自由時報 popIn Discovery /
  // 相似 CMS）、延遲 lazy-load 側邊欄、動態 inject 的廣告 / 推薦列表。
  // cleaner.clean() 是 one-shot snapshot——只 hide 當下存在的節點。reader
  // mode 下若使用者捲動觸發新內容 append（例如 popIn template clone 塞新篇
  // 到主文 parent），新節點沒經過 cleaner 流程 → 混入使用者視野。
  //
  // 通則（非站點特判）：reader mode 的不變量是「進入當下的 DOM snapshot 凍
  // 結」，主文祖先鏈（articleEl.parentElement → ... → body）上任何新 append
  // 的節點都是雜訊（真正的主文不會在 reader mode 途中突然擴張）。用
  // MutationObserver 觀察每一層祖先的 childList，新 addedNodes 直接
  // remove。restore 時 disconnect；dynamic 節點不還原（使用者退出 reader
  // mode 重捲會觸發 site 自己的 lazy-load 邏輯重新 inject）。
  //
  // 為何 remove 而非 hide：popIn 從 cleaner 已經 hide 過的 .template 元素
  // clone 時，新節點繼承舊 `data-jread-hidden="1"` attribute，cleaner.hide
  // 的 early-return 會 skip；且 popIn 之後會主動設 display:block 覆蓋任何
  // inline `display: none`。直接 remove 最徹底、最小狀態管理、不跟 popIn
  // 搶 style property。
  let activeObserver = null;

  // articleEl 內部動態 inject 的檢查：只對命中「雜訊特徵」的 node hide，
  // 不動 legit 主文 update（SPA 段落追加 / typo 修正 / lazy 圖片 load）。
  // 雜訊特徵判定：
  //   - class/id 命中 NOISE_KEYWORD_RE（CMS 命名慣例）
  //   - 含 h2/h3/h4 文字命中 NOISE_HEADING_TEXT_RE（跨站 section 標題慣用語）
  // 2026-10-07 review A-09：動態側以 addedNode 為 scope 重跑的靜態規則表。歷史上
  // v0.8.22 / v0.8.36 / v1.6.24 / v1.7.41 四輪都在補「動態漏同步靜態」的 drift，
  // 機制沒變——checkDynamicNoise 是手抄清單，每加一條靜態規則都要人工決定要不要
  // 鏡像。這張表讓規則函式本身成為單一資料源：函式接受 scope、靜態 clean() 以
  // articleEl 跑、動態以 addedNode 跑，guard（preserved / 已 hidden / 主文保護 /
  // 媒體白名單 / 內容圖豁免）自然共用。順序沿 clean() 的相對順序。
  // 納入準則：規則只看「候選元素自身 + 近祖先」、不依賴 article 整體位置（文末 /
  // 文首類規則不納入——addedNode 的 scope 看不出它在文章的哪裡）。
  // forcing：review-1007-b4-dynamic-scoped-rules.spec（表內每條必須接受 scope 且
  // 候選掃描走 scopedQueryAll；clean() 仍以兩個參數呼叫 = 靜態等價）。
  const DYNAMIC_SCOPED_RULES = [
    hideInsideArticleByThirdPartyAds,
    hideInsideArticleThirdPartyIframes,
    hideInsideArticleByLinkText,
    hideInsideArticleByInlineAdText,
    hideInsideArticleCTAParagraphs,
    hideInsideArticleSubscribeForms,
    hideInsideArticleSignupCtaCards,
    hideInsideArticleJsLinks,
    hideInsideArticleIconOnlyLinks,
    hideSponsoredLinkWidgets,
    hideInsideArticleLabeledLinkLists,
  ];
  function runDynamicScopedRules(articleEl, node, hiddenList) {
    for (const rule of DYNAMIC_SCOPED_RULES) {
      try { rule(articleEl, hiddenList, node); } catch (err) {
        try { console.warn('[JRead] 動態 scoped rule 失敗，跳過：', rule && rule.name, err); } catch (_) { /* noop */ }
      }
    }
  }

  function checkDynamicNoise(articleEl, node, hiddenList) {
    if (isInPreserved(node)) return;
    // v0.8.112：lazy 注入 / clean 後才現形的「次要全文 <aside>」（無限捲動下一篇
    // 文章 / 嵌入的完整文章）——判定與 hide 收斂到 asideIsSecondaryArticleBlock
    // （靜態 sweep 與動態 observer 單一資料源）。node 自身 / 其內 / 其祖先命中即整塊
    // hide（祖先補查涵蓋「先空殼後 hydrate」時序）。命中即停（observer 每次處理一
    // 個 node）。
    if (asideIsSecondaryArticleBlock(node, articleEl)) { hide(node, hiddenList); return; }
    // v1.7.41（C5）：迴圈掃完所有 aside 再 return（舊版掃到第一個命中就 return，
    // 同批注入含多個 aside / 其他雜訊時全跳過）；且「有 hide 才 return」——
    // 什麼都沒 hide 就落下去讓後續分支處理同批的其他雜訊型態。
    if (node.querySelectorAll) {
      let hidAside = false;
      for (const a of node.querySelectorAll('aside')) {
        if (asideIsSecondaryArticleBlock(a, articleEl)) { hide(a, hiddenList); hidAside = true; }
      }
      if (hidAside) return;
    }
    if (node.closest) {
      const ancAside = node.closest('aside');
      if (ancAside && asideIsSecondaryArticleBlock(ancAside, articleEl)) { hide(ancAside, hiddenList); return; }
    }
    // v0.8.140：JS 影片播放器函式庫晚 init（iOS 上 JWPlayer 在 clean() 之後才
    // 實例化，`.jwplayer` 此刻才出現）——observer subtree 捕捉到新增的 `.jwplayer`
    // 即從注入點 hide 整個 widget wrapper（與靜態 hideInsideArticleVideoPlayerWidgets
    // 共用 hideVideoPlayerWidgetFrom）。node 自身 / 其內任一 `.jwplayer` 都查。
    // v1.7.41（C5）：「有 hide 才 return」——guard 擋下（例如 wrapper 誤含主文段落）
    // 時舊版仍 return，同批 addedNode 的 keyword container / button / heading 全
    // 漏清（React / Shinkansen 整棵 wrapper re-append 場景）。以下 recommendation /
    // Substack 分支同款修法。
    // v3.29.3：晚掛上的自訂播放器（進閱讀模式後站方才把 <video> 放進佔位殼）補原生
    // 控制列——與靜態 giveClickToPlayVideosControls 共用同一支；不 return，同批的按鈕
    // 照常往下清
    if (node.tagName === 'VIDEO') giveClickToPlayVideoControls(node, hiddenList, articleEl);
    else if (node.querySelectorAll) {
      for (const v of node.querySelectorAll('video')) giveClickToPlayVideoControls(v, hiddenList, articleEl);
    }
    if (node.matches && node.matches(VIDEO_PLAYER_WIDGET_ROOT_SEL)) {
      if (hideVideoPlayerWidgetFrom(node, articleEl, hiddenList)) return;
    }
    if (node.querySelector && node.querySelector(VIDEO_PLAYER_WIDGET_ROOT_SEL)) {
      let hidJw = false;
      for (const jw of node.querySelectorAll(VIDEO_PLAYER_WIDGET_ROOT_SEL)) {
        if (hideVideoPlayerWidgetFrom(jw, articleEl, hiddenList)) hidJw = true;
      }
      if (hidJw) return;
    }
    // Substack recommendation footer lazy 注入兜底（與靜態 hideRecommendationWidgets
    // 單一資料源）——React 端常在 clean() 之後才 render 文末推薦卡，class 是 hash、
    // 唯有 data-testid="recommendation-footer" 可命中。node 自身 / 其內任一 testid
    // 都查（涵蓋「先空殼後 hydrate」時序）。
    if (node.matches && node.matches(RECOMMENDATION_WIDGET_SEL)) {
      if (hideRecommendationWidgetFrom(node, articleEl, hiddenList)) return;
    }
    if (node.querySelector && node.querySelector(RECOMMENDATION_WIDGET_SEL)) {
      let hidRec = false;
      for (const el of node.querySelectorAll(RECOMMENDATION_WIDGET_SEL)) {
        if (hideRecommendationWidgetFrom(el, articleEl, hiddenList)) hidRec = true;
      }
      if (hidRec) return;
    }
    // Substack 平台 widget（reaction bar / digest 推薦卡 / 分享 CTA 說明）lazy 注入
    // 兜底（與靜態 hideSubstackPlatformNoise 單一資料源）——React 端常在 clean() 之後
    // 才 hydrate 文末推薦卡與讚數列。node 自身 / 其內任一都查。
    if (node.matches && node.matches(SUBSTACK_PLATFORM_NOISE_SEL)) {
      if (hideSubstackPlatformNoiseFrom(node, articleEl, hiddenList)) return;
    }
    if (node.querySelector && node.querySelector(SUBSTACK_PLATFORM_NOISE_SEL)) {
      let hidSub = false;
      for (const el of node.querySelectorAll(SUBSTACK_PLATFORM_NOISE_SEL)) {
        if (hideSubstackPlatformNoiseFrom(el, articleEl, hiddenList)) hidSub = true;
      }
      if (hidSub) return;
    }
    // Substack reaction bar（文末「N Likes / N Restacks」）lazy 注入兜底——
    // 與靜態 hideInsideArticleReactionBars 共用 isReactionCountBar。React 端
    // 常在 clean() 之後才 hydrate 讚數列；node 自身 / 其內任一 bar 都查。
    if (articleEl.contains(node) && !isInPreserved(node) &&
        !(node.dataset && node.dataset.jreadHidden === '1') && isReactionCountBar(node)) {
      hide(node, hiddenList); return;
    }
    if (node.querySelector && articleEl.contains(node)) {
      for (const el of node.querySelectorAll('div, section, aside, footer, ul, ol')) {
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        if (el.closest('[data-jread-hidden="1"]')) continue;
        if (isInPreserved(el)) continue;
        if (isReactionCountBar(el)) hide(el, hiddenList);
      }
    }
    // 互動 widget custom element（reaction / comment / vote）lazy 注入兜底——與靜態
    // hideInsideArticleWidgetCustomElements 共用 customElementIsInteractiveWidget。
    // Fox News `<hedgehog-reactions>` 常在 clean() 之後才 hydrate；node 自身 / 其內
    // 任一互動 widget custom element 都查。命中即停。
    if (articleEl.contains(node) && !isInPreserved(node) &&
        !(node.dataset && node.dataset.jreadHidden === '1') && customElementIsInteractiveWidget(node)) {
      hide(node, hiddenList); collapseHiddenWidgetWrapper(node, articleEl, hiddenList); return;
    }
    if (node.querySelectorAll && articleEl.contains(node)) {
      for (const el of node.querySelectorAll('*')) {
        // v1.7.44 E7 效能：hyphenated tag 先篩（customElementIsInteractiveWidget
        // 的第一道 gate 提前到迴圈）——React 整棵 wrapper re-append 時 addedNode
        // 子樹可達數千節點，非 custom element（絕大多數）直接略過，省下逐元素
        // closest + isInPreserved 的 O(depth) 慢檢查
        if (el.localName.indexOf('-') < 0) continue;
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        if (el.closest('[data-jread-hidden="1"]')) continue;
        if (isInPreserved(el)) continue;
        if (customElementIsInteractiveWidget(el)) { hide(el, hiddenList); collapseHiddenWidgetWrapper(el, articleEl, hiddenList); }
      }
    }
    // taxonomy / tag-chip 列 lazy 注入兜底（與靜態 hideInsideArticleHashtagClusters
    // 單一資料源）——NYT `.bottom-of-article` 文末「See more on: <a>topic</a>…」
    // 常在捲到文末才 lazy render，clean() 已跑完、靜態 sweep 漏接（Jimmy 2026-07-02
    // NYT 實測）。node 自身 / 其內任一 p/div cluster 都查。命中即停。
    if (articleEl.contains(node)) {
      if (node.matches && node.matches('p, div, ul, ol') && hashtagClusterHideTarget(node, articleEl)) {
        hide(node, hiddenList); return;
      }
      if (node.querySelectorAll) {
        for (const el of node.querySelectorAll('p, div, ul, ol')) {
          if (el.dataset && el.dataset.jreadHidden === '1') continue;
          if (el.closest('[data-jread-hidden="1"]')) continue;
          if (hashtagClusterHideTarget(el, articleEl)) hide(el, hiddenList);
        }
      }
    }
    // 雜訊 class/id 直接 hide 整個 node。
    // v0.8.36（B2）：補上與靜態 hideInsideArticleByKeyword 同一組主文保護
    // （keywordWrapperIsProtected：H1 guard + 主文 wrapper guard）——Shinkansen
    // 翻譯重建 / React reconciliation 把 class 含 paywall/share 等 token 的
    // 主文 wrapper re-append 時，舊版動態 path 零 guard 直接 hide 整篇主文。
    // 被保護的 wrapper 不 return：落下去掃內部 button / a（與靜態行為一致——
    // 靜態 path 的 wrapper 豁免後內部雜訊由 button / link rule 各自處理）。
    if (shouldHideByKeyword(node)) {
      if (node.dataset && node.dataset.jreadHidden === '1') return;
      if (!keywordWrapperIsProtected(node, articleEl)) {
        hide(node, hiddenList);
        return;
      }
    }
    // v1.7.26 NYT 實測：keyword container 也要掃 addedNode 的**子孫**——NYT 文末
    // lazy 注入的「Explore Our Coverage of X」連結包（SECTION class 含 printHide
    // strong token）包在無 class 外層 DIV 內注入，上面的自身檢查 miss。與靜態
    // hideKeywordContainers 單一資料源（含 keywordWrapperIsProtected 全套 guard）。
    if (node.querySelectorAll && articleEl.contains(node)) {
      // review A-22：候選集合與靜態側同一份（CONTAINER_SEL + custom element 子孫）
      hideKeywordContainers(articleEl, hiddenList,
        keywordScanCandidates(node.querySelectorAll(CONTAINER_SEL), node.querySelectorAll('*')));
    }
    // **所有** interactive button 一律 hide（Jimmy 要求：reader mode 下
    // 任何按鈕都不需要）。delayed lazy-inject 的按鈕走這條。
    // v0.8.36（B2）：補媒體 button 豁免（與靜態 hideInsideArticleAllButtons
    // 同源）——lazy 注入的 Medium click-to-zoom 圖片 wrapper（div role=button
    // 包主文圖）舊版會連圖一起消失。
    if (node.matches && node.matches(INTERACTIVE_BTN_SEL)) {
      if (node.dataset && node.dataset.jreadHidden === '1') return;
      // v0.8.48：byline 作者名 chip 豁免與靜態 path 同步（isBylineNameChip）
      if (!buttonWrapsContentMedia(node) && !isBylineNameChip(node) &&
          !isEmbedPlaceholderPlayButton(node) && !keepButtonAsText(node, hiddenList)) {
        hide(node, hiddenList);
        return;
      }
    }
    // 遞迴檢查 node 內的 button / a / role=button——new node 可能是包了
    // 雜訊的 wrapper，其內部的 button/a 才帶 class keyword。udn LINE
    // 分享按鈕是 reader mode toggle 後約 3s lazy-inject 的 `<a class=
    // "btn-social--line">`，包在某個 wrapper div 內、wrapper 自己 class
    // 沒命中 keyword，但內部 a 命中——要遞迴檢查。
    //
    // v0.7.144：原本 button + a/button 兩條 querySelectorAll 跑兩次，合併
    // 成單一 selector（a + button + role + input button 系列）+ 依 tagName /
    // role 派發。SPA 站 reader mode 期每秒數十次 mutation、每次 addedNode 跑
    // 多次 selector cost 累積。
    if (node.querySelectorAll) {
      const allInteractive = node.querySelectorAll('a, ' + INTERACTIVE_BTN_SEL);
      for (const el of allInteractive) {
        if (el.dataset && el.dataset.jreadHidden === '1') continue;
        // v1.6.24：keyword <a> 補 isInPreserved（與靜態 keyword path 同源）——
        // figure/figcaption 內 lazy 注入、class 帶 keyword 的 <a> 靜態保留、
        // 動態不該砍。button 系列不套（硬教訓九：interactive button 無條件清，
        // 靜態 hideInsideArticleAllButtons 同樣不看 preserved）。
        // v2.5.28：用連結做成的按鈕（a[role="button"] / a[type="button"]）走按鈕分支，
        // 與靜態 hideInsideArticleAllButtons 同一份判定（原本動態側一律當一般連結）
        const isPlainAnchor = el.tagName === 'A' && !el.matches(INTERACTIVE_BTN_SEL);
        if (isPlainAnchor && isInPreserved(el)) continue;
        // strict CTA（立即報名 等）：delayed lazy-inject 的活動 / 課程推廣
        // banner（class 無語意 keyword、a / button text 才是訊號）整塊清。
        // 放在 a / button 派發之前——對 a 也要走（btn-only2 類 class 不命中
        // keyword、但 text「立即報名」是強訊號）。
        if (isStrictCtaLink(el, foldZhVariants(norm(el.textContent)))) {
          if (hideStrictCtaPromoBlock(el, articleEl, hiddenList)) continue;
        }
        // a tag：必須 class 命中 noise keyword 才 hide（連結是主文引用一部分）。
        // v0.8.36（B2）：補 lightbox / lazy 內容圖豁免（與靜態 keyword <a>
        // path / icon-only rule 共用 anchorIsContentImageLink）。
        if (isPlainAnchor) {
          // v0.8.112：strong keyword 命中時不套內容圖豁免（與靜態 keyword path 同源——
          // 圖片式廣告 banner related-block 等）。
          if (shouldHideByKeyword(el) && (!anchorIsContentImageLink(el) || shouldHideByStrongKeyword(el))) hide(el, hiddenList);
          continue;
        }
        // button / role=button / input button 系列：一律 hide
        // （硬教訓九：reader mode 純閱讀下所有 interactive button 一律清）。
        // v0.8.36（B2）：例外 = 媒體 button（與靜態 rule 同源豁免）。
        // v0.8.48：例外 + byline 作者名 chip（isBylineNameChip，同源）。
        if (!buttonWrapsContentMedia(el) && !isBylineNameChip(el) &&
            !isEmbedPlaceholderPlayButton(el) && !keepButtonAsText(el, hiddenList)) hide(el, hiddenList);
      }
    }
    // 2026-10-07 review A-09：靜態規則以 node 為 scope 重跑（第三方廣告 selector /
    // 非白名單 iframe / 一般 link-text / inline 廣告字 / CTA 段落 / 訂閱表單 /
    // 註冊招攬卡 / js-link / icon-only）。放在 button / keyword 掃描之後、heading
    // 掃描之前——heading 分支命中會 return，不能讓它短路掉這張表。node 自身被
    // 整個藏掉就不必再掃 heading。
    if (articleEl.contains(node)) {
      runDynamicScopedRules(articleEl, node, hiddenList);
      if (node.dataset && node.dataset.jreadHidden === '1') return;
    }
    // heading text 命中：跟 hideInsideArticleByHeadingText 同邏輯
    // （v0.7.31 cnyes lazy-inject 修法）：原本只掃 h2-h4 + closest section/
    // aside、沒同步 v0.7.28 的 p/div/span 擴展 + walk-up fallback——對 cnyes
    // 這種 reader mode toggle 後 lazy-inject「討論區」widget（h3 結構、無
    // section 祖先、整篇主文+widget 同一 ARTICLE wrapper）漏網。
    // v1.6.24：補齊與靜態側（hideInsideArticleByHeadingText）的 drift——靜態掃
    // h5/h6（v0.8.4 roomie H5 CTA）與 strong/em/b（v0.7.190 upmedia「（延伸閱讀）」），
    // 動態舊版漏列，lazy 注入的同款雜訊接不到。strong/em/b 在 h2-h4 內跳過
    //（semantic heading 已是候選、避免 direct text 過短繞過 max_len guard，
    // 與靜態 filter 同款）。
    const DYN_TITLE_TAG_SEL = 'h2, h3, h4, h5, h6, p, div, span, strong, em, b';
    const candidates = [];
    if (node.matches && node.matches(DYN_TITLE_TAG_SEL)) candidates.push(node);
    if (node.querySelectorAll) {
      // v0.8.36（B7）：不可用 spread——SPA hydration 一次 re-append 超大 root
      // wrapper 時 NodeList 可達數萬，spread 進引數超過引擎上限丟 RangeError、
      // 整個 MutationObserver callback 中斷、該批其他 addedNodes 漏處理。
      for (const el of node.querySelectorAll(DYN_TITLE_TAG_SEL)) candidates.push(el);
    }
    for (const h of candidates) {
      const tagUp = h.tagName.toUpperCase();
      if ((tagUp === 'STRONG' || tagUp === 'EM' || tagUp === 'B') &&
          h.closest && h.closest('h2, h3, h4')) continue;
      const isHeading = /^H[23456]$/.test(h.tagName);
      // v0.8.45：與靜態側同步用 normHeading（剝尾隨標點），見 normHeading 註解
      const text = isHeading
        ? normHeading(h.textContent)
        : normHeading(Array.from(h.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join(''));
      if (!text) continue;
      // 贊助 / 商業推薦 widget lazy 注入兜底（與靜態 hideSponsoredPartnershipWidgets
      // 單一資料源）——heading 含贊助標記即整塊 walk-up hide。必須放在下面 dynHit
      // 門檻**之前**：贊助標記不在 NOISE_HEADING_TEXT_RE / EXT 內，否則被 continue
      // 濾掉（autocar heycar carousel client 端晚注入實案）。
      if (text.length <= SPONSOR_WIDGET_HEADING_MAX_LEN && SPONSOR_WIDGET_HEADING_RE.test(text) &&
          !isInPreserved(h) && !h.closest('button')) {
        if (hideSponsorWidgetFromHeading(h, articleEl, hiddenList)) return;
      }
      const dynFoldedText = foldZhVariants(text);
      const dynHitBase = text.length <= NOISE_HEADING_MAX_LEN && NOISE_HEADING_TEXT_RE.test(dynFoldedText);
      const dynHitExt = text.length <= NOISE_HEADING_MAX_LEN_EXT && NOISE_HEADING_TEXT_EXT_RE.test(dynFoldedText);
      if (!dynHitBase && !dynHitExt) continue;
      // v1.7.76：URL 形態文字不是 heading（與靜態 path 單一資料源）
      if (isUrlLikeText(text)) continue;
      if (isInPreserved(h)) continue;
      // v0.7.140：同 hideInsideArticleByHeadingText——button 內 element 不該
      // 觸發 heading rule（CTA word 撞 heading keyword 是結構性 false positive）。
      if (h.closest('button')) continue;
      // 行內強調 ≠ section heading（v0.8.169，與靜態 path 單一資料源）
      if (isInlineEmphasisInProse(h)) continue;
      // v0.8.107：dynamic 注入的 Community Q&A widget 走 dedicated 整塊清（與靜態
      // hideCommunityQaWidget 同源）——generic resolveHeadingNoiseTarget 對 Q&A
      // 只 hide 得掉標題框（累計短問答 >= 300 誤觸主文保護，見 hideCommunityQaWidget
      // 註解）。命中即停。
      if (isHeading && /community\s+q\s*&\s*a/i.test(text)) {
        hideCommunityQaWidget(articleEl, hiddenList);
        return;
      }
      // C5（v0.8.22）：target 解析 + hide 收斂到 resolveHeadingNoiseTarget（與
      // 靜態 hideInsideArticleByHeadingText 單一資料源）。dynamic 因此補齊靜態的
      // tail-cleanup + 最後防線 hide(h)——歷史上 dynamic 漏同步這兩段（cnyes
      // lazy-inject「討論區」widget 整篇主文+widget 同 ARTICLE wrapper、walk-up
      // 回 null 時 dynamic 舊版直接放棄）。命中即停（observer 每次只處理一個 node）。
      // v1.6.4：heading 本身即 taxonomy tag chip 列 → hide 它、不 walk-up（與靜態
      // hideInsideArticleByHeadingText 單一資料源，見該處註解）。
      if (hashtagClusterHideTarget(h, articleEl)) { hide(h, hiddenList); return; }
      if (resolveHeadingNoiseTarget(h, articleEl, hiddenList)) return;
    }
  }

  // ---- 選取文字觸發的浮動工具列：選取期間放行（v1.9.15）------------------
  // 場景：Readwise Reader 文件頁、Medium、Hypothesis 類標註工具——使用者在主文
  // 選取文字後，站方在選取範圍旁浮出一列按鈕（畫重點 / 加註記 / 標籤）。這是
  // 使用者自己的手勢叫出來的 UI，不是雜訊；但它會被兩條規則藏掉：
  //   - 靜態：浮動容器平時是空殼、常駐在主文容器內，clean() 當下就被當成
  //     非內容 sibling hide（Reader 實測兇手是 narrowPromotedSiblings）
  //   - 動態：選取後才塞進去的按鈕列走 checkDynamicNoise「所有 interactive
  //     button 一律清」
  // 這是「所有按鈕無條件清」的唯一例外，判定全靠結構訊號、不看 class / 站點：
  //   1. 新增節點當下，使用者在 articleEl 內有非 collapsed 的選取
  //   2. 節點自身或祖先（articleEl 以下）有 out-of-flow 的浮動宿主
  //     （computed position absolute / fixed）；宿主不可包住選取本身
  //   3. 宿主內容是「一列按鈕」：至少一顆 interactive button、文字極短、
  //      不含段落 / 標題 / 媒體 / 表單
  //   4. 幾何：宿主尺寸小、貼著選取範圍（暫時解除 JRead 的 hide 才量得到）
  // 選取一消失（selectionchange → collapsed）就把放行的東西 hide 回去。
  //
  // v2.5.28（Jimmy 2026-11-19：Reader 點既有重點，取消重點的面板沒出現）：第 1 道
  // gate 多一種入口——使用者剛點了主文內的行內高亮元素（styler markInlineHighlights
  // 標的 SITE_UI_ATTR="hl" / "hl-tint"，結構判定住那裡，這裡不看標籤名）。站方在
  // 點擊後新增一個浮動宿主（Reader 實測：另一顆 div.popover，內含刪除 / 註記 /
  // 標籤 / 更多四顆鈕），沒有選取、舊 gate 進不來，宿主與四顆鈕被 checkDynamicNoise
  // 逐一清掉。第 2–4 道 gate 照舊，錨點從選取範圍換成高亮元素的 rect。
  // 入口有效期：點擊後 HL_CLICK_WINDOW_MS 內出現的節點才算；已放行後持續有效，
  // 直到 (a) 使用者點了宿主以外、也不是高亮的地方，(b) 被點的高亮元素離開 DOM
  //（重點被刪），(c) 退出 / reapply。沒點高亮就自己冒出來的浮動按鈕列照清。
  // 訊號層次：本段驗「選取當下出現、貼著選取的按鈕列」；不驗按鈕做什麼
  // （站方拿同樣結構放分享鈕也會放行——只在使用者選取時短暫出現，可接受）。
  const SEL_TOOLBAR_ATTR = 'data-jread-sel-toolbar';
  const SEL_TOOLBAR_MAX_TEXT = 200;
  const SEL_TOOLBAR_MAX_W = 640;
  const SEL_TOOLBAR_MAX_H = 200;
  const SEL_TOOLBAR_MAX_V_GAP = 120;
  const SEL_TOOLBAR_MAX_H_GAP = 160;
  const SEL_TOOLBAR_NON_UI_SEL =
    'p, h1, h2, h3, h4, h5, h6, article, iframe, video, form, input, textarea, select';
  // 狀態欄位：hosts＝已放行的宿主；revealed＝被暫時解除 hide 的元素（hide 記錄
  // 仍留在 hiddenList，還原照舊）；pinned＝翻頁模式下由 JRead 接管位置的宿主；
  // onSelChange / onScroll＝selectionchange 與 scroll（capture）listener
  let selToolbarState = null;
  // 點既有高亮的錨點：{ el, at, sticky }。sticky＝已經靠它放行過工具列（之後不看時間窗）
  const HL_ANCHOR_SEL = '[data-jread-site-ui="hl"], [data-jread-site-ui="hl-tint"]';
  const HL_CLICK_WINDOW_MS = 1500;
  const HL_VERIFY_DELAYS_MS = [60, 200, 500];
  const HL_SCAN_DELAYS_MS = [50, 300];
  let hlClickAnchor = null;
  let hlClickWatch = null;

  function hlAnchorTargetOf(target, articleEl) {
    const el = target && target.nodeType === 1 ? target : (target && target.parentElement);
    if (!el || !el.closest) return null;
    const hl = el.closest(HL_ANCHOR_SEL);
    return hl && articleEl.contains(hl) ? hl : null;
  }

  function startHlClickWatch(articleEl, hiddenList) {
    stopHlClickWatch();
    const doc = articleEl.ownerDocument;
    const onDown = (e) => {
      const t = e.target;
      const tEl = t && t.nodeType === 1 ? t : (t && t.parentElement);
      // 點在已放行的工具列上（按刪除 / 註記）：不動錨點；稍後檢查重點是否被刪
      if (tEl && tEl.closest && tEl.closest(`[${SEL_TOOLBAR_ATTR}="1"]`)) {
        if (e.type === 'click') {
          const win = doc.defaultView;
          win.setTimeout(() => {
            if (hlClickAnchor && hlClickAnchor.sticky && !hlClickAnchor.el.isConnected) {
              hlClickAnchor = null;
              if (!activeSelectionRect(articleEl)) rehideSelectionToolbars(hiddenList);
            }
          }, 400);
        }
        return;
      }
      const hl = hlAnchorTargetOf(t, articleEl);
      if (hl) {
        // 換點另一個高亮：先把舊的收回，新面板走一般入口重新判定
        if (hlClickAnchor && hlClickAnchor.sticky && hlClickAnchor.el !== hl &&
            !activeSelectionRect(articleEl)) {
          rehideSelectionToolbars(hiddenList);
        }
        const keepSticky = !!(hlClickAnchor && hlClickAnchor.el === hl && hlClickAnchor.sticky);
        hlClickAnchor = { el: hl, at: Date.now(), sticky: keepSticky };
        return;
      }
      // 點了別處：錨點失效，靠它放行的工具列收回
      if (hlClickAnchor) {
        const wasSticky = hlClickAnchor.sticky;
        hlClickAnchor = null;
        if (wasSticky && !activeSelectionRect(articleEl)) rehideSelectionToolbars(hiddenList);
      }
    };
    // 放開（站方多半在 mouseup / click 才反應）後排主動掃描，見 scanHiddenToolbarHosts。
    // 站方若攔掉 click，mouseup / pointerup 仍會到；多排幾次無妨（已放行就直接返回）
    const onUp = (e) => {
      if (!hlAnchorTargetOf(e.target, articleEl)) return;
      const win = doc.defaultView;
      for (const ms of HL_SCAN_DELAYS_MS) {
        win.setTimeout(() => { try { scanHiddenToolbarHosts(articleEl, hiddenList); } catch (_) {} }, ms);
      }
    };
    doc.addEventListener('pointerdown', onDown, true);
    doc.addEventListener('mousedown', onDown, true);
    doc.addEventListener('click', onDown, true);
    doc.addEventListener('pointerup', onUp, true);
    doc.addEventListener('mouseup', onUp, true);
    hlClickWatch = { doc, onDown, onUp };
  }

  function stopHlClickWatch() {
    const w = hlClickWatch;
    hlClickAnchor = null;
    hlClickWatch = null;
    if (!w) return;
    w.doc.removeEventListener('pointerdown', w.onDown, true);
    w.doc.removeEventListener('mousedown', w.onDown, true);
    w.doc.removeEventListener('click', w.onDown, true);
    w.doc.removeEventListener('pointerup', w.onUp, true);
    w.doc.removeEventListener('mouseup', w.onUp, true);
  }

  // 被點的高亮元素目前是否仍是有效錨點；有效時回傳 { rect, anchorNode, nearRects }。
  // nearRects＝主文內所有高亮元素的 rect：一筆重點跨段落時站方拆成多個元素、面板
  // 可能貼著第一段而不是被點的那一段，幾何 gate 改問「貼著任一個高亮元素」
  function activeHighlightAnchor(articleEl) {
    const a = hlClickAnchor;
    if (!a || !a.el || !a.el.isConnected || !articleEl.contains(a.el)) return null;
    if (!a.el.matches || !a.el.matches(HL_ANCHOR_SEL)) return null;
    if (!a.sticky && Date.now() - a.at > HL_CLICK_WINDOW_MS) return null;
    let r = null;
    try { r = a.el.getBoundingClientRect(); } catch (_) { return null; }
    if (!r || (r.width === 0 && r.height === 0)) return null;
    const nearRects = [];
    for (const el of articleEl.querySelectorAll(HL_ANCHOR_SEL)) {
      if (el === a.el) continue;
      try {
        const rr = el.getBoundingClientRect();
        if (rr && (rr.width > 0 || rr.height > 0)) nearRects.push(rr);
      } catch (_) {}
    }
    return { rect: r, anchorNode: a.el, nearRects, fromHighlight: true };
  }

  // 暫時放行期間的隱形：inline visibility（站方只改 transform / inset，不碰這個屬性）
  const SEL_TOOLBAR_PENDING_ATTR = 'data-jread-seltb-pending';
  function setPendingInvisible(host, on) {
    if (!host || !host.style) return;
    if (on) {
      host.setAttribute(SEL_TOOLBAR_PENDING_ATTR, '1');
      host.style.setProperty('visibility', 'hidden', 'important');
    } else if (host.getAttribute(SEL_TOOLBAR_PENDING_ATTR) === '1') {
      host.removeAttribute(SEL_TOOLBAR_PENDING_ATTR);
      host.style.removeProperty('visibility');
    }
  }

  // 點高亮後主動找「早就在 DOM 裡、被 JRead 藏著」的工具列宿主：站方重用既有宿主時
  //（Reader 實測：剛畫完重點、面板還留在 DOM，之後再點同一個重點）不會有新增節點，
  // MutationObserver 那條入口不會被叫到。候選只取 hide 記錄裡「自己是按鈕或含按鈕」
  // 的元素往上找到的浮動宿主，逐一走 allowSelectionToolbar 同一組 gate
  function scanHiddenToolbarHosts(articleEl, hiddenList) {
    if (!activeHighlightAnchor(articleEl)) return;
    if (selToolbarState && selToolbarState.hosts.length) return;
    const seen = new Set();
    for (const rec of hiddenList.slice()) {
      const el = rec && rec.el;
      if (!el || el.nodeType !== 1 || !el.isConnected || !articleEl.contains(el)) continue;
      if (!el.dataset || el.dataset.jreadHidden !== '1') continue;
      if (!(el.matches && el.matches(INTERACTIVE_BTN_SEL)) && !el.querySelector(INTERACTIVE_BTN_SEL)) continue;
      const host = findFloatingHost(el, articleEl);
      if (!host || seen.has(host)) continue;
      seen.add(host);
      if (allowSelectionToolbar(articleEl, host, hiddenList)) return;
    }
  }

  // 工具列的錨點：有選取用選取範圍，否則看使用者是否剛點了高亮元素
  function activeToolbarAnchor(articleEl) {
    return activeSelectionRect(articleEl) || activeHighlightAnchor(articleEl);
  }

  function activeSelectionRect(articleEl) {
    const doc = articleEl.ownerDocument;
    const sel = doc && doc.getSelection ? doc.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    if (!sel.anchorNode || !articleEl.contains(sel.anchorNode)) return null;
    if (!String(sel).trim()) return null;
    const range = sel.getRangeAt(0);
    if (typeof range.getBoundingClientRect !== 'function') return null;
    const r = range.getBoundingClientRect();
    if (!r || (r.width === 0 && r.height === 0)) return null;
    return { rect: r, anchorNode: sel.anchorNode };
  }

  function findFloatingHost(node, articleEl) {
    const win = articleEl.ownerDocument.defaultView;
    for (let cur = node; cur && cur !== articleEl && cur.nodeType === 1; cur = cur.parentElement) {
      let pos = '';
      try { pos = win.getComputedStyle(cur).position; } catch (_) { return null; }
      if (pos === 'absolute' || pos === 'fixed') return cur;
    }
    return null;
  }

  function hostLooksLikeButtonRow(host) {
    if (!host.querySelector(INTERACTIVE_BTN_SEL) &&
        !(host.matches && host.matches(INTERACTIVE_BTN_SEL))) return false;
    if (host.querySelector(SEL_TOOLBAR_NON_UI_SEL)) return false;
    return norm(host.textContent).length <= SEL_TOOLBAR_MAX_TEXT;
  }

  function rectIsHorizontallyNearSelection(r, selRect) {
    return r.right >= selRect.left - SEL_TOOLBAR_MAX_H_GAP &&
           r.left <= selRect.right + SEL_TOOLBAR_MAX_H_GAP;
  }

  // containingBlockShifted：JRead 自己改了宿主的定位基準（翻頁模式把 articleEl
  // 變成 position:fixed 的橫向捲動多欄容器）。站方照「原本的 containing block」
  // 算出來的水平位置會整個偏掉（Reader 實測第 1 頁偏右約 190px、第 N 頁還要再減
  // N 個 stride），水平距離不再是可用的辨識訊號——只驗尺寸 + 垂直距離，放行後由
  // pinToolbarOverSelection 接管位置、釘回選取上方。
  function rectIsNearSelection(r, selRect, containingBlockShifted) {
    if (!r || r.width <= 0 || r.height <= 0) return false;
    if (r.width > SEL_TOOLBAR_MAX_W || r.height > SEL_TOOLBAR_MAX_H) return false;
    const vGap = Math.max(selRect.top - r.bottom, r.top - selRect.bottom);
    if (vGap > SEL_TOOLBAR_MAX_V_GAP) return false;
    if (containingBlockShifted) return true;
    return rectIsHorizontallyNearSelection(r, selRect);
  }

  function readerShiftedContainingBlock() {
    return !!(NS.pagedMode && typeof NS.pagedMode.isInstalled === 'function' && NS.pagedMode.isInstalled());
  }

  // 翻頁模式下由 JRead 接管工具列的位置：釘在選取範圍正上方（置中、夾在
  // viewport 內；上方放不下就放下方）。
  // 為何不是「修正站方算出來的位置」：Reader 的定位會讀工具列當下的 rect 再重算
  // inline transform（probe 實測：疊一個 translate:-352px 上去，站方下一輪就把
  // transform 從 422 改成 70，修正量被原樣抵銷、工具列掉到畫面最左邊）——跟它
  // 疊加只會互相拉扯。改成 stylesheet !important 規則（住 styler buildCss，
  // attr 字串兩檔一致）把宿主改成 position:fixed + transform:none，座標走 CSS
  // 自訂屬性；站方繼續改它的 inline transform / inset 都不再有效果。
  // 座標寫完再量一次：祖先若有 transform / contain 讓 fixed 的基準不是 viewport，
  // 量到的誤差補一次回去。選取捲出畫面（翻頁）時把工具列移到畫面外。
  const SEL_TOOLBAR_PIN_ATTR = 'data-jread-seltb-pin';
  const SEL_TOOLBAR_PIN_LEFT = '--jread-seltb-left';
  const SEL_TOOLBAR_PIN_TOP = '--jread-seltb-top';
  const SEL_TOOLBAR_EDGE_MARGIN = 8;
  const SEL_TOOLBAR_PIN_GAP = 10;
  function pinToolbarOverSelection(host, selRect, state) {
    const win = host.ownerDocument.defaultView;
    const vw = win.innerWidth || 0;
    const vh = win.innerHeight || 0;
    if (state.pinned.indexOf(host) < 0) state.pinned.push(host);
    host.setAttribute(SEL_TOOLBAR_PIN_ATTR, '1');
    const size = host.getBoundingClientRect();
    const offscreen = selRect.bottom < 0 || selRect.top > vh || selRect.right < 0 || selRect.left > vw;
    let left = -10000;
    let top = -10000;
    if (!offscreen) {
      const center = selRect.left + selRect.width / 2;
      const maxLeft = Math.max(SEL_TOOLBAR_EDGE_MARGIN, vw - size.width - SEL_TOOLBAR_EDGE_MARGIN);
      left = Math.min(Math.max(center - size.width / 2, SEL_TOOLBAR_EDGE_MARGIN), maxLeft);
      top = selRect.top - size.height - SEL_TOOLBAR_PIN_GAP;
      if (top < SEL_TOOLBAR_EDGE_MARGIN) top = selRect.bottom + SEL_TOOLBAR_PIN_GAP;
    }
    host.style.setProperty(SEL_TOOLBAR_PIN_LEFT, Math.round(left) + 'px');
    host.style.setProperty(SEL_TOOLBAR_PIN_TOP, Math.round(top) + 'px');
    if (offscreen) return;
    const got = host.getBoundingClientRect();
    const errX = got.left - Math.round(left);
    const errY = got.top - Math.round(top);
    if (Math.abs(errX) > 1 || Math.abs(errY) > 1) {
      host.style.setProperty(SEL_TOOLBAR_PIN_LEFT, Math.round(left - errX) + 'px');
      host.style.setProperty(SEL_TOOLBAR_PIN_TOP, Math.round(top - errY) + 'px');
    }
  }

  function unpinToolbars(state) {
    for (const el of state.pinned) {
      if (!el || !el.style) continue;
      el.removeAttribute(SEL_TOOLBAR_PIN_ATTR);
      el.style.removeProperty(SEL_TOOLBAR_PIN_LEFT);
      el.style.removeProperty(SEL_TOOLBAR_PIN_TOP);
    }
    state.pinned.length = 0;
  }

  // 解除一個被 JRead hide 的元素：拿掉標記（否則 inline-restyle observer 會把
  // display:none 補回去）、inline display 還原成 hide 前的值。hiddenList 的記錄
  // 不動——退出閱讀模式照原路還原，重新 hide 也不必再 push。
  function unhideForSelection(el, hiddenList) {
    let rec = null;
    for (let i = hiddenList.length - 1; i >= 0; i--) {
      if (hiddenList[i] && hiddenList[i].el === el) { rec = hiddenList[i]; break; }
    }
    delete el.dataset.jreadHidden;
    el.style.removeProperty('display');
    if (rec && rec.prevDisplay) {
      el.style.setProperty('display', rec.prevDisplay, rec.prevDisplayPriority || '');
    }
    // review A-27：hide() 對 IMG / PICTURE 的 parent 標記也要對稱撤掉，否則 styler
    // 的 min-height:0 持續套在工具列祖先上
    unmarkHiddenMediaWrapIfClear(el);
  }

  function rehideForSelection(el, hiddenList) {
    if (!el || !el.isConnected) return;
    el.dataset.jreadHidden = '1';
    el.style.setProperty('display', 'none', 'important');
    markHiddenMediaWrap(el, hiddenList);
  }

  function rehideSelectionToolbars(hiddenList) {
    const s = selToolbarState;
    if (!s) return;
    unpinToolbars(s);
    for (const el of s.revealed) rehideForSelection(el, hiddenList);
    for (const host of s.hosts) {
      if (!host) continue;
      setPendingInvisible(host, false);
      if (host.removeAttribute) host.removeAttribute(SEL_TOOLBAR_ATTR);
      // 宿主是選取後才新增的（先前沒被 hide 過）→ 走一般 hide
      if (host.isConnected && !(host.dataset && host.dataset.jreadHidden === '1')) hide(host, hiddenList);
    }
    s.revealed.length = 0;
    s.hosts.length = 0;
  }

  function stopSelectionToolbarWatch() {
    const s = selToolbarState;
    if (!s) return;
    if (s.doc && s.onSelChange) s.doc.removeEventListener('selectionchange', s.onSelChange);
    if (s.doc && s.onScroll) s.doc.removeEventListener('scroll', s.onScroll, true);
    unpinToolbars(s);
    for (const host of s.hosts) {
      setPendingInvisible(host, false);
      if (host && host.removeAttribute) host.removeAttribute(SEL_TOOLBAR_ATTR);
    }
    selToolbarState = null;
  }

  function stopAllToolbarWatches() {
    stopSelectionToolbarWatch();
    stopHlClickWatch();
  }

  // 回傳 true = 這個新增節點屬於已放行的選取工具列，呼叫端不可再送進
  // checkDynamicNoise（否則裡面的按鈕會被逐顆 hide）。
  function allowSelectionToolbar(articleEl, node, hiddenList) {
    const selInfo = activeToolbarAnchor(articleEl);
    if (!selInfo) {
      // 選取已消失、節點卻塞進先前放行的宿主（站方把工具列換成別的面板）→ 收回
      if (selToolbarState && selToolbarState.hosts.length &&
          node.closest && node.closest(`[${SEL_TOOLBAR_ATTR}="1"]`)) {
        rehideSelectionToolbars(hiddenList);
      }
      return false;
    }
    // 已放行宿主內的後續 re-render：直接放行
    const known = node.closest ? node.closest(`[${SEL_TOOLBAR_ATTR}="1"]`) : null;
    if (known) {
      if (NS.styler && NS.styler.markSiteWidgetSubtree) NS.styler.markSiteWidgetSubtree(node);
      if (selToolbarState && readerShiftedContainingBlock()) {
        try { pinToolbarOverSelection(known, selInfo.rect, selToolbarState); } catch (_) {}
      }
      return true;
    }
    const host = findFloatingHost(node, articleEl);
    if (!host) return false;
    if (host.contains(selInfo.anchorNode)) return false;
    if (!hostLooksLikeButtonRow(host)) return false;

    // 幾何要在「沒被 JRead hide」的狀態下才量得到：宿主到 articleEl 之間、以及
    // 宿主內部被 hide 的元素先解除，量完不合格就原樣 hide 回去（同一個 JS task，
    // 不會 paint）。
    const toReveal = [];
    for (let cur = host; cur && cur !== articleEl; cur = cur.parentElement) {
      if (cur.dataset && cur.dataset.jreadHidden === '1') toReveal.push(cur);
    }
    for (const el of host.querySelectorAll('[data-jread-hidden="1"]')) toReveal.push(el);
    for (const el of toReveal) unhideForSelection(el, hiddenList);
    const shifted = readerShiftedContainingBlock();
    const hostIsNear = (info) => {
      try {
        const hostRect = host.getBoundingClientRect();
        // 翻頁模式＋點高亮：站方重用既有宿主時不會重算位置（它以為面板一直都在；Reader
        // 實測 transform 停在進閱讀模式前的值，補發 scroll 叫它重算反而讓它把面板關掉），
        // 而翻頁模式的位置本來就由 JRead 接管——只驗尺寸，不驗站方算的位置
        if (shifted && info.fromHighlight) {
          return hostRect.width > 0 && hostRect.height > 0 &&
            hostRect.width <= SEL_TOOLBAR_MAX_W && hostRect.height <= SEL_TOOLBAR_MAX_H;
        }
        if (rectIsNearSelection(hostRect, info.rect, shifted)) return true;
        return !!(info.nearRects && info.nearRects.some((r) => rectIsNearSelection(hostRect, r, shifted)));
      } catch (_) { return false; }
    };
    const near = hostIsNear(selInfo);
    // v2.5.28：點高亮叫出的面板，站方是「先插入宿主與按鈕、之後才算位置」（Reader 實測：
    // 按鈕插入當下宿主還在 left:0 / top:0，定位要等宿主有版面才算得出來）。當下量不到
    // 貼著高亮 → 先暫時放行讓站方定位，HL_VERIFY_DELAYS_MS 內複驗；到最後一次仍不貼著
    // 高亮就收回。選取那條路徑維持當下判定、不暫放（宿主是常駐的、位置已先算好）
    const provisional = !near && !!selInfo.fromHighlight;
    if (!near && !provisional) {
      for (const el of toReveal) rehideForSelection(el, hiddenList);
      return false;
    }

    if (!selToolbarState) {
      const doc = articleEl.ownerDocument;
      const state = { doc, hosts: [], revealed: [], pinned: [], onSelChange: null, onScroll: null };
      // 釘住的工具列跟著選取走：選取被拉長 / 翻頁捲動後重新定位
      const repin = () => {
        if (!state.pinned.length) return;
        const info = activeToolbarAnchor(articleEl);
        if (!info) return;
        for (const el of state.pinned.slice()) {
          try { pinToolbarOverSelection(el, info.rect, state); } catch (_) {}
        }
      };
      state.onSelChange = () => {
        if (!activeToolbarAnchor(articleEl)) rehideSelectionToolbars(hiddenList);
        else repin();
      };
      state.onScroll = repin;
      doc.addEventListener('selectionchange', state.onSelChange);
      doc.addEventListener('scroll', state.onScroll, true);
      selToolbarState = state;
    }
    host.setAttribute(SEL_TOOLBAR_ATTR, '1');
    if (selInfo.fromHighlight && hlClickAnchor) hlClickAnchor.sticky = true;
    selToolbarState.hosts.push(host);
    for (const el of toReveal) selToolbarState.revealed.push(el);
    // 工具列的底色 / 框線 / 圖示色是站方自管——交給 styler 整支豁免
    if (NS.styler && NS.styler.markSiteWidgetSubtree) NS.styler.markSiteWidgetSubtree(host);
    if (shifted && near) {
      try { pinToolbarOverSelection(host, selInfo.rect, selToolbarState); } catch (_) {}
    }
    if (provisional) {
      const win = articleEl.ownerDocument.defaultView;
      const stateAtAllow = selToolbarState;
      // 複驗通過前不讓它被看到：有版面（站方量得到尺寸、算得出位置）但不繪製
      setPendingInvisible(host, true);
      const verify = (i) => {
        if (selToolbarState !== stateAtAllow || stateAtAllow.hosts.indexOf(host) < 0) {
          setPendingInvisible(host, false);
          return;
        }
        const info = activeToolbarAnchor(articleEl);
        if (info && host.isConnected && hostIsNear(info)) {
          setPendingInvisible(host, false);
          if (shifted) { try { pinToolbarOverSelection(host, info.rect, stateAtAllow); } catch (_) {} }
          return;
        }
        if (i + 1 < HL_VERIFY_DELAYS_MS.length) {
          win.setTimeout(() => verify(i + 1), HL_VERIFY_DELAYS_MS[i + 1] - HL_VERIFY_DELAYS_MS[i]);
          return;
        }
        setPendingInvisible(host, false);
        if (hlClickAnchor) hlClickAnchor.sticky = false;
        rehideSelectionToolbars(hiddenList);
      };
      win.setTimeout(() => verify(0), HL_VERIFY_DELAYS_MS[0]);
    }
    return true;
  }

  // ---- late-mount embed 的原站隱藏 fallback img 釘死（v1.6.25 動態兜底）----
  // 靜態 hideInsideArticleOriginallyHiddenImgs（v0.8.48）只在 clean() 跑一次；
  // lazy embed（datawrapper 類）在 clean 之後才 mount 時，其 stylesheet
  // display:none 的 no-JS fallback img 會被 styler 持久 `display:block
  // !important` 復活——每張圖表出現兩份（Chromium probe 於 healthsystemtracker
  // 實證：clean 後注入 embed clone，fallback img computed block、rect 608x316）。
  //
  // 兩個與靜態版不同的設計點：
  // 1. 量測：動態時刻 styler sheet 已生效，直接 getComputedStyle 永遠讀到
  //    block、看不到「原站隱藏」。用 NS.withInjectedCssDisabled 暫停 JRead
  //    注入的 stylesheet 還原站方 cascade 再量（同一 JS task 內開關、無 paint）。
  // 2. 誤殺防護：clean 後動態插入的 img 大宗是 lazy-load 內容圖（先藏後顯），
  //    無條件釘死會把「即將顯示」的合法圖永久鎖死（inline !important 贏過站方
  //    reveal）。只釘命中「embed fallback 簽名」者：
  //      A. 近祖先容器（<= FALLBACK_ANCESTOR_DEPTH 層）內有可見（computed
  //         display 非 none 且未被 JRead hide）的 iframe/embed/object——live
  //         embed 已渲染、img 是站方藏起來的 no-JS fallback。iframe 被 cleaner
  //         藏掉（unknown-host）時 fallback img 是唯一內容，不釘。
  //      B. articleEl 內已有另一張可見同 src img——真雙圖訊號。
  //    兩訊號都 layout-independent（不靠 rect，jsdom 可測；隱藏分頁 rect 全 0
  //    也不誤判）。
  // embed 分段 mount（img 先到、iframe 後到）時序：iframe 到達的那批 mutation
  // 會把其近祖先容器內既有 img 一併納入候選補查。
  const EMBED_FRAME_SEL = 'iframe, embed, object';
  const FALLBACK_ANCESTOR_DEPTH = 3;

  function imgSrcKey(img) {
    return ((img.currentSrc || img.src || '').split('?')[0]) || '';
  }

  function elementIsShown(el) {
    // 原本只看元素自己：embed 的 iframe 自己 display:block、外層被站方 display:none 時仍被當成
    // 「live embed 已顯示」，fallback 圖被釘死（A2-03）。改沿祖先鏈
    return isRenderedInChain(el, NS.SITE_HIDDEN_SIGNALS.TEXT);
  }

  function dynamicImgIsEmbedFallback(img, articleEl) {
    // 訊號 A：近祖先容器內有可見 embed frame
    let c = img.parentElement;
    for (let d = 0; c && d < FALLBACK_ANCESTOR_DEPTH && c !== articleEl; d++, c = c.parentElement) {
      for (const fr of c.querySelectorAll(EMBED_FRAME_SEL)) {
        if (elementIsShown(fr)) return true;
      }
    }
    // 訊號 B：articleEl 內已有另一張可見同 src img
    const key = imgSrcKey(img);
    if (key) {
      for (const other of articleEl.querySelectorAll('img')) {
        if (other === img) continue;
        if (imgSrcKey(other) !== key) continue;
        if (elementIsShown(other)) return true;
      }
    }
    return false;
  }

  function pinDynamicEmbedFallbackImgs(articleEl, node, hiddenList) {
    // 候選收集：node 自身 / 其內的 img；node 是（或含）embed frame 時，frame
    // 近祖先容器內既有 img 也納入（分段 mount 補查）
    const candidates = new Set();
    if (node.matches && node.matches('img')) candidates.add(node);
    if (node.querySelectorAll) {
      for (const i of node.querySelectorAll('img')) candidates.add(i);
    }
    const frames = [];
    if (node.matches && node.matches(EMBED_FRAME_SEL)) frames.push(node);
    if (node.querySelectorAll) {
      for (const f of node.querySelectorAll(EMBED_FRAME_SEL)) frames.push(f);
    }
    for (const fr of frames) {
      let c = fr.parentElement;
      for (let d = 0; c && d < FALLBACK_ANCESTOR_DEPTH && c !== articleEl; d++, c = c.parentElement) {
        for (const i of c.querySelectorAll('img')) candidates.add(i);
      }
    }
    if (!candidates.size) return;
    // gate 先過（不觸發 recalc），過了才做「停用注入 CSS 量原站 display」
    // （兩次 style recalc）——一般 lazy-load 內容圖在 gate 就被濾掉、零成本
    const gated = [];
    for (const img of candidates) {
      if (img.dataset && img.dataset.jreadHidden === '1') continue;
      if (dynamicImgIsEmbedFallback(img, articleEl)) gated.push(img);
    }
    if (!gated.length) return;
    const toPin = [];
    const measure = () => {
      for (const img of gated) {
        let cs;
        try { cs = window.getComputedStyle(img); } catch (_) { continue; }
        if (cs && cs.display === 'none') toPin.push(img);
      }
    };
    if (NS.withInjectedCssDisabled) NS.withInjectedCssDisabled(() => measure());
    else measure();
    for (const img of toPin) hide(img, hiddenList);
  }

  // v1.9.10：JRead 自建標題節點判定（動態 observer 豁免用；標記與
  // articleHasPromotedTitle / NS.findCardTitleHeading 對同一組節點的識別一致）。
  function isJreadOwnedTitleNode(node) {
    if (!node || !node.getAttribute) return false;
    return node.getAttribute('data-jread-title-clone') === '1' ||
           node.getAttribute('data-jread-promoted-outside') === '1' ||
           node.getAttribute('data-jread-injected-title') === '1';
  }

  // 2026-10-07 review A-07：空殼撤銷。ECharts / Highcharts / Plotly / Leaflet 等「JS 把
  // 圖表畫進 <div style="height:400px">」的內嵌（非 iframe）圖表，採 IntersectionObserver
  // 捲到才渲染時，clean 當下是「有高度、無文字、無媒體、無 shadowRoot」的空 div →
  // 空殼規則命中 → 之後 library 畫進 display:none 的盒（0×0），圖表永遠出不來
  // （合成頁真 Chromium probe 實證：#chart / #map 由 hideInsideArticleEmptySpacers 藏掉，
  // 4 秒後 canvas / 圖磚進來仍 display:none）。
  // 撤銷條件（三道缺一不可）：
  //   - 新節點最近的 jread-hidden 祖先**就是**帶 HIDDEN_WHY_ATTR="empty" 的殼——新節點
  //     落在殼內另一個被關鍵字 / 廣告規則藏掉的子樹（techbang 空 DFP 槽晚注入）時不撤
  //   - 新節點帶內容：canvas / svg / img / picture / video / 已知媒體 iframe，或非空文字
  //   - 新節點不是第三方廣告（THIRD_PARTY_AD_SEL）/ 非白名單 iframe——動態側沒有靜態
  //     那套廣告 selector（A-09），撤銷不可變成廣告復活的後門
  // 撤銷 = 刪 jreadHidden 標記 + 還原 inline display（走 NS.inlineRelease，owner
  // 'cleaner-hide'）+ 從 hiddenList 移除記錄；殼之後若再被判定為雜訊可被正常 hide。
  const REVIVE_CONTENT_SEL = 'canvas, svg, img, picture, video';
  function dynamicNodeIsAdLike(node) {
    if (!node || !node.matches) return false;
    try {
      if (node.matches(THIRD_PARTY_AD_SEL) || node.querySelector(THIRD_PARTY_AD_SEL)) return true;
    } catch (_) { /* selector 不支援的環境 */ }
    const iframes = node.tagName === 'IFRAME' ? [node] : Array.from(node.querySelectorAll('iframe'));
    for (const f of iframes) {
      if (!isKnownMediaIframe(f)) return true;
    }
    return false;
  }
  // 剛塞進 display:none 殼的 img 量不到 rect、也還沒載入（natural 0），不能用
  // imgIsContentMedia 的 rect / natural 軌；改反向判「像不像追蹤像素」：width/height
  // 屬性 <= 1、已載入且 natural <= 32×32、或 src 是 placeholder / spacer 簽名。
  function dynamicImgLooksLikeTrackingPixel(m) {
    const aw = parseInt(m.getAttribute('width'), 10);
    const ah = parseInt(m.getAttribute('height'), 10);
    if ((aw >= 0 && aw <= 1) || (ah >= 0 && ah <= 1)) return true;
    if (m.complete && m.naturalWidth > 0 && m.naturalWidth <= 32 && m.naturalHeight <= 32) return true;
    if (aw > 32 || ah > 32) return false; // 站方宣告的顯示尺寸就是內容尺寸（data: URI 圖表輸出也算）
    const src = m.getAttribute('src') || '';
    if (src && (LAZY_PLACEHOLDER_RE.test(src) || SPACER_SRC_RE.test(src))) {
      for (const at of LAZY_SRC_ATTRS) { if (m.getAttribute(at)) return false; }
      return true;
    }
    return false;
  }
  function dynamicNodeHasContent(node) {
    if (!node || !node.matches) return false;
    // img 排除追蹤像素簽名（見 dynamicImgLooksLikeTrackingPixel）——晚塞進殼的 1×1
    // 像素不可讓空白殼復活（techbang 類 DFP 槽外層 wrapper）
    const medias = node.matches(REVIVE_CONTENT_SEL) ? [node, ...node.querySelectorAll(REVIVE_CONTENT_SEL)]
      : Array.from(node.querySelectorAll(REVIVE_CONTENT_SEL));
    for (const m of medias) {
      if (m.tagName === 'IMG') { if (!dynamicImgLooksLikeTrackingPixel(m)) return true; continue; }
      return true; // canvas / svg / picture / video
    }
    if (node.tagName === 'IFRAME' || node.querySelector('iframe')) return true; // 廣告類已在上一道擋掉
    return norm(node.textContent || '').length > 0;
  }
  // 新節點本身是播放器 root、在某個 root 裡面、或自己帶著 root（都限殼的範圍內）
  function nodeIsInsideVideoPlayerWidget(node, shell) {
    try {
      const root = node.closest(VIDEO_PLAYER_WIDGET_ROOT_SEL);
      if (root && shell.contains(root)) return true;
      return !!(node.querySelector && node.querySelector(VIDEO_PLAYER_WIDGET_ROOT_SEL));
    } catch (_) { return false; }
  }
  function reviveEmptyShellFor(articleEl, node, hiddenList) {
    if (!node || !node.closest) return false;
    const shell = node.closest('[' + HIDDEN_WHY_ATTR + '="empty"]');
    if (!shell || shell === articleEl || !articleEl.contains(shell)) return false;
    if (node.closest('[data-jread-hidden="1"]') !== shell) return false;
    if (dynamicNodeIsAdLike(node)) return false;
    // v2.5.29：新節點屬於殼內的 JS 影片播放器函式庫 widget（VIDEO_PLAYER_WIDGET_ROOT_SEL）
    // → 不撤。space.com 實證：站方先放空的播放器外殼（clean 當下被空殼規則藏掉），捲到
    // 附近才實例化播放器——root 掛上時 hideVideoPlayerWidgetFrom 看到外殼已藏、視為已處理；
    // 接著播放器把 video / svg / 標題文字塞進 root，這裡把殼撤銷，而「root 新增」的時機
    // 已過、沒有人再藏它 → 第三段後留下約 380px 的播放器空框。這類 widget 本來就一律清
    //（v0.8.140），晚到的內容不是「晚渲染的內文」
    if (nodeIsInsideVideoPlayerWidget(node, shell)) return false;
    if (!dynamicNodeHasContent(node)) return false;
    const idx = Array.isArray(hiddenList) ? hiddenList.findIndex(h => h && h.el === shell) : -1;
    const rec = idx >= 0 ? hiddenList[idx] : null;
    if (!(NS.inlineRelease && NS.inlineRelease(shell, 'display', 'cleaner-hide'))) {
      shell.style.removeProperty('display');
      if (rec && rec.prevDisplay) shell.style.setProperty('display', rec.prevDisplay, rec.prevDisplayPriority || '');
    }
    if (shell.dataset) delete shell.dataset.jreadHidden;
    shell.removeAttribute(HIDDEN_WHY_ATTR);
    if (idx >= 0) hiddenList.splice(idx, 1);
    return true;
  }

  // 2026-10-07 review A-10：祖先鏈分支（articleEl 外、掛在祖先層的晚到節點）hide 過的
  // 節點集合。站方的瞬態節點（hover tooltip / portal / toast / 每秒重建的 live widget）
  // 掛上 body 又拆掉，每顆都在 hiddenList 留一筆強參照、連同整棵子樹不能 GC，清單隨
  // 閱讀時間無上限成長（Chromium probe：en.wikipedia hover 25 個連結 +18 筆、全數已
  // detach）。對策：同一個 observer 的 removedNodes 看到這類節點離開 DOM 就把記錄
  // 撤掉並還原它的 inline 狀態——站方之後把同一顆節點掛回來時當成新節點重新 hide、
  // 重新登記。只認這個集合內的節點：靜態 clean / checkDynamicNoise / 編輯模式 hide
  // 的記錄不動（那些節點被站方暫時拆下再掛回不在 observer 範圍內的位置時，沒有人會
  // 重新 hide）。WeakSet 不持有節點。
  let dynOutsideHidden = null;
  function releaseDetachedOutsideHide(node, hiddenList) {
    if (!node || node.nodeType !== 1 || node.isConnected) return false;
    if (!dynOutsideHidden || !dynOutsideHidden.has(node)) return false;
    dynOutsideHidden.delete(node);
    if (!Array.isArray(hiddenList)) return false;
    for (let i = hiddenList.length - 1; i >= 0; i--) {
      const rec = hiddenList[i];
      if (!rec || rec.el !== node) continue;
      if (!(NS.inlineRelease && NS.inlineRelease(node, 'display', 'cleaner-hide'))) {
        node.style.removeProperty('display');
        if (rec.prevDisplay) node.style.setProperty('display', rec.prevDisplay, rec.prevDisplayPriority || '');
      }
      if (node.dataset) delete node.dataset.jreadHidden;
      if (node.removeAttribute) node.removeAttribute(HIDDEN_WHY_ATTR);
      hiddenList.splice(i, 1);
      return true;
    }
    return false;
  }

  // 2026-10-07 review A-11：站方把「已被 JRead hide 的節點」cloneNode 出來再掛上頁面
  // （popIn template clone、無限捲動的下一篇）時，clone 連同子孫都帶著 data-jread-hidden
  // 與我們寫的 inline `display:none !important`，但沒有任何還原記錄——hide() 看到標記
  // early-return、restore() 只走清單，退出閱讀模式後 clone 永久隱藏（Chromium probe
  // 實證）。這裡把 clone 身上「不是它自己掙來的」標記剝掉：標記、空殼原因、以及仍是
  // 我們那筆 `none !important` 的 inline display（站方已改寫成別的值就留著，當作 clone
  // 當下的原值）。剝完由呼叫端走正常 hide() 登記，restore 才對稱。
  function stripClonedHideMarks(root) {
    const list = [root, ...root.querySelectorAll('[data-jread-hidden="1"]')];
    for (const el of list) {
      if (!el.dataset || el.dataset.jreadHidden !== '1') continue;
      delete el.dataset.jreadHidden;
      if (el.removeAttribute) el.removeAttribute(HIDDEN_WHY_ATTR);
      if (el.style && el.style.display === 'none' &&
          el.style.getPropertyPriority('display') === 'important') {
        el.style.removeProperty('display');
      }
    }
  }

  // v1.9.26：lazy 影片 facade 點播後晚 mount 的 iframe / video → 撤銷其所在盒子的
  // resetMediaPlaceholderPadding（還原站方 padding hack）。靜態期縮圖在 flow 裡、
  // 拆殼讓盒子由縮圖撐高沒問題；點播後站方把縮圖換成 `position:absolute; inset:0`
  // 的播放器，flow 內沒有東西了，拆過殼的盒子（padding 0 + height:auto）塌成 0 高、
  // 影片看不見（backpackinglight perfmatters 實測 iframe 608×0）。還原後站方原本的
  // 「height:0 + padding-bottom 比例 + absolute 填滿」重新生效（實測 608×342）。
  // 只認 iframe / video 掛進「我們拆過殼的盒子」子樹——結構訊號、不綁站點。
  function restorePlaceholderBoxForLateEmbed(articleEl, node, hiddenList) {
    const arr = hiddenList && hiddenList.__styleResets;
    if (!Array.isArray(arr) || !arr.length) return;
    // 2026-11-15 review 批 4（A-08）：新節點是廣告類（含任何非白名單 iframe，與上一步
    // reviveEmptyShellFor 同一道 dynamicNodeIsAdLike）就不還原。原本任何 iframe 都還原：
    // 晚注入的非白名單 iframe 隨後被動態規則藏掉，盒內只剩 static 的縮圖＋還原回來的
    // padding-bottom，主圖下方多出一整張圖高的空白（合成頁真 Chromium 實證 366 → 708px），
    // 記錄已 splice 不會再拆。
    if (dynamicNodeIsAdLike(node)) return;
    const isEmbed = /^(IFRAME|VIDEO)$/.test(node.tagName) ||
      (node.querySelector && node.querySelector('iframe, video'));
    if (!isEmbed) return;
    for (let i = arr.length - 1; i >= 0; i--) {
      const item = arr[i];
      if (!item || item.kind !== 'placeholder-parent' || !item.el) continue;
      if (item.el === node || !item.el.contains(node)) continue;
      if (!articleEl.contains(item.el)) continue;
      restoreStyles(item.el, item.prev);
      arr.splice(i, 1);
    }
  }

  function startWatchingDynamicAppends(articleEl, hiddenList) {
    if (activeObserver) { activeObserver.disconnect(); activeObserver = null; }
    dynOutsideHidden = new WeakSet();
    // 前一輪（reapply）放行的選取工具列狀態綁著舊的 articleEl / hiddenList，一併收掉
    stopAllToolbarWatches();
    if (!articleEl || !articleEl.parentElement) return;
    startHlClickWatch(articleEl, hiddenList);

    const mo = new MutationObserver(mutations => {
      // v3.8.3：輪播 library 晚初始化才補上的導覽縮圖 ARIA（見 isNavThumbButton）
      const lateNavThumbs = [];
      for (const m of mutations) {
        if (m.type === 'attributes') {
          const t = m.target;
          if (t && t.nodeType === 1 && t !== articleEl && articleEl.contains(t) &&
              !(t.dataset && t.dataset.jreadHidden === '1') && t.matches && t.matches(INTERACTIVE_BTN_SEL) &&
              t.querySelector && t.querySelector('img, picture, video') && isNavThumbButton(t)) {
            hide(t, hiddenList);
            if (t.dataset && t.dataset.jreadHidden === '1') lateNavThumbs.push(t);
          }
          continue;
        }
        // review A-10：祖先鏈分支 hide 過的節點離開 DOM → 撤記錄（見 releaseDetachedOutsideHide）
        for (const node of m.removedNodes) releaseDetachedOutsideHide(node, hiddenList);
        for (const node of m.addedNodes) {
         // v3.28.8（review 2026-12-26 R3-05）：逐節點容錯，比照靜態側的 safeRun——輸入是任意網站的
         // DOM，一個節點丟例外不可以讓同一批其餘的晚注入節點都沒檢查
         try {
          // 2026-11-15 review B-09：譯文回填純文字段落時只換 text node（沒有新元素），
          // 轉給 styler 重判該段的 CJK justify 標記；其餘動態規則都只看元素
          if (node.nodeType === 3) {
            const host = node.parentElement;
            if (host && articleEl.contains(host) && (node.nodeValue || '').trim() &&
                NS.styler && NS.styler.remarkDynamicText) {
              NS.styler.remarkDynamicText(host);
            }
            continue;
          }
          if (node.nodeType !== 1) continue;
          // review A-10：callback 在 microtask 才跑，站方「append → 同一個 task 內 remove」
          // 的瞬態節點到這裡已經不在 DOM——沒有東西可藏，也不該登記。
          if (!node.isConnected) continue;
          if (STRUCTURAL_TAGS.has(node.tagName.toLowerCase())) continue;
          // late-mount embed fallback img 釘死：放 isInPreserved guard **之前**
          // ——figure 內 lazy mount 的 embed，其 fallback img 一樣會被 styler
          // 復活，與靜態版同刻意不豁免 preserved（釘「原本就看不見的東西」
          // 沒有誤殺面）。也在 checkDynamicNoise 之前，不受其命中即 return
          // 短路影響（embed 容器整塊被當雜訊 hide 時先釘 img 也無害，restore
          // 統一回復）。
          if (articleEl.contains(node)) {
            // 2026-10-07 review A-07：晚渲染內容進了被空殼規則藏掉的盒 → 撤銷該殼的
            // hide。放最前面：殼撤銷後下方各步照常對新節點做雜訊判定。
            reviveEmptyShellFor(articleEl, node, hiddenList);
            // v1.9.26：facade 點播後晚 mount 的播放器 → 還原拆過的 padding hack 殼
            restorePlaceholderBoxForLateEmbed(articleEl, node, hiddenList);
            pinDynamicEmbedFallbackImgs(articleEl, node, hiddenList);
            // v1.9.6：AMP 捲到附近才 build 真圖（帶 sizes="auto"），晚 mount 補跑。
            // 放 isInPreserved 之前——載體是 figure（preserved）
            hideIntrinsicSizerSpacersAround(articleEl, node, hiddenList);
            releaseAutoSizesContainment(node, hiddenList);
            // v1.6.30（#13）：晚 mount 的 responsive embed iframe / heading
            // link 補標記（styler :has 放大器改 marker attr 後的動態端；
            // gate 與掃描都在 styler 內，此處只轉呼）。放 isInPreserved 之前
            // ——embed 常包在 figure（preserved）內，補標不可被短路。
            if (NS.styler && NS.styler.remarkDynamicMarkers) {
              NS.styler.remarkDynamicMarkers(node);
            }
            // v1.7.0：空殼媒體 embed（CNE player 晚注入的 src="" 空 iframe +
            // 保留 player 高度）lazy 兜底。載體是 figure（PRESERVE_SEL），必須
            // 排在下方 isInPreserved guard 之前，否則被短路漏接。命中即 continue
            // （已整塊 hide，無需再走 keyword / button 等後續判定）。
            if (hideHollowMediaEmbedFrom(articleEl, node, hiddenList)) continue;
          }
          if (isInPreserved(node)) continue;
          // v1.9.10：JRead 自建的標題節點不是頁面晚注入的雜訊——翻頁模式 install /
          // uninstall 會把翻譯頁的外置標題 clone（placePromotedTitleClone 放 articleEl
          // 前一個 sibling）搬進 / 搬出 articleEl，搬出那一刻本 observer 看到「祖先鏈
          // 上多了一個 node」就走下方外部 append 分支 hide 掉 → 翻頁 → 捲動 → 翻頁
          // 來回後標題永久 display:none（Jimmy 2026-09-17 Stratechery 翻譯後翻頁模式
          // 標題消失；cage 真實 Chrome 實證 attrs 多出 data-jread-hidden）。判定用
          // JRead 自己的標記（title-clone / promoted-outside / injected-title），
          // 結構訊號、不綁站點；一般站方 lazy-inject 節點不會帶這些 attr。
          if (isJreadOwnedTitleNode(node)) continue;

          // 祖先鏈上 append 的 node（articleEl scope 外）：hide 整塊（v0.7.31
          // cnyes 修法）。
          //
          // 改 hide 不 removeChild 的原因：cnyes（Next.js）/ React 類 SPA
          // 站持續做 client-side reconciliation，jread 主動 removeChild 的
          // node 在 React vdom 裡仍存在、下次 reconcile 找不到 DOM child
          // 觸發 `Failed to execute 'removeChild' on 'Node': The node to be
          // removed is not a child of this node.`、整個 React tree 崩潰、
          // 頁面 layout 變空白。改成 hide() 用 inline `display: none
          // !important`、保留 DOM node、不打斷 React reconciliation——SPA
          // 站照樣可繼續更新；watchHiddenInlineRestyle observer 會把後續
          // !important priority 被清的情況補回來。
          //
          // popIn 相似文章 / lazy header / cookie banner 等視覺結果同等
          // （都是 display:none）、但不再砍 DOM 結構就不打架。
          if (!articleEl.contains(node)) {
            if (node === articleEl) continue;
            if (node.contains && node.contains(articleEl)) continue;
            // review A-11：帶標記但清單裡沒有它的記錄＝標記是隨 cloneNode 帶過來的
            // （popIn template clone 類）。先剝掉 clone 與子孫身上的殘留標記，再走
            // 下方正常 hide() 登記——舊做法只寫 inline none、不登記，退出後永久隱藏。
            if (node.dataset && node.dataset.jreadHidden === '1' &&
                !hiddenList.some(h => h && h.el === node)) {
              stripClonedHideMarks(node);
            }
            if (!node.dataset || node.dataset.jreadHidden !== '1') {
              hide(node, hiddenList);
              if (dynOutsideHidden) dynOutsideHidden.add(node);
            } else {
              // 已有記錄的同一顆節點被站方拆下又掛回（同一批 mutation 內 remove →
              // append、或搬位置），inline display 可能被站方改寫：補回
              // `display: none !important`（hide() 對已標 jreadHidden 的 node 會
              // early return、不覆寫 inline display）
              node.style.setProperty('display', 'none', 'important');
              registerHiddenForRestyle(node); // v0.8.20 C9
            }
            continue;
          }

          // articleEl 內部 append：只對雜訊特徵 node hide，legit 主文 update
          // 保留。場景：LINE Today「其他人也看了」section 在 clean() 之後
          // 才 lazy-load inject 進 swipe-back 內、被 isRelated 放行漏網——
          // 現改成 heading / keyword 特徵判定 hide。
          // v1.9.15：使用者選取文字叫出的浮動工具列放行（見 allowSelectionToolbar）
          // ——必須排在 checkDynamicNoise 之前，否則按鈕先被逐顆 hide。
          if (allowSelectionToolbar(articleEl, node, hiddenList)) continue;
          checkDynamicNoise(articleEl, node, hiddenList);
          // 2026-10-07 review A-05 / A-06：chip 清完後的孤兒提示句（見 collapseOrphanLabelShellFrom）
          collapseOrphanLabelShellFrom(articleEl, node, hiddenList);
          // 晚插入的文末卡片（回饋區 / 打賞卡）：按鈕剛被上面清掉，剩下的短卡片一併清
          hideTailEmptiedButtonCards(articleEl, hiddenList, node);
         } catch (err) {
          try { console.warn('[JRead] 動態節點處理失敗，跳過：', err); } catch (_) { /* noop */ }
         }
        }
      }
      if (lateNavThumbs.length) hideEmptiedNavThumbStrips(articleEl, lateNavThumbs, hiddenList);
    });

    // 觀察主文祖先鏈上每一層 parent 的 childList（到 body 為止，含 body）
    let cur = articleEl.parentElement;
    while (cur) {
      mo.observe(cur, { childList: true });
      if (cur === document.body) break;
      cur = cur.parentElement;
    }
    // 新增：觀察 articleEl 本身的 subtree——接 SPA 站晚到的 lazy-load 推薦
    // widget。subtree 涵蓋整棵內部樹；只對新 addedNodes 走雜訊判定不遞迴
    // scan 全樹，效能可控。
    // v3.8.3：attributes 只看 role / aria-controls——Splide 這類輪播在閱讀模式進場後才
    // 初始化，縮圖的 role="button"、aria-controls 是那時才補上的（topspeed 實測：clean 當下
    // 縮圖還沒有這兩個屬性，靜態按鈕規則看不到它們）
    mo.observe(articleEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'aria-controls'] });
    activeObserver = mo;
  }

  function stopWatchingDynamicAppends() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
    }
    dynOutsideHidden = null;
    stopAllToolbarWatches();
  }

  // ---- inline style 覆寫攔截（v0.7.23 newtalk.tw 修法）---------------------
  //
  // 場景：cleaner.hide() 用 `el.style.setProperty('display', 'none', 'important')`
  // 打 inline `!important`，理論上贏過任何 stylesheet rule（含原站 `!important`）。
  // 但 probe 實測 newtalk.tw 上 `<div id="footer" class="has-comment">` 被標
  // `data-jread-hidden="1"` 後，inline `style.cssText` 竟被清成 `display: none`
  // （priority 空字串、!important 被拔掉）——原站某個 JS handler 在 jread 之後
  // 把 element.style 重新賦值清掉 priority。此時原站 stylesheet 的
  // `#footer { display: block !important }`（ID selector specificity 1,0,0）贏過
  // jread stylesheet `[data-jread-hidden="1"] { display: none !important }`
  // （attr selector specificity 0,1,0），footer 重新 visible。
  //
  // 通則（非站點特判）：任何站的 scroll / resize / timer handler 都可能重新
  // assign style，尤其常見於響應式 UI。對策——開 MutationObserver watch 每個
  // hidden element 的 `style` attribute 變動，一旦 priority 不是 `important`
  // 就立即重新 setProperty。self-trigger 不會無限循環：下一次 mutation callback
  // 來時 priority 已正確、不再 re-set。
  //
  // 性能：hidden list 典型 50-200 個 element、observer 只對 attributeFilter:
  // ['style'] 觸發，原站 JS 高頻 scroll handler 下可能每秒 10 次 mutation、
  // callback 內做輕量 check + 必要時一次 setProperty，不足以影響 UX。
  let styleRestoreObserver = null;
  let hiddenElsRef = null;

  // v0.8.20 C9：把單一已隱藏元素掛上 inline-restyle observer。給動態階段
  // （checkDynamicNoise / dynamic-append）即時補掛用——initial clean() 末段的
  // watchHiddenInlineRestyle 只 snapshot 當時 hidden 清單，之後動態 hide 的
  // 雜訊不在 WeakSet 也沒被 observe。observer 未 active（initial clean 階段）
  // 時 no-op、避免重複掛（由 batch 一次處理）。
  function registerHiddenForRestyle(el) {
    if (!styleRestoreObserver || !hiddenElsRef) return;
    if (!el || el.nodeType !== 1) return;
    if (hiddenElsRef.has(el)) return;
    hiddenElsRef.add(el);
    styleRestoreObserver.observe(el, { attributes: true, attributeFilter: ['style'] });
  }

  function watchHiddenInlineRestyle(hidden) {
    if (styleRestoreObserver) { styleRestoreObserver.disconnect(); styleRestoreObserver = null; }
    if (!Array.isArray(hidden)) return;
    // v0.8.20 C9：即使初始 hidden 為空也要建立 observer——後續 checkDynamicNoise
    // 動態 hide 的 SPA 雜訊靠 registerHiddenForRestyle 補掛到這個 observer 上；
    // 若初始空就 early-return（舊行為），styleRestoreObserver 永遠 null、動態
    // 雜訊的硬教訓十保護失效。與 startWatchingDynamicAppends（不因空 early-return）
    // 一致。idle observer 成本可忽略。
    hiddenElsRef = new WeakSet(hidden.map(h => h.el).filter(Boolean));

    styleRestoreObserver = new MutationObserver(mutations => {
      for (const m of mutations) {
        if (m.attributeName !== 'style') continue;
        const el = m.target;
        if (!el || el.nodeType !== 1) continue;
        if (!hiddenElsRef.has(el)) continue;
        // element 仍應保持 jread hide 狀態
        if (!el.dataset || el.dataset.jreadHidden !== '1') continue;
        // 檢查 inline display 是否仍是 `none !important`；若被清掉就補回
        const pri = el.style.getPropertyPriority && el.style.getPropertyPriority('display');
        const dsp = el.style.display;
        if (dsp !== 'none' || pri !== 'important') {
          el.style.setProperty('display', 'none', 'important');
        }
      }
    });

    for (const item of hidden) {
      if (!item || !item.el || item.el.nodeType !== 1) continue;
      styleRestoreObserver.observe(item.el, { attributes: true, attributeFilter: ['style'] });
    }
  }

  function stopWatchingHiddenInlineRestyle() {
    if (styleRestoreObserver) {
      styleRestoreObserver.disconnect();
      styleRestoreObserver = null;
    }
    hiddenElsRef = null;
  }

  // ---- 對外介面 ---------------------------------------------------------
  // v0.7.144：cache `articleEl.querySelectorAll('*')` 給多條 rule 共用。原本 8 處
  // 各自 querySelectorAll('*') 對 5K element 主文 = 8 趟 tree walk + 8 份 NodeList
  // allocation。cache 後只 build 一次 array、8 條 rule 接 cached version。
  // closure variable 由 clean() 開頭設、結尾清；外部 caller（理論上）每次 clean()
  // 都重新 build cache（避免 SPA 站 DOM 變動後拿 stale array）。
  //
  // 限制：rule 內若 hide/move element 不影響 array（NodeList 是 static snapshot），
  // 但 array 內元素可能變 detached（被 promoteUniqueTitleH1Into 的 clone 影響——
  // 該 rule 跑在 clean 末段、後續 rule 不依賴 array）。
  let _cachedArticleAll = null;
  function _getArticleAllElements(articleEl) {
    if (_cachedArticleAll) return _cachedArticleAll;
    _cachedArticleAll = Array.from(articleEl.querySelectorAll('*'));
    return _cachedArticleAll;
  }

  const cleaner = {
    /**
     * 隱藏主文外與主文內的雜訊，回傳還原用的清單。
     * 規則順序：語意標籤 → fixed/sticky → 社群分享 cluster → 主文內 keyword。
     * 「順序不可對調」的依賴配對由 cleaner-clean-rule-order.spec.js forcing
     * （v1.7.43 T13）——新增順序依賴時：程式碼加註解 + 該 spec 的 PAIRS 加一條。
     * @param {Element} articleEl 主文容器（必要）
     * @param {Object} [opts] 可選參數
     * @param {Element} [opts.promotedFrom] detector promote 升級前的 el；
     *   若有、跑 narrowPromotedSiblings 把 articleEl 直接子中「不含 content
     *   分支 + 不含 h1 分支」的 sibling chrome hide（ebc 類深層 single-child
     *   wrapper + 橫向 sibling chrome 結構修法）
     * @returns {Array<{el: Element, prevDisplay: string}>} 被隱藏的元素清單
     */
    clean(articleEl, opts) {
      // v1.6.27：opts.out = 呼叫端傳入的累加器陣列（rollback 缺口修法）。
      // 舊契約「做完才 return hidden」在 clean 中途 throw 時清單交不出去、
      // 已 hide 的元素永遠無法還原。改成呼叫端先把空陣列掛上 NS.state 再
      // 傳進來，每條規則邊做邊 push——中途炸掉時 state 上已有做過的每一筆，
      // exit 流程照樣逐筆還原。不傳 out 維持舊行為（內建陣列、return 交付），
      // 所有既有呼叫端 / spec 不受影響。
      const hidden = (opts && Array.isArray(opts.out)) ? opts.out : [];
      if (!articleEl || articleEl.nodeType !== 1) return hidden;
      // v0.7.144：每次 clean() 重建 element cache（避免 SPA / 多 articleEl 場景共用 stale array）
      _cachedArticleAll = null;
      _bodyParaCandCache = null; _bodyParaCacheOn = true; // 批 5：見 collectVisibleBodyParagraphs
      // v0.8.36（T3）：per-rule 容錯。30+ 條 heuristic rule 的輸入是任意網站
      // DOM，任一條丟例外的舊行為是整個 clean() 中斷——hidden 陣列不會回傳給
      // caller、observers 沒啟動、已 hide 的元素沒有任何 handle 可 restore
      // （使用者只能 reload 自救）。改成壞一條跳過、其餘照跑 + 保住 hidden
      // handle。console.warn 保留訊號（不 silent 吞，debug 時看得到哪條壞）。
      const safeRun = (fn, ...args) => {
        try { fn(...args); } catch (err) {
          try { console.warn('[JRead] cleaner rule 失敗，跳過：', fn && fn.name, err); } catch (_) { /* noop */ }
        }
      };
      // v0.7.190：articleEl 若為 `display: contents`（MDN `<main class="layout__content">`），
      // 元素自己不產生 box → styler 的 reader card 樣式（白底、max-width、圓角、陰影）
      // 全部沒效果。用 inline !important 強制 block，確保 reader card 可見。
      if (articleEl.style) {
        let cs;
        try { cs = window.getComputedStyle(articleEl); } catch (_) { /* noop */ }
        if (cs && cs.display === 'contents') {
          const prevDisplay = articleEl.style.getPropertyValue('display');
          const prevPriority = articleEl.style.getPropertyPriority('display');
          hidden.__displayContentsSnap = { el: articleEl, prevDisplay, prevPriority };
          articleEl.style.setProperty('display', 'block', 'important');
        }
      }
      // narrow 放最前：promote 升級後 articleEl 變大、需要先把 sibling chrome
      // 清掉、再跑其他 rule。否則後續 hideInsideArticle* 會對 chrome 子樹做
      // 全套檢查、浪費且產生誤殺風險（chrome 裡的 nav / button / list 等 UI
      // 元件可能命中各種 keyword rule、標成 hidden，但本該整塊清掉）。
      // opts.promotedTitleHead（v0.7.21）：detector promote 實際命中的 title
      // heading element（跨 tag h1-h4），narrow guard 會精準保留它的 sibling
      // 分支——Stratechery WordPress block theme 的 h2.wp-block-post-title
      // 在此獲得保護、不被誤認 sibling chrome 清掉。
      if (opts && opts.promotedFrom && opts.promotedFrom !== articleEl) {
        safeRun(narrowPromotedSiblings, articleEl, opts.promotedFrom, hidden, opts.promotedTitleHead);
      }
      // v1.7.55：外置 header 區塊搬進 articleEl。**必須排在所有 hide 規則之前**
      // ——搬進來之後才吃得到整套 in-article 規則（lightbox 按鈕 / nav / 分享列
      // 各自被清），且不會先被 hideOutsideArticleSemantic 當外部 <header> 藏掉。
      // 排在 narrowPromotedSiblings 之後：narrow 只認 detector promote 前的
      // sibling chrome，搬進來的區塊不該進它的判定範圍。
      safeRun(relocateOutsideArticleHeaderBlock, articleEl, hidden);
      // v2.5.50：文末整塊正文（distill 附錄）搬進 articleEl 末尾，排序理由同上
      safeRun(relocateOutsideArticleTrailingSection, articleEl, hidden);
      // v2.5.52：主文前面（主文外）的發布時間搬進標題後（ettoday 麵包屑裡的 time.date）
      safeRun(relocateOutsideArticleDateline, articleEl, hidden);
      // v2.5.28：內文按鈕先標記、去殼（必須排在所有 hide 規則之前，見 markContentTextButtons）
      safeRun(markContentTextButtons, articleEl, hidden, 0);
      // dialog 放最前：語意最明確，先標掉避免後續規則把它的內部誤判
      safeRun(hideDialogs, articleEl, hidden);
      safeRun(hideOutsideArticleSemantic, articleEl, hidden);
      safeRun(hideFixedOutsideArticle, articleEl, hidden);
      safeRun(hideInsideArticleFixedOverlays, articleEl, hidden);
      safeRun(hideBlurredPlaceholderTwins, articleEl, hidden);
      // v1.7.14 clip 裁切內容：必須在所有會位移 article 內部 layout 的規則
      // （keyword hide / collapse / styler reflow）之前跑——判斷依據是「原站
      // 幾何下 rect 是否完全在 clip box 外」，內部位移後訊號即失真。前面三條
      // outside-article 規則只造成整體平移（box 與內容同步移動），不影響
      safeRun(hideInsideArticleClipCroppedContent, articleEl, hidden);
      // v1.7.63：攤開站方折起來的收合內容（th.wikipedia infobox 可展開清單、
      // gov.uk「Show all updates」）。**必須排在所有 hide 規則之前**——攤開後
      // 的內容要吃完整套 in-article 規則（該清的照清），而不是繞過它們；也因為
      // 收合內容的容器在 clean 末段會被別條規則 hide，晚跑就什麼都看不到了
      // （probe round 5 實測）。排在 clip 規則之後：那條要求「原站幾何未被位移」，
      // 攤開會改變後續元素的垂直位置。
      safeRun(expandCollapsedSections, articleEl, hidden);
      safeRun(expandCodeScrollBoxes, articleEl, hidden);
      safeRun(hideSocialShareClusters, articleEl, hidden);
      // 5 條 CONTAINER_SEL 規則共用同一次掃描結果（v0.6.26 效能重構）——
      // 原本各 rule 獨立 querySelectorAll 5 次 article descendant，合併成 1 次。
      // 規則內仍有 `continue` 排除 & `if (dataset.jreadHidden === '1') continue;`
      // 共享 hidden 標記，等同前後鏈接。
      // v0.8.122：custom element（hyphenated tag，如 <msnt-survey-promo>）也納入
      // keyword 掃描。autosport（Motorsport CMS）把文末問卷招攬 widget 做成 web
      // component `<msnt-survey-promo class="msnt-survey-promo">`（內含「We want to
      // hear from you / Take our survey / - The X Team」），class 帶 noise token
      // `promo` 卻因 tag 不在 CONTAINER_SEL（純標準容器）漏掃 → reader 0 高度看不見
      // 但殘留進 Readwise outerHTML（Jimmy 2026-06-19 文末垃圾回報）。custom element
      // 的 hyphenated tag 是 widget / component 慣例命名，內容型（<mdn-code-example>
      // 等）class 不含 noise token、shouldHideByKeyword 不命中 → 不受影響；只有
      // class/id 命中 noise keyword 的 widget 會被 hide（結構通則、非站點特判）。
      // 只併進「keyword 規則」的 candidates、不污染共享 containers——後者也餵
      // hideInsideArticleEmptySpacers，shadow-DOM web component（<mdn-code-example>，
      // light DOM 空 + rect 有高度）會被 empty-spacer 誤殺（v0.8.79 的 shadowRoot
      // guard 只在 collapse 軌，spacer 軌靠「不在 CONTAINER_SEL」隔離）。
      const containers = articleEl.querySelectorAll(CONTAINER_SEL);
      const keywordCandidates = keywordScanCandidates(containers, _getArticleAllElements(articleEl));
      safeRun(hideInsideArticleByKeyword, articleEl, hidden, keywordCandidates);
      // v2.5.26：自我聲明非內容的 class（noprint 家族、navbox、姊妹計畫框）掛在
      // table / p / 行內連結小群上——CONTAINER_SEL 以外的 tag
      safeRun(hideDeclaredChromeNonContainers, articleEl, hidden);
      // v2.5.28：條目頁首的消歧義頂註（節首的「主條目」不動，見 hideLeadXrefNotes）
      safeRun(hideLeadXrefNotes, articleEl, hidden);
      safeRun(hideInsideArticleByThirdPartyAds, articleEl, hidden);
      safeRun(hideInsideArticleThirdPartyIframes, articleEl, hidden);
      safeRun(hideInsideArticleVideoInterludes, articleEl, hidden);
      safeRun(hideInsideArticleHollowMediaEmbeds, articleEl, hidden);
      safeRun(hideInsideArticleVideoPlayerWidgets, articleEl, hidden);
      safeRun(hideInsideArticleDecorativeHeroVideos, articleEl, hidden);
      // v0.8.48 三條新規則：須在 collapse / styler reflow 前跑（float / 寬度
      // / iframe 高度量測要反映原站 layout）
      safeRun(hideInsideArticleInsetLinkCards, articleEl, hidden);
      safeRun(hideInsideArticleFullLinkCardFigures, articleEl, hidden);
      safeRun(hideInsideArticleInlineRelatedLinkParagraphs, articleEl, hidden);
      safeRun(hideInsideArticleBoldOnlyLinkLines, articleEl, hidden);
      safeRun(hideInsideArticleFloatedPromoAsides, articleEl, hidden);
      safeRun(hideInsideArticleFigureWidgetIframes, articleEl, hidden);
      safeRun(hideInsideArticleByHeadingText, articleEl, hidden);
      safeRun(hideCommunityQaWidget, articleEl, hidden);
      safeRun(hideSponsoredPartnershipWidgets, articleEl, hidden);
      safeRun(hideSponsoredLinkWidgets, articleEl, hidden);
      safeRun(hideRecommendationWidgets, articleEl, hidden);
      safeRun(hideSubstackPlatformNoise, articleEl, hidden);
      safeRun(hideInsideArticleHeadingActionLinks, articleEl, hidden);
      safeRun(hideInsideArticleByLinkText, articleEl, hidden);
      safeRun(hideBylineCategoryChips, articleEl, hidden);
      safeRun(hideInsideArticleHashtagClusters, articleEl, hidden);
      safeRun(hideInsideArticleAbsoluteCreditOverlays, articleEl, hidden);
      safeRun(hideInsideArticleAuthorBioCards, articleEl, hidden);
      safeRun(hideTailAuthorBioBlocks, articleEl, hidden);
      safeRun(hideSocialHandleLinks, articleEl, hidden);
      safeRun(hideTailSocialFollowRows, articleEl, hidden); // v3.7.7
      safeRun(hideLoneInPageJumpLinks, articleEl, hidden);
      safeRun(hideLabeledPromoLinkParagraphs, articleEl, hidden);
      // v1.7.25：byline 頭像規則排在 author-bio 卡之後——bio 卡判準含頭像訊號，
      // 頭像先被本規則藏走會讓 bio 卡整卡失去命中（medium-byline-header spec
      // 負控制實證）；順序反過來則 bio 卡先整卡砍、本規則對已 hidden 者 skip
      safeRun(hideBylineAvatarImgs, articleEl, hidden);
      safeRun(hideInsideArticlePrintEditionNote, articleEl, hidden);
      safeRun(hideTailCuratedLinkLists, articleEl, hidden);
      safeRun(hideDuplicateImageIndexBlocks, articleEl, hidden);
      safeRun(hideInsideArticleByInlineAdText, articleEl, hidden);
      safeRun(hideInsideArticleCTAParagraphs, articleEl, hidden);
      safeRun(hideInsideArticleSubscribeForms, articleEl, hidden);
      safeRun(hideInsideArticleSignupCtaCards, articleEl, hidden);
      safeRun(hideInsideArticleBannerLinks, articleEl, hidden);
      safeRun(hideInsideArticleFontTags, articleEl, hidden);
      safeRun(hideInsideArticleLabeledLinkLists, articleEl, hidden);
      safeRun(surfaceResponsiveHiddenByline, articleEl, hidden);
      safeRun(hideInsideArticleCommentPanels, articleEl, hidden);
      safeRun(hideInsideArticleAllButtons, articleEl, hidden);
      safeRun(hideInsideArticleJsLinks, articleEl, hidden);
      safeRun(hideSelfAltFormatLinks, articleEl, hidden);
      safeRun(hideDownloadLinkRows, articleEl, hidden);
      safeRun(hideRepeatedItemToolLinkLists, articleEl, hidden);
      safeRun(hideSelfLinkTabLists, articleEl, hidden);
      safeRun(hideInsideArticleIconOnlyLinks, articleEl, hidden);
      // header zone 裝飾 icon：須在 collapse 類規則（會 mutate layout）之前跑，
      // icon rect 量測才反映原站尺寸
      safeRun(hideHeaderZoneDecorativeIcons, articleEl, hidden);
      // 失去 CSS 尺寸來源的 sprite <svg>（退回 300×150 撐爆段落）：同樣須在
      // collapse 類規則之前，rect 量測才反映原站 layout
      safeRun(hideUnsizedSpriteSvgs, articleEl, hidden);
      // v1.9.6：intrinsic sizer 佔位圖 + sizes="auto" 尺寸封鎖（AMP / next/image）。
      // 須在 empty-spacer / collapse 類之前——佔位圖藏掉後它的 wrapper 才會被認成空殼
      safeRun(hideIntrinsicSizerSpacerImgs, articleEl, hidden);
      safeRun(releaseAutoSizesContainment, articleEl, hidden);
      safeRun(hideInsideArticleActionRows, articleEl, hidden, containers);
      safeRun(hideInsideArticleReactionBars, articleEl, hidden);
      safeRun(hideInsideArticleWidgetCustomElements, articleEl, hidden);
      safeRun(hideInsideArticleButtonClusters, articleEl, hidden, containers);
      safeRun(hideInsideArticleHorizontalRules, articleEl, hidden);
      safeRun(hideInsideArticleDecorativeLineSvgs, articleEl, hidden);
      safeRun(hideInsideArticleCtaIcons, articleEl, hidden);
      safeRun(hideInsideArticleViewCounts, articleEl, hidden);
      // v3.29.3：站方播放鍵（按鈕）清完之後，要按播放的內容影片補原生控制列
      safeRun(giveClickToPlayVideosControls, articleEl, hidden);
      safeRun(hideInsideArticleNav, articleEl, hidden);
      safeRun(hideInsideArticleFooter, articleEl, hidden);
      safeRun(hideInsideArticleDirectChildLinkBlocks, articleEl, hidden);
      safeRun(hideInsideArticleEmptySpacers, articleEl, hidden, containers);
      safeRun(hideInsideArticleSidebarColumns, articleEl, hidden, containers, opts && opts.promotedTitleHead);
      safeRun(hideOrphanMediaTeaserCaptions, articleEl, hidden);
      safeRun(hideSecondaryArticleAsides, articleEl, hidden);
      safeRun(hideInsideArticleAbsoluteOverlays, articleEl, hidden);
      safeRun(hideOverlayIconsOnContentImages, articleEl, hidden); // v2.5.56
      safeRun(hidePlayerDurationBadges, articleEl, hidden); // v2.5.56
      safeRun(resetNegativeZIndex, articleEl, hidden);
      safeRun(resetNegativeHorizontalMargins, articleEl, hidden);
      // 放最後：先讓精細規則標記，ancestor sibling 才跳過已隱藏者
      safeRun(hideAncestorSiblings, articleEl, hidden);
      // v2.5.40：祖先層的裸文字（藏兄弟元素藏不到它，見 blankAncestorStrayText）
      safeRun(blankAncestorStrayText, articleEl, hidden);
      // v0.8.51 標題前導雜訊：主文標題前的兄弟分支一律 hide（Medium 付費牆
      // 「Member-only story」徽章類）。放在精細規則之後（已 hidden 者 skip、
      // 不重複處理）、collapse 類之前（emptied flex / grid 規則能看到本條
      // 標的 hidden 狀態）
      safeRun(hideInsideArticlePreTitleNoise, articleEl, hidden, opts && opts.promotedTitleHead);
      // v0.8.91 標題前裝飾性縮小圖（washingtonpost Opinion lightbulb badge）：
      // 必須在 hideInsideArticlePreTitleNoise **之後**——讓 walker 先靠未隱藏的
      // badge 保護住同分支的 kicker（Opinion / Editorial Board），再單獨清掉 img
      safeRun(hidePreTitleDecorativeImages, articleEl, hidden, opts && opts.promotedTitleHead);
      // v3.7.13：標題下單獨的 # 標籤（toss.tech）。跟在標題前雜訊之後，用同一個標題 anchor
      safeRun(hideTitleHashtagChips, articleEl, hidden, opts && opts.promotedTitleHead);
      // v3.7.13：標題前全是作者列／日期／首圖時，標題搬到最前面（techcrunch）。標題前雜訊清完才看
      safeRun(relocateTitleBeforeMetaPreamble, articleEl, hidden, opts && opts.promotedTitleHead);
      // 文末兩條「位置＝最後一段主文之後」的規則排在所有 hide 類規則之後：主文容器選得
      // 大的頁面，站方頁尾聲明、側欄的長段落要先被前面的規則（footer / sidebar / 祖先
      // 兄弟）清掉，「最後一段主文」才是真的最後一段（womany 實測：clean 當下頁尾版權
      // 聲明還看得到，排太前面時作者卡不算在文末）
      // 文末只有「作者＋名字」的小卡：與標題下作者列同一個作者頁連結時才清
      safeRun(hideTailAuthorNameCards, articleEl, hidden);
      // 文末的編輯署名行與免責聲明（v2.5.29）：同樣以「最後一段主文之後」為位置
      safeRun(hideTailEditorialNotes, articleEl, hidden);
      // 文末「按鈕清光後剩下的短卡片」：依賴所有按鈕規則都跑完
      safeRun(hideTailEmptiedButtonCards, articleEl, hidden);
      // v2.5.35：影片播放器殘骸（片名、片長、播放鍵都清掉後只剩縮圖）。依賴覆蓋層 / 空殼 / 按鈕
      // 規則都跑完，才看得出殼裡還剩什麼
      safeRun(hideVideoThumbResidue, articleEl, hidden);
      // flex-row 殘殼欄：依賴「內部已被前置規則清空」的最終狀態，必須在
      // 所有 hide 類規則之後、collapse 之前（hide 殘殼後 collapse 才看得到
      // hidden child 觸發條件 A）
      safeRun(hideEmptiedFlexColumns, articleEl, hidden);
      // grid/flex 殘留空欄 collapse：所有前置規則標記完 hidden 後再掃，才能
      // 偵測到「某 child 已被 hide」的條件
      safeRun(collapseGridWithHiddenCell, articleEl, hidden);
      // articleEl 內部所有 grid/flex container 強制 block + 清 grid-template
      // （BBC 類 styled-components 主文被鎖在固定寬 grid 欄位內）
      safeRun(collapseInnerGridFlex, articleEl, hidden);
      // articleEl 內部 flex-row container wrap 已啟動者 collapse 成 block
      // （healthsystemtracker Bootstrap `.row` 多 child 在 reader card 縮窄下
      // wrap → 段落被擠成窄欄；既有兩條 collapse 規則都漏網的 case）
      safeRun(collapseInnerFlexWrap, articleEl, hidden);
      // bg-image hero 雙胞胎還原：必須在釘死 pass 之前（先翻可見，釘死 pass
      // 讀 computed display 自動跳過）
      safeRun(restoreBgImageTwinHeroImgs, articleEl, hidden);
      // 原站隱藏 img 釘死（須在 styler 注入前完成——styler img display:block
      // 會復活 stylesheet 層的 display:none fallback 圖）
      safeRun(hideInsideArticleOriginallyHiddenImgs, articleEl, hidden);
      // 媒體 placeholder：padding-bottom hack vs 純 aspect-ratio 的區分
      safeRun(resetMediaPlaceholderPadding, articleEl, hidden);
      // figure/picture 容器強制 block：ttv 類雙層 figure + 外層 flex 把 img
      // 壓到 0×0 的場景（v0.7.24）
      safeRun(forceMediaContainerBlock, articleEl, hidden);
      // 清 articleEl 後代殘留 box-shadow（v0.7.30 cnyes 內層 article 殘留
      // 淡藍陰影、看起來像「卡中卡」框）
      safeRun(clearDescendantBoxShadow, articleEl, hidden);
      // v0.7.124：所有 hide / collapse / media 規則跑完後、最後一次掃 empty
      // wrapper。Medium top action bar（DIV.cm 撐 24px、內部子全 hide 後仍
      // 保留 CSS height）類殘留以此規則統清。詳見 collapseEmptyWrappersAfterClean
      // 上方註解。
      safeRun(collapseEmptyWrappersAfterClean, articleEl, hidden);
      safeRun(collapseEmptyBlockSpacers, articleEl, hidden);
      // v1.7.61：被清空的 inline wrapper 殘留負 margin 會把後續文字往回拉、
      // 吃掉連結與後文之間的空格（CNBC「Nvidiahas」）。必須排在所有 hide 規則
      // 之後——判定條件是「子孫已帶 jreadHidden」。
      safeRun(collapseEmptiedInlineSpacers, articleEl, hidden);
      // v1.7.61：內容被清光、只剩一行短 label 的孤兒殼（CNBC「In this article」）。
      // 同樣依賴前面所有 hide 都跑完，才看得出哪支分支是被我們清空的。
      safeRun(collapseOrphanLabelShells, articleEl, hidden);
      safeRun(blankOrphanLabelTextNodes, articleEl, hidden); // v2.5.56
      safeRun(hideTailExternalBannerImages, articleEl, hidden); // v2.5.56
      // v1.5.24：游離 nbsp / 全形空白等「不可 collapse 空白」文字節點清除——放在
      // empty-spacer / collapse 規則之後（空 <p> 等已 hide，phantom 文字節點是
      // 其後遺留的最後一類垂直空白殘渣）。詳見函式上方註解。
      safeRun(stripPhantomWhitespaceTextNodes, articleEl, hidden);
      safeRun(capWrapperSpacing, articleEl, hidden);
      // v0.7.141：eet-china 類站點 page-wide unique h1 在 articleEl 外（與
      // articleEl 是 body 兄弟、detector LCA=body 被 reject 不 promote），h1
      // wrapper 已被 hideAncestorSiblings hide。clone 一份 prepend 進 articleEl
      // 開頭，標題進 reader card 內、dark/sepia theme color 自動套對。
      safeRun(promoteUniqueTitleH1Into, articleEl, hidden);
      // v0.7.149：擴充處理「主標題不是 h1 而是 h2/h3 + article-title class」
      // 場景。Stratechery 自動翻譯後 detector 評分變動、選了內層 entry-content
      // 為 articleEl、主標題 h2.wp-block-post-title 在外層 sibling 被
      // hideAncestorSiblings hide → reader card 無標題。
      safeRun(promoteArticleTitleClassHeadingInto, articleEl, hidden);
      // v1.7.71：最後一層 title fallback——標題載體不是 heading tag（老 table
      // 版型的 `<a class="diary_title">` 等）。排在三條 heading path 之後，
      // 它們命中時 articleHasPromotedTitle 會讓本條早退。
      safeRun(promoteOutsideTitleCarrierInto, articleEl, hidden);
      // v2.5.40：資訊框表頭重複標題（見 hideInsideArticleTitleEchoHeaders）。三條標題 promote 都跑完才知道標題是誰
      safeRun(hideInsideArticleTitleEchoHeaders, articleEl, hidden);
      // 超寬圖片 promote：Swiper / carousel 內的 hero img 拉到 article flow
      safeRun(promoteOverwideImages, articleEl, hidden);
      // Lazy-load 圖片 src 補正：data-src / data-original / srcset → src
      // 放在 reset / collapse 之後，以防前置規則把 img 的 parent hide 掉
      // （被 hide 的 img 不用補、浪費 network 還有 decode 成本）
      safeRun(hydrateLazyImages, articleEl, hidden);
      safeRun(hydrateLazyMediaIframes, articleEl, hidden);
      // v2.5.24：捲動淡入外殼（opacity: 0 等站方 script 解除）裡的圖直接顯示
      safeRun(revealFadedMediaShells, articleEl, hidden);
      // reader mode 進行中持續攔截主文祖先鏈的 dynamic append
      safeRun(startWatchingDynamicAppends, articleEl, hidden);
      // v0.7.23 newtalk.tw 修法：watch hidden el 的 inline style 被原站 JS
      // 覆寫清掉 !important priority，被清就立刻補回
      safeRun(watchHiddenInlineRestyle, hidden);
      // v0.7.144：clean() 結束清 cache、釋放 array refs（避免被 GC root hold 住）
      _cachedArticleAll = null;
      _bodyParaCandCache = null; _bodyParaCacheOn = false;
      return hidden;
    },

    /**
     * v0.8.108：對外暴露單一元素 hide（編輯模式手動移除雜訊用，NS.editMode）。
     * 複用內部 hide()——inline `display:none !important` + data-jread-hidden +
     * registerHiddenForRestyle（站點 JS 之後覆寫 style 時補回 !important）。把
     * 還原記錄 push 進傳入的 hiddenArray；呼叫端傳 NS.state.hiddenEls，退出閱讀
     * 模式時既有 restore() 一併還原（單一資料源，編輯模式不需自寫還原路徑）。
     * 回傳該記錄供 undo 用——undo 只需刪掉 data-jread-hidden + 還原 inline
     * display，restyle observer 的 guard（jreadHidden !== '1' 即略過）會自動
     * 停止對它補回 none，不必 unregister observer。
     * @param {Element} el 要隱藏的元素
     * @param {Array} hiddenArray 還原清單（通常為 NS.state.hiddenEls）
     * @returns {Object|null} 還原記錄 { el, prevDisplay, prevDisplayPriority }
     */
    hideElement(el, hiddenArray) {
      if (!el || el.nodeType !== 1 || !Array.isArray(hiddenArray)) return null;
      if (el.dataset && el.dataset.jreadHidden === '1') return null; // 已隱藏
      const before = hiddenArray.length;
      hide(el, hiddenArray, true); // 使用者親手點的，不套公式守門
      return hiddenArray.length > before ? hiddenArray[hiddenArray.length - 1] : null;
    },

    /**
     * 還原 clean() 所隱藏的元素。
     * @param {Array<{el: Element, prevDisplay: string}>} hiddenEls
     */
    restore(hiddenEls) {
      stopWatchingDynamicAppends();
      stopWatchingHiddenInlineRestyle();
      // v0.7.190：還原 display: contents override
      if (hiddenEls && hiddenEls.__displayContentsSnap) {
        const { el, prevDisplay, prevPriority } = hiddenEls.__displayContentsSnap;
        if (el && el.style) {
          el.style.removeProperty('display');
          if (prevDisplay) el.style.setProperty('display', prevDisplay, prevPriority || '');
        }
      }
      restoreLazyImages(hiddenEls);
      restoreAutoSizes(hiddenEls);
      cancelSizerPartnerWaits(hiddenEls);
      // v1.6.30：移除隱藏媒體 parent 容器標記（hide() 對 IMG / PICTURE 所標）
      if (hiddenEls && Array.isArray(hiddenEls.__hiddenMediaWrapEls)) {
        for (const p of hiddenEls.__hiddenMediaWrapEls) {
          if (p && p.removeAttribute) p.removeAttribute(HIDDENMEDIA_WRAP_ATTR);
        }
      }
      // v1.5.24：還原 stripPhantomWhitespaceTextNodes 清空的游離空白文字節點
      if (hiddenEls && Array.isArray(hiddenEls.__phantomText)) {
        for (const s of hiddenEls.__phantomText) {
          if (s && s.node) {
            try { s.node.textContent = s.orig; } catch (_) { /* node detached */ }
          }
        }
      }
      // v1.7.55：relocate* 搬進／搬動的原件插回原本的 parent / nextSibling（非 hide 還原路徑）。
      // 原 parent 已被站方 JS 換掉（SPA 重繪）時放棄搬回，維持現狀不丟例外。
      // review 2026-12-03 A2-04：一律照寫入的反序還原。每筆記的是「搬走當下的 nextSibling」，
      // 後搬的元素若以先搬來的元素當 next（relocateOutsideArticleDateline 把 <time> 插到 h1
      // 後面 → relocateTitleBeforeMetaPreamble 搬 h1 時記下的 next 就是那顆 <time>），正向還原
      // 會先把 <time> 送回主文外、標題找不到 next 而被接到原 parent 最後面
      if (Array.isArray(hiddenEls)) {
        for (let ri = hiddenEls.length - 1; ri >= 0; ri--) {
          const item = hiddenEls[ri];
          if (!item || !item.el || !item.__relocated) continue;
          const { parent, next } = item.__relocated;
          if (item.el.removeAttribute) {
            item.el.removeAttribute('data-jread-relocated-header');
            item.el.removeAttribute('data-jread-relocated-trailing');
            item.el.removeAttribute('data-jread-relocated-dateline');
            item.el.removeAttribute('data-jread-relocated-title');
          }
          try {
            if (parent && parent.isConnected) {
              parent.insertBefore(item.el, (next && next.parentNode === parent) ? next : null);
            }
          } catch (_) { /* detached：維持現狀 */ }
        }
      }
      if (Array.isArray(hiddenEls)) {
        for (const item of hiddenEls) {
          if (!item || !item.el) continue;
          // v0.7.143：title clone（promoteUniqueTitleH1Into 為 eet-china 類站
          // page-wide unique h1 在 articleEl 外的場景注入的副本）必須整個從
          // DOM 移除——非「hide → 還原 inline display」路徑。
          if (item.__titleClone) {
            if (item.el.parentNode) item.el.parentNode.removeChild(item.el);
            continue;
          }
          if (item.__promotedImg) {
            if (item.el.parentNode) item.el.parentNode.removeChild(item.el);
            continue;
          }
          // 搬移紀錄已在上面的反序迴圈還原（review 2026-12-03 A2-04）
          if (item.__relocated) continue;
          // v1.7.63：expandCollapsedSections 攤開的原生 <details>——還原成
          // 站方原本的收合狀態（`open` 是屬性不是樣式，非 hide 還原路徑）
          if (item.__reopened) {
            if (item.el.removeAttribute) {
              item.el.removeAttribute('open');
              item.el.removeAttribute(EXPANDED_ATTR);
            }
            continue;
          }
          const { el, prevDisplay, prevDisplayPriority } = item;
          // 還原原始 inline display + priority（`!important` 也要還原，
          // 否則原站的 `display: flex !important` 若原本寫在 inline，
          // reader mode 退出後會變成無 priority）。
          // 2026-10-07 review B-07：先走 NS.inlineRelease（分層登記簿）——與 styler
          // 對同一元素的 display 寫入互相獨立、還原順序不再有關係；沒登記（最小 NS
          // 環境 / 手工構造的記錄）才退回 prevDisplay 快照。
          if (!(NS.inlineRelease && NS.inlineRelease(el, 'display', 'cleaner-hide'))) {
            el.style.removeProperty('display');
            if (prevDisplay) {
              el.style.setProperty('display', prevDisplay, prevDisplayPriority || '');
            }
          }
          if (el.dataset) delete el.dataset.jreadHidden;
          if (el.removeAttribute) el.removeAttribute(HIDDEN_WHY_ATTR); // 2026-10-07 review A-07
        }
      }
      // v0.8.18 C3：原本 10 個 restoreXxx 各還原一個 sidecar，統一成單一
      // restoreAllStyleResets（遍歷 hidden.__styleResets 一個 loop）。lazy image
      // src 補正非「inline style 還原」、形狀不同，保留獨立 restoreLazyImages。
      //
      // v0.8.35：restoreAllStyleResets 必須在 hidden display 迴圈「之後」跑。
      // collapse 類 producer（collapseGridWithHiddenCell / forceMediaContainerBlock
      // 等）先把 container 寫成 display:block !important 並把原站 inline 快照進
      // __styleResets；之後 collapseEmptyWrappersAfterClean 又 hide() 同一元素時，
      // hide() 快照到的 prevDisplay 是 collapse 寫入值（block + important）而非
      // 原站值。舊順序（styleResets 先還原）會被 hidden 迴圈把 block !important
      // 寫回去——退出閱讀模式後原站 grid/flex container 永久鎖成 block。
      // 正確順序：先還原 hide 快照（回到 collapse 後狀態）、再由 styleResets 還原
      // 真正的原始 inline 值。反向交錯（先 hide 後 collapse）不存在——所有
      // collapse producer 都跳過 jreadHidden === '1' 的元素。
      restoreAllStyleResets(hiddenEls);
      removeBtnTextClickBlock(hiddenEls);
    }
  };

  NS.cleaner = cleaner;
})();
