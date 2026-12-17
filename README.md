# Magnet Finder

[Open Magnet Finder](https://s4daharu.github.io/magnet-finder/)

Search movie and TV metadata by title or IMDb ID, then inspect provider-reported releases. Magnet Finder uses Cinemeta for title data and Torrentio for release listings and creates magnet links from valid BitTorrent v1 info hashes. Use it only for material you’re authorized to access. The app does not download files; opening a magnet link requires a separate BitTorrent client.

## GitHub Pages
1. Create a public repository, e.g. `magnet-finder`.
2. Upload `index.html`, `.nojekyll`, and optionally this README to the root of the `main` branch.
3. Open Settings → Pages. Under Build and deployment choose Deploy from a branch, then `main` and `/ (root)`, and Save.
4. Open the site URL displayed by GitHub, normally `https://YOUR-USERNAME.github.io/magnet-finder/`.

For local development, run `python -m http.server 8000` in this folder, then visit `http://localhost:8000`.

Run the synthetic regression tests with `node --test tests/smoke.cjs` (Node.js 20+). Tests make no live provider requests. They exercise provider parsing, filter boundaries, saved titles, refresh recovery, and cancellation with synthetic browser fixtures.

## Layout
Mobile uses a single column with a sticky sort/filter bar and a bottom-sheet filter dialog. Desktop (900px+) shows a poster grid on search and a two-column title view: a sidebar (title, save, episodes, refresh) beside the release list. The sidebar stays in view on taller screens. Seed counts carry a colour dot (20+ green, 3+ amber, under 3 red).

## Links, best match and defaults
- Titles and searches have shareable URLs (`#/s/all/dune`, `#/t/series/tt0903747/1/2`), and the browser or Android Back button returns from a title to its search. A shared search link includes its search text. If a linked episode is not listed, choose an episode before torrents are requested.
- **Best match** ranks releases by quality, seeders, source tags (BluRay, WEB-DL, REMUX, HEVC, HDR, DV) and size, and buries CAM/TS rips. Detected tags show on each release.
- **Filters → Save as my default** stores filters and sort on this device so every new title opens with them. **Forget default** clears them; **Reset** still clears everything for the current title.

## Release workspace
Select a poster card to focus on its releases, or **Change title** to return to the previous search. On TV titles, **Previous episode** and **Next episode** span available seasons without resetting sort or applied filters.

Quick presets replace the current sort and filters. **Filters** stages edits until Apply, and applied chips can be removed individually. Size limits are exclusive and use decimal GB, so **1080p under 3 GB** excludes both exactly 3 GB and unknown sizes.

## Workspace improvements

- Paste an IMDb title URL, IMDb ID, or title. Press / to focus search on the search screen.
- Save up to 100 titles using **Save title**; reopen or remove them from **Saved titles**.
- Choose **System**, **Dark**, or **Light** appearance. Theme and explicitly saved titles use browser local storage; without storage, changes are session-only.
- Set a minimum reported seed count in **Filters**. Unknown seed counts are excluded when a minimum is applied, including zero.
- **Refresh releases** requests the current title/episode again without resetting filters or sort, including after an empty result or error. **Reset filters & sort** clears every filter and restores provider order.

## Suggested next iterations

- P1: Browser-based accessibility and responsive layout tests (keyboard, mobile, contrast, screen reader announcements).
- P1: Add bounded in-memory caching with explicit refresh. Superseded provider requests are already cancelled.
- P2: Optional export/import of saved titles with schema validation and preview.
- P2: Manual magnet URI inspector for user-supplied links, with hash validation and tracker transparency.
- P2: Offline application shell, with clear indication that provider requests require connectivity.

## Limitations
- No backend, API keys, accounts, trackers of our own, or torrent download engine. Magnet links require a torrent client; multi-file torrents open the whole bundle.
- Third-party APIs may change, rate-limit, or reject cross-origin requests. This app deliberately has no public CORS proxy. Live sample checks for title search, IMDb lookup, series metadata, and movie and episode results returned CORS headers that permit GitHub Pages. This is not an availability guarantee.
- Quality, size and seeders are parsed from provider text, and may be missing or stale. Language filtering is a text search, not authoritative audio metadata.
- Deduplication uses the torrent info hash; distinct files in the same bundle are grouped as one torrent. Only v1-compatible 40-character hexadecimal hashes are accepted. Malformed rows are skipped; a malformed response envelope is reported separately from an empty result.
- Search requests go directly from the browser to Cinemeta, and selected title/episode IDs go to Torrentio. Poster images go to external image hosts without a referrer. No analytics or automatic search history is included. Only explicitly saved titles, the appearance preference, and explicitly saved filter defaults are stored locally.
