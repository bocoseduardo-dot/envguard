import { execFileSync } from 'node:child_process';

const DEFAULT_BUFFER = 256 * 1024 * 1024;

/** No shell, and the environment is inherited so that GIT_INDEX_FILE is respected. */
function git(cwd: string, args: readonly string[], maxBuffer = DEFAULT_BUFFER): Buffer {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: process.env,
    maxBuffer,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

function splitNul(output: Buffer): string[] {
  return output.toString('utf8').split('\0').filter((item) => item !== '');
}

/** The path of cwd inside the repository, or null outside a work tree. */
export function getRepoPrefix(cwd: string): string | null {
  try {
    const output = git(cwd, ['rev-parse', '--is-inside-work-tree', '--show-prefix']);
    const [inside, prefix = ''] = output.toString('utf8').split('\n');
    return inside === 'true' ? prefix : null;
  } catch {
    return null;
  }
}

/** Tracked and untracked files under cwd that are not ignored. */
export function listWorktreeFiles(cwd: string): string[] {
  const output = git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(splitNul(output))];
}

/** Regular files in the index under cwd. Symlinks and submodules are left out. */
export function listIndexFiles(cwd: string): Set<string> {
  const result = new Set<string>();
  for (const record of splitNul(git(cwd, ['ls-files', '-z', '--stage']))) {
    const tab = record.indexOf('\t');
    if (tab !== -1 && record.startsWith('100')) result.add(record.slice(tab + 1));
  }
  return result;
}

export function isGitIgnored(cwd: string, path: string): boolean {
  try {
    git(cwd, ['check-ignore', '-q', '--', `./${path}`]);
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
}

/** Added, copied, modified or type-changed files. Works before the first commit. */
export function listStagedFiles(cwd: string): string[] {
  return splitNul(
    git(cwd, [
      'diff',
      '--cached',
      '--name-only',
      '-z',
      '--relative',
      '--no-renames',
      '--diff-filter=ACMT',
    ]),
  );
}

/** The content in the index, or null when it is larger than maxBytes. */
export function readIndexFile(cwd: string, path: string, maxBytes: number): Buffer | null {
  try {
    return git(cwd, ['show', `:./${path}`], maxBytes);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOBUFS') return null;
    throw error;
  }
}

/** Line numbers, in the index version, that the staged change adds. */
export function readAddedLines(cwd: string, path: string): Set<number> {
  const diff = git(cwd, [
    '--literal-pathspecs',
    'diff',
    '--cached',
    '-U0',
    '--inter-hunk-context=0',
    '--text',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--relative',
    '--',
    path,
  ]).toString('utf8');

  const lines = new Set<number>();
  for (const hunk of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    for (let line = start; line < start + count; line += 1) lines.add(line);
  }
  return lines;
}
