// JRead — Safari 擴充 ↔ iOS 宿主 App 的 storage.sync 雙向同步（v2.2.0）
//
// 動機（Jimmy 2026-10-28）：iOS 宿主 App 內建 JReader（App 以 WKWebView 跑同一份
// reader/reader.html、article.html，見 safari-app/JRead-iOS/JRead/ViewController.swift），
// 設定（主題 / 字型 / Readwise 與 Instapaper 憑證 / 設定檔清單…）要跟 Safari 擴充同一份。
// 擴充與 App 是兩個 sandbox，唯一共用的地方是 App Group 容器。
//
// 架構：
//   - 共用鏡像 = App Group 容器內一份 JSON（safari-app/JRead-iOS/Shared/AppSyncStore.swift），
//     格式 { key: { vj: <JSON 字串>, ts: <ms>, del?: true } }，**逐鍵 last-writer-wins**。
//     合併規則只住 Swift 那一份（App 端寫入、擴充端經 native handler 寫入都走它）。
//   - 擴充端（本檔）：background 用 browser.runtime.sendNativeMessage 讀寫鏡像
//     （JRead Extension 的 SafariWebExtensionHandler 收訊息、呼叫 AppSyncStore.merge）。
//       pull：拿鏡像 → ts 比本機記錄新的鍵套進 storage.sync；再把本機有、鏡像沒有或沒送到的鍵推上去
//       push：storage.onChanged（sync）→ 改到的鍵蓋 ts=now 推上去
//     storage.local META_KEY 記「每個鍵已同步到哪個 ts」，避免把自己推上去的值再拉回來套一次。
//   - App 端：storage.sync 直接讀寫鏡像（jreader-app-shim.js），回前景時重讀鏡像、diff 後發 onChanged。
//
// 只在 Safari build 啟用：sendNativeMessage 需要 nativeMessaging 權限，該權限只由
// safari-app/patch-safari-manifest.sh 加進 Safari manifest（Chrome / Firefox 版沒有，
// runtime.sendNativeMessage 不存在 → install() 回 null、零副作用）。
// 「啟用」不等於「載入」：本檔三個 build 都會載入——Chrome SW 的 importScripts、
// tools/firefox-build.sh 與 safari-app/patch-safari-manifest.sh 的 background scripts
// 清單同列同序——Chrome / Firefox 只靠上面那個 install() 回 null 保持無作用。
//
// 這條驗 X、不驗 Y：plan* 純函式由 jsdom spec 驗合併決策；sendNativeMessage 在 iOS 實際
// 送達、event page 被 storage.onChanged 喚醒推送，只能模擬器 / 真機驗。

