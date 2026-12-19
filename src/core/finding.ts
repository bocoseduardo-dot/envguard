import { createHash } from 'node:crypto';
import { redactSecrets } from '../secrets/rules.ts';
import { getRuleMeta, resolveRuleSetting } from './catalog.ts';
import type { Confidence, Finding, Location, RuleId, RuleSetting, Severity } from './types.ts';

const MAX_RELATED = 10;

export interface FindingDraft {
  ruleId: RuleId;
  message: string;
  location: Location;
  severity?: Severity;
  confidence?: Confidence;
  key?: string;
  related?: readonly Location[];
}

/**
 * The only way to build a Finding. Messages and keys are redacted here.
 * The fingerprint is filled in by finalizeFindings().
 */
export function createFinding(draft: FindingDraft): Finding {
  const finding: Finding = {
    ruleId: draft.ruleId,
    severity: draft.severity ?? getRuleMeta(draft.ruleId).defaultSeverity,
    confidence: draft.confidence ?? 'high',
    message: redactSecrets(draft.message),
    location: draft.location,
    fingerprint: '',
  };
  if (draft.key !== undefined) finding.key = redactSecrets(draft.key);
  if (draft.related !== undefined && draft.related.length > 0) {
    finding.related = draft.related.slice(0, MAX_RELATED);
  }
  return finding;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareFindings(a: Finding, b: Finding): number {
  return (
    compareText(a.location.path, b.location.path) ||
    a.location.start.line - b.location.start.line ||
    a.location.start.column - b.location.start.column ||
    compareText(a.ruleId, b.ruleId) ||
    compareText(a.key ?? '', b.key ?? '')
  );
}

/** Applies config overrides, sorts, and assigns stable fingerprints. */
export function finalizeFindings(
  findings: readonly Finding[],
  overrides: Partial<Record<RuleId, RuleSetting>>,
): Finding[] {
  const enabled: Finding[] = [];
  for (const finding of findings) {
    const setting = resolveRuleSetting(finding.ruleId, overrides);
    if (setting !== 'off') enabled.push({ ...finding, severity: setting });
  }
  enabled.sort(compareFindings);

  const occurrences = new Map<string, number>();
  for (const finding of enabled) {
    const identity = [finding.ruleId, finding.location.path, finding.key ?? ''].join('\0');
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    finding.fingerprint = createHash('sha256')
      .update([identity, String(occurrence)].join('\0'))
      .digest('hex')
      .slice(0, 16);
  }
  return enabled;
}

export function countBySeverity(findings: readonly Finding[]): { errors: number; warnings: number } {
  let errors = 0;
  for (const finding of findings) {
    if (finding.severity === 'error') errors += 1;
  }
  return { errors, warnings: findings.length - errors };
}

/** True when the findings must produce exit code 1. */
export function hasBlockingFindings(findings: readonly Finding[], strict: boolean): boolean {
  return findings.some(
    (finding) => finding.severity === 'error' || (strict && finding.confidence === 'high'),
  );
}
