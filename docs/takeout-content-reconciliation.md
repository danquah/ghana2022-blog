# Takeout content reconciliation

Compared **53 LIVE POST** and **3 LIVE PAGE** entries (56 total) from the private Blogger Takeout feed against 56 imported inventory entries and their Markdown bundles.

The comparison checks normalized Blogger IDs (the `post-`/`page-` prefix is ignored), titles, published timestamps, imported paths/front matter, visible body text, internal links and fragments, heading/legacy anchors, and YouTube embed IDs. Published paths come from Takeout’s Blogger filename field (or an alternate URL when provided) and are checked against the inventory and imported front matter. Feeds lacking both fall back to the inventory path. HTML-to-Markdown normalization ignores formatting and whitespace differences, image alt text, image-size directives, embed shortcodes, heading anchor suffixes, and generated Markdown table separators. It does not compare image coverage or visual appearance.

Drafts and comments are excluded from this public-content comparison. The sole live, non-sensitive public comment is preserved in its parent post; the empty ghosted comment is not. The raw Takeout feed and post body text are not included in this report.

Four empty Blogger photo-link artifacts were removed after confirming their exact source URLs already map to inline local photos. All 813 inline photos are retained; original source URLs remain in the inventory. Known bundle-photo links, if used, are treated as assets rather than article/page routes.

Reviewed import fixes: repaired broken emphasis around plant/animal labels and Hot/Not headings, removed stray emphasis delimiters around photo groups, and moved a misplaced Hot-list photo back before its Not heading. No original prose was rewritten.

**Result:** No content discrepancies found.

Reproduce with `npm run test:takeout` and `npm run reconcile:takeout`; the reconciliation command reads the private feed from outside the repository and regenerates this report.