(function () {
  'use strict';

  const APP_ID = 'app.jread.ios';
  const MSG_TYPE = 'jread.sync';
  // v3.2.0：iOS 分享面板的 payload 收件匣（原生端 Shared/ShareInbox.swift 寫進 App Group）
  const SHARE_MSG_TYPE = 'jread.shareInbox';
  const SHARE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
  const META_KEY = '__jreadAppSyncMeta';
  // v3.13.2：本機設定（字級、J 大小 / 位置；settings-defaults.js DEVICE_SETTINGS_KEY，同值由 spec 綁）。
  // 每台裝置各自記、不跨裝置——擴充存 storage.local；App 存它的 storage.sync（＝這個鏡像，一支手機一份）。
  // 鏡像裡就是同一個鍵：pull 套進擴充的 storage.local、push 從擴充的 local 推上去，同一支手機的
  // Safari 與 App 用同一份
  const DEVICE_KEY = 'deviceSettings';
  const PULL_THROTTLE_MS = 30000;
  const REMOVED = '\u0000removed';

  function isEntry(e) {
    return !!e && typeof e === 'object' && typeof e.ts === 'number' && isFinite(e.ts);
  }

  // 鏡像 entries + 本機 meta → 要套進本機 storage.sync 的 set / remove 與新 meta。
  // 只套 ts 比 meta 新的鍵；vj 解析失敗的鍵跳過、不前進 meta（下次再試）。
  function planPull(entries, meta) {
    const set = {};
    const remove = [];
    const nextMeta = Object.assign({}, meta || {});
    for (const k of Object.keys(entries || {})) {
      const e = entries[k];
      if (!isEntry(e) || k === META_KEY) continue;
      if (e.ts <= (nextMeta[k] || 0)) continue;
      if (e.del) {
        remove.push(k);
      } else {
        try { set[k] = JSON.parse(e.vj); } catch (_) { continue; }
      }
      nextMeta[k] = e.ts;
    }
    return { set, remove, meta: nextMeta };
  }

  // pull 套完之後，本機 storage.sync 全量 vs 鏡像 → 要推上去的鍵：
  //   - 鏡像完全沒有的鍵（初次 seed / App 重裝鏡像被清空）
  //   - 鏡像那筆本機已經看過（ts <= meta）、但本機值跟它不同（本機改過、推送失敗沒送到）
  //   - 鏡像有值、本機已刪且看過那筆 → 推刪除
  // 「本機沒看過的鏡像寫入」一律交給 planPull 套用，這裡不碰（對端較新）。
  function planReconcile(localAll, entries, meta, now) {
    const out = {};
    const all = localAll || {};
    const ent = entries || {};
    const m = meta || {};
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    for (const k of Object.keys(all)) {
      if (k === META_KEY || all[k] === undefined) continue;
      const vj = JSON.stringify(all[k]);
      const e = ent[k];
      if (!isEntry(e)) { out[k] = { vj, ts: now }; continue; }
      if (e.ts > (m[k] || 0)) continue;
      if (e.del || e.vj !== vj) out[k] = { vj, ts: now };
    }
    for (const k of Object.keys(ent)) {
      if (k === META_KEY || has(all, k)) continue;
      const e = ent[k];
      if (!isEntry(e) || e.del || e.ts > (m[k] || 0)) continue;
      out[k] = { del: true, ts: now };
    }
    return out;
  }

  // storage.onChanged（sync）的 changes → 要推上去的 entries。
  // applying 是「pull 剛套進來的值」（key → JSON 字串 / REMOVED）：值相同代表是自己
  // 套用引起的 onChanged，不可再推（否則 ts 被蓋成 now、對端較新的寫入會被吃掉）。
  function planPush(changes, applying, now) {
    const out = {};
    for (const k of Object.keys(changes || {})) {
      if (k === META_KEY) continue;
      const c = changes[k] || {};
      const removed = !('newValue' in c) || c.newValue === undefined;
      const sig = removed ? REMOVED : JSON.stringify(c.newValue);
      if (applying && Object.prototype.hasOwnProperty.call(applying, k)) {
        const hit = applying[k] === sig;
        delete applying[k];
        if (hit) continue;
      }
      out[k] = removed ? { del: true, ts: now } : { vj: sig, ts: now };
    }
    return out;
  }

  // background 端掛上同步。回 null = 不是 Safari build（沒有 sendNativeMessage）。
  function install(browser, opts) {
    const o = opts || {};
    if (!browser || !browser.runtime || typeof browser.runtime.sendNativeMessage !== 'function') return null;
    if (!browser.storage || !browser.storage.sync || !browser.storage.local) return null;
    const now = o.now || (() => Date.now());
    const applying = {};
    let lastPull = 0;
    let pulling = null;

    function send(entries) {
      return Promise.resolve(browser.runtime.sendNativeMessage(APP_ID, { type: MSG_TYPE, entries: entries || {} }))
        .then((r) => (r && r.entries && typeof r.entries === 'object') ? r.entries : {});
    }

    function readMeta() {
      return browser.storage.local.get({ [META_KEY]: {} }).then((s) => (s && s[META_KEY]) || {});
    }

    function bumpMeta(entries) {
      const keys = Object.keys(entries);
      if (!keys.length) return Promise.resolve();
      return readMeta().then((meta) => {
        for (const k of keys) meta[k] = Math.max(meta[k] || 0, entries[k].ts);
        return browser.storage.local.set({ [META_KEY]: meta });
      });
    }

    const skippedMemo = new Map(); // 鍵 → 上次寫不進去的值（JSON），見下方 R10-07
    function noteSkipped(keys, e) {
      try {
        const L = globalThis.__JReadLogger;
        if (L && typeof L.log === 'function') L.log('warn', 'system', 'App 同步：有設定寫不進擴充的同步空間', { keys, reason: String(e && e.message || e).slice(0, 120) });
      } catch (_) { /* */ }
    }

    async function doPull() {
      lastPull = now();
      const entries = await send({});
      const meta = await readMeta();
      const plan = planPull(entries, meta);
      const setKeys = Object.keys(plan.set);
      for (const k of setKeys) applying[k] = JSON.stringify(plan.set[k]);
      for (const k of plan.remove) applying[k] = REMOVED;
      // v2.4.11（2026-11-15 review E-02）：**先套值、套成功才推進 meta**。舊版 meta 先
      // 落盤——storage.sync.set 整批失敗（任一 key 超過配額；App 端 shim 沒有 8KB 限制）
      // 或 event page 在兩個 await 之間被 iOS 回收時，meta 已經記成「這些 key 看過了」
      // 但值沒進來：下一輪 planPull 跳過它們、planReconcile 把本機舊值當成「本機改過
      // 沒送到」以 ts=now 推回鏡像，App 端的修改被無聲蓋掉。
      // 套值失敗 → 清掉這輪的 applying 標記、整輪不推進 meta，下次 pull 原樣重試。
      // 舊註解擔心的「套值觸發的 onChanged 漏了 applying 比對」在新順序下最壞是同值以
      // ts=now 多推一次（鏡像值不變、下次 pull 再套一次同值），不會吃掉對端資料。
      // 本機設定那個鍵套進 storage.local，其餘照舊進 storage.sync
      const syncSet = Object.assign({}, plan.set);
      const deviceSet = Object.prototype.hasOwnProperty.call(syncSet, DEVICE_KEY);
      const deviceVal = syncSet[DEVICE_KEY];
      delete syncSet[DEVICE_KEY];
      const syncRemove = plan.remove.filter((k) => k !== DEVICE_KEY);
      const deviceRemove = syncRemove.length !== plan.remove.length;
      try {
        if (Object.keys(syncSet).length) {
          try {
            await browser.storage.sync.set(syncSet);
          } catch (e) {
            // review 2026-12-03 F-07：整批寫不進去時退成逐項寫。原因固定的失敗（某一項超過單項上限；App 端
            // 沒有這個上限）會讓每一輪都整批失敗，其他正常的項目（主題、憑證）也永遠套不進擴充。
            // 寫不進去的那幾項不推進 meta（下次再試；planReconcile 對沒看過的鏡像寫入不會回推）並記一筆
            const failed = [];
            for (const k of Object.keys(syncSet)) {
              try { await browser.storage.sync.set({ [k]: syncSet[k] }); } catch (_) { failed.push(k); }
            }
            if (failed.length === Object.keys(syncSet).length) throw e;
            for (const k of failed) {
              delete applying[k];
              if (Object.prototype.hasOwnProperty.call(meta, k)) plan.meta[k] = meta[k]; else delete plan.meta[k];
            }
            // v3.28.8（review 2026-12-26 R10-07）：同一個鍵、同一個值寫不進去只記一次。原因固定的失敗
            //（單項超過上限）每 30 秒重試一次，原本每次都記一筆，會把其他紀錄洗出記錄緩衝區
            const fresh = failed.filter((k) => {
              const v = JSON.stringify(syncSet[k]);
              if (skippedMemo.get(k) === v) return false;
              skippedMemo.set(k, v);
              return true;
            });
            if (fresh.length) noteSkipped(fresh, e);
          }
        }
        if (syncRemove.length) await browser.storage.sync.remove(syncRemove);
        if (deviceSet) await browser.storage.local.set({ [DEVICE_KEY]: deviceVal });
        if (deviceRemove) await browser.storage.local.remove(DEVICE_KEY);
      } catch (e) {
        for (const k of setKeys) delete applying[k];
        for (const k of plan.remove) delete applying[k];
        throw e;
      }
      await browser.storage.local.set({ [META_KEY]: plan.meta });
      const all = Object.assign({}, await browser.storage.sync.get(null));
      delete all[DEVICE_KEY];
      const dev = await browser.storage.local.get(DEVICE_KEY);
      if (dev && dev[DEVICE_KEY] !== undefined) all[DEVICE_KEY] = dev[DEVICE_KEY];
      const out = planReconcile(all, entries, plan.meta, now());
      if (Object.keys(out).length) {
        await bumpMeta(out);
        await send(out);
      }
      return { applied: setKeys.length + plan.remove.length, pushed: Object.keys(out).length };
    }

    function pull() {
      if (!pulling) {
        pulling = doPull().catch((e) => ({ error: String(e && e.message || e) }))
          .finally(() => { pulling = null; });
      }
      return pulling;
    }

    function pullThrottled() {
      if (now() - lastPull < PULL_THROTTLE_MS) return null;
      return pull();
    }

    browser.storage.onChanged.addListener((changes, area) => {
      let src = changes;
      if (area === 'local') {
        // 擴充的 local 只推本機設定那個鍵（META_KEY、閱讀位置等不上鏡像）
        if (!changes || !(DEVICE_KEY in changes)) return;
        src = { [DEVICE_KEY]: changes[DEVICE_KEY] };
      } else if (area === 'sync') {
        if (changes && DEVICE_KEY in changes) {
          src = Object.assign({}, changes);
          delete src[DEVICE_KEY];   // sync 裡不該有這個鍵；以 local 那份為準
        }
      } else {
        return;
      }
      const entries = planPush(src, applying, now());
      if (!Object.keys(entries).length) return;
      // meta 先前進再送：送失敗時本機值 ≠ 鏡像且 meta >= 鏡像 ts，下次 pull 的 planReconcile 會補推
      bumpMeta(entries).then(() => send(entries)).catch(() => {});
    });

    // 分享擴充取件用：content 抽好的 payload 原樣（JSON 字串）交給原生 handler 寫進收件匣。
    // 只收 id 格式正確、result 是字串的；回原生端的回應（{ ok }），失敗回 { ok: false }
    function sendShare(id, result) {
      if (!SHARE_ID_RE.test(String(id || '')) || typeof result !== 'string') return Promise.resolve({ ok: false, error: 'BAD_REQUEST' });
      return Promise.resolve(browser.runtime.sendNativeMessage(APP_ID, { type: SHARE_MSG_TYPE, id, result }))
        .then((r) => ({ ok: !!(r && r.ok) }), (e) => ({ ok: false, error: String((e && e.message) || e) }));
    }

    pull();
    return { pull, pullThrottled, sendShare };
  }

  const api = { APP_ID, MSG_TYPE, SHARE_MSG_TYPE, META_KEY, DEVICE_KEY, planPull, planReconcile, planPush, install };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    const g = (typeof globalThis !== 'undefined') ? globalThis
      : (typeof window !== 'undefined') ? window
        : self;
    g.__JReadAppSync = api;
  }
})();
