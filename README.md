<div align="center">

<img src="assets/logo.svg" width="88" alt="Locstars">

# Locstars-Claude-RTL

**Right-to-left (RTL) rendering for Claude AI — Arabic, Hebrew, Urdu & Persian.**

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-c96442?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/locstars-claude-rtl/pkojcibkedpidgiokjnodeabdjlbcdbn)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![No data collected](https://img.shields.io/badge/Privacy-No%20data%20collected-success.svg)](#privacy)

</div>

Claude renders right-to-left languages left-to-right: scrambled punctuation, bullets on the wrong side, and mixed Arabic/English sentences reordered into something close to unreadable. **Locstars-Claude-RTL** is a small, open-source browser extension that fixes this on `claude.ai` — instantly, automatically, and with zero data collection.

## Before / After

| Without the extension | With the extension |
| :---: | :---: |
| ![Before](assets/before.png) | ![After](assets/after.png) |

## Features

- **Automatic per-paragraph direction** — each paragraph's direction is derived from its first strong character, so Arabic flows right and English flows left, even within the same reply.
- **Code stays LTR** — `pre`, code blocks, and inline `code` are always left-to-right.
- **Math is protected** — LaTeX and bare arithmetic (`2 + 3 = 5`) are isolated in LTR spans so the bidi algorithm can't mirror them inside RTL text.
- **Correct tables** — Arabic/Hebrew tables are flipped so the first column sits on the right.
- **Composer follows you** — the input box switches direction as you type.
- **Live** — works while Claude is still streaming its response.
- **Three modes** — Auto (per-paragraph), Force RTL, and Off — from the toolbar popup.

<div align="center"><img src="assets/popup.png" width="300" alt="Popup: Auto / Force RTL / Off"></div>

## Install

**Chrome / Edge / Brave / other Chromium browsers**
Install from the Chrome Web Store: **[Locstars-Claude-RTL](https://chromewebstore.google.com/detail/locstars-claude-rtl/pkojcibkedpidgiokjnodeabdjlbcdbn)** → **Add to Chrome**, then open or refresh `claude.ai`.
(On Edge/Brave, allow extensions from other stores if prompted.)

**Firefox** — currently in review on Firefox Add-ons (AMO); link will be added on approval.

**From source (developer mode)**
1. Download or clone this repo.
2. Open `chrome://extensions`, enable **Developer mode**.
3. Click **Load unpacked** and select `extension/chrome` (or, in Firefox, load `extension/firefox/manifest.json` via `about:debugging`).

## How it works

The fix is deliberately small and language-agnostic — it never guesses the language, it reads Unicode directionality:

1. Message elements get their direction from the **first strong character** of their text (`firstStrong` in [`core/rtl-core.js`](core/rtl-core.js)); a CSS layer applies `unicode-bidi: plaintext` as a fallback.
2. `pre`, `code`, and code blocks are pinned `direction: ltr; unicode-bidi: embed`.
3. Math regions — `$$…$$`, `\[…\]`, `\(…\)`, signalled `$…$`, and bare arithmetic runs — are detected and wrapped in `direction: ltr; unicode-bidi: isolate` islands.
4. Arabic/Hebrew tables are flipped with `dir="rtl"` based on header/first-column cell directionality.
5. A throttled `MutationObserver` reprocesses new nodes during streaming, while skip-guards keep it away from the ProseMirror composer to avoid mutation loops.

The direction engine (`core/rtl-core.js`) is pure and DOM-free, so it is unit-testable in isolation.

## Development & tests

```bash
cd test
npm install playwright
node run-harness.js      # 10 browser assertions on a claude.ai-like harness
```

`core/rtl-core.js` also carries a set of unit tests for the detection logic (first-strong, LaTeX/currency guard, bare-arithmetic isolation, table direction).

## Project structure

```
core/rtl-core.js      # pure, DOM-free direction + math detection engine
extension/chrome/     # Chrome/Edge (Manifest V3)
extension/firefox/    # Firefox variant
test/                 # harness page + Playwright assertions
assets/               # screenshots used in this README
```

## Privacy

Locstars-Claude-RTL collects **no data**: no analytics, no tracking, no network requests. It runs only on `claude.ai`, and requests only host access to that site plus the `storage` permission (to remember your chosen mode). Nothing you type or read leaves your browser.

## Credits

The direction/LaTeX detection engine in `core/rtl-core.js` is adapted (with thanks) from [shraga100/claude-desktop-rtl-patch](https://github.com/shraga100/claude-desktop-rtl-patch), also MIT-licensed.

## Disclaimer

This is an independent, unofficial project. It is **not affiliated with, endorsed by, or sponsored by Anthropic**. "Claude" is a trademark of Anthropic, PBC, used here only to describe compatibility.

## License

[MIT](LICENSE) © 2026 [Locstars](https://locstars.com)
