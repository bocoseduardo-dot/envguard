import { styleText } from 'node:util';
import { getRuleMeta } from '../core/catalog.ts';
import { escapeControlChars } from '../core/text.ts';
import type { Finding, Reporter, RuleId } from '../core/types.ts';

type Style = Parameters<typeof styleText>[0];

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** A path must never start a line with a CI workflow command. */
function printablePath(path: string): string {
  const escaped = escapeControlChars(path);
  return escaped.startsWith('::') || escaped.startsWith('##') ? `./${escaped}` : escaped;
}

export const prettyReporter: Reporter = (result, context) => {
  const paint = (style: Style, text: string): string =>
    context.color ? styleText(style, text, { validateStream: false }) : text;

  const byPath = new Map<string, Finding[]>();
  for (const finding of result.findings) {
    const group = byPath.get(finding.location.path);
    if (group === undefined) byPath.set(finding.location.path, [finding]);
    else group.push(finding);
  }

  const lines: string[] = [];
  const rules = new Set<RuleId>();
  for (const [path, findings] of byPath) {
    lines.push(paint('underline', printablePath(path)));
    for (const finding of findings) {
      rules.add(finding.ruleId);
      const { line, column } = finding.location.start;
      const position = `${line}:${column}`.padEnd(8);
      const severity = paint(
        finding.severity === 'error' ? 'red' : 'yellow',
        finding.severity.padEnd(7),
      );
      const more =
        finding.related === undefined ? '' : ` (+${plural(finding.related.length, 'location')})`;
      lines.push(
        `  ${position} ${severity}  ${escapeControlChars(finding.message)}${more}  ${paint('gray', finding.ruleId)}`,
      );
    }
    lines.push('');
  }

  if (rules.size > 0) {
    lines.push(paint('bold', 'How to fix'));
    for (const id of [...rules].sort()) {
      lines.push(`  ${id}: ${getRuleMeta(id).help}`);
    }
    lines.push('');
  }

  const { errors, warnings, filesScanned, filesSkipped, suppressed } = result.stats;
  if (errors + warnings === 0) {
    lines.push(paint('green', 'No problems found'));
  } else {
    lines.push(
      paint(
        errors > 0 ? 'red' : 'yellow',
        `${plural(errors, 'error')}, ${plural(warnings, 'warning')}`,
      ),
    );
  }

  const details = [`${plural(filesScanned, 'file')} scanned`];
  if (filesSkipped > 0) details.push(`${filesSkipped} skipped (binary or too large)`);
  if (suppressed > 0) details.push(`${suppressed} suppressed`);
  if (result.mode === 'staged') details.push('staged changes only');
  lines.push(paint('gray', details.join(', ')));

  return `${lines.join('\n')}\n`;
};
