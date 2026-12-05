# Magnet Finder

A static, dependency-free web app for searching Cinemeta movie/series metadata and requesting Torrentio streams. Converts valid BitTorrent v1 info hashes into magnet URIs. Only use for material you are authorized to access.

## GitHub Pages
1. Create a public repository, e.g. `magnet-finder`.
2. Upload `index.html`, `.nojekyll`, and optionally this README to the root of the `main` branch.
3. Open Settings → Pages. Under Build and deployment choose Deploy from a branch, then `main` and `/ (root)`, and Save.
4. Open the site URL displayed by GitHub, normally `https://YOUR-USERNAME.github.io/magnet-finder/`.

For local development, run `python -m http.server 8000` in this folder, then visit `http://localhost:8000`.

Run the synthetic regression tests with `node --test tests/smoke.cjs` (Node.js 20+). Tests make no live provider requests.

## Release workspace
Select a compact title row to focus on its releases, or **Change title** to return to the previous search. On TV titles, **Previous episode** and **Next episode** span available seasons without resetting sort or applied filters.

Quick presets replace the current sort and filters. **Filters** stages edits until Apply, and applied chips can be removed individually. Size limits are exclusive and use decimal GB, so **1080p under 3 GB** excludes both exactly 3 GB and unknown sizes.

## Limitations
- No backend, API keys, accounts, trackers of our own, or torrent download engine. Magnet links require a torrent client; multi-file torrents open the whole bundle.
- Third-party APIs may change, rate-limit, or reject cross-origin requests. This app deliberately has no public CORS proxy. Live sample checks for title search, IMDb lookup, series metadata, and movie and episode results returned CORS headers that permit GitHub Pages. This is not an availability guarantee.
- Quality, size and seeders are parsed from provider text, and may be missing or stale. Language filtering is a text search, not authoritative audio metadata.
- Deduplication uses the torrent info hash; distinct files in the same bundle are grouped as one torrent. Only v1-compatible 40-character hexadecimal hashes are accepted. Malformed rows are skipped; a malformed response envelope is reported separately from an empty result.
- Search requests go directly from the browser to Cinemeta, and selected title/episode IDs go to Torrentio. No analytics or local history is included.
