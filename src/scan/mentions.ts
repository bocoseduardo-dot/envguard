import { isEnvLikePath } from '../env/discover.ts';

// JavaScript is analyzed by AST, and Markdown only documents variables.
const NOT_A_MENTION = /\.(?:[cm]?[jt]sx?|md|mdx|markdown)$/i;
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;
const STANDARD_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isMentionSource(path: string): boolean {
  return !NOT_A_MENTION.test(path) && !isEnvLikePath(path);
}

/** Adds to `found` every key that appears in `text` as a whole word. */
export function collectMentions(
  text: string,
  keys: ReadonlySet<string>,
  found: Set<string>,
): void {
  if (keys.size === 0) return;
  for (const match of text.matchAll(IDENTIFIER)) {
    if (keys.has(match[0])) found.add(match[0]);
  }
  // Keys with '.' or '-' are not identifiers.
  for (const key of keys) {
    if (!STANDARD_KEY.test(key) && text.includes(key)) found.add(key);
  }
}
