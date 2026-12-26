#!/usr/bin/env node
// JRead — 介面多語系掃描（v3.16.0）
//
// 掃 JS / HTML 裡的中文字串，回答兩件事：
//   1. 哪些含中文的字串沒包 _t('…')（漏翻）——JS 的字串 / 樣板字面值、HTML 的文字節點與屬性
//   2. 哪些 _t('…') 的鍵在英文字典（lib/i18n.js 的 EN）裡查不到（缺譯）
//
// 不算漏翻的：註解、console / log 呼叫裡的字串、行尾或前一行有 `i18n-ignore` 註解的行、
// 檔案開頭宣告 `i18n-ignore-file` 的整個檔案（偵測關鍵字表這類，不是給人看的字）。
//
// 用法：
//   node tools/i18n-scan.js                 # 全部掃，印摘要＋清單
//   node tools/i18n-scan.js jread/popup     # 只掃某些路徑
//   node tools/i18n-scan.js --json          # 給 spec 用
//
// 這支驗的是「字串有沒有進翻譯流程」，不驗「英文版畫面排得下」——後者要用英文介面截圖看。
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CJK_RE = /[㐀-鿿豈-﫿]/;
// 除錯記錄呼叫（字串只進 log，不給使用者看）：console.*、log / rlog / jlog / logSave / ctx.log 這類
const LOG_CALL_RE = /(?:console\.(?:log|warn|error|info|debug)|\b(?:log|rlog|jlog|dlog|logSave|_log|LOG)|\.log|\blogger\.[a-z]+)\s*\($/;

// ─── JS 斷詞（只到足以分出註解 / 字串 / 樣板 / regex 的程度）─────────────
function tokenize(src) {
  const toks = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  // 樣板巢狀：遇到 ${ 推一層，記錄當層的大括號深度
  const tplStack = [];
  let braceDepth = 0;
  let lastSig = null; // 上一個有意義的 token（判斷 / 是 regex 還是除號）

  const regexAllowedAfter = (tok) => {
    if (!tok) return true;
    if (tok.type === 'punct') return !/^[)\]]$/.test(tok.value);
    if (tok.type === 'ident') return /^(return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/.test(tok.value);
    return false;
  };

  function readTemplate(startLine) {
    // i 指向 ` 之後或 } 之後（續接）；讀到 ` 或 ${ 為止
    let raw = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') { raw += c + src[i + 1]; if (src[i + 1] === '\n') line++; i += 2; continue; }
      if (c === '`') { i++; return { raw, end: true }; }
      if (c === '$' && src[i + 1] === '{') { i += 2; return { raw, end: false }; }
      if (c === '\n') line++;
      raw += c;
      i++;
    }
    return { raw, end: true };
  }

  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') {
      const s = i; while (i < n && src[i] !== '\n') i++;
      toks.push({ type: 'comment', value: src.slice(s, i), line });
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const s = i; const l0 = line; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2;
      toks.push({ type: 'comment', value: src.slice(s, i), line: l0 });
      continue;
    }
    if (c === '\'' || c === '"') {
      const l0 = line; let raw = ''; i++;
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') { raw += src[i] + src[i + 1]; i += 2; continue; }
        if (src[i] === '\n') { line++; break; }
        raw += src[i]; i++;
      }
      i++;
      const tok = { type: 'string', quote: c, value: raw, line: l0 };
      toks.push(tok); lastSig = tok;
      continue;
    }
    if (c === '`') {
      const l0 = line; i++;
      const parts = [];
      const r = readTemplate(l0);
      parts.push(r.raw);
      const tok = { type: 'template', parts, line: l0, closed: r.end };
      toks.push(tok); lastSig = tok;
      if (!r.end) { tplStack.push({ tok, depth: braceDepth }); braceDepth++; }
      continue;
    }
    if (c === '}' && tplStack.length && tplStack[tplStack.length - 1].depth === braceDepth - 1) {
      // 樣板 ${ } 結束，續讀樣板
      braceDepth--;
      const top = tplStack.pop();
      i++;
      const r = readTemplate(line);
      top.tok.parts.push(r.raw);
      if (!r.end) { tplStack.push(top); braceDepth++; }
      lastSig = { type: 'template-end' };
      continue;
    }
    if (c === '/' && regexAllowedAfter(lastSig)) {
      const l0 = line; const s = i; i++;
      let inClass = false;
      while (i < n) {
        const d = src[i];
        if (d === '\\') { i += 2; continue; }
        if (d === '\n') break;
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) { i++; break; }
        i++;
      }
      while (i < n && /[a-z]/i.test(src[i])) i++;
      const tok = { type: 'regex', value: src.slice(s, i), line: l0 };
      toks.push(tok); lastSig = tok;
      continue;
    }
    if (/[A-Za-z_$ -￿]/.test(c) && !CJK_RE.test(c)) {
      const s = i; while (i < n && /[A-Za-z0-9_$ -￿]/.test(src[i]) && !CJK_RE.test(src[i])) i++;
      const tok = { type: 'ident', value: src.slice(s, i), line };
      toks.push(tok); lastSig = tok;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const s = i; while (i < n && /[0-9a-fA-FxXoObBn._eE]/.test(src[i])) i++;
      const tok = { type: 'num', value: src.slice(s, i), line };
      toks.push(tok); lastSig = tok;
      continue;
    }
    if (c === '{') braceDepth++;
    if (c === '}') braceDepth--;
    const tok = { type: 'punct', value: c, line };
    toks.push(tok); lastSig = tok;
    i++;
  }
  return toks;
}

