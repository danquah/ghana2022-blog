import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

const hooks = fileURLToPath(new URL('../.githooks/', import.meta.url));
const stylesheet = 'static/site.css';
const largeCss = '.post{color:inherit}\n'.repeat(12_000);

function setup(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'ghana-budget-hook-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd });
  git('init', '--quiet');
  git('config', 'core.hooksPath', hooks);
  git('config', 'user.name', 'Budget Hook Test');
  git('config', 'user.email', 'budget-test@example.invalid');
  git('config', 'commit.gpgSign', 'false');

  const write = (path: string, data: string) => writeFileSync(join(cwd, path), data);
  mkdirSync(join(cwd, 'layouts'));
  mkdirSync(join(cwd, 'static'));
  write('hugo.toml', 'disableKinds = ["taxonomy", "term", "rss", "sitemap"]\n');
  write('layouts/home.html', '<!doctype html><html><head><title>Test</title><link rel="stylesheet" href="/site.css"></head><body><h1>Test</h1></body></html>');

  const commit = () => spawnSync('git', ['commit', '--quiet', '-m', 'Update site'], { cwd, encoding: 'utf8' });
  return { write, git, commit };
}

test('blocks an oversized staged stylesheet even if the worktree version fits', t => {
  const { write, git, commit } = setup(t);
  write(stylesheet, largeCss);
  git('add', '.');
  write(stylesheet, '.post{color:inherit}');

  const result = commit();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Initial page weight is \d+ bytes; limit is 230000/);
  assert.equal(git('show', `:${stylesheet}`).toString(), largeCss);
});

test('budgets the mobile source and leaves the desktop image available', t => {
  const { write, git, commit } = setup(t);
  write(stylesheet, '.post{color:inherit}');
  write('layouts/home.html', '<!doctype html><html><head><title>Test</title><link rel="stylesheet" href="/site.css"></head><body><img src="/wide.svg" srcset="/mobile.svg 840w, /wide.svg 1800w" sizes="100vw" alt="A blue square"></body></html>');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="blue"/></svg>';
  write('static/mobile.svg', svg);
  const wide = svg.replace('</svg>', `<!--${'desktop'.repeat(20_000)}--></svg>`);
  write('static/wide.svg', wide);
  git('add', '.');
  write(stylesheet, largeCss);

  const result = commit();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git('show', 'HEAD:static/wide.svg').toString(), wide);
});
