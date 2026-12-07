# Verification checkpoint

Post-reconciliation checkpoint, including the five Markdown fixes, preserved public comment and removal of four empty remote photo-link artifacts:

| Check | Result |
| --- | --- |
| Production Hugo build, minified, panic on warnings | Pass |
| Preview build at a separate hostname/output directory | Pass |
| Original routes and internal links/anchors | 56 entries pass |
| Inline photos, order, local responsive assets and slideshow links | 813 pass |
| YouTube iframe IDs / lazy loading | 36 pass; playback not checked |
| Google Maps iframe identity / lazy loading | 1 passes; visual map not checked |
| Preview robots and noindex / production absence of preview restrictions | Pass |
| Mobile performance budget | Pass |
| Prepare-post tests | 3 pass |
| Document import tests | 8 pass |
| Social metadata tests | 1 passes |
| Performance-budget tests | 2 pass |
| External-link checker tests | 4 pass |
| Takeout content reconciliation tests | 7 pass |
| Published Takeout entries vs imported content | 53 posts + 3 pages; 0 discrepancies |
| Takeout photo audit tests | 8 pass |
| Local processed-photo text-link regression | 1 passes |
| Legacy resize-photo tests | Blocked: 3 fail because `magick` is not installed |

A static DOM scan of all 56 published article/page routes found one H1 per page, Danish document language, width/height and alt attributes on inline images, accessible names on linked images, titles on iframes, and only local script URLs. Remote iframe origins are YouTube and Google Maps.

**Accessibility limitation:** all 813 imported inline photos currently have empty alt text. Image links have a generic Danish accessible name, but this does not convey photo content. Do not invent descriptions without looking at the photos; describing important photos is a separate editorial/accessibility pass. These static checks do not certify accessibility, keyboard interaction, contrast or screen-reader usability.

No browser visual review has been performed in this checkpoint. The per-entry visual checklist remains unmarked. External-link results are recorded separately in `external-links.json`; HTTP 200 does not establish that the expected content is still present.

All 34 runnable regression tests pass. The three legacy resize-photo tests remain blocked by the missing ImageMagick executable. The two Luna audits have completed and their results are committed locally. No photos were replaced, no raw/private data was committed, and no deployment or DNS change was made. Visual review and release decisions remain outstanding.
