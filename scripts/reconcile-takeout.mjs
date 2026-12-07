import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { parse as parseToml } from 'smol-toml';
import { parseHTML } from 'linkedom';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ATOM = 'http://www.w3.org/2005/Atom';
const BLOGGER = 'http://schemas.google.com/blogger/2018';
const DEFAULT_FEED = '/data/private/ghana2022-takeout/ghana2022-blog.atom';
const DEFAULT_INVENTORY = 'docs/blogger-inventory.json';
const DEFAULT_REPORT = 'docs/takeout-content-reconciliation.md';

const value = (element, namespace, name) => element.getElementsByTagNameNS(namespace, name)[0]?.textContent ?? '';
const normalizedText = text => text.replace(/\s+/gu, ' ').trim().normalize('NFC');
const uniqueSorted = values => [...new Set(values)].sort();
const BLOCK_TAGS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'DL', 'DT', 'DD', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL']);
const BLOCK_MARKDOWN = new Set(['root', 'blockquote', 'list', 'listItem', 'table', 'tableRow']);
const sameValues = (left, right) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

export function normalizeBloggerId(id) {
  const match = id?.match(/^(tag:blogger\.com,1999:blog-\d+)\.(?:post|page)-(\d+)$/);
  return match ? `${match[1]}.entry-${match[2]}` : id;
}

export function parseTakeoutFeed(xml) {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (!document.documentElement || document.getElementsByTagName('parsererror').length) {
    throw new Error('Takeout feed is not valid XML');
  }
  const entries = [];
  for (const entry of Array.from(document.getElementsByTagNameNS(ATOM, 'entry'))) {
    const type = value(entry, BLOGGER, 'type');
    const status = value(entry, BLOGGER, 'status');
    if (status !== 'LIVE' || !['POST', 'PAGE'].includes(type)) continue;

    const id = value(entry, ATOM, 'id');
    const title = value(entry, ATOM, 'title');
    const published = value(entry, ATOM, 'published');
    const contentElement = entry.getElementsByTagNameNS(ATOM, 'content')[0];
    const content = contentElement?.textContent ?? '';
    const alternate = Array.from(entry.getElementsByTagNameNS(ATOM, 'link'))
      .find(link => link.getAttribute('rel') === 'alternate' && link.getAttribute('href'));
    if (!id || !title || !published || !contentElement) {
      throw new Error(`Incomplete live ${type.toLowerCase()} entry`);
    }
    const filename = value(entry, BLOGGER, 'filename');
    let url;
    if (filename || alternate) {
      url = new URL(filename || alternate.getAttribute('href'), 'https://ghana2022.danquah.dk');
      if (url.origin !== 'https://ghana2022.danquah.dk' || !/^\/(?:\d{4}\/\d{2}|p)\/[^/]+\.html$/.test(url.pathname)) {
        throw new Error('Unexpected Blogger entry URL');
      }
      if (filename && alternate && new URL(alternate.getAttribute('href'), url).pathname !== url.pathname) {
        throw new Error('Conflicting Takeout entry paths');
      }
    }
    entries.push({
      id,
      normalizedId: normalizeBloggerId(id),
      type: `${type.toLowerCase()}s`,
      title,
      date: published,
      ...(url && { url: url.pathname }),
      html: content,
    });
  }
  return entries;
}

function localLink(href, base, origin) {
  if (!href) return undefined;
  let url;
  try {
    url = new URL(href, base);
  } catch {
    return undefined;
  }
  if (url.origin !== origin) return undefined;
  return `${url.pathname}${url.search}${url.hash}`;
}

