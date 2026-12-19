import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Config } from '../core/types.ts';
import { classifyEnvFile } from '../env/discover.ts';
import { parseEnv } from '../env/parse.ts';
import { UsageError } from '../errors.ts';
import { isBuiltinVariable, matchesVariablePattern } from '../scan/builtins.ts';
import { analyzeCode, isCodePath } from '../scan/references.ts';
import { redactSecrets } from '../secrets/rules.ts';
import { collectWorktree } from '../sources/worktree.ts';
import type { SourceSet } from '../sources/worktree.ts';

export interface GenerateOptions {
  cwd: string;
  config: Config;
  /** Relative to cwd. */
  output: string | undefined;
  stdout: boolean;
  update: boolean;
  force: boolean;
}

export interface GenerateResult {
  /** The written file, or null with --stdout. */
  path: string | null;
  content: string;
  /** Variables written by this run. */
  added: number;
}

/** Only names are collected: values and comments are never read into the output. */
function collectKeys(sources: SourceSet, config: Config): string[] {
  const keys = new Set<string>();

  for (const file of sources.files) {
    if (!isCodePath(file.path) || file.path.endsWith('.min.js')) continue;
    for (const reference of analyzeCode(file.path, file.text).references) {
      const { name, access, source, inTest } = reference;
      if (access !== 'read' || inTest || isBuiltinVariable(name, source)) continue;
      if (!matchesVariablePattern(name, config.ignoreVars)) keys.add(name);
    }
  }

  for (const file of sources.files) {
    if (!sources.localEnv.has(file.path)) continue;
    for (const { key } of parseEnv(file.text, file.path, 'local').entries) {
      if (!matchesVariablePattern(key, config.ignoreVars)) keys.add(key);
    }
  }

  if (sources.example !== null) {
    const { text, path } = sources.example;
    for (const { key } of parseEnv(text, path, 'example').entries) keys.add(key);
  }

  // A name read from code could itself be a pasted secret.
  return [...keys].filter((key) => redactSecrets(key) === key).sort();
}

function render(keys: readonly string[], newline: string): string {
  return keys.map((key) => `${key}=${newline}`).join('');
}

/** Appends the missing keys and leaves the existing content untouched. */
function appendMissing(existing: string, keys: readonly string[]): { content: string; added: number } {
  const present = new Set(parseEnv(existing, '.env.example', 'example').entries.map((e) => e.key));
  const missing = keys.filter((key) => !present.has(key));
  if (missing.length === 0) return { content: existing, added: 0 };
  const newline = existing.includes('\r\n') ? '\r\n' : '\n';
  const separator = existing === '' || existing.endsWith('\n') ? '' : newline;
  return { content: `${existing}${separator}${render(missing, newline)}`, added: missing.length };
}

function statIfPresent(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function generateExample(options: GenerateOptions): GenerateResult {
  const { cwd, config, update, force } = options;
  const sources = collectWorktree(cwd, config);
  const keys = collectKeys(sources, config);

  const target = options.output ?? config.exampleFile ?? sources.example?.path ?? '.env.example';
  const absolute = resolve(cwd, target);
  const stats = statIfPresent(absolute);

  if (options.stdout) {
    const result =
      update && stats?.isFile()
        ? appendMissing(readFileSync(absolute, 'utf8'), keys)
        : { content: render(keys, '\n'), added: keys.length };
    return { path: null, ...result };
  }

  if (classifyEnvFile(target) === 'local') {
    throw new UsageError(`Refusing to write ${target}: it is a local env file.`);
  }
  if (stats !== null) {
    // Writing through a symlink could overwrite a file with real values.
    if (!stats.isFile()) throw new UsageError(`Not a regular file: ${target}`);
    if (!update && !force) {
      throw new UsageError(`${target} already exists. Use --update or --force.`);
    }
  }

  const result =
    update && stats !== null
      ? appendMissing(readFileSync(absolute, 'utf8'), keys)
      : { content: render(keys, '\n'), added: keys.length };

  mkdirSync(dirname(absolute), { recursive: true });
  // 'wx' fails if the file appeared after the check above.
  writeFileSync(absolute, result.content, { flag: stats === null ? 'wx' : 'w' });
  return { path: target, ...result };
}
