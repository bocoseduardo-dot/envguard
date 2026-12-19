import { createFinding } from '../core/finding.ts';
import type { EnvDocument, EnvEntry, EnvIssue, Finding } from '../core/types.ts';

const ISSUE_MESSAGES: Record<EnvIssue['code'], string> = {
  'missing-equals': 'Line has no "=" and is not a valid assignment',
  'invalid-key': 'Invalid variable name',
  'unclosed-quote': 'Quoted value is never closed',
  'trailing-content': 'Unexpected text after the closing quote',
  'hash-without-space': '"#" without a preceding space is read differently by env loaders',
  backtick: 'Backtick quotes are not supported by every env loader',
  'colon-delimiter': '":" as delimiter is not supported by every env loader',
  'nonstandard-key': 'Names with "." or "-" are not supported by every env loader',
  interpolation: '"${...}" is expanded by some env loaders and kept literal by others',
};

function syntaxFindings(document: EnvDocument): Finding[] {
  return document.issues.map((issue) =>
    createFinding({
      ruleId: issue.kind === 'syntax' ? 'env/syntax' : 'env/portability',
      message:
        issue.key === undefined
          ? ISSUE_MESSAGES[issue.code]
          : `${ISSUE_MESSAGES[issue.code]} (in "${issue.key}")`,
      location: issue.location,
      ...(issue.key === undefined ? {} : { key: issue.key }),
    }),
  );
}

function duplicateFindings(document: EnvDocument): Finding[] {
  const byKey = new Map<string, EnvEntry[]>();
  for (const entry of document.entries) {
    const group = byKey.get(entry.key);
    if (group === undefined) byKey.set(entry.key, [entry]);
    else group.push(entry);
  }

  const findings: Finding[] = [];
  for (const [key, group] of byKey) {
    const last = group[group.length - 1];
    if (group.length < 2 || last === undefined) continue;
    findings.push(
      createFinding({
        ruleId: 'env/duplicate-key',
        message: `"${key}" is defined ${group.length} times; this definition wins`,
        location: last.location,
        key,
        related: group.slice(0, -1).map((entry) => entry.location),
      }),
    );
  }
  return findings;
}

export function envFindings(documents: readonly EnvDocument[]): Finding[] {
  return documents.flatMap((document) => [
    ...syntaxFindings(document),
    ...duplicateFindings(document),
  ]);
}