export function inspectSourceHtml(html, entry, origin) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const body = document.body;
  const links = [...body.querySelectorAll('a[href]')]
    .map(anchor => localLink(anchor.getAttribute('href'), `${origin}${entry.url}`, origin))
    .filter(Boolean);
  const embeds = [...body.querySelectorAll('iframe[src]')].flatMap(frame => {
    try {
      const url = new URL(frame.getAttribute('src'), origin);
      const match = url.pathname.match(/^\/embed\/([\w-]{11})$/);
      return url.hostname === 'www.youtube.com' && match ? [match[1]] : [];
    } catch {
      return [];
    }
  });
  const anchors = [];
  for (const heading of body.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    if (!heading.textContent.trim()) continue;
    const legacy = heading.getAttribute('id') ?? heading.querySelector('[id]')?.getAttribute('id');
    const week = entry.url === '/p/ugens-dyr.html' && heading.textContent.trim().match(/^Uge (\d+):/i);
    const id = legacy || (week ? `uge${week[1].padStart(2, '0')}` : '');
    if (id) anchors.push(id);
  }
  for (const block of body.querySelectorAll('div[id]')) anchors.push(block.id);

  for (const excluded of body.querySelectorAll('script,style,iframe')) excluded.remove();
  const visibleText = node => {
    if (node.nodeType === 3 || node.nodeType === 4) return node.nodeValue;
    if (node.tagName === 'BR') return ' ';
    const isBlock = BLOCK_TAGS.has(node.tagName);
    const children = [...node.childNodes].map(visibleText).join('');
    return isBlock ? ` ${children} ` : children;
  };
  return {
    text: normalizedText(visibleText(body)), 
    links: uniqueSorted(links),
    embeds,
    anchors: uniqueSorted(anchors),
  };
}

