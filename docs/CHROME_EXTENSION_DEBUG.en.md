**English** | [繁體中文](CHROME_EXTENSION_DEBUG.md)

# Automated debugging guide for Chrome extensions

> An operating manual for Claude Code (or any other LLM agent). Goal: when developing a Chrome extension, Claude should be able to open a real browser **on its own**, load the unpacked extension, trigger behavior and read back the DOM results, **without asking the user to paste console output or screenshots**.

This guide uses JRead as its template, but the method applies to any MV3 Chrome extension. When you copy this workflow into a new project, most of the structure carries over as is.

---

## Why this workflow is needed

Chrome extension development has three pain points for LLMs:

1. **A content script's `window.*` lives in an isolated world**, so it never shows up in the page console in DevTools or in the default environment of `page.evaluate`. Asking the user to paste `window.__YourExt` always returns undefined and sends Claude down the wrong path.
2. **Chrome Stable 137+ blocks the `--load-extension` flag** (Google does not want unpacked extensions to be easy to abuse). Microsoft Edge blocks it too. This breaks a lot of articles that say "use Chrome + CDP on port 9222".
3. **The MV3 service worker can be terminated at any time.** You connect, it drops a few seconds later, and diagnostic messages get lost.

The right combination:

| Component | Choice | Reason |
|---|---|---|
| Automation framework | Playwright | Officially supports loading extensions; stable API |
| Browser | **Playwright's bundled Chromium** | Does not block `--load-extension`; Google Chrome does |
| Connection mode | `launchPersistentContext` | MV3 extensions require a persistent context |
| headless | Playwright's `headless: false` | Extensions only work headed. **Backgrounding goes through Chromium args instead**: by default add `--headless=new` + `--window-position=-2400,-2400` to push the window off screen (zero interference); for bot-challenge sites, replay an HTML snapshot with `--html fetch|<file>` (the main document is intercepted and replayed, subresources are fetched with a desktop UA; implemented in `installHtmlSnapshotReplay` in `tools/audit-lib.js`) rather than working around it with `--headed` |
| Verification channel | `chrome.tabs.sendMessage` from the SW → content script | Handles world isolation correctly |

---

## Three tiers of background debugging (single source of truth for not disturbing Jimmy's foreground)

> Pain point: cage (Claude in Chrome) can debug with Jimmy's real profile, but it brings tabs to the **foreground** and steals focus, which seriously disrupts Jimmy's work. The three tiers below go from lightest to heaviest; the goal is to use exactly the tier the job needs and leave Jimmy's foreground Chrome alone as much as possible. **Rule for picking a tier: if a lower tier works, don't jump to a higher one.**

| Tier | When to use | Tool | Interference for Jimmy | DOM precision |
|---|---|---|---|---|
| **Tier 1** | Ordinary sites, no login needed | `debug-harness.js` (separate /tmp profile) | None (headless + off screen) | Full (CDP reads DOM/rect/computed) |
| **Tier 2** | Login needed, but you can log in once in a dedicated profile | `debug-harness.js --profile <name>` | None (runs in the background) | Full |
| **Tier 3** | **Must be Jimmy's live main Chrome** (a live session that can't be re-logged elsewhere) | cua-driver (background pixel-level driving) | Doesn't steal focus (background) | Limited (pixels/AX, see below) |

### Tier 1 — background harness with a separate profile (default, most common)

The existing `tools/debug-harness.js`: uses a separate persistent profile (`/tmp/jread-pw-profile`), `--headless=new` + a window pushed off screen (`--window-position=-2400,-2400`) to load the dev build of JRead, and reads the DOM over CDP. It never touches Jimmy's Chrome in the first place.

```bash
node tools/debug-harness.js --url https://example.com/article
```

Most JRead bugs (cleaner/styler/detector, no login needed) go through this tier.

### Tier 2 — persistent profile with login state (background)

`--profile <name>` replaces /tmp with `~/.jread-debug/profiles/<name>`, a persistent profile that is **reused across runs**. Cookies/sessions for sites you have logged into in that profile persist (verified: after a run, `Default/Cookies` + `Local Storage` are written to disk), so later background runs carry the login state automatically.

