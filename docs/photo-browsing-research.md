# Photo browsing: research notes

**Status:** Research only. No implementation decision.

## Current behavior

The [image render hook](../layouts/_markup/render-image.html) links each photo to a larger, processed copy and supplies its dimensions and alt text. Block photos can also have captions. The [gallery shortcode](../layouts/_shortcodes/gallery.html) makes a two-column grid but has no viewer.

The theme's [unused PhotoSwipe 4 loader](../themes/cleanwhite/layouts/_shortcodes/load-photoswipe.html) uses jQuery and CDN assets. Its [script](../themes/cleanwhite/static/js/load-photoswipe.js) scans all figures and loads larger images to measure them if dimensions are missing. Do not reuse it.

## Options

| Option | Benefits and work |
| --- | --- |
| [PhotoSwipe 5](https://photoswipe.com/getting-started/) | Provides swipe, zoom, keyboard navigation, and focus handling. Add Danish labels and connect [existing captions](https://photoswipe.com/caption/). Adds a dependency. |
| [Native `<dialog>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/dialog) | No dependency. Build the viewer layout, previous and next controls, photo count, and keyboard navigation. Swipe and zoom require more code. |
| Thumbnail index | Add a “Se alle billeder” grid to jump to a photo. Useful for long posts, but does not replace the viewer. |

## Proposed approach

Use PhotoSwipe 5 for one lightbox per post. Open at the selected photo and browse in reading order. Include photos inside grids. Exclude the header image and videos. On close, keep the article at the same scroll position and return focus to the photo link.

Mark photo links in the render hook and use the dimensions Hugo already provides. Keep the direct links for browsers without JavaScript. Host the viewer assets locally and load the core on first use. No changes to post Markdown or image processing are needed.

Check the viewer with touch and keyboard, including close and focus return. Check the initial page weight with `npm run check:performance` (230 kB limit).
