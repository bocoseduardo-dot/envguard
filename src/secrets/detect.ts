import { getRuleMeta, secretRuleId, SECRET_NAMES } from '../core/catalog.ts';
import type { SecretName } from '../core/catalog.ts';
import { createFinding } from '../core/finding.ts';
import { createLineIndex } from '../core/text.ts';
import type { EnvEntry, Finding, SourceFile } from '../core/types.ts';
import { classifyEnvFile, isEnvLikePath } from '../env/discover.ts';
import { parseEnv } from '../env/parse.ts';
import { isAllowedValue, isIgnorableUrlCredential } from './allowlist.ts';
import { isHex, shannonEntropy } from './entropy.ts';
import { PROVIDER_RULES, SECRET_NAME_HINT } from './rules.ts';

export interface DetectOptions {
  publicPrefixes: readonly string[];
  /** For ignored local env files, where only public exposure matters. */
  publicPrefixOnly?: boolean;
}

interface Match {
  name: SecretName;
  start: number;
  end: number;
  key?: string;
}

const MAX_LINE = 2000;
const LOCKFILES: ReadonlySet<string> = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
  'Cargo.lock',
  'poetry.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
]);
const UNQUOTED_CONFIG = /\.(?:ya?ml|ini|properties|cfg|conf)$/i;

