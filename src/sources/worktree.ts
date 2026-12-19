import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { join } from 'node:path';
import { isIgnored } from '../config.ts';
import { stripBom } from '../core/text.ts';
import type { Config, SourceFile } from '../core/types.ts';
import { classifyEnvFile, readRootNames, selectExampleFile } from '../env/discover.ts';
import { getRepoPrefix, isGitIgnored, listIndexFiles, listWorktreeFiles } from './git.ts';

export const MAX_FILE_BYTES = 1024 * 1024;

const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
]);

export interface LocalEnvState {
  tracked: boolean;
  ignored: boolean;
}

export interface SourceSet {
  repoPrefix: string;
  /** The files to analyze. */
  files: SourceFile[];
  /** With --staged it may not be part of `files`. */
  example: SourceFile | null;
  /** Local env files at the root of cwd. */
  localEnv: Map<string, LocalEnvState>;
  filesSkipped: number;
}

/** Null for binary content. */
export function decodeText(content: Buffer): string | null {
  if (content.subarray(0, 8192).includes(0)) return null;
  return stripBom(content.toString('utf8'));
}

/** 'skipped' for large, binary or unreadable files; null when there is no regular file. */
function readSource(absolute: string): string | 'skipped' | null {
  let size: number;
  try {
    const stats = lstatSync(absolute);
    if (!stats.isFile()) return null;
    size = stats.size;
  } catch {
    return null;
  }
  if (size > MAX_FILE_BYTES) return 'skipped';
  try {
    const text = decodeText(readFileSync(absolute));
    return text === null ? 'skipped' : text;
  } catch {
    return 'skipped';
  }
}

function walkDirectory(cwd: string, directory: string, out: string[]): void {
  let entries: Dirent[];
  try {
    entries = readdirSync(join(cwd, directory), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = directory === '' ? entry.name : `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) walkDirectory(cwd, path, out);
    } else if (entry.isFile()) {
      out.push(path);
    }
  }
}

export function collectWorktree(cwd: string, config: Config): SourceSet {
  const repoPrefix = getRepoPrefix(cwd);
  const hasGit = repoPrefix !== null;
  const paths = new Set<string>();
  if (hasGit) {
    for (const path of listWorktreeFiles(cwd)) paths.add(path);
  } else {
    const found: string[] = [];
    walkDirectory(cwd, '', found);
    for (const path of found) paths.add(path);
  }

  // Env files matter even when git ignores them.
  const rootNames = readRootNames(cwd);
  for (const name of rootNames) {
    if (classifyEnvFile(name) !== null) paths.add(name);
  }
  const examplePath = selectExampleFile(rootNames, config.exampleFile);
  if (examplePath !== null) paths.add(examplePath);

  const files: SourceFile[] = [];
  let filesSkipped = 0;
  for (const path of [...paths].sort()) {
    if (path !== examplePath && isIgnored(path, config.ignore)) continue;
    const text = readSource(join(cwd, path));
    if (text === 'skipped') filesSkipped += 1;
    else if (text !== null) files.push({ path, text });
  }

  const tracked = hasGit ? listIndexFiles(cwd) : new Set<string>();
  const localEnv = new Map<string, LocalEnvState>();
  const loaded = new Set(files.map((file) => file.path));
  for (const name of rootNames) {
    if (name === examplePath || classifyEnvFile(name) !== 'local' || !loaded.has(name)) continue;
    const isTracked = tracked.has(name);
    // Without git there is no way to commit the file, so it counts as ignored.
    const ignored = hasGit ? !isTracked && isGitIgnored(cwd, name) : true;
    localEnv.set(name, { tracked: isTracked, ignored });
  }

  return {
    repoPrefix: repoPrefix ?? '',
    files,
    example: files.find((file) => file.path === examplePath) ?? null,
    localEnv,
    filesSkipped,
  };
}
