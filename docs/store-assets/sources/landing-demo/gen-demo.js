// 產生 landing page 對照截圖用的示範文章頁（中英各一份）。內容全部自寫，不含第三方素材
const fs = require('fs'); const path = require('path');
const out = process.argv[2];
const T = {
  zh: { lang: 'zh-Hant', site: '晨間週報', nav: ['首頁', '科技', '文化', '生活', '觀點', '訂閱'], cat: '文化',
    title: '為什麼我們越來越讀不完一篇長文', dek: '注意力沒有消失，只是被頁面上的其他東西分走了',
    by: '林書宇', date: '2026 年 3 月 12 日', read: '閱讀時間 6 分鐘', share: ['分享', '轉寄', '收藏'],
    cap: '週末早晨的閱讀角落', adLabel: '廣告', adBig: '年度特賣　全館 5 折起', adBtn: '立即搶購', adSide: '限時優惠\n免費試用 30 天',
    hot: '熱門文章', hotList: ['十個讓你更有效率的習慣', '今年最值得買的三款耳機', '專家說：這樣喝咖啡最健康', '網友熱議的 5 部新劇'],
    news: '訂閱電子報', newsBody: '每週精選文章，直接寄到你的信箱', newsPh: '你的 email', newsBtn: '訂閱', 
    popT: '等等，先別走', popB: '現在訂閱，首月只要 1 元，還送限量帆布袋', popBtn: '馬上訂閱', popNo: '不用了，謝謝',
    cookie: '本網站使用 cookie 提供更好的瀏覽體驗', cookieBtn: '我同意', sticky: '下載 App，閱讀更順暢', stickyBtn: '下載',
    h2: '頁面比文章吵', quote: '我們不是失去了耐心，而是很少再遇到一個願意安靜下來的頁面',
    p: ['打開一篇想讀的文章，先跳出來的常常不是標題，而是訂閱視窗。關掉之後，右邊有一欄會動的廣告，上方有一條跟著捲動的橫幅，段落之間還穿插著「你可能也喜歡」。真正的內文被擠在中間，寬度不到螢幕的一半',
      '讀長文需要的條件其實很少：一段連續的時間，和一個不會打斷你的版面。前者得自己安排，後者卻不在讀者手上。每多一個會動、會跳、會發亮的元素，視線就多一次離開句子的理由',
      '這不全是網站的錯。內容要有人付錢，廣告與訂閱是多數媒體活下去的方式。只是當每個欄位都在爭取同一雙眼睛，最後輸掉的往往是作者花最多力氣寫的那幾千字',
      '有些讀者的做法是把文章存起來，換個地方讀。印出來、丟進稍後閱讀服務，或者打開瀏覽器的閱讀模式。這些方法做的是同一件事：把文字和圖片留下，其他的先收起來',
      '收起來之後，剩下的版面意外地單純。一個標題、作者與日期、幾張圖，還有一段接一段的文字。字的大小可以自己調，行與行之間有足夠的距離，眼睛知道下一行從哪裡開始',
      '讀完一篇長文的感覺並沒有變。變的是我們多久才遇到一次能讓它發生的頁面。也許該問的不是人還有沒有耐心，而是頁面願不願意讓出位置'],
    related: '延伸閱讀', relList: ['通勤時間最適合讀什麼', '一位編輯的書桌', '紙本雜誌回來了嗎'], cmt: '留言（128）', footer: '© 2026 晨間週報　關於我們　廣告合作　隱私權政策' },
  en: { lang: 'en', site: 'The Morning Review', nav: ['Home', 'Tech', 'Culture', 'Life', 'Opinion', 'Subscribe'], cat: 'Culture',
    title: 'Why we rarely finish a long read anymore', dek: 'Attention did not disappear. The rest of the page took it',
    by: 'Avery Lin', date: 'March 12, 2026', read: '6 min read', share: ['Share', 'Email', 'Save'],
    cap: 'A reading corner on a weekend morning', adLabel: 'Advertisement', adBig: 'Annual sale: up to 50% off everything', adBtn: 'Shop now', adSide: 'Limited offer\n30-day free trial',
    hot: 'Trending', hotList: ['Ten habits that make you more productive', 'The three best headphones this year', 'Experts say this is the healthiest coffee', 'Five new shows everyone is talking about'],
    news: 'Newsletter', newsBody: 'Our best stories, in your inbox every week', newsPh: 'Your email', newsBtn: 'Sign up',
    popT: 'Wait, before you go', popB: 'Subscribe today for $1 in your first month and get a tote bag', popBtn: 'Subscribe now', popNo: 'No thanks',
    cookie: 'This site uses cookies to improve your experience', cookieBtn: 'Accept', sticky: 'Get the app for a smoother read', stickyBtn: 'Download',
    h2: 'The page is louder than the article', quote: 'We did not lose our patience. We just rarely meet a page that is willing to be quiet',
    p: ['Open an article you want to read and the first thing you see is often not the headline but a subscription pop-up. Close it and there is an animated ad on the right, a banner that follows you down the page, and a row of "you may also like" between paragraphs. The text itself is squeezed into less than half the screen',
      'A long read asks for very little: a stretch of unbroken time, and a layout that will not interrupt you. The first is yours to arrange. The second is not in the reader\'s hands. Every element that moves, pops or glows gives the eye one more reason to leave the sentence',
      'This is not entirely the site\'s fault. Someone has to pay for the writing, and ads and subscriptions keep most publications alive. But when every slot competes for the same pair of eyes, what loses is usually the few thousand words the author worked hardest on',
      'Some readers save the article and read it somewhere else. They print it, send it to a read-later service, or turn on the browser\'s reader mode. All of these do the same thing: keep the text and the images, and put everything else away',
      'What remains is surprisingly plain. A headline, an author and a date, a few images, and one paragraph after another. You can set the type size yourself, the lines have room between them, and the eye knows where the next line begins',
      'Finishing a long read feels the same as it always did. What changed is how often we meet a page that lets it happen. Maybe the question is not whether people still have patience, but whether the page is willing to step aside'],
    related: 'Read next', relList: ['What to read on your commute', 'An editor\'s desk', 'Is print coming back?'], cmt: 'Comments (128)', footer: '© 2026 The Morning Review · About · Advertise · Privacy' }
};
const hero = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6d9b0"/><stop offset="1" stop-color="#f2efe6"/></linearGradient></defs><rect width="1200" height="600" fill="url(#g)"/><circle cx="930" cy="170" r="70" fill="#f4b860"/><rect x="0" y="430" width="1200" height="170" fill="#c9b79c"/><rect x="120" y="250" width="300" height="190" rx="6" fill="#7a8f7a"/><rect x="150" y="280" width="240" height="14" fill="#e9efe6"/><rect x="150" y="310" width="200" height="14" fill="#e9efe6"/><rect x="150" y="340" width="220" height="14" fill="#e9efe6"/><rect x="520" y="330" width="120" height="110" rx="10" fill="#fff"/><path d="M640 350h30a25 25 0 010 50h-30" fill="none" stroke="#fff" stroke-width="12"/><rect x="760" y="300" width="26" height="140" fill="#b5654a"/><rect x="790" y="280" width="30" height="160" fill="#3f6a8a"/><rect x="824" y="310" width="24" height="130" fill="#d9a441"/><rect x="852" y="290" width="34" height="150" fill="#5a4a6a"/></svg>`;
fs.writeFileSync(path.join(out, 'hero.svg'), hero);
for (const [k, t] of Object.entries(T)) {
  const ad = (cls, body) => `<div class="ad ${cls}"><span class="ad-label">${t.adLabel}</span>${body}</div>`;
  const html = `<!DOCTYPE html>
<html lang="${t.lang}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t.title} | ${t.site}</title><meta property="og:site_name" content="${t.site}"><meta name="author" content="${t.by}">
<style>
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang TC","Helvetica Neue",Arial,sans-serif;color:#222;background:#fff;font-size:15px;line-height:1.6}
.app-bar{background:#12355b;color:#fff;font-size:13px;padding:6px 16px;display:flex;justify-content:center;gap:12px;align-items:center}.app-bar button{background:#f4b860;border:0;border-radius:3px;padding:3px 10px;font-size:12px}
header.site{position:sticky;top:0;z-index:20;background:#111;color:#fff;display:flex;align-items:center;padding:12px 24px;gap:28px}header.site .logo{font-family:Georgia,"Songti TC",serif;font-size:22px;font-weight:700}header.site nav a{color:#ccc;text-decoration:none;margin-right:18px;font-size:14px}
.leaderboard{margin:14px auto;width:728px;height:90px;background:repeating-linear-gradient(45deg,#ffe8a8 0 10px,#ffd96b 10px 20px);border:1px solid #e5b83a;display:flex;align-items:center;justify-content:center;gap:18px;font-weight:700;color:#6b4e00;position:relative}
.ad{position:relative}.ad-label{position:absolute;top:2px;left:4px;font-size:10px;color:#8a6d1a;font-weight:400}.ad button{background:#c0392b;color:#fff;border:0;border-radius:3px;padding:6px 14px;font-weight:700}
.wrap{max-width:1160px;margin:0 auto;display:grid;grid-template-columns:1fr 300px;gap:32px;padding:0 24px}
article h1{font-family:Georgia,"Songti TC",serif;font-size:34px;line-height:1.25;margin:8px 0}article .cat{color:#c0392b;font-weight:700;font-size:13px}article .dek{color:#555;font-size:17px;margin:0 0 10px}
.byline{color:#777;font-size:13px;display:flex;gap:10px;align-items:center;border-bottom:1px solid #eee;padding-bottom:10px}.share{margin-left:auto;display:flex;gap:6px}.share button{border:1px solid #ccc;background:#fff;border-radius:14px;padding:3px 10px;font-size:12px}
figure{margin:16px 0}figure img{width:100%;height:auto;display:block}figcaption{font-size:12px;color:#888;margin-top:4px}
article p{margin:0 0 14px}article h2{font-size:21px;margin:22px 0 10px}blockquote{border-left:4px solid #c0392b;margin:18px 0;padding:4px 16px;font-size:18px;color:#444}
.inline-ad{margin:18px 0;height:120px;background:repeating-linear-gradient(-45deg,#d9ecff 0 10px,#b9dcff 10px 20px);border:1px solid #7fb6ea;display:flex;align-items:center;justify-content:center;gap:16px;font-weight:700;color:#1b4f80}
.related-inline{background:#f6f6f6;border:1px solid #e3e3e3;padding:10px 14px;margin:18px 0;font-size:13px}.related-inline strong{display:block;margin-bottom:4px}
aside .sidebar-ad{height:250px;background:repeating-linear-gradient(45deg,#ffd6d6 0 10px,#ffb3b3 10px 20px);border:1px solid #e08a8a;display:flex;align-items:center;justify-content:center;text-align:center;white-space:pre-line;font-weight:700;color:#8a1f1f;margin-bottom:18px}
aside .widget{border:1px solid #e5e5e5;padding:12px 14px;margin-bottom:18px}aside .widget h3{margin:0 0 8px;font-size:15px;border-bottom:2px solid #111;padding-bottom:4px}aside ol{margin:0;padding-left:18px;font-size:13px}aside li{margin-bottom:6px}
aside input{width:100%;padding:6px;margin:6px 0;border:1px solid #ccc}aside .widget button{width:100%;background:#111;color:#fff;border:0;padding:7px}
.related-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.related-grid div{background:#eee;height:90px;padding:8px;font-size:13px}
footer.site{background:#111;color:#aaa;font-size:12px;padding:18px 24px;margin-top:30px}
.cookie-bar{position:fixed;left:0;right:0;bottom:0;z-index:30;background:#222;color:#fff;font-size:13px;padding:10px 20px;display:flex;justify-content:center;gap:14px;align-items:center}.cookie-bar button{background:#fff;border:0;border-radius:3px;padding:4px 12px}
.modal-overlay{position:fixed;inset:0;z-index:40;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center}.modal{background:#fff;width:420px;padding:28px 30px;border-radius:8px;text-align:center;position:relative;box-shadow:0 12px 40px rgba(0,0,0,.3)}.modal h2{margin:0 0 8px;font-size:22px}.modal .x{position:absolute;top:8px;right:12px;border:0;background:none;font-size:18px;color:#888}.modal .go{background:#c0392b;color:#fff;border:0;border-radius:4px;padding:10px 22px;font-size:15px;font-weight:700;margin-top:10px}.modal .no{display:block;margin-top:10px;color:#888;font-size:12px}
</style></head><body>
<div class="app-bar promo-banner">${t.sticky} <button>${t.stickyBtn}</button></div>
<header class="site"><div class="logo">${t.site}</div><nav>${t.nav.map(n => `<a href="#">${n}</a>`).join('')}</nav></header>
${ad('leaderboard ad-banner', `${t.adBig} <button>${t.adBtn}</button>`)}
<div class="wrap">
<main><article>
<div class="cat">${t.cat}</div>
<h1>${t.title}</h1>
<p class="dek">${t.dek}</p>
<div class="byline"><span class="author">${t.by}</span><time datetime="2026-03-12">${t.date}</time><span>${t.read}</span><div class="share social-share">${t.share.map(s => `<button>${s}</button>`).join('')}</div></div>
<figure><img src="hero.svg" width="1200" height="600" alt="${t.cap}"><figcaption>${t.cap}</figcaption></figure>
<p>${t.p[0]}</p><p>${t.p[1]}</p>
${ad('inline-ad advertisement', `${t.adBig} <button>${t.adBtn}</button>`)}
<p>${t.p[2]}</p>
<h2>${t.h2}</h2>
<p>${t.p[3]}</p>
<blockquote><p>${t.quote}</p></blockquote>
<div class="related-inline related-posts"><strong>${t.related}</strong>${t.relList.map(r => `<a href="#r">${r}</a>`).join('　')}</div>
<p>${t.p[4]}</p><p>${t.p[5]}</p>
</article>
<section class="related-articles"><h3>${t.related}</h3><div class="related-grid">${t.relList.map(r => `<div><a href="#r">${r}</a></div>`).join('')}</div></section>
<section class="comments" id="comments"><h3>${t.cmt}</h3></section>
</main>
<aside class="sidebar">
${ad('sidebar-ad', t.adSide)}
<div class="widget trending"><h3>${t.hot}</h3><ol>${t.hotList.map(h => `<li><a href="#h">${h}</a></li>`).join('')}</ol></div>
<div class="widget newsletter-signup"><h3>${t.news}</h3><div>${t.newsBody}</div><input placeholder="${t.newsPh}"><button>${t.newsBtn}</button></div>
</aside></div>
<footer class="site">${t.footer}</footer>
<div class="cookie-bar cookie-consent">${t.cookie} <button>${t.cookieBtn}</button></div>
<div class="modal-overlay newsletter-popup" role="dialog" aria-modal="true"><div class="modal"><button class="x">✕</button><h2>${t.popT}</h2><div>${t.popB}</div><button class="go">${t.popBtn}</button><a class="no" href="#">${t.popNo}</a></div></div>
</body></html>`;
  fs.writeFileSync(path.join(out, k + '.html'), html);
}
console.log('ok');
