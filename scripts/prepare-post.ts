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

  for (const match of body.matchAll(/\{\{([<%])\s*youtube\s+([\s\S]*?)([>%])\}\}/g)) {
    if (match[3] !== (match[1] === '<' ? '>' : '%')) continue;
    if (code.some(([start, end]) => start <= match.index && match.index < end)) continue;

    const args = match[2].match(/(?:[^\s"`]|"(?:\\.|[^"\\])*"|`[^`]*`)+/g) ?? [];
    const id = (args.find(arg => arg.startsWith('id='))?.slice(3) ?? args[0])?.replace(/^["`]|["`]$/g, '');
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error('Invalid YouTube video ID in the first youtube shortcode.');
    return id;
  }
}

async function download(id: string) {
  const base = `https://i.ytimg.com/vi/${id}`;
  const options = { headers: { Accept: 'image/jpeg' }, signal: AbortSignal.timeout(10_000) };
  let response = await fetch(`${base}/maxresdefault.jpg`, options);
  if (response.status === 404) {
    await response.body?.cancel();
    response = await fetch(`${base}/hqdefault.jpg`, options);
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
  const front = /^(\+\+\+(\r?\n))([\s\S]*?)^\+\+\+(?:\r?\n|$)/m.exec(text);
  if (!front || front.index !== 0) throw new Error(`Expected TOML front matter in ${post}.`);
  const fields = parse(front[3]);
  const params = Object.entries(fields).find(([key]) => key.toLowerCase() === 'params')?.[1];
  for (const table of [fields, params]) {
    if (table && typeof table === 'object' && Object.keys(table).some(key => key.toLowerCase() === 'thumbnail')) return;
  }

  const id = firstVideo(text.slice(front[0].length));
  if (!id) return;

  const name = `youtube-${id}.jpg`;
  const image = join(folder, name);
  await writeFile(image, await download(id), { flag: 'wx' });
  try {
    const start = front[1].length;
    await writeFile(post, `${front[1]}thumbnail = '${name}'${front[2]}${text.slice(start)}`);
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
