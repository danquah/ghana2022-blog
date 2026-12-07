import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const hooks = fileURLToPath(new URL('../.githooks/', import.meta.url));

function setup(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'ghana-photo-hook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git('init', '--quiet');
  git('config', 'core.hooksPath', hooks);
  git('config', 'user.name', 'Photo Hook Test');
  git('config', 'user.email', 'photo-test@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  mkdirSync(join(cwd, 'content/post'), { recursive: true });
  mkdirSync(join(cwd, 'assets/images'), { recursive: true });
  const photo = (path: string, size: string) => {
    execFileSync('magick', ['-size', size, 'gradient:', join(cwd, path)]);
    return readFileSync(join(cwd, path));
  };
  return { cwd, git, photo };
}

function dimensions(bytes: Buffer) {
  return execFileSync('magick', ['identify', '-format', '%wx%h', '-'], { input: bytes, encoding: 'utf8' });
}

test('commits smaller photos and preserves photos already within the limit', t => {
  const { cwd, git, photo } = setup(t);
  const landscape = 'content/post/airport [1].jpg';
  const portrait = 'assets/images/header.png';
  const small = 'content/post/within-limit.webp';
  photo(landscape, '2400x1200');
  photo(portrait, '600x2400');
  const unchanged = photo(small, '100x2000');
  git('add', '--', 'content', 'assets');
  git('commit', '--quiet', '-m', 'Add photos');

  assert.equal(dimensions(git('show', `HEAD:${landscape}`)), '2000x1000');
  assert.equal(dimensions(git('show', `HEAD:${portrait}`)), '500x2000');
  assert.deepEqual(git('show', `HEAD:${small}`), unchanged);
  assert.deepEqual(readFileSync(join(cwd, landscape)), git('show', `HEAD:${landscape}`));
  assert.equal(git('status', '--porcelain').toString(), '');
});

test('blocks an oversized staged photo without replacing an unstaged edit', t => {
  const { cwd, git, photo } = setup(t);
  const path = 'content/post/airport.jpg';
  const staged = photo(path, '2400x1200');
  git('add', '--', path);
  const unstaged = photo(path, '400x200');

  const result = spawnSync('git', ['commit', '--quiet', '-m', 'Add photo'], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unstaged changes in content\/post\/airport\.jpg/);
  assert.deepEqual(readFileSync(join(cwd, path)), unstaged);
  assert.deepEqual(git('show', `:${path}`), staged);
});

test('requires a staged commit before changing a photo in a path-only commit', t => {
  const { cwd, git, photo } = setup(t);
  const path = 'content/post/airport.jpg';
  photo(path, '400x200');
  git('add', '--', path);
  git('commit', '--quiet', '-m', 'Add photo');
  const oversized = photo(path, '2400x1200');

  const result = spawnSync('git', ['commit', '--quiet', '-m', 'Replace photo', '--', path], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /git commit without paths or -a/);
  assert.deepEqual(readFileSync(join(cwd, path)), oversized);
});
