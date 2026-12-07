# Ghana 2022

This Hugo site archives the family’s Ghana trip from September 2022 to April
2023. It retains the original routes, Danish copy, photo order, topic labels,
and YouTube embeds. The album links still lead to the two original albums.

**Live review site:** https://danquah.github.io/ghana2022-blog/

This repository is now standalone: `main` contains the editable Hugo source,
photos, templates, tests and audit reports; `gh-pages` contains only the generated
public preview. Raw Takeout exports and drafts are not included. No 2026 Git
history was copied. The source was exported from reviewed archive revision
`aeaef8e` (with the project-path fix at `8b6454e`) in the original repository.

## Build and preview

Use Hugo 0.170.1 and Node.js 24.2 or newer. Install Hugo as `hugo` on your `PATH`
or at `.tools/hugo` for the performance check.

```sh
git clone https://github.com/danquah/ghana2022-blog.git
cd ghana2022-blog
npm ci
hugo server --bind 127.0.0.1 --port 1314 --environment preview
```

Open <http://localhost:1314/>. To prepare a static build for a review hostname,
set the base URL at build time. For GitHub Pages use
`https://danquah.github.io/ghana2022-blog/` (including the trailing slash).
The `preview` environment adds `noindex` and
blocks crawling in `robots.txt`.

```sh
hugo --environment preview --baseURL https://review.example.org/ --minify --panicOnWarning
npm run verify:archive
npm run check:performance
```

For the eventual production site, build with `--environment production` and the
base URL from `hugo.toml`. Serve the generated `public/` directory, including the
original `.html` paths. The archive has no scheduled publishing jobs.

## Source and later cross-check

[`docs/blogger-inventory.json`](docs/blogger-inventory.json) records the Blogger
entry IDs, original paths, and which local file came from each Blogger photo.
The import used the public Atom feeds and cross-checked the entry URLs against
both Blogger sitemaps. It kept the larger linked image where available, with a
2,000-pixel limit on the longest side. YouTube remains the source for videos.

For a higher-resolution photo, use the inventory to find its bundle and replace
that file, keeping its filename and format. The templates produce responsive
WebP copies to serve publicly. For a Blogger export, compare its published entry
IDs and content against the inventory and the Markdown in `content/`.

To regenerate a separate copy for comparison, run `npm run import:blogger --
import/ghana2022`. The importer requires a fresh destination and leaves the
reviewed Markdown in `content/` alone. Pass one or more original URL paths after
the destination to import a sample.

## Video thumbnails

`npm run prepare:video-thumbnails` fills missing thumbnails on published video
posts using the first YouTube embed. Images are stored locally in each post's
bundle, with a high-quality fallback when the maximum-resolution thumbnail is
unavailable. Existing thumbnail fields are left untouched. Run this again after
re-importing source content if needed. Thumbnails are committed; builds do not
need to contact YouTube to fetch them.

## Checks and publishing

The GitHub Actions **Check archive** workflow installs checksum-pinned Hugo,
runs tests without private backups, builds with the GitHub project prefix, and
verifies original routes, links and local assets. A successful run saves the
`verified-preview` build artifact. The legacy photo-resize tests additionally
require ImageMagick 7 and are not part of this dependency-light check.

Pages currently publishes from **`gh-pages` / root**. Pushing to `main` validates
source but does not silently replace the live preview. To publish a reviewed
change, build with the preview base URL above, run `npm run verify:archive`, then
copy only fresh generated output to `gh-pages`, retaining `.nojekyll`. Never
include private backups or `node_modules`. See the
[deployment record and procedure](docs/github-preview.md).

## Preservation progress

- [Takeout cross-check and remaining work](docs/takeout-review.md)
- [Published-content reconciliation](docs/takeout-content-reconciliation.md) (`npm run reconcile:takeout`)
- [Takeout photo provenance and resolution audit](docs/takeout-photos-audit.md)
- [Per-entry visual review checklist](docs/archive-review-checklist.md)
- [External hyperlink audit](docs/external-links.md) (`npm run check:links`)
- [Preservation, staging and separate-repository runbook](docs/preservation-runbook.md)

Raw exports and unpublished drafts must remain outside the repository and public
builds. Automated route/image checks and HTTP availability checks do not replace
visual review or verify remote video playback.
