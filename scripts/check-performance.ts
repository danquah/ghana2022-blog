import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const origin = 'http://localhost';
const mobileWidth = 824; // 412 CSS pixels at 2× density.
const pageLimit = 230_000;
const imageLimit = 120_000;
const bundledHugo = fileURLToPath(new URL('../.tools/hugo', import.meta.url));
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' });

function mobileSource(srcset?: string) {
  const choices = (srcset ?? '').split(',').map(part => {
    const [url, width] = part.trim().split(/\s+/);
    return { url, width: Number(width?.replace(/w$/, '')) };
  }).filter(({ width }) => width > 0).sort((a, b) => a.width - b.width);

  return (choices.find(({ width }) => width >= mobileWidth) ?? choices.at(-1))?.url;
}

function checkPage(output: string, file: string) {
  const page = `/${relative(output, file).replace(/\bindex\.html$/, '')}`;
  const html = readFileSync(file);
  const assets = new Map<string, number>();

  // Hugo minifies generated attributes, so values can be quoted or unquoted.
  for (const [, tag, raw] of html.toString().matchAll(/<(img|link|script)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = new Map(Array.from(raw.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g),
      ([, key, double, single, bare]) => [key.toLowerCase(), double ?? single ?? bare]));
    const kind = tag.toLowerCase();
    if (kind === 'link' && attrs.get('rel') !== 'stylesheet') continue;
    if (kind === 'img' && attrs.get('loading') === 'lazy') continue;

    const reference = kind === 'link' ? attrs.get('href') : kind === 'img'
      ? mobileSource(attrs.get('srcset')) ?? attrs.get('src') : attrs.get('src');
    if (!reference) continue;

    const url = new URL(reference, origin + page);
    if (url.protocol === 'data:') continue; // Already counted in the HTML.
    if (url.origin !== origin) throw new Error(`${page}: Cannot budget external asset ${url.href}.`);

    const path = decodeURIComponent(url.pathname);
    const bytes = assets.get(path) ?? statSync(join(output, path)).size;
    if (kind === 'img' && bytes > imageLimit) {
      throw new Error(`${page}: Mobile image ${path} is ${bytes} bytes; limit is ${imageLimit}.`);
    }
    assets.set(path, bytes);
  }

  const total = html.length + Array.from(assets.values()).reduce((sum, bytes) => sum + bytes, 0);
  if (total > pageLimit) throw new Error(`${page}: Initial page weight is ${total} bytes; limit is ${pageLimit}.`);
}

function main(staged: boolean) {
  if (staged) {
    const changed = git('diff', '--cached', '--name-only', '-z', '--',
      'hugo.toml', 'assets/', 'config/', 'content/', 'data/', 'i18n/', 'layouts/', 'static/', 'themes/');
    if (!changed) return;
    if (!git('ls-files', '--', 'hugo.toml') && !changed.split('\0').includes('hugo.toml')) return;
  }

  const work = mkdtempSync(join(tmpdir(), 'ghana-performance-'));
  try {
    const source = staged ? join(work, 'source') : process.cwd();
    if (staged) git('checkout-index', '--all', `--prefix=${source}/`);

    const output = join(work, 'public');
    const hugo = existsSync(bundledHugo) ? bundledHugo : 'hugo';
    try {
      execFileSync(hugo, ['--source', source, '--destination', output, '--baseURL', `${origin}/`,
        '--environment', 'production', '--minify', '--panicOnWarning', '--quiet'], { stdio: 'inherit' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Install Hugo 0.170.1 to check performance.');
      throw error;
    }

    for (const entry of readdirSync(output, { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.html')) checkPage(output, join(entry.parentPath, entry.name));
    }
    console.log('Mobile performance budget passed.');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

try {
  main(process.argv.includes('--staged'));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
