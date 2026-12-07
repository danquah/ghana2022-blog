# Preservation and release runbook

## Boundaries

The source migration is complete: current work belongs in `danquah/ghana2022-blog` on `main` (`/data/projects/ghana2022-blog` in the original workspace). `gh-pages` serves only built preview files. The old `archive/ghana2022` worktree remains a historical source checkpoint in the 2026 repository; do not push it wholesale to this public repository or deploy over the 2026 site. No custom domain or DNS change has been made.

Raw Takeout files live outside Git at `/data/private/ghana2022-takeout/`. They include unpublished material, unrelated blogs, profiles and potentially private metadata. Do not copy them into `content/`, `static/`, a public artifact or a PR. Ignore patterns are only an extra safeguard, not a privacy filter. Published reports should contain only published-content identifiers and aggregate private-content counts.

Keep the original ZIPs unchanged. The archive site is not a substitute for an independently backed-up original export. Before retiring Blogger, retain another private backup of the ZIPs and verify that it can be read.

## Repeatable checks

From the archive checkout, with dependencies installed:

```sh
npm ci
.tools/hugo --environment production --minify --panicOnWarning
npm run verify:archive
npm run check:performance
npm run test:prepare-post
npm run test:import
npm run test:social
npm run test:performance
npm run test:links
npm run test:takeout
npm run reconcile:takeout
node --test scripts/local-photo-links.test.mjs
python3 scripts/audit-takeout-photos.test.py
python3 scripts/audit-takeout-photos.py --takeout /data/private/ghana2022-takeout/part1.zip
# Makes live HTTP requests and refreshes the dated report:
npm run check:links
```

`npm run test:photos` also requires ImageMagick 7 (`magick`) on PATH. It currently fails in this workspace because that executable is absent; the Hugo photo processing and archive verification do not require it. Do not describe the complete test suite as passing until this prerequisite is satisfied.

For staging, build into a fresh output directory so production and preview files cannot mix:

```sh
.tools/hugo --environment preview --baseURL https://review.example.org/ \
  --destination /tmp/ghana2022-review --minify --panicOnWarning
node scripts/verify-archive.mjs /tmp/ghana2022-review
```

Replace the example hostname with the actual staging hostname. Confirm `robots.txt` disallows crawling and rendered pages contain `noindex`. A production build should use the real production base URL and must not retain preview crawler restrictions.

## Known dependency risks

- All 813 inline article photos are local. Four empty leftover Blogger photo anchors have been removed; original image URLs remain in the inventory as provenance. The photo audit identifies potential higher-resolution originals but does not confirm their visual identity.
- YouTube videos remain remote. Embed presence and video IDs can be verified offline; playback, availability and rights require separate review. Do not infer playback from YouTube returning HTTP 200.
- Google Maps is remote. Its current embed URL returns HTTP 200 to GET (but misleadingly 404 to HEAD); this is not a visual map check. Preserve the original location information even if the external map expires.
- The two family photo albums remain external links. They return HTTP 200 in the initial check; this does not preserve their contents.
- External link failures can be transient or environment-specific. `docs/external-links.json` records missing vs inconclusive responses; do not silently replace historical URLs with guessed destinations.

## Before publishing

1. Resolve proven reconciliation differences; keep drafts private.
2. Review `docs/archive-review-checklist.md` on phone and desktop; visual review is separate from build checks.
3. Review the preserved public comment in Vores afrikanske farm; it contains the comment text, display name and date, not extra export metadata. Ghosted comments and drafts remain excluded.
4. Review broken external links and the actual rendered map/video functionality.
5. Set the intended domain, perform production and staging checks, and save the exact Git revision deployed.
6. Confirm hosting serves original `.html` paths directly and returns a real 404 for nonexistent pages; do not use an indiscriminate SPA fallback.
7. Verify HTTPS, canonical URLs, image loading and redirects on the actual host before switching DNS or retiring Blogger.

## Separate repository migration (completed)

Tracked files were exported with `git archive` from reviewed source revision `aeaef8e` into the owner's new `danquah/ghana2022-blog` repository. The repository's existing initial commit was retained, not overwritten, and no 2026 history was copied. The following remains general migration guidance:

When moving an archive, export tracked files from a reviewed commit with `git archive` into a fresh repository. This avoids copying the old 2026 Git history, local caches, raw backups or multi-gigabyte `import/` directories. Retain the source commit ID in the new repository's README. Do not use a broad filesystem copy. Inspect the exported file list for private data before the initial push. Set the new remote explicitly; do not repoint the shared archive worktree's existing remote because it belongs to the original repository.

## Resume after interruption

Read `docs/takeout-review.md`, the content/photo audit reports and this runbook; inspect `git status` before editing. Rerun verification after modifications. Keep human decisions and unresolved exceptions in versioned docs, not only chat. Raw sources can be reread privately; never regenerate public output from draft entries by default.