// The lookbehind makes matches start only at the beginning of a name, which keeps this linear.
// The optional quote and bracket cover `obj['name'] = "..."`.
const QUOTED_ASSIGNMENT =
  /(?<![\w.-])([\w.-]{1,100})["']?\]?[ \t]{0,20}(?::[ \t]{0,20}string[ \t]{0,20})?(?::=|=>|[:=])[ \t]{0,20}(?:"([^"\n]{16,200})"|'([^'\n]{16,200})'|`([^`\n]{16,200})`)/dg;
const UNQUOTED_ASSIGNMENT =
  /^[ \t]{0,100}(?:-[ \t]{1,20})?([\w.-]{1,100})[ \t]{0,20}[:=][ \t]{0,20}([^\s"'`#]{16,200})[ \t]{0,100}(?:#.*)?$/dg;

export function isSecretScannable(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return !LOCKFILES.has(name) && !name.endsWith('.min.js') && !name.endsWith('.map');
}

function looksRandom(value: string): boolean {
  if (value.length < 16 || value.length > 200) return false;
  if (/\s/.test(value) || !/[A-Za-z]/.test(value) || !/\d/.test(value)) return false;
  // URLs are covered by url-credentials.
  if (/^[a-z][a-z0-9+.-]{1,20}:\/\//i.test(value)) return false;
  return shannonEntropy(value) >= (isHex(value) ? 3.0 : 3.5) && !isAllowedValue(value);
}

function providerMatches(text: string): Match[] {
  const matches: Match[] = [];
  for (const rule of PROVIDER_RULES) {
    if (!rule.keywords.some((keyword) => text.includes(keyword))) continue;
    if (rule.context !== undefined && !rule.context.test(text)) continue;
    for (const found of text.matchAll(rule.pattern)) {
      if (rule.name === 'url-credentials') {
        const [, user = '', password = '', host = ''] = found;
        if (isAllowedValue(password) || isIgnorableUrlCredential(user, password, host)) continue;
      } else if (rule.name !== 'private-key' && isAllowedValue(found[0])) {
        continue;
      }
      matches.push({ name: rule.name, start: found.index, end: found.index + found[0].length });
    }
  }
  return matches;
}

function isExposedPublicly(entry: EnvEntry, prefixes: readonly string[]): boolean {
  if (!prefixes.some((prefix) => entry.key.startsWith(prefix))) return false;
  // Google API keys are public by design in web apps, for example with Firebase.
  const hasProvider = providerMatches(entry.value).some((match) => match.name !== 'google-api-key');
  if (hasProvider) return true;
  return (
    /SECRET|PASSWORD|PRIVATE_KEY/i.test(entry.key) &&
    entry.value.length >= 8 &&
    !/^(?:true|false|\d+)$/i.test(entry.value) &&
    !isAllowedValue(entry.value)
  );
}

function envMatches(file: SourceFile, options: DetectOptions): Match[] {
  const matches: Match[] = [];
  const document = parseEnv(file.text, file.path, classifyEnvFile(file.path) ?? 'local');
  for (const entry of document.entries) {
    const range = { start: entry.valueStart, end: entry.valueEnd, key: entry.key };
    if (isExposedPublicly(entry, options.publicPrefixes)) {
      matches.push({ name: 'public-prefix', ...range });
    } else if (SECRET_NAME_HINT.test(entry.key) && looksRandom(entry.value)) {
      matches.push({ name: 'generic', ...range });
    }
  }
  return matches;
}

function assignmentMatches(file: SourceFile): Match[] {
  const patterns = UNQUOTED_CONFIG.test(file.path)
    ? [QUOTED_ASSIGNMENT, UNQUOTED_ASSIGNMENT]
    : [QUOTED_ASSIGNMENT];
  const matches: Match[] = [];
  let offset = 0;
  for (const rawLine of file.text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.length <= MAX_LINE && SECRET_NAME_HINT.test(line)) {
      for (const pattern of patterns) {
        for (const found of line.matchAll(pattern)) {
          const key = found[1];
          const range = found.indices?.[2] ?? found.indices?.[3] ?? found.indices?.[4];
          if (key === undefined || range === undefined || !SECRET_NAME_HINT.test(key)) continue;
          if (!looksRandom(line.slice(range[0], range[1]))) continue;
          matches.push({ name: 'generic', start: offset + range[0], end: offset + range[1], key });
        }
      }
    }
    offset += rawLine.length + 1;
  }
  return matches;
}

/** public-prefix first, then providers in table order, then generic. */
function priority(name: SecretName): number {
  return name === 'public-prefix' ? -1 : SECRET_NAMES.indexOf(name);
}

/** Keeps the highest priority match of every group of overlapping ones. */
function resolveOverlaps(matches: readonly Match[]): Match[] {
  const ordered = [...matches].sort(
    (a, b) => priority(a.name) - priority(b.name) || a.start - b.start,
  );
  const accepted: Match[] = []; // Sorted by start and free of overlaps.
  for (const match of ordered) {
    let low = 0;
    let high = accepted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (accepted[middle]!.start < match.start) low = middle + 1;
      else high = middle;
    }
    const previous = accepted[low - 1];
    const next = accepted[low];
    if (previous !== undefined && previous.end > match.start) continue;
    if (next !== undefined && next.start < match.end) continue;
    accepted.splice(low, 0, match);
  }
  return accepted;
}

function findMatches(file: SourceFile, options: DetectOptions): Match[] {
  const isEnv = isEnvLikePath(file.path);
  // Public exposure only comes from env entries, so the other detectors are not needed.
  if (options.publicPrefixOnly === true) {
    return isEnv
      ? envMatches(file, options).filter((match) => match.name === 'public-prefix')
      : [];
  }
  const contextual = isEnv ? envMatches(file, options) : assignmentMatches(file);
  return resolveOverlaps([...providerMatches(file.text), ...contextual]);
}

export function detectSecrets(file: SourceFile, options: DetectOptions): Finding[] {
  if (!isSecretScannable(file.path)) return [];

  const matches = findMatches(file, options);
  if (matches.length === 0) return [];

  const index = createLineIndex(file.text);
  return matches.map((match) => {
    const ruleId = secretRuleId(match.name);
    const title = getRuleMeta(ruleId).title;
    const subject = match.key === undefined ? '' : ` in "${match.key}"`;
    return createFinding({
      ruleId,
      message: `${title}${subject}`,
      location: index.location(file.path, match.start, match.end),
      ...(match.key === undefined ? {} : { key: match.key }),
    });
  });
}