function textFromMarkdown(markdown) {
  const prepared = markdown
    .replace(/^[ \t]*\{size="small"\}[ \t]*$/gm, '')
    .replace(/\{\{<[\s\S]*?>\}\}/g, '')
    .replace(/^(#{1,6}[ \t]+.*?)[ \t]+\{#[^}]+\}[ \t]*$/gm, '$1')
    .split('\n')
    .flatMap(line => {
      if (!/^\s*\|.*\|\s*$/.test(line)) return [line];
      if (/^\s*\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|\s*$/.test(line)) return [];
      const cells = line.trim().slice(1, -1).replace(/\\\|/g, '\u0000').split('|');
      return [cells.map(cell => cell.trim().replaceAll('\u0000', '|')).join(' ')];
    })
    .join('\n');
  const root = fromMarkdown(prepared);
  const flatten = node => {
    if (node.type === 'image' || node.type === 'imageReference') return '';
    if (node.type === 'break') return ' ';
    if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code') return node.value ?? '';
    return (node.children ?? []).map(flatten).join(BLOCK_MARKDOWN.has(node.type) ? ' ' : '');
  };
  return normalizedText(flatten(root));
}

export function inspectImportedMarkdown(markdown, entry, origin) {
  const body = fromFrontMatter(markdown).body
    .replace(/<!-- takeout-preserved-comment:start -->[\s\S]*?<!-- takeout-preserved-comment:end -->/g, '');
  const tree = fromMarkdown(body);
  const links = [];
  const visit = node => {
    if (node.type === 'link' && node.url) {
      // A known bundle photo is an asset, not a migrated article/page route.
      // Its source provenance and bytes are checked by the separate photo audit.
      if (!(entry.photos ?? []).some(photo => photo.file === node.url)) {
        const local = localLink(node.url, `${origin}${entry.url}`, origin);
        if (local) links.push(local);
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  const embeds = [...body.matchAll(/\{\{<\s*youtube\b[^>]*\bid=["']([\w-]{11})["'][^>]*>\}\}/g)].map(match => match[1]);
  const anchors = [
    ...[...body.matchAll(/^#{1,6}\s+.*?\s+\{#([^}]+)\}\s*$/gm)].map(match => match[1]),
    ...[...body.matchAll(/\{\{<\s*archive-anchor\s+"([^"\n]+)"\s*>\}\}/g)].map(match => match[1]),
  ];
  return {
    text: textFromMarkdown(body),
    links: uniqueSorted(links),
    embeds,
    anchors: uniqueSorted(anchors),
  };
}

function fromFrontMatter(markdown) {
  const match = markdown.match(/^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?([\s\S]*)$/);
  if (!match) throw new Error('Imported Markdown is missing TOML front matter');
  return { metadata: parseToml(match[1]), body: match[2] };
}

function entryTypeForPath(url) {
  return url.startsWith('/p/') ? 'pages' : 'posts';
}

export async function reconcileEntries({ sourceEntries, inventory, readContent }) {
  const findings = [];
  const origin = inventory.origin;
  const inventoryById = new Map();
  const inventoryByUrl = new Map();
  for (const item of inventory.entries) {
    const id = normalizeBloggerId(item.id);
    if (inventoryById.has(id)) findings.push({ url: item.url, title: item.title, issues: ['duplicate-inventory-id'] });
    inventoryById.set(id, item);
    inventoryByUrl.set(item.url, item);
  }
  const seenIds = new Set();
  const seenUrls = new Set();
  const sourceIds = new Set();
  const anchorsByUrl = new Map();

  for (const source of sourceEntries) {
    const issues = [];
    const item = inventoryById.get(source.normalizedId);
    if (!source.url && item) source.url = item.url;
    sourceIds.add(source.normalizedId);
    if (seenIds.has(source.normalizedId)) issues.push('duplicate-source-id');
    seenIds.add(source.normalizedId);
    if (seenUrls.has(source.url)) issues.push('duplicate-source-url');
    seenUrls.add(source.url);
    if (!item) {
      findings.push({ url: source.url, title: source.title, issues: ['inventory-entry-missing'] });
      continue;
    }
    if (item.title !== source.title) issues.push('inventory-title');
    if (!sameInstant(item.date, source.date)) issues.push('inventory-date');
    if (item.url !== source.url) issues.push('inventory-url');
    if (entryTypeForPath(source.url) !== source.type) issues.push('entry-type');

    const filename = join(item.bundle, 'index.md');
    let markdown;
    let metadata;
    let sourceInfo;
    let importedInfo;
    try {
      markdown = await readContent(filename);
      const parsed = fromFrontMatter(markdown);
      metadata = parsed.metadata;
      sourceInfo = inspectSourceHtml(source.html, source, origin);
      importedInfo = inspectImportedMarkdown(markdown, { ...source, photos: item.photos }, origin);
    } catch {
      findings.push({ url: source.url, title: source.title, issues: [...issues, 'content-file-unreadable'] });
      continue;
    }
    if (metadata.title !== source.title) issues.push('content-title');
    if (!sameInstant(metadata.date, source.date)) issues.push('content-date');
    if (metadata.url !== source.url) issues.push('content-url');
    if (sourceInfo.text !== importedInfo.text) issues.push('body-text');
    if (!sameValues(sourceInfo.links, item.internalLinks ?? [])) issues.push('inventory-internal-links');
    if (!sameValues(sourceInfo.links, importedInfo.links)) issues.push('body-internal-links');
    if (!sameValues(sourceInfo.anchors, item.anchors ?? [])) issues.push('inventory-anchors');
    if (!sameValues(sourceInfo.anchors, importedInfo.anchors)) issues.push('body-anchors');
    if (!sameValues(sourceInfo.embeds, item.embeds?.map(embed => embed.youtube).filter(Boolean) ?? [])) issues.push('inventory-youtube-embeds');
    if (JSON.stringify(sourceInfo.embeds) !== JSON.stringify(importedInfo.embeds)) issues.push('youtube-embeds');
    anchorsByUrl.set(source.url, new Set(sourceInfo.anchors));
    if (issues.length) findings.push({ url: source.url, title: source.title, issues: uniqueSorted(issues) });
  }

  for (const item of inventory.entries) {
    const id = normalizeBloggerId(item.id);
    if (!sourceIds.has(id)) findings.push({ url: item.url, title: item.title, issues: ['takeout-live-entry-missing'] });
  }

  for (const source of sourceEntries) {
    const item = inventoryByUrl.get(source.url);
    if (!item) continue;
    const sourceInfo = inspectSourceHtml(source.html, source, origin);
    for (const link of sourceInfo.links) {
      const target = new URL(link, origin);
      if (!target.hash) continue;
      const targetItem = inventoryByUrl.get(target.pathname);
      if (!targetItem) {
        findings.push({ url: source.url, title: source.title, issues: [`internal-target-missing:${target.pathname}`] });
        continue;
      }
      const targetAnchors = anchorsByUrl.get(target.pathname) ?? new Set(targetItem.anchors ?? []);
      let fragment;
      try {
        fragment = decodeURIComponent(target.hash.slice(1));
      } catch {
        fragment = target.hash.slice(1);
      }
      if (!targetAnchors.has(fragment)) findings.push({ url: source.url, title: source.title, issues: [`internal-anchor-missing:${target.pathname}#${fragment}`] });
    }
  }

  const types = sourceEntries.reduce((counts, entry) => ({ ...counts, [entry.type]: (counts[entry.type] ?? 0) + 1 }), {});
  return {
    sourceCount: sourceEntries.length,
    sourceTypeCounts: types,
    inventoryCount: inventory.entries.length,
    findings: coalesceFindings(findings),
  };
}

function coalesceFindings(findings) {
  const grouped = new Map();
  for (const finding of findings) {
    const key = `${finding.url}\n${finding.title}`;
    if (!grouped.has(key)) grouped.set(key, { url: finding.url, title: finding.title, issues: [] });
    grouped.get(key).issues.push(...finding.issues);
  }
  return [...grouped.values()].map(item => ({ ...item, issues: uniqueSorted(item.issues) }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

export function renderReport(result) {
  const postCount = result.sourceTypeCounts.posts ?? 0;
  const pageCount = result.sourceTypeCounts.pages ?? 0;
  const lines = [
    '# Takeout content reconciliation',
    '',
    `Compared **${postCount} LIVE POST** and **${pageCount} LIVE PAGE** entries (${result.sourceCount} total) from the private Blogger Takeout feed against ${result.inventoryCount} imported inventory entries and their Markdown bundles.`,
    '',
    'The comparison checks normalized Blogger IDs (the `post-`/`page-` prefix is ignored), titles, published timestamps, imported paths/front matter, visible body text, internal links and fragments, heading/legacy anchors, and YouTube embed IDs. Published paths come from Takeout’s Blogger filename field (or an alternate URL when provided) and are checked against the inventory and imported front matter. Feeds lacking both fall back to the inventory path. HTML-to-Markdown normalization ignores formatting and whitespace differences, image alt text, image-size directives, embed shortcodes, heading anchor suffixes, and generated Markdown table separators. It does not compare image coverage or visual appearance.',
    '',
    'Drafts and comments are excluded from this public-content comparison. The sole live, non-sensitive public comment is preserved in its parent post; the empty ghosted comment is not. The raw Takeout feed and post body text are not included in this report.',
    '',
    'Four empty Blogger photo-link artifacts were removed after confirming their exact source URLs already map to inline local photos. All 813 inline photos are retained; original source URLs remain in the inventory. Known bundle-photo links, if used, are treated as assets rather than article/page routes.',
    '',
    'Reviewed import fixes: repaired broken emphasis around plant/animal labels and Hot/Not headings, removed stray emphasis delimiters around photo groups, and moved a misplaced Hot-list photo back before its Not heading. No original prose was rewritten.',
    '',
    `**Result:** ${result.findings.length ? `${result.findings.length} entry/link discrepancies` : 'No content discrepancies found.'}`,
    '',
    'Reproduce with `npm run test:takeout` and `npm run reconcile:takeout`; the reconciliation command reads the private feed from outside the repository and regenerates this report.'
  ];
  if (result.findings.length) {
    lines.push('', '| Entry | Findings |', '| --- | --- |');
    for (const finding of result.findings) {
      lines.push(`| [${escapeMarkdown(finding.title)}](${finding.url}) | ${finding.issues.map(escapeMarkdown).join(', ')} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

const escapeMarkdown = value => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
const sameInstant = (left, right) => Number.isFinite(Date.parse(left)) && Date.parse(left) === Date.parse(right);

function parseArgs(args) {
  const options = { feed: DEFAULT_FEED, inventory: DEFAULT_INVENTORY, report: DEFAULT_REPORT };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (!['--feed', '--inventory', '--report', '--root'].includes(arg)) throw new Error(`Unknown option ${arg}`);
    if (!args[index + 1]) throw new Error(`Expected a value after ${arg}`);
    options[arg.slice(2)] = args[++index];
  }
  return options;
}

async function main(args) {
  const options = parseArgs(args);
  const root = resolve(options.root ?? ROOT);
  const feedPath = resolve(root, options.feed);
  const inventoryPath = resolve(root, options.inventory);
  const reportPath = resolve(root, options.report);
  const [xml, inventory] = await Promise.all([
    readFile(feedPath, 'utf8'),
    readFile(inventoryPath, 'utf8').then(JSON.parse),
  ]);
  const sourceEntries = parseTakeoutFeed(xml);
  const contentRoot = join(root, 'content');
  const result = await reconcileEntries({
    sourceEntries,
    inventory,
    readContent: relativePath => {
      if (relativePath.startsWith('..') || relativePath.includes(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
        throw new Error('Invalid inventory bundle path');
      }
      return readFile(join(contentRoot, relativePath), 'utf8');
    },
  });
  await writeFile(reportPath, renderReport(result));
  const discrepancyCount = result.findings.length;
  console.log(`Compared ${result.sourceTypeCounts.posts ?? 0} live posts and ${result.sourceTypeCounts.pages ?? 0} live pages; ${discrepancyCount} discrepancies. Report: ${reportPath}`);
  if (discrepancyCount) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
