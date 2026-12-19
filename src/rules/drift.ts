import { createFinding } from '../core/finding.ts';
import type { CodeReference, Config, EnvDocument, Finding } from '../core/types.ts';
import { effectiveEntries } from '../env/parse.ts';
import { isBuiltinVariable, matchesVariablePattern } from '../scan/builtins.ts';

export interface DriftInput {
  config: Config;
  /** With --staged, only the references on added lines. */
  references: readonly CodeReference[];
  /** True when dynamic accesses or parse errors can hide a use. */
  uncertain: boolean;
  /** Keys named in files that are not analyzed as code. */
  mentions: ReadonlySet<string>;
  example: EnvDocument | null;
  /** Local env files at the root of cwd. */
  locals: readonly EnvDocument[];
  mode: 'worktree' | 'staged';
}

function compareReferences(a: CodeReference, b: CodeReference): number {
  const left = a.location.path;
  const right = b.location.path;
  if (left !== right) return left < right ? -1 : 1;
  return (
    a.location.start.line - b.location.start.line ||
    a.location.start.column - b.location.start.column
  );
}

/** Reads outside tests that need documentation, grouped by variable. */
function requiredReads(input: DriftInput): Map<string, CodeReference[]> {
  const result = new Map<string, CodeReference[]>();
  for (const reference of [...input.references].sort(compareReferences)) {
    const { name, access, source, inTest } = reference;
    if (access !== 'read' || inTest || isBuiltinVariable(name, source)) continue;
    if (matchesVariablePattern(name, input.config.ignoreVars)) continue;
    const group = result.get(name);
    if (group === undefined) result.set(name, [reference]);
    else group.push(reference);
  }
  return result;
}

function undocumentedFindings(input: DriftInput): Finding[] {
  const reads = requiredReads(input);
  const { example } = input;

  if (example === null) {
    const all = [...reads.values()].flat().sort(compareReferences);
    const first = all[0];
    if (first === undefined) return [];
    const count = reads.size === 1 ? '1 variable is' : `${reads.size} variables are`;
    return [
      createFinding({
        ruleId: 'drift/missing-example',
        message: `No example env file found, but ${count} read by the code`,
        location: first.location,
        related: all.slice(1).map((reference) => reference.location),
      }),
    ];
  }

  const documented = effectiveEntries(example);
  const findings: Finding[] = [];
  for (const [name, references] of reads) {
    const first = references[0];
    if (documented.has(name) || first === undefined) continue;
    findings.push(
      createFinding({
        ruleId: 'drift/undocumented',
        message: `"${name}" is used in code but missing from ${example.path}`,
        location: first.location,
        key: name,
        related: references.slice(1).map((reference) => reference.location),
      }),
    );
  }
  return findings;
}

export function driftFindings(input: DriftInput): Finding[] {
  const findings = undocumentedFindings(input);
  const { example, locals, config } = input;
  // The other rules compare the whole project, which a staged change does not show.
  if (input.mode === 'staged' || example === null) return findings;

  const skipped = (name: string): boolean =>
    matchesVariablePattern(name, config.ignoreVars) || isBuiltinVariable(name, 'process.env');
  const used = new Set(input.references.map((reference) => reference.name));
  const documented = effectiveEntries(example);

  for (const [key, entry] of documented) {
    if (used.has(key) || input.mentions.has(key) || skipped(key)) continue;
    findings.push(
      createFinding({
        ruleId: 'drift/unused',
        message: `"${key}" is documented but never used`,
        location: entry.location,
        confidence: input.uncertain ? 'low' : 'high',
        key,
      }),
    );
  }

  const mainLocals = locals.filter(
    (document) => document.path === '.env' || document.path === '.env.local',
  );
  if (mainLocals.length > 0) {
    const defined = new Set(
      mainLocals.flatMap((document) => document.entries.map((entry) => entry.key)),
    );
    for (const [key, entry] of documented) {
      if (defined.has(key) || skipped(key)) continue;
      findings.push(
        createFinding({
          ruleId: 'drift/missing-local',
          message: `"${key}" is documented but not defined in your local env file`,
          location: entry.location,
          key,
        }),
      );
    }
  }

  const reported = new Set<string>();
  for (const document of locals) {
    for (const [key, entry] of effectiveEntries(document)) {
      if (documented.has(key) || used.has(key) || reported.has(key) || skipped(key)) continue;
      reported.add(key);
      findings.push(
        createFinding({
          ruleId: 'drift/undocumented-local',
          message: `"${key}" is defined locally but missing from ${example.path}`,
          location: entry.location,
          key,
        }),
      );
    }
  }

  return findings;
}
