import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Definition, Image, Nodes } from 'mdast';

type ExtractedImage = { name: string; data: Buffer };
type ImportOptions = {
  source: string;
  destination: string;
  title: string;
  date?: string;
};

function decodeImage(url: string) {
  const match = /^data:(image\/[^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(url);
  if (!match) throw new Error('Images must be embedded base64 data URLs from a Google Docs Markdown export.');

  const type = match[1].toLowerCase();
  const data = Buffer.from(match[2], 'base64');
  if (data.toString('base64').replace(/=+$/, '') !== match[2].replace(/=+$/, '')) {
    throw new Error('Invalid base64 image data.');
  }

  const signatures = {
    'image/png': { extension: 'png', valid: data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) },
    'image/jpeg': { extension: 'jpg', valid: data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) },
    'image/gif': { extension: 'gif', valid: ['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6)) },
    'image/webp': { extension: 'webp', valid: data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP' },
  };
  const format = signatures[type as keyof typeof signatures];
  if (!format) throw new Error(`Unsupported embedded image type: ${type}`);
  if (!format.valid) throw new Error(`Image data does not match ${type}.`);

  return { data, extension: format.extension };
}

function imageUrlOffset(markdown: string, node: Image | Definition) {
  const start = node.position!.start.offset!;
  const raw = markdown.slice(start, node.position!.end.offset!);
  let depth = 0;

  for (let index = raw.indexOf('['); index < raw.length; index++) {
    if (raw[index] === '\\') { index++; continue; }
    if (raw[index] === '[') { depth++; continue; }
    if (raw[index] !== ']' || --depth !== 0) continue;

    const offset = raw.indexOf(node.url, index + 1);
    if (offset >= 0) return start + offset;
    break;
  }

  throw new Error('Cannot locate an embedded image URL in the export.');
}

export function extractImages(markdown: string) {
  const nodes: (Image | Definition)[] = [];
  const references = new Set<string>();

  function visit(node: Nodes) {
    if (node.type === 'imageReference') references.add(node.identifier);
    if (node.type === 'image' || node.type === 'definition') nodes.push(node);
    if (!('children' in node)) return;
    for (const child of node.children) visit(child);
  }

  visit(fromMarkdown(markdown));
  const images: ExtractedImage[] = [];
  const names = new Map<string, string>();
  const replacements: { start: number; end: number; name: string }[] = [];

  for (const node of nodes) {
    if (node.type === 'definition' && !references.has(node.identifier)) continue;

    const { data, extension } = decodeImage(node.url);
    const hash = createHash('sha256').update(data).digest('hex');
    let name = names.get(hash);
    if (!name) {
      name = `image-${String(images.length + 1).padStart(2, '0')}.${extension}`;
      names.set(hash, name);
      images.push({ name, data });
    }

    const start = imageUrlOffset(markdown, node);
    replacements.push({ start, end: start + node.url.length, name });
  }

  const parts: string[] = [];
  let cursor = 0;
  for (const replacement of replacements.sort((a, b) => a.start - b.start)) {
    parts.push(markdown.slice(cursor, replacement.start), replacement.name);
    cursor = replacement.end;
  }
  parts.push(markdown.slice(cursor));

  return { markdown: parts.join(''), images };
}

export async function importDoc({ source, destination, title, date = new Date().toISOString() }: ImportOptions) {
  if (!title.trim()) throw new Error('A post title is required.');
  const timestamp = new Date(date);
  if (Number.isNaN(timestamp.getTime())) throw new Error('Use an ISO date, such as 2026-11-28.');

  const result = extractImages(await readFile(source, 'utf8'));
  const frontMatter = `+++\ntitle = ${JSON.stringify(title)}\ndate = ${JSON.stringify(timestamp.toISOString())}\ndraft = true\ndescription = ''\n+++\n\n`;
  await mkdir(dirname(destination), { recursive: true });

  try {
    await mkdir(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`Post directory already exists: ${destination}`);
    }
    throw error;
  }

  try {
    for (const image of result.images) {
      await writeFile(join(destination, image.name), image.data, { flag: 'wx' });
    }
    await writeFile(join(destination, 'index.md'), frontMatter + result.markdown, { flag: 'wx' });
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }

  return { destination, images: result.images.length };
}

async function main() {
  const usage = 'Usage: npm run import:doc -- <export.md> <slug> --title <title> [--date <ISO-date>]';
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { title: { type: 'string' }, date: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) { console.log(usage); return; }
  if (positionals.length !== 2 || !values.title) throw new Error(usage);

  const [source, slug] = positionals;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('Use lowercase ASCII letters, digits and hyphens for the slug.');
  }

  const root = fileURLToPath(new URL('../', import.meta.url));
  const result = await importDoc({
    source: resolve(source),
    destination: join(root, 'content', 'posts', slug),
    title: values.title,
    date: values.date,
  });
  console.log(`Created draft: ${result.destination}\nExtracted ${result.images} image(s). Original export unchanged.`);
}

if (import.meta.main) {
  try { await main(); }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
