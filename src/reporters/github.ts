import type { Finding, Reporter } from '../core/types.ts';

function escapeData(value: string): string {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

function escapeProperty(value: string): string {
  return escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

function annotation(finding: Finding, repoPrefix: string): string {
  const { path, start, end } = finding.location;
  const properties = [
    `file=${escapeProperty(`${repoPrefix}${path}`)}`,
    `line=${start.line}`,
    `endLine=${end.line}`,
    `col=${start.column}`,
    `title=${escapeProperty(finding.ruleId)}`,
  ].join(',');
  return `::${finding.severity} ${properties}::${escapeData(finding.message)}`;
}

export const githubReporter: Reporter = (result) => {
  // GitHub limits the annotations per step, so errors go first.
  const ordered = [
    ...result.findings.filter((finding) => finding.severity === 'error'),
    ...result.findings.filter((finding) => finding.severity === 'warning'),
  ];
  const lines = ordered.map((finding) => annotation(finding, result.repoPrefix));
  lines.push(`envguard: ${result.stats.errors} error(s), ${result.stats.warnings} warning(s)`);
  return `${lines.join('\n')}\n`;
};
