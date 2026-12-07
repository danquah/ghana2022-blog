import { execFileSync } from 'node:child_process';
import { chmodSync, closeSync, lstatSync, mkdtempSync, openSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';

const limit = 2000;
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' });

function magick(...args: string[]) {
  try {
    return execFileSync('magick', args, { encoding: 'utf8' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Install ImageMagick 7 (magick) to commit photos.');
    }
    throw error;
  }
}

function resizePhoto(path: string, mode: string, oid: string, input: string) {
  const fd = openSync(input, 'w');
  try {
    execFileSync('git', ['cat-file', 'blob', oid], { stdio: ['ignore', fd, 'pipe'] });
  } finally {
    closeSync(fd);
  }

  const frames = magick('identify', '-ping', '-format', '%w %h\n', input).trim().split('\n');
  if (!frames.some(frame => frame.split(' ').some(value => Number(value) > limit))) return;
  if (frames.length !== 1) throw new Error(`Resize this multi-frame image before staging: ${path}`);

  const indexArgs = ['rev-parse', '--path-format=absolute', '--git-path', 'index'];
  const env = { ...process.env };
  delete env.GIT_INDEX_FILE;
  if (git(...indexArgs) !== execFileSync('git', indexArgs, { encoding: 'utf8', env })) {
    throw new Error(`Stage ${path} with git add, then run git commit without paths or -a.`);
  }

  const ext = extname(path).toLowerCase();
  const work = mkdtempSync(join(dirname(path), '.resize-photo-'));
  try {
    const output = join(work, `photo${ext}`);
    const quality = ext === '.png' ? [] : ['-quality', '90'];
    magick(input, '-auto-orient', '-resize', `${limit}x${limit}>`, ...quality, output);

    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file?.isFile() || git('hash-object', '--no-filters', '--', path).trim() !== oid) {
      throw new Error(`Unstaged changes in ${path}. Stage the intended photo before committing.`);
    }

    chmodSync(output, file.mode & 0o777);
    const resized = git('hash-object', '-w', '--', output).trim();
    renameSync(output, path);
    git('update-index', '--cacheinfo', `${mode},${resized},${path}`);
    console.log(`Resized ${path} to fit ${limit} × ${limit} pixels.`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main() {
  const entries = git('diff', '--cached', '--raw', '--no-renames', '--no-abbrev', '--diff-filter=AMT', '-z',
    '--', 'content/', 'assets/images/').split('\0');
  let scratch: string | undefined;
  try {
    for (let i = 0; i + 1 < entries.length; i += 2) {
      const path = entries[i + 1];
      const [, mode, , oid] = entries[i].split(' ');
      if (!mode.startsWith('100') || !/\.(jpe?g|png|webp)$/i.test(path)) continue;

      scratch ??= mkdtempSync(join(tmpdir(), 'ghana-photos-'));
      resizePhoto(path, mode, oid, join(scratch, 'staged'));
    }
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
