import type { Reporter } from '../core/types.ts';

export const jsonReporter: Reporter = (result, context) => {
  const report = {
    schemaVersion: 1,
    version: context.version,
    mode: result.mode,
    stats: result.stats,
    findings: result.findings,
  };
  return `${JSON.stringify(report, null, 2)}\n`;
};
