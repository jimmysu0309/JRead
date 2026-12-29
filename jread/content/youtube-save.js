// content/youtube-save.js
// 存 YouTube 影片（v3.29.0，Jimmy 2026-12-29「JRead 無法存 YouTube，請加入功能」）。
//
// YouTube 影片頁沒有主文（detector no-op、閱讀模式在這裡是影院模式），原本「送到 …」
// 只會回「影院模式無法送出」。本檔替影片頁合成一篇文章交給既有的送出流程：
//   可點縮圖（連回 YouTube）＋ 影片說明 ＋ 逐字稿（帶時間點連結，有章節就分章節）
// 並帶 tags: ['YouTube']（Jimmy 同日「加入 YouTube 時，自動加入 YouTube tag」）。
//
// 資料來源（2026-12-29 真站 probe 的結論）：
//   - 標題／頻道／說明／發布日：重新 fetch 本頁 HTML，讀裡面的 ytInitialPlayerResponse
//     （videoDetails / microformat）；讀不到（手機版 m.youtube.com 該變數是 null）退回同一份
//     HTML 的 ld+json VideoObject；再退回 document.title。不讀 DOM 上的標題與說明：YouTube 是
//     SPA，切影片後 <script> 與 meta 還是上一支影片的，而且說明預設收合、DOM 只有前幾行
//   - 逐字稿：POST /youtubei/v1/get_panel（YouTube 自己「轉錄稿」面板背後的資料請求），
//     body 只要 { context.client: { clientName, clientVersion, hl }, panelId, params }，params 是
//     影片 id 包成的固定格式（transcriptParams）。電腦版、手機版（m.youtube.com）都通，不必
//     動頁面。回來的語言跟著 hl（使用者的 YouTube 介面語言），有該語言的字幕就給那一份。
//     試過不通的三條路：字幕網址 timedtext（沒有 YouTube 的驗證碼回空內容）、get_transcript
//     （回 400）、替使用者點開面板讀 DOM（同一支影片約三成的載入面板不顯示內容）
//   - 拿不到逐字稿（沒字幕、YouTube 沒回應）不算失敗，只存縮圖＋說明
//
// 這條驗「影片資料解析、逐字稿回應解析、文章 HTML 組成」；不驗 YouTube 之後改版（改版時
// 逐字稿會靜默消失、只剩縮圖＋說明，靠 debug log「逐字稿」那筆的 segments 數看得出來）。
//
// 本檔是站點專屬邏輯的隔離檔（同 cinema-mode.js / youtube-borderless.js），不進主偵測流程。

