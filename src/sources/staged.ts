import { isIgnored } from '../config.ts';
import type { Config, SourceFile } from '../core/types.ts';
import { classifyEnvFile, selectExampleFile } from '../env/discover.ts';
import { UsageError } from '../errors.ts';
import {
  getRepoPrefix,
  listIndexFiles,
  listStagedFiles,
  readAddedLines,
  readIndexFile,
} from './git.ts';
import { decodeText, MAX_FILE_BYTES } from './worktree.ts';
import type { LocalEnvState, SourceSet } from './worktree.ts';

export function collectStaged(cwd: string, config: Config): SourceSet {
  const repoPrefix = getRepoPrefix(cwd);
  if (repoPrefix === null) throw new UsageError('--staged requires a git repository.');

  const index = listIndexFiles(cwd);
  const rootNames = [...index].filter((path) => !path.includes('/')).sort();
  const examplePath = selectExampleFile(rootNames, config.exampleFile);

  let filesSkipped = 0;
  const read = (path: string): string | null => {
    const content = readIndexFile(cwd, path, MAX_FILE_BYTES);
    const text = content === null ? null : decodeText(content);
    if (text === null) filesSkipped += 1;
    return text;
  };

  const files: SourceFile[] = [];
  const localEnv = new Map<string, LocalEnvState>();
  for (const path of listStagedFiles(cwd).sort()) {
    if (!index.has(path)) continue;
    if (path !== examplePath && isIgnored(path, config.ignore)) continue;
    const text = read(path);
    if (text === null) continue;
    files.push({ path, text, addedLines: readAddedLines(cwd, path) });
    if (path !== examplePath && !path.includes('/') && classifyEnvFile(path) === 'local') {
      localEnv.set(path, { tracked: true, ignored: false });
    }
  }

  // The example file comes from the index even when this commit does not touch it.
  let example = files.find((file) => file.path === examplePath) ?? null;
  if (example === null && examplePath !== null && index.has(examplePath)) {
    const text = read(examplePath);
    if (text !== null) example = { path: examplePath, text };
  }

  return { repoPrefix, files, example, localEnv, filesSkipped };
}
