# Takeout cross-check

## Initial inspection

Both supplied Drive files downloaded directly to the workspace and passed ZIP CRC checks. Raw backups are stored outside the repository in `/data/private/ghana2022-takeout/`; they include unrelated blogs and private content and must not be committed or published.

- Main ZIP: 769,391,669 bytes, 731 entries.
- Second ZIP: 54,372 bytes; contains only `Takeout/archive_browser.html`.
- Ghana 2022 blog feed: 53 live posts, 3 live pages, 4 drafts, 1 live comment and 1 ghosted comment.
- Separate Ghana 2022 comments feed: one empty ghosted comment (also present in the blog feed).
- All 56 published post/page numeric IDs and titles match `docs/blogger-inventory.json`. Takeout calls page IDs `post-…` whereas the public page feed uses `page-…`; normalize the prefix when comparing.
- Ghana 2022 album: 308 image files and 309 JSON sidecars/metadata files. This is not a complete replacement for the existing 813-photo import; assess coverage by image identity, not filenames alone.
- Other blogs are present in the backup; leave them untouched.

The [content reconciliation](takeout-content-reconciliation.md) now confirms published IDs, original paths, titles, dates, normalized body text, internal links/anchors and YouTube IDs after five small import-formatting fixes. Photo identity/quality and visual layout remain separate review work.

## Remaining work

- [x] Compare published body HTML, dates, links and anchors against imported content; 53 live posts and 3 live pages reconcile with no remaining discrepancies.
- [x] Audit album-media provenance and dimensions against the import: [photo audit](takeout-photos-audit.md), with 255 filename candidates and 228 higher-resolution review leads. No byte-identical matches; no automatic replacements.
- [ ] Confirm candidate identity, crop/orientation and quality visually before replacing any photos.
- [x] Preserve the one live, non-sensitive public comment under its parent post, Vores afrikanske farm. The empty ghosted comment remains excluded.
- [ ] Keep drafts private and outside the public import unless explicitly approved.
- [x] Remove four empty remote photo-link artifacts; exact source URLs were already mapped to local inline photos. All 813 photos remain.
- [x] Rerun production/preview builds, archive verification and mobile performance after content changes. See [verification status](verification-status.md).
- [ ] Review representative layouts, then track per-post visual review and exceptions.
