#!/usr/bin/env node
// 用 Playwright 把 JRead 圖示算成各尺寸的 PNG。
//
// v3.26.0 起：灰卡底 #ededed ＋ #1a1a1a 的 Georgia 粗體 J（Jimmy 2026-12-07 從草稿選定「全部 W3」；原本是
// 藍底 #2b6cb0 白字）。J 的幾何跟 App 圖示同一份（safari-app/JRead-iOS/icon-source/app-icon-gray.svg：
// 字級 798.4 / 1024、原點 (315.4, 819.2)），這裡只多一個圓角（App 圖示滿版、圓角交給 iOS 遮罩）。
// 原本這支用 Noto Serif TC 600 另畫一個 J，跟 App 圖示不是同一個字形。
//
// 產出：
//   jread/assets/icons/icon-{16,32,48,128}.png   擴充功能圖示（透明圓角）
//   docs/store-assets/icon-128-store.png          Chrome Web Store listing 用（同 128）
//   docs/icon-512.png                             landing page 與 favicon（透明圓角）
//   docs/apple-touch-icon.png                     iOS「加入主畫面」（180、滿版不透明：透明角會被 iOS 填黑）
//   safari-app/JRead-iOS/JRead/Assets.xcassets/LargeIcon.imageset/icon-{128,256,384}.png   App 啟動畫面
//   safari-app/JRead-iOS/JRead/Resources/Icon.png                                          App 啟用說明頁
//
//   node tools/generate-icons.js

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'jread', 'assets', 'icons');
const SRC = path.join(ROOT, 'safari-app', 'JRead-iOS', 'icon-source', 'app-icon-gray.svg');

// manifest 需要 16/32/48/128
const SIZES = [16, 32, 48, 128];
// 圓角比例（取自 popup 的 logomark：28px 方塊、radius 6 → 6/28 ≈ 0.214）
const R_RATIO = 0.214;

// 來源 SVG 的底是滿版 <rect>；rounded=true 時換成帶圓角的 rect（rx 以 1024 座標計）
function iconHtml(N, rounded) {
  let svg = fs.readFileSync(SRC, 'utf8');
  if (rounded) {
    const rx = Math.round(1024 * R_RATIO);
    const next = svg.replace('<rect width="1024" height="1024" ', '<rect width="1024" height="1024" rx="' + rx + '" ');
    if (next === svg) throw new Error('app-icon-gray.svg 的底色 rect 格式變了，圓角套不上');
    svg = next;
  }
  svg = svg.replace('width="1024" height="1024" viewBox', 'width="' + N + '" height="' + N + '" viewBox');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html, body { margin: 0; padding: 0; background: transparent; }
    svg { display: block; }
  </style></head><body>${svg}</body></html>`;
}

// 整體期限 + 心跳檔（tools/watchdog.js）：卡住時自動中止（exit 124），不再無限等待。
require(path.join(__dirname, 'watchdog.js')).install({ name: 'generate-icons', limitSec: 180 });

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 512, height: 512 },
    deviceScaleFactor: 1
  });
  const page = await ctx.newPage();

  // Georgia 缺席時瀏覽器會默默換字型（同 generate-ios-appicon.js 的檢查）
  await page.setContent('<!doctype html><canvas id="m" width="10" height="10"></canvas>');
  const hasGeorgia = await page.evaluate(() => {
    const x = document.getElementById('m').getContext('2d');
    x.font = '700 400px Georgia, monospace';
    const a = x.measureText('J').width;
    x.font = '700 400px monospace';
    return Math.abs(a - x.measureText('J').width) > 1;
  });
  if (!hasGeorgia) {
    console.error('ERROR: 系統沒有 Georgia 字型，產出的 J 會是錯的字型。請在 macOS 上跑');
    process.exit(1);
  }

  async function shoot(N, rounded, out) {
    await page.setContent(iconHtml(N, rounded), { waitUntil: 'networkidle' });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await (await page.$('svg')).screenshot({ path: out, omitBackground: rounded });
    console.log(`[OK] ${path.relative(ROOT, out)}`);
  }

  for (const N of SIZES) await shoot(N, true, path.join(OUT, `icon-${N}.png`));
  // Chrome Web Store listing 用：同 128（原本寫到根目錄的 store-assets/，那個目錄不存在、每次跑到這裡就丟例外）
  const storeOut = path.join(ROOT, 'docs', 'store-assets', 'icon-128-store.png');
  fs.copyFileSync(path.join(OUT, 'icon-128.png'), storeOut);
  console.log(`[OK] ${path.relative(ROOT, storeOut)}`);
  await shoot(512, true, path.join(ROOT, 'docs', 'icon-512.png'));
  await shoot(180, false, path.join(ROOT, 'docs', 'apple-touch-icon.png'));
  // App 裡自己顯示的圖示：啟動畫面（LargeIcon.imageset）與啟用說明頁（Resources/Icon.png）
  const IOS = path.join(ROOT, 'safari-app', 'JRead-iOS', 'JRead');
  for (const N of [128, 256, 384]) await shoot(N, true, path.join(IOS, 'Assets.xcassets', 'LargeIcon.imageset', `icon-${N}.png`));
  await shoot(256, true, path.join(IOS, 'Resources', 'Icon.png'));

  await browser.close();
})();
