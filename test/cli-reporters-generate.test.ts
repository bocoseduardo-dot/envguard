import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { isIgnored } from '../src/config.ts';
import type { ScanResult } from '../src/core/types.ts';
import { githubReporter } from '../src/reporters/github.ts';
import { prettyReporter } from '../src/reporters/pretty.ts';
import { run } from '../src/run.ts';
import { cleanEnv, createMemoryIO, createTempDir, FAKE_TOKENS, removeDir, writeFiles } from './helpers.ts';

const CLI_ENTRY = existsSync(resolve('dist/cli.js')) ? resolve('dist/cli.js') : resolve('src/cli.ts');

describe('CLI, reporters, config, and generate example', () => {
  it('enforces exit code matrix for clean, error, warning high/low, --strict, and --quiet', async () => {
    const dir = createTempDir();
    try {
      // 1. High-confidence warning only (drift/unused)
      writeFiles(dir, {
        '.env.example': 'USED_VAR=\nUNUSED_VAR=\n',
        'src/app.ts': 'export const x = process.env.USED_VAR;\n',
      });

      const normal = createMemoryIO(dir);
      assert.equal(await run(['check', '--no-color'], normal.io), 0);
      assert.match(normal.stdout(), /drift\/unused/);

      const strict = createMemoryIO(dir);
      assert.equal(await run(['check', '--strict', '--no-color'], strict.io), 1);

      const quietStrict = createMemoryIO(dir);
      assert.equal(await run(['check', '--strict', '--quiet', '--no-color'], quietStrict.io), 1);
      assert.equal(quietStrict.stdout().includes('drift/unused'), false);

      // 2. Low-confidence warning (dynamic access downgrades drift/unused to low -> even --strict exits 0)
      writeFiles(dir, {
        'src/app.ts': 'export const x = process.env.USED_VAR; export const dyn = (k: string) => process.env[k];\n',
      });
      const lowStrict = createMemoryIO(dir);
      assert.equal(await run(['check', '--strict', '--format', 'json'], lowStrict.io), 0);
      const parsed = JSON.parse(lowStrict.stdout()) as {
        schemaVersion: number;
        findings: Array<{ ruleId: string; confidence: string }>;
      };
      assert.equal(parsed.schemaVersion, 1);
      assert.equal(parsed.findings[0]?.ruleId, 'drift/unused');
      assert.equal(parsed.findings[0]?.confidence, 'low');

      // 3. Error (drift/undocumented) exits 1 even without --strict
      writeFiles(dir, {
        'src/app.ts': 'export const x = process.env.MISSING_FROM_EXAMPLE;\n',
      });
      const errRun = createMemoryIO(dir);
      assert.equal(await run(['check'], errRun.io), 1);
    } finally {
      removeDir(dir);
    }
  });

  it('escapes workflow command injection and ANSI control sequences in pretty and github reporters', () => {
    const evilFile = '::error::evil,file:name%0A\x1b[31m.ts';
    const fakeResult: ScanResult = {
      mode: 'worktree',
      repoPrefix: '',
      findings: [
        {
          ruleId: 'drift/undocumented',
          severity: 'error',
          confidence: 'high',
          message: '"BAD_KEY" is used in code\n::warning::injected',
          location: {
            path: evilFile,
            start: { line: 1, column: 1 },
            end: { line: 1, column: 10 },
          },
          key: 'BAD_KEY',
          fingerprint: '0123456789abcdef',
        },
      ],
      stats: {
        filesScanned: 1,
        filesSkipped: 0,
        variablesReferenced: 1,
        dynamicAccesses: 0,
        errors: 1,
        warnings: 0,
        suppressed: 0,
      },
    };

    const prettyOut = prettyReporter(fakeResult, { version: '0.1.0', color: false });
    assert.equal(prettyOut.includes('\x1b['), false, 'ANSI escape was not stripped');
    assert.equal(/^::error::/m.test(prettyOut), false, 'Line started with :: workflow command');
    assert.equal(/^::warning::/m.test(prettyOut), false, 'Injected newline workflow command');

    const ghOut = githubReporter(fakeResult, { version: '0.1.0', color: false });
    const firstLine = ghOut.split('\n')[0] ?? '';
    assert.ok(firstLine.startsWith('::error file='));
    const fileProp = firstLine.slice('::error file='.length, firstLine.indexOf(',line='));
    assert.ok(fileProp.includes('%3A'));
    assert.ok(fileProp.includes('%2C'));
    assert.ok(fileProp.includes('%250A'));
    assert.ok(firstLine.includes('%0A::warning::injected'));
  });

  it('produces valid SARIF 2.1.0 with security tags only on secret rules and stable fingerprints', async () => {
    const dir = createTempDir();
    try {
      const tok = FAKE_TOKENS.stripeSecretKey();
      writeFiles(dir, {
        '.env.example': 'UNUSED=\n',
        'src/pay.ts': `export const k = "${tok}"; export const u = process.env.MISSING_VAR;\n`,
      });

      const sarifRun = createMemoryIO(dir);
      assert.equal(await run(['check', '--format', 'sarif'], sarifRun.io), 1);
      const sarif = JSON.parse(sarifRun.stdout()) as {
        version: string;
        runs: Array<{
          columnKind: string;
          tool: { driver: { rules: Array<{ id: string; properties?: { tags?: string[]; 'security-severity'?: string } }> } };
          results: Array<{ ruleId: string; partialFingerprints: { primaryLocationLineHash: string } }>;
        }>;
      };

      assert.equal(sarif.version, '2.1.0');
      const runObj = sarif.runs[0]!;
      assert.equal(runObj.columnKind, 'utf16CodeUnits');
      const secretRule = runObj.tool.driver.rules.find((r) => r.id === 'secret/stripe-secret-key');
      const driftRule = runObj.tool.driver.rules.find((r) => r.id === 'drift/undocumented');
      assert.deepEqual(secretRule?.properties?.tags, ['security']);
      assert.equal(secretRule?.properties?.['security-severity'], '9.5');
      assert.equal(driftRule?.properties, undefined);
      assert.ok(runObj.results.every((r) => /^[0-9a-f]{16}:1$/.test(r.partialFingerprints.primaryLocationLineHash)));
    } finally {
      removeDir(dir);
    }
  });

  it('generates .env.example safely without copying values/comments or overwriting existing files', async () => {
    const dir = createTempDir();
    try {
      const secret = FAKE_TOKENS.githubToken();
      writeFiles(dir, {
        '.env': `# private comment\nLOCAL_SECRET=${secret}\n`,
        'src/app.ts': 'export const a = process.env.API_URL; export const b = process.env.NODE_ENV;\n',
      });

      const gen1 = createMemoryIO(dir);
      assert.equal(await run(['generate', 'example'], gen1.io), 0);
      const generated = readFileSync(join(dir, '.env.example'), 'utf8');
      assert.equal(generated, 'API_URL=\nLOCAL_SECRET=\n');
      assert.equal(generated.includes(secret), false);
      assert.equal(generated.includes('private comment'), false);

      // Must refuse overwrite without --update or --force
      const refused = createMemoryIO(dir);
      assert.equal(await run(['generate', 'example'], refused.io), 2);

      // Must refuse writing to a local env file
      const refusedLocal = createMemoryIO(dir);
      assert.equal(await run(['generate', 'example', '--output', '.env', '--force'], refusedLocal.io), 2);

      // Must refuse conflicting flags
      const conflict1 = createMemoryIO(dir);
      assert.equal(await run(['generate', 'example', '--update', '--force'], conflict1.io), 2);
      const conflict2 = createMemoryIO(dir);
      assert.equal(await run(['generate', 'example', '--stdout', '--output', 'x.env'], conflict2.io), 2);

      // --update appends only missing keys and preserves existing comments/order
      writeFiles(dir, {
        '.env.example': '# keep my header\nAPI_URL=http://localhost\n',
        'src/app.ts': 'export const a = process.env.API_URL; export const c = process.env.NEW_KEY;\n',
      });
      const updated = createMemoryIO(dir);
      assert.equal(await run(['generate', 'example', '--update'], updated.io), 0);
      assert.equal(
        readFileSync(join(dir, '.env.example'), 'utf8'),
        '# keep my header\nAPI_URL=http://localhost\nLOCAL_SECRET=\nNEW_KEY=\n',
      );
    } finally {
      removeDir(dir);
    }
  });

  it('validates config strictly and handles dotfiles & Windows paths in isIgnored', async () => {
    assert.equal(isIgnored('.github/workflows/ci.yml', ['.github/**']), true);
    assert.equal(isIgnored('test/fixtures/.env.bad', ['test/fixtures/**']), true);
    assert.equal(isIgnored('src\\generated\\env.ts', ['src/generated/**']), true);

    const dir = createTempDir();
    try {
      writeFiles(dir, { 'envguard.config.json': '{"unknownKey": true}' });
      const badKey = createMemoryIO(dir);
      assert.equal(await run(['check'], badKey.io), 2);

      writeFiles(dir, { 'envguard.config.json': '{"rules": {"fake/rule": "error"}}' });
      const badRule = createMemoryIO(dir);
      assert.equal(await run(['check'], badRule.io), 2);
    } finally {
      removeDir(dir);
    }
  });

  it('runs CLI entrypoint end-to-end with --version, --output, and exit code 2 on no args', () => {
    const dir = createTempDir();
    try {
      const version = execFileSync(process.execPath, [CLI_ENTRY, '--version'], {
        cwd: dir,
        env: cleanEnv(),
        encoding: 'utf8',
      });
      assert.equal(version.trim(), '0.1.0');

      writeFiles(dir, { '.env.example': 'A=\n', 'src/a.ts': 'export const a = process.env.A;\n' });
      execFileSync(process.execPath, [CLI_ENTRY, 'check', '--format', 'json', '--output', 'reports/out.json'], {
        cwd: dir,
        env: cleanEnv(),
      });
      assert.equal(existsSync(join(dir, 'reports/out.json')), true);

      assert.throws(
        () => execFileSync(process.execPath, [CLI_ENTRY], { cwd: dir, env: cleanEnv(), stdio: 'pipe' }),
        (err: unknown) => (err as { status?: number }).status === 2,
      );
    } finally {
      removeDir(dir);
    }
  });
});
