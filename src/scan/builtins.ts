import type { CodeReference } from '../core/types.ts';

/** Variables set by the OS, Node or CI. Exact names, so app secrets are never hidden. */
const BUILTIN_NAMES: ReadonlySet<string> = new Set([
  'NODE_ENV',
  'NODE_OPTIONS',
  'NODE_PATH',
  'NODE_DEBUG',
  'NODE_EXTRA_CA_CERTS',
  'NODE_NO_WARNINGS',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_V8_COVERAGE',
  'NODE_DISABLE_COLORS',
  'UV_THREADPOOL_SIZE',
  'NO_COLOR',
  'FORCE_COLOR',
  'TERM',
  'COLORTERM',
  'SHELL',
  'USER',
  'USERNAME',
  'LOGNAME',
  'HOME',
  'PATH',
  'PWD',
  'OLDPWD',
  'LANG',
  'LC_ALL',
  'TZ',
  'TMPDIR',
  'TMP',
  'TEMP',
  'HOSTNAME',
  'EDITOR',
  'VISUAL',
  'PAGER',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'COMSPEC',
  'SYSTEMROOT',
  'PATHEXT',
  'PROGRAMFILES',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'CI',
  'GITHUB_ACTIONS',
  'GITHUB_SHA',
  'GITHUB_REF',
  'GITHUB_REF_NAME',
  'GITHUB_REPOSITORY',
  'GITHUB_WORKSPACE',
  'GITHUB_RUN_ID',
  'GITHUB_OUTPUT',
  'GITHUB_ENV',
  'GITHUB_STEP_SUMMARY',
  'GITHUB_EVENT_NAME',
  'GITHUB_EVENT_PATH',
  'RUNNER_OS',
  'RUNNER_TEMP',
  'VERCEL',
  'VERCEL_ENV',
  'VERCEL_URL',
  'NETLIFY',
]);

const IMPORT_META_BUILTINS: ReadonlySet<string> = new Set([
  'MODE',
  'DEV',
  'PROD',
  'SSR',
  'BASE_URL',
]);

export function isBuiltinVariable(name: string, source: CodeReference['source']): boolean {
  if (BUILTIN_NAMES.has(name) || name.startsWith('npm_')) return true;
  return source === 'import.meta.env' && IMPORT_META_BUILTINS.has(name);
}

/** Patterns are exact names, or prefixes ending in '*'. */
export function matchesVariablePattern(name: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) =>
    pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
  );
}
