import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DOMParser } from '@xmldom/xmldom';
import { parseHTML } from 'linkedom';
import TurndownService from 'turndown';

const origin = 'https://ghana2022.danquah.dk';
const atom = 'http://www.w3.org/2005/Atom';
const bloggerImages = 'blogger.googleusercontent.com';
const sources = [
  { type: 'posts', feed: '/feeds/posts/default?max-results=500', sitemap: '/sitemap.xml' },
  { type: 'pages', feed: '/feeds/pages/default?max-results=100', sitemap: '/sitemap-pages.xml' },
];

async function download(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      if (response.status < 500 && response.status !== 429) return undefined;
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt === 2) throw new Error(`Could not download ${url}`, { cause: error });
      await delay(500 * (attempt + 1));
    }
  }
}

async function readXML(url) {
  const data = await download(url);
  if (!data) throw new Error(`Could not download ${url}`);
  return new DOMParser().parseFromString(data.toString('utf8'), 'text/xml');
}

async function readEntries(source) {
  const [feed, sitemap] = await Promise.all([
    readXML(origin + source.feed),
    readXML(origin + source.sitemap),
  ]);
  const listed = new Set(Array.from(sitemap.getElementsByTagName('loc'), loc => loc.textContent));
  const entries = Array.from(feed.getElementsByTagNameNS(atom, 'entry'), entry => {
    const value = name => entry.getElementsByTagNameNS(atom, name)[0]?.textContent;
    const link = Array.from(entry.getElementsByTagNameNS(atom, 'link')).find(node => node.getAttribute('rel') === 'alternate');
    const url = new URL(link?.getAttribute('href'));
    const pattern = source.type === 'posts' ? /^\/\d{4}\/\d{2}\/[a-z\d-]+\.html$/ : /^\/p\/[a-z\d-]+\.html$/;
    if (url.origin !== origin || !pattern.test(url.pathname) || !listed.delete(url.href)) {
      throw new Error(`Unexpected or repeated ${source.type} URL ${url.href}`);
    }
    const title = value('title');
    const html = value('content');
    const date = value('published');
    if (!title || !html || !date || Number.isNaN(Date.parse(date))) throw new Error(`Incomplete entry ${url.href}`);
    const labels = Array.from(entry.getElementsByTagNameNS(atom, 'category'), category => category.getAttribute('term'));
    const folder = basename(url.pathname, '.html');
    const bundle = source.type === 'posts' ? `posts/${folder}` : folder;
    return { type: source.type, id: value('id'), title, url: url.pathname, bundle, html, date, labels };
  });
  if (listed.size) throw new Error(`Missing ${source.type} feed entries: ${[...listed].join(', ')}`);
  if (new Set(entries.map(entry => entry.bundle)).size !== entries.length) throw new Error('Blogger paths share a bundle name.');
  return entries.sort((a, b) => a.url.localeCompare(b.url));
}

function imageURL(href, page) {
  const url = new URL(href);
  if (url.protocol !== 'https:' || url.hostname !== bloggerImages || !url.pathname.startsWith('/img/')) {
    throw new Error(`Unexpected photo URL on ${page}: ${href}`);
  }
  return url;
}

function cappedPhotoURL(url) {
  const capped = new URL(url);
  capped.pathname = capped.pathname.replace(/\/s(\d+)\//, (original, width) =>
    Number(width) > 2000 ? '/s2000/' : original);
  if (capped.pathname.startsWith('/img/a/') && !capped.pathname.includes('=')) capped.pathname += '=s2000';
  return capped.href;
}

function photoExtension(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) return 'gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
}

