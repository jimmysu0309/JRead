**English** | [繁體中文](NOISE_KEYWORD_RESEARCH.md)

# Noise keywords: survey of prior art

> Created in v0.7.85; the reference sources and the "do not adopt" conclusions still hold.
> This file records the open-source projects that JRead's `NOISE_KEYWORD_RE` / `STRONG_NOISE_KEYWORD_RE` / `AD_BOUNDARY_RE` / `AD_SUFFIX_RE` were benchmarked against, and what we concluded.
> Since v0.8.18 C4, the NOISE / STRONG regexes are derived from a single token list, `NOISE_TOKEN_DEFS` (`{ t, strong? }`), in `jread/content/cleaner.js`, so they can no longer drift apart structurally. To add a keyword, change `NOISE_TOKEN_DEFS` — and read this file first, so you don't repeat research or adopt a token already known to hide real content.

---

## Reference sources (by priority)

1. **Mozilla Readability.js**
   - https://github.com/mozilla/readability/blob/main/Readability.js
   - REGEXPS: `unlikelyCandidates` / `okMaybeItsACandidate` / `negative` / `positive` / `byline` / `shareElements` / `videos`
   - Same lineage as arc90/readability; the foundation of the industry's reader-mode algorithms
2. **Postlight Parser** (successor to Mercury)
   - `UNLIKELY_CANDIDATES_BLACKLIST` / `NEGATIVE_SCORE_HINTS` in `src/extractors/generic/content/scoring/constants.js`
3. **Unclutter** (lindylearn/unclutter — the extension JRead is modeled on)
   - `apps/unclutter/source/content-script/modifications/contentBlock.ts`
4. **EasyList element-hiding cosmetic filters**
   - https://easylist.to/easylist/easylist_general_hide.txt
5. **uBlock Origin uAssets**
   - filters/annoyances-others.txt
6. **dom-distiller (Chromium)**
   - heuristics/distillable/extract_features.js (a subset of Readability; limited contribution)
7. Safari Reader (no source) / Pocket / Instapaper / Matter / Readwise Reader (no public noise list)

---

## Sources of adopted tokens

| Token | Regex | Source |
|---|---|---|
| ai2html | NOISE_KEYWORD_RE | Mozilla Readability unlikelyCandidates |
| sharedaddy | NOISE_KEYWORD_RE / STRONG | Mozilla Readability shareElements |
| addthis | NOISE_KEYWORD_RE / STRONG | Postlight + Unclutter |
| dianomi | NOISE_KEYWORD_RE / STRONG | Unclutter |
| disqus | NOISE_KEYWORD_RE / STRONG | Mozilla + Postlight + our own collection |
| outbrain | NOISE_KEYWORD_RE / STRONG | Mozilla + our own collection |
| taboola | NOISE_KEYWORD_RE / STRONG | Our own collection + Postlight |
| adsense / adslot / adbox / advert / adhesion | NOISE_KEYWORD_RE | EasyList |
| metered / interstitial / takeover | NOISE_KEYWORD_RE | Unclutter + EasyList |
| sociable / printfriendly / blogger-labels / instapaper_ignore | NOISE_KEYWORD_RE | Postlight |
| onesignal / intercom | NOISE_KEYWORD_RE | Unclutter |
| smartfeed | NOISE_KEYWORD_RE / STRONG | Unclutter |
| mpu | NOISE_KEYWORD_RE | EasyList (alias of a standard IAB ad size) |
| replies / remark / shoutbox / respond / composer / combx | NOISE_KEYWORD_RE | Mozilla + Postlight |
| supplemental / cover-wrap / entry-unrelated / crumb | NOISE_KEYWORD_RE | Mozilla + Postlight |
| recirc / next-article / latest-posts / mostread / most-read | NOISE_KEYWORD_RE / STRONG | Unclutter |
| nag / backdrop / topbar / announcement / popover / drawer | NOISE_KEYWORD_RE | EasyList + Unclutter |
| loader / contact / shopping / plea | NOISE_KEYWORD_RE | Postlight + Unclutter |
| article-sidebar / sidebar-(wrapper\|column\|content\|widget\|primary\|secondary) | NOISE_KEYWORD_RE / STRONG | Our own collection + Mozilla negative |

---

## Tokens deliberately not adopted (false-positive risk)

| Token | Why not |
|---|---|
| `gate` | Too short; would hit rare article words such as `tailgate` / `stargate` |
| `wall` | Hits `firewall` / `wall-street` |
| `media` | Article bodies commonly use `.article-media` / `.media-block` |
| `meta` | Articles commonly use `.post-meta` / `.entry-meta` for the date and byline |
| `info` | Articles commonly use `.post-info` / `.article-info` |
| `tags` (alone) | Article tag lists commonly use `.post-tags`; the compound `tags?[-_]?list` was adopted in v0.8.44 |
| `widget` (alone) | Too generic |
| `scroll` (alone) | Article `.scroll-section` / `.scrollytelling` |
| `disclaimer` | Legitimate use in medical / legal articles |
| `dialog` / `alert` / `prompt` | Also used by article callouts / code blocks |
| `commercial` | Would match topic words like "commercial real estate" |
| `tease` | `.article-teaser` is an article lead |
| `splash` | `.splash-image` is an article hero |
| `bookmark` | Article anchor links |
| `tools` | Ambiguous between an "article toolbar" and toolbars inside the article |
| `legends` | Ambiguous between chart legends and captions |
| `dateline` | Article byline (Readability puts it in NEGATIVE_SCORE_HINTS as a negative score, it doesn't hide it) |
| `marketing` | Topic words like "marketing strategy" would hit HBR / business sites |
| `aux` | Vague (abbreviation of auxiliary) |
| `featured` | Article `.featured-image` is everywhere |
| `recent` / `latest` (alone) | `.recent-comments-by-author` is an article byline |
| `home` (alone) | "home page" is common in article link text |
| `predicta` / `presence_control_external` / `yom-remote` | Site-specific (the Predicta ad vendor / lifehacker / Yahoo), not general |
| `protection-notice` / `content-blocker` | Adversarial niche |
| `com-` (alone) | Too short; would match article `.complete` / `.commit` |

---

## Rule: process for adding a keyword

1. **Read this file first**: avoid repeating research and adopting tokens known to cause false positives
2. **Check Mozilla Readability + Postlight + Unclutter first**: a token adopted by at least 2 of the 3 sources is usually safe
3. **Assess word boundaries**: JRead uses `[^a-z0-9]` as the boundary, so `-` `_` `.` and space after a token all count as boundaries. Before adding a token, ask: does it hit a common English word or a conventional article class name?
4. **Fixture forcing function**: give each new token a wrapper in `generic-noise-keyword-coverage.html`, locked by a spec
5. **Update this file**: any new "do not adopt" conclusion must be recorded here. For tokens adopted after v0.7.85 the source is written in the code comments of `NOISE_TOKEN_DEFS`; the "adopted" table is not guaranteed to be complete — the code is authoritative
