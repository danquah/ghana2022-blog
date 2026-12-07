import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fromMarkdown } from 'mdast-util-from-markdown';
import type { Nodes } from 'mdast';
import { parse } from 'smol-toml';

function firstVideo(body: string) {
  const code: [number, number][] = [];
  function collect(node: Nodes) {
    if (node.type === 'code' || node.type === 'inlineCode') {
      code.push([node.position!.start.offset!, node.position!.end.offset!]);
    } else if ('children' in node) {
      node.children.forEach(collect);
    }
  }
  collect(fromMarkdown(body));

  const candidates: { index: number; id: string | undefined }[] = [];
  for (const match of body.matchAll(/\{\{([<%])\s*youtube\s+([\s\S]*?)([>%])\}\}/g)) {
    if (match[3] !== (match[1] === '<' ? '>' : '%')) continue;
    if (code.some(([start, end]) => start <= match.index && match.index < end)) continue;

    const args = match[2].match(/(?:[^\s"`]|"(?:\\.|[^"\\])*"|`[^`]*`)+/g) ?? [];
    const id = (args.find(arg => arg.startsWith('id='))?.slice(3) ?? args[0])?.replace(/^["`]|["`]$/g, '');
    candidates.push({ index: match.index, id });
  }
  for (const match of body.matchAll(/<iframe\b[^>]*>/gi)) {
    if (code.some(([start, end]) => start <= match.index && match.index < end)) continue;
    const source = match[0].match(/\bsrc\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (!source) continue;
    try {
      const url = new URL(source);
      if (!['https:', 'http:'].includes(url.protocol) || !['www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com'].includes(url.hostname)) continue;
      const id = url.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})$/)?.[1];
      if (id) candidates.push({ index: match.index, id });
    } catch { /* Not a recognized YouTube embed. */ }
  }
  const first = candidates.sort((a, b) => a.index - b.index)[0];
  if (!first) return;
  if (!first.id || !/^[A-Za-z0-9_-]{11}$/.test(first.id)) throw new Error('Invalid YouTube video ID in the first youtube shortcode.');
  return first.id;
}

async function download(id: string) {
  const base = `https://i.ytimg.com/vi/${id}`;
  const options = () => ({ headers: { Accept: 'image/jpeg' }, signal: AbortSignal.timeout(10_000) });
  let response = await fetch(`${base}/maxresdefault.jpg`, options());
  if (response.status === 404) {
    await response.body?.cancel();
    response = await fetch(`${base}/hqdefault.jpg`, options());
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Cannot download the thumbnail for ${id} (HTTP ${response.status}).`);
  }

  const image = Buffer.from(await response.arrayBuffer());
  if (image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) {
    throw new Error(`YouTube did not return a JPEG thumbnail for ${id}.`);
  }
  return image;
}

export async function preparePost(folder: string) {
  const post = join(folder, 'index.md');
  const text = await readFile(post, 'utf8');
  const front = /^((\+\+\+|---)(\r?\n))([\s\S]*?)^\2(?:\r?\n|$)/m.exec(text);
  if (!front || front.index !== 0) throw new Error(`Expected TOML or YAML front matter in ${post}.`);
  if (front[2] === '+++') {
    const fields = parse(front[4]);
    const params = Object.entries(fields).find(([key]) => key.toLowerCase() === 'params')?.[1];
    for (const table of [fields, params]) {
      if (table && typeof table === 'object' && Object.keys(table).some(key => key.toLowerCase() === 'thumbnail')) return;
    }
  } else if (/^\s*(?:thumbnail|"thumbnail"|'thumbnail')\s*:/im.test(front[4])) {
    // Only detect the field; leave the rest of the YAML completely unchanged.
    return;
  }

  const id = firstVideo(text.slice(front[0].length));
  if (!id) return;

  const name = `youtube-${id}.jpg`;
  const image = join(folder, name);
  await writeFile(image, await download(id), { flag: 'wx' });
  try {
    const start = front[1].length;
    const field = front[2] === '+++' ? `thumbnail = '${name}'` : `thumbnail: ${JSON.stringify(name)}`;
    await writeFile(post, `${front[1]}${field}${front[3]}${text.slice(start)}`);
  } catch (error) {
    await rm(image);
    throw error;
  }
  return image;
}

if (import.meta.main) {
  try {
    const [folder, ...extra] = process.argv.slice(2);
    if (!folder || extra.length) throw new Error('Usage: npm run prepare:post -- <post folder>');
    const image = await preparePost(folder);
    if (image) console.log(`Added homepage thumbnail: ${image}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
