import test from 'node:test';
import assert from 'node:assert/strict';
import { collectLinks, checkLink } from './check-archive-links.mjs';

test('collects unique external article/navigation links, not assets or internal links', () => {
  const html = `<nav><a href="https://album.example.org/">Album</a></nav>
    <article><div class="prose"><a href="https://other.example.org/post#one">One</a>
    <a href="https://other.example.org/post#two">Two</a><a href="/p/local.html">Local</a>
    <a href="mailto:test@example.org">Email</a><img src="https://image.example.org/a.jpg">
    <iframe src="https://video.example.org/embed"></iframe></div></article>
    <footer><a href="https://theme.example.org/">Theme</a></footer>`;
  assert.deepEqual(collectLinks(html, '/post.html', 'https://archive.example.org'), [
    'https://album.example.org/', 'https://other.example.org/post',
  ]);
});

test('retries HEAD restrictions with a bounded GET and cancels the body', async () => {
  const calls = [];
  let cancelled = 0;
  const fetcher = async (_url, options) => {
    calls.push(options);
    return { status: calls.length === 1 ? 405 : 206, ok: calls.length > 1, url: 'https://example.org/final', body: { cancel: async () => cancelled++ } };
  };
  assert.deepEqual(await checkLink('https://example.org/', fetcher), {
    status: 206, finalURL: 'https://example.org/final', result: 'reachable',
  });
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].headers.Range, 'bytes=0-1023');
  assert.equal(cancelled, 2);
});

test('does not report missing based on a HEAD-only 404', async () => {
  const methods = [];
  const result = await checkLink('https://example.org/', async (_url, options) => {
    methods.push(options.method);
    return { status: options.method === 'HEAD' ? 404 : 200, ok: options.method !== 'HEAD' };
  });
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(result.result, 'reachable');
});

test('distinguishes confirmed HTTP missing from blocked or transient responses', async () => {
  for (const [status, result] of [[404, 'missing'], [410, 'missing'], [429, 'needs-review'], [503, 'needs-review'], [200, 'reachable']]) {
    const response = await checkLink('https://example.org/', async () => ({ status, ok: status === 200 }));
    assert.equal(response.result, result);
  }
  const result = await checkLink('https://example.org/', async () => { throw new DOMException('timeout', 'TimeoutError'); });
  assert.equal(result.result, 'needs-review');
  assert.equal(result.error, 'TimeoutError');
});
