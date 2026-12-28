# Magnet Finder

[Open Magnet Finder](https://s4daharu.github.io/magnet-finder/)

Search movie and TV metadata by title or IMDb ID, then inspect provider-reported releases. Magnet Finder uses Cinemeta for title data and Torrentio for release listings and creates magnet links from valid BitTorrent v1 info hashes. Use it only for material you’re authorized to access. The app does not download files; opening a magnet link requires a separate BitTorrent client.

## GitHub Pages
1. Create a public repository, e.g. `magnet-finder`.
2. Upload `index.html`, `manifest.webmanifest`, `sw.js`, `icon.svg`, `.nojekyll`, and optionally this README to the root of the `main` branch.
3. Open Settings → Pages. Under Build and deployment choose Deploy from a branch, then `main` and `/ (root)`, and Save.
4. Open the site URL displayed by GitHub, normally `https://YOUR-USERNAME.github.io/magnet-finder/`.

For local development, run `python -m http.server 8000` in this folder, then visit `http://localhost:8000`.

Run the synthetic regression tests with `node --test tests/smoke.cjs` (Node.js 18+). Tests make no live provider requests. They exercise provider parsing, season/series pack detection, language/audio tags, in-memory caching, filter boundaries, saved titles, refresh recovery, and cancellation with synthetic browser fixtures.

## Layout & UX
- **Mobile-first**: Single-column workspace with a compact sticky title bar on scroll, title-first scannable release cards, a thumb-zone floating bottom dock (`Filters`, quick sort toggle, `↑ Top`), bottom-sheet filter dialog, clipboard **Paste** shortcut, skeleton loaders, and non-shifting toast notifications.
- **Desktop (`900px+`)**: Poster grid on search and a sticky two-column title workspace with horizontal **Season pills**, a scrollable **Episode list** showing air dates and upcoming markers, a **Compact / Cards** density toggle, and keyboard shortcuts (`/` search, `j`/`k` navigate releases, `c` copy magnet, `a` add to list, `f` filters, `[`/`]` step episodes).
- Seed counts carry a colour dot (20+ green, 3+ amber, under 3 red).

## TV Season Packs, Full Series & Deep Links
- TV shows include a **Release scope** switcher: **Episode**, **Season pack**, and **Full series**. Multi-file packs display their pack title (instead of an inner episode filename) with a `Season pack` or `Complete series` badge and reuse already-fetched anchor streams without redundant requests.
- Shareable deep links work for searches, movies, episodes, season packs, and complete series (`#/s/all/dune`, `#/t/series/tt0903747/1/2`, `#/t/series/tt0903747/season/1`, `#/t/series/tt0903747/complete`), with a one-tap **Share** button on every title page.
- **Best match** ranks releases by quality, seeders, source/codec/audio tags (`BluRay`, `WEB-DL`, `REMUX`, `HEVC`, `AV1`, `HDR`, `DV`, `Atmos`, `TrueHD`, `DTS-HD`, `DDP5.1`) and size (without penalizing large season/series packs), and buries `CAM/TS` rips.

## Home, Title Info & Your List
- **Home shelves**: Recently opened titles (reopening a show returns to the last episode or pack scope), saved titles with posters, and Cinemeta's popular movies and TV shows.
- **Title info**: IMDb rating, runtime, genres, synopsis, a trailer link and backdrop art. Releases load independently, so a failed synopsis request never blocks them.
- **Your list**: Press `+` on any release (or `a` on the keyboard) to collect up to 100 releases across episodes and titles, then **Copy all** puts one magnet per line on the clipboard.
- **Latest aired** jumps to the newest released episode of a show.
- Title search puts exact name matches first and mixes movies with TV shows.

## Filters, Provider Options & Caching
- **Quality chips** show live counts for the current scope and filters; tap one to narrow, tap again to clear.
- **Search these releases** filters the list as you type (`/` focuses it on desktop). It requires every word, supports `"quoted phrases"`, and excludes with a minus: `hevc atmos -hdr`.
- **Filters & options** supports quality, structured **Language** filtering (`Multi`, `English`, `Hindi`, `Tamil`, `Telugu`, `Spanish`, `French`, `German`, `Italian`, `Japanese`, `Korean`), exclusive size limits (GB), minimum seeders, and free-text release matching.
- **Provider & magnet options** (inside the filter sheet) lets you exclude CAM/Screener releases at Torrentio's source, set a Torrentio priority language, and optionally append fallback public trackers to magnet links.
- **Filters → Save as my default** stores filters and sort on this device so every new title opens with them.
- **Session cache**: Cinemeta and Torrentio responses are cached in memory (up to 50 entries, 10-minute TTL) for instant Back/Forward and episode switching; **Refresh releases** explicitly bypasses the cache.
- **Saved titles**: Save up to 100 titles on-device, with JSON **Export** and schema-validated **Import**.

## PWA, Grabbed Tracking & Hand-Off
- **Installable PWA**: Includes `manifest.webmanifest`, `icon.svg`, and a shell-only `sw.js` service worker for Add to Home Screen support plus an offline banner when disconnected.
- **Grabbed tracking**: Copying or opening a magnet marks that release and episode with a `Grabbed ✓` indicator (with a per-title **Clear grabbed markers** action).
- **Deep-scan packs**: In **Season pack** or **Full series** mode, **Scan more episodes** checks additional anchor episodes and merges/deduplicates packs by info hash.
- **Custom hand-off & info hash**: Configure an optional `http`/`https` hand-off URL template (`{magnet}` or `{hash}`) in Provider & magnet options for seedboxes or debrid web UIs, or copy the raw 40-char BTIH info hash inside **Release details**.
- **Mobile polish**: Custom themed bottom-sheet dropdowns with drag-down-to-dismiss, recent search chips, quick search clear (`×`), clickable IMDb title link, and prev/next episode buttons in the mobile sticky bar.

## Limitations
- No backend, API keys, accounts, trackers of our own, or torrent download engine. Magnet links require a torrent client; multi-file torrents open the whole bundle.
- Third-party APIs may change, rate-limit, or reject cross-origin requests. This app deliberately has no public CORS proxy.
- Quality, size, seeders, pack scopes, and audio/language tags are parsed from provider text, and may be missing or stale.
- Deduplication uses the torrent info hash; only v1-compatible 40-character hexadecimal hashes are accepted.
- Search requests go directly from the browser to Cinemeta, and selected title/episode IDs go to Torrentio. Poster images go to external image hosts without a referrer. The home page also requests popular titles from Cinemeta. Recent searches, recently opened titles and your list are kept only in this browser and can be cleared. No analytics are included.
