import { parseArgs } from 'node:util';
import type { Format } from './core/types.ts';
import { UsageError } from './errors.ts';
import { isFormat } from './reporters/index.ts';

export const HELP = `envguard: audit .env files, drift against code and leaked secrets

Usage:
  envguard check [--staged] [--strict] [--format pretty|json|sarif|github]
                 [--output <file>] [--quiet] [--no-color]
                 [--cwd <dir>] [--config <file>]
  envguard generate example [--output <file>] [--stdout] [--update | --force]
                            [--cwd <dir>] [--config <file>]
  envguard --help | --version

Check options:
  --staged          Check only the lines added to the git index
  --strict          Also fail on high confidence warnings
  --format <name>   Report format (default: pretty)
  --output <file>   Write the report to a file
  --quiet           Hide warnings (does not change the exit code)
  --no-color        Disable colors

Generate options:
  --output <file>   Target file (default: the example env file)
  --stdout          Print instead of writing
  --update          Append missing variables to an existing file
  --force           Overwrite an existing file

Common options:
  --cwd <dir>       Project directory; other paths are relative to it
  --config <file>   Config file (default: envguard.config.json)
  -h, --help        Show this help
  -v, --version     Show the version

Exit codes:
  0  no blocking findings
  1  blocking findings
  2  usage, configuration or internal error
`;

export type Command =
  | { kind: 'help'; exitCode: 0 | 2 }
  | { kind: 'version' }
  | {
      kind: 'check';
      staged: boolean;
      strict: boolean;
      format: Format;
      output: string | undefined;
      quiet: boolean;
      noColor: boolean;
      cwd: string | undefined;
      config: string | undefined;
    }
  | {
      kind: 'generate';
      output: string | undefined;
      stdout: boolean;
      update: boolean;
      force: boolean;
      cwd: string | undefined;
      config: string | undefined;
    };

const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  cwd: { type: 'string' },
  config: { type: 'string' },
  output: { type: 'string' },
  staged: { type: 'boolean' },
  strict: { type: 'boolean' },
  format: { type: 'string' },
  quiet: { type: 'boolean' },
  'no-color': { type: 'boolean' },
  stdout: { type: 'boolean' },
  update: { type: 'boolean' },
  force: { type: 'boolean' },
} as const;

const CHECK_OPTIONS: ReadonlySet<string> = new Set([
  'cwd',
  'config',
  'output',
  'staged',
  'strict',
  'format',
  'quiet',
  'no-color',
]);

const GENERATE_OPTIONS: ReadonlySet<string> = new Set([
  'cwd',
  'config',
  'output',
  'stdout',
  'update',
  'force',
]);

function parse(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

function assertOptions(used: readonly string[], allowed: ReadonlySet<string>, name: string): void {
  const extra = used.find((option) => !allowed.has(option));
  if (extra !== undefined) throw new UsageError(`--${extra} is not valid for "${name}".`);
}

export function parseArguments(argv: readonly string[]): Command {
  const { values, positionals } = parse(argv);
  if (values.help === true) return { kind: 'help', exitCode: 0 };
  if (values.version === true) return { kind: 'version' };

  const [command, subcommand] = positionals;
  if (command === undefined) return { kind: 'help', exitCode: 2 };

  if (command === 'check') {
    if (positionals.length > 1) throw new UsageError('"check" takes no arguments.');
    assertOptions(Object.keys(values), CHECK_OPTIONS, 'check');
    const format = values.format ?? 'pretty';
    if (!isFormat(format)) throw new UsageError(`Unknown format: ${format}`);
    return {
      kind: 'check',
      staged: values.staged === true,
      strict: values.strict === true,
      format,
      output: values.output,
      quiet: values.quiet === true,
      noColor: values['no-color'] === true,
      cwd: values.cwd,
      config: values.config,
    };
  }

  if (command === 'generate') {
    if (subcommand !== 'example' || positionals.length > 2) {
      throw new UsageError('Usage: envguard generate example');
    }
    assertOptions(Object.keys(values), GENERATE_OPTIONS, 'generate example');
    if (values.update === true && values.force === true) {
      throw new UsageError('--update and --force cannot be used together.');
    }
    if (values.stdout === true && values.output !== undefined) {
      throw new UsageError('--stdout and --output cannot be used together.');
    }
    return {
      kind: 'generate',
      output: values.output,
      stdout: values.stdout === true,
      update: values.update === true,
      force: values.force === true,
      cwd: values.cwd,
      config: values.config,
    };
  }

  throw new UsageError(`Unknown command: ${command}`);
}
