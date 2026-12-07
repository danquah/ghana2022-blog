import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const bundledHugo = join(root, ".tools/hugo");

function readHead(path: string) {
  const head = readFileSync(path, "utf8").split("</head>", 1)[0];
  const tags = new Map<string, string>();

  for (const [, key, value] of head.matchAll(
    /<meta (?:name|property)="([^"]+)" content="([^"]*)"/g,
  )) {
    assert(!tags.has(key), `Duplicate ${key} in ${path}`);
    tags.set(key, value);
  }

  return {
    tags,
    canonical: head.match(/<link rel="canonical" href="([^"]+)"/)?.[1],
  };
}

test("Hugo publishes share cards with page copy and local preview images", (t) => {
  const work = mkdtempSync(join(tmpdir(), "ghana-social-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const content = join(work, "content");
  const output = join(work, "public");
  const write = (name: string, data: string | Buffer) => {
    const path = join(content, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };

  write(
    "_index.md",
    '+++\ntitle = "Ghana 2022"\n+++\n\nVelkommen til bloggen.',
  );
  write(
    "posts/lille/index.md",
    '+++\ntitle = "Mango & palmer"\ndescription = "En dag med mango & palmer."\nthumbnail = "lille.png"\n+++\n\nDenne tekst er ikke beskrivelsen.',
  );
  write(
    "posts/lille/lille.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  write(
    "posts/uden-billede/index.md",
    '+++\ntitle = "Uden billede"\nthumbnail = ""\n+++\n\nVi spiser **mango** i Ghana.',
  );
  write(
    "om-os/index.md",
    '+++\ntitle = "Om os"\nimage = "portraet.jpeg"\nheaderAlt = "Familien i Ghana."\n+++',
  );
  copyFileSync(
    join(root, "assets/images/header.jpeg"),
    join(content, "om-os/portraet.jpeg"),
  );

  execFileSync(
    existsSync(bundledHugo) ? bundledHugo : "hugo",
    [
      "--source",
      root,
      "--contentDir",
      content,
      "--destination",
      output,
      "--cacheDir",
      join(work, "cache"),
      "--panicOnWarning",
      "--noBuildLock",
      "--quiet",
    ],
    {
      env: { ...process.env, HUGO_RESOURCEDIR: join(work, "resources") },
      stdio: "inherit",
    },
  );

  function card(
    path: string,
    type: string,
    title: string,
    description: string,
  ) {
    const { tags, canonical } = readHead(join(output, path, "index.html"));
    assert(canonical);
    assert.equal(tags.get("og:url"), canonical);
    assert.equal(tags.get("og:type"), type);
    assert.equal(tags.get("og:site_name"), "Ghana 2022");
    assert.equal(tags.get("og:locale"), "da_DK");
    assert.equal(tags.get("og:title"), title);
    assert.equal(tags.get("og:description"), description);
    assert.equal(tags.get("description"), description);
    assert.equal(tags.get("twitter:card"), "summary_large_image");
    assert.equal(tags.get("twitter:title"), title);
    assert.equal(tags.get("twitter:description"), description);

    const image = tags.get("og:image");
    assert(image);
    assert.equal(tags.get("twitter:image"), image);
    const url = new URL(image);
    assert.equal(url.origin, new URL(canonical).origin);
    assert.equal(url.protocol, "https:");
    const jpeg = readFileSync(join(output, decodeURIComponent(url.pathname)));
    assert.equal(jpeg.subarray(0, 3).toString("hex"), "ffd8ff");
    return { tags, image, pathname: url.pathname };
  }

  const siteDescription =
    "Familien Høgstedt Danquahs rejseblog fra et halvt år i Ghana i 2022 og 2023.";
  const home = card("", "website", "Ghana 2022", siteDescription);
  assert.equal(home.tags.get("og:image:width"), "1200");
  assert.equal(home.tags.get("og:image:height"), "630");
  assert.equal(
    home.tags.get("og:image:alt"),
    "Klipklapper i Ghanas farver på en sandstrand.",
  );

  const post = card(
    "posts/lille",
    "article",
    "Mango &amp; palmer",
    "En dag med mango &amp; palmer.",
  );
  assert.match(post.pathname, /^\/posts\/lille\//);
  assert.equal(post.tags.get("og:image:width"), "1");
  assert.equal(post.tags.get("og:image:height"), "1");
  assert(!existsSync(join(output, "posts/lille/lille.png")));

  const noPhoto = card(
    "posts/uden-billede",
    "article",
    "Uden billede",
    "Vi spiser mango i Ghana.",
  );
  assert.equal(noPhoto.image, home.image);
  const about = card("om-os", "website", "Om os", siteDescription);
  assert.match(about.pathname, /^\/om-os\//);
  assert.equal(about.tags.get("og:image:alt"), "Familien i Ghana.");
  assert.equal(about.tags.get("twitter:image:alt"), "Familien i Ghana.");

  const notFound = readHead(join(output, "404.html"));
  assert(![...notFound.tags.keys()].some((key) => /^(og|twitter):/.test(key)));
});
