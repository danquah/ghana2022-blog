import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { preparePost } from './prepare-post.ts';

// The reviewed inventory identifies published post bundles; standalone pages
// and unpublished content are deliberately outside this operation.
const inventory = JSON.parse(await readFile('docs/blogger-inventory.json', 'utf8'));
const root = resolve('content');
let added = 0;
let kept = 0;
const failures = [];
for (const entry of inventory.entries) {
  if (!entry.bundle.startsWith('posts/') || !entry.embeds.some(embed => embed.youtube)) continue;
  const folder = resolve(root, entry.bundle);
  if (!folder.startsWith(root + sep)) throw new Error('Invalid inventory bundle path');
  try {
    const image = await preparePost(folder);
    if (image) {
      added++;
      console.log(`Added ${entry.url}: ${image.split(sep).at(-1)}`);
    } else kept++;
  } catch (error) {
    failures.push({ route: entry.url, error: error.message });
    console.error(`${entry.url}: ${error.message}`);
  }
}
console.log(`Added ${added} local video thumbnails; kept ${kept} existing thumbnails; ${failures.length} failures.`);
if (failures.length) process.exitCode = 1;