function unescapeJs(raw) {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|n|t|r|.)/g, (m, e) => {
    if (e[0] === 'u') return String.fromCodePoint(parseInt(e.replace(/[u{}]/g, ''), 16));
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    if (e === 'n') return '\n';
    if (e === 't') return '\t';
    if (e === 'r') return '\r';
    return e;
  });
}

function scanJs(file, src, EN) {
  const lines = src.split('\n');
  const fileIgnored = /i18n-ignore-file/.test(src.slice(0, 4000));
  const toks = tokenize(src);
  const unwrapped = [];
  const missing = [];
  const keys = [];
  const sig = toks.filter((t) => t.type !== 'comment');
  const ignoredLine = (ln) => /i18n-ignore(?!-file)/.test(lines[ln - 1] || '') || /^\s*\/\/.*i18n-ignore(?!-file)/.test(lines[ln - 2] || '');
  for (let k = 0; k < sig.length; k++) {
    const tok = sig[k];
    if (tok.type !== 'string' && tok.type !== 'template') continue;
    const text = tok.type === 'string' ? unescapeJs(tok.value) : tok.parts.join('${…}');
    const textNoCss = tok.type === 'template' ? text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '') : text;
    const prev = sig[k - 1];
    const prev2 = sig[k - 2];
    const wrapped = prev && prev.type === 'punct' && prev.value === '(' && prev2 && prev2.type === 'ident' && prev2.value === '_t';
    if (wrapped && tok.type === 'string') {
      keys.push({ key: text, line: tok.line });
      if (!Object.prototype.hasOwnProperty.call(EN, text)) missing.push({ file, line: tok.line, text });
      continue;
    }
    if (!CJK_RE.test(textNoCss)) continue;
    if (fileIgnored || ignoredLine(tok.line)) continue;
    // console / log 呼叫的參數：往回找這個字串所在的呼叫
    let depth = 0; let isLog = false;
    for (let j = k - 1; j >= 0 && j > k - 40; j--) {
      const p = sig[j];
      if (p.type === 'punct' && p.value === ')') depth++;
      else if (p.type === 'punct' && p.value === '(') {
        if (depth === 0) {
          const name = [sig[j - 3], sig[j - 2], sig[j - 1]].filter(Boolean).map((x) => x.value || '').join('');
          if (LOG_CALL_RE.test(name + '(')) { isLog = true; break; }
          // 再往外一層
        } else depth--;
      } else if (p.type === 'punct' && p.value === ';') break;
    }
    if (isLog) continue;
    unwrapped.push({ file, line: tok.line, kind: tok.type, text: text.length > 80 ? text.slice(0, 80) + '…' : text });
  }
  return { unwrapped, missing, keys };
}

