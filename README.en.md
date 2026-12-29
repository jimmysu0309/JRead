**English** | [繁體中文](README.md)

# JRead

A clean reading-mode extension for Chrome, Firefox, and Safari.

You may wonder why the world needs another reader mode extension. If you care a great deal about the reading experience and about privacy, JRead is worth a try:

It turns a web article into a clean page of text and images, hiding ads, sidebars, pop-ups and recommendation rails and leaving the article.

**Reading**

- Five themes: light, dark, sepia, gray, night
- Adjustable font, size, weight, line height, paragraph spacing and content width
- Page mode: flip left and right like an e-book
- Remembers your reading position
- Adds spacing between Chinese and Latin text automatically
- Set the sites you read often to open in reader mode automatically
- Profiles: save a set of layout settings and switch in one click

**Cleanup**

- Hides ads, sticky banners, pop-ups and related-article lists
- Expands content the site collapses by default
- Reads an X (Twitter) thread as a single article, and opens a Facebook post in the same layout
- Edit mode: remove leftover clutter by hand before printing or saving
- On YouTube video pages: cinema mode enlarges and centres the video and hides comments and recommendations; videos can also be saved to your read-later service (thumbnail, description and transcript, tagged YouTube automatically)

**Read later (optional)**

JReader is the reader built into JRead. It lists the articles you saved and opens them in the same layout; articles can live on a [JReader server](https://github.com/jimmysu0309/JReader) you host yourself, so your data stays in your hands. An AI coding assistant can follow the setup guide and do the hosting for you, with no technical knowledge needed

- Send the cleaned article to JReader or Readwise Reader (the iPhone / iPad version also supports Instapaper)
- Highlight and sync reading progress
- Generate a summary when sending, using your own AI key

**Privacy**

- Article detection, cleanup and layout all run in your browser
- No analytics, no ads, no tracking
- With no service connected, JRead makes no network requests
- After you connect a read-later or AI service, data goes only to the service you set up, with your own account and key
- Open source

The interface is available in English and Traditional Chinese.

**Current version and release notes**: see [GitHub Releases](https://github.com/jimmysu0309/JRead/releases).

---

## Overview

JRead does three things: **find the article**, **remove the noise**, and **make it readable**. Paged reading, position memory and read-later features sit on top, and desktop and mobile share the same settings.

### Reading mode core

- **Article detection**: tries `<article>`, then Schema.org markup, then content density to find the article block; when it finds none, the page is left untouched
- **Entering and leaving reading mode**: the toolbar menu, the floating button, a keyboard shortcut or a three-finger tap
- **Auto-enable domains**: add the sites you read often and reading mode turns on as the page loads
- **Typography**: adjustable font, size, weight, line height, paragraph spacing and content width; font size is remembered per device, other settings sync across devices
- **Unified byline**: one line under the title reading "author · site · date", with missing fields left out
- **Separate Chinese and Latin fonts**: choose the Chinese font and the Latin font separately; four variable fonts are bundled (Source Serif, Piazzolla, Public Sans, Source Sans)
- **CJK–Latin spacing**: adds a space between Chinese and Latin letters or digits and converts half-width punctuation to full-width; code and links are left alone

### Noise handling

- **Noise hiding**: ads, sticky banners, pop-ups and related-article lists are hidden automatically
- **Collapsed content expanded**: lists, panels and `<details>` blocks the site collapses by default are opened; navigation tables at the end stay collapsed
- **YouTube cinema / borderless modes**: cinema mode enlarges and centres the video and hides comments and recommendations (⌥R); borderless mode fills the window (⌥Y). Press ESC to exit
- **X (Twitter) threads**: on a post page, the author's consecutive posts are assembled into one article, with other people's replies left out
- **Facebook posts**: on a single post page, the post is pulled out to read as an article, with comments and reaction counts hidden
- **Edit mode**: remove leftover clutter by hand, with undo; removed paragraphs do not appear in printouts and are not sent to your read-later service. Removal lasts for the current session only

### Reading experience

- **Themes**: light, dark, sepia, gray and night blue; gray by default
- **Justification**: off (default), Chinese paragraphs only, or all
- **Profiles**: save a whole layout setup as a profile, up to 5; the list syncs, and each device picks its own
- **Paged mode**: flip left and right like an e-book (⌥P toggles it), by swipe on mobile and arrow keys or wheel on desktop; drag the page number to jump
- **Reading progress bar**: a thin progress line at the top in scroll mode, with styles you can change in settings
- **Search within the article**: on a JReader article page press F or / to mark every match as you type; Enter jumps to the next, Shift+Enter to the previous
- **Paragraph focus scroll**: in scroll mode, marks the current paragraph; press Space to jump to the next
- **Hide cursor while idle**: the cursor hides after 2 seconds of stillness and returns when you move or click
- **Reading position memory**: leave mid-article and reading mode returns to where you stopped within the retention window (3 days by default, 7 at most)
- **Reading mode follows links**: click a link inside an article and the destination opens in reading mode too

### Read-later integration

- **JReader, Readwise Reader or Instapaper (pick one)**: send the cleaned article to the service you choose. [JReader](https://github.com/jimmysu0309/JReader) is a server you host yourself and takes its URL and a token; Readwise takes an access token; Instapaper is available only in the iPhone / iPad version for now. In Firefox, before you connect a service for the first time, the settings page asks you to agree to sending article content to the services you set up
- **What you see is what gets sent**: translated text, hidden clutter and paragraphs removed in edit mode are all sent as shown; from an archive page (archive.today, Wayback Machine) the article's original URL is saved
- **Summary on send**: optionally generate a summary with your own AI key (Google Gemini, Claude, OpenAI or an OpenAI-compatible service)
- **Article list**: your saved articles in one list, opened in the same reading layout, with your position remembered. Open JReader from its web version or the iPhone / iPad app; open Readwise and Instapaper from "Open Reader" in the toolbar menu. Archive or move to Later from the list, and press ? for that page's shortcuts
- **JReader library**: Inbox / Later / Archive / Progress tabs and a trash, full-text search, tags, notes and multi-select; paste a URL to save an article, or upload Markdown, plain text and PDF
- **AI search**: describe what you are looking for; AI searches your library, gives a reason for each match and takes follow-up questions
- **Highlights**: select text and click "Highlight" or press H, shared between JReader and Readwise; "Card" turns a highlight into a shareable image. Not supported with Instapaper
- **Highlights page**: every highlighted article on one page you can search and sort; tap a highlight to jump to it, and copy or export as Markdown
- **Edit articles**: fix a bad translation in place: press E to edit, click any text to change it, with find and replace, undo, and a way back to the previous version or the original; the title, author, date, summary and cover image can be changed in Article info
- **Share articles**: create a public link for an article; when your JReader has several accounts, send an article to another account's Inbox
- **Pick up where you left off**: the same article continues where you stopped on another device; press A to archive when done
- **Local cache and offline reading**: the article list and articles you have opened are kept on your device and stay readable offline; the iPhone / iPad app downloads the first 20 articles of Inbox and Later ahead of time. The cache is capped at 300 MB and can be cleared in settings. Archiving, marking as read, tagging and highlighting also work offline and sync once you are back online
- **iPhone / iPad app**: the app opens straight to your article list, with settings synced from JRead in Safari; pick JRead in Safari's share sheet to send the page you are reading to your read-later service
- **Highlight on the Readwise Reader website**: with reading mode on in a Readwise Reader document page, Reader's own highlight toolbar keeps working

### Controls

- **Floating button**: a J button in the bottom-left corner; tap to toggle reading mode, long-press for the menu, and drag it along the left edge. Its size can be changed, or it can be turned off
- **Gear button in the reader pages**: JReader's article list and article pages have a gear at the bottom left, with back to the list, paged mode, article info, appearance settings and more
- **Three-finger tap**: on touch devices, a three-finger tap enters and leaves reading mode (off by default)
- **Custom shortcuts**: defaults are ⌥R (toggle reading mode), ⌥⇧R (send to read-later), ⌥Y (YouTube borderless) and ⌥P (paged mode), and each can be changed to your own combo; press ? in reading mode to see the shortcuts
- **Export / import settings**: save your preferences, profiles, auto-enable domains and custom shortcuts as a JSON file; the file contains no API keys, tokens or accounts
- **Interface language**: English and Traditional Chinese; follows your system language by default, and you can switch it in settings
- **Reset to defaults**: restore all settings to their defaults while keeping your read-later service and AI provider choices, credentials and API keys

---

## Development

- **Source**: `jread/` is the complete extension — no build step, no minification or obfuscation. Load it as an unpacked folder and it runs as-is
- **Rebuilding the Firefox version**: see [BUILD.md](BUILD.md) (one `jq` command patches the manifest; every other file is byte-for-byte identical)
- **Release notes**: see [GitHub Releases](https://github.com/jimmysu0309/JRead/releases)
- **The full internal spec and changelog are not in this repo**: both also record a great deal of the development process and reasoning, which the author has chosen to keep private
- **Maintainer setup on a fresh machine**: the test suite and internal docs live in two private repos — see [docs/DEV-SETUP.en.md](docs/DEV-SETUP.en.md) for how to attach them