One-time login (the window comes on screen; just close it once you've logged in):

```bash
node tools/debug-harness.js --profile work --login --url https://paywalled-site.com
```

Background debugging after that (headless, off screen, no interference):

```bash
node tools/debug-harness.js --profile work --url https://paywalled-site.com/some-article
```

**Compatibility note**: content scripts (cleaner/styler/detector) are reloaded from disk on every run → changing them **does not need `--fresh`**, and the login state survives; only changes to the background SW need `--fresh` (which wipes that profile's login state, so you have to log in again).

**Why not just copy Jimmy's real Chrome profile**: on macOS, Chrome encrypts cookies with the "Chrome Safe Storage" key in Keychain; copied into Playwright Chromium (a different app with a different Safe Storage key) they can't be decrypted. On top of that, Chrome 137+ blocks `--load-extension`, so real Chrome can't load the dev build of JRead. A dedicated profile with a one-time login is a more stable, cleaner and completely non-invasive solution.

### Tier 3 — cua-driver driving Jimmy's live main Chrome in the background

> The irreducible case: it has to be the **main Chrome Jimmy is running right now, with its live profile** (a session that can't be re-logged in a Tier 2 dedicated profile). cage can reach it but takes over the foreground; [cua-driver](https://github.com/trycua/cua) is the only tool that can touch it **in the background without stealing focus**.

**Status (2026-06-18): drive-and-read verified in practice.** After loading the `cua-computer-use` MCP tools in a new session, the full four steps ran against Jimmy's live main Chrome (pid + window_id, `is_on_screen:false` throughout / foreground on another Space): (1) `check_permissions` returned true for all three items, attributed to the `com.trycua.driver` daemon; (2) `get_window_state` read that tab's AX tree in the background (the text structure of the title / links / subscription footer and other residue was readable, element_count 1381); (3) `hotkey ["option","r"]` without window_id (the auth-message path, doesn't steal the foreground) triggered JRead reader mode in the background; (4) reading the AX again (element_count 902, 479 fewer elements) + a `vision` capture of the background window confirmed the reader card had rendered and the clutter had left the main view. Chrome was never brought to the foreground.<br>(Earlier history: installed + authorized + MCP registered and Connected; the CLI for background enumeration/AX reading had already been smoke-tested.)

The installed version is whatever `cua-driver --version` reports (0.83.0 as of 2026-12-22; Rust backend, the maintainer's current default; if background AX on macOS performs poorly, reinstall with `--backend=swift`).

#### Installation (done; follow these steps to reinstall or set up another machine)

TCC permission dialogs only recognize app bundle identity, so **the authorization toggles can only be clicked by a human**; Claude can't click them on your behalf.

```bash
# 1. Install (Homebrew: CuaDriver.app → /Applications, binary symlink → /opt/homebrew/bin/cua-driver)
#    Side effect: running `cua-driver mcp-config` places a cua-driver skill symlink in ~/.claude/skills/ (`cua-driver skills uninstall` removes it)
brew install --cask cuadriver

# 2. Start the background daemon (-g: don't bring to foreground) + authorize
open -n -g -a CuaDriver --args serve
cua-driver permissions grant          # opens the System Settings pane; completes automatically once a human authorizes
#    In System Settings → Privacy & Security, turn on both items for CuaDriver:
#      ① Accessibility (read the AX tree, send clicks/keystrokes)
#      ② Screen Recording (capture a single window)
#    Turning on Screen Recording usually asks to "Quit & Reopen" CuaDriver → the daemon gets killed;
#    rerun `open -n -g -a CuaDriver --args serve` and verify again.
cua-driver permissions status --json  # confirm accessibility/screen_recording/capturable are all true

# 3. Hook up MCP (run in the JRead project directory. --legacy-mcp keeps the tools described below; without it only apps / computer / browser / recording are listed.
#    The old flag --claude-code-computer-use-compat no longer exists in 0.83.0; keeping it makes startup fail)
claude mcp add-json cua-computer-use '{"command":"/opt/homebrew/bin/cua-driver","args":["mcp","--legacy-mcp"]}'
claude mcp list | grep cua            # should show ✔ Connected
```

**MCP tools only load in a newly started Claude Code session**: the session you installed from has no tools (but you can verify directly from the CLI with `cua-driver call <tool> <json>`).

#### Driving model + tool set (tested)

Input tools (`click` / `double_click` / `type_text` / `press_key` / `hotkey` / `scroll`) are sent via `CGEventPostToPid` to **a specific pid**, **in the background without stealing the foreground** (no need for `bring_to_front`). Target Jimmy's Chrome window with `pid` + `window_id`.

Reading works on three signal layers (from structured to pixels):
1. **`list_windows`** → lists windows (app / title / bounds / z-order / pid / window_id), including those on other Spaces; filter with `app` or `pid`. Use it first to find the Chrome window's pid+window_id.
2. **`get_window_state`** → walks that window's AX tree and returns **the UI rendered as Markdown, with every interactive element tagged `[N]`**. Chrome exposes web content to AX, so this layer **can read the structure of the page title / links / residual text**. This is Tier 3's main "DOM-ish" reading channel; residual-clutter checks rely on it, no OCR needed. `click` takes the `element_token` from the latest read (format `<snapshot_id>:N`, no coordinates to compute).
3. **The window screenshot returned by `get_window_state` / `zoom` (cropped region as JPEG, needs a screenshot first)** → the visual layer. For a screenshot only, set `include_accessibility_tree:false`. Bugs you judge by eye, such as broken layout, image size, alignment and low contrast, are judged directly from screenshots.

**How to get precise geometry (gap/width in px)**: the AX tree gives structure, not precise rects. When you need px measurements, use JRead's existing "instrument printed into a red-bordered div on the page" pattern (see memory / the iOS instrument routine): have the content script **render** `getBoundingClientRect`/computed values **into an on-page overlay**, then read them back via cua screenshot/AX; or fall back to Tier 2 and reproduce in a dedicated profile (which has full CDP).

#### Risks

cua is pre-release and its API changes fast (the README itself says to expect rough edges); and it has been granted two high-privilege permissions, Accessibility + Screen Recording, under `com.trycua.driver`. So **Tier 3 is only for live-profile cases that Tier 1/2 can't reach**, not for everyday use. Uninstall: `brew uninstall --cask cuadriver`.

### Lessons from building this round (2026-06-18)

Starting from the pain point "cage debugging always has to happen in the foreground and disrupts Jimmy", the process of researching cua and building the three tiers produced a few lessons worth recording:

1. **Inventory what your existing tools can do before deciding whether to add a new dependency.** I originally assumed background debugging required cua. After taking stock: Tier 1 (the existing `debug-harness.js`) already ran `--headless=new` + window pushed off screen = zero interference; Tier 2 was only one flag away ("put the window on screen to log in once"), since the mechanism for a persistent profile keeping login state across runs already existed (it's reused as long as you don't pass `--fresh`). **Most of the need was framing existing capabilities as a strategy, not writing anything new.** I nearly installed a high-privilege app for capabilities I already had.

2. **cua-driver's role is "filling the last gap", not "replacing cage".** Its unique value is exactly one thing: driving "Jimmy's live main Chrome / live profile" in the background, a case Tier 1/2 can't reach. It is not a better DOM tool. **Rule for picking a tier: if a lower tier works, don't jump to a higher one**: ordinary sites use Tier 1, login state uses Tier 2, and only cases that truly require the live profile use Tier 3.

3. **Test a tool's real capabilities; don't infer them from the README** (echoing probe-before-code). Before starting I assumed "cua = pixel screenshots only, DOM precision is lost", and nearly designed an on-page overlay to compensate. One look at `cua-driver list-tools` showed that `get_window_state` turns the web page's AX tree into Markdown with `element_index`, so structured reading of page text/links was never lost. **Preconceived assumptions about limitations lead to over-engineering.**

4. **Don't copy the real Chrome profile to get login state**: macOS cookies are encrypted with the Keychain "Chrome Safe Storage" key, and copied into Playwright Chromium (a different app, a different key) they can't be decrypted; plus Chrome 137+ blocks `--load-extension`. **A dedicated persistent profile + one-time login** is the more stable, non-invasive solution, sidestepping the whole encryption/decryption and profile-lock mess.

5. **Two installation/authorization pitfalls**: (a) when you turn on the "Screen Recording" permission, macOS asks to restart CuaDriver → the background daemon gets killed → you must restart it with `open -n -g -a CuaDriver --args serve` before the permissions can be verified; (b) `permissions status` reflects the daemon's own TCC identity (`com.trycua.driver`); if the daemon isn't running it returns `unknown`, which does not mean the permission is missing.

6. **A freshly connected MCP server has no tools in the current session**: MCP tools only load when a Claude Code session starts. To verify right after hooking it up, call `cua-driver call <tool> <json>` from the CLI; actually using the MCP tools requires a new session.

---

## Frozen corpus and fingerprint comparison (which sites changed when you change one rule)

Added 2026-11-18; the tool is `tools/corpus.js`. The problem it solves: cleaner / styler / detector rules affect one another. Regression spec fixtures are hand-written minimal reproductions that only check "this bug hasn't come back", so they can't see "some other site changed". Page rounds run against live pages: slow, different content every time, and run after the fact, so regressions aren't discovered until the next round.

The approach is to freeze real pages into offline snapshots, replay all of them after a code change, and compare each page against a baseline.

```bash
node tools/corpus.js check                 # day to day: run this after changing code (exit 1 if there are differences)
node tools/corpus.js check --only wiki     # only pages whose id contains wiki
node tools/corpus.js shot --only bbc       # see what a page looks like now (screenshots in ~/.jread-debug/corpus/shots/)
node tools/corpus.js shot --only '=npr.org_f1767e,womany'   # comma-separated fragments (any match); =<id> for an exact match
node tools/corpus.js accept                # all differences confirmed as expected → accept as the new baseline
                                           # Two kinds of results are skipped by default (exit 1 if any were skipped): pages where
                                           # reader mode did not start (unless the baseline was already inactive; add --allow-inactive
                                           # only for pages that should never enter reader mode), and fingerprints not produced by the
                                           # current jread/ (code changed after check, or only some pages were re-checked with --only:
                                           # rerun check; add --any-run only if you really mean it)
node tools/corpus.js capture --url <URL>   # add a page to the corpus (every page with a fixed bug should be added)
node tools/corpus.js capture --url <URL> --translate   # capture the translated snapshot (id ends in _translated); the translation engine used is stored in the snapshot's translateEngine, and `list` shows it
node tools/corpus.js capture --url <URL> --html test/blocked-html/<filename> [--translate]   # sites that block headless: the main document comes from a saved HTML snapshot (subresources are still fetched from the real site); the source is stored in the snapshot's htmlSource
node tools/corpus.js capture --url <URL> --scroll [--translate]   # before capturing, scroll to the bottom one screen at a time and back to the top: content the site only lays out / loads once scrolled into view (MathJax's `<mjx-lazy>` on en Wikipedia) is stored as an empty shell if you don't scroll. No scrolling by default (infinite-scroll sites would load extra content); the snapshot records `scrolled`, `list` shows "scrolled first", and remember to add the flag when recapturing such pages
node tools/corpus.js list
```

**Differences come in four levels**, and the report is sorted by severity:

| Level | Meaning | What to do |
|---|---|---|
| Broken | Reader mode won't activate, or the replay errored | Always investigate |
| Content changed | Visible text blocks or images were added / removed, the main article container changed, the author/date line changed | Look page by page: on the page you're fixing this time it's expected; on any other page it's a regression |
| Layout only | Same content, but position, size, spacing or page-mode page count differs | Expected when changing the styler; check the screenshot with `shot` to confirm it hasn't gotten worse |
| New page, reader mode inactive | Not in the baseline, and reader mode did not start (the fingerprint is the original page's text) | Find out why first; `accept` skips it by default |
| New page | Not in the baseline | Accept after looking at the result (the report prints the content root, title and block count) |

**Why replaying a snapshot gives the same result every time**: all site scripts are disabled (elements stay in place, JSON-LD untouched); replay runs offline, with the main document and CSS served from the snapshot, images answered with same-size placeholders based on the original dimensions recorded at capture time, and all other requests aborted. It goes through the real extension loading path (same as `debug-harness`). Verified in practice: two consecutive runs on the same version give zero differences, and offline replay fingerprints match those from the live site.

**Handling flakiness** (built into the tool, no human judgment needed): it waits for the page to settle before measuring (two identical consecutive measurements count as stable); when a replay errors or page mode fails to take effect, it retries once in a brand-new browser and lists the retried pages at the end; `check` automatically runs a confirmation pass on pages with differences, and pages that match the baseline on the rerun are listed as "flaky" and not counted as differences. In practice the flaky rate across 432 fingerprints is about 1 to 2. **If the same page shows up on the retry or flaky list every time, that page has a timing problem and needs investigating**; it is not noise you can ignore.

**File locations**: snapshots in `test/corpus/pages/<id>.json.gz`, baselines in `test/corpus/baseline/<id>.<mode>.json`, both in the private test repo (they contain third-party site HTML and aren't public). The site list comes from the same source as page rounds (`docs/excluded/page-rounds-sites.md`); pages outside that list are captured one at a time into `test/corpus/pages/` with `capture --url` (`test/corpus/urls.txt` is an optional list of extra URLs, read only if the file exists; there is none at the moment). The current run's results go in `~/.jread-debug/corpus/current/` and the report in `~/.jread-debug/corpus/report.txt` (deliberately outside the project: the project directory is in iCloud Drive, and rewriting a whole batch spawns "filename 2" sync-conflict copies).

**Comparing two versions** (refactoring equivalence checks, bisecting):

```bash
git archive v2.5.18 jread | tar -x -C /tmp/old
node tools/corpus.js run --ext /tmp/old/jread --out /tmp/fp-old
node tools/corpus.js run --out /tmp/fp-new
node tools/corpus.js compare /tmp/fp-old /tmp/fp-new
```

**Survey before writing code for a new rule** (`--after`): when you want to add a cleaner rule, first write the criterion as an in-page measurement and run it across the whole corpus to see which elements on which pages it would hit, then decide on thresholds. The module format is `module.exports = async (page) => serializable result`, and the result is stored in each fingerprint's `after` field:

```bash
node tools/corpus.js run --out /tmp/census --after ./my-census.js
```

Example: for the v2.5.20 "duplicate image index block" rule, a survey of 144 pages found that only the plos thumbnail carousel matched in full; the flag row on Hebrew Wikipedia was only a partial duplicate and didn't match.

The same measurement module can also be run against the live site: `node tools/debug-harness.js --url <site> --after ./my-census.js` (since v2.5.23), with results printed to stdout after `===== AFTER MODULE =====`. Its purpose is to tell "only in the snapshot" apart from "also on the live site": for any anomaly the corpus measures, first measure the live site once with the same module; only if both agree is it a JRead problem (v2.5.23: Wikipedia's formulas were empty in the snapshot but laid out once scrolled into view on the live site, an offline artifact; squidfunk's code blocks were hidden in both, which was JRead).

**Modes**: by default only scroll mode at 1280×900 is run. `--variants scroll,paged,narrow` adds page mode and a 430-wide viewport; each mode has its own baseline.

**Other shared options**:

| Flag | Default | What it does |
|---|---|---|
| `--jobs N` | 4 | How many browsers replay at once. Lower it when the machine is under load, or when you suspect "did not settle during measurement" is caused by load (`--jobs 1` is the most stable and the slowest) |
| `--wait <ms>` | 4500 | How long to wait after entering reader mode before measuring (it has to outlast the 1-second and 3-second re-measure timers; a smaller value measures a layout that is not finished) |
| `--shots N\|all` | 12 screens for scroll and 430-wide, 40 pages for page mode | How many screens / pages `shot` captures from the start; `all` captures to the end |
| `--tail N` | 4 | How many screens / pages `shot` also captures from the end (the only way to see the tail of a long article); `--tail 0` skips it |

**What this checks and what it doesn't**:

- Checks: on the same frozen DOM, whether detection (which main article container is chosen), cleaning (which text and media are still visible) and layout (each block's position and size) have changed
- Doesn't check site scripts' dynamic behavior (lazy loading, late-inserted widgets, SPA navigation, dynamic observer timing); that layer still belongs to `debug-harness` on live sites and to page rounds
- Doesn't check site redesigns after the snapshot; the corpus is the page as it was then
- Doesn't check whether the baseline itself is correct; fingerprints only answer "did it change"
- Doesn't check WebKit / Safari, iOS, or actual font glyph widths
- Doesn't check the horizontal arrangement inside MathML formulas (glyph x and width): Chromium's math glyph widths vary depending on which pages the rendering process laid out before (distill's ∇ jumps between 12.7 and 10.7px, and forcing a relayout doesn't change it), which flakes occasionally in parallel batches; formula text, vertical position and height are still compared (2026-11-28)
- Translated DOM can only be checked for pages captured with `--translate`

Forcing function: `test/regression/tools-corpus.spec.js` (the comparison logic's level classification; every snapshot must have a baseline).

## What to separate when running harnesses in parallel (2026-11-20)

When several harnesses/batches run at once, three things collide; keep each separate:

- **Browser profile**: `debug-harness.js` shares `/tmp/jread-pw-profile` by default; in parallel, give each run a different `--profile <name>`
- **Translation extension copy**: every translation pass deletes and re-copies the Shinkansen copy at `~/.jread-debug/shinkansen-devtail` on startup, so two translation passes running at once delete each other's copy mid-load. Set the environment variable `JREAD_SHINKANSEN_CACHE=<its own directory>` for each
- **Screenshot and output directories**: `.playwright-mcp/` and `docs/excluded/page-rounds/` are fixed paths; in parallel, use working copies (copy the whole repo outside the project, with `node_modules` as a symlink) so each runs separately

`tools/batch-page-rounds.sh` accepts `PR_SHARD="i/n"` (i starting at 0) to run only the i-th share of the list, so two or three can run in parallel; the progress file name gets a `-shard<i>` suffix. `corpus.js check` always writes its output to `~/.jread-debug/corpus/current`, so the only way to run it in parallel is to isolate with `HOME`.

When the spacing check's on-screen confirmation layer can't capture a segment, it prints the reason (page won't scroll / range too small / both blocks too narrow); to see the screenshots it actually computed from, set `JREAD_GAP_PIXEL_DUMP=<directory>`.

## Safeguards against stuck tools (watchdog, per-site timeouts, heartbeat files)

Added 2026-11-18. Background: the harness only had timeouts on individual steps; `page.evaluate` has no timeout, and when a screenshot hangs the process never exits, so background tasks never receive a completion notification and the main thread keeps waiting (it once stayed stuck for a whole day).

Three safeguards, with `tools/watchdog.js` as the single source of truth:

- **Overall deadline**: every script under `tools/` that opens a browser starts with `require('./watchdog.js').install({ name, limitSec })`. When the deadline passes it prints `WATCHDOG: <名稱> 超過 N 秒未結束` ("<name> did not finish within N seconds") plus the last line of output (= the step after which it got stuck), exits with **exit 124**, and closes the browser too. Defaults: `debug-harness` 300 seconds (normally about 35 seconds), `page-rounds-harness` 600 seconds per pass (both passes together normally take about 2 minutes). The interactive `--keep` / `--login` modes have no deadline. `JREAD_WATCHDOG_SEC=<seconds>` overrides it; `0` disables it
- **Per-site timeout in batches**: `batch-page-rounds.sh` wraps each site in `timeout -k 15 $SITE_TIMEOUT_SEC` (default 1350 seconds = the two-pass limit plus headroom); a timeout is recorded as `TIMEOUT` and the batch moves on to the next site, with a separate column in the final tally. **TIMEOUT = not verified**, and you must say so when reporting. Progress is written to `docs/excluded/page-rounds/_batch-progress.log` (one line when each site starts and one when it finishes)
- **Heartbeat file**: a running tool writes its progress to `~/.jread-debug/heartbeat/<pid>.json` every 5 seconds (immediately when there's new output) and removes it on exit. Check with `node tools/watchdog.js`: it lists all running tools, `STALE` = no output for more than 120 seconds, `DEAD` = the process is gone; exits 1 if anything is abnormal. `--stale <seconds>` changes the no-output threshold (default 120); `--clean` also deletes heartbeat files left behind by dead processes (otherwise every check reports the same `DEAD` again)

**Hand-written probes follow the same rule**: add an `install` line at the top, and wrap long-running shell commands in `timeout`. Forcing function: `test/regression/tools-watchdog.spec.js` (fails if a new browser-opening script under `tools/` doesn't install the watchdog).

Layers not covered: processes blocked synchronously (timers don't fire while `spawnSync` is running, so the caller must pass its own `timeout` option and call `stop()` first), and the agent itself going in circles (the process isn't stuck but isn't making progress; that relies on the main thread checking the last-output time in the heartbeat file).

## How to tell "not verified" from the output (2026-12-26)

A ✅ only means "it ran and found nothing". The cases below mean "it never verified anything"; they used to print green or say nothing at all, and now each has a fixed signal:

| Signal | Meaning | Tool |
|---|---|---|
| Final `SUMMARY: reader=on\|off toggle=ok\|fail ok=N warnings=N blocked=N` | One summary line. Exit code is 1 when `reader=off`, `toggle=fail`, or `blocked` is above 0; `warnings` is a count for a human to read | `debug-harness` |
| `⛔` translation round translated nothing / was still running at the wait limit | This round does not count as verifying the translated page. Page rounds records fail `translate-round-not-translated` / `translate-round-not-settled`; `corpus.js capture --translate` refuses to save the snapshot | all three |
| `⛔` no result (`no article`) | Reader mode was gone when the audit ran, so that audit verified nothing. Page rounds records fail `audit-error` | `debug-harness`, page rounds |
| `CONTENT-KEPT AUDIT` reporting blocks outside the card or tags lost | Main content tagged before the toggle is not in the card. A high outside share (3 or more blocks and 30% or more) is review `prose-outside-card` in page rounds; lost tags are `*-tag-lost` | `debug-harness`, page rounds |
| CONTRAST reporting "scan cap reached" or "text colour could not be parsed" | Some elements were not checked, so no ✅. Page rounds records review `contrast-truncated` / `contrast-unparsed` | `debug-harness`, page rounds |
| `⚠️` baseline has N more fingerprints this run did not compare | Only scroll mode ran; paged and narrow baselines were not compared. Add `--variants scroll,paged,narrow` when changing the styler or paged mode | `corpus.js check` |
| `⚠️` page indicator shows page M at screenshot N | The page-flip key was swallowed; the per-page screenshot is not the page you expected | `debug-harness --paged`, `webkit-paged-probe` |

When the byline line of `CONTENT-KEPT AUDIT` reports "missing", read the next line first: if the unified meta line (since v3.9.0) is present, the site's own byline being replaced by it is expected.

## Prerequisites

1. **Node.js** ≥ 18 (required by Playwright)
2. **The project uses MV3** (`manifest_version: 3`)
3. **The project has a message API that can be triggered from the SW** (such as `TOGGLE_READER_MODE`). If it doesn't, add one first; otherwise automation can only look at static state.

---

## Step 1: Install Playwright

In the project root:

```bash
npm install --save-dev playwright
npx playwright install chromium
```

Note: `npx playwright install chromium` downloads a bundled Chromium (a few hundred MB, stored in `~/Library/Caches/ms-playwright/`). This is the key point: it is **not** the Google Chrome installed on your system.

---

## Step 2: Project directory structure

```
<project-root>/
├─ <extension-folder>/        # manifest.json and the extension source (JRead's is called jread/)
├─ tools/
│  └─ debug-harness.js        # ← the star of this guide
├─ docs/
│  └─ CHROME_EXTENSION_DEBUG.md  # this document
├─ package.json               # add a line "debug": "node tools/debug-harness.js"
└─ ...
```

---

## Step 3: debug-harness.js template

Core structure (using JRead as the example; see `tools/debug-harness.js` for the full version):

```js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const EXT_PATH = path.join(__dirname, '..', '<extension-folder>');
const PROFILE_DIR = '/tmp/<your-ext>-pw-profile';
const URL = process.env.TARGET_URL || 'https://example.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (process.argv.includes('--fresh')) {
    fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(PROFILE_DIR, { recursive: true });

  // 1. Launch a persistent context + load the extension
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chromium',        // required
    headless: false,            // required
    viewport: { width: 1280, height: 900 },
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });

  // 2. Wait for the service worker to start (the MV3 background is a SW)
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
  sw.on('console', m => console.log('SW', m.type(), m.text().slice(0, 300)));

  // 3. Close about:blank and open a new tab (the old tab existed before the extension loaded, so content scripts won't be injected into it retroactively)
  for (const p of ctx.pages()) { try { await p.close(); } catch {} }
  const page = await ctx.newPage();
  page.on('console', m => console.log('PAGE', m.type(), m.text().slice(0, 200)));
  page.on('pageerror', e => console.log('PAGE ERROR:', e.message));

  // 4. Navigate + wait for content script injection (document_idle)
  await page.goto(URL, { waitUntil: 'load' });
  await sleep(2500);

  // 5. Find the tab's id (query from the SW side; content scripts can't read the tab id)
  const tabId = await sw.evaluate(async (u) => {
    const ts = await chrome.tabs.query({});
    return (ts.find(t => t.url === u) || ts.find(t => t.url && !t.url.startsWith('chrome')))?.id;
  }, URL);

  // 6. The SW sends a message to the content script to trigger behavior
  const result = await sw.evaluate(async (id) => {
    try {
      const res = await chrome.tabs.sendMessage(id, { type: 'TOGGLE_READER_MODE' });
      return { ok: true, res };
    } catch (e) {
      return { ok: false, err: e.message };
    }
  }, tabId);
  console.log('toggle:', result);

  await sleep(1200);

  // 7. Verify the DOM (observe via the shared DOM; don't touch isolated-world variables)
  const state = await page.evaluate(() => ({
    hasActiveArticle: !!document.querySelector('[data-your-ext-active="1"]'),
    injectedStyle: !!document.getElementById('__your-ext-style'),
  }));
  console.log('state:', state);

  // 8. Screenshot for Claude to check by eye
  await page.screenshot({ path: '/tmp/ext-debug.png' });

  if (!process.argv.includes('--keep')) await ctx.close();
})().catch(e => { console.error(e.message, e.stack); process.exit(1); });
```

---

## Step 4: How the LLM uses it

The typical flow when Claude uses this harness inside Claude Code:

```
1. Change the extension code
2. npm test (regression pass)
3. node tools/debug-harness.js --fresh
   → read the SW/PAGE logs, DOM state and gap data from stdout
     (JRead's GAP AUDIT has two layers: spacing between elements, and an on-screen confirmation of
      "an element occupies the space but the screen is a single color" — audit-lib's
      verifyCoveredGapsByPixels; ranges it couldn't confirm are listed instead of printing a green light)
4. Read /tmp/ext-debug.png (for JRead: `.playwright-mcp/jread-viewport.png` / `jread-reader-fullpage.png` / `jread-page-NN.png` in page mode)
   → confirm the visuals by eye
5. If there's a problem, change the code and repeat 3–4
6. Once OK, ask the user to reload manually in Chrome to verify → commit/bump/release
```

Key point: **step 3 can be run many times without user involvement**.

---

## Step 4.5: Hypothesis-verification order (a hard requirement when fixing the detector / cleaner / styler)

**Before touching extension code, you must first use the harness to verify your fix hypothesis on the real site.** This runs against many LLMs' habits: it is not "change code → run unit tests → run harness" but "probe the real DOM to verify the hypothesis → change code → lock the behavior with fixture + spec → verify visuals with the harness".

### Why unit tests / fixtures can't serve as hypothesis-verification tools

A fixture is **a minimal reproduction you wrote yourself**, and it misses elements that appear in a real site's candidate list: site-wide wrappers, class-less divs auto-generated by the CMS, third-party ad containers, hidden meta blocks that still contain text, and so on. An algorithm validated on a fixture will produce a different top-N candidate list on the real site and often picks the wrong one.

The right role for a fixture is **a forcing function (locking behavior against regressions)**, not a hypothesis-exploration tool.

### The correct order

1. **Write a one-off probe script** (`tools/probe-<site>.js`) that injects the candidate scoring/decision logic directly into `page.evaluate` and runs it against the real site's DOM:

    ```js
    const top = await page.evaluate(() => {
      // The new algorithm you're considering: write it right here, not yet in the extension code
      const scoreMap = new Map();
      for (const el of document.querySelectorAll('p, li, h2, h3')) {
        const base = calcContentScore(el);
        bumpParentAndGrandparent(el, base, scoreMap);
      }
      const results = [];
      for (const [el, raw] of scoreMap) {
        results.push({ tag: el.tagName, cls: el.className, score: raw, ... });
      }
      return results.sort((a, b) => b.score - a.score).slice(0, 15);
    });
    console.table(top);
    ```

2. **Check the top-N by eye**: confirm that first place is the main article container you expect and that site chrome / sidebars / list items haven't crept into the top. Check whether the score gap is stable enough (first place 47, second place 17 → stable; first place 24, second place 22 → unstable, easily flipped by noise).

3. **Only change extension code once the hypothesis holds.** If it doesn't, go back to step 1 with a new hypothesis; at this point the cost is very low, because extension code / fixtures / specs haven't been touched yet.

4. **Lock the hypothesis in as fixture + spec.** The fixture needs enough real structure (not just the main article, but also the competing candidates, such as the site-wide wrapper your probe found) so the spec genuinely checks that "the new algorithm picks the right one rather than a competitor".

5. **Sanity check**: temporarily break the fix and run the spec to confirm it fails → restore and confirm it passes.

6. **Verify the real visuals with the harness.**

7. **Delete the probe script when done** (it's one-off and doesn't go into a commit).

### Counterexample: the cost of the wrong order

We hit this on 2026-04-21 while fixing the JRead detector:
- Wrong order: designed a "multi-branch penalty" rule on a jsdom fixture → npm test passed → only then ran the harness → found that the real Stratechery page had `div.wp-site-blocks` (a site-wide wrapper with as many as 32 descendant p elements), a competitor the fixture didn't cover → the multi-branch penalty wasn't strong enough → had to **rewrite the whole thing** as a Readability-style bubble-up
- Right order: run a probe on the real site listing the top 15 → see the site-wide wrapper in first place → switch hypotheses and probe the bubble-up result → the real main article scores 47 vs 17 for second place → hypothesis confirmed → only then touch the detector code, getting it right in one go

The difference in cost: the wrong order costs an extra round of code rewriting + fixture expansion; the right order needs only a single probe script (deleted after running).

---

## The seven most common pitfalls

### 1. `page.evaluate(() => !!window.__MyExt)` is always false

**Cause**: the content script runs in an isolated world and `page.evaluate` runs in the page's main world; they are two different windows.

**Fix**:

- Don't check `window.__MyExt` itself.
- Check the "side effects" instead: the content script changed the DOM / injected a `<style>` / added a `data-*` attribute. All of these **live in the shared DOM**, which `page.evaluate` can see.
- Or use `chrome.scripting.executeScript({ world: 'MAIN' })` to inject the verification logic into the main world (rarely needed).

### 2. `--load-extension` has no effect

**Cause**: if you're using `channel: 'chrome'` or the system-installed Google Chrome, newer Chrome versions block this flag.

**Fix**: always use `channel: 'chromium'`, i.e. Playwright's bundled Chromium.

### 3. The extensions page shows the extension as empty / developer mode is greyed out

**Cause**: you're using Playwright MCP, which doesn't support persistent contexts (as of 2026/04); see [microsoft/playwright#39569](https://github.com/microsoft/playwright/issues/39569).

**Fix**: **don't** use Playwright MCP to load extensions. Write a standalone node script that uses `chromium.launchPersistentContext`.

### 4. The content script isn't injected into the first tab

**Cause**: Playwright opens `about:blank` at startup, before the extension has finished registering, and content scripts aren't injected retroactively.

**Fix**: call `.close()` on `ctx.pages()[0]`, then `ctx.newPage()` before navigating.

### 5. `waitUntil: 'networkidle'` hangs

**Cause**: modern web pages have long-lived WebSockets / analytics beacons / ad SDKs and never go idle.

**Fix**: just use `'load'`, then add `sleep(2500)` to wait for the document_idle content script.

### 6. The SW appears to load but prints no logs

**Cause**: Playwright's console listener was attached too late, or the SW had already finished running.

**Fix**: as soon as the SW is up, call `sw.on('console', ...)` and then `sw.evaluate(() => 'ping')` to make sure CDP is attached; after that, any `console.log/warn/error` from the SW goes to the listener.

### 7. `chrome.tabs.sendMessage(id, ...)` throws `Could not establish connection`

**Cause**: the content script hasn't finished injecting yet, or this tab never gets injected at all (chrome://, extension pages, some CSP-restricted sites).

**Fix**: wait at least 2.5 seconds after navigating; wrap it in try/catch and return ok:false; if needed, fall back on the SW side to `chrome.scripting.executeScript` to inject actively (the standard approach for popups).

---

## How to let Claude know about this capability

Put the following section in the project's CLAUDE.md (or a similar agent instruction file):

```markdown
## Automated debugging

This project has `tools/debug-harness.js`, which automatically loads the extension, opens the target page, triggers reader mode,
reads the DOM state and saves a screenshot to `.playwright-mcp/jread-viewport.png`.

When you need to:
- verify that the content script's DOM changes are as expected
- measure element layout (gaps, computed styles)
- produce screenshots to compare visuals

run it yourself:
  node tools/debug-harness.js --fresh
  # or for a specific URL
  JREAD_URL=https://example.com node tools/debug-harness.js --fresh
  # verify page mode (writes settings.pagedMode=true before toggling, prints PAGED AUDIT:
  # computed column CSS values / page count / keyboard page-turn stride)
  node tools/debug-harness.js --fresh --paged
  # for the other flags (--url / --translate-first / --set k=v / --scheme / --width / --height / --html / --profile /
  # --pre-scroll / --pre-wait <ms>)
  # and when to use them, see the /harness-verify skill; for non-Chinese sites, also run --translate-first

Then Read `.playwright-mcp/jread-viewport.png` and analyze the stdout log.
No need to ask the user to paste console output or screenshots; this is a self-service tool.

Note: `window.__JRead` lives in the isolated world, so `page.evaluate` can't read it.
Always verify through side effects in the shared DOM (data-* / injected style / getBoundingClientRect).

Note: **always add `--fresh` after changing the background SW**. Chromium caches the unpacked
extension's SW in the persistent profile and doesn't necessarily reload it on restart; content scripts
are freshly loaded from disk every time. The symptom is "the content side runs new code but the SW responds with old code" (new fields
missing, new SW logs don't appear); a lesson learned the hard way in v0.7.230 after burning 4 rounds of debugging.

### Verifying on the WebKit (Safari) track

This harness is Chromium, so **WebKit engine behavior can't be verified with it** (the v0.7.230 page-mode
column-count: 1 bug was green in Chrome and completely broken in Safari). Two ways to verify on the WebKit track:

1. **Playwright WebKit** (`npx playwright install webkit`): for page mode, use
   `node tools/webkit-paged-probe.js --url <URL>` directly (or `--html <snapshot>`, `--corpus <corpus id>`
   to replay corpus snapshots offline; `--scheme dark` to simulate system dark mode; `--set pagedMode=false` to run scroll mode; `--engine chromium`
   to run Chromium with the same injection method, `--ext <old jread copy>` for before/after comparisons, `--exit` to verify restoration on exit;
   `--viewports 1440x900,1280x720,430x850` sets the viewport sizes to sweep (these three are the default), `--label <name>`
   sets the output file prefix, `--no-shots` outputs JSON only, `--snapshot <out.html>` skips reader mode and saves the page as
   a replayable snapshot for `--html`;
   it outputs a layout-fingerprint JSON + per-page screenshots, see the file header for usage). How it works: it can't load the extension,
   so it injects the content scripts into the page's main world via `addScriptTag` plus chrome API
   stubs (`setContent` doesn't trigger `addInitScript`, so the stubs must go in an in-page `<script>`).
   Note that Playwright WebKit is a **trunk build and may already include fixes that release Safari
   doesn't have yet** (v0.7.230: trunk handled count=1 fine, release Safari broke), so a green light can't
   be taken directly as "Safari is fine".
2. **safaridriver (real Safari)**: requires the user to open Safari once → Settings → Developer →
   "Allow remote automation"; `safaridriver -p 4445` + the W3C WebDriver REST API is enough to drive it.
   Limitations: the automation window has `visibilityState=hidden`, **rAF never fires at all, and timers are clamped to
   ~220ms**. It can verify synchronous DOM / layout / direct scrollLeft assignment, but not rAF-driven animation
   behavior (hangs there are an artifact of the environment, not a bug).

   Two pitfalls proven in v0.7.231:
   - **bfcache resurrection**: within one session, "navigate A → about:blank → A" restores A's
     **entire JS heap (including closures from previously injected old code)** from bfcache, and re-injecting
     new code can't override the old listeners. To verify new code you must DELETE the session and start a new one.
   - **A release build of the extension installed on the machine hijacks the debug event**: if the user's Safari has an older
     JRead installed (isolated world), `__jread_debug` is a DOM event broadcast across worlds, so
     the old version enters reader mode first and injects the old stylesheet, overriding the manually injected new code.
     To verify new code, don't broadcast the event; call the module chain injected into the main world directly
     (`NS.detector.detect()` → `NS.cleaner.clean()` → `NS.styler.apply()` →
     `NS.pagedMode.sync()`). Telltale signal: after injection the computed style still has the old version's values
     (v0.7.231 case: `paddingRight: 56px` instead of the new version's `0px`).

## Hypothesis-verification order (hard requirement)

When fixing bugs in the detector / cleaner / styler that interact with the real DOM, **you must first
write a one-off probe script with the harness (tools/probe-<site>.js) that injects the hypothesized algorithm into
page.evaluate, run it against the real site's DOM and verify the top-N candidates are correct, and only then touch extension code**.

Fixtures are forcing functions, not hypothesis-exploration tools: a fixture misses the real site's
competing candidates (site-wide wrappers, class-less divs auto-generated by the CMS, etc.). An algorithm validated
on a fixture often picks the wrong element on the real site, leading to the anti-pattern "change code → npm test passes → only then
run the harness → find it's wrong → rewrite".

Correct order: probe to verify the hypothesis → change code → lock behavior with fixture + spec → sanity check
→ verify visuals with the harness → delete the probe script (one-off). For full details see the
"Hypothesis-verification order" section of `docs/CHROME_EXTENSION_DEBUG.md`.
```

---

## What to change when porting to another Chrome extension project

After copying `tools/debug-harness.js` into the new project, change the following:

| Location | Original JRead value | Change to |
|---|---|---|
| `EXT_PATH` | `jread` | Your extension folder name |
| `PROFILE_DIR` | `/tmp/jread-pw-profile` | `/tmp/<your-ext>-pw-profile` |
| Default `URL` | A ChinaTalk article | Your test page |
| `type` in `chrome.tabs.sendMessage` | `TOGGLE_READER_MODE` | A message type your extension supports |
| DOM verification selector | `[data-jread-active="1"]` / `#__jread-style` | The attribute / id your extension adds |
| Environment variable name | `JREAD_URL` | `<YOUR_EXT>_URL` |

Everything else (persistent context settings, args, closing about:blank, the SW console listener, etc.) **can be copied as is**.

---

## Minimum viable checklist (when applying this to a new project)

- [ ] `playwright` is installed as a devDependency in the project
- [ ] `npx playwright install chromium` has been run
- [ ] `tools/debug-harness.js` has had `EXT_PATH` / message type / verification selector changed
- [ ] The extension's manifest has `"permissions": ["tabs"]` or `"activeTab"` + `"scripting"` (so the SW can call `chrome.tabs.sendMessage`)
- [ ] The extension has a message protocol that can be triggered from the SW (TOGGLE / APPLY / etc.)
- [ ] `package.json` has a `"debug": "node tools/debug-harness.js"` script
- [ ] CLAUDE.md (or AGENTS.md, etc.) has an instruction saying "you can run debug-harness yourself"
- [ ] `npm run debug -- --fresh` has been run against a real test page and confirmed to print the DOM state correctly

If all of the above hold → the next time Claude works on the extension with you, it can **verify the visuals on its own**, without asking you to paste console output or screenshots.

> **JRead status note**: even the step "manually reload in Chrome once before committing" is no longer needed. Claude uses cage (claude-in-chrome) and the `reload` command of the `__jread_debug` event bridge to reload the extension, then triggers reader mode (without opening `chrome://extensions/`; see the `/cage-debug` skill), so it closes the entire debug loop by itself. Only three categories still need manual verification: keyboard shortcut mapping and conflicts, popup click interactions, and the feel of using it (font rendering / contrast / animation). For a new project that has just adopted this workflow, it's still a good idea to verify manually once during the first few rounds to build confidence.