async function cachePhoto(url, cache) {
  const key = createHash('sha256').update(url).digest('hex');
  const filename = join(cache, key);
  try {
    return await readFile(filename);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const data = await download(url);
  if (!data || !photoExtension(data)) return undefined;
  const temporary = `${filename}.${randomUUID()}`;
  try {
    await writeFile(temporary, data, { flag: 'wx' });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
  return data;
}

function prepareEntry(entry) {
  const { document } = parseHTML(`<html><body>${entry.html}</body></html>`);
  const body = document.body;
  for (const element of body.querySelectorAll('script, style')) element.remove();
  const embeds = Array.from(body.querySelectorAll('iframe'), frame => {
    const url = new URL(frame.getAttribute('src'));
    if (url.origin === 'https://www.youtube.com' && /^\/embed\/[\w-]{11}$/.test(url.pathname)) {
      return { youtube: basename(url.pathname) };
    }
    if (url.origin === 'https://www.google.com' && url.pathname === '/maps/embed') return { map: url.href };
    throw new Error(`Unsupported embed on ${entry.url}: ${url.href}`);
  });

  const photoLinks = new Set();
  const photos = Array.from(body.querySelectorAll('img'), (image, index) => {
    const link = image.closest('a');
    const display = imageURL(image.getAttribute('src'), entry.url).href;
    const source = imageURL(link?.getAttribute('href') ?? display, entry.url);
    if (link) photoLinks.add(link);
    return { image, source: source.href, preferred: cappedPhotoURL(source), display, stem: `image-${String(index + 1).padStart(2, '0')}` };
  });

  // Blogger sometimes nested a video or caption inside a photo link. Keep its children.
  for (const link of photoLinks) link.replaceWith(...link.childNodes);

  const internalLinks = [];
  for (const link of body.querySelectorAll('a[href]')) {
    const url = new URL(link.getAttribute('href'), origin + entry.url);
    if (url.origin !== origin) continue;
    const local = url.pathname + url.search + url.hash;
    link.setAttribute('href', local);
    internalLinks.push(local);
  }

  const anchors = [];
  for (const heading of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    // Blogger sometimes put a photo in an otherwise empty heading.
    heading.after(...heading.querySelectorAll('img, iframe'));
    if (!heading.textContent.trim()) {
      heading.remove();
      continue;
    }
    const legacy = heading.getAttribute('id') ?? heading.querySelector('[id]')?.getAttribute('id');
    const week = entry.url === '/p/ugens-dyr.html' && heading.textContent.trim().match(/^Uge (\d+):/i);
    const id = legacy || (week ? `uge${week[1].padStart(2, '0')}` : '');
    if (id) {
      heading.setAttribute('id', id);
      anchors.push(id);
    }
  }
  for (const block of body.querySelectorAll('div[id]')) {
    anchors.push(block.id);
  }

  return { ...entry, body, photos, embeds, internalLinks, anchors };
}

async function downloadPhoto(photo, folder, cache) {
  for (const url of new Set([photo.preferred, photo.source, photo.display])) {
    const data = await cachePhoto(url, cache);
    if (!data) continue;
    photo.file = `${photo.stem}.${photoExtension(data)}`;
    photo.image.setAttribute('src', photo.file);
    await writeFile(join(folder, photo.file), data);
    if (url === photo.display && url !== photo.preferred) photo.usedDisplaySize = true;
    return;
  }
  throw new Error(`Blogger photo unavailable: ${photo.source}`);
}

function markdown(entry) {
  const converter = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' });
  converter.addRule('standaloneImage', {
    filter: 'img',
    replacement: (_content, image) => `\n\n![${image.getAttribute('alt') ?? ''}](${image.getAttribute('src')})\n\n`,
  });
  converter.addRule('importedHeading', {
    filter: node => /^H[1-6]$/.test(node.nodeName),
    replacement: (content, node) => {
      const id = node.getAttribute('id');
      const value = content.trim().replace(/\s*\n\s*/g, ' ');
      return `\n\n${'#'.repeat(Number(node.nodeName[1]))} ${value}${id ? ` {#${id}}` : ''}\n\n`;
    },
  });
  converter.addRule('legacyAnchor', {
    filter: node => node.nodeName === 'DIV' && node.hasAttribute('id'),
    replacement: (content, node) => `\n\n{{< archive-anchor ${JSON.stringify(node.id)} >}}\n\n${content}\n\n`,
  });
  converter.addRule('bloggerTable', {
    filter: 'table',
    replacement: (_content, table) => {
      const rows = Array.from(table.querySelectorAll('tr'), row => Array.from(row.querySelectorAll('th,td'),
        cell => cell.textContent.trim().replace(/\s+/g, ' ').replaceAll('|', '\\|')));
      const rowText = row => `| ${row.join(' | ')} |`;
      return `\n\n${[rowText(rows[0]), rowText(rows[0].map(() => '---')), ...rows.slice(1).map(rowText)].join('\n')}\n\n`;
    },
  });
  converter.addRule('originalEmbed', {
    filter: 'iframe',
    replacement: (_content, frame) => {
      const url = new URL(frame.getAttribute('src'));
      const shortcode = url.hostname === 'www.youtube.com'
        ? `youtube id=${JSON.stringify(basename(url.pathname))} loading="lazy"`
        : `archive-map src=${JSON.stringify(url.href)}`;
      return `\n\n{{< ${shortcode} >}}\n\n`;
    },
  });
  // Convert the same DOM used to associate Blogger’s original URLs with local files.
  return converter.turndown(entry.body.innerHTML)
    .replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ {2}\n(?=[ \t]*\S)/g, '\\' + '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/(?:^!\[.*?\]\(image-[^\n]+\)$\n\n)+^!\[.*?\]\(image-[^\n]+\)$/gm, group => {
      const photos = group.split('\n\n');
      return photos.map((photo, index) => index < photos.length - photos.length % 2
        ? `${photo}\n{size="small"}` : photo).join('\n\n');
    });
}

async function writeEntry(entry, content) {
  const fields = { title: entry.title, date: entry.date, url: entry.url };
  if (entry.labels.length) fields.labels = entry.labels;
  if (entry.type === 'posts' && entry.photos.length) fields.thumbnail = entry.photos[0].file;
  const frontMatter = Object.entries(fields).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join('\n');
  const body = markdown(entry);
  for (const { file } of entry.photos) {
    if (!body.includes(`](${file})`)) throw new Error(`${entry.url}: Markdown dropped ${file}`);
  }
  await writeFile(join(content, entry.bundle, 'index.md'), `+++\n${frontMatter}\n+++\n\n${body}\n`);
  return {
    id: entry.id, title: entry.title, date: entry.date, url: entry.url, bundle: entry.bundle,
    internalLinks: [...new Set(entry.internalLinks)], anchors: entry.anchors, embeds: entry.embeds,
    photos: entry.photos.map(({ file, source, usedDisplaySize }) => ({ file, source, ...(usedDisplaySize && { usedDisplaySize }) })),
  };
}

async function main(output, requestedPaths) {
  if (!output) throw new Error('Usage: npm run import:blogger -- import/ghana2022 [Blogger URL paths]');
  const destination = resolve(output);
  const parent = dirname(destination);
  try {
    await access(destination);
    throw new Error(`Choose a new output directory: ${destination}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const entries = (await Promise.all(sources.map(readEntries))).flat();
  const selected = requestedPaths.length ? requestedPaths.map(url => {
    const entry = entries.find(candidate => candidate.url === url);
    if (!entry) throw new Error(`Unknown Blogger path ${url}`);
    return entry;
  }) : entries;
  if (new Set(selected).size !== selected.length) throw new Error('A Blogger path was requested twice.');
  const prepared = selected.map(prepareEntry);
  const cache = join(parent, '.blogger-photos');
  await mkdir(cache, { recursive: true });
  const staging = await mkdtemp(join(parent, '.blogger-import-'));
  try {
    const content = join(staging, 'content');
    const downloads = [];
    for (const { bundle, photos } of prepared) {
      const folder = join(content, bundle);
      await mkdir(folder, { recursive: true });
      for (const photo of photos) downloads.push({ photo, folder });
    }
    console.log(`Importing ${prepared.length} entries and ${downloads.length} photos`);
    let next = 0;
    let finished = 0;
    const failures = [];
    await Promise.all(Array.from({ length: Math.min(12, downloads.length) }, async () => {
      while (next < downloads.length && !failures.length) {
        const { photo, folder } = downloads[next++];
        try {
          await downloadPhoto(photo, folder, cache);
          if (++finished % 100 === 0) console.log(`Saved ${finished}/${downloads.length} photos`);
        } catch (error) {
          failures.push(error);
        }
      }
    }));
    if (failures.length) throw new AggregateError(failures, 'Some Blogger photos could not be saved');
    const manifest = await Promise.all(prepared.map(entry => writeEntry(entry, content)));
    await writeFile(join(staging, 'blogger-inventory.json'), JSON.stringify({ origin, entries: manifest }, null, 2) + '\n');
    await rename(staging, destination);
    console.log(`Saved the import to ${destination}`);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

main(process.argv[2], process.argv.slice(3)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
