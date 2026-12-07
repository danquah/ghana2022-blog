import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { parseHTML } from 'linkedom';

const output = process.argv[2] ?? 'public';
const inventoryPath = process.argv[3] ?? 'docs/blogger-inventory.json';
const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'));
const pages = new Map();
const assets = new Set();
const collapseWhitespace = text => text.replace(/[ \t\n\r\f]+/g, ' ').trim();
let basePath = '/';
const localPath = path => basePath !== '/' && path.startsWith(basePath) ? '/' + path.slice(basePath.length) : path;
const sitePath = path => basePath + path.replace(/^\//, '');
const normalizedLink = path => {
  const url = new URL(path, inventory.origin);
  return localPath(url.pathname) + url.search + url.hash;
};

async function readPage(path) {
  const url = new URL(path, inventory.origin);
  url.pathname = localPath(url.pathname);
  if (!pages.has(url.pathname)) {
    const filename = join(output, decodeURIComponent(url.pathname), url.pathname.endsWith('/') ? 'index.html' : '');
    const { document } = parseHTML(await readFile(filename, 'utf8'));
    pages.set(url.pathname, document);
  }
  return pages.get(url.pathname);
}

async function verifyAsset(path, page) {
  assert(path?.startsWith('/') && !path.startsWith('//'), `${page}: expected a local asset, found ${path}`);
  if (assets.has(path)) return;
  const filename = join(output, decodeURIComponent(localPath(new URL(path, inventory.origin).pathname)));
  assert((await stat(filename)).size > 0, `${page}: empty asset ${path}`);
  assets.add(path);
}

const homepage = await readPage('/');
const homeURL = new URL(homepage.querySelector('link[rel=canonical]').getAttribute('href'));
const origin = homeURL.origin;
basePath = homeURL.pathname;
assert(basePath.endsWith('/'), 'Homepage canonical must end with a slash');
const postPaths = new Set(inventory.entries.filter(entry => entry.bundle.startsWith('posts/')).map(entry => entry.url));
const homepagePosts = new Set();
const pagination = new Set(['/']);
for (const path of pagination) {
  const page = await readPage(path);
  for (const tile of page.querySelectorAll('.post-tiles .post-preview > a')) {
    const url = normalizedLink(tile.getAttribute('href'));
    if (postPaths.has(url)) homepagePosts.add(url);
  }
  for (const a of page.querySelectorAll('.pager a')) {
    const target = new URL(a.getAttribute('href'), origin);
    const path = localPath(target.pathname);
    if (target.origin === origin && /^\/page\/\d+\/$/.test(path)) pagination.add(path);
  }
}
assert.deepEqual(homepagePosts, postPaths, 'Some posts are missing from the homepage pagination');

let photoCount = 0;
let videoCount = 0;
let mapCount = 0;
for (const entry of inventory.entries) {
  const page = await readPage(entry.url);
  assert.equal(collapseWhitespace(page.querySelector('h1')?.textContent ?? ''), collapseWhitespace(entry.title), `${entry.url}: title`);
  assert.equal(page.querySelector('link[rel=canonical]')?.getAttribute('href'), origin + sitePath(entry.url), `${entry.url}: canonical URL`);
  const article = page.querySelector('article .prose');
  assert(article, `${entry.url}: missing article`);

  const pictures = [...article.querySelectorAll('img')];
  assert.equal(pictures.length, entry.photos.length, `${entry.url}: photo count`);
  for (const [index, picture] of pictures.entries()) {
    const original = entry.photos[index].file;
    const stem = original.slice(0, original.lastIndexOf('.'));
    const source = picture.getAttribute('src');
    assert(source.includes(`/${stem}_`), `${entry.url}: missing or out-of-order photo ${original}`);
    assert.equal(picture.getAttribute('loading'), 'lazy', `${entry.url}: ${original} should load on demand`);
    const lightbox = picture.closest('a[data-pswp-width][data-pswp-height]');
    assert(lightbox, `${entry.url}: ${original} is missing the slideshow link`);
    await verifyAsset(lightbox.getAttribute('href'), entry.url);
    await verifyAsset(source, entry.url);
    for (const candidate of (picture.getAttribute('srcset') || '').split(',').filter(Boolean)) {
      await verifyAsset(candidate.trim().split(/\s+/)[0], entry.url);
    }
  }
  photoCount += pictures.length;

  const frames = [...article.querySelectorAll('iframe')];
  assert.equal(frames.length, entry.embeds.length, `${entry.url}: embed count`);
  for (const [index, frame] of frames.entries()) {
    const expected = entry.embeds[index];
    const url = new URL(frame.getAttribute('src'));
    if (expected.youtube) {
      assert(['www.youtube.com', 'www.youtube-nocookie.com'].includes(url.hostname));
      assert.equal(url.pathname, `/embed/${expected.youtube}`);
      videoCount++;
    } else {
      assert.equal(url.href, expected.map);
      mapCount++;
    }
    assert.equal(frame.getAttribute('loading'), 'lazy');
  }

  for (const anchor of entry.anchors) {
    assert(page.getElementById(anchor), `${entry.url}: missing anchor #${anchor}`);
  }
  const articleLinks = new Set([...article.querySelectorAll('a[href]')].map(a => normalizedLink(a.getAttribute('href'))));
  for (const path of entry.internalLinks) {
    assert(articleLinks.has(path), `${entry.url}: missing link to ${path}`);
    const target = await readPage(path);
    const hash = new URL(path, origin).hash.slice(1);
    if (hash) assert(target.getElementById(decodeURIComponent(hash)), `${entry.url}: missing target ${path}`);
  }
}

for (const path of ['/p/ugens-dyr.html', '/p/huset.html', '/p/om-os.html']) {
  if (inventory.entries.some(entry => entry.url === path)) {
    assert([...homepage.querySelectorAll('nav a')].some(a => normalizedLink(a.getAttribute('href')) === path), `Missing navigation to ${path}`);
  }
}
const numberedPages = await readdir(join(output, 'page')).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
for (const number of numberedPages) {
  if (number !== '1') assert(pagination.has(`/page/${number}/`), `Unreachable homepage page ${number}`);
}
for (const file of await readdir(output, { recursive: true, withFileTypes: true })) {
  if (!file.isFile() || !file.name.endsWith('.html')) continue;
  const path = '/' + relative(output, join(file.parentPath, file.name)).replace(/\bindex\.html$/, '');
  const page = await readPage(path);
  for (const a of page.querySelectorAll('a[href]')) {
    const target = new URL(a.getAttribute('href'), origin + sitePath(path));
    if (target.origin !== origin) continue;
    assert(target.pathname.startsWith(basePath), `${path}: link escapes site base path: ${target.href}`);
    if (target.pathname.endsWith('/') || target.pathname.endsWith('.html')) {
      const targetPage = await readPage(target.pathname);
      if (target.hash) {
        assert(targetPage.getElementById(decodeURIComponent(target.hash.slice(1))), `${path}: missing ${target.href}`);
      }
    } else {
      await verifyAsset(target.pathname, path);
    }
  }
}
console.log(`Verified ${inventory.entries.length} original URLs, internal links, ${photoCount} local photos, ${videoCount} YouTube embeds, and ${mapCount} map embed.`);
