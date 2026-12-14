**English** | [繁體中文](BUILD.zh-TW.md)

# JRead Firefox — Build Instructions for AMO Reviewers

This document explains how to rebuild the submitted Firefox extension ZIP
(`jread-firefox-vX.Y.Z.zip`) from the accompanying source ZIP
(`jread-firefox-vX.Y.Z-source.zip`).

The build process is **trivial**: a single `jq` invocation patches a few
lines of JSON in `manifest.json`. There is **no** minification, bundling,
transpilation, or any other code transformation. All `.js` / `.css` / `.html`
files in the submitted ZIP are byte-for-byte identical to the source.

---

## Prerequisites

- bash 3.2+
- [jq](https://jqlang.org/) 1.6+
- `zip` (standard on Linux / macOS; Windows: install via WSL or Git Bash)

Install jq:

```bash
# macOS
brew install jq

# Ubuntu / Debian
sudo apt-get install jq

# Windows (winget)
winget install jqlang.jq
```

---

## Build Steps

1. Extract the source ZIP. After extraction you should see:
   ```
   jread/
     manifest.json
     background/
     content/
     popup/
     options/
     assets/
     ...
   tools/
     firefox-build.sh
   BUILD.md  (this file)
   BUILD.zh-TW.md  (Traditional Chinese translation)
   LICENSE
   ```

2. Run the build script from the extracted root directory:

   ```bash
   chmod +x tools/firefox-build.sh
   ./tools/firefox-build.sh
   ```

3. Output: `jread-firefox-vX.Y.Z.zip` in the current directory,
   matching the submitted Firefox ZIP byte-for-byte (modulo ZIP timestamp
   metadata).

---

## What the Build Does

The repository's `jread/manifest.json` is the **Chrome version**
(declares `background.service_worker`). Chrome MV3 rejects the
`background.scripts` key with a warning ("requires manifest version 2 or
lower"). Firefox MV3 does not support `background.service_worker` at all.
The two browsers' rules are mutually incompatible, so a single manifest
cannot serve both.

The build performs exactly one transformation, applied via `jq`:

```bash
jq '.background = {"scripts": ["lib/logger.js", "lib/i18n.js", "lib/instapaper.js", "popup/popup-core.js", "content/settings-defaults.js", "lib/app-sync.js", "background/service-worker.js"]} |
    .browser_specific_settings.gecko.strict_min_version = "140.0" |
    .browser_specific_settings.gecko_android.strict_min_version = "142.0" |
    .browser_specific_settings.gecko.data_collection_permissions = {"required": ["none"], "optional": ["websiteContent", "browsingActivity", "authenticationInfo"]}' \
    jread/manifest.json > firefox-build/manifest.json
```

This:

1. Replaces `background.service_worker` with `background.scripts`
   (Firefox's required form for MV3 event-page-style background pages).
   The script ordering is significant: the six dependency files (logger,
   UI strings (`lib/i18n.js`), the Instapaper client,
   `popup/popup-core.js`, settings defaults, app-sync) must load before `background/service-worker.js`, which comes
   last because it depends on the helpers they define. On Chrome the same
   set of files is loaded via `importScripts(...)` at the top of the
   service worker (guarded with `typeof importScripts === 'function'` so
   the calls are a no-op in Firefox's event-page context).
2. Adds `browser_specific_settings.gecko.strict_min_version: "140.0"`
   (the first version that understands `data_collection_permissions`;
   `world: "MAIN"` content scripts need 128).
3. Adds `browser_specific_settings.gecko_android.strict_min_version: "142.0"`
   (the first Firefox for Android version with the data-consent mechanism).
4. Adds `browser_specific_settings.gecko.data_collection_permissions` with
   `"required": ["none"]` and
   `"optional": ["websiteContent", "browsingActivity", "authenticationInfo"]`
   (Mozilla's 2025 built-in data-consent rule). Nothing is transmitted after
   install. Only when the user connects a read-later or AI service does JRead
   send article content, article URLs and the credentials the user entered,
   directly from the browser to that service; no JRead-controlled server is
   involved. The settings page asks for the optional permission with
   `permissions.request()` when the user presses "Agree and continue", and
   until it is granted every outbound `fetch` from extension pages and the
   background is rejected (the consent gate near the end of `popup/popup-core.js`).
   See the [privacy policy](https://reader.jread.app/privacy.html?lang=en).

All other files (`background/*.js`, `content/*.js`, `popup/*`,
`options/*`, `lib/*`, icons, CSS) are copied unchanged.

### Instapaper (v1.6.0 / v1.9.22) — background scripts note

The Instapaper client (`lib/instapaper.js`) and its gitignored consumer keys
(`lib/instapaper-keys.js`) are loaded into the popup / options / reader pages via
`<script>` tags, into the Chrome service worker via `importScripts` (keys
wrapped in try/catch so a missing keys file is a no-op), and — since v1.9.22 —
into the Firefox `background.scripts` array and the Safari event page
(`background/background.html`) as well — the same set of files as the SW's
`importScripts`, and the two event-page lists share one order
(`logger`, `i18n`, `instapaper-keys`, `instapaper`, `popup-core`, `settings-defaults`,
`app-sync`, `service-worker`). Since v3.26.12 the Firefox list omits
`instapaper-keys`: the keys file is never shipped in the Firefox package, and a
`background.scripts` entry pointing at a missing file is a linter error on AMO
(`MANIFEST_BACKGROUND_FILE_NOT_FOUND`). The two lists are otherwise identical.
A missing keys file in a store build is harmless on every
platform: a `<script src>` that 404s is simply
skipped, the rest of the event page loads, and `getInstapaperConsumerKeys()`
returns `null` → Instapaper reports `CONFIG` ("This build has no built-in Instapaper key") while
Readwise keeps working. Before v1.9.22 the event pages did not load the client at
all, so the keyboard-shortcut / long-press send path dispatched to Instapaper
only on Chrome (Firefox / Safari always reported `CONFIG` even though the keys
were present). `test/regression/ios-build.spec.js` forces the three lists
(SW `importScripts`, `background.html`, `firefox-build.sh`) to stay in sync.

---

## Verifying the Build Output

After running `tools/firefox-build.sh`, verify the patched manifest:

```bash
unzip -p jread-firefox-vX.Y.Z.zip manifest.json | jq '{version, background, browser_specific_settings}'
```

Expected output:

```json
{
  "version": "X.Y.Z",
  "background": {
    "scripts": [
      "lib/logger.js",
      "lib/i18n.js",
      "lib/instapaper.js",
      "popup/popup-core.js",
      "content/settings-defaults.js",
      "lib/app-sync.js",
      "background/service-worker.js"
    ]
  },
  "browser_specific_settings": {
    "gecko": {
      "id": "jread@jimmy.zm.su",
      "strict_min_version": "140.0",
      "data_collection_permissions": {
        "required": ["none"],
        "optional": ["websiteContent", "browsingActivity", "authenticationInfo"]
      }
    },
    "gecko_android": {
      "strict_min_version": "142.0"
    }
  }
}
```

---

## Source Repository

Public repository: https://github.com/jimmysu0309/JRead

The Chrome version (`jread/manifest.json` as-is) is the canonical
source of truth. The Firefox build script lives in `tools/firefox-build.sh`
and is also invoked by `.github/workflows/release.yml` for CI reproducibility.

License: see `LICENSE` in the repo.

---

## AMO Source Submission Questionnaire — Quick Answers

For convenience, the typical AMO source submission form answers:

| Question | Answer |
|---|---|
| Do you use any tools to compile / minify / process source? | Yes — `jq` only, to patch a few lines of JSON in `manifest.json`. No JS / CSS / HTML transformation. |
| Are there any third-party libraries? | None. All code is first-party. |
| Build environment | bash + jq + zip (any Linux / macOS / WSL) |
| How to reproduce | `./tools/firefox-build.sh` (see steps above) |
