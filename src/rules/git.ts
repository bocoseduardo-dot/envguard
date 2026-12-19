import { createFinding } from '../core/finding.ts';
import type { Finding, Location, ScanResult } from '../core/types.ts';
import type { LocalEnvState } from '../sources/worktree.ts';

function fileStart(path: string): Location {
  return { path, start: { line: 1, column: 1 }, end: { line: 1, column: 1 } };
}

export function gitFindings(
  localEnv: ReadonlyMap<string, LocalEnvState>,
  mode: ScanResult['mode'],
): Finding[] {
  const findings: Finding[] = [];
  for (const [path, state] of localEnv) {
    if (state.tracked) {
      findings.push(
        createFinding({
          ruleId: 'git/env-tracked',
          message: `${path} is tracked by git`,
          location: fileStart(path),
        }),
      );
    } else if (!state.ignored && mode === 'worktree') {
      findings.push(
        createFinding({
          ruleId: 'git/env-not-ignored',
          message: `${path} is not ignored by git`,
          location: fileStart(path),
        }),
      );
    }
  }
  return findings;
}
