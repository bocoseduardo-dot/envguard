import { readdirSync } from 'node:fs';
import { basename } from 'node:path';

/** In priority order. */
export const EXAMPLE_CANDIDATES = [
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
] as const;

const ENV_NAME = /^\.env(?:\.[\w-]+)*$/;
const EXAMPLE_SUFFIX = /\.(?:example|sample|template|dist)$/;
// Source files and dotenvx artifacts that only look like env files.
const NOT_ENV_SUFFIX = /\.(?:[cm]?[jt]sx?|json|vault|keys)$/;

export type EnvRole = 'example' | 'local';

export function classifyEnvFile(path: string): EnvRole | null {
  const name = basename(path);
  if (!ENV_NAME.test(name) || NOT_ENV_SUFFIX.test(name)) return null;
  return EXAMPLE_SUFFIX.test(name) ? 'example' : 'local';
}

/** Any file written in env syntax, such as `.env.production` or `docker.env`. */
export function isEnvLikePath(path: string): boolean {
  return classifyEnvFile(path) !== null || basename(path).endsWith('.env');
}

/**
 * The configured file is returned as is; the caller checks that it exists.
 * `rootNames` are the file names at the root of cwd.
 */
export function selectExampleFile(
  rootNames: readonly string[],
  configured: string | null,
): string | null {
  if (configured !== null) return configured;
  return EXAMPLE_CANDIDATES.find((candidate) => rootNames.includes(candidate)) ?? null;
}

export function selectLocalEnvFiles(
  rootNames: readonly string[],
  exampleFile: string | null,
): string[] {
  return rootNames
    .filter((name) => name !== exampleFile && classifyEnvFile(name) === 'local')
    .sort();
}

/** Regular files at the root of cwd. Symlinks are skipped. */
export function readRootNames(cwd: string): string[] {
  return readdirSync(cwd, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}
