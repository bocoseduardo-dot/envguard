import { readFileSync } from 'node:fs';
import { isAbsolute, posix, resolve } from 'node:path';
import { isRuleId } from './core/catalog.ts';
import { stripBom, toPosixPath } from './core/text.ts';
import type { Config, RuleId, RuleSetting } from './core/types.ts';
import { UsageError } from './errors.ts';

export const CONFIG_FILE = 'envguard.config.json';

const DEFAULT_PUBLIC_PREFIXES = [
  'NEXT_PUBLIC_',
  'VITE_',
  'REACT_APP_',
  'PUBLIC_',
  'NUXT_PUBLIC_',
  'EXPO_PUBLIC_',
  'GATSBY_',
];

const KNOWN_KEYS: ReadonlySet<string> = new Set([
  '$schema',
  'exampleFile',
  'ignore',
  'ignoreVars',
  'publicPrefixes',
  'rules',
]);

export function defaultConfig(): Config {
  return {
    exampleFile: null,
    ignore: [],
    ignoreVars: [],
    publicPrefixes: [...DEFAULT_PUBLIC_PREFIXES],
    rules: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, key: string): string[] {
  if (!Array.isArray(value) || !value.every((item): item is string => typeof item === 'string')) {
    throw new UsageError(`Invalid config: "${key}" must be an array of strings.`);
  }
  return value;
}

function examplePath(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value === '') {
    throw new UsageError('Invalid config: "exampleFile" must be a string or null.');
  }
  const normalized = posix.normalize(toPosixPath(value));
  if (isAbsolute(value) || normalized === '..' || normalized.startsWith('../')) {
    throw new UsageError('Invalid config: "exampleFile" must be a path inside the project.');
  }
  return normalized;
}

function ruleSettings(value: unknown): Partial<Record<RuleId, RuleSetting>> {
  if (!isRecord(value)) throw new UsageError('Invalid config: "rules" must be an object.');
  const result: Partial<Record<RuleId, RuleSetting>> = {};
  for (const [id, setting] of Object.entries(value)) {
    if (!isRuleId(id)) throw new UsageError(`Invalid config: unknown rule "${id}".`);
    if (setting !== 'error' && setting !== 'warning' && setting !== 'off') {
      throw new UsageError(`Invalid config: rule "${id}" must be "error", "warning" or "off".`);
    }
    result[id] = setting;
  }
  return result;
}

export function parseConfig(text: string): Config {
  let data: unknown;
  try {
    data = JSON.parse(stripBom(text));
  } catch {
    // The parser message is dropped because it quotes the file content.
    throw new UsageError('Invalid config: not valid JSON.');
  }
  if (!isRecord(data)) throw new UsageError('Invalid config: expected a JSON object.');
  for (const key of Object.keys(data)) {
    if (!KNOWN_KEYS.has(key)) throw new UsageError(`Invalid config: unknown key "${key}".`);
  }

  const config = defaultConfig();
  if (data['exampleFile'] !== undefined) config.exampleFile = examplePath(data['exampleFile']);
  if (data['ignore'] !== undefined) config.ignore = stringList(data['ignore'], 'ignore');
  if (data['ignoreVars'] !== undefined) {
    config.ignoreVars = stringList(data['ignoreVars'], 'ignoreVars');
  }
  if (data['publicPrefixes'] !== undefined) {
    config.publicPrefixes = stringList(data['publicPrefixes'], 'publicPrefixes');
  }
  if (data['rules'] !== undefined) config.rules = ruleSettings(data['rules']);
  return config;
}

/** The default file is optional; a file passed with --config must exist. */
export function loadConfig(cwd: string, explicitPath?: string): Config {
  let text: string;
  try {
    text = readFileSync(resolve(cwd, explicitPath ?? CONFIG_FILE), 'utf8');
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    if (missing && explicitPath === undefined) return defaultConfig();
    throw new UsageError(`Cannot read config file: ${explicitPath ?? CONFIG_FILE}`);
  }
  return parseConfig(text);
}

// Glob wildcards skip dotfiles, so leading dots are masked on both sides.
function maskDots(value: string): string {
  return value.replace(/(^|\/)\./g, '$1\uE000');
}

// Windows separators are accepted on every platform, in paths and in patterns.
function forwardSlashes(value: string): string {
  return value.replaceAll('\\', '/');
}

export function isIgnored(path: string, patterns: readonly string[]): boolean {
  const target = maskDots(forwardSlashes(path));
  return patterns.some((pattern) => {
    const trimmed = forwardSlashes(pattern).replace(/^\.\//, '');
    const glob = trimmed.endsWith('/') ? `${trimmed}**` : trimmed;
    return posix.matchesGlob(target, maskDots(glob));
  });
}
