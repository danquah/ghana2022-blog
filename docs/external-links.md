# External hyperlink audit

Run `npm run check:links` after building the site to refresh `external-links.json`. The checker reads article and navigation hyperlinks from all inventory pages, deduplicates targets, checks with three concurrent requests and a 15-second request timeout, follows redirects, and cancels response bodies. HEAD refusals and apparent 404/410 responses are confirmed with a GET request before classification. It does not modify content.

Current result after removing four empty photo-link artifacts: **21 unique links**, **16 reachable**, **1 HTTP 404**, **4 inconclusive network failures**. The initial result had 25 links, including four redundant empty Blogger photo anchors.

- `https://shai-hills-resource-reserve.business.site/` returns 404 to GET as well as HEAD. This historical link is preserved pending an editorial decision about adding a note or an independently verified replacement. Do not guess a new official website.
- Four links to `http://ghana2010.danquah.dk/` fail from this workspace. A separate curl check timed out over HTTP; HTTPS also failed during TLS negotiation. This is not sufficient evidence to mark every destination permanently gone or rewrite the URLs.
- Both family photo album links and the Google Maps URL return HTTP 200. This is availability only, not preservation or semantic validation.
- Four empty Blogger photo-link artifacts were removed after confirming their exact source URLs map to existing local inline photos. No photo or meaningful link label was removed; the original URLs remain in the inventory.
- YouTube watch links returning HTTP 200 do not confirm video playback. Iframe playback is outside this checker's scope.

The report includes affected archive routes so exceptions can be reviewed per post. Keep external failure reporting separate from `verify:archive`, which checks local assets, routes and anchors without depending on external websites being online.
