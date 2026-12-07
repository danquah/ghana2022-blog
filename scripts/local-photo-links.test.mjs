import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parseHTML } from 'linkedom';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const basePath of ['/', '/ghana2022-blog/']) {
test(`text photo links and navigation respect base path ${basePath}`, t => {
  const work = mkdtempSync(join(tmpdir(), 'ghana-photo-links-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const content = join(work, 'content');
  const bundle = join(content, 'posts/sample');
  mkdirSync(bundle, { recursive: true });
  writeFileSync(join(content, '_index.md'), '+++\ntitle = "Archive"\n+++\n');
  writeFileSync(join(bundle, 'index.md'), `+++\ntitle = "Photo links"\n+++\n
[Se **billedet**](photo.png "Lokal kopi")

![Test](photo.png)

[External](https://example.org/a?b=1&c=2 "Original")

[Internal](/p/om-os.html#about)
`);
  writeFileSync(join(bundle, 'photo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  const output = join(work, 'public');
  execFileSync(existsSync(join(root, '.tools/hugo')) ? join(root, '.tools/hugo') : 'hugo', [
    '--source', root, '--contentDir', content, '--destination', output,
    '--baseURL', `https://example.org${basePath}`,
    '--cacheDir', join(work, 'cache'), '--panicOnWarning', '--noBuildLock', '--quiet',
  ], { env: { ...process.env, HUGO_RESOURCEDIR: join(work, 'resources') }, stdio: 'inherit' });
  const { document } = parseHTML(readFileSync(join(output, 'posts/sample/index.html'), 'utf8'));
  const prose = document.querySelector('article .prose');
  const links = [...prose.querySelectorAll('a')];
  const photoLink = links.find(a => a.textContent === 'Se billedet');
  assert(photoLink);
  assert.equal(photoLink.getAttribute('title'), 'Lokal kopi');
  assert(photoLink.querySelector('strong'));
  assert.equal(photoLink.getAttribute('href'), prose.querySelector('img').closest('a').getAttribute('href'));
  assert(photoLink.getAttribute('href').startsWith(basePath));
  assert(existsSync(join(output, photoLink.getAttribute('href').slice(basePath.length))));
  assert(!existsSync(join(output, 'posts/sample/photo.png')));
  assert.equal(links.find(a => a.textContent === 'External').getAttribute('href'), 'https://example.org/a?b=1&c=2');
  assert.equal(links.find(a => a.textContent === 'Internal').getAttribute('href'), `${basePath}p/om-os.html#about`);
});
}