(function () {
  'use strict';

  const NS = window.__JRead;
  if (!NS) return;
  function _t(s, p) { var I = globalThis.__JReadI18n; return I ? I.t(s, p) : (p ? String(s).replace(/\{(\w+)\}/g, function (m, k) { return k in p ? p[k] : m; }) : s); }

  const TAG = 'YouTube'; // i18n-ignore：存進儲存服務的標籤名稱，不是介面字
  const HTML_TIMEOUT_MS = 5000;
  const PANEL_TIMEOUT_MS = 4000;
  const PANEL_ID = 'PAmodern_transcript_view';
  // 讀不到頁面上的版本號時用的保底值（2026-12-29 當天的版本）
  const FALLBACK_CLIENT_VERSION = '2.20261222.00.00';
  const TS_RE = /^\s*(\d+:)?\d{1,2}:\d\d\s*$/;

  function log(message, data, level) {
    const L = (typeof globalThis !== 'undefined') && globalThis.__JReadLogger;
    if (!L) return;
    try { L.log(level || 'info', 'save', message, data); } catch (_) { /* log 不可影響主流程 */ }
  }

  // /watch?v=<id> 或 /live/<id>（與 cinema-mode.js isYouTubeWatch 收的兩種路徑對應）
  function videoIdFromUrl(href) {
    try {
      const u = new URL(href);
      const m = u.pathname.match(/^\/live\/([A-Za-z0-9_-]{6,})$/);
      const id = m ? m[1] : (u.pathname === '/watch' ? (u.searchParams.get('v') || '') : '');
      return /^[A-Za-z0-9_-]{6,}$/.test(id) ? id : '';
    } catch (_) { return ''; }
  }

  function watchUrl(videoId, sec) {
    return 'https://www.youtube.com/watch?v=' + videoId + (sec > 0 ? '&t=' + sec + 's' : '');
  }

  // 從 HTML 字串裡取出「marker = {…}」的 JSON 物件。用括號配對（認得字串與跳脫）找結尾，
  // 不用正則猜結尾：說明文字裡出現「};」這類字樣時正則會切錯
  function extractJsonAfter(html, marker) {
    if (typeof html !== 'string') return null;
    let from = 0;
    for (;;) {
      const at = html.indexOf(marker, from);
      if (at < 0) return null;
      from = at + marker.length;
      const m = /^\s*=\s*\{/.exec(html.slice(from, from + 20));
      if (!m) continue;
      const start = from + m[0].length - 1;
      let depth = 0;
      let inStr = false;
      for (let i = start; i < html.length; i++) {
        const c = html[i];
        if (inStr) {
          if (c === '\\') i++;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) {
          try { return JSON.parse(html.slice(start, i + 1)); } catch (_) { return null; }
        }
      }
      return null;
    }
  }

  function ldVideoObject(html) {
    const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    const out = {};
    let m;
    while ((m = re.exec(html))) {
      let j;
      try { j = JSON.parse(m[1]); } catch (_) { continue; }
      for (const o of (Array.isArray(j) ? j : [j])) {
        if (!o || o['@type'] !== 'VideoObject') continue;
        if (!out.title && typeof o.name === 'string') out.title = o.name;
        if (!out.description && typeof o.description === 'string') out.description = o.description;
        if (!out.publishedDate && typeof o.uploadDate === 'string') out.publishedDate = o.uploadDate;
        const a = o.author;
        const name = typeof a === 'string' ? a : (a && typeof a.name === 'string' ? a.name : '');
        if (!out.author && name) out.author = name;
      }
    }
    return out;
  }

  // 影片頁 HTML → { title, author, description, publishedDate }（缺的欄位是 ''）。
  // videoId 對不上（YouTube 回了別支影片的頁面）整份不採用
  function parseWatchHtml(html, videoId) {
    const out = { title: '', author: '', description: '', publishedDate: '' };
    if (typeof html !== 'string' || !html) return out;
    const pr = extractJsonAfter(html, 'ytInitialPlayerResponse');
    const vd = pr && pr.videoDetails;
    if (vd && (!videoId || vd.videoId === videoId)) {
      const mf = (pr.microformat && pr.microformat.playerMicroformatRenderer) || {};
      out.title = typeof vd.title === 'string' ? vd.title : '';
      out.author = typeof vd.author === 'string' ? vd.author : '';
      out.description = typeof vd.shortDescription === 'string' ? vd.shortDescription : '';
      out.publishedDate = typeof mf.publishDate === 'string' ? mf.publishDate : (typeof mf.uploadDate === 'string' ? mf.uploadDate : '');
    }
    if (!out.title || !out.description || !out.publishedDate || !out.author) {
      const ld = ldVideoObject(html);
      for (const k of Object.keys(out)) if (!out[k] && ld[k]) out[k] = ld[k];
    }
    for (const k of Object.keys(out)) out[k] = String(out[k]).trim();
    return out;
  }

  function tsToSeconds(label) {
    const parts = String(label).trim().split(':').map((n) => parseInt(n, 10));
    if (parts.some((n) => !isFinite(n))) return 0;
    return parts.reduce((acc, n) => acc * 60 + n, 0);
  }

  // get_panel 的 params：影片 id 包成 protobuf 再轉 base64
  //（欄位 149 { 欄位 1: 影片 id, 欄位 3: 4 }；從頁面自己發的請求解出來的格式）
  function transcriptParams(videoId) {
    const id = Array.from(String(videoId)).map((c) => c.charCodeAt(0));
    const inner = [0x0a, id.length].concat(id, [0x18, 0x04]);
    return btoa(String.fromCharCode.apply(null, [0xaa, 0x09, inner.length].concat(inner)));
  }

  // get_panel 回應 → [{ type: 'heading', text } | { type: 'seg', label, sec, text }]（影片順序）。
  // 不寫死路徑，整棵走一遍收兩種節點：transcriptSegmentViewModel（一句）與
  // timelineChapterViewModel（章節標題）。章節標題掛在每個區段的 header、句子在 contents，
  // 所以同一層先走 header
  function parseTranscriptResponse(json) {
    const out = [];
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 40) return;
      if (Array.isArray(o)) { for (const v of o) walk(v, depth + 1); return; }
      const keys = Object.keys(o);
      if (keys.includes('header')) { keys.splice(keys.indexOf('header'), 1); keys.unshift('header'); }
      for (const k of keys) {
        const v = o[k];
        if (k === 'transcriptSegmentViewModel' && v && typeof v === 'object') {
          const label = typeof v.timestamp === 'string' ? v.timestamp.trim() : '';
          const text = typeof v.simpleText === 'string' ? v.simpleText.replace(/\s+/g, ' ').trim() : '';
          if (text && TS_RE.test(label)) out.push({ type: 'seg', label, sec: tsToSeconds(label), text });
        } else if (k === 'timelineChapterViewModel' && v && typeof v === 'object') {
          const text = typeof v.title === 'string' ? v.title.replace(/\s+/g, ' ').trim() : '';
          if (text) out.push({ type: 'heading', text });
        } else {
          walk(v, depth + 1);
        }
      }
    };
    walk(json, 0);
    // 後面沒有任何一句的章節標題（尾端殘留）→ 拿掉
    while (out.length && out[out.length - 1].type === 'heading') out.pop();
    return out;
  }

  const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
  // 句與句之間一律留一個空白：中文字幕原本就用空白分句（沒有標點），黏在一起讀不出斷句
  function joinText(a, b) {
    return a ? a + ' ' + b : b;
  }

  // 一句一行太碎（20 分鐘影片 100 多句），合併成段落：累積到目標長度後遇到句尾標點就分段，
  // 沒有標點的自動字幕到 1.6 倍硬切。中日韓文字密度高，目標長度減半。章節標題一律分段
  function groupTranscript(items) {
    const segs = items.filter((i) => i.type === 'seg');
    if (!segs.length) return [];
    const sample = segs.slice(0, 40).map((s) => s.text).join('');
    const cjk = sample.length ? (sample.split('').filter((c) => CJK_RE.test(c)).length / sample.length) : 0;
    const target = cjk > 0.3 ? 240 : 520;
    const out = [];
    let cur = null;
    const flush = () => { if (cur) { out.push(cur); cur = null; } };
    for (const it of items) {
      if (it.type === 'heading') { flush(); out.push({ type: 'heading', text: it.text }); continue; }
      if (!cur) cur = { type: 'para', label: it.label, sec: it.sec, text: '' };
      cur.text = joinText(cur.text, it.text);
      const len = cur.text.length;
      if (len >= target * 1.6 || (len >= target && /[.!?。！？…]["'」』）)]?$/.test(it.text))) flush();
    }
    flush();
    return out;
  }

  // 有時限的 fetch；任何失敗回 null（呼叫端一律當「拿不到」處理）
  async function timedFetch(fetchImpl, url, init, ms) {
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    if (!f) return null;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (_) {} }, ms) : null;
    try {
      return await f(url, Object.assign({ credentials: 'include' }, init || {}, ctl ? { signal: ctl.signal } : {}));
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchWatchHtml(url, fetchImpl) {
    const res = await timedFetch(fetchImpl, url, null, HTML_TIMEOUT_MS);
    try { return res && res.ok ? await res.text() : ''; } catch (_) { return ''; }
  }

  // 影片頁 HTML 裡 YouTube 自己的版本號與介面語言（get_panel 的 context 要帶）
  function clientInfoFromHtml(html) {
    const h = typeof html === 'string' ? html : '';
    const ver = (h.match(/"INNERTUBE_CLIENT_VERSION":"([^"]{4,40})"/) || [])[1] || '';
    const hl = (h.match(/"HL":"([A-Za-z-]{2,12})"/) || [])[1] || '';
    return { clientVersion: ver, hl };
  }

  // 向 YouTube 要逐字稿。回 parseTranscriptResponse 的陣列（拿不到＝[]）。
  // 實測偶發回 400（同一個請求再送一次就過）→ 非逾時的失敗重試一次
  async function fetchTranscript(videoId, info, fetchImpl) {
    const i = info || {};
    const body = JSON.stringify({
      context: { client: {
        clientName: 'WEB',
        clientVersion: i.clientVersion || FALLBACK_CLIENT_VERSION,
        hl: i.hl || (typeof document !== 'undefined' && document.documentElement.lang) || 'en'
      } },
      panelId: PANEL_ID,
      params: transcriptParams(videoId)
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await timedFetch(fetchImpl, '/youtubei/v1/get_panel?prettyPrint=false', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body
      }, PANEL_TIMEOUT_MS);
      if (!res) return []; // 逾時或連不上：不重試（整條抽取有 15 秒上限）
      if (!res.ok) continue;
      try { return parseTranscriptResponse(await res.json()); } catch (_) { return []; }
    }
    return [];
  }

  const URL_RE = /https?:\/\/[^\s<>"'）】」』]+/g;
  // 文字 → 節點：網址變連結，其餘是文字節點（不經 innerHTML，影片說明是不可信內容）
  function appendLinkified(doc, parent, text) {
    let last = 0;
    let m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(text))) {
      const url = m[0].replace(/[.,;:!?。，；：！？]+$/, '');
      if (m.index > last) parent.appendChild(doc.createTextNode(text.slice(last, m.index)));
      const a = doc.createElement('a');
      a.setAttribute('href', url);
      a.textContent = url;
      parent.appendChild(a);
      last = m.index + url.length;
      URL_RE.lastIndex = last;
    }
    if (last < text.length) parent.appendChild(doc.createTextNode(text.slice(last)));
  }

  // 合成文章 HTML。meta＝parseWatchHtml 的結果，transcript＝parseTranscriptResponse 的結果
  function buildArticleHtml(doc, videoId, meta, transcript) {
    const root = doc.createElement('div');
    const fig = doc.createElement('figure');
    const link = doc.createElement('a');
    link.setAttribute('href', watchUrl(videoId));
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    const img = doc.createElement('img');
    // hqdefault 每支影片都有；送出前 popup-core upgradeYouTubeThumbs 會換成有的話更高畫質的封面
    img.setAttribute('src', 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg');
    img.setAttribute('alt', (meta && meta.title) || 'YouTube 影片'); // i18n-ignore：文章內容
    link.appendChild(img);
    fig.appendChild(link);
    root.appendChild(fig);

    const desc = ((meta && meta.description) || '').replace(/\r\n?/g, '\n').trim();
    if (desc) {
      for (const block of desc.split(/\n{2,}/)) {
        const p = doc.createElement('p');
        const lines = block.split('\n');
        lines.forEach((line, i) => {
          if (i) p.appendChild(doc.createElement('br'));
          appendLinkified(doc, p, line);
        });
        root.appendChild(p);
      }
    }

    const groups = groupTranscript(transcript || []);
    if (groups.length) {
      const h2 = doc.createElement('h2');
      h2.textContent = _t('逐字稿');
      root.appendChild(h2);
      for (const g of groups) {
        if (g.type === 'heading') {
          const h3 = doc.createElement('h3');
          h3.textContent = g.text;
          root.appendChild(h3);
          continue;
        }
        const p = doc.createElement('p');
        const a = doc.createElement('a');
        a.setAttribute('href', watchUrl(videoId, g.sec));
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener noreferrer');
        a.textContent = g.label;
        p.appendChild(a);
        p.appendChild(doc.createTextNode(' ' + g.text));
        root.appendChild(p);
      }
    }
    return { html: root.outerHTML, text: (desc + '\n\n' + groups.map((g) => g.text).join('\n')).trim() };
  }

  // 目前這頁（YouTube 影片頁）→ 與 main.js extractReaderPayload 同形的結果。
  // opts.fetchImpl 給測試用
  async function buildPayload(opts) {
    const o = opts || {};
    const videoId = videoIdFromUrl(location.href);
    if (!videoId) return { ok: false, reason: 'NO_VIDEO' };
    const t0 = Date.now();
    const html = await fetchWatchHtml(location.href, o.fetchImpl);
    const transcript = await fetchTranscript(videoId, clientInfoFromHtml(html), o.fetchImpl).catch(() => []);
    const meta = parseWatchHtml(html, videoId);
    if (!meta.title) meta.title = (document.title || '').replace(/^\(\d+\)\s*/, '').replace(/\s*-\s*YouTube\s*$/, '').trim();
    const segments = transcript.filter((i) => i.type === 'seg').length;
    log('YouTube 影片抽取', {
      videoId, hasMeta: !!html, descLen: meta.description.length, segments,
      chapters: transcript.length - segments, ms: Date.now() - t0
    }, segments ? 'info' : 'warn');
    const built = buildArticleHtml(document, videoId, meta, transcript);
    return {
      ok: true,
      payload: {
        url: watchUrl(videoId),
        html: built.html,
        title: meta.title || watchUrl(videoId),
        imageUrl: 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg',
        author: meta.author,
        publishedDate: meta.publishedDate,
        text: built.text.slice(0, 50000),
        domain: 'youtube.com',
        isTranslated: false,
        tags: [TAG],
        // Readwise Reader 自己會把 YouTube 網址存成影片文件（內嵌播放器＋同步逐字稿），
        // 比我們合成的文章好 → 送 Readwise 時只送網址不送 html（popup-core sendDocument）
        urlOnlyForReadwise: true,
        // v3.29.1：這支影片存過就用這次的內容取代（舊文章多半是匯入的佔位文字；只有 JReader 認）
        replaceExisting: true
      }
    };
  }

  NS.youtubeSave = {
    TAG,
    videoIdFromUrl, extractJsonAfter, parseWatchHtml, transcriptParams, parseTranscriptResponse,
    clientInfoFromHtml, groupTranscript, fetchTranscript, buildArticleHtml, buildPayload,
    // 送出流程的分流判定：這頁要不要走影片存法（判定本體在 cinema-mode.js，單一資料源）
    applies() { return !!(NS.cinema && NS.cinema.isYouTubeWatch && NS.cinema.isYouTubeWatch()); }
  };
})();
