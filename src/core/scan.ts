import { statSync } from 'node:fs';
import { parseEnv, effectiveEntries } from '../env/parse.ts';
import { UsageError } from '../errors.ts';
import { driftFindings } from '../rules/drift.ts';
import { envFindings } from '../rules/env.ts';
import { gitFindings } from '../rules/git.ts';
import { secretFindings } from '../rules/secrets.ts';
import { collectMentions, isMentionSource } from '../scan/mentions.ts';
import { analyzeCode, isCodePath } from '../scan/references.ts';
import { isSecretScannable } from '../secrets/detect.ts';
import { collectStaged } from '../sources/staged.ts';
import { collectWorktree } from '../sources/worktree.ts';
import { countBySeverity, createFinding, finalizeFindings } from './finding.ts';
import { applySuppressions, parseSuppressions } from './suppress.ts';
import type { Suppressions } from './suppress.ts';
import type { CodeReference, Config, EnvDocument, Finding, ScanResult } from './types.ts';

export interface ScanOptions {
  cwd: string;
  config: Config;
  staged: boolean;
}

function assertDirectory(cwd: string): void {
  try {
    if (statSync(cwd).isDirectory()) return;
  } catch {
    // Reported below.
  }
  throw new UsageError(`Not a directory: ${cwd}`);
}

export function scan(options: ScanOptions): ScanResult {
  const { cwd, config, staged } = options;
  assertDirectory(cwd);
  const mode: ScanResult['mode'] = staged ? 'staged' : 'worktree';
  const sources = staged ? collectStaged(cwd, config) : collectWorktree(cwd, config);
  const byPath = new Map(sources.files.map((file) => [file.path, file]));

  const touchesAddedLines = (path: string, from: number, to: number): boolean => {
    if (!staged) return true;
    const added = byPath.get(path)?.addedLines;
    if (added === undefined) return false;
    for (let line = from; line <= to; line += 1) {
      if (added.has(line)) return true;
    }
    return false;
  };

  const references: CodeReference[] = [];
  const parseErrors: Finding[] = [];
  const variables = new Set<string>();
  let dynamicAccesses = 0;
  for (const file of sources.files) {
    if (!isCodePath(file.path) || file.path.endsWith('.min.js')) continue;
    const analysis = analyzeCode(file.path, file.text);
    dynamicAccesses += analysis.dynamicAccesses.length;
    for (const reference of analysis.references) {
      if (reference.access === 'read') variables.add(reference.name);
      const { path, start, end } = reference.location;
      if (touchesAddedLines(path, start.line, end.line)) references.push(reference);
    }
    if (analysis.parseFailed) {
      parseErrors.push(
        createFinding({
          ruleId: 'code/parse-error',
          message: 'File could not be parsed; variables used in it may be missed',
          location: {
            path: file.path,
            start: { line: 1, column: 1 },
            end: { line: 1, column: 1 },
          },
        }),
      );
    }
  }

  const example: EnvDocument | null =
    sources.example === null
      ? null
      : parseEnv(sources.example.text, sources.example.path, 'example');
  const locals: EnvDocument[] = [];
  for (const path of sources.localEnv.keys()) {
    const file = byPath.get(path);
    if (file !== undefined) locals.push(parseEnv(file.text, path, 'local'));
  }

  const mentions = new Set<string>();
  if (!staged && example !== null) {
    const keys = new Set(effectiveEntries(example).keys());
    for (const file of sources.files) {
      if (isMentionSource(file.path) && isSecretScannable(file.path)) {
        collectMentions(file.text, keys, mentions);
      }
    }
  }

  const candidates: Finding[] = [
    ...parseErrors,
    ...envFindings(example === null ? locals : [example, ...locals]),
    ...driftFindings({
      config,
      references,
      uncertain: dynamicAccesses > 0 || parseErrors.length > 0,
      mentions,
      example,
      locals,
      mode,
    }),
    ...gitFindings(sources.localEnv, mode),
    ...secretFindings(sources.files, sources.localEnv, config),
  ];

  // git/env-tracked and code/parse-error are about the whole file, not about a line.
  const relevant = candidates.filter(
    (finding) =>
      finding.ruleId === 'git/env-tracked' ||
      finding.ruleId === 'code/parse-error' ||
      touchesAddedLines(
        finding.location.path,
        finding.location.start.line,
        finding.location.end.line,
      ),
  );

  const suppressions = new Map<string, Suppressions>();
  for (const path of new Set(relevant.map((finding) => finding.location.path))) {
    const file = byPath.get(path) ?? (sources.example?.path === path ? sources.example : undefined);
    if (file !== undefined) suppressions.set(path, parseSuppressions(file.text));
  }
  const { findings: kept, suppressed } = applySuppressions(relevant, suppressions);
  const findings = finalizeFindings(kept, config.rules);

  return {
    findings,
    mode,
    repoPrefix: sources.repoPrefix,
    stats: {
      filesScanned: sources.files.length,
      filesSkipped: sources.filesSkipped,
      variablesReferenced: variables.size,
      dynamicAccesses,
      ...countBySeverity(findings),
      suppressed,
    },
  };
}
