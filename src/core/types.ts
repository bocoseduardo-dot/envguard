export type Severity = 'error' | 'warning';
export type RuleSetting = Severity | 'off';
export type Format = 'pretty' | 'json' | 'sarif' | 'github';
/** 'low' means static analysis cannot be sure; --strict ignores those warnings. */
export type Confidence = 'high' | 'low';

export type CoreRuleId =
  | 'env/syntax'
  | 'env/duplicate-key'
  | 'env/portability'
  | 'drift/undocumented'
  | 'drift/missing-example'
  | 'drift/unused'
  | 'drift/missing-local'
  | 'drift/undocumented-local'
  | 'code/parse-error'
  | 'git/env-tracked'
  | 'git/env-not-ignored';
export type SecretRuleId = `secret/${string}`;
export type RuleId = CoreRuleId | SecretRuleId;

/** 1-based line and column, counted in UTF-16 code units. */
export interface Position {
  line: number;
  column: number;
}

export interface Location {
  /** Relative to cwd, always with '/'. */
  path: string;
  start: Position;
  /** Exclusive. */
  end: Position;
}

export interface Finding {
  ruleId: RuleId;
  severity: Severity;
  confidence: Confidence;
  /** Never contains values. */
  message: string;
  location: Location;
  key?: string;
  /** At most 10. */
  related?: Location[];
  fingerprint: string;
}

export interface RuleMeta {
  id: RuleId;
  defaultSeverity: Severity;
  title: string;
  help: string;
  /** Only set for secret/* rules. */
  securitySeverity?: string;
}

export type QuoteStyle = 'none' | 'single' | 'double' | 'backtick';

export interface EnvEntry {
  key: string;
  /** SENSITIVE: must not leave env/, rules/ or secrets/. */
  value: string;
  quote: QuoteStyle;
  exported: boolean;
  /** The whole entry. */
  location: Location;
  /** Offsets into the text without BOM. */
  valueStart: number;
  valueEnd: number;
}

export interface EnvIssue {
  kind: 'syntax' | 'portability';
  code:
    | 'missing-equals'
    | 'invalid-key'
    | 'unclosed-quote'
    | 'trailing-content'
    | 'hash-without-space'
    | 'backtick'
    | 'colon-delimiter'
    | 'nonstandard-key'
    | 'interpolation';
  key?: string;
  location: Location;
}

export interface EnvDocument {
  path: string;
  role: 'example' | 'local';
  /** Keeps duplicates, in file order. */
  entries: EnvEntry[];
  issues: EnvIssue[];
}

export interface CodeReference {
  name: string;
  access: 'read' | 'write';
  source: 'process.env' | 'import.meta.env' | 'Bun.env' | 'Deno.env';
  inTest: boolean;
  location: Location;
}

export interface CodeAnalysis {
  references: CodeReference[];
  dynamicAccesses: Location[];
  parseFailed: boolean;
}

export interface SourceFile {
  path: string;
  /** Without BOM. */
  text: string;
  /** Only set with --staged. */
  addedLines?: ReadonlySet<number>;
}

export interface Config {
  /** null means autodetect. */
  exampleFile: string | null;
  ignore: string[];
  /** Exact name, or prefix ending in '*'. */
  ignoreVars: string[];
  publicPrefixes: string[];
  rules: Partial<Record<RuleId, RuleSetting>>;
}

export interface ScanStats {
  filesScanned: number;
  /** Binary or larger than 1 MiB. */
  filesSkipped: number;
  variablesReferenced: number;
  dynamicAccesses: number;
  errors: number;
  warnings: number;
  suppressed: number;
}

export interface ScanResult {
  findings: Finding[];
  mode: 'worktree' | 'staged';
  /** Output of `git rev-parse --show-prefix`, or ''. */
  repoPrefix: string;
  stats: ScanStats;
}

export interface ReporterContext {
  version: string;
  color: boolean;
}

export interface Reporter {
  (result: ScanResult, context: ReporterContext): string;
}
