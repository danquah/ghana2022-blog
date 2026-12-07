import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { extractImages, importDoc } from './import-doc.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvP8AAAAASUVORK5CYII=', 'base64');
const uri = `data:image/png;base64,${png.toString('base64')}`;

test('keeps reference images, captions, Danish text and repeated photos', () => {
  const text = `Æbler og blå himmel.\n\n![Første][image1]\n\n![Andet][image2]\n\n[image1]: <${uri}> "En billedtekst"\n[image2]: <${uri}>\n`;
  const result = extractImages(text);

  assert.equal(result.markdown, text.replaceAll(uri, 'image-01.png'));
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].name, 'image-01.png');
  assert.deepEqual(result.images[0].data, png);
});

test('extracts inline images without changing code examples or escaped alt text', () => {
  const text = `![Et \\[billede\\]](${uri} "Billedtekst")\n\n\`${uri}\`\n\n\`\`\`md\n![Eksempel](${uri})\n\`\`\`\n`;
  const result = extractImages(text);

  assert.equal(result.markdown, text.replace(uri, 'image-01.png'));
  assert.deepEqual(result.images[0].data, png);
});

test('creates a draft bundle with the original image bytes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ghana-import-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'eksport.md');
  const destination = join(root, 'post');
  await writeFile(source, `![Ghana](${uri})\n\n**Indlæg**\n`);

  await importDoc({ source, destination, title: 'Et "indlæg"', date: '2026-11-28' });

  const text = await readFile(join(destination, 'index.md'), 'utf8');
  assert.match(text, /title = "Et \\"indlæg\\""/);
  assert.match(text, /date = "2026-11-28T00:00:00.000Z"/);
  assert.match(text, /draft = true/);
  assert.match(text, /!\[Ghana\]\(image-01\.png\)/);
  assert.match(text, /\*\*Indlæg\*\*/);
  assert.deepEqual(await readFile(join(destination, 'image-01.png')), png);
  assert.equal(await readFile(source, 'utf8'), `![Ghana](${uri})\n\n**Indlæg**\n`);
});

test('does not overwrite an existing post', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ghana-import-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'eksport.md');
  const destination = join(root, 'post');
  await writeFile(source, `![Ghana](${uri})`);
  await mkdir(destination);
  await writeFile(join(destination, 'index.md'), 'Mine rettelser');

  await assert.rejects(importDoc({ source, destination, title: 'Ghana' }), /already exists/);
  assert.equal(await readFile(join(destination, 'index.md'), 'utf8'), 'Mine rettelser');
  assert.deepEqual(await readdir(destination), ['index.md']);
});

for (const [name, image] of [
  ['remote image', 'https://example.com/photo.png'],
  ['damaged base64', 'data:image/png;base64,not!base64'],
  ['unsupported image', 'data:image/svg+xml;base64,PHN2Zy8+'],
  ['wrong image format', 'data:image/png;base64,aGVsbG8='],
]) {
  test(`rejects a ${name} without leaving a partial post`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'ghana-import-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const source = join(root, 'eksport.md');
    const destination = join(root, 'post');
    await writeFile(source, `![Ghana](${image})`);

    await assert.rejects(importDoc({ source, destination, title: 'Ghana' }));
    await assert.rejects(stat(destination), { code: 'ENOENT' });
  });
}
