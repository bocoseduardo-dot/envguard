import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { HELP, parseArguments } from './args.ts';
import type { Command } from './args.ts';
import { loadConfig } from './config.ts';
import { hasBlockingFindings } from './core/finding.ts';
import { scan } from './core/scan.ts';
import { escapeControlChars } from './core/text.ts';
import { UsageError } from './errors.ts';
import { generateExample } from './generate/example.ts';
import { REPORTERS } from './reporters/index.ts';
import { redactSecrets } from './secrets/rules.ts';

export interface Output {
  write(text: string): unknown;
  isTTY?: boolean;
}

export interface IO {
  stdout: Output;
  stderr: Output;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
}

export type ExitCode = 0 | 1 | 2;

function readVersion(): string {
  // Resolves to the package root from both src/ and dist/.
  const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(manifest) as { version: string }).version;
}

function useColor(io: IO): boolean {
  const forced = io.env['FORCE_COLOR'];
  if (forced !== undefined) return forced !== '0';
  return io.stdout.isTTY === true && !io.env['NO_COLOR'];
}

function runCheck(command: Extract<Command, { kind: 'check' }>, io: IO): ExitCode {
  const cwd = resolve(io.cwd, command.cwd ?? '.');
  const config = loadConfig(cwd, command.config);
  const result = scan({ cwd, config, staged: command.staged });

  const visible = command.quiet
    ? { ...result, findings: result.findings.filter((finding) => finding.severity === 'error') }
    : result;
  const color =
    command.format === 'pretty' &&
    command.output === undefined &&
    !command.noColor &&
    useColor(io);
  const report = REPORTERS[command.format](visible, { version: readVersion(), color });

  if (command.output === undefined) {
    io.stdout.write(report);
  } else {
    const target = resolve(cwd, command.output);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, report);
  }

  return hasBlockingFindings(result.findings, command.strict) ? 1 : 0;
}

function runGenerate(command: Extract<Command, { kind: 'generate' }>, io: IO): ExitCode {
  const cwd = resolve(io.cwd, command.cwd ?? '.');
  const result = generateExample({
    cwd,
    config: loadConfig(cwd, command.config),
    output: command.output,
    stdout: command.stdout,
    update: command.update,
    force: command.force,
  });

  if (result.path === null) {
    io.stdout.write(result.content);
  } else {
    const count = `${result.added} variable${result.added === 1 ? '' : 's'}`;
    const verb = command.update ? 'added' : 'wrote';
    io.stdout.write(`${escapeControlChars(result.path)}: ${verb} ${count}\n`);
  }
  return 0;
}

function execute(command: Command, io: IO): ExitCode {
  switch (command.kind) {
    case 'help':
      (command.exitCode === 0 ? io.stdout : io.stderr).write(HELP);
      return command.exitCode;
    case 'version':
      io.stdout.write(`${readVersion()}\n`);
      return 0;
    case 'check':
      return runCheck(command, io);
    case 'generate':
      return runGenerate(command, io);
  }
}

/** Error text can carry paths and arguments, so it is redacted and escaped. */
function sanitize(text: string): string {
  return redactSecrets(text).split('\n').map(escapeControlChars).join('\n');
}

export async function run(argv: readonly string[], io: IO): Promise<ExitCode> {
  try {
    return execute(parseArguments(argv), io);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    const prefix = failure instanceof UsageError ? '' : 'internal error: ';
    io.stderr.write(`envguard: ${prefix}${sanitize(failure.message)}\n`);
    if (io.env['ENVGUARD_DEBUG'] === '1' && failure.stack !== undefined) {
      io.stderr.write(`${sanitize(failure.stack)}\n`);
    }
    return 2;
  }
}
