import type { Finding } from './types.ts';

/** Line number to suppressed rule ids; null suppresses every rule. */
export type Suppressions = ReadonlyMap<number, readonly (string | null)[]>;

const DIRECTIVE =
  /(?:#|\/\/|\/\*|<!--|;|--)[ \t]*envguard-ignore(-next-line)?(?![\w-])(?:[ \t]+([a-z]+\/[a-z0-9-]+))?/g;

export function parseSuppressions(text: string): Suppressions {
  const result = new Map<number, (string | null)[]>();
  if (!text.includes('envguard-ignore')) return result;

  text.split('\n').forEach((line, index) => {
    for (const match of line.matchAll(DIRECTIVE)) {
      const target = index + (match[1] === undefined ? 1 : 2);
      const rules = result.get(target) ?? [];
      rules.push(match[2] ?? null);
      result.set(target, rules);
    }
  });
  return result;
}

export function isSuppressed(finding: Finding, suppressions: Suppressions): boolean {
  const rules = suppressions.get(finding.location.start.line);
  return rules !== undefined && rules.some((rule) => rule === null || rule === finding.ruleId);
}

export function applySuppressions(
  findings: readonly Finding[],
  byPath: ReadonlyMap<string, Suppressions>,
): { findings: Finding[]; suppressed: number } {
  const kept = findings.filter((finding) => {
    const suppressions = byPath.get(finding.location.path);
    return suppressions === undefined || !isSuppressed(finding, suppressions);
  });
  return { findings: kept, suppressed: findings.length - kept.length };
}
