import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseHTML } from 'linkedom';

// HTTP availability is not proof that the original content is still present.
export function collectLinks(html, page, origin) {
  const { document } = parseHTML(html);
  const links = new Set();
  for (const element of document.querySelectorAll('article .prose a[href], nav a[href]')) {
    const url = new URL(element.getAttribute('href'), origin + page);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin === origin) continue;
    url.hash = '';
    links.add(url.href);
  }
  return [...links];
}

export async function checkLink(url, fetcher = fetch) {
  try {
    let response = await fetcher(url, { method: 'HEAD', signal: AbortSignal.timeout(15000), redirect: 'follow' });
    // Some live services (including Maps embeds) return 404 to HEAD only.
    if ([403, 404, 405, 410, 501].includes(response.status)) {
      await response.body?.cancel();
      response = await fetcher(url, { method: 'GET', headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    }
    await response.body?.cancel();
    return {
      status: response.status,
      finalURL: response.url || url,
      result: response.ok ? 'reachable' : [404, 410].includes(response.status) ? 'missing' : 'needs-review',
    };
  } catch (error) {
    return { status: null, result: 'needs-review', error: error.name };
  }
}

async function main() {
  const output = process.argv[2] ?? 'public';
  const reportPath = process.argv[3] ?? 'docs/external-links.json';
  const inventory = JSON.parse(await readFile('docs/blogger-inventory.json', 'utf8'));
  const sources = new Map();
  for (const entry of inventory.entries) {
    const html = await readFile(resolve(output, '.' + entry.url), 'utf8');
    for (const url of collectLinks(html, entry.url, inventory.origin)) {
      if (!sources.has(url)) sources.set(url, new Set());
      sources.get(url).add(entry.url);
    }
  }
  const pending = [...sources];
  const results = [];
  async function worker() {
    while (pending.length) {
      const [url, pages] = pending.shift();
      const result = await checkLink(url);
      results.push({ url, pages: [...pages].sort(), ...result });
      console.log(`${result.status ?? result.error} ${url}`);
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  results.sort((a, b) => a.url.localeCompare(b.url));
  await writeFile(reportPath, JSON.stringify({
    checkedAt: new Date().toISOString(),
    scope: 'External article and navigation hyperlinks only; excludes iframe availability and visual/content verification. Never rewrites source links.',
    results,
  }, null, 2) + '\n');
  console.log(`Recorded ${results.length} links in ${reportPath}; ${results.filter(r => r.result !== 'reachable').length} need review.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
