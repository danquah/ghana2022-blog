# GitHub Pages review deployment

Repository: https://github.com/danquah/ghana2022-blog

Preview URL (once Pages is enabled): https://danquah.github.io/ghana2022-blog/

The `gh-pages` branch contains generated static files only, not the source history, raw Takeout, drafts or private metadata. The repository's `main` branch now contains the standalone editable Hugo source, exported from archive revision `aeaef8e` without the 2026 Git history. Its check workflow validates each push and saves a verified preview artifact; publication remains an explicit update of `gh-pages`. No DNS or custom domain is configured.

## Initial deployment

- Source revision: `8b6454e960c35fc9f01b14005cf5361747eed90b` on `archive/ghana2022`.
- Static deployment revision: `e177ec46d65c61546cd4563ebf3da478f753ec6d` on `gh-pages`.
- All 56 original routes, 813 inline photos, internal links/anchors, 36 YouTube IDs and one map embed pass local verification under `/ghana2022-blog/`.
- Root-domain and project-path link regression tests pass. Preview pages contain noindex; `.nojekyll` is included.
- Files pushed successfully. Enabling Pages via the API was denied (HTTP 403); the owner then enabled it in repository settings.
- Live deployment confirmed: homepage, Jul i Ghana, Ugens Dyr and page 2 return HTTP 200. The stylesheet, a responsive article photo and slideshow JS also return HTTP 200 under `/ghana2022-blog/`. The live post retains `noindex, nofollow`. Browser interaction review remains outstanding.

## One-time owner action (completed)

Open https://github.com/danquah/ghana2022-blog/settings/pages . Under Build and deployment choose **Deploy from a branch**, select **gh-pages**, select **/ (root)** and save. No custom domain is needed. GitHub may take a few minutes to finish its initial deployment.

## Updating the preview

Build into a fresh output directory and verify it before publishing:

```sh
.tools/hugo --environment preview \
  --baseURL https://danquah.github.io/ghana2022-blog/ \
  --destination /tmp/ghana2022-pages-next --minify --panicOnWarning
node scripts/verify-archive.mjs /tmp/ghana2022-pages-next
node --test scripts/local-photo-links.test.mjs
```

The publishing checkout is `/data/projects/ghana2022-pages-publish`, with remote `danquah/ghana2022-blog`. Copy only the fresh generated output into its `gh-pages` branch, retaining `.nojekyll` and the deployment README, remove stale generated files without touching `.git`, review the diff, commit and push. Never push the original archive branch (and its 2026 history) to this public repository as a shortcut.

After Pages has been enabled, confirm live homepage, a post, Ugens Dyr anchors, pagination, a stylesheet, a responsive photo and slideshow JS return successfully under the project prefix. HTTP checks do not replace mobile browser interaction review.
