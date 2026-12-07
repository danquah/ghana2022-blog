import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { preparePost } from './prepare-post.ts';

const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
const video = '{{< youtube kp_oDnLjWhY >}}';

async function bundle(t: TestContext, text: string) {
  const folder = await mkdtemp(join(tmpdir(), 'ghana-thumbnail-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const post = join(folder, 'index.md');
  await writeFile(post, text);
  return { folder, post };
}

test('saves the first video thumbnail beside the post and records the filename', async t => {
  const text = ['+++', 'title = "Pastabyg"', '+++', '', '```md',
    '{{< youtube 0RKpf3rK57I >}}', '```', '',
    '{{% youtube title="Video fra Ghana" id="kp_oDnLjWhY" %}}',
    '{{< youtube 0RKpf3rK57I >}}', ''].join('\r\n');
  const { folder, post } = await bundle(t, text);
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/maxresdefault.jpg')) return new Response(null, { status: 404 });
    return new Response(jpeg);
  });

  const name = 'youtube-kp_oDnLjWhY.jpg';
  await preparePost(folder);
  await preparePost(folder);
  const base = 'https://i.ytimg.com/vi/kp_oDnLjWhY/';
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), [`${base}maxresdefault.jpg`, `${base}hqdefault.jpg`]);
  assert.deepEqual(await readFile(join(folder, name)), Buffer.from(jpeg));
  assert.equal(await readFile(post, 'utf8'), text.replace('+++\r\n', `+++\r\nthumbnail = '${name}'\r\n`));
});

test('keeps a manual thumbnail and does not fetch video examples in code', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected fetch'); });
  for (const text of [`+++\n'thumbnail' = 'challenge1.jpg'\n+++\n${video}\n`, `+++\ntitle = 'Example'\n+++\n\`${video}\`\n`]) {
    const { folder, post } = await bundle(t, text);
    await preparePost(folder);
    assert.equal(await readFile(post, 'utf8'), text);
    assert.deepEqual(await readdir(folder), ['index.md']);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('supports YAML posts with raw YouTube iframes without rewriting article content', async t => {
  const text = '---\r\ntitle: "Ghana 2010"\r\ncomments:\r\n  - html: "Preserved comment"\r\n---\r\n<iframe src="https://www.youtube-nocookie.com/embed/kp_oDnLjWhY"></iframe>\r\n' + video;
  const { folder, post } = await bundle(t, text);
  t.mock.method(globalThis, 'fetch', async () => new Response(jpeg));
  await preparePost(folder);
  assert.equal(await readFile(post, 'utf8'), text.replace('---\r\n', '---\r\nthumbnail: "youtube-kp_oDnLjWhY.jpg"\r\n'));
  await preparePost(folder); // Already prepared: no duplicate field or download.
});

test('keeps YAML manual thumbnails and ignores iframe examples and non-YouTube hosts', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected fetch'); });
  for (const text of [
    '---\nthumbnail: "manual.jpg"\n---\n<iframe src="https://www.youtube.com/embed/kp_oDnLjWhY"></iframe>',
    '---\ntitle: "Example"\n---\n```html\n<iframe src="https://www.youtube.com/embed/kp_oDnLjWhY"></iframe>\n```\n<iframe src="https://example.org/embed/kp_oDnLjWhY"></iframe>',
  ]) {
    const { folder, post } = await bundle(t, text);
    await preparePost(folder);
    assert.equal(await readFile(post, 'utf8'), text);
    assert.deepEqual(await readdir(folder), ['index.md']);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('a missing video thumbnail leaves the post unchanged', async t => {
  const text = `+++\ntitle = 'Example'\n+++\n${video}\n`;
  const { folder, post } = await bundle(t, text);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(preparePost(folder), /Cannot download.*404/);
  assert.equal(await readFile(post, 'utf8'), text);
  assert.deepEqual(await readdir(folder), ['index.md']);
});
