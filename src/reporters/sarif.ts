import { getRuleMeta } from '../core/catalog.ts';
import type { Location, Reporter, RuleId } from '../core/types.ts';

const INFORMATION_URI = 'https://github.com/bocoseduardo-dot/envguard';

function toUri(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

function physicalLocation(location: Location, repoPrefix: string) {
  return {
    artifactLocation: { uri: toUri(`${repoPrefix}${location.path}`) },
    region: {
      startLine: location.start.line,
      startColumn: location.start.column,
      endLine: location.end.line,
      endColumn: location.end.column,
    },
  };
}

function ruleDescriptor(id: RuleId) {
  const meta = getRuleMeta(id);
  return {
    id,
    shortDescription: { text: meta.title },
    help: { text: meta.help },
    defaultConfiguration: { level: meta.defaultSeverity },
    ...(meta.securitySeverity === undefined
      ? {}
      : {
          properties: { tags: ['security'], 'security-severity': meta.securitySeverity },
        }),
  };
}

export const sarifReporter: Reporter = (result, context) => {
  const ruleIds = [...new Set(result.findings.map((finding) => finding.ruleId))];
  const ruleIndexes = new Map(ruleIds.map((id, index) => [id, index]));

  const results = result.findings.map((finding) => ({
    ruleId: finding.ruleId,
    ruleIndex: ruleIndexes.get(finding.ruleId),
    level: finding.severity,
    message: { text: finding.message },
    locations: [{ physicalLocation: physicalLocation(finding.location, result.repoPrefix) }],
    ...(finding.related === undefined
      ? {}
      : {
          relatedLocations: finding.related.map((location, index) => ({
            id: index + 1,
            physicalLocation: physicalLocation(location, result.repoPrefix),
          })),
        }),
    partialFingerprints: { primaryLocationLineHash: `${finding.fingerprint}:1` },
  }));

  const log = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'envguard',
            semanticVersion: context.version,
            informationUri: INFORMATION_URI,
            rules: ruleIds.map(ruleDescriptor),
          },
        },
        columnKind: 'utf16CodeUnits',
        results,
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
};
