# Design: README icon + project website

Goal: README gets the icon, a website link, a Features list and an ASCII architecture
diagram; a static two-language site lives in `site/`; a Pages workflow is added but
Pages is NOT enabled while the repository is private.

## Layout
- `docs/images/pixel-party-board-icon.png` (icon-512 scaled to 256 px with `sips` or node, README shows it at width 72).
- `site/index.html` (English), `site/zh-TW/index.html`, `site/assets/` with `site.css`, `favicon.png` (32), `apple-touch-icon.png` (180), `icon-512.png`, and screenshot images.
- `.github/workflows/pages.yml`: deploy `site/` on push to main touching `site/**` or the workflow; `workflow_dispatch` too.
- `docs/RELEASING.md`: how to enable Pages after the repo goes public (Settings → Pages → Source: GitHub Actions; run the workflow; check the URL; zh-TW path) plus a pre-publication checklist (identifier grep over tree and history, private→public switch is the owner's decision).
- `tools/make-lineup.mjs`: node-only (built-in zlib) script that renders the character line-up PNG from `sprites.js` (scaled, transparent or navy background) and neutral placeholder PNGs for the real screenshots.

## Site content
Sections: hero (title, one-line pitch, icon, GitHub link), Features, How it works
(hook → events file → local server → page, ASCII-style diagram in a `<pre>`), Screenshots
(line-up image + real screenshots, with alt text), Quick start (3 commands from README),
Privacy (loopback only, what the hook stores, no external requests), Roadmap link,
License. English first; the zh-TW page is a faithful translation.

## Rules
- Pixel-art look: dark navy background, teal / amber / coral / cream palette taken from `index.html` CSS variables, a pixel-style font stack **without web fonts** (local fonts only, as the app does), hard-edged borders, `image-rendering: pixelated` for sprites. Light/dark via `prefers-color-scheme`.
- Static only: no JavaScript, no analytics, no external fonts, scripts or images (the site makes zero third-party requests).
- Both pages carry canonical + hreflang links to `https://duedue.github.io/pixel-party-board/`, a language switch link, `og:` tags, and a skip link; every image has alt text; contrast adequate.
- Real screenshots: `site/assets/shot-map.png`, `shot-squad.png`, `shot-settings.png` are placeholders until the owner supplies captures; the pages must render correctly (right aspect ratio, labelled alt) with placeholders. `docs/SCREENSHOTS.md` lists what to capture, window size, and the exact path.
- Never copy text, names or branding from any other project. No project-internal identifiers.

## Tests (add to `test/smoke.sh` / `smoke.mjs`)
Both HTML files exist; every local `href`/`src` in them resolves to a file under `site/`; no `http(s)://` resource in `src=`/`link href` for CSS/JS/images/fonts (outbound `<a>` links and canonical/hreflang/og URLs allowed); no `<script>` tags; alt present on every `<img>`; zh-TW and en pages have the same set of image paths and section ids; README contains the icon tag and website link; `pages.yml` triggers only on main with `site/**` paths; placeholders and `make-lineup.mjs` run (`node --check`, and running it writes the PNGs with valid PNG signature).
Checks per push: identifier grep (tree and history) = 0 and also no mention of the reference project's name, `node --check`, smoke, mutations, server on 8766.