// ─── HTML（jsdom）───────────────────────────────────────────────────────
function scanHtml(file, src, EN) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(src);
  const doc = dom.window.document;
  const collapse = (s) => String(s).replace(/\s+/g, ' ').trim();
  const has = (k) => Object.prototype.hasOwnProperty.call(EN, k);
  const unwrapped = [];
  const missing = [];
  const whole = Array.from(doc.querySelectorAll('[data-i18n]'));
  for (const el of whole) {
    const key = collapse(el.innerHTML);
    if (!has(key)) missing.push({ file, line: 0, text: key });
  }
  const walker = doc.createTreeWalker(doc.documentElement, 1 | 4);
  let node = walker.currentNode;
  while (node) {
    if (node.nodeType === 3) {
      const p = node.parentNode;
      if (p && !/^(SCRIPT|STYLE)$/.test(p.nodeName) && !(p.closest && p.closest('[data-i18n]')) && CJK_RE.test(node.nodeValue)) {
        const key = collapse(node.nodeValue);
        if (!(p.closest && p.closest('[data-i18n-ignore]')) && !has(key)) missing.push({ file, line: 0, text: key });
      }
    } else if (node.nodeType === 1) {
      for (const a of ['title', 'aria-label', 'placeholder', 'alt', 'label']) {
        const v = node.getAttribute(a);
        if (v && CJK_RE.test(v) && !has(collapse(v)) && !node.closest('[data-i18n-ignore]')) missing.push({ file, line: 0, text: `[${a}] ${collapse(v)}` });
      }
    }
    node = walker.nextNode();
  }
  // HTML 裡的 inline <script> 也當 JS 掃
  const inline = Array.from(doc.querySelectorAll('script:not([src])')).map((s) => s.textContent).join('\n');
  const js = inline ? scanJs(file + ' <script>', inline, EN) : { unwrapped: [], missing: [], keys: [] };
  return { unwrapped: unwrapped.concat(js.unwrapped), missing: missing.concat(js.missing), keys: js.keys };
}

function loadEN() {
  delete require.cache[require.resolve('../jread/lib/i18n.js')];
  // i18n.js 在 node 下走 module.exports
  const EN = Object.assign({}, require('../jread/lib/i18n.js').EN);
  return EN;
}

// 掃描範圍：使用者看得到的字串所在處。偵測 / 清除 / 排版引擎（detector / cleaner / styler…）
// 的中文是比對關鍵字，不是 UI，用 i18n-ignore-file 宣告排除
const DEFAULT_TARGETS = ['jread', 'safari-app/JRead-iOS/shim-src'];
const SKIP_FILES = new Set([
  'jread/lib/i18n.js'
]);

function listFiles(targets) {
  const out = [];
  const walk = (p) => {
    const st = fs.statSync(p);
    if (st.isDirectory()) { for (const f of fs.readdirSync(p)) walk(path.join(p, f)); return; }
    if (/\.(js|html)$/.test(p)) out.push(p);
  };
  // path.resolve：相對路徑照舊以專案根為準，絕對路徑也收（原本 join 會把絕對路徑接在專案根後面）
  for (const t of targets) walk(path.resolve(ROOT, t));
  return out.filter((f) => !SKIP_FILES.has(path.relative(ROOT, f)) && !/instapaper-keys\.js$/.test(f));
}

function scan(targets) {
  const EN = loadEN();
  const res = { unwrapped: [], missing: [], keys: [] };
  for (const f of listFiles(targets && targets.length ? targets : DEFAULT_TARGETS)) {
    const rel = path.relative(ROOT, f);
    const src = fs.readFileSync(f, 'utf8');
    const r = f.endsWith('.html') ? scanHtml(rel, src, EN) : scanJs(rel, src, EN);
    res.unwrapped.push(...r.unwrapped);
    res.missing.push(...r.missing);
    res.keys.push(...r.keys.map((k) => Object.assign({ file: rel }, k)));
  }
  return res;
}

module.exports = { scan, tokenize, scanJs, scanHtml };

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const targets = args.filter((a) => !a.startsWith('--'));
  const r = scan(targets);
  if (json) { console.log(JSON.stringify(r, null, 2)); process.exit(0); }
  const byFile = {};
  for (const u of r.unwrapped) (byFile[u.file] = byFile[u.file] || []).push(u);
  for (const f of Object.keys(byFile)) {
    console.log(`\n${f}（${byFile[f].length}）`);
    for (const u of byFile[f]) console.log(`  ${u.line}\t${u.kind === 'template' ? '`' : ''}${u.text}`);
  }
  if (r.missing.length) {
    console.log('\n── 缺英文翻譯 ──');
    for (const m of r.missing) console.log(`  ${m.file}:${m.line}\t${m.text}`);
  }
  console.log(`\n漏包 _t()：${r.unwrapped.length}　缺譯：${r.missing.length}　_t() 鍵：${new Set(r.keys.map((k) => k.key)).size}`);
  // 2026-12-26 review R11b-10：有漏包或缺譯時 exit 1（--json 模式照舊 exit 0，給程式讀的）
  if (r.unwrapped.length || r.missing.length) process.exitCode = 1;
}
